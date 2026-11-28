'use strict';

/**
 * Advisor console API (ARCHITECTURE.md §11) — mounted at /api/ai-assistant/console behind consoleAuth.
 */

const express = require('express');
const { getStore } = require('../store');
const bookingService = require('../services/bookingService');
const analyticsService = require('../services/analyticsService');
const { deliverToConversation, isWithin24hWindow } = require('../channels/whatsappHandler');
const { httpError, toApiMessage, queryValue, parseOptionalDate, requireTenantKey } = require('./publicRoutes');

const router = express.Router();

const LEAD_STAGES = ['new', 'engaged', 'qualified', 'booked', 'converted', 'lost'];
const BOOKING_STATUSES = ['confirmed', 'cancelled', 'completed', 'no_show'];
const CONVERSATION_STATUSES = ['ai_active', 'human_takeover', 'closed', 'open'];
const EMAIL_RE = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]{2,}$/;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const bodyOf = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});

/** Optional tenant filter: empty / "all" -> undefined; unknown -> 400. */
const optionalTenant = (req) => {
  const value = queryValue(req, 'tenantKey');
  if (!value || value.toLowerCase() === 'all') return undefined;
  return requireTenantKey(value);
};

const intParam = (value, fallback, min, max) => {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
};

const getTenant = (tenantKey) => {
  try {
    return require('../tenants').getTenant(tenantKey) || null;
  } catch {
    return null;
  }
};

const cleanText = (value, max) => {
  if (value === undefined || value === null) return '';
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
};

const loadConversation = async (store, id) => {
  const conversation = await store.conversations.getById(id);
  if (!conversation) throw httpError(404, 'NOT_FOUND', 'Conversation not found');
  return conversation;
};

const latestNotice = async (store, conversationId, event) => {
  const recent = await store.messages.listByConversation(conversationId, { limit: 40 });
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const message = recent[i];
    if (message.type === 'notice' && message.payload && message.payload.event === event) return message;
  }
  return null;
};

/** Stores a system notice and, for WhatsApp inside the 24 h window, sends it to the customer. */
const postNotice = async (store, conversation, { text, payload }) => {
  const isWhatsApp = conversation.channel === 'whatsapp';
  const canSend = isWhatsApp && isWithin24hWindow(conversation);
  const message = await store.messages.create({
    conversationId: conversation.id,
    direction: 'outbound',
    sender: 'system',
    type: 'notice',
    text,
    payload,
    deliveryStatus: isWhatsApp ? (canSend ? 'pending' : null) : 'simulated',
  });
  if (!canSend) return { message, delivered: false };
  const result = await deliverToConversation(conversation, message, { store });
  return { message: result.message || message, delivered: result.sent, error: result.error };
};

const takeOver = async (store, conversation, agentName) => {
  if (conversation.status === 'human_takeover' && conversation.assignedAgentName === agentName) {
    const existing = await latestNotice(store, conversation.id, 'takeover');
    if (existing) return { conversation, message: existing, created: false };
  }
  const tenant = getTenant(conversation.tenantKey);
  const teamName = (tenant && tenant.booking && tenant.booking.teamName) || (tenant && tenant.name) || 'our team';
  const patch = { status: 'human_takeover', assignedAgentName: agentName };
  // A person is now handling the chat, so the escalation flag is resolved (keeps "Needs human" counts honest).
  if (conversation.metadata && conversation.metadata.needsHuman) {
    patch.metadata = {
      ...conversation.metadata,
      needsHuman: false,
      needsHumanResolvedAt: new Date().toISOString(),
      needsHumanResolvedBy: agentName,
    };
  }
  const updated = await store.conversations.update(conversation.id, patch);
  const { message, delivered } = await postNotice(store, updated, {
    text: `${agentName} from ${teamName} joined the chat`,
    payload: { event: 'takeover', agentName },
  });
  return { conversation: (await store.conversations.getById(conversation.id)) || updated, message, created: true, delivered };
};

const release = async (store, conversation) => {
  if (conversation.status !== 'human_takeover') {
    const existing = await latestNotice(store, conversation.id, 'release');
    return { conversation, message: existing, created: false };
  }
  const tenant = getTenant(conversation.tenantKey);
  const assistantName = (tenant && tenant.assistantName) || 'the assistant';
  const updated = await store.conversations.update(conversation.id, { status: 'ai_active', assignedAgentName: null });
  const { message, delivered } = await postNotice(store, updated, {
    text: `You're back with ${assistantName}, our AI assistant`,
    payload: { event: 'release', agentName: conversation.assignedAgentName || null },
  });
  return { conversation: (await store.conversations.getById(conversation.id)) || updated, message, created: true, delivered };
};

const agentNameFrom = (req, fallback) =>
  cleanText(bodyOf(req).agentName, 40) || fallback || cleanText(req.consoleUser && req.consoleUser.name, 40) || 'Advisor';

const stringList = (value, field, { maxItems = 20, maxLength = 60 } = {}) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : null;
  if (!list) throw httpError(400, 'INVALID_INPUT', `${field} must be a list of strings`);
  return [...new Set(list.map((item) => cleanText(item, maxLength)).filter(Boolean))].slice(0, maxItems);
};

const validateAdvisorInput = (body, { partial }) => {
  const data = {};
  if (!partial || body.name !== undefined) {
    const name = cleanText(body.name, 80);
    if (!name) throw httpError(400, 'INVALID_INPUT', 'name is required');
    data.name = name;
  }
  if (body.title !== undefined) data.title = cleanText(body.title, 80) || null;
  if (body.email !== undefined) {
    const email = cleanText(body.email, 120);
    if (email && !EMAIL_RE.test(email)) throw httpError(400, 'INVALID_INPUT', 'email is not valid');
    data.email = email || null;
  }
  if (body.phone !== undefined) {
    const phone = cleanText(body.phone, 24);
    if (phone && !/^\+?[\d\s-]{6,20}$/.test(phone)) throw httpError(400, 'INVALID_INPUT', 'phone is not valid');
    data.phone = phone || null;
  }
  if (body.languages !== undefined) data.languages = stringList(body.languages, 'languages', { maxItems: 10, maxLength: 30 });
  if (body.specialties !== undefined) data.specialties = stringList(body.specialties, 'specialties', { maxItems: 12, maxLength: 60 });
  if (body.workingHours !== undefined) {
    try {
      data.workingHours = bookingService.normalizeWorkingHours(body.workingHours);
    } catch (error) {
      throw httpError(400, 'INVALID_INPUT', error.message);
    }
  }
  if (body.slotMinutes !== undefined) {
    const minutes = Number(body.slotMinutes);
    if (!Number.isInteger(minutes) || minutes < 10 || minutes > 120) throw httpError(400, 'INVALID_INPUT', 'slotMinutes must be a whole number between 10 and 120');
    data.slotMinutes = minutes;
  }
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') throw httpError(400, 'INVALID_INPUT', 'active must be true or false');
    data.active = body.active;
  }
  return data;
};

const knowledgeModule = () => require('../knowledge/retriever');

const builtinIds = () => {
  const ids = new Set();
  try {
    const tenants = require('../tenants');
    const { listBuiltinDocs } = knowledgeModule();
    for (const tenant of tenants.listTenants()) for (const doc of listBuiltinDocs(tenant.key) || []) ids.add(doc.id);
  } catch {
    // retriever not available
  }
  return ids;
};

const invalidateKnowledge = (tenantKey) => {
  try {
    knowledgeModule().invalidateTenantIndex(tenantKey);
  } catch (error) {
    console.warn('[AI Console] Could not refresh the knowledge index:', error.message);
  }
};

const toBuiltinItem = (tenantKey) => (doc) => ({
  id: doc.id,
  tenantKey,
  title: doc.title,
  category: doc.category || null,
  content: doc.content,
  tags: Array.isArray(doc.tags) ? doc.tags : [],
  active: true,
  source: 'builtin',
  readOnly: true,
  sourceUrl: doc.source || null,
  asOf: doc.asOf || null,
  createdAt: null,
  updatedAt: null,
});

const toCustomItem = (doc) => ({ ...doc, tags: Array.isArray(doc.tags) ? doc.tags : [], source: 'custom', readOnly: false, sourceUrl: null, asOf: null });

const validateKnowledgeInput = (body, { partial }) => {
  const data = {};
  if (!partial || body.title !== undefined) {
    const title = cleanText(body.title, 200);
    if (title.length < 3) throw httpError(400, 'INVALID_INPUT', 'title must be at least 3 characters');
    data.title = title;
  }
  if (body.category !== undefined || !partial) data.category = cleanText(body.category, 60) || null;
  if (!partial || body.content !== undefined) {
    const content = String(body.content ?? '').trim();
    if (content.length < 10) throw httpError(400, 'INVALID_INPUT', 'content must be at least 10 characters');
    if (content.length > 20000) throw httpError(400, 'INVALID_INPUT', 'content is limited to 20,000 characters');
    data.content = content;
  }
  if (body.tags !== undefined) data.tags = stringList(body.tags, 'tags', { maxItems: 20, maxLength: 40 });
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') throw httpError(400, 'INVALID_INPUT', 'active must be true or false');
    data.active = body.active;
  }
  return data;
};

// ---------------------------------------------------------------------------
// System, overview, feed
// ---------------------------------------------------------------------------

router.get('/system', async (req, res) => {
  res.json(await analyticsService.getSystemStatus());
});

router.get('/overview', async (req, res) => {
  res.json(await analyticsService.getOverview({ tenantKey: optionalTenant(req), days: intParam(queryValue(req, 'days'), 7, 1, 90) }));
});

router.get('/feed', async (req, res) => {
  res.json(await analyticsService.getFeed({ tenantKey: optionalTenant(req), since: parseOptionalDate(queryValue(req, 'since'), 'since') }));
});

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

router.get('/conversations', async (req, res) => {
  const store = await getStore();
  const status = queryValue(req, 'status');
  if (status && !status.split(',').every((s) => CONVERSATION_STATUSES.includes(s.trim()))) {
    throw httpError(400, 'INVALID_INPUT', `status must be one of ${CONVERSATION_STATUSES.join(', ')}`);
  }
  const result = await store.conversations.list({
    tenantKey: optionalTenant(req),
    status: status || undefined,
    channel: queryValue(req, 'channel') || undefined,
    search: queryValue(req, 'search') || undefined,
    limit: intParam(queryValue(req, 'limit'), 30, 1, 100),
    offset: intParam(queryValue(req, 'offset'), 0, 0, 100000),
  });
  res.json(result);
});

router.get('/conversations/:id', async (req, res) => {
  const store = await getStore();
  let conversation = await loadConversation(store, req.params.id);
  const [messages, lead, bookings] = await Promise.all([
    store.messages.listByConversation(conversation.id, { limit: 200 }),
    store.leads.getByConversation(conversation.id),
    bookingService.listForConversation(conversation.id, { store }),
  ]);
  if (conversation.unreadCount > 0) conversation = await store.conversations.update(conversation.id, { unreadCount: 0 });
  res.json({ conversation, messages: messages.map(toApiMessage), lead, bookings });
});

router.get('/conversations/:id/messages', async (req, res) => {
  const store = await getStore();
  let conversation = await loadConversation(store, req.params.id);
  const after = parseOptionalDate(queryValue(req, 'after'), 'after');
  const messages = await store.messages.listByConversation(conversation.id, { limit: after ? 200 : 100, after });
  // The advisor has this conversation open: new inbound messages count as read.
  if (conversation.unreadCount > 0) conversation = await store.conversations.update(conversation.id, { unreadCount: 0 });
  res.json({ messages: messages.map(toApiMessage), conversation });
});

router.post('/conversations/:id/takeover', async (req, res) => {
  const store = await getStore();
  const conversation = await loadConversation(store, req.params.id);
  const result = await takeOver(store, conversation, agentNameFrom(req));
  res.json({ conversation: result.conversation, message: toApiMessage(result.message) });
});

router.post('/conversations/:id/release', async (req, res) => {
  const store = await getStore();
  const conversation = await loadConversation(store, req.params.id);
  const result = await release(store, conversation);
  res.json({ conversation: result.conversation, message: toApiMessage(result.message) });
});

router.post('/conversations/:id/reply', async (req, res) => {
  const store = await getStore();
  let conversation = await loadConversation(store, req.params.id);
  const text = String(bodyOf(req).text ?? '').trim();
  if (!text) throw httpError(400, 'EMPTY_MESSAGE', 'text is required');
  if (Array.from(text).length > 4096) throw httpError(400, 'TEXT_TOO_LONG', 'Replies are limited to 4096 characters');
  const isWhatsApp = conversation.channel === 'whatsapp';
  if (isWhatsApp && !isWithin24hWindow(conversation)) {
    throw httpError(
      409,
      'OUTSIDE_24H_WINDOW',
      "WhatsApp only allows free-form replies within 24 hours of the customer's last message. Ask the customer to message you again first.",
    );
  }
  const agentName = agentNameFrom(req, conversation.status === 'human_takeover' ? conversation.assignedAgentName : null);
  if (conversation.status !== 'human_takeover') {
    conversation = (await takeOver(store, conversation, agentName)).conversation;
  }
  let message = await store.messages.create({
    conversationId: conversation.id,
    direction: 'outbound',
    sender: 'agent',
    type: 'text',
    text,
    payload: { agentName },
    engine: 'human',
    deliveryStatus: isWhatsApp ? 'pending' : 'simulated',
  });
  let delivery = { sent: !isWhatsApp ? null : false };
  if (isWhatsApp) {
    const result = await deliverToConversation(conversation, message, { store });
    message = result.message || message;
    delivery = { sent: result.sent, error: result.error || null };
  }
  const updated = await store.conversations.update(conversation.id, { unreadCount: 0 });
  res.json({ message: toApiMessage(message), conversation: updated, delivery });
});

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

router.get('/leads', async (req, res) => {
  const store = await getStore();
  const stage = queryValue(req, 'stage');
  if (stage && !stage.split(',').every((s) => LEAD_STAGES.includes(s.trim()))) {
    throw httpError(400, 'INVALID_INPUT', `stage must be one of ${LEAD_STAGES.join(', ')}`);
  }
  const sort = queryValue(req, 'sort') === 'recent' ? 'recent' : 'score';
  const minScore = queryValue(req, 'minScore');
  res.json(
    await store.leads.list({
      tenantKey: optionalTenant(req),
      stage: stage || undefined,
      search: queryValue(req, 'search') || undefined,
      minScore: minScore !== undefined && minScore !== '' ? intParam(minScore, 0, 0, 100) : undefined,
      limit: intParam(queryValue(req, 'limit'), 50, 1, 200),
      offset: intParam(queryValue(req, 'offset'), 0, 0, 100000),
      sort,
    }),
  );
});

router.patch('/leads/:id', async (req, res) => {
  const store = await getStore();
  const body = bodyOf(req);
  const lead = await store.leads.getById(req.params.id);
  if (!lead) throw httpError(404, 'NOT_FOUND', 'Lead not found');
  if (body.intentStage !== undefined) {
    if (!LEAD_STAGES.includes(body.intentStage)) throw httpError(400, 'INVALID_STAGE', `intentStage must be one of ${LEAD_STAGES.join(', ')}`);
    let leadService = null;
    try {
      leadService = require('../services/leadService');
    } catch {
      leadService = null;
    }
    if (leadService && typeof leadService.setStage === 'function') await leadService.setStage({ leadId: lead.id, stage: body.intentStage });
    else await store.leads.update(lead.id, { intentStage: body.intentStage, lastActivityAt: new Date() });
  }
  if (body.notes !== undefined) {
    if (body.notes !== null && typeof body.notes !== 'string') throw httpError(400, 'INVALID_INPUT', 'notes must be text');
    const notes = body.notes === null ? null : body.notes.trim().slice(0, 5000) || null;
    await store.leads.update(lead.id, { notes });
  }
  res.json({ lead: await store.leads.getById(lead.id) });
});

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------

router.get('/bookings', async (req, res) => {
  const store = await getStore();
  const status = queryValue(req, 'status');
  if (status && !status.split(',').every((s) => BOOKING_STATUSES.includes(s.trim()))) {
    throw httpError(400, 'INVALID_INPUT', `status must be one of ${BOOKING_STATUSES.join(', ')}`);
  }
  res.json(
    await store.bookings.list({
      tenantKey: optionalTenant(req),
      status: status || undefined,
      from: parseOptionalDate(queryValue(req, 'from'), 'from'),
      to: parseOptionalDate(queryValue(req, 'to'), 'to'),
      advisorId: queryValue(req, 'advisorId') || undefined,
      limit: intParam(queryValue(req, 'limit'), 200, 1, 500),
      offset: intParam(queryValue(req, 'offset'), 0, 0, 100000),
    }),
  );
});

router.patch('/bookings/:id', async (req, res) => {
  const store = await getStore();
  const body = bodyOf(req);
  const booking = await store.bookings.getById(req.params.id);
  if (!booking) throw httpError(404, 'NOT_FOUND', 'Booking not found');
  const patch = {};
  if (body.status !== undefined) {
    if (!BOOKING_STATUSES.includes(body.status)) throw httpError(400, 'INVALID_INPUT', `status must be one of ${BOOKING_STATUSES.join(', ')}`);
    if (body.status === 'confirmed' && booking.status !== 'confirmed') {
      const clashes = (await store.bookings.listConfirmedForAdvisor(booking.advisorId, booking.startAt, booking.endAt)).filter((b) => b.id !== booking.id);
      if (clashes.length) throw httpError(409, 'SLOT_TAKEN', 'The advisor already has another confirmed call at this time.');
    }
    patch.status = body.status;
  }
  if (body.notes !== undefined) {
    if (body.notes !== null && typeof body.notes !== 'string') throw httpError(400, 'INVALID_INPUT', 'notes must be text');
    patch.notes = body.notes === null ? null : body.notes.trim().slice(0, 5000) || null;
  }
  const updated = Object.keys(patch).length ? await store.bookings.update(booking.id, patch) : booking;
  res.json({ booking: updated });
});

router.get('/bookings/:id/ics', async (req, res) => {
  const store = await getStore();
  const booking = await store.bookings.getById(req.params.id);
  if (!booking) throw httpError(404, 'NOT_FOUND', 'Booking not found');
  const ics = bookingService.buildIcs(booking);
  const stamp = bookingService.istDayKey(new Date(booking.startAt)).replace(/-/g, '');
  res.set('Content-Type', 'text/calendar; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="advisor-call-${stamp}-${String(booking.id).slice(0, 8)}.ics"`);
  res.send(ics);
});

// ---------------------------------------------------------------------------
// Advisors & slots
// ---------------------------------------------------------------------------

router.get('/advisors', async (req, res) => {
  const tenantKey = requireTenantKey(queryValue(req, 'tenantKey'), { allowDefault: true });
  const store = await getStore();
  await bookingService.ensureDefaultAdvisors(tenantKey, { store });
  res.json({ items: await store.advisors.list({ tenantKey, activeOnly: false }) });
});

router.post('/advisors', async (req, res) => {
  const body = bodyOf(req);
  const tenantKey = requireTenantKey(body.tenantKey);
  const data = validateAdvisorInput(body, { partial: false });
  const store = await getStore();
  await bookingService.ensureDefaultAdvisors(tenantKey, { store });
  const tenant = getTenant(tenantKey);
  const advisor = await store.advisors.create({
    workingHours: bookingService.DEFAULT_WORKING_HOURS,
    slotMinutes: Number(tenant && tenant.booking && tenant.booking.slotMinutes) || 30,
    ...data,
    tenantKey,
  });
  res.status(201).json({ advisor });
});

router.patch('/advisors/:id', async (req, res) => {
  const store = await getStore();
  const advisor = await store.advisors.getById(req.params.id);
  if (!advisor) throw httpError(404, 'NOT_FOUND', 'Advisor not found');
  const data = validateAdvisorInput(bodyOf(req), { partial: true });
  res.json({ advisor: Object.keys(data).length ? await store.advisors.update(advisor.id, data) : advisor });
});

router.get('/slots', async (req, res) => {
  const tenantKey = requireTenantKey(queryValue(req, 'tenantKey'), { allowDefault: true });
  const period = queryValue(req, 'period');
  if (period && !['morning', 'afternoon', 'evening', 'any'].includes(period)) {
    throw httpError(400, 'INVALID_INPUT', 'period must be morning, afternoon, evening or any');
  }
  const slots = await bookingService.getAvailableSlots({
    tenantKey,
    days: intParam(queryValue(req, 'days'), 5, 1, 30),
    period: period || 'any',
    advisorId: queryValue(req, 'advisorId') || undefined,
    day: queryValue(req, 'day') || undefined,
    limit: intParam(queryValue(req, 'limit'), 20, 1, 60),
  });
  res.json({ slots });
});

// ---------------------------------------------------------------------------
// Knowledge
// ---------------------------------------------------------------------------

router.get('/knowledge', async (req, res) => {
  const tenantKey = requireTenantKey(queryValue(req, 'tenantKey'), { allowDefault: true });
  const store = await getStore();
  let builtin = [];
  try {
    builtin = (knowledgeModule().listBuiltinDocs(tenantKey) || []).map(toBuiltinItem(tenantKey));
  } catch (error) {
    console.warn('[AI Console] Built-in knowledge unavailable:', error.message);
  }
  const custom = (await store.knowledge.list({ tenantKey, activeOnly: false })).map(toCustomItem);
  res.json({ items: [...builtin, ...custom] });
});

router.post('/knowledge', async (req, res) => {
  const body = bodyOf(req);
  const tenantKey = requireTenantKey(body.tenantKey);
  const data = validateKnowledgeInput(body, { partial: false });
  const store = await getStore();
  const item = await store.knowledge.create({ ...data, tenantKey });
  invalidateKnowledge(tenantKey);
  res.status(201).json({ item: toCustomItem(item) });
});

router.patch('/knowledge/:id', async (req, res) => {
  if (builtinIds().has(req.params.id)) throw httpError(400, 'BUILTIN_READ_ONLY', 'Built-in knowledge is read-only. Add a custom article instead.');
  const store = await getStore();
  const doc = await store.knowledge.getById(req.params.id);
  if (!doc) throw httpError(404, 'NOT_FOUND', 'Knowledge article not found');
  const data = validateKnowledgeInput(bodyOf(req), { partial: true });
  const item = Object.keys(data).length ? await store.knowledge.update(doc.id, data) : doc;
  invalidateKnowledge(doc.tenantKey);
  res.json({ item: toCustomItem(item) });
});

router.delete('/knowledge/:id', async (req, res) => {
  if (builtinIds().has(req.params.id)) throw httpError(400, 'BUILTIN_READ_ONLY', 'Built-in knowledge is read-only.');
  const store = await getStore();
  const doc = await store.knowledge.getById(req.params.id);
  if (!doc) throw httpError(404, 'NOT_FOUND', 'Knowledge article not found');
  await store.knowledge.remove(doc.id);
  invalidateKnowledge(doc.tenantKey);
  res.json({ ok: true });
});

router.post('/knowledge/search', async (req, res) => {
  const body = bodyOf(req);
  const tenantKey = requireTenantKey(body.tenantKey, { allowDefault: true });
  const query = String(body.query ?? '').trim().slice(0, 300);
  if (!query) throw httpError(400, 'INVALID_INPUT', 'query is required');
  const results = await knowledgeModule().searchKnowledge(tenantKey, query, { limit: 8 });
  res.json({
    results: (results || []).map((hit) => ({
      id: hit.id,
      title: hit.title,
      category: hit.category || null,
      score: Number.isFinite(Number(hit.score)) ? Math.round(Number(hit.score) * 1000) / 1000 : null,
      snippet: hit.snippet || null,
      source: hit.source || null,
    })),
  });
});

module.exports = { router, takeOver, release };
