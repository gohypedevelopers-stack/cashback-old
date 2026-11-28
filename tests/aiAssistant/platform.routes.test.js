'use strict';

// REST API (§11) on an ephemeral Express app, with the engine stubbed. No database is used.
process.env.DATABASE_URL = 'postgresql://offline:offline@127.0.0.1:1/never_connect';
process.env.AI_STORE = 'memory';
process.env.AI_SEED_DEMO_DATA = 'false';
process.env.AI_CONSOLE_ACCESS_KEY = 'console-key-123';
process.env.JWT_SECRET = 'jwt-test-secret';
process.env.WHATSAPP_GRAPH_VERSION = 'v99.0';
process.env.WHATSAPP_PHONE_NUMBER_ID = '100000000000001';
process.env.WHATSAPP_ACCESS_TOKEN = 'super-secret-access-token';
process.env.WHATSAPP_APP_SECRET = 'super-secret-app-secret';
process.env.AI_WHATSAPP_DEMO_ALLOWLIST = '919811112222, +91 98111 33333,919811112222';
process.env.AI_WHATSAPP_ALLOW_DEMO_TENANTS = 'false';
process.env.AI_SIMULATOR_RATE_LIMIT = '1000';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const express = require('express');
const jwt = require('jsonwebtoken');

const SRC = path.resolve(__dirname, '../../src');
const AI = path.join(SRC, 'aiAssistant');

const SPLIT = [['10:00', '13:30'], ['14:30', '19:00']];
const HOURS = { mon: SPLIT, tue: SPLIT, wed: SPLIT, thu: SPLIT, fri: SPLIT, sat: SPLIT, sun: [] };
const TENANTS = {
  'assured-rewards': {
    key: 'assured-rewards', name: 'Assured Rewards', shortName: 'Assured Rewards', assistantName: 'Ria', isDemo: false,
    booking: { teamName: 'Brand Partnerships', callLabel: 'Book a demo call', slotMinutes: 30, daysAhead: 7, modes: ['video', 'phone'], defaultAdvisors: [{ name: 'Partnerships Desk', workingHours: HOURS }] },
  },
  'bajaj-capital-demo': {
    key: 'bajaj-capital-demo', name: 'Bajaj Capital', shortName: 'Bajaj Capital', assistantName: 'Arth', isDemo: true,
    booking: {
      teamName: 'Advisor Desk', callLabel: 'Book a free advisor call', slotMinutes: 30, daysAhead: 7, modes: ['phone', 'video'],
      defaultAdvisors: [{ name: 'Priya Nair', title: 'Senior Wealth Advisor', workingHours: HOURS }, { name: 'Rohit Verma', title: 'Tax Specialist', workingHours: HOURS }],
    },
  },
};
const BUILTIN = { 'bajaj-capital-demo': [{ id: 'fin-sip-basics', title: 'What is a SIP?', category: 'Mutual Funds', tags: ['sip'], content: 'A SIP invests a fixed amount every month.', source: 'https://example.org/sip', asOf: '2026-11' }] };

const engineCalls = [];
const invalidated = [];
const setStageCalls = [];
const engineStub = {
  async processInboundMessage(input) {
    engineCalls.push(input);
    const { getStore } = require(path.join(AI, 'store'));
    const store = await getStore();
    const conversation = await store.conversations.findOrCreate({
      tenantKey: input.tenantKey, channel: input.channel, externalUserId: input.externalUserId, contactName: input.contactName, contactPhone: input.contactPhone,
    });
    const inboundMessage = await store.messages.create({
      conversationId: conversation.id, direction: 'inbound', sender: 'customer', text: input.text,
      payload: input.interactive ? { interactive: input.interactive } : null, deliveryStatus: 'simulated',
    });
    if (conversation.status === 'human_takeover') {
      return { duplicate: false, conversation: await store.conversations.getById(conversation.id), inboundMessage, replies: [], trace: null, lead: null, handledBy: 'human_pending' };
    }
    const trace = { turnId: 't', engine: 'fallback', model: null, fallbackReason: 'no_api_key', latencyMs: 7, iterations: 0, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }, intent: 'sip_info', steps: [], kbHits: [], lead: null, guardrails: [] };
    const replies = [
      await store.messages.create({ conversationId: conversation.id, direction: 'outbound', sender: 'ai', type: 'text', text: `Echo: ${input.text}`, trace, engine: 'fallback', deliveryStatus: 'simulated' }),
      await store.messages.create({ conversationId: conversation.id, direction: 'outbound', sender: 'ai', type: 'buttons', text: 'Pick one', payload: { buttons: [{ id: 'a', title: 'A' }] }, engine: 'fallback', deliveryStatus: 'simulated' }),
    ];
    return { duplicate: false, conversation: await store.conversations.getById(conversation.id), inboundMessage, replies, trace, lead: null, handledBy: 'fallback' };
  },
};

const USERS = {
  'admin-1': { id: 'admin-1', name: 'Asha Admin', email: 'admin@example.com', role: 'admin', status: 'active' },
  'blocked-admin': { id: 'blocked-admin', name: 'B', role: 'admin', status: 'blocked' },
  'customer-1': { id: 'customer-1', name: 'C', role: 'customer', status: 'active' },
};

const stubs = new Map([
  [path.join(AI, 'config'), { getAiConfig: () => ({}) }],
  [path.join(AI, 'tenants'), {
    getTenant: (key) => TENANTS[String(key || '').toLowerCase()] || null,
    listTenants: () => Object.values(TENANTS),
    toPublicTenant: (t) => ({ key: t.key, name: t.name, assistantName: t.assistantName, booking: { teamName: t.booking.teamName } }),
    getDefaultTenantKey: () => 'assured-rewards',
    resolveTenantForInbound: ({ lastTenantKey }) => ({ tenantKey: lastTenantKey || 'assured-rewards', switched: false }),
  }],
  [path.join(AI, 'engine'), engineStub],
  [path.join(AI, 'engine/intentClassifier'), { INTENT_LABELS: { sip_info: 'SIP & mutual funds' } }],
  [path.join(AI, 'knowledge/retriever'), {
    listBuiltinDocs: (key) => BUILTIN[key] || [],
    invalidateTenantIndex: (key) => invalidated.push(key),
    searchKnowledge: async (key, query) => [{ id: 'fin-sip-basics', title: 'What is a SIP?', category: 'Mutual Funds', score: 3.14159, snippet: `...${query}...`, content: 'x', source: 'builtin' }],
  }],
  [path.join(AI, 'services/leadService'), {
    onBookingCreated: async () => null,
    setStage: async ({ leadId, stage }) => {
      setStageCalls.push({ leadId, stage });
      const { getStore } = require(path.join(AI, 'store'));
      return (await getStore()).leads.update(leadId, { intentStage: stage });
    },
  }],
  [path.join(AI, 'llm/claudeClient'), { getModelInfo: () => ({ provider: 'anthropic', model: 'claude-opus-5-5', effort: 'low', fastMode: false, configured: false }) }],
  [path.join(SRC, 'config/prismaClient'), { user: { findUnique: async ({ where }) => USERS[where.id] || null } }],
]);
const originalLoad = Module._load;
Module._load = function load(request, parent, ...rest) {
  if (parent && parent.filename && request.startsWith('.')) {
    const abs = path.resolve(path.dirname(parent.filename), request).replace(/\.js$/, '').replace(/[\\/]index$/, '');
    if (stubs.has(abs)) return stubs.get(abs);
  }
  return originalLoad.call(this, request, parent, ...rest);
};

// Fake Graph API (other URLs, i.e. our test server, go to the real fetch).
const realFetch = globalThis.fetch;
const graphCalls = [];
globalThis.fetch = async (url, options = {}) => {
  if (String(url).startsWith('https://graph.facebook.com/')) {
    graphCalls.push({ url: String(url), body: JSON.parse(options.body || '{}') });
    return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${graphCalls.length}` }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, options);
};

const { aiAssistantRouter } = require(path.join(AI, 'index'));
const { getStore } = require(path.join(AI, 'store'));
const bookingService = require(path.join(AI, 'services/bookingService'));

let server;
let base;
const KEY = { 'X-AI-Console-Key': 'console-key-123' };

test.before(async () => {
  const app = express(); // the router brings its own JSON parser and JSON error handler
  app.use('/api/ai-assistant', aiAssistantRouter);
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api/ai-assistant`;
});
test.after(() => new Promise((resolve) => server.close(resolve)));

const call = async (method, route, { body, headers = {}, raw } = {}) => {
  const response = await globalThis.fetch(`${base}${route}`, {
    method,
    headers: { ...(body !== undefined || raw ? { 'content-type': 'application/json' } : {}), ...headers },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const type = response.headers.get('content-type') || '';
  return { status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : await response.text() };
};

const quiet = async (fn) => {
  const saved = [console.log, console.info, console.warn, console.error];
  console.log = console.info = console.warn = console.error = () => {};
  try {
    return await fn();
  } finally {
    [console.log, console.info, console.warn, console.error] = saved;
  }
};

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

test('public: tenants list', async () => {
  const res = await call('GET', '/public/tenants');
  assert.equal(res.status, 200);
  assert.equal(res.body.tenants.length, 2);
  assert.equal(res.body.defaultTenant, 'assured-rewards');
  assert.deepEqual(res.body.llm, { provider: 'anthropic', model: 'claude-opus-5-5', configured: false });
  assert.equal(res.body.simulator.enabled, true);
});

test('public: simulator validation errors are JSON { message, code }', async () => {
  const cases = [
    [{ tenantKey: 'bajaj-capital-demo', sessionId: 'short', text: 'hi' }, 'INVALID_SESSION'],
    [{ tenantKey: 'nope', sessionId: 'session_ok_123', text: 'hi' }, 'INVALID_TENANT'],
    [{ tenantKey: 'bajaj-capital-demo', sessionId: 'session_ok_123', text: 'x'.repeat(1001) }, 'TEXT_TOO_LONG'],
    [{ tenantKey: 'bajaj-capital-demo', sessionId: 'session_ok_123', text: '   ' }, 'EMPTY_MESSAGE'],
    [{ tenantKey: 'bajaj-capital-demo', sessionId: 'session_ok_123', text: 'hi', contactName: 'N'.repeat(61) }, 'INVALID_CONTACT_NAME'],
    [{ tenantKey: 'bajaj-capital-demo', sessionId: 'bad session id!', text: 'hi' }, 'INVALID_SESSION'],
  ];
  for (const [body, code] of cases) {
    const res = await call('POST', '/public/simulator/message', { body });
    assert.equal(res.status, 400, code);
    assert.equal(res.body.code, code);
    assert.equal(typeof res.body.message, 'string');
  }
  const bad = await call('POST', '/public/simulator/message', { raw: '{"tenantKey": ' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'INVALID_JSON');
});

test('public: simulator message -> engine -> replies with ISO dates; history with after; reset closes', async () => {
  engineCalls.length = 0;
  const sessionId = 'sessionAAAA1111';
  const res = await call('POST', '/public/simulator/message', {
    body: { tenantKey: 'bajaj-capital-demo', sessionId, text: '  How does a SIP work?  ', contactName: 'Asha' },
  });
  assert.equal(res.status, 200);
  assert.equal(engineCalls.length, 1);
  assert.deepEqual(
    { channel: engineCalls[0].channel, externalUserId: engineCalls[0].externalUserId, contactPhone: engineCalls[0].contactPhone, contactName: engineCalls[0].contactName, text: engineCalls[0].text, tenantKey: engineCalls[0].tenantKey },
    { channel: 'simulator', externalUserId: `sim:${sessionId}`, contactPhone: null, contactName: 'Asha', text: 'How does a SIP work?', tenantKey: 'bajaj-capital-demo' },
  );
  assert.ok(res.body.conversationId);
  assert.equal(res.body.handledBy, 'fallback');
  assert.equal(res.body.inbound.sender, 'customer');
  assert.equal(res.body.replies.length, 2);
  assert.match(res.body.inbound.createdAt, ISO_RE);
  assert.ok(res.body.replies.every((m) => ISO_RE.test(m.createdAt)));
  assert.equal(res.body.trace.intent, 'sip_info');
  assert.equal(res.body.replies[0].inputTokens, undefined, 'API messages follow §6.1');

  const tap = await call('POST', '/public/simulator/message', { body: { tenantKey: 'bajaj-capital-demo', sessionId, interactive: { id: 'a', title: 'A' } } });
  assert.equal(tap.status, 200);
  assert.equal(engineCalls[1].text, 'A');
  assert.deepEqual(engineCalls[1].interactive, { id: 'a', title: 'A' });

  const history = await call('GET', `/public/simulator/history?tenantKey=bajaj-capital-demo&sessionId=${sessionId}`);
  assert.equal(history.status, 200);
  assert.equal(history.body.conversationId, res.body.conversationId);
  assert.equal(history.body.messages.length, 6);
  const after = await call('GET', `/public/simulator/history?tenantKey=bajaj-capital-demo&sessionId=${sessionId}&after=${encodeURIComponent(res.body.replies[1].createdAt)}`);
  assert.deepEqual(after.body.messages.map((m) => m.text), ['A', 'Echo: A', 'Pick one']);
  const badAfter = await call('GET', `/public/simulator/history?tenantKey=bajaj-capital-demo&sessionId=${sessionId}&after=yesterday-ish`);
  assert.equal(badAfter.status, 400);
  const none = await call('GET', '/public/simulator/history?tenantKey=bajaj-capital-demo&sessionId=neverUsed123');
  assert.deepEqual(none.body, { conversationId: null, status: null, assignedAgentName: null, messages: [] });

  const reset = await call('POST', '/public/simulator/reset', { body: { tenantKey: 'bajaj-capital-demo', sessionId } });
  assert.deepEqual(reset.body, { ok: true });
  const store = await getStore();
  assert.equal((await store.conversations.getById(res.body.conversationId)).status, 'closed');
});

test('public: per-IP rate limit keys on the proxy-added address, not the spoofable first X-Forwarded-For entry', async () => {
  process.env.AI_SIMULATOR_RATE_LIMIT = '3';
  try {
    // nginx appends the real client address as the LAST X-Forwarded-For hop; the first entry is client-supplied.
    const send = (spoofed, realIp, sessionId) =>
      call('POST', '/public/simulator/message', { body: { tenantKey: 'assured-rewards', sessionId, text: 'hi' }, headers: { 'x-forwarded-for': `${spoofed}, ${realIp}` } });
    for (let i = 0; i < 3; i += 1) assert.equal((await send(`198.18.0.${i}`, '203.0.113.7', `rateSession${i}xx`)).status, 200);
    const limited = await send('198.18.0.99', '203.0.113.7', 'rateSession9xx');
    assert.equal(limited.status, 429, 'rotating the spoofable first entry does not reset the limit');
    assert.equal(limited.body.code, 'RATE_LIMITED');
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.equal((await send('198.18.0.99', '203.0.113.8', 'rateSessionOther')).status, 200, 'another client is unaffected');
  } finally {
    process.env.AI_SIMULATOR_RATE_LIMIT = '1000';
  }
});

test('public: AI_SIMULATOR_ENABLED=false -> 404', async () => {
  process.env.AI_SIMULATOR_ENABLED = 'false';
  try {
    const res = await call('POST', '/public/simulator/message', { body: { tenantKey: 'assured-rewards', sessionId: 'sessionDisabled1', text: 'hi' } });
    assert.equal(res.status, 404);
    assert.equal(res.body.code, 'SIMULATOR_DISABLED');
    assert.equal((await call('GET', '/public/simulator/history?tenantKey=assured-rewards&sessionId=sessionDisabled1')).status, 404);
  } finally {
    delete process.env.AI_SIMULATOR_ENABLED;
  }
});

test('console: auth via access key or an active admin JWT; key wins over a non-admin token', async () => {
  const unauth = await call('GET', '/console/conversations');
  assert.equal(unauth.status, 401);
  assert.equal(unauth.body.code, 'CONSOLE_AUTH_REQUIRED');
  assert.equal((await call('GET', '/console/conversations', { headers: { 'X-AI-Console-Key': 'wrong' } })).status, 401);
  assert.equal((await call('GET', '/console/conversations', { headers: KEY })).status, 200);
  const sign = (id) => jwt.sign({ id }, 'jwt-test-secret', { expiresIn: '1h' });
  assert.equal((await call('GET', '/console/conversations', { headers: { Authorization: `Bearer ${sign('admin-1')}` } })).status, 200);
  assert.equal((await call('GET', '/console/conversations', { headers: { Authorization: `Bearer ${sign('customer-1')}` } })).status, 401);
  assert.equal((await call('GET', '/console/conversations', { headers: { Authorization: `Bearer ${sign('blocked-admin')}` } })).status, 401);
  assert.equal((await call('GET', '/console/conversations', { headers: { Authorization: 'Bearer not-a-jwt' } })).status, 401);
  assert.equal((await call('GET', '/console/conversations', { headers: { Authorization: `Bearer ${sign('customer-1')}`, ...KEY } })).status, 200, 'key wins');
  const forged = jwt.sign({ id: 'admin-1' }, 'some-other-secret');
  assert.equal((await call('GET', '/console/conversations', { headers: { Authorization: `Bearer ${forged}` } })).status, 401);
  delete process.env.AI_CONSOLE_ACCESS_KEY;
  try {
    assert.equal((await call('GET', '/console/conversations', { headers: { 'X-AI-Console-Key': '' } })).status, 401, 'no key configured -> keys never match');
  } finally {
    process.env.AI_CONSOLE_ACCESS_KEY = 'console-key-123';
  }
});

test('console: takeover posts a notice, pauses the AI, agent replies, release hands back', async () => {
  const sessionId = 'sessionTakeover1';
  const first = await call('POST', '/public/simulator/message', { body: { tenantKey: 'bajaj-capital-demo', sessionId, text: 'I want to talk to a person' } });
  const id = first.body.conversationId;

  const listed = await call('GET', '/console/conversations?tenantKey=bajaj-capital-demo&search=sessionTakeover', { headers: KEY });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.items[0].id, id);
  assert.equal(listed.body.items[0].unreadCount, 1);
  assert.equal(listed.body.items[0].lastMessagePreview, 'Pick one');

  const detail = await call('GET', `/console/conversations/${id}`, { headers: KEY });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.conversation.unreadCount, 0, 'opening marks it read');
  assert.equal(detail.body.messages.length, 3);
  assert.deepEqual(detail.body.bookings, []);

  const takeover = await call('POST', `/console/conversations/${id}/takeover`, { headers: KEY, body: { agentName: 'Priya' } });
  assert.equal(takeover.status, 200);
  assert.equal(takeover.body.conversation.status, 'human_takeover');
  assert.equal(takeover.body.conversation.assignedAgentName, 'Priya');
  assert.equal(takeover.body.message.type, 'notice');
  assert.equal(takeover.body.message.sender, 'system');
  assert.equal(takeover.body.message.text, 'Priya from Advisor Desk joined the chat');
  const again = await call('POST', `/console/conversations/${id}/takeover`, { headers: KEY, body: { agentName: 'Priya' } });
  assert.equal(again.body.message.id, takeover.body.message.id, 'idempotent: no duplicate notice');

  const during = await call('POST', '/public/simulator/message', { body: { tenantKey: 'bajaj-capital-demo', sessionId, text: 'hello?' } });
  assert.equal(during.body.handledBy, 'human_pending');
  assert.deepEqual(during.body.replies, []);

  const reply = await call('POST', `/console/conversations/${id}/reply`, { headers: KEY, body: { text: 'Hi, Priya here!', agentName: 'Priya' } });
  assert.equal(reply.status, 200);
  assert.equal(reply.body.message.sender, 'agent');
  assert.equal(reply.body.message.engine, 'human');
  assert.equal(reply.body.message.deliveryStatus, 'simulated');
  const history = await call('GET', `/public/simulator/history?tenantKey=bajaj-capital-demo&sessionId=${sessionId}&after=${encodeURIComponent(during.body.inbound.createdAt)}`);
  assert.deepEqual(history.body.messages.map((m) => m.text), ['Hi, Priya here!']);
  assert.equal(history.body.status, 'human_takeover');

  const released = await call('POST', `/console/conversations/${id}/release`, { headers: KEY, body: {} });
  assert.equal(released.body.conversation.status, 'ai_active');
  assert.equal(released.body.conversation.assignedAgentName, null);
  assert.equal(released.body.message.text, "You're back with Arth, our AI assistant");
  const polled = await call('GET', `/console/conversations/${id}/messages?after=${encodeURIComponent(reply.body.message.createdAt)}`, { headers: KEY });
  assert.deepEqual(polled.body.messages.map((m) => m.type), ['notice']);

  assert.equal((await call('POST', `/console/conversations/${id}/reply`, { headers: KEY, body: { text: '  ' } })).status, 400);
  assert.equal((await call('POST', '/console/conversations/missing-id/takeover', { headers: KEY, body: {} })).status, 404);
});

test('console: reply auto-takes-over; WhatsApp replies honour the 24 h window and are sent to the customer', async () => {
  const store = await getStore();
  const fresh = await store.conversations.findOrCreate({ tenantKey: 'assured-rewards', channel: 'whatsapp', externalUserId: '919877700001', contactName: 'Ravi', contactPhone: '919877700001' });
  await store.messages.create({ conversationId: fresh.id, direction: 'inbound', sender: 'customer', text: 'Need help' });
  const stale = await store.conversations.findOrCreate({ tenantKey: 'assured-rewards', channel: 'whatsapp', externalUserId: '919877700002', contactPhone: '919877700002' });
  await store.messages.create({ conversationId: stale.id, direction: 'inbound', sender: 'customer', text: 'old', createdAt: new Date(Date.now() - 30 * 3600e3) });

  const blocked = await call('POST', `/console/conversations/${stale.id}/reply`, { headers: KEY, body: { text: 'Hello', agentName: 'Neha' } });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'OUTSIDE_24H_WINDOW');
  assert.equal((await store.conversations.getById(stale.id)).status, 'ai_active', 'no state change on 409');

  graphCalls.length = 0;
  const sent = await quiet(() => call('POST', `/console/conversations/${fresh.id}/reply`, { headers: KEY, body: { text: 'Hi Ravi, Neha here', agentName: 'Neha' } }));
  assert.equal(sent.status, 200);
  assert.equal(sent.body.conversation.status, 'human_takeover', 'auto takeover');
  assert.equal(sent.body.message.deliveryStatus, 'sent');
  assert.deepEqual(graphCalls.map((c) => c.body.text && c.body.text.body), ['_Neha from Brand Partnerships joined the chat_', 'Hi Ravi, Neha here']);
  assert.ok(graphCalls.every((c) => c.body.to === '919877700001'));
});

test('console: leads, bookings (PATCH + ICS), advisors and slots', async () => {
  const store = await getStore();
  const conversation = await store.conversations.findOrCreate({ tenantKey: 'bajaj-capital-demo', channel: 'simulator', externalUserId: 'sim:leadsession1' });
  const lead = await store.leads.upsertForConversation(conversation.id, { tenantKey: 'bajaj-capital-demo', name: 'Meera', score: 70, intentStage: 'qualified' });

  const leads = await call('GET', '/console/leads?tenantKey=bajaj-capital-demo&sort=recent', { headers: KEY });
  assert.equal(leads.status, 200);
  assert.ok(leads.body.items.some((l) => l.id === lead.id));
  assert.equal(typeof leads.body.stageCounts.qualified, 'number');
  const patched = await call('PATCH', `/console/leads/${lead.id}`, { headers: KEY, body: { intentStage: 'converted', notes: 'Invested via STP' } });
  assert.equal(patched.status, 200);
  assert.deepEqual(setStageCalls.at(-1), { leadId: lead.id, stage: 'converted' });
  assert.equal(patched.body.lead.intentStage, 'converted');
  assert.equal(patched.body.lead.notes, 'Invested via STP');
  assert.equal((await call('PATCH', `/console/leads/${lead.id}`, { headers: KEY, body: { intentStage: 'vip' } })).body.code, 'INVALID_STAGE');

  const advisors = await call('GET', '/console/advisors?tenantKey=bajaj-capital-demo', { headers: KEY });
  assert.deepEqual(advisors.body.items.map((a) => a.name), ['Priya Nair', 'Rohit Verma']);
  const created = await call('POST', '/console/advisors', { headers: KEY, body: { tenantKey: 'bajaj-capital-demo', name: 'Sana Qureshi', email: 'sana@example.com', languages: ['English', 'Urdu'] } });
  assert.equal(created.status, 201);
  assert.equal(created.body.advisor.slotMinutes, 30);
  assert.equal((await call('POST', '/console/advisors', { headers: KEY, body: { tenantKey: 'bajaj-capital-demo', name: 'X', email: 'not-an-email' } })).status, 400);
  assert.equal((await call('PATCH', `/console/advisors/${created.body.advisor.id}`, { headers: KEY, body: { workingHours: { mon: [['18:00', '09:00']] } } })).status, 400);
  const deactivated = await call('PATCH', `/console/advisors/${created.body.advisor.id}`, { headers: KEY, body: { active: false } });
  assert.equal(deactivated.body.advisor.active, false);

  const slots = await call('GET', '/console/slots?tenantKey=bajaj-capital-demo&days=5&period=afternoon', { headers: KEY });
  assert.equal(slots.status, 200);
  assert.ok(slots.body.slots.length > 0);
  assert.equal((await call('GET', '/console/slots?tenantKey=bajaj-capital-demo&period=night', { headers: KEY })).status, 400);

  const booking = await bookingService.createBooking({ tenantKey: 'bajaj-capital-demo', slotId: slots.body.slots[0].slotId, conversationId: conversation.id, customerName: 'Meera', mode: 'video', source: 'simulator' });
  const list = await call('GET', '/console/bookings?tenantKey=bajaj-capital-demo&status=confirmed', { headers: KEY });
  assert.ok(list.body.items.some((b) => b.id === booking.id && b.advisor && b.advisor.name));
  const done = await call('PATCH', `/console/bookings/${booking.id}`, { headers: KEY, body: { status: 'completed', notes: 'Great call' } });
  assert.equal(done.body.booking.status, 'completed');
  assert.equal(done.body.booking.notes, 'Great call');
  assert.equal((await call('PATCH', `/console/bookings/${booking.id}`, { headers: KEY, body: { status: 'maybe' } })).status, 400);
  const ics = await call('GET', `/console/bookings/${booking.id}/ics`, { headers: KEY });
  assert.equal(ics.status, 200);
  assert.match(ics.headers.get('content-type'), /^text\/calendar/);
  assert.match(ics.headers.get('content-disposition'), /^attachment; filename="advisor-call-\d{8}-[0-9a-f]{8}\.ics"$/);
  assert.ok(ics.body.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.equal((await call('GET', '/console/bookings/nope/ics', { headers: KEY })).status, 404);
});

test('console: knowledge = built-in (read-only) + custom (editable); search', async () => {
  invalidated.length = 0;
  const created = await call('POST', '/console/knowledge', { headers: KEY, body: { tenantKey: 'bajaj-capital-demo', title: 'Diwali SIP offer', category: 'Offers', content: 'Zero-fee SIP top-ups this Diwali week.', tags: ['diwali', 'sip'] } });
  assert.equal(created.status, 201);
  assert.equal(created.body.item.source, 'custom');
  assert.deepEqual(invalidated, ['bajaj-capital-demo']);
  const list = await call('GET', '/console/knowledge?tenantKey=bajaj-capital-demo', { headers: KEY });
  const builtin = list.body.items.find((i) => i.id === 'fin-sip-basics');
  assert.equal(builtin.source, 'builtin');
  assert.equal(builtin.readOnly, true);
  assert.equal(builtin.sourceUrl, 'https://example.org/sip');
  assert.ok(list.body.items.some((i) => i.id === created.body.item.id && i.source === 'custom'));
  assert.equal((await call('PATCH', '/console/knowledge/fin-sip-basics', { headers: KEY, body: { title: 'Hacked' } })).body.code, 'BUILTIN_READ_ONLY');
  assert.equal((await call('DELETE', '/console/knowledge/fin-sip-basics', { headers: KEY })).body.code, 'BUILTIN_READ_ONLY');
  const updated = await call('PATCH', `/console/knowledge/${created.body.item.id}`, { headers: KEY, body: { active: false } });
  assert.equal(updated.body.item.active, false);
  assert.equal((await call('POST', '/console/knowledge', { headers: KEY, body: { tenantKey: 'bajaj-capital-demo', title: 'x', content: 'short' } })).status, 400);
  const search = await call('POST', '/console/knowledge/search', { headers: KEY, body: { tenantKey: 'bajaj-capital-demo', query: 'sip' } });
  assert.deepEqual(search.body.results[0], { id: 'fin-sip-basics', title: 'What is a SIP?', category: 'Mutual Funds', score: 3.142, snippet: '...sip...', source: 'builtin' });
  assert.deepEqual((await call('DELETE', `/console/knowledge/${created.body.item.id}`, { headers: KEY })).body, { ok: true });
  assert.equal((await call('DELETE', `/console/knowledge/${created.body.item.id}`, { headers: KEY })).status, 404);
});

test('console: overview, feed and system status (no secrets)', async () => {
  const overview = await call('GET', '/console/overview?tenantKey=bajaj-capital-demo&days=7', { headers: KEY });
  assert.equal(overview.status, 200);
  for (const key of ['conversations', 'aiResolutionRate', 'avgResponseMs', 'bookingConversionRate', 'totalCostUsd', 'costPerConversationInr']) {
    assert.equal(typeof overview.body.kpis[key], 'number', key);
  }
  assert.equal(overview.body.timeseries.length, 7);
  assert.ok(overview.body.intents.some((i) => i.intent === 'sip_info' && i.label === 'SIP & mutual funds'));
  assert.deepEqual(overview.body.funnel.map((f) => f.stage), ['new', 'engaged', 'qualified', 'booked', 'converted']);

  const feed = await call('GET', `/console/feed?since=${encodeURIComponent(new Date(Date.now() - 3600e3).toISOString())}`, { headers: KEY });
  assert.equal(feed.status, 200);
  assert.match(feed.body.now, ISO_RE);
  assert.ok(Array.isArray(feed.body.events) && feed.body.events.length > 0);
  assert.ok(feed.body.events.some((e) => e.type === 'takeover'));

  const system = await call('GET', '/console/system', { headers: KEY });
  assert.equal(system.status, 200);
  const text = JSON.stringify(system.body);
  for (const secret of ['super-secret-access-token', 'super-secret-app-secret', 'console-key-123', 'jwt-test-secret', '919811112222', '9811133333', '100000000000001']) {
    assert.ok(!text.includes(secret), `system status must not leak ${secret}`);
  }
  assert.equal(system.body.whatsapp.phoneNumberIdMasked, '***0001');
  assert.equal(system.body.whatsapp.signatureVerification, true);
  assert.equal(system.body.whatsapp.webhookPath, '/api/webhooks/whatsapp');
  assert.equal(system.body.whatsapp.demoTenantsAllowed, false);
  assert.equal(system.body.whatsapp.demoAllowlistCount, 2);
  assert.deepEqual(system.body.store, { kind: 'memory', healthy: true, note: system.body.store.note });
  assert.equal(system.body.llm.model, 'claude-opus-5-5');
  assert.equal(system.body.tenants.length, 2);
  assert.match(system.body.serverTime, ISO_RE);
});

test('unknown endpoints answer JSON 404', async () => {
  const res = await call('GET', '/public/does-not-exist');
  assert.equal(res.status, 404);
  assert.equal(res.body.code, 'NOT_FOUND');
});
