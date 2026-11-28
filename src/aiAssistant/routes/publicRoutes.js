'use strict';

/**
 * Public simulator API (ARCHITECTURE.md §11) — mounted at /api/ai-assistant/public.
 * Rate limited per IP (AI_SIMULATOR_RATE_LIMIT per 5 min) and per session (120 per hour).
 * AI_SIMULATOR_ENABLED=false -> the /simulator/* endpoints answer 404.
 */

const express = require('express');
const { getStore, getPlatformSettings } = require('../store');
const { createRateLimiter, getClientIp, ipRateLimit, sendLimited } = require('../middleware/rateLimit');

const SESSION_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const TEXT_MAX = 1000;
const CONTACT_NAME_MAX = 60;

// ---------------------------------------------------------------------------
// Shared helpers (also used by consoleRoutes.js)
// ---------------------------------------------------------------------------

const httpError = (status, code, message) => {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
};

const iso = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/** Store message -> API Message (§6.1). */
const toApiMessage = (message) =>
  message
    ? {
        id: message.id,
        conversationId: message.conversationId,
        direction: message.direction,
        sender: message.sender,
        type: message.type || 'text',
        text: message.text ?? '',
        payload: message.payload ?? null,
        trace: message.trace ?? null,
        engine: message.engine ?? null,
        model: message.model ?? null,
        latencyMs: message.latencyMs ?? null,
        deliveryStatus: message.deliveryStatus ?? null,
        createdAt: iso(message.createdAt),
      }
    : null;

/** First value of a query parameter (Express 5's req.query is read-only; never assign to it). */
const queryValue = (req, name) => {
  const value = req.query ? req.query[name] : undefined;
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' ? first.trim() : first === undefined || first === null ? undefined : String(first);
};

const parseOptionalDate = (value, name) => {
  if (value === undefined || value === null || value === '') return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw httpError(400, 'INVALID_DATE', `${name} must be an ISO date`);
  return date;
};

const tenantsModule = () => require('../tenants');

/** Resolves a tenant key or throws 400 INVALID_TENANT. */
const requireTenantKey = (value, { allowDefault = false } = {}) => {
  const raw = String(value ?? '').trim().toLowerCase();
  const tenants = tenantsModule();
  if (!raw && allowDefault) {
    const fallback = typeof tenants.getDefaultTenantKey === 'function' ? tenants.getDefaultTenantKey() : getPlatformSettings().defaultTenant;
    const tenant = tenants.getTenant(fallback);
    if (tenant) return tenant.key;
  }
  const tenant = raw ? tenants.getTenant(raw) : null;
  if (!tenant) throw httpError(400, 'INVALID_TENANT', raw ? `Unknown tenant "${raw}"` : 'tenantKey is required');
  return tenant.key;
};

const modelInfo = () => {
  try {
    const info = require('../llm/claudeClient').getModelInfo();
    if (info && typeof info === 'object') return info;
  } catch {
    // engine module not available yet
  }
  const anthropicKey = String(process.env.ANTHROPIC_API_KEY || '').trim();
  const openrouterKey = String(process.env.OPENROUTER_API_KEY || '').trim();
  return {
    provider: !anthropicKey && openrouterKey ? 'openrouter' : 'anthropic',
    model: process.env.AI_MODEL || 'claude-opus-5-5',
    configured: Boolean(anthropicKey || openrouterKey),
  };
};

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const router = express.Router();

const ipLimiter = createRateLimiter({ windowMs: 5 * 60 * 1000, max: () => getPlatformSettings().simulatorRateLimit });
const sessionLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 120 });
const historyLimit = ipRateLimit({ windowMs: 5 * 60 * 1000, max: 900, message: 'Too many history requests. Please slow down.' });
const resetLimit = ipRateLimit({ windowMs: 5 * 60 * 1000, max: 60, message: 'Too many resets. Please wait a moment.' });

const requireSimulatorEnabled = (req, res, next) => {
  if (!getPlatformSettings().simulatorEnabled) {
    return res.status(404).json({ message: 'The AI simulator is not enabled on this server.', code: 'SIMULATOR_DISABLED' });
  }
  return next();
};

const requireSessionId = (value) => {
  const sessionId = String(value ?? '').trim();
  if (!SESSION_RE.test(sessionId)) {
    throw httpError(400, 'INVALID_SESSION', 'sessionId must be 8-64 characters: letters, digits, "_" or "-"');
  }
  return sessionId;
};

router.get('/tenants', (req, res) => {
  const tenants = tenantsModule();
  const settings = getPlatformSettings();
  const info = modelInfo();
  const defaultTenant =
    typeof tenants.getDefaultTenantKey === 'function'
      ? tenants.getDefaultTenantKey()
      : tenants.getTenant(settings.defaultTenant)
        ? settings.defaultTenant
        : 'assured-rewards';
  res.json({
    tenants: tenants.listTenants().map((tenant) => tenants.toPublicTenant(tenant)),
    defaultTenant,
    llm: { provider: info.provider || 'anthropic', model: info.model || null, configured: Boolean(info.configured) },
    simulator: { enabled: settings.simulatorEnabled },
  });
});

router.post('/simulator/message', requireSimulatorEnabled, async (req, res) => {
  const ipCheck = ipLimiter.check(getClientIp(req));
  if (!ipCheck.allowed) return sendLimited(res, ipCheck, 'You are sending messages too quickly. Please wait a few minutes and try again.');

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const tenantKey = requireTenantKey(body.tenantKey, { allowDefault: true });
  const sessionId = requireSessionId(body.sessionId);

  let interactive = null;
  if (body.interactive && typeof body.interactive === 'object') {
    const id = String(body.interactive.id ?? '').trim().slice(0, 256);
    const title = String(body.interactive.title ?? '').trim().slice(0, 100);
    if (id || title) interactive = { id: id || title, title: title || id };
  }
  let text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text && interactive) text = interactive.title;
  if (!text) throw httpError(400, 'EMPTY_MESSAGE', 'text (or interactive) is required');
  if (Array.from(text).length > TEXT_MAX) throw httpError(400, 'TEXT_TOO_LONG', `Messages are limited to ${TEXT_MAX} characters`);

  let contactName = null;
  if (body.contactName !== undefined && body.contactName !== null && body.contactName !== '') {
    if (typeof body.contactName !== 'string') throw httpError(400, 'INVALID_CONTACT_NAME', 'contactName must be text');
    contactName = body.contactName.trim().replace(/\s+/g, ' ');
    if (Array.from(contactName).length > CONTACT_NAME_MAX) {
      throw httpError(400, 'INVALID_CONTACT_NAME', `contactName is limited to ${CONTACT_NAME_MAX} characters`);
    }
    contactName = contactName || null;
  }

  const sessionCheck = sessionLimiter.check(`${tenantKey}:${sessionId}`);
  if (!sessionCheck.allowed) return sendLimited(res, sessionCheck, 'This chat session reached its hourly message limit. Start a new chat to continue.');

  const { processInboundMessage } = require('../engine');
  const result = await processInboundMessage({
    tenantKey,
    channel: 'simulator',
    externalUserId: `sim:${sessionId}`,
    contactName,
    contactPhone: null,
    text,
    interactive,
    externalMessageId: null,
  });
  const conversation = result && result.conversation ? result.conversation : null;
  return res.json({
    conversationId: conversation ? conversation.id : null,
    status: conversation ? conversation.status : null,
    inbound: toApiMessage(result && result.inboundMessage),
    replies: (result && Array.isArray(result.replies) ? result.replies : []).map(toApiMessage),
    trace: (result && result.trace) || null,
    lead: (result && result.lead) || null,
    handledBy: (result && result.handledBy) || 'none',
  });
});

router.get('/simulator/history', requireSimulatorEnabled, historyLimit, async (req, res) => {
  const tenantKey = requireTenantKey(queryValue(req, 'tenantKey'), { allowDefault: true });
  const sessionId = requireSessionId(queryValue(req, 'sessionId'));
  const after = parseOptionalDate(queryValue(req, 'after'), 'after');
  const store = await getStore();
  const conversation = await store.conversations.findByExternal({ tenantKey, channel: 'simulator', externalUserId: `sim:${sessionId}` });
  if (!conversation) return res.json({ conversationId: null, status: null, assignedAgentName: null, messages: [] });
  const messages = await store.messages.listByConversation(conversation.id, { limit: 100, after });
  return res.json({
    conversationId: conversation.id,
    status: conversation.status,
    assignedAgentName: conversation.assignedAgentName || null,
    messages: messages.map(toApiMessage),
  });
});

router.post('/simulator/reset', requireSimulatorEnabled, resetLimit, async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const tenantKey = requireTenantKey(body.tenantKey, { allowDefault: true });
  const sessionId = requireSessionId(body.sessionId);
  const store = await getStore();
  const conversation = await store.conversations.findByExternal({ tenantKey, channel: 'simulator', externalUserId: `sim:${sessionId}` });
  if (conversation && conversation.status !== 'closed') {
    await store.conversations.update(conversation.id, { status: 'closed', assignedAgentName: null });
  }
  return res.json({ ok: true });
});

module.exports = {
  router,
  // shared helpers
  httpError,
  iso,
  toApiMessage,
  queryValue,
  parseOptionalDate,
  requireTenantKey,
  modelInfo,
  // tests
  _limiters: { ipLimiter, sessionLimiter, historyLimit, resetLimit },
};
