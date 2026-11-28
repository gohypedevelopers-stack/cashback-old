'use strict';

/**
 * Advisor-console analytics (ARCHITECTURE.md §11): overview KPIs, activity feed, system status.
 * Everything is computed from store.stats.window() rows; days are IST calendar days.
 */

const { getStore, getStoreStatus, getPlatformSettings } = require('../store');
const { istDayStartMs, istDayKey } = require('./bookingService');

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE_NOW_MS = 15 * 60 * 1000;
const FEED_MAX_LOOKBACK_MS = 7 * DAY_MS;
const FEED_LIMIT = 60;
const RECENT_LIMIT = 12;

const STAGE_RANK = { new: 0, engaged: 1, qualified: 2, booked: 3, converted: 4 };
const FUNNEL = [
  { stage: 'new', label: 'Leads captured' },
  { stage: 'engaged', label: 'Engaged' },
  { stage: 'qualified', label: 'Qualified' },
  { stage: 'booked', label: 'Call booked' },
  { stage: 'converted', label: 'Converted' },
];
const STAGE_LABELS = { new: 'New', engaged: 'Engaged', qualified: 'Qualified', booked: 'Call booked', converted: 'Converted', lost: 'Lost' };
const ESCALATION_STEP_RE = /escalat|handoff|hand_off|human/i;
const ROUTINE_INTENTS = new Set(['greeting', 'thanks', 'other', 'off_topic', 'opt_in', 'opt_out']);

const getIntentLabels = () => {
  try {
    const { INTENT_LABELS } = require('../engine/intentClassifier');
    return INTENT_LABELS && typeof INTENT_LABELS === 'object' ? INTENT_LABELS : {};
  } catch {
    return {};
  }
};

const humanize = (key) =>
  String(key || 'other')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

const intentLabel = (intent, labels = getIntentLabels()) => labels[intent] || humanize(intent);

const round = (value, digits = 0) => {
  const f = 10 ** digits;
  return Math.round((Number(value) || 0) * f) / f;
};

const ratio = (part, whole) => (whole > 0 ? round(part / whole, 4) : 0);

const time = (value) => (value instanceof Date ? value.getTime() : new Date(value).getTime());

const contactLabel = (conversation) => {
  if (!conversation) return 'A customer';
  if (conversation.contactName) return conversation.contactName;
  const digits = String(conversation.contactPhone || conversation.externalUserId || '').replace(/\D/g, '');
  if (conversation.channel === 'simulator' || !digits) return 'Web visitor';
  return `+${digits.slice(0, Math.max(0, digits.length - 10))} •••• ${digits.slice(-4)}`.replace(/^\+ /, '');
};

const channelLabel = (channel) => (channel === 'whatsapp' ? 'WhatsApp' : 'the web simulator');

const formatMs = (ms) => {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)} s`;
};

const bookingWhen = (booking) => {
  try {
    const { formatSlotLabel } = require('./bookingService');
    return formatSlotLabel(new Date(booking.startAt));
  } catch {
    return new Date(booking.startAt).toISOString();
  }
};

// ---------------------------------------------------------------------------
// Conversation classification helpers
// ---------------------------------------------------------------------------

const indexMessages = (messages) => {
  const byConversation = new Map();
  for (const message of messages) {
    if (!byConversation.has(message.conversationId)) byConversation.set(message.conversationId, []);
    byConversation.get(message.conversationId).push(message);
  }
  return byConversation;
};

const isTakeoverNotice = (message) => message.type === 'notice' && message.payload && message.payload.event === 'takeover';
const hasEscalationStep = (message) =>
  Boolean(message.trace && (message.trace.needsHuman || (message.trace.steps || []).some((step) => ESCALATION_STEP_RE.test(String(step.name || '')))));

const conversationHadTakeover = (conversation, messages) =>
  conversation.status === 'human_takeover' || messages.some((m) => isTakeoverNotice(m) || m.sender === 'agent');

const conversationNeedsHuman = (conversation, messages) => {
  const metadata = conversation.metadata || {};
  return Boolean(metadata.needsHuman || metadata.escalated || metadata.escalatedAt || messages.some(hasEscalationStep));
};

// ---------------------------------------------------------------------------
// Activity events
// ---------------------------------------------------------------------------

const buildEvents = (stats, { since, labels = getIntentLabels() }) => {
  const sinceMs = time(since);
  const conversationsById = new Map(stats.conversations.map((c) => [c.id, c]));
  const events = [];
  const push = (event) => {
    if (time(event.at) >= sinceMs) events.push({ ...event, at: new Date(event.at).toISOString() });
  };

  for (const conversation of stats.conversations) {
    push({
      id: `conv_${conversation.id}`,
      type: 'message',
      at: conversation.createdAt,
      tenantKey: conversation.tenantKey,
      conversationId: conversation.id,
      title: 'New conversation',
      detail: `${contactLabel(conversation)} started chatting on ${channelLabel(conversation.channel)}`,
    });
  }

  const handedOff = new Set();
  for (const message of stats.messages) {
    const conversation = conversationsById.get(message.conversationId);
    const tenantKey = conversation ? conversation.tenantKey : null;
    if (isTakeoverNotice(message)) {
      const agent = message.payload.agentName || 'An advisor';
      push({
        id: `takeover_${message.id}`,
        type: 'takeover',
        at: message.createdAt,
        tenantKey,
        conversationId: message.conversationId,
        title: `${agent} took over`,
        detail: `Live chat with ${contactLabel(conversation)}`,
      });
      continue;
    }
    if (message.sender !== 'ai' || !message.trace) continue;
    if (hasEscalationStep(message)) {
      handedOff.add(message.conversationId);
      push({
        id: `handoff_${message.id}`,
        type: 'handoff',
        at: message.createdAt,
        tenantKey,
        conversationId: message.conversationId,
        title: 'Customer asked for a human',
        detail: `${contactLabel(conversation)} · the advisor team was alerted`,
      });
    }
    const steps = (message.trace.steps || []).filter((step) => step.kind === 'tool' || !step.kind);
    const intent = message.trace.intent || 'other';
    if (!steps.length && ROUTINE_INTENTS.has(intent)) continue;
    const toolLabels = [...new Set(steps.map((step) => step.label || humanize(step.name)).filter(Boolean))].slice(0, 3);
    const latency = formatMs(message.trace.latencyMs ?? message.latencyMs);
    push({
      id: `turn_${message.id}`,
      type: 'message',
      at: message.createdAt,
      tenantKey,
      conversationId: message.conversationId,
      title: `AI answered · ${intentLabel(intent, labels)}`,
      detail: [contactLabel(conversation), toolLabels.length ? toolLabels.join(', ') : null, latency ? `replied in ${latency}` : null]
        .filter(Boolean)
        .join(' · '),
    });
  }

  for (const conversation of stats.conversations) {
    const metadata = conversation.metadata || {};
    if (!metadata.needsHumanAt || handedOff.has(conversation.id)) continue;
    push({
      id: `handoff_${conversation.id}_${new Date(metadata.needsHumanAt).getTime()}`,
      type: 'handoff',
      at: metadata.needsHumanAt,
      tenantKey: conversation.tenantKey,
      conversationId: conversation.id,
      title: 'Customer asked for a human',
      detail: [contactLabel(conversation), metadata.needsHumanReason ? String(metadata.needsHumanReason).slice(0, 80) : 'the advisor team was alerted']
        .filter(Boolean)
        .join(' · '),
    });
  }

  for (const lead of stats.leads) {
    if ((STAGE_RANK[lead.intentStage] ?? -1) < STAGE_RANK.qualified) continue;
    const conversation = conversationsById.get(lead.conversationId);
    const interest = Array.isArray(lead.goals) && lead.goals.length ? lead.goals.slice(0, 2).join(', ') : Array.isArray(lead.interests) ? lead.interests.slice(0, 2).join(', ') : null;
    push({
      id: `lead_${lead.id}_${lead.intentStage}`,
      type: 'lead',
      at: lead.lastActivityAt || lead.updatedAt,
      tenantKey: lead.tenantKey,
      conversationId: lead.conversationId,
      title: `Lead ${STAGE_LABELS[lead.intentStage] ? STAGE_LABELS[lead.intentStage].toLowerCase() : lead.intentStage} · score ${lead.score}`,
      detail: [lead.name || contactLabel(conversation), lead.company, interest].filter(Boolean).join(' · '),
    });
  }

  for (const booking of stats.bookings) {
    push({
      id: `booking_${booking.id}`,
      type: 'booking',
      at: booking.createdAt,
      tenantKey: booking.tenantKey,
      conversationId: booking.conversationId,
      title: 'Advisor call booked',
      detail: `${booking.customerName} with ${(booking.advisor && booking.advisor.name) || 'an advisor'} · ${bookingWhen(booking)}`,
    });
  }

  events.sort((a, b) => time(b.at) - time(a.at) || (a.id < b.id ? -1 : 1));
  return events;
};

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

const getOverview = async ({ tenantKey, days, now } = {}) => {
  const store = await getStore();
  const nowDate = now ? new Date(now) : new Date();
  const nowMs = nowDate.getTime();
  const dayCount = Math.max(1, Math.min(90, Math.floor(Number(days) || 7)));
  const fromMs = istDayStartMs(nowMs) - (dayCount - 1) * DAY_MS;
  const from = new Date(fromMs);
  const stats = await store.stats.window({ tenantKey: tenantKey || undefined, from, to: nowDate });
  const labels = getIntentLabels();
  const settings = getPlatformSettings();

  const conversations = stats.conversations;
  const messages = stats.messages;
  const messagesByConversation = indexMessages(messages);
  const conversationIds = new Set(conversations.map((c) => c.id));

  const aiMessages = messages.filter((m) => m.sender === 'ai');
  const tracedAi = aiMessages.filter((m) => m.trace);
  const latencies = tracedAi.map((m) => Number(m.trace.latencyMs ?? m.latencyMs)).filter((n) => Number.isFinite(n) && n > 0);
  const totalCostUsd = tracedAi.reduce((sum, m) => sum + (Number(m.trace.usage && m.trace.usage.costUsd) || 0), 0);

  let takeovers = 0;
  let resolvedByAi = 0;
  for (const conversation of conversations) {
    const list = messagesByConversation.get(conversation.id) || [];
    const tookOver = conversationHadTakeover(conversation, list);
    if (tookOver) takeovers += 1;
    if (!tookOver && !conversationNeedsHuman(conversation, list)) resolvedByAi += 1;
  }

  const activeBookings = stats.bookings.filter((b) => b.status !== 'cancelled');
  const bookedConversationIds = new Set(activeBookings.map((b) => b.conversationId).filter((id) => id && conversationIds.has(id)));
  const bookingsCreated = activeBookings.filter((b) => time(b.createdAt) >= fromMs && time(b.createdAt) <= nowMs);
  const upcomingBookings = stats.bookings.filter((b) => b.status === 'confirmed' && time(b.startAt) >= nowMs);

  const leads = stats.leads;
  const qualifiedLeads = leads.filter((lead) => (STAGE_RANK[lead.intentStage] ?? -1) >= STAGE_RANK.qualified);

  // Timeseries per IST day.
  const buckets = [];
  const bucketIndex = new Map();
  for (let i = 0; i < dayCount; i += 1) {
    const date = istDayKey(fromMs + i * DAY_MS);
    bucketIndex.set(date, buckets.length);
    buckets.push({ date, conversations: 0, messages: 0, leads: 0, bookings: 0, _conversationIds: new Set() });
  }
  const bucketFor = (value) => {
    const index = bucketIndex.get(istDayKey(time(value)));
    return index === undefined ? null : buckets[index];
  };
  for (const message of messages) {
    const bucket = bucketFor(message.createdAt);
    if (!bucket) continue;
    bucket.messages += 1;
    bucket._conversationIds.add(message.conversationId);
  }
  for (const lead of leads) {
    const bucket = time(lead.createdAt) >= fromMs ? bucketFor(lead.createdAt) : null;
    if (bucket) bucket.leads += 1;
  }
  for (const booking of bookingsCreated) {
    const bucket = bucketFor(booking.createdAt);
    if (bucket) bucket.bookings += 1;
  }
  const timeseries = buckets.map(({ _conversationIds, ...bucket }) => ({ ...bucket, conversations: _conversationIds.size }));

  // Intents of AI turns.
  const intentCounts = new Map();
  for (const message of tracedAi) {
    const intent = message.trace.intent || 'other';
    intentCounts.set(intent, (intentCounts.get(intent) || 0) + 1);
  }
  const intents = [...intentCounts.entries()]
    .map(([intent, count]) => ({ intent, label: intentLabel(intent, labels), count }))
    .sort((a, b) => b.count - a.count || (a.intent < b.intent ? -1 : 1))
    .slice(0, 10);

  const funnel = FUNNEL.map(({ stage, label }, index) => ({
    stage,
    label,
    count: leads.filter((lead) => index === 0 || (STAGE_RANK[lead.intentStage] ?? -1) >= index).length,
  }));

  const channelCounts = { whatsapp: 0, simulator: 0 };
  for (const conversation of conversations) channelCounts[conversation.channel] = (channelCounts[conversation.channel] || 0) + 1;
  const channels = Object.entries(channelCounts).map(([channel, count]) => ({ channel, count }));

  const conversationCount = conversations.length;
  const kpis = {
    conversations: conversationCount,
    newConversations: conversations.filter((c) => time(c.createdAt) >= fromMs).length,
    activeNow: conversations.filter((c) => c.status !== 'closed' && nowMs - time(c.lastMessageAt) <= ACTIVE_NOW_MS).length,
    messagesHandled: messages.length,
    aiMessages: aiMessages.length,
    humanMessages: messages.filter((m) => m.sender === 'agent').length,
    aiResolutionRate: ratio(resolvedByAi, conversationCount),
    avgResponseMs: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0,
    leads: leads.length,
    qualifiedLeads: qualifiedLeads.length,
    bookings: bookingsCreated.length,
    upcomingBookings: upcomingBookings.length,
    bookingConversionRate: ratio(bookedConversationIds.size, conversationCount),
    humanTakeovers: takeovers,
    totalCostUsd: round(totalCostUsd, 6),
    costPerConversationInr: round((totalCostUsd * settings.usdInr) / Math.max(1, conversationCount), 2),
  };

  return {
    range: { from: from.toISOString(), to: nowDate.toISOString(), days: dayCount },
    kpis,
    timeseries,
    intents,
    funnel,
    channels,
    recent: buildEvents(stats, { since: from, labels }).slice(0, RECENT_LIMIT),
    usdInr: settings.usdInr,
    sampleData: conversations.some((c) => c.metadata && c.metadata.sample),
  };
};

// ---------------------------------------------------------------------------
// Feed
// ---------------------------------------------------------------------------

const getFeed = async ({ tenantKey, since, now } = {}) => {
  const store = await getStore();
  const nowDate = now ? new Date(now) : new Date();
  const nowMs = nowDate.getTime();
  let sinceMs = since ? time(since) : NaN;
  if (!Number.isFinite(sinceMs)) sinceMs = nowMs - DAY_MS;
  sinceMs = Math.max(sinceMs, nowMs - FEED_MAX_LOOKBACK_MS);
  const sinceDate = new Date(sinceMs);
  const stats = await store.stats.window({ tenantKey: tenantKey || undefined, from: sinceDate, to: nowDate });
  return { now: nowDate.toISOString(), events: buildEvents(stats, { since: sinceDate }).slice(0, FEED_LIMIT) };
};

// ---------------------------------------------------------------------------
// System status (§11 /console/system)
// ---------------------------------------------------------------------------

const maskId = (value) => {
  const s = String(value || '');
  return s ? `***${s.slice(-4)}` : null;
};

const listPublicTenants = () => {
  try {
    const tenants = require('../tenants');
    return tenants.listTenants().map((tenant) => tenants.toPublicTenant(tenant));
  } catch {
    return [];
  }
};

const modelInfo = () => {
  try {
    const info = require('../llm/claudeClient').getModelInfo();
    if (info && typeof info === 'object') return info;
  } catch {
    // engine module not available yet
  }
  let cfg = {};
  try {
    cfg = require('../config').getAiConfig();
  } catch {
    cfg = {};
  }
  return {
    provider: 'anthropic',
    model: cfg.model || process.env.AI_MODEL || 'claude-opus-5-5',
    effort: cfg.effort || process.env.AI_EFFORT || 'low',
    fastMode: Boolean(cfg.fastMode),
    configured: Boolean(cfg.llmConfigured || String(process.env.ANTHROPIC_API_KEY || process.env.OPENROUTER_API_KEY || '').trim()),
  };
};

const packageVersion = () => {
  try {
    return require('../../../package.json').version || null;
  } catch {
    return null;
  }
};

const getSystemStatus = async () => {
  const settings = getPlatformSettings();
  const { getWhatsAppChannelConfig } = require('../channels/whatsappClient');
  const wa = getWhatsAppChannelConfig();
  const info = modelInfo();
  const tenantMap = {};
  for (const [phoneNumberId, tenantKey] of Object.entries(settings.whatsappTenantMap)) tenantMap[maskId(phoneNumberId)] = tenantKey;
  return {
    llm: {
      provider: info.provider || 'anthropic',
      configured: Boolean(info.configured),
      model: info.model || null,
      effort: info.effort || null,
      fastMode: Boolean(info.fastMode),
    },
    whatsapp: {
      configured: wa.configured,
      autoReply: settings.whatsappAutoReply,
      phoneNumberIdMasked: maskId(wa.phoneNumberId),
      displayNumber: settings.whatsappDisplayNumber,
      webhookPath: '/api/webhooks/whatsapp',
      signatureVerification: Boolean(settings.whatsappAppSecret),
      defaultTenant: settings.whatsappDefaultTenant,
      tenantMap,
      demoTenantsAllowed: settings.whatsappDemoTenantsAllowed,
      demoAllowlistCount: settings.whatsappDemoAllowlistCount,
    },
    store: await getStoreStatus(),
    simulator: { enabled: settings.simulatorEnabled, rateLimit: settings.simulatorRateLimit },
    reminders: { enabled: settings.remindersEnabled },
    tenants: listPublicTenants(),
    serverTime: new Date().toISOString(),
    version: packageVersion(),
  };
};

module.exports = { getOverview, getFeed, getSystemStatus, buildEvents, intentLabel };
