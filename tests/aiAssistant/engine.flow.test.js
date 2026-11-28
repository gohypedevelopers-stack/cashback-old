'use strict';

/**
 * Engine flow tests with fakes: fake Anthropic SDK client (scripted responses), fake store,
 * fake booking + notification services. No network, no database.
 * Run: node --test tests/aiAssistant
 */

process.env.AI_LOG_LEVEL = process.env.AI_LOG_LEVEL || 'silent';
delete process.env.ANTHROPIC_API_KEY;
process.env.AI_EFFORT = 'low';
process.env.AI_MODEL = 'claude-opus-5-5';
process.env.AI_FAST_MODE = 'false';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const engine = require('../../src/aiAssistant/engine');
const claudeClient = require('../../src/aiAssistant/llm/claudeClient');

// Monday 30 Nov 2026, 10:00 IST
const NOW = new Date('2026-11-30T04:30:00.000Z');
const IST = 330 * 60 * 1000;

// ------------------------------------------------------------------ fakes

function clone(v) {
  return v == null ? v : structuredClone(v);
}

function makeFakeStore({ knowledge = [] } = {}) {
  const conversations = [];
  const messages = [];
  const leads = [];
  let tick = 0;
  const store = {
    kind: 'memory',
    _conversations: conversations,
    _messages: messages,
    _leads: leads,
    conversations: {
      async findOrCreate(q) {
        let c = conversations.find((x) => x.tenantKey === q.tenantKey && x.channel === q.channel && x.externalUserId === q.externalUserId);
        if (!c) {
          c = {
            id: crypto.randomUUID(),
            tenantKey: q.tenantKey,
            channel: q.channel,
            externalUserId: q.externalUserId,
            contactName: q.contactName || null,
            contactPhone: q.contactPhone || null,
            userId: q.userId || null,
            status: 'ai_active',
            language: null,
            messageCount: 0,
            unreadCount: 0,
            metadata: null,
            createdAt: new Date(),
            lastMessageAt: new Date(),
          };
          conversations.push(c);
        } else if (c.status === 'closed') {
          c.status = 'ai_active';
        }
        return clone(c);
      },
      async findByExternal(q) {
        return clone(conversations.find((x) => x.tenantKey === q.tenantKey && x.channel === q.channel && x.externalUserId === q.externalUserId) || null);
      },
      async getById(id) {
        return clone(conversations.find((x) => x.id === id) || null);
      },
      async update(id, patch) {
        const c = conversations.find((x) => x.id === id);
        if (!c) throw new Error('Conversation not found');
        Object.assign(c, clone(patch));
        return clone(c);
      },
    },
    messages: {
      async create(m) {
        if (m.externalMessageId && messages.some((x) => x.externalMessageId === m.externalMessageId)) {
          const err = new Error('A message with this externalMessageId already exists');
          err.code = 'DUPLICATE_EXTERNAL_ID';
          throw err;
        }
        tick += 1;
        const row = { id: crypto.randomUUID(), createdAt: new Date(NOW.getTime() + tick * 1000), ...clone(m) };
        messages.push(row);
        const c = conversations.find((x) => x.id === m.conversationId);
        c.messageCount += 1;
        if (m.direction === 'inbound') c.unreadCount += 1;
        return clone(row);
      },
      async existsByExternalId(id) {
        return messages.some((x) => x.externalMessageId === id);
      },
      async listByConversation(id, { limit = 50 } = {}) {
        return clone(messages.filter((x) => x.conversationId === id).slice(-limit));
      },
      async update(id, patch) {
        const m = messages.find((x) => x.id === id);
        Object.assign(m, clone(patch));
        return clone(m);
      },
    },
    leads: {
      async getByConversation(cid) {
        return clone(leads.find((l) => l.conversationId === cid) || null);
      },
      async getById(id) {
        return clone(leads.find((l) => l.id === id) || null);
      },
      async upsertForConversation(cid, fields) {
        let l = leads.find((x) => x.conversationId === cid);
        if (!l) {
          l = { id: crypto.randomUUID(), conversationId: cid, intentStage: 'new', score: 0, ...clone(fields) };
          leads.push(l);
        } else Object.assign(l, clone(fields));
        return clone(l);
      },
      async update(id, patch) {
        const l = leads.find((x) => x.id === id);
        Object.assign(l, clone(patch));
        return clone(l);
      },
    },
    knowledge: {
      async list({ tenantKey }) {
        return clone(knowledge.filter((d) => !d.tenantKey || d.tenantKey === tenantKey));
      },
    },
  };
  return store;
}

const ADVISORS = [
  { id: 'adv-priya', name: 'Priya Nair', title: 'Senior Wealth Advisor' },
  { id: 'adv-rohit', name: 'Rohit Verma', title: 'Tax & Retirement Specialist' },
];

function istInstant(dayOffsetFrom, baseDate, hh, mm) {
  const shifted = new Date(baseDate.getTime() + IST);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + dayOffsetFrom, hh, mm) - IST);
}

function makeFakeBookingService({ onCreate } = {}) {
  const bookings = [];
  const service = {
    bookings,
    createCalls: [],
    slotCalls: [],
    takenSlotIds: new Set(),
    async ensureDefaultAdvisors() {
      return ADVISORS;
    },
    async getAvailableSlots(opts) {
      service.slotCalls.push(opts);
      const from = opts.from ? new Date(opts.from) : NOW;
      const days = opts.days || 7;
      const out = [];
      for (let d = 0; d < days && out.length < (opts.limit || 8); d += 1) {
        for (const [hh, mm] of [[11, 0], [15, 30], [17, 30]]) {
          const start = istInstant(d, from, hh, mm);
          if (start.getTime() < NOW.getTime() + 3600e3) continue;
          const adv = ADVISORS[out.length % ADVISORS.length];
          const slotId = `slot_${adv.id}_${start.getTime()}`;
          if (service.takenSlotIds.has(slotId)) continue;
          out.push({
            slotId,
            advisorId: adv.id,
            advisorName: adv.name,
            advisorTitle: adv.title,
            startAt: start.toISOString(),
            endAt: new Date(start.getTime() + 30 * 60e3).toISOString(),
            label: 'label',
          });
          if (out.length >= (opts.limit || 8)) break;
        }
      }
      return out;
    },
    async createBooking(input) {
      service.createCalls.push(input);
      if (onCreate) await onCreate(input);
      const m = /^slot_(.+)_(\d+)$/.exec(input.slotId || '');
      if (!m) {
        const err = new Error('invalid');
        err.code = 'INVALID_SLOT';
        throw err;
      }
      if (service.takenSlotIds.has(input.slotId)) {
        const err = new Error('taken');
        err.code = 'SLOT_TAKEN';
        throw err;
      }
      const adv = ADVISORS.find((a) => a.id === m[1]) || ADVISORS[0];
      const startAt = new Date(Number(m[2]));
      const booking = {
        id: crypto.randomUUID(),
        tenantKey: input.tenantKey,
        advisorId: adv.id,
        advisor: { id: adv.id, name: adv.name, title: adv.title },
        conversationId: input.conversationId,
        leadId: input.leadId || null,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        topic: input.topic,
        mode: input.mode || 'phone',
        startAt: startAt.toISOString(),
        endAt: new Date(startAt.getTime() + 30 * 60e3).toISOString(),
        status: 'confirmed',
        meetingLink: input.mode === 'video' ? 'https://meet.jit.si/demo-room' : null,
        source: input.source,
      };
      bookings.push(booking);
      service.takenSlotIds.add(input.slotId);
      return clone(booking);
    },
    async cancelBooking({ bookingId }) {
      const b = bookings.find((x) => x.id === bookingId);
      b.status = 'cancelled';
      return clone(b);
    },
    async listForConversation(cid) {
      return clone(bookings.filter((b) => b.conversationId === cid));
    },
  };
  return service;
}

function makeFakeNotifications() {
  const calls = { escalations: [], bookings: [] };
  return {
    calls,
    async notifyEscalation(args) {
      calls.escalations.push(args);
      return { sent: false };
    },
    async notifyBookingCreated(args) {
      calls.bookings.push(args);
      return { sent: false };
    },
  };
}

/** Fake Anthropic SDK client: client.beta.messages.create(body) returns scripted responses. */
function makeFakeClaude(script) {
  const queue = script.slice();
  const client = {
    calls: [],
    beta: {
      messages: {
        async create(body) {
          client.calls.push(structuredClone(body));
          const next = queue.shift();
          if (!next) throw new Error('fake claude: no scripted response left');
          if (next instanceof Error) throw next;
          return typeof next === 'function' ? next(body, client.calls.length) : structuredClone(next);
        },
      },
    },
  };
  return client;
}

let respSeq = 0;
function resp(stopReason, content, usage = {}) {
  respSeq += 1;
  return {
    id: `msg_${respSeq}`,
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    stop_reason: stopReason,
    stop_details: null,
    content,
    usage: { input_tokens: 1200, output_tokens: 150, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0, ...usage },
  };
}
const thinking = (sig = 'sig') => ({ type: 'thinking', thinking: '', signature: sig });
const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input });
const textBlock = (text) => ({ type: 'text', text });

const SIP_DOC = {
  id: 'fin-sip-basics',
  tenantKey: 'bajaj-capital-demo',
  title: 'What is a SIP?',
  category: 'Mutual Funds',
  tags: ['sip', 'systematic investment plan'],
  content:
    'A SIP (systematic investment plan) lets you invest a fixed amount in a mutual fund every month. It builds discipline and averages your purchase cost over time. Many schemes allow SIPs from ₹500 a month. You can pause or stop a SIP at any time.',
};

let store;
let booking;
let notifications;

function setup({ claude = null, knowledge = [SIP_DOC], prisma = null, bookingOpts } = {}) {
  engine.__resetForTests();
  store = makeFakeStore({ knowledge });
  booking = makeFakeBookingService(bookingOpts);
  notifications = makeFakeNotifications();
  engine.__setDepsForTests({
    store,
    bookingService: booking,
    notificationService: notifications,
    prisma,
    now: () => NOW,
    claudeClient: claude,
  });
}

let sessionSeq = 0;
function newSession() {
  sessionSeq += 1;
  return `sim:test-session-${sessionSeq}-${crypto.randomUUID().slice(0, 8)}`;
}

function send(externalUserId, text, extra = {}) {
  return engine.processInboundMessage({
    tenantKey: 'bajaj-capital-demo',
    channel: 'simulator',
    externalUserId,
    contactName: 'Rahul Sharma',
    contactPhone: null,
    text,
    interactive: null,
    externalMessageId: null,
    ...extra,
  });
}

beforeEach(() => {
  respSeq = 0;
});

// ------------------------------------------------------------------ helpers for request assertions

function walkSchemas(schema, visit) {
  if (!schema || typeof schema !== 'object') return;
  visit(schema);
  if (schema.properties) for (const p of Object.values(schema.properties)) walkSchemas(p, visit);
  if (schema.items) walkSchemas(schema.items, visit);
  for (const key of ['anyOf', 'allOf']) if (Array.isArray(schema[key])) schema[key].forEach((s) => walkSchemas(s, visit));
}

function assertRequestShape(body) {
  assert.equal(body.model, 'claude-opus-5-5');
  assert.equal(body.max_tokens, 8192);
  assert.equal('thinking' in body, false, 'must not send thinking');
  for (const k of ['temperature', 'top_p', 'top_k', 'tool_choice']) assert.equal(k in body, false, `must not send ${k}`);
  assert.deepEqual(body.output_config, { effort: 'low' });
  assert.deepEqual(body.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(body.fallbacks, 'default');
  assert.equal('speed' in body, false);
  assert.ok(Array.isArray(body.system) && body.system.length === 2);
  assert.deepEqual(body.system[0].cache_control, { type: 'ephemeral' });
  assert.equal(body.system[1].cache_control, undefined);
  assert.match(body.system[1].text, /Turn context/);
  assert.ok(Array.isArray(body.tools) && body.tools.length > 0);
  let strictCount = 0;
  for (const tool of body.tools) {
    assert.ok(tool.name && tool.description && tool.input_schema, `tool ${tool.name} shape`);
    if (tool.strict) strictCount += 1;
    walkSchemas(tool.input_schema, (s) => {
      for (const banned of ['minimum', 'maximum', 'multipleOf', 'minLength', 'maxLength', 'exclusiveMinimum', 'exclusiveMaximum']) {
        assert.equal(banned in s, false, `${tool.name}: ${banned} not allowed`);
      }
      if (s.type === 'object') {
        assert.equal(s.additionalProperties, false, `${tool.name}: additionalProperties false`);
        assert.ok(Array.isArray(s.required), `${tool.name}: required array`);
      }
    });
  }
  assert.ok(strictCount >= body.tools.length - 1, 'all tools but update_lead_profile are strict');
  const stats = require('../../src/aiAssistant/engine/tools').strictSchemaStats(body.tools);
  assert.ok(stats.strictTools <= 20 && stats.optionalParams <= 24 && stats.unionParams <= 16, JSON.stringify(stats));
  // first message is a user turn, roles alternate, history is plain text
  assert.equal(body.messages[0].role, 'user');
}

// ------------------------------------------------------------------ Claude path

test('claude: SIP question -> tool loop -> buttons reply, trace steps, request shape', async () => {
  const claude = makeFakeClaude([
    resp('tool_use', [thinking('s1'), toolUse('toolu_1', 'calculate_sip', { monthly_amount: 5000, annual_return_pct: 12, years: 10 })]),
    resp('end_turn', [
      thinking('s2'),
      textBlock(
        'With *₹5,000/month* for 10 years at an assumed 12%, you could build about *₹11.62 lakh* (you invest ₹6 lakh). Illustrative only.\n<buttons>Add a step-up|Plan a goal|Talk to an advisor</buttons>'
      ),
    ]),
  ]);
  setup({ claude });
  const user = newSession();
  const result = await send(user, 'If I do a SIP of 5000 for 10 years how much will I get?');

  assert.equal(result.duplicate, false);
  assert.equal(result.handledBy, 'claude');
  assert.equal(claude.calls.length, 2);
  for (const call of claude.calls) assertRequestShape(call);

  // second request appends the assistant content verbatim (thinking + tool_use) then ONE tool_result message
  const second = claude.calls[1].messages;
  const assistantTurn = second[second.length - 2];
  assert.equal(assistantTurn.role, 'assistant');
  assert.deepEqual(assistantTurn.content.map((b) => b.type), ['thinking', 'tool_use']);
  assert.equal(assistantTurn.content[0].signature, 's1');
  const toolResultTurn = second[second.length - 1];
  assert.equal(toolResultTurn.role, 'user');
  assert.equal(toolResultTurn.content.length, 1);
  assert.equal(toolResultTurn.content[0].type, 'tool_result');
  assert.equal(toolResultTurn.content[0].tool_use_id, 'toolu_1');
  const toolOutput = JSON.parse(toolResultTurn.content[0].content);
  assert.equal(toolOutput.estimatedValue, 1161695);
  assert.equal(toolOutput.investedAmount, 600000);
  assert.equal(toolOutput.note, 'Illustrative; returns are not guaranteed');

  assert.equal(result.replies.length, 1);
  const reply = result.replies[0];
  assert.equal(reply.type, 'buttons');
  assert.deepEqual(reply.payload.buttons, [
    { id: 'qr_1', title: 'Add a step-up' },
    { id: 'qr_2', title: 'Plan a goal' },
    { id: 'qr_3', title: 'Talk to an advisor' },
  ]);
  assert.equal(reply.payload.footer, 'AI assistant · Not investment advice');
  assert.doesNotMatch(reply.text, /<buttons>/);
  assert.match(reply.text, /Mutual fund investments are subject to market risks, read all scheme related documents carefully\./);
  assert.match(reply.text, /STOP/, 'first reply carries the consent line');
  assert.equal(reply.sender, 'ai');
  assert.equal(reply.engine, 'claude');
  assert.equal(reply.model, 'claude-opus-5-5');
  assert.equal(reply.deliveryStatus, 'simulated');
  assert.ok(reply.trace, 'trace on first reply');

  const trace = result.trace;
  assert.equal(trace.engine, 'claude');
  assert.equal(trace.fallbackReason, null);
  assert.equal(trace.iterations, 2);
  assert.equal(trace.intent, 'sip_calculation');
  assert.equal(trace.steps.length, 1);
  assert.equal(trace.steps[0].kind, 'tool');
  assert.equal(trace.steps[0].name, 'calculate_sip');
  assert.equal(trace.steps[0].ok, true);
  assert.ok(trace.steps[0].outputPreview.length <= 160);
  assert.equal(typeof trace.steps[0].ms, 'number');
  assert.deepEqual(trace.usage, {
    inputTokens: 2400,
    outputTokens: 300,
    cacheReadTokens: 8000,
    cacheWriteTokens: 0,
    costUsd: claudeClient.computeCostUsd({ input_tokens: 2400, output_tokens: 300, cache_read_input_tokens: 8000 }, 'claude-opus-5-5'),
  });
  assert.ok(trace.guardrails.includes('disclaimer_added'));
  assert.equal(reply.inputTokens, 2400);
  assert.equal(reply.outputTokens, 300);

  const conv = store._conversations[0];
  assert.ok(conv.metadata.disclaimerShownAt, 'disclaimerShownAt recorded');
});

test('claude: get_available_slots -> list reply with slot rows', async () => {
  const claude = makeFakeClaude([
    resp('tool_use', [thinking(), toolUse('toolu_s', 'get_available_slots', { preferred_day: 'tomorrow', period: 'any' })]),
    resp('end_turn', [thinking(), textBlock('Happy to set that up! Here are tomorrow\'s open slots - pick whichever suits you.')]),
  ]);
  setup({ claude });
  const user = newSession();
  const result = await send(user, 'I want to start investing, can an advisor call me tomorrow?');
  assert.equal(result.handledBy, 'claude');
  assert.equal(result.replies.length, 1);
  const list = result.replies[0];
  assert.equal(list.type, 'list');
  assert.equal(list.payload.list.buttonLabel, 'View slots');
  assert.equal(list.payload.list.sections.length, 1);
  const rows = list.payload.list.sections[0].rows;
  assert.ok(rows.length >= 1 && rows.length <= 10);
  for (const row of rows) {
    assert.match(row.id, /^slot_/);
    assert.ok(row.title.length <= 24, row.title);
    assert.ok(row.description.length <= 72);
  }
  assert.equal(rows[0].title, 'Tue 1 Dec · 11:00 am');
  assert.equal(rows[0].description, 'Priya Nair · Senior Wealth Advisor');
  assert.equal(list.payload.footer, 'AI assistant · Not investment advice');
  // slots persisted for the next turn
  const conv = store._conversations[0];
  assert.equal(conv.metadata.lastSlots.length, rows.length);
  assert.equal(booking.slotCalls[0].days, 1);
});

test('claude: slot tap -> book_advisor_call -> text + booking_confirmation', async () => {
  // turn 1: offer slots
  const claude = makeFakeClaude([
    resp('tool_use', [thinking(), toolUse('t1', 'get_available_slots', { period: 'any' })]),
    resp('end_turn', [thinking(), textBlock('Pick a slot that works for you.')]),
  ]);
  setup({ claude });
  const user = newSession();
  const first = await send(user, 'Please book a call with an advisor');
  const row = first.replies[0].payload.list.sections[0].rows[0];

  // turn 2: tap -> the model books it
  let bookedSlotFromContext = null;
  const turn2 = [
    (body) => {
      bookedSlotFromContext = /The customer selected slot (slot_[^\s(]+)/.exec(body.system[1].text);
      const last = body.messages[body.messages.length - 1];
      assert.equal(last.role, 'user');
      assert.equal(last.content, `I'll take the ${row.title} slot.`);
      return resp('tool_use', [
        thinking('b1'),
        toolUse('t2', 'book_advisor_call', { slot_id: row.id, customer_name: 'Rahul Sharma', topic: 'Retirement planning', mode: 'phone' }),
        toolUse('t3', 'update_lead_profile', { name: 'Rahul Sharma', intent_signal: 'wants_call' }),
      ]);
    },
    resp('end_turn', [thinking('b2'), textBlock("You're all set, Rahul! 🎉 Priya will call you at the booked time.")]),
  ];
  claude.beta.messages.create = makeFakeClaude(turn2).beta.messages.create;
  const result = await send(user, row.title, { interactive: { id: row.id, title: row.title } });

  assert.ok(bookedSlotFromContext, 'dynamic context names the selected slot');
  assert.equal(bookedSlotFromContext[1], row.id);
  assert.equal(result.handledBy, 'claude');
  assert.equal(result.inboundMessage.payload.interactive.id, row.id);
  assert.equal(result.replies.length, 2);
  assert.equal(result.replies[0].type, 'text');
  assert.match(result.replies[0].text, /all set/);
  const card = result.replies[1];
  assert.equal(card.type, 'booking_confirmation');
  assert.equal(card.payload.booking.advisorName, 'Priya Nair');
  assert.equal(card.payload.booking.mode, 'phone');
  // first open slot: Mon 30 Nov 11:00 IST (now is 10:00 IST, 60-minute lead time)
  assert.equal(row.title, 'Mon 30 Nov · 11:00 am');
  assert.equal(card.payload.booking.timeLabel, 'Mon, 30 Nov · 11:00 am IST');
  assert.ok(card.payload.booking.id && card.payload.booking.startAt && card.payload.booking.endAt);
  assert.match(card.text, /Advisor call booked/);
  assert.equal(card.trace, null, 'trace only on the first reply');
  assert.equal(booking.createCalls.length, 1);
  assert.equal(booking.createCalls[0].source, 'simulator');
  assert.equal(booking.createCalls[0].customerName, 'Rahul Sharma');
  assert.equal(result.trace.steps.map((s) => s.name).sort().join(','), 'book_advisor_call,update_lead_profile');
  assert.equal(result.lead.intentStage, 'booked');
  assert.ok(result.lead.score >= 25);
  const conv = store._conversations[0];
  assert.equal(conv.metadata.selectedSlotId, null);
  assert.equal(conv.metadata.lastSlots, null);
});

test('claude: refusal -> fallback engine answers the turn', async () => {
  const claude = makeFakeClaude([resp('refusal', [])]);
  setup({ claude });
  const result = await send(newSession(), 'Hi');
  assert.equal(result.handledBy, 'fallback');
  assert.equal(result.trace.engine, 'fallback');
  assert.equal(result.trace.fallbackReason, 'refusal');
  assert.match(result.replies[0].text, /Arth/);
});

test('claude: API error and timeout -> fallback with reason', async () => {
  const Anthropic = claudeClient.loadSdk();
  const apiError = new Anthropic.InternalServerError(500, { type: 'error', error: { type: 'api_error', message: 'boom' } }, 'boom', new Headers());
  setup({ claude: makeFakeClaude([apiError]) });
  const r1 = await send(newSession(), 'How does a SIP work?');
  assert.equal(r1.handledBy, 'fallback');
  assert.equal(r1.trace.fallbackReason, 'api_error');
  assert.match(r1.replies[0].text, /What is a SIP\?/);

  setup({ claude: makeFakeClaude([new Anthropic.APIConnectionTimeoutError()]) });
  const r2 = await send(newSession(), 'Hi');
  assert.equal(r2.trace.fallbackReason, 'timeout');
});

test('claude: max_tokens with a pending tool_use is retried once, never executed', async () => {
  const claude = makeFakeClaude([
    resp('max_tokens', [thinking(), toolUse('tx', 'book_advisor_call', { slot_id: 'slot_x_1', customer_name: 'A', topic: 'x' })]),
    resp('end_turn', [thinking(), textBlock('A SIP is a monthly investment plan.')]),
  ]);
  setup({ claude });
  const result = await send(newSession(), 'what is a sip');
  assert.equal(result.handledBy, 'claude');
  assert.equal(claude.calls.length, 2);
  assert.equal(booking.createCalls.length, 0);
  assert.deepEqual(claude.calls[0].messages, claude.calls[1].messages, 'same request re-sent');
});

test('claude: strict-schema compilation 400 -> retried once without strict', async () => {
  const Anthropic = claudeClient.loadSdk();
  const tooComplex = new Anthropic.BadRequestError(
    400,
    { type: 'error', error: { type: 'invalid_request_error', message: 'Schema is too complex for compilation.' } },
    'Schema is too complex for compilation.',
    new Headers()
  );
  const claude = makeFakeClaude([tooComplex, resp('end_turn', [textBlock('Namaste! How can I help?')])]);
  setup({ claude });
  const result = await send(newSession(), 'hello there');
  assert.equal(result.handledBy, 'claude');
  assert.equal(claude.calls.length, 2);
  assert.ok(claude.calls[1].tools.every((t) => !('strict' in t)));
});

test('claude: server-side fallback blocks before the boundary are not echoed', () => {
  const content = [thinking('a'), toolUse('x', 'calculate_sip', {}), { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-4-8' } }, textBlock('hi')];
  const out = engine.sanitizeAssistantContent(content);
  assert.deepEqual(out.map((b) => b.type), ['fallback', 'text']);
  const plain = [thinking('a'), textBlock('x')];
  assert.equal(engine.sanitizeAssistantContent(plain), plain);
});

test('claude: history replay is plain text, starts with user, alternates, no thinking', async () => {
  const claude = makeFakeClaude([
    resp('end_turn', [thinking(), textBlock('Hello! <buttons>How does SIP work?|Talk to an advisor</buttons>')]),
    resp('end_turn', [thinking(), textBlock('Sure.')]),
    (body) => {
      const msgs = body.messages;
      assert.equal(msgs[0].role, 'user');
      for (let i = 1; i < msgs.length; i += 1) assert.notEqual(msgs[i].role, msgs[i - 1].role, 'roles alternate');
      for (const m of msgs) assert.equal(typeof m.content, 'string', 'history is plain text');
      assert.match(msgs[1].content, /<buttons>How does SIP work\?\|Talk to an advisor<\/buttons>/);
      assert.equal(msgs[msgs.length - 1].content, 'third');
      return resp('end_turn', [textBlock('ok')]);
    },
  ]);
  setup({ claude });
  const user = newSession();
  await send(user, 'first');
  await send(user, 'second');
  const r = await send(user, 'third');
  assert.equal(r.handledBy, 'claude');

  // unit: notices dropped, consecutive same-role merged, leading assistant dropped
  const turns = engine.buildHistoryMessages(
    [
      { id: '0', direction: 'outbound', sender: 'ai', type: 'text', text: 'proactive hello' },
      { id: '1', direction: 'inbound', sender: 'customer', type: 'text', text: 'a' },
      { id: '2', direction: 'inbound', sender: 'customer', type: 'text', text: 'b' },
      { id: '3', direction: 'outbound', sender: 'system', type: 'notice', text: 'Agent joined' },
      { id: '4', direction: 'outbound', sender: 'agent', type: 'text', text: 'human reply' },
      { id: '5', direction: 'inbound', sender: 'customer', type: 'text', text: 'Tue 1 Dec · 11:00 am', payload: { interactive: { id: 'slot_a_1', title: 'Tue 1 Dec · 11:00 am' } } },
    ],
    { currentMessageId: 'now', currentUserText: 'c', limit: 20 }
  );
  assert.deepEqual(turns, [
    { role: 'user', content: 'a\n\nb' },
    { role: 'assistant', content: 'human reply' },
    { role: 'user', content: "I'll take the Tue 1 Dec · 11:00 am slot.\n\nc" },
  ]);
});

test('claude: AGENT is escalated deterministically and the model is told', async () => {
  let dynamic = '';
  const claude = makeFakeClaude([
    (body) => {
      dynamic = body.system[1].text;
      return resp('end_turn', [textBlock('Sure - a team member will join this chat shortly.')]);
    },
  ]);
  setup({ claude });
  const r = await send(newSession(), 'AGENT');
  assert.equal(r.handledBy, 'claude');
  assert.equal(notifications.calls.escalations.length, 1);
  assert.match(dynamic, /team has just been notified/);
  assert.equal(store._conversations[0].metadata.needsHuman, true);
  assert.ok(r.trace.guardrails.includes('escalated'));
  assert.equal(r.trace.steps[0].name, 'escalate_to_human');
});

// ------------------------------------------------------------------ fallback path (no API key)

test('fallback: greeting, SIP math, booking flow end to end', async () => {
  setup({ claude: null });
  const user = newSession();

  const hi = await send(user, 'Hi');
  assert.equal(hi.handledBy, 'fallback');
  assert.equal(hi.trace.fallbackReason, 'no_api_key');
  assert.equal(hi.replies[0].type, 'buttons');
  assert.match(hi.replies[0].text, /Arth/);
  assert.match(hi.replies[0].text, /STOP/);
  assert.equal(hi.replies[0].payload.buttons.length, 3);

  const sip = await send(user, 'SIP of 5k per month for 10 years');
  assert.equal(sip.trace.intent, 'sip_calculation');
  assert.match(sip.replies[0].text, /₹11\.62 lakh/);
  assert.match(sip.replies[0].text, /₹6 lakh/);
  assert.match(sip.replies[0].text, /not guaranteed/);
  assert.match(sip.replies[0].text, /Mutual fund investments are subject to market risks/);
  assert.ok(sip.trace.steps.some((s) => s.name === 'calculate_sip' && s.ok));
  assert.equal(sip.lead.investmentAmount, 5000);

  const book = await send(user, 'Talk to an advisor', { interactive: { id: 'fb_intent_book_call', title: 'Talk to an advisor' } });
  assert.equal(book.replies[0].type, 'buttons');
  assert.deepEqual(book.replies[0].payload.buttons.map((b) => b.id), ['fb_day_today', 'fb_day_tomorrow', 'fb_day_week']);

  const slots = await send(user, 'Tomorrow', { interactive: { id: 'fb_day_tomorrow', title: 'Tomorrow' } });
  assert.equal(slots.replies[0].type, 'list');
  const row = slots.replies[0].payload.list.sections[0].rows[0];
  assert.match(row.id, /^slot_/);

  const done = await send(user, row.title, { interactive: { id: row.id, title: row.title } });
  assert.equal(done.replies.length, 2);
  assert.equal(done.replies[1].type, 'booking_confirmation');
  assert.equal(booking.createCalls[0].customerName, 'Rahul Sharma');
  assert.equal(booking.createCalls[0].topic, 'SIP & mutual funds');
  assert.equal(done.lead.intentStage, 'booked');
  assert.equal(done.trace.engine, 'fallback');
});

test('fallback: risk profile 3-question button flow', async () => {
  setup({ claude: null });
  const user = newSession();
  const q1 = await send(user, "What's my risk profile?");
  assert.deepEqual(q1.replies[0].payload.buttons.map((b) => b.title), ['Under 30', '30-45', 'Above 45']);
  const q2 = await send(user, '30-45', { interactive: { id: 'fb_risk_age_38', title: '30-45' } });
  assert.match(q2.replies[0].text, /2\/3/);
  const q3 = await send(user, '7+ years', { interactive: { id: 'fb_risk_h_10', title: '7+ years' } });
  assert.match(q3.replies[0].text, /3\/3/);
  const res = await send(user, 'Hold and wait', { interactive: { id: 'fb_risk_fall_hold', title: 'Hold and wait' } });
  assert.match(res.replies[0].text, /risk profile: (Moderate|Aggressive|Conservative)/);
  assert.ok(res.trace.steps.some((s) => s.name === 'assess_risk_profile' && s.ok));
  assert.ok(['moderate', 'aggressive', 'conservative'].includes(res.lead.riskProfile));
});

test('fallback: "are you really Bajaj Capital?" gets the concept-demo disclosure', async () => {
  setup({ claude: null });
  const r = await send(newSession(), 'are you really bajaj capital?');
  assert.equal(r.trace.intent, 'identity');
  const text = r.replies[0].text;
  assert.match(text, /concept demo prepared for Bajaj Capital by Assured Rewards, not Bajaj Capital's official service/);
  assert.match(text, /Bajaj Capital advisor can confirm/);
  assert.doesNotMatch(text, /market risks/, 'no MF disclaimer on an identity answer');
  assert.equal((text.match(/I'm \*Arth\*/g) || []).length, 1, 'no duplicated intro');
});

test('fallback: retirement starter prompt asks age then computes', async () => {
  setup({ claude: null });
  const user = newSession();
  const a = await send(user, 'Plan ₹1 crore for retirement');
  assert.match(a.replies[0].text, /How old are you/);
  const b = await send(user, '32');
  assert.match(b.replies[0].text, /₹1 crore/);
  assert.ok(b.trace.steps.some((s) => s.name === 'calculate_goal_plan' && s.ok));
});

test('fallback: assured-rewards wallet uses clearly-labelled sample data in the simulator', async () => {
  setup({ claude: null });
  const r = await engine.processInboundMessage({
    tenantKey: 'assured-rewards',
    channel: 'simulator',
    externalUserId: newSession(),
    contactName: 'Anita',
    text: 'Where is my cashback?',
  });
  assert.equal(r.trace.intent, 'cashback_status');
  assert.match(r.replies[0].text, /demo data/);
  assert.match(r.replies[0].text, /₹1,245\.50/);
  assert.equal(r.replies[0].payload.footer, 'Assured Rewards · AI assistant');
  assert.ok(r.trace.steps.some((s) => s.name === 'get_my_rewards_account'));
});

test('whatsapp + assured-rewards: links the user by phone and reads the wallet via Prisma (fake)', async () => {
  const fakePrisma = {
    user: {
      async findFirst({ where }) {
        assert.ok(where.phoneNumber.in.includes('9876543210'));
        return {
          id: 'user-1',
          name: 'Anita',
          Wallet: {
            id: 'w1',
            balance: '320.00',
            lockedBalance: '0',
            currency: 'INR',
            Transactions: [{ type: 'credit', category: 'cashback_payout', amount: '40.00', status: 'success', description: 'Scan', createdAt: NOW }],
            Withdrawals: [],
          },
        };
      },
      async findUnique() {
        return null;
      },
    },
    transaction: {
      async aggregate() {
        return { _sum: { amount: '1290.00' } };
      },
    },
  };
  setup({ claude: null, prisma: fakePrisma });
  const r = await engine.processInboundMessage({
    tenantKey: 'assured-rewards',
    channel: 'whatsapp',
    externalUserId: '919876543210',
    contactName: 'Anita',
    contactPhone: '919876543210',
    text: 'what is my wallet balance',
    externalMessageId: 'wamid.balance1',
  });
  assert.equal(r.conversation.userId, 'user-1');
  assert.match(r.replies[0].text, /₹320/);
  assert.match(r.replies[0].text, /₹1,290/);
  assert.doesNotMatch(r.replies[0].text, /demo data/);
  assert.equal(r.replies[0].deliveryStatus, 'pending');
});

// ------------------------------------------------------------------ guardrails

test('PII is redacted before storage and before the model sees it; reply carries a privacy warning', async () => {
  let seen = '';
  const claude = makeFakeClaude([
    (body) => {
      seen = JSON.stringify(body);
      return resp('end_turn', [textBlock('Thanks - how can I help with your investments?')]);
    },
  ]);
  setup({ claude });
  const r = await send(newSession(), 'My PAN is ABCDE1234F and card 4111 1111 1111 1111, otp 482913');
  assert.doesNotMatch(seen, /ABCDE1234F|4111 1111|482913/);
  assert.match(seen, /\[PAN removed\]/);
  assert.equal(r.inboundMessage.text.includes('ABCDE1234F'), false);
  assert.deepEqual(r.inboundMessage.payload.redactions, ['pan', 'card', 'otp']);
  assert.match(r.replies[0].text, /^🔒 For your safety/);
  assert.ok(r.trace.guardrails.includes('pii_redacted:pan'));
  assert.ok(r.trace.guardrails.includes('pii_redacted:card'));
  for (const m of store._messages) assert.equal(JSON.stringify(m).includes('ABCDE1234F'), false);
});

test('STOP opts out (confirmed once), further messages get no reply, START opts back in', async () => {
  setup({ claude: makeFakeClaude([]) });
  const user = newSession();
  const stop = await send(user, 'STOP');
  assert.equal(stop.handledBy, 'opted_out');
  assert.equal(stop.replies.length, 1);
  assert.match(stop.replies[0].text, /unsubscribed/);
  assert.equal(store._conversations[0].metadata.optedOut, true);

  const silent = await send(user, 'hello?');
  assert.equal(silent.handledBy, 'opted_out');
  assert.equal(silent.replies.length, 0);
  assert.ok(silent.inboundMessage, 'inbound still stored');

  const again = await send(user, 'stop');
  assert.equal(again.replies.length, 0, 'confirm only once');

  const start = await send(user, 'START');
  assert.equal(start.handledBy, 'fallback');
  assert.match(start.replies[0].text, /Welcome back/);
  assert.equal(store._conversations[0].metadata.optedOut, false);
});

test('human_takeover -> inbound stored, no AI reply', async () => {
  const claude = makeFakeClaude([]);
  setup({ claude });
  const user = newSession();
  await send(user, 'STOP'); // creates the conversation (opt-out path, no Claude call)
  await send(user, 'START');
  store._conversations[0].status = 'human_takeover';
  const r = await send(user, 'Are you there?');
  assert.equal(r.handledBy, 'human_pending');
  assert.equal(r.replies.length, 0);
  assert.equal(r.inboundMessage.text, 'Are you there?');
  assert.equal(claude.calls.length, 0);
});

test('duplicate externalMessageId is processed once', async () => {
  setup({ claude: null });
  const input = {
    tenantKey: 'assured-rewards',
    channel: 'whatsapp',
    externalUserId: '919999999999',
    contactName: 'Dup',
    contactPhone: '919999999999',
    text: 'Hi',
    externalMessageId: 'wamid.DUP1',
  };
  const [a, b] = await Promise.all([engine.processInboundMessage(input), engine.processInboundMessage(input)]);
  const c = await engine.processInboundMessage(input);
  const results = [a, b, c];
  assert.equal(results.filter((x) => !x.duplicate).length, 1);
  assert.equal(results.filter((x) => x.duplicate).length, 2);
  for (const d of results.filter((x) => x.duplicate)) {
    assert.equal(d.handledBy, 'none');
    assert.deepEqual(d.replies, []);
  }
  assert.equal(store._messages.filter((m) => m.direction === 'inbound').length, 1);
});

test('whatsapp: a demo tenant is never served to a non-allowlisted contact (engine guard)', async () => {
  const saved = { a: process.env.AI_WHATSAPP_DEMO_ALLOWLIST, b: process.env.AI_WHATSAPP_ALLOW_DEMO_TENANTS };
  delete process.env.AI_WHATSAPP_DEMO_ALLOWLIST;
  delete process.env.AI_WHATSAPP_ALLOW_DEMO_TENANTS;
  try {
    setup({ claude: null });
    const blocked = await engine.processInboundMessage({
      tenantKey: 'bajaj-capital-demo',
      channel: 'whatsapp',
      externalUserId: '919811111111',
      contactName: 'Stranger',
      contactPhone: '919811111111',
      text: 'Hi',
      externalMessageId: 'wamid.demo-guard-1',
    });
    assert.equal(blocked.conversation.tenantKey, 'assured-rewards');
    assert.match(blocked.replies[0].text, /Ria/);
    assert.doesNotMatch(blocked.replies[0].text, /Arth/);

    process.env.AI_WHATSAPP_DEMO_ALLOWLIST = '9811111111';
    const allowed = await engine.processInboundMessage({
      tenantKey: 'bajaj-capital-demo',
      channel: 'whatsapp',
      externalUserId: '919811111111',
      contactName: 'Tester',
      contactPhone: '919811111111',
      text: 'Hi',
      externalMessageId: 'wamid.demo-guard-2',
    });
    assert.equal(allowed.conversation.tenantKey, 'bajaj-capital-demo');
    assert.match(allowed.replies[0].text, /Arth\*, an AI financial-planning assistant — a concept demo prepared for Bajaj Capital by Assured Rewards/);
  } finally {
    if (saved.a === undefined) delete process.env.AI_WHATSAPP_DEMO_ALLOWLIST;
    else process.env.AI_WHATSAPP_DEMO_ALLOWLIST = saved.a;
    if (saved.b === undefined) delete process.env.AI_WHATSAPP_ALLOW_DEMO_TENANTS;
    else process.env.AI_WHATSAPP_ALLOW_DEMO_TENANTS = saved.b;
  }
});

test('simulator reset (closed conversation) restarts with a fresh welcome', async () => {
  setup({ claude: null });
  const user = newSession();
  await send(user, 'Hi');
  store._conversations[0].status = 'closed';
  const r = await send(user, 'How does a SIP work?');
  assert.equal(r.conversation.status, 'ai_active');
  assert.match(r.replies[0].text, /Arth/);
  assert.match(r.replies[0].text, /STOP/);
  assert.ok(r.conversation.metadata.reopenedAt);
});
