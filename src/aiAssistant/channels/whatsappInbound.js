'use strict';

/**
 * WhatsApp Cloud API webhook payload parser.
 *
 * parseWebhookPayload(body) -> { messages: InboundMessage[], statuses: StatusUpdate[] }
 *
 * InboundMessage = {
 *   kind: "text" | "interactive" | "unsupported" | "ignored",
 *   type,                 // raw WhatsApp message type
 *   phoneNumberId,        // business number that received it (reply from this one)
 *   displayPhoneNumber,
 *   waId,                 // customer phone (wa_id digits) | "" when WhatsApp withheld it (username users)
 *   bsuid,                // business-scoped user ID, e.g. "IN.1349…" (contacts[].user_id / messages[].from_user_id) | null
 *   senderId,             // identity to key the conversation on and reply to: waId || bsuid
 *   username,             // WhatsApp username | null
 *   contactName,          // WhatsApp profile name | null
 *   externalMessageId,    // wamid
 *   timestamp,            // Date | null
 *   text,                 // customer text; for taps: the tapped title
 *   interactive,          // { id, title, description? } | null
 *   unsupportedLabel,     // e.g. "Photo" for kind=unsupported
 *   contextMessageId,     // wamid the customer replied to | null
 *   raw,                  // the original message object
 * }
 * StatusUpdate = { externalMessageId, status, recipientId, timestamp, errors, phoneNumberId }
 */

const UNSUPPORTED_LABELS = {
  image: 'Photo',
  audio: 'Voice message',
  voice: 'Voice message',
  video: 'Video',
  document: 'Document',
  sticker: 'Sticker',
  location: 'Location',
  contacts: 'Contact card',
  order: 'Order',
  unsupported: 'Unsupported message',
};

const IGNORED_TYPES = new Set(['reaction', 'system', 'ephemeral', 'request_welcome']);

const asArray = (value) => (Array.isArray(value) ? value : []);
const str = (value) => (value === undefined || value === null ? '' : String(value));

const toDate = (seconds) => {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : null;
};

// Business-scoped user ID: ISO country code, ".", optional "ENT." (parent BSUID), then up to 128 alphanumerics.
const BSUID_PATTERN = /^[A-Z]{2}\.(?:[A-Z]+\.)?[A-Za-z0-9]{1,128}$/;
const asBsuid = (value) => {
  const id = str(value).trim();
  return BSUID_PATTERN.test(id) ? id : '';
};
// A phone only when the field really is one (never the digits of a BSUID).
const asPhone = (value) => {
  const raw = str(value).trim();
  return /^\+?\d{6,15}$/.test(raw) ? raw.replace(/\D/g, '') : '';
};

const parseMessage = (message, { phoneNumberId, displayPhoneNumber, contactsByWaId, contactsByUserId, firstContact }) => {
  const type = str(message.type).toLowerCase();
  const bsuidFromMessage = asBsuid(message.from_user_id) || asBsuid(message.from);
  const contact =
    contactsByWaId.get(asPhone(message.from)) ||
    (bsuidFromMessage && contactsByUserId.get(bsuidFromMessage)) ||
    firstContact ||
    null;
  // For users with a WhatsApp username the phone (messages[].from / contacts[].wa_id) can be omitted;
  // the BSUID is then the only identity.
  const waId = asPhone(message.from) || asPhone(contact && contact.wa_id);
  const bsuid = bsuidFromMessage || asBsuid(contact && contact.user_id) || null;
  const contactName = contact && contact.profile && contact.profile.name ? String(contact.profile.name).trim().slice(0, 120) : null;
  const username = contact && contact.profile && contact.profile.username ? String(contact.profile.username).trim().slice(0, 64) : null;
  const base = {
    type,
    phoneNumberId,
    displayPhoneNumber,
    waId,
    bsuid,
    senderId: waId || bsuid || '',
    username,
    contactName,
    externalMessageId: str(message.id) || null,
    timestamp: toDate(message.timestamp),
    text: '',
    interactive: null,
    unsupportedLabel: null,
    contextMessageId: message.context && message.context.id ? String(message.context.id) : null,
    raw: message,
  };

  if (type === 'text') {
    return { ...base, kind: 'text', text: str(message.text && message.text.body) };
  }

  if (type === 'interactive') {
    const interactive = message.interactive || {};
    const reply =
      interactive.type === 'button_reply'
        ? interactive.button_reply
        : interactive.type === 'list_reply'
          ? interactive.list_reply
          : null;
    if (reply && (reply.id || reply.title)) {
      const parsed = { id: str(reply.id), title: str(reply.title) };
      if (interactive.type === 'list_reply' && reply.description) parsed.description = str(reply.description);
      return { ...base, kind: 'interactive', text: parsed.title || parsed.id, interactive: parsed };
    }
    return { ...base, kind: 'unsupported', unsupportedLabel: 'Interactive message' };
  }

  if (type === 'button') {
    // Quick-reply button on a template message.
    const button = message.button || {};
    const title = str(button.text);
    const id = str(button.payload) || title;
    return { ...base, kind: 'interactive', text: title || id, interactive: { id, title: title || id } };
  }

  if (IGNORED_TYPES.has(type)) return { ...base, kind: 'ignored' };

  return { ...base, kind: 'unsupported', unsupportedLabel: UNSUPPORTED_LABELS[type] || 'Unsupported message' };
};

const parseWebhookPayload = (body) => {
  const messages = [];
  const statuses = [];
  if (!body || typeof body !== 'object') return { messages, statuses };

  for (const entry of asArray(body.entry)) {
    for (const change of asArray(entry && entry.changes)) {
      const value = change && change.value;
      if (!value || typeof value !== 'object') continue;
      const metadata = value.metadata || {};
      const phoneNumberId = str(metadata.phone_number_id) || null;
      const displayPhoneNumber = str(metadata.display_phone_number) || null;

      const contacts = asArray(value.contacts);
      const contactsByWaId = new Map();
      const contactsByUserId = new Map();
      for (const contact of contacts) {
        const waId = asPhone(contact && contact.wa_id);
        if (waId) contactsByWaId.set(waId, contact);
        const userId = asBsuid(contact && contact.user_id);
        if (userId) contactsByUserId.set(userId, contact);
      }
      const context = { phoneNumberId, displayPhoneNumber, contactsByWaId, contactsByUserId, firstContact: contacts[0] || null };

      for (const message of asArray(value.messages)) {
        if (!message || typeof message !== 'object') continue;
        const parsed = parseMessage(message, context);
        if (parsed.senderId && parsed.externalMessageId) messages.push(parsed);
      }

      for (const status of asArray(value.statuses)) {
        if (!status || !status.id || !status.status) continue;
        statuses.push({
          externalMessageId: String(status.id),
          status: String(status.status).toLowerCase(),
          recipientId: str(status.recipient_id) || str(status.recipient_user_id) || null,
          timestamp: toDate(status.timestamp),
          errors: asArray(status.errors).map((error) => ({
            code: error && error.code,
            title: error && error.title,
            message: error && (error.message || (error.error_data && error.error_data.details)),
          })),
          phoneNumberId,
        });
      }
    }
  }
  return { messages, statuses };
};

module.exports = { parseWebhookPayload, UNSUPPORTED_LABELS, BSUID_PATTERN };
