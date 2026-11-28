'use strict';

/**
 * Engine entry point (ARCHITECTURE §7).
 *
 *   processInboundMessage({ tenantKey, channel, externalUserId, contactName, contactPhone,
 *                           text, interactive, externalMessageId, raw })
 *     -> { duplicate, conversation, inboundMessage, replies, trace, lead, handledBy }
 *
 * Steps: dedupe -> conversation -> guardrails (PII redaction) -> store inbound -> opt-out ->
 * human takeover -> Claude tool loop (or rule-based fallback) -> compose + store replies ->
 * lead + conversation metadata. Never throws for model/API/tool problems.
 */

const crypto = require('crypto');
const { getAiConfig, createLogger } = require('../config');
const { getTenant, getDefaultTenantKey, isTenantAllowedForWhatsApp, FALLBACK_TENANT_KEY } = require('../tenants');
const runtime = require('./tools/runtime');
const toolsRegistry = require('./tools');
const { toBookingView } = require('./tools/bookAdvisorCall');
const guardrails = require('./guardrails');
const { classifyIntent, INTENT_LABELS } = require('./intentClassifier');
const { buildStaticPrompt, buildDynamicContext } = require('./prompts');
const { composeReplies } = require('./replyComposer');
const { runFallbackTurn } = require('./fallbackEngine');
const claude = require('../llm/claudeClient');
const leadService = require('../services/leadService');
const { digitsOnly, phoneVariants, maskPhone, withTimeout, cleanInline, truncate } = require('./tools/helpers');

const log = createLogger('engine');

const TOPIC_INTENTS = new Set([
  'sip_info', 'sip_calculation', 'lumpsum', 'goal_planning', 'retirement', 'tax_saving', 'insurance',
  'risk_profile', 'savings_schemes', 'market_query', 'brand_onboarding', 'pricing', 'how_it_works',
  'cashback_status', 'payout_status', 'account_balance', 'scan_help', 'redeem_store',
]);

const inFlight = new Set();
const contactLocks = new Map();
const userLinkCache = new Map();
const nonStrictTenants = new Set();

// ------------------------------------------------------------------ utilities

function withContactLock(key, fn) {
  const prev = contactLocks.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  contactLocks.set(key, tail);
  tail.then(() => {
    if (contactLocks.get(key) === tail) contactLocks.delete(key);
  });
  return run;
}

function emptyUsage() {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
}

function addUsage(total, u) {
  total.inputTokens += u.inputTokens || 0;
  total.outputTokens += u.outputTokens || 0;
  total.cacheReadTokens += u.cacheReadTokens || 0;
  total.cacheWriteTokens += u.cacheWriteTokens || 0;
  total.costUsd += u.costUsd || 0;
}

function roundUsage(u) {
  return { ...u, costUsd: Math.round(u.costUsd * 1e6) / 1e6 };
}

function isUniqueViolation(err) {
  return Boolean(
    err &&
      (err.code === 'P2002' ||
        err.code === 'DUPLICATE' ||
        err.code === 'DUPLICATE_EXTERNAL_ID' ||
        /unique constraint|duplicate key|already exists/i.test(String(err.message || '')))
  );
}

function normalizeInteractive(interactive) {
  if (!interactive || typeof interactive !== 'object') return null;
  const id = interactive.id != null ? String(interactive.id).slice(0, 200) : '';
  const title = interactive.title != null ? String(interactive.title).slice(0, 200) : '';
  if (!id && !title) return null;
  return { id, title };
}

function cleanContactName(name) {
  const s = cleanInline(name || '', 60);
  return s || null;
}

function stripStrict(def) {
  const { strict, ...rest } = def;
  return rest;
}

function duplicateResult() {
  return { duplicate: true, conversation: null, inboundMessage: null, replies: [], trace: null, lead: null, handledBy: 'none' };
}

async function lookupUserIdByPhone(phone) {
  const digits = digitsOnly(phone);
  if (digits.length < 10) return null;
  const cached = userLinkCache.get(digits);
  if (cached && Date.now() - cached.at < (cached.userId ? 6 * 3600e3 : 10 * 60e3)) return cached.userId;
  const prisma = runtime.getPrisma();
  if (!prisma || !prisma.user || typeof prisma.user.findFirst !== 'function') return null;
  try {
    const user = await withTimeout(
      prisma.user.findFirst({ where: { phoneNumber: { in: phoneVariants(phone) } }, select: { id: true } }),
      4000,
      'user link lookup'
    );
    const userId = user ? user.id : null;
    userLinkCache.set(digits, { userId, at: Date.now() });
    return userId;
  } catch (err) {
    log.warn(`user link lookup failed for ${maskPhone(phone)}: ${err && err.message ? err.message.split('\n')[0] : err}`);
    userLinkCache.set(digits, { userId: null, at: Date.now() - 8 * 60e3 }); // retry in ~2 minutes
    return null;
  }
}

async function getUpcomingBooking(conversationId, now) {
  const bookingService = runtime.getBookingService();
  if (!bookingService || typeof bookingService.listForConversation !== 'function') return null;
  try {
    const list = await withTimeout(Promise.resolve(bookingService.listForConversation(conversationId, { now })), 4000, 'listForConversation');
    const upcoming = (list || []).find((b) => b && b.status === 'confirmed' && new Date(b.startAt).getTime() > now.getTime());
    return upcoming ? toBookingView(upcoming) : null;
  } catch (err) {
    log.warn(`could not load bookings: ${err && err.message}`);
    return null;
  }
}

// ------------------------------------------------------------------ history

function inboundToUserText(message) {
  const interactive = message && message.payload && message.payload.interactive;
  if (interactive && typeof interactive.id === 'string' && interactive.id.startsWith('slot_')) {
    return `I'll take the ${interactive.title || 'selected'} slot.`;
  }
  return String((message && message.text) || '').trim();
}

function outboundToAssistantText(message) {
  let text = String(message.text || '').trim();
  const buttons = message.payload && Array.isArray(message.payload.buttons) ? message.payload.buttons : [];
  if (message.type === 'buttons' && buttons.length) {
    text = `${text}\n<buttons>${buttons.map((b) => b.title).join('|')}</buttons>`;
  }
  return text;
}

/**
 * Plain-text replay of stored messages: customer -> user, ai/agent -> assistant, notices
 * dropped, consecutive same-role turns merged, starts with a user turn, ends with the
 * current user text. Thinking blocks from earlier turns are never replayed.
 */
function buildHistoryMessages(history, { currentMessageId, currentUserText, limit = 20 } = {}) {
  const prior = (history || []).filter((m) => m && m.id !== currentMessageId);
  const window = prior.slice(-Math.max(0, limit - 1));
  const turns = [];
  const push = (role, text) => {
    const t = String(text || '').trim();
    if (!t) return;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n\n${t}`;
    else turns.push({ role, content: t });
  };
  for (const m of window) {
    if (m.type === 'notice' || m.sender === 'system') continue;
    if (m.direction === 'inbound' || m.sender === 'customer') push('user', inboundToUserText(m));
    else if (m.sender === 'ai' || m.sender === 'agent') push('assistant', outboundToAssistantText(m));
  }
  push('user', currentUserText || '(The customer sent a message without text.)');
  while (turns.length && turns[0].role !== 'user') turns.shift();
  return turns;
}

/** Messages at or after the conversation's history cut-off (set when a closed chat is reopened). */
function applyHistoryCutoff(history, metadata) {
  const cutoff = metadata && metadata.historyCutoffAt ? new Date(metadata.historyCutoffAt).getTime() : 0;
  if (!cutoff) return history || [];
  return (history || []).filter((m) => m && new Date(m.createdAt).getTime() >= cutoff);
}

function computeIsFirstMessage(history, currentMessageId) {
  return !(history || []).some(
    (m) => m && m.id !== currentMessageId && m.direction === 'outbound' && (m.sender === 'ai' || m.sender === 'agent')
  );
}

// ------------------------------------------------------------------ Claude loop

/**
 * Drops blocks that must not be echoed before a mid-output server-side fallback boundary.
 */
function sanitizeAssistantContent(content) {
  const blocks = Array.isArray(content) ? content : [];
  let lastFallback = -1;
  blocks.forEach((b, i) => {
    if (b && b.type === 'fallback') lastFallback = i;
  });
  if (lastFallback <= 0) return blocks;
  const keepBefore = new Set(['text', 'server_tool_result', 'web_search_tool_result', 'web_fetch_tool_result']);
  return blocks.filter((b, i) => i >= lastFallback || (b && keepBefore.has(b.type)));
}

async function runClaudeTurn({ tenant, systemDynamic, messages, ctx }) {
  const cfg = getAiConfig();
  const system = [
    { type: 'text', text: buildStaticPrompt(tenant), cache_control: { type: 'ephemeral' } },
    { type: 'text', text: systemDynamic },
  ];
  let tools = toolsRegistry.getToolDefinitions(tenant);
  if (nonStrictTenants.has(tenant.key)) tools = tools.map(stripStrict);
  const usage = emptyUsage();
  let model = cfg.model;
  let iterations = 0;
  let calls = 0;
  let maxTokensRetried = false;
  let schemaRetried = false;
  let finalContent = null;
  const deadline = Date.now() + Math.max(cfg.requestTimeoutMs * 2, 60000);
  const fail = (reason, error) => ({ ok: false, reason, error, iterations, usage, model });

  while (calls < cfg.maxToolIterations) {
    if (Date.now() > deadline) return fail('timeout');
    calls += 1;
    let result;
    try {
      result = await claude.createMessage({ system, messages, tools });
    } catch (err) {
      if (!schemaRetried && iterations === 0 && claude.isSchemaComplexityError(err)) {
        log.warn(`strict tool schemas rejected for ${tenant.key} (${claude.describeError(err)}); retrying without strict`);
        schemaRetried = true;
        nonStrictTenants.add(tenant.key);
        tools = tools.map(stripStrict);
        calls -= 1;
        continue;
      }
      log.warn(`Claude call failed (${tenant.key}): ${claude.describeError(err)}`);
      return fail(claude.classifyError(err), err);
    }
    iterations += 1;
    const response = result.response || {};
    model = response.model || model;
    addUsage(usage, claude.usageFromResponse(response, { fast: result.fastModeUsed }));
    const stop = response.stop_reason;
    if (stop === 'refusal') {
      log.warn(`Claude refusal (${tenant.key}) category=${response.stop_details ? response.stop_details.category : 'n/a'}`);
      return fail('refusal');
    }
    const content = sanitizeAssistantContent(response.content);
    const toolUses = content.filter((b) => b && b.type === 'tool_use');
    if (stop === 'max_tokens') {
      if (toolUses.length) {
        if (!maxTokensRetried) {
          maxTokensRetried = true;
          continue; // re-send the same request once; never run a truncated tool call
        }
        return fail('api_error');
      }
      finalContent = content;
      break;
    }
    if (stop === 'pause_turn') {
      messages.push({ role: 'assistant', content });
      continue;
    }
    if (stop === 'tool_use' && toolUses.length) {
      messages.push({ role: 'assistant', content });
      const results = await Promise.all(
        toolUses.map(async (tu) => {
          const { output, isError } = await toolsRegistry.executeTool(tu.name, tu.input, ctx);
          return {
            type: 'tool_result',
            tool_use_id: tu.id,
            content: JSON.stringify(output),
            ...(isError ? { is_error: true } : {}),
          };
        })
      );
      messages.push({ role: 'user', content: results });
      continue;
    }
    finalContent = content;
    break;
  }
  if (!finalContent) return fail('max_iterations');
  const text = finalContent
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .trim();
  if (!text && !(ctx.turnState.booking || ctx.turnState.offeredSlots.length)) return fail('empty_response');
  return { ok: true, text, iterations, usage, model };
}

function salvageText(turnState, tenant, language) {
  const hi = language === 'hi' || language === 'hinglish';
  if (turnState.booking) return hi ? 'Ho gaya! 🎉 Aapki booking ki details:' : "You're all set! 🎉 Here are your booking details:";
  if (turnState.offeredSlots.length) {
    return hi ? 'Yeh rahe available slots - *View slots* par tap karke time chuniye 👇' : 'Here are the available slots - tap *View slots* to pick a time 👇';
  }
  return null;
}

// ------------------------------------------------------------------ main

/** Non-demo tenant to use when a demo tenant is not allowed for a WhatsApp sender. */
function safeWhatsAppTenant() {
  const configured = getTenant(getAiConfig().whatsappDefaultTenant);
  return configured && !configured.isDemo ? configured : getTenant(FALLBACK_TENANT_KEY);
}

/**
 * The customer's real phone number (digits), or null. WhatsApp contacts that use a username can arrive
 * with only a business-scoped user ID (BSUID, e.g. "IN.1349…") as externalUserId: its digits are NOT a
 * phone number, so identity-sensitive lookups (rewards account, allowlist) must never derive one from it.
 */
function verifiedPhoneOf(contactPhone, externalUserId) {
  const fromContact = digitsOnly(contactPhone || '');
  if (fromContact) return fromContact;
  const raw = String(externalUserId || '').trim();
  return /^\+?\d{10,15}$/.test(raw) ? digitsOnly(raw) : null;
}

async function processInboundMessage(input = {}) {
  let tenant = getTenant(input.tenantKey) || getTenant(getDefaultTenantKey());
  const channel = input.channel === 'whatsapp' ? 'whatsapp' : 'simulator';
  if (channel === 'whatsapp' && tenant.isDemo && !isTenantAllowedForWhatsApp(tenant, verifiedPhoneOf(input.contactPhone, input.externalUserId))) {
    // Defence in depth: the public business number must never serve a concept-demo persona
    // to a non-allowlisted contact, whatever path picked the tenant.
    const safe = safeWhatsAppTenant();
    log.warn(`demo tenant ${tenant.key} not allowed for ${maskPhone(input.contactPhone || input.externalUserId)}; using ${safe.key}`);
    tenant = safe;
  }
  const externalUserId = String(input.externalUserId || '').trim();
  if (!externalUserId) throw new Error('processInboundMessage: externalUserId is required');
  const externalMessageId = input.externalMessageId ? String(input.externalMessageId) : null;

  if (externalMessageId) {
    if (inFlight.has(externalMessageId)) return duplicateResult();
    const store = await runtime.getStore();
    if (await store.messages.existsByExternalId(externalMessageId)) return duplicateResult();
    inFlight.add(externalMessageId);
  }
  try {
    return await withContactLock(`${tenant.key}|${channel}|${externalUserId}`, () =>
      processLocked({ ...input, tenant, channel, externalUserId, externalMessageId })
    );
  } finally {
    if (externalMessageId) inFlight.delete(externalMessageId);
  }
}

async function processLocked(input) {
  const started = Date.now();
  const { tenant, channel, externalUserId, externalMessageId } = input;
  const cfg = getAiConfig();
  const store = await runtime.getStore();
  const now = runtime.now();
  const contactName = cleanContactName(input.contactName);
  const contactPhone = input.contactPhone ? digitsOnly(input.contactPhone) || null : null;

  // (2) conversation. Stores reopen a closed conversation inside findOrCreate, so look first:
  // a closed one (e.g. simulator "reset") restarts with a fresh welcome and cleared flow state.
  let wasClosed = false;
  try {
    let prior = null;
    if (typeof store.conversations.findByExternal === 'function') {
      prior = await store.conversations.findByExternal({ tenantKey: tenant.key, channel, externalUserId });
    } else if (typeof store.conversations.findLatestForContact === 'function') {
      prior = await store.conversations.findLatestForContact({ channel, externalUserId });
      if (prior && prior.tenantKey !== tenant.key) prior = null;
    }
    wasClosed = Boolean(prior && prior.status === 'closed');
  } catch (_) {
    wasClosed = false;
  }
  let conversation = await store.conversations.findOrCreate({
    tenantKey: tenant.key,
    channel,
    externalUserId,
    contactName: contactName || undefined,
    contactPhone: contactPhone || undefined,
  });
  const convPatch = {};
  if (contactName && contactName !== conversation.contactName) convPatch.contactName = contactName;
  if (contactPhone && !conversation.contactPhone) convPatch.contactPhone = contactPhone;
  const reopened = conversation.status === 'closed' || wasClosed;
  if (reopened) {
    if (conversation.status === 'closed') convPatch.status = 'ai_active';
    convPatch.metadata = {
      ...(conversation.metadata || {}),
      reopenedAt: now.toISOString(),
      fallbackState: null,
      lastSlots: null,
      selectedSlotId: null,
      needsHuman: false,
      turnCount: 0,
    };
  }
  if (channel === 'whatsapp' && tenant.key === 'assured-rewards' && !conversation.userId) {
    const phone = verifiedPhoneOf(contactPhone, externalUserId);
    const userId = phone ? await lookupUserIdByPhone(phone) : null;
    if (userId) convPatch.userId = userId;
  }
  if (Object.keys(convPatch).length) conversation = await store.conversations.update(conversation.id, convPatch);
  conversation.metadata = { ...(conversation.metadata || {}) };

  // (3) guardrails on inbound text
  const interactive = normalizeInteractive(input.interactive);
  const rawText = String(input.text != null && input.text !== '' ? input.text : interactive ? interactive.title : '').slice(0, 4000);
  const { text: safeText, redactions } = guardrails.scanAndRedact(rawText);
  const detected = guardrails.detectLanguage(safeText);
  const confident = detected !== 'en' || safeText.split(/\s+/).filter(Boolean).length >= 3;
  const language = confident ? detected : conversation.language || detected;

  // (4) store inbound
  const inboundPayload = {};
  if (interactive) inboundPayload.interactive = interactive;
  if (redactions.length) inboundPayload.redactions = redactions;
  let inboundMessage;
  try {
    inboundMessage = await store.messages.create({
      conversationId: conversation.id,
      direction: 'inbound',
      sender: 'customer',
      type: 'text',
      text: safeText,
      payload: Object.keys(inboundPayload).length ? inboundPayload : null,
      externalMessageId: externalMessageId || undefined,
      deliveryStatus: 'received',
    });
  } catch (err) {
    if (externalMessageId && isUniqueViolation(err)) return duplicateResult();
    throw err;
  }
  conversation.messageCount = (conversation.messageCount || 0) + 1;
  if (reopened) {
    // Uses the store's own timestamp so ordering never depends on the server clock.
    conversation.metadata.historyCutoffAt = new Date(inboundMessage.createdAt || now).toISOString();
  }

  const meta = conversation.metadata;
  const deliveryStatus = channel === 'whatsapp' ? 'pending' : 'simulated';
  const baseResult = { duplicate: false, inboundMessage, trace: null, lead: null };

  const finishSimple = async ({ text, buttons, intent, guardrailTags, metadataPatch, handledBy }) => {
    const turnId = crypto.randomUUID();
    const latencyMs = Date.now() - started;
    const composed = composeReplies({ tenant, text, buttons, turnState: { offeredSlots: [], calculations: [] }, metadata: meta, now, intent });
    const trace = {
      turnId,
      engine: 'fallback',
      model: null,
      fallbackReason: null,
      latencyMs,
      iterations: 0,
      usage: emptyUsage(),
      intent,
      steps: [],
      kbHits: [],
      lead: null,
      guardrails: guardrailTags,
    };
    const replies = [];
    for (let i = 0; i < composed.drafts.length; i += 1) {
      const d = composed.drafts[i];
      // eslint-disable-next-line no-await-in-loop
      replies.push(await store.messages.create({
        conversationId: conversation.id,
        direction: 'outbound',
        sender: 'ai',
        type: d.type,
        text: d.text,
        payload: d.payload,
        trace: i === 0 ? trace : null,
        engine: 'fallback',
        model: null,
        latencyMs: i === 0 ? latencyMs : null,
        inputTokens: i === 0 ? 0 : null,
        outputTokens: i === 0 ? 0 : null,
        deliveryStatus,
      }));
    }
    const updated = await store.conversations.update(conversation.id, {
      metadata: { ...meta, ...(metadataPatch || {}), lastIntent: intent, lastTurnAt: now.toISOString() },
      ...(confident && language !== conversation.language ? { language } : {}),
    });
    const lead = await store.leads.getByConversation(conversation.id).catch(() => null);
    return { ...baseResult, conversation: updated, replies, trace, lead, handledBy };
  };

  const silent = async (handledBy) => {
    let current = conversation;
    if (reopened) {
      try {
        current = await store.conversations.update(conversation.id, { metadata: meta });
      } catch (err) {
        log.warn(`conversation update failed: ${err && err.message}`);
      }
    }
    return { ...baseResult, conversation: current, replies: [], handledBy };
  };

  // (5) opt-out / opt-in
  const optCommand = guardrails.detectOptCommand(safeText);
  if (optCommand === 'opt_out') {
    if (meta.optedOut) return silent('opted_out');
    return finishSimple({
      text: guardrails.optOutConfirmation(tenant, language),
      intent: 'opt_out',
      guardrailTags: ['opt_out'],
      metadataPatch: { optedOut: true, optedOutAt: now.toISOString(), fallbackState: null },
      handledBy: 'opted_out',
    });
  }
  if (meta.optedOut) {
    if (optCommand !== 'opt_in') return silent('opted_out');
    const { mainMenuButtons } = require('./fallbackEngine'); // eslint-disable-line global-require
    return finishSimple({
      text: guardrails.optInConfirmation(tenant, language),
      buttons: mainMenuButtons(tenant),
      intent: 'opt_in',
      guardrailTags: ['opt_in'],
      metadataPatch: { optedOut: false, optedInAt: now.toISOString() },
      handledBy: 'fallback',
    });
  }

  // (6) human takeover -> the agent replies, not the AI
  if (conversation.status === 'human_takeover') return silent('human_pending');

  // (7) AI turn
  const turnId = crypto.randomUUID();
  const turnState = toolsRegistry.createTurnState({ turnId, conversation, getStore: runtime.getStore });
  const history = applyHistoryCutoff(
    await store.messages.listByConversation(conversation.id, { limit: cfg.historyMessages + 1 }),
    meta
  );
  const isFirstMessage = reopened || computeIsFirstMessage(history, inboundMessage.id);
  let lead = await store.leads.getByConversation(conversation.id);
  const intent = optCommand === 'opt_in' ? 'greeting' : classifyIntent(safeText, tenant, { interactive });

  let selectedSlotId = null;
  if (interactive && interactive.id.startsWith('slot_')) {
    selectedSlotId = interactive.id;
    turnState.patchMetadata({ selectedSlotId });
  } else if (meta.selectedSlotId) {
    selectedSlotId = meta.selectedSlotId;
  }
  const lastSlots = Array.isArray(meta.lastSlots) ? meta.lastSlots : [];
  const selectedSlot = selectedSlotId ? lastSlots.find((s) => s.slotId === selectedSlotId) || null : null;
  const upcomingBooking = await getUpcomingBooking(conversation.id, now);

  const ctx = {
    tenant,
    conversation,
    lead,
    store,
    channel,
    turnState,
    now,
    config: cfg,
    allowGenericName: false,
    services: {
      bookingService: runtime.getBookingService(),
      notificationService: runtime.getNotificationService(),
      leadService,
    },
  };

  let preEscalation = null;
  if (intent === 'human_agent') {
    const { output } = await toolsRegistry.executeTool(
      'escalate_to_human',
      { reason: `Customer asked for a person: "${truncate(safeText, 120)}"`, urgency: 'normal' },
      ctx
    );
    preEscalation = {
      alreadyEscalated: Boolean(output && output.alreadyEscalated),
      withinHours: output ? output.withinTeamHours !== false : true,
      teamHours: tenant.supportHours,
    };
  }

  const userText = interactive && interactive.id.startsWith('slot_') ? `I'll take the ${interactive.title || 'selected'} slot.` : safeText;
  let engine = 'fallback';
  let fallbackReason = null;
  let model = null;
  let iterations = 0;
  const usage = emptyUsage();
  let replyText = '';
  let replyButtons = null;
  let finalIntent = intent;
  let skipDisclaimer = false;

  const runFallback = async (reason) => {
    fallbackReason = reason;
    engine = 'fallback';
    try {
      const fb = await runFallbackTurn({
        tenant,
        conversation,
        lead: ctx.lead || lead,
        text: safeText,
        interactive,
        intent,
        ctx,
        isFirstMessage,
        language,
        upcomingBooking,
        selectedSlotId,
        preEscalation,
        redactions,
      });
      replyText = fb.text;
      replyButtons = fb.buttons;
      finalIntent = fb.intent || intent;
      skipDisclaimer = Boolean(fb.noDisclaimer);
    } catch (err) {
      log.error(`fallback engine failed: ${err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err}`);
      replyText =
        language === 'en'
          ? "Sorry, I'm having trouble right now. Please try again in a moment, or type AGENT to reach our team."
          : 'Maaf kijiye, abhi thodi dikkat aa rahi hai. Thodi der baad try karein, ya team se baat karne ke liye AGENT likhein.';
      replyButtons = [];
    }
  };

  if (claude.isConfigured()) {
    const dynamicContext = buildDynamicContext({
      tenant,
      conversation,
      lead,
      channel,
      now,
      isFirstMessage,
      turnNumber: (meta.turnCount || 0) + 1,
      upcomingBooking,
      selectedSlotId,
      selectedSlot,
      redactions,
      preEscalation,
      language,
      optedBackIn: false,
    });
    const messages = buildHistoryMessages(history, {
      currentMessageId: inboundMessage.id,
      currentUserText: userText,
      limit: cfg.historyMessages,
    });
    let result;
    try {
      result = await runClaudeTurn({ tenant, systemDynamic: dynamicContext, messages, ctx });
    } catch (err) {
      log.error(`Claude turn crashed: ${err && err.message}`);
      result = { ok: false, reason: 'api_error', iterations: 0, usage: emptyUsage(), model: cfg.model };
    }
    iterations = result.iterations || 0;
    addUsage(usage, result.usage || emptyUsage());
    model = result.model || cfg.model;
    if (result.ok) {
      engine = 'claude';
      replyText = result.text;
    } else {
      const salvage = salvageText(turnState, tenant, language);
      if (salvage) {
        engine = 'fallback';
        fallbackReason = result.reason;
        replyText = salvage;
      } else {
        await runFallback(result.reason);
      }
    }
  } else {
    await runFallback('no_api_key');
  }

  // (8) compose
  const privacyNotice = redactions.length ? guardrails.privacyWarning(redactions, language) : null;
  const composed = composeReplies({
    tenant,
    text: replyText,
    buttons: engine === 'fallback' ? replyButtons : null,
    turnState,
    metadata: conversation.metadata,
    now,
    privacyNotice,
    isFirstMessage,
    intent: finalIntent,
    skipDisclaimer,
  });

  // (9a) lead refresh (before storing replies so the trace carries the score)
  const hasBooking = Boolean(turnState.booking || (upcomingBooking && !turnState.cancelledBooking));
  try {
    const existing = turnState.lead || ctx.lead || lead;
    const fields = {};
    if (!existing || !existing.name) {
      if (leadService.isUsableName(conversation.contactName)) fields.name = conversation.contactName;
    }
    lead = await leadService.upsertLeadProfile({
      conversation: { ...conversation, messageCount: (conversation.messageCount || 0) + composed.drafts.length },
      fields,
      signals: { hasBooking },
    });
  } catch (err) {
    log.warn(`lead refresh failed: ${err && err.message}`);
    lead = turnState.lead || ctx.lead || lead || null;
  }

  const latencyMs = Date.now() - started;
  const trace = {
    turnId,
    engine,
    model: engine === 'claude' ? model : null,
    fallbackReason,
    latencyMs,
    iterations,
    usage: roundUsage(usage),
    intent: finalIntent,
    steps: turnState.steps,
    kbHits: turnState.kbHits,
    lead: lead ? { score: lead.score, stage: lead.intentStage } : null,
    guardrails: [
      ...redactions.map((r) => `pii_redacted:${r}`),
      ...composed.guardrails,
      ...(preEscalation || turnState.escalated ? ['escalated'] : []),
    ],
  };
  if (engine === 'fallback' && model && fallbackReason && fallbackReason !== 'no_api_key') trace.attemptedModel = model;

  // (8b) store replies
  const replies = [];
  for (let i = 0; i < composed.drafts.length; i += 1) {
    const d = composed.drafts[i];
    // eslint-disable-next-line no-await-in-loop
    replies.push(await store.messages.create({
      conversationId: conversation.id,
      direction: 'outbound',
      sender: 'ai',
      type: d.type,
      text: d.text,
      payload: d.payload,
      trace: i === 0 ? trace : null,
      engine,
      model: engine === 'claude' ? model : null,
      latencyMs: i === 0 ? latencyMs : null,
      inputTokens: i === 0 ? usage.inputTokens : null,
      outputTokens: i === 0 ? usage.outputTokens : null,
      deliveryStatus,
    }));
  }

  // (9b) conversation metadata
  await turnState._write;
  const finalMeta = {
    ...conversation.metadata,
    ...composed.metadataPatch,
    lastIntent: finalIntent,
    ...(TOPIC_INTENTS.has(finalIntent) ? { lastTopicIntent: finalIntent } : {}),
    turnCount: (meta.turnCount || 0) + 1,
    lastTurnAt: now.toISOString(),
    language,
  };
  // New slots on screen (fresh offer, or alternatives after SLOT_TAKEN) supersede any earlier pick.
  if (turnState.offeredSlots.length && !turnState.booking) finalMeta.selectedSlotId = null;
  const convUpdate = { metadata: finalMeta };
  if (confident && language !== conversation.language) convUpdate.language = language;
  if (turnState.linkedUserId && !conversation.userId) convUpdate.userId = turnState.linkedUserId;
  let updatedConversation = conversation;
  try {
    updatedConversation = await store.conversations.update(conversation.id, convUpdate);
  } catch (err) {
    log.warn(`conversation update failed: ${err && err.message}`);
  }

  return {
    duplicate: false,
    conversation: updatedConversation,
    inboundMessage,
    replies,
    trace,
    lead,
    handledBy: engine,
  };
}

// ------------------------------------------------------------------ test hooks

/**
 * Replace platform dependencies with fakes. Only keys present in `deps` are changed;
 * pass a key with `undefined` to restore the real module.
 *   { store, bookingService, notificationService, prisma, now: () => Date, claudeClient }
 * claudeClient is a fake Anthropic SDK client ({ beta: { messages: { create } } }) or null (= no API key).
 */
function __setDepsForTests(deps = {}) {
  const { claudeClient, ...rest } = deps;
  runtime.setTestDeps(rest);
  if (Object.prototype.hasOwnProperty.call(deps, 'claudeClient')) claude.__setClientForTests(claudeClient);
}

function __resetForTests() {
  runtime.resetTestDeps();
  claude.__setClientForTests(undefined);
  inFlight.clear();
  contactLocks.clear();
  userLinkCache.clear();
  nonStrictTenants.clear();
  // eslint-disable-next-line global-require
  require('./tools/getAvailableSlots').__resetForTests();
  // eslint-disable-next-line global-require
  require('../knowledge/retriever').__resetForTests();
}

module.exports = {
  processInboundMessage,
  buildHistoryMessages,
  computeIsFirstMessage,
  sanitizeAssistantContent,
  INTENT_LABELS,
  __setDepsForTests,
  __resetForTests,
};
