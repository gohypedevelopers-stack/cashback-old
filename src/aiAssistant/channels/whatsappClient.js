'use strict';

/**
 * WhatsApp Cloud API (Graph API) client for the AI assistant.
 *
 * Reuses the env vars of the existing OTP sender: WHATSAPP_GRAPH_VERSION, WHATSAPP_PHONE_NUMBER_ID,
 * WHATSAPP_ACCESS_TOKEN. Uses global fetch with a 10 s AbortController timeout. Functions resolve
 * to result objects and never throw; tokens and full phone numbers are never logged.
 */

const REQUEST_TIMEOUT_MS = 10000;

const maskPhone = (value) => {
  const digits = String(value || '').replace(/\D/g, '');
  return digits ? `***${digits.slice(-4)}` : 'unknown';
};

const maskId = (value) => {
  const s = String(value || '');
  return s ? `***${s.slice(-4)}` : null;
};

const engineGraphVersion = () => {
  try {
    return String(require('../config').getAiConfig().whatsappGraphVersion || '');
  } catch {
    return '';
  }
};

const getWhatsAppChannelConfig = () => {
  const graphVersion = String(process.env.WHATSAPP_GRAPH_VERSION || engineGraphVersion() || '')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  const phoneNumberId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const accessToken = String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  return {
    graphVersion,
    phoneNumberId,
    accessToken,
    configured: Boolean(graphVersion && phoneNumberId && phoneNumberId !== 'your_phone_number_id' && accessToken),
  };
};

/** Normalises a recipient to digits (wa_id format); adds 91 to bare 10-digit Indian numbers. */
const normalizeRecipient = (to) => {
  let digits = String(to || '').replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) digits = `91${digits}`;
  return digits;
};

const postGraph = async (phoneNumberId, body) => {
  const config = getWhatsAppChannelConfig();
  const fromId = String(phoneNumberId || config.phoneNumberId || '').trim();
  if (!config.graphVersion || !config.accessToken || !fromId || fromId === 'your_phone_number_id') {
    return { ok: false, status: 0, error: 'WhatsApp Cloud API is not configured (WHATSAPP_GRAPH_VERSION / WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN).', notConfigured: true };
  }
  const url = `https://graph.facebook.com/${config.graphVersion}/${encodeURIComponent(fromId)}/messages`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await globalThis.fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        code: data && data.error ? data.error.code : undefined,
        subcode: data && data.error ? data.error.error_subcode : undefined,
        error: (data && data.error && data.error.message) || `Graph API HTTP ${response.status}`,
      };
    }
    return { ok: true, status: response.status, data };
  } catch (error) {
    const aborted = error && (error.name === 'AbortError' || controller.signal.aborted);
    return { ok: false, status: 0, error: aborted ? `Graph API timed out after ${REQUEST_TIMEOUT_MS} ms` : (error && error.message) || String(error), timeout: Boolean(aborted) };
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Sends one rendered payload ({ type: "text", text } | { type: "interactive", interactive }).
 * Resolves to { ok, id?, error?, status? }.
 */
// Business-scoped user ID ("IN.1349…") of a contact who uses a WhatsApp username and withheld the phone.
const BSUID_PATTERN = /^[A-Z]{2}\.(?:[A-Z]+\.)?[A-Za-z0-9]{1,128}$/;

const sendMessage = async ({ to, payload, phoneNumberId } = {}) => {
  // Phone numbers go in "to"; a BSUID goes in "recipient" with "to" omitted (Cloud API, since Jul 2026).
  const rawTo = String(to || '').trim();
  const bsuid = BSUID_PATTERN.test(rawTo) ? rawTo : '';
  const recipient = bsuid || normalizeRecipient(rawTo);
  if (!recipient) return { ok: false, error: 'Missing recipient' };
  if (!payload || !payload.type) return { ok: false, error: 'Missing payload' };
  const result = await postGraph(phoneNumberId, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    ...(bsuid ? { recipient: bsuid } : { to: recipient }),
    ...payload,
  });
  if (!result.ok) {
    if (!result.notConfigured) {
      console.error('[AI WhatsApp] Send failed', {
        to: maskPhone(recipient),
        from: maskId(phoneNumberId),
        type: payload.type,
        status: result.status,
        code: result.code,
        subcode: result.subcode,
        error: result.error,
      });
    }
    return { ok: false, error: result.error, status: result.status, code: result.code, notConfigured: Boolean(result.notConfigured) };
  }
  const id = result.data && Array.isArray(result.data.messages) && result.data.messages[0] ? result.data.messages[0].id : null;
  return { ok: true, id };
};

/** Marks an inbound message read and shows the typing indicator (best effort). */
const markRead = async ({ messageId, phoneNumberId, typing = true } = {}) => {
  if (!messageId) return { ok: false, error: 'Missing message id' };
  const body = { messaging_product: 'whatsapp', status: 'read', message_id: messageId };
  if (typing) body.typing_indicator = { type: 'text' };
  const result = await postGraph(phoneNumberId, body);
  if (!result.ok && !result.notConfigured) {
    console.warn('[AI WhatsApp] markRead failed', { status: result.status, code: result.code, error: result.error });
  }
  return { ok: result.ok, error: result.ok ? undefined : result.error };
};

module.exports = {
  getWhatsAppChannelConfig,
  sendMessage,
  markRead,
  normalizeRecipient,
  maskPhone,
  maskId,
  REQUEST_TIMEOUT_MS,
};
