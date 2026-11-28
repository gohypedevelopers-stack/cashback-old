'use strict';

/**
 * WhatsApp webhook handler: handleWhatsAppWebhook(body, { rawBody, signature }).
 *
 * 1. Verifies X-Hub-Signature-256 when WHATSAPP_APP_SECRET is set (mismatch -> log + drop).
 * 2. Applies delivery statuses to stored outbound messages.
 * 3. When AI auto-reply is on, processes each inbound message sequentially per contact:
 *    read receipt + typing indicator -> resolve tenant -> engine.processInboundMessage ->
 *    deliver the replies in order -> record wamid + delivery status on each stored reply.
 * Never throws. Phone numbers are masked in every log line.
 *
 * Also exports the delivery helpers used by the console routes and the reminder worker.
 */

const crypto = require('node:crypto');
const { parseWebhookPayload } = require('./whatsappInbound');
const { renderMessage } = require('./whatsappRenderer');
const whatsappClient = require('./whatsappClient');
const { getStore, getPlatformSettings } = require('../store');

const { maskPhone } = whatsappClient;
const WINDOW_24H_MS = 24 * 60 * 60 * 1000;
const UNSUPPORTED_REPLY_COOLDOWN_MS = 10 * 60 * 1000;
const UNSUPPORTED_REPLY =
  "Sorry, I can only read text messages for now 🙏 Please type your question and I'll help you right away.";

// ---------------------------------------------------------------------------
// Signature
// ---------------------------------------------------------------------------

/** (rawBody: Buffer, signatureHeader) -> boolean. True when no app secret is configured. */
const verifyWhatsAppSignature = (rawBody, signatureHeader) => {
  const secret = getPlatformSettings().whatsappAppSecret;
  if (!secret) return true;
  const body = Buffer.isBuffer(rawBody) ? rawBody : typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : null;
  if (!body) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(String(signatureHeader || '').trim());
  if (!match) return false;
  const expected = crypto.createHmac('sha256', secret).update(body).digest();
  const received = Buffer.from(match[1].toLowerCase(), 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const isWithin24hWindow = (conversation, now = Date.now()) => {
  if (!conversation || !conversation.lastInboundAt) return false;
  const last = new Date(conversation.lastInboundAt).getTime();
  return Number.isFinite(last) && now - last < WINDOW_24H_MS;
};

const resolveTenant = ({ phoneNumberId, text, lastTenantKey, fromWaId }) => {
  try {
    const tenants = require('../tenants');
    if (typeof tenants.resolveTenantForInbound === 'function') {
      // fromWaId lets the engine keep demo tenants off the public number (AI_WHATSAPP_DEMO_ALLOWLIST / AI_WHATSAPP_ALLOW_DEMO_TENANTS).
      const resolved = tenants.resolveTenantForInbound({ phoneNumberId, text, lastTenantKey, fromWaId: String(fromWaId || '').replace(/\D/g, '') || null });
      if (resolved && resolved.tenantKey) return { tenantKey: resolved.tenantKey, switched: Boolean(resolved.switched) };
    }
  } catch (error) {
    console.warn('[AI WhatsApp] resolveTenantForInbound failed, using defaults:', error.message);
  }
  const settings = getPlatformSettings();
  const mapped = phoneNumberId ? settings.whatsappTenantMap[phoneNumberId] : null;
  return { tenantKey: mapped || lastTenantKey || settings.whatsappDefaultTenant, switched: false };
};

/** The business number a conversation should be answered from. */
const phoneNumberIdFor = (conversation) => {
  const metadata = conversation && conversation.metadata;
  if (metadata && typeof metadata.whatsappPhoneNumberId === 'string' && metadata.whatsappPhoneNumberId) {
    return metadata.whatsappPhoneNumberId;
  }
  const map = getPlatformSettings().whatsappTenantMap;
  const entry = Object.entries(map).find(([, tenantKey]) => conversation && tenantKey === conversation.tenantKey);
  return entry ? entry[0] : undefined; // undefined -> WHATSAPP_PHONE_NUMBER_ID
};

const rememberPhoneNumberId = async (store, conversation, phoneNumberId) => {
  if (!conversation || !phoneNumberId) return;
  if (conversation.metadata && conversation.metadata.whatsappPhoneNumberId === phoneNumberId) return;
  try {
    const fresh = (await store.conversations.getById(conversation.id)) || conversation;
    const metadata = fresh.metadata && typeof fresh.metadata === 'object' ? fresh.metadata : {};
    if (metadata.whatsappPhoneNumberId === phoneNumberId) return;
    await store.conversations.update(conversation.id, { metadata: { ...metadata, whatsappPhoneNumberId: phoneNumberId } });
  } catch (error) {
    console.warn('[AI WhatsApp] Could not remember the business number for a conversation:', error.message);
  }
};

const safeUpdateMessage = async (store, id, patch) => {
  try {
    return await store.messages.update(id, patch);
  } catch (error) {
    console.warn('[AI WhatsApp] Could not record delivery status:', error.message);
    return null;
  }
};

/**
 * Sends stored outbound messages in order and records wamid + delivery status on each.
 * Stops at the first failure (later replies are marked failed so the console shows it).
 */
const deliverStoredMessages = async (store, { to, phoneNumberId, messages }) => {
  const results = [];
  let failed = false;
  for (const message of messages || []) {
    if (!message || message.direction !== 'outbound') continue;
    if (failed) {
      await safeUpdateMessage(store, message.id, { deliveryStatus: 'failed' });
      results.push({ id: message.id, ok: false, error: 'skipped after an earlier failure' });
      continue;
    }
    const payloads = renderMessage(message);
    if (!payloads.length) continue;
    let lastId = null;
    let error = null;
    let errorCode = null;
    for (const payload of payloads) {
      const sent = await whatsappClient.sendMessage({ to, payload, phoneNumberId });
      if (!sent.ok) {
        error = sent.error || 'send failed';
        errorCode = sent.code || null;
        break;
      }
      lastId = sent.id || lastId;
    }
    failed = Boolean(error);
    const updated = await safeUpdateMessage(store, message.id, {
      ...(lastId ? { externalMessageId: lastId } : {}),
      deliveryStatus: error ? 'failed' : 'sent',
      // Keep Meta's reason (e.g. code 131047 = outside the 24-hour window) for the console and test tools.
      ...(error ? { payload: { ...(message.payload || {}), deliveryError: { message: String(error).slice(0, 300), code: errorCode } } } : {}),
    });
    results.push({ id: message.id, ok: !error, externalMessageId: lastId, error, message: updated });
  }
  return results;
};

/**
 * Delivers one stored outbound message of a WhatsApp conversation (console notices/replies, reminders).
 * Sample (seeded) conversations are never sent to: they are marked "simulated".
 * Resolves to { sent, message, error? }.
 */
const deliverToConversation = async (conversation, message, { store: storeOverride } = {}) => {
  const store = storeOverride || (await getStore());
  if (!conversation || conversation.channel !== 'whatsapp' || !message) return { sent: false, message, error: 'not a WhatsApp conversation' };
  if (conversation.metadata && conversation.metadata.sample) {
    const updated = await safeUpdateMessage(store, message.id, { deliveryStatus: 'simulated' });
    return { sent: false, message: updated || message, error: 'sample conversation (not sent)' };
  }
  const to = conversation.contactPhone || conversation.externalUserId;
  const [result] = await deliverStoredMessages(store, { to, phoneNumberId: phoneNumberIdFor(conversation), messages: [message] });
  if (!result) return { sent: false, message, error: 'nothing to send' };
  return { sent: result.ok, message: result.message || message, error: result.error || undefined };
};

// ---------------------------------------------------------------------------
// Per-contact sequencing
// ---------------------------------------------------------------------------

const chains = new Map();

const runSequential = (key, task) => {
  const previous = chains.get(key) || Promise.resolve();
  const next = previous
    .then(task)
    .catch((error) => console.error('[AI WhatsApp] Processing failed', { contact: maskPhone(key), error: error && error.message }));
  chains.set(key, next);
  next.then(() => {
    if (chains.get(key) === next) chains.delete(key);
  });
  return next;
};

const lastUnsupportedReplyAt = new Map();

const shouldReplyToUnsupported = (waId, now = Date.now()) => {
  const last = lastUnsupportedReplyAt.get(waId) || 0;
  if (now - last < UNSUPPORTED_REPLY_COOLDOWN_MS) return false;
  lastUnsupportedReplyAt.set(waId, now);
  if (lastUnsupportedReplyAt.size > 10000) {
    for (const [key, at] of lastUnsupportedReplyAt) if (now - at > UNSUPPORTED_REPLY_COOLDOWN_MS) lastUnsupportedReplyAt.delete(key);
  }
  return true;
};

// ---------------------------------------------------------------------------
// Inbound processing
// ---------------------------------------------------------------------------

const handleUnsupported = async (store, message) => {
  if (await store.messages.existsByExternalId(message.externalMessageId)) return;
  const previous = await store.conversations.findLatestForContact({ channel: 'whatsapp', externalUserId: message.senderId });
  const { tenantKey } = resolveTenant({
    phoneNumberId: message.phoneNumberId,
    text: '',
    lastTenantKey: previous && previous.tenantKey,
    fromWaId: message.waId,
  });
  const conversation = await store.conversations.findOrCreate({
    tenantKey,
    channel: 'whatsapp',
    externalUserId: message.senderId,
    contactName: message.contactName,
    contactPhone: message.waId || null,
  });
  try {
    await store.messages.create({
      conversationId: conversation.id,
      direction: 'inbound',
      sender: 'customer',
      type: 'text',
      text: `[${message.unsupportedLabel || 'Unsupported message'}]`,
      payload: { unsupported: message.type },
      externalMessageId: message.externalMessageId,
      deliveryStatus: 'received',
    });
  } catch (error) {
    if (error && error.code === 'DUPLICATE_EXTERNAL_ID') return;
    throw error;
  }
  await rememberPhoneNumberId(store, conversation, message.phoneNumberId);
  if (conversation.status === 'human_takeover') return; // the advisor sees it in the console
  if (conversation.metadata && conversation.metadata.optedOut) return;
  if (!shouldReplyToUnsupported(message.senderId)) return;
  whatsappClient.markRead({ messageId: message.externalMessageId, phoneNumberId: message.phoneNumberId, typing: true }).catch(() => {});
  const reply = await store.messages.create({
    conversationId: conversation.id,
    direction: 'outbound',
    sender: 'ai',
    type: 'text',
    text: UNSUPPORTED_REPLY,
    engine: 'fallback',
    deliveryStatus: 'pending',
  });
  await deliverStoredMessages(store, { to: message.senderId, phoneNumberId: message.phoneNumberId, messages: [reply] });
};

const processOne = async (message) => {
  if (message.kind === 'ignored') return;
  const store = await getStore();
  if (message.kind === 'unsupported') {
    await handleUnsupported(store, message);
    return;
  }
  const previous = await store.conversations.findLatestForContact({ channel: 'whatsapp', externalUserId: message.senderId });
  const humanPending = Boolean(previous && previous.status === 'human_takeover');
  // Read receipt + typing indicator (no typing bubble while an advisor owns the chat).
  whatsappClient.markRead({ messageId: message.externalMessageId, phoneNumberId: message.phoneNumberId, typing: !humanPending }).catch(() => {});

  const { tenantKey, switched } = resolveTenant({
    phoneNumberId: message.phoneNumberId,
    text: message.text,
    lastTenantKey: previous ? previous.tenantKey : null,
    fromWaId: message.waId,
  });
  if (switched) console.info('[AI WhatsApp] Contact switched tenant', { contact: maskPhone(message.senderId), tenantKey });

  const { processInboundMessage } = require('../engine');
  const result = await processInboundMessage({
    tenantKey,
    channel: 'whatsapp',
    externalUserId: message.senderId,
    contactName: message.contactName,
    contactPhone: message.waId || null,
    text: message.text,
    interactive: message.interactive,
    externalMessageId: message.externalMessageId,
    raw: message.raw,
  });
  if (!result || result.duplicate) return;
  await rememberPhoneNumberId(store, result.conversation, message.phoneNumberId);
  const replies = Array.isArray(result.replies) ? result.replies : [];
  if (!replies.length) return;
  const delivered = await deliverStoredMessages(store, { to: message.senderId, phoneNumberId: message.phoneNumberId, messages: replies });
  const failures = delivered.filter((item) => !item.ok).length;
  console.info('[AI WhatsApp] Replied', {
    contact: maskPhone(message.senderId),
    tenantKey,
    handledBy: result.handledBy,
    replies: delivered.length,
    failed: failures,
  });
};

const applyStatuses = async (statuses) => {
  let store;
  try {
    store = await getStore();
  } catch (error) {
    console.warn('[AI WhatsApp] Store unavailable for delivery statuses:', error.message);
    return;
  }
  for (const status of statuses) {
    try {
      await store.messages.updateDeliveryStatusByExternalId(status.externalMessageId, status.status);
    } catch (error) {
      console.warn('[AI WhatsApp] Could not apply a delivery status:', error.message);
    }
    if (status.status === 'failed') {
      console.error('[AI WhatsApp] Delivery failed', {
        to: maskPhone(status.recipientId),
        messageId: status.externalMessageId,
        errors: status.errors,
      });
    }
  }
};

/** async (body, { rawBody, signature }) -> summary. Never throws. */
const handleWhatsAppWebhook = async (body, meta = {}) => {
  try {
    if (!verifyWhatsAppSignature(meta && meta.rawBody, meta && meta.signature)) {
      console.warn('[AI WhatsApp] Dropped a webhook call: X-Hub-Signature-256 verification failed', {
        hasRawBody: Boolean(meta && meta.rawBody),
        hasSignature: Boolean(meta && meta.signature),
      });
      return { ok: false, reason: 'bad_signature' };
    }
    const { messages, statuses } = parseWebhookPayload(body);
    if (statuses.length) await applyStatuses(statuses);
    if (!messages.length) return { ok: true, messages: 0, statuses: statuses.length };

    if (!getPlatformSettings().whatsappAutoReply) {
      console.info(`[AI WhatsApp] AI_WHATSAPP_AUTOREPLY is off; not replying to ${messages.length} inbound message(s)`, {
        from: messages.map((message) => maskPhone(message.senderId)),
      });
      return { ok: true, messages: messages.length, statuses: statuses.length, ignored: true };
    }

    await Promise.all(messages.map((message) => runSequential(message.senderId, () => processOne(message))));
    return { ok: true, messages: messages.length, statuses: statuses.length };
  } catch (error) {
    console.error('[AI WhatsApp] Webhook handling failed:', error);
    return { ok: false, reason: 'error' };
  }
};

module.exports = {
  handleWhatsAppWebhook,
  verifyWhatsAppSignature,
  deliverToConversation,
  deliverStoredMessages,
  isWithin24hWindow,
  phoneNumberIdFor,
  UNSUPPORTED_REPLY,
  WINDOW_24H_MS,
};
