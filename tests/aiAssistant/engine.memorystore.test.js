'use strict';

/**
 * Integration: the engine against the platform's REAL memory store, bookingService and
 * notificationService (AI_STORE=memory; no database, no SMTP, no network). Claude is a
 * scripted fake SDK client; the fallback flow runs with no client at all.
 * Skipped automatically when the platform modules are not present.
 */

process.env.AI_LOG_LEVEL = process.env.AI_LOG_LEVEL || 'silent';
process.env.AI_STORE = 'memory';
process.env.AI_SEED_DEMO_DATA = 'false';
process.env.SMTP_HOST = '';
delete process.env.AI_ADVISOR_NOTIFY_EMAIL;
delete process.env.ANTHROPIC_API_KEY;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const base = path.join(__dirname, '../../src/aiAssistant');
const hasPlatform = ['store/index.js', 'store/memoryStore.js', 'services/bookingService.js', 'services/notificationService.js'].every((f) =>
  fs.existsSync(path.join(base, f))
);

// Monday 1 March 2027, 10:00 IST (deterministic, always in the future)
const NOW = new Date('2027-03-01T04:30:00.000Z');

const quietConsole = {};
before(() => {
  for (const k of ['log', 'info', 'warn']) {
    quietConsole[k] = console[k];
    console[k] = () => {};
  }
});
after(() => {
  for (const [k, fn] of Object.entries(quietConsole)) console[k] = fn;
});

function fakeClaude(script) {
  const queue = script.slice();
  const client = {
    calls: [],
    beta: {
      messages: {
        async create(body) {
          client.calls.push(structuredClone(body));
          const next = queue.shift();
          if (!next) throw new Error('no scripted response');
          return typeof next === 'function' ? next(body) : next;
        },
      },
    },
  };
  return client;
}

const resp = (stop_reason, content) => ({
  id: `msg_${crypto.randomUUID()}`,
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  stop_reason,
  stop_details: null,
  content,
  usage: { input_tokens: 900, output_tokens: 120, cache_read_input_tokens: 3500, cache_creation_input_tokens: 0 },
});

function freshEngine({ claudeClient }) {
  const { resetStoreForTests } = require('../../src/aiAssistant/store');
  resetStoreForTests();
  const engine = require('../../src/aiAssistant/engine');
  engine.__resetForTests();
  engine.__setDepsForTests({ prisma: null, now: () => NOW, claudeClient });
  return engine;
}

test('real memory store + bookingService: Claude offers slots, books the tapped slot', { skip: !hasPlatform && 'platform modules missing' }, async () => {
  let slotIdFromTool = null;
  const claude = fakeClaude([
    resp('tool_use', [{ type: 'thinking', thinking: '', signature: 'a' }, { type: 'tool_use', id: 'tu1', name: 'get_available_slots', input: { preferred_day: 'tomorrow', period: 'any' } }]),
    (body) => {
      const result = JSON.parse(body.messages[body.messages.length - 1].content[0].content);
      assert.ok(result.slots.length > 0, 'real bookingService returned slots');
      slotIdFromTool = result.slots[0].slot_id;
      return resp('end_turn', [{ type: 'text', text: 'Here are tomorrow’s free slots - tap one to book.' }]);
    },
  ]);
  const engine = freshEngine({ claudeClient: claude });
  const { getStore } = require('../../src/aiAssistant/store');
  const user = `sim:mem-${crypto.randomUUID().slice(0, 8)}`;

  const first = await engine.processInboundMessage({
    tenantKey: 'bajaj-capital-demo',
    channel: 'simulator',
    externalUserId: user,
    contactName: 'Meera Iyer',
    text: 'I am ready to start a SIP - can an advisor call me tomorrow?',
  });
  assert.equal(first.handledBy, 'claude');
  assert.equal(first.replies[0].type, 'list');
  const rows = first.replies[0].payload.list.sections[0].rows;
  assert.equal(rows[0].id, slotIdFromTool);
  assert.match(rows[0].title, /^Tue 2 Mar · /, 'tomorrow in IST');
  assert.match(rows[0].description, /Priya Nair|Rohit Verma|Sana Qureshi/);

  const tap = rows[0];
  const claude2 = fakeClaude([
    resp('tool_use', [
      { type: 'thinking', thinking: '', signature: 'b' },
      { type: 'tool_use', id: 'tu2', name: 'book_advisor_call', input: { slot_id: tap.id, customer_name: 'Meera Iyer', topic: 'Starting a SIP', mode: 'phone' } },
    ]),
    resp('end_turn', [{ type: 'text', text: 'Booked! Your advisor will call you then.' }]),
  ]);
  engine.__setDepsForTests({ claudeClient: claude2 });
  const second = await engine.processInboundMessage({
    tenantKey: 'bajaj-capital-demo',
    channel: 'simulator',
    externalUserId: user,
    contactName: 'Meera Iyer',
    text: tap.title,
    interactive: { id: tap.id, title: tap.title },
  });
  assert.equal(second.handledBy, 'claude');
  assert.deepEqual(second.replies.map((r) => r.type), ['text', 'booking_confirmation']);
  const view = second.replies[1].payload.booking;
  assert.equal(view.mode, 'phone');
  assert.match(view.timeLabel, /^Tue, 2 Mar · .+ IST$/);

  const store = await getStore();
  assert.equal(store.kind, 'memory');
  const { items } = await store.bookings.list({ conversationId: second.conversation.id });
  assert.equal(items.length, 1);
  assert.equal(items[0].status, 'confirmed');
  assert.equal(items[0].customerName, 'Meera Iyer');
  assert.equal(items[0].source, 'simulator');
  assert.equal(items[0].id, view.id);
  const lead = await store.leads.getByConversation(second.conversation.id);
  assert.equal(lead.intentStage, 'booked');
  assert.equal(lead.name, 'Meera Iyer');
  const messages = await store.messages.listByConversation(second.conversation.id, { limit: 50 });
  assert.equal(messages.length, 5); // in, out(list), in(tap), out(text), out(card)
  assert.ok(messages[1].trace && messages[1].trace.steps[0].name === 'get_available_slots');
  assert.equal(second.conversation.metadata.selectedSlotId, null);

  // booking the same slot again -> SLOT_TAKEN handled as a tool result with alternatives
  const other = `sim:mem-${crypto.randomUUID().slice(0, 8)}`;
  const claude3 = fakeClaude([
    resp('tool_use', [{ type: 'tool_use', id: 'tu3', name: 'book_advisor_call', input: { slot_id: tap.id, customer_name: 'Arjun Rao', topic: 'Tax planning' } }]),
    (body) => {
      const result = JSON.parse(body.messages[body.messages.length - 1].content[0].content);
      assert.equal(result.ok, false);
      assert.equal(result.error, 'SLOT_TAKEN');
      assert.ok(result.alternativeSlots.length > 0);
      return resp('end_turn', [{ type: 'text', text: 'That slot just went - please pick another.' }]);
    },
  ]);
  engine.__setDepsForTests({ claudeClient: claude3 });
  const clash = await engine.processInboundMessage({ tenantKey: 'bajaj-capital-demo', channel: 'simulator', externalUserId: other, contactName: 'Arjun Rao', text: 'Book that 11 am slot for me' });
  assert.equal(clash.replies[0].type, 'list', 'alternatives shown as a list');
});

test('real memory store: no-API-key fallback booking flow end to end', { skip: !hasPlatform && 'platform modules missing' }, async () => {
  const engine = freshEngine({ claudeClient: null });
  const { getStore } = require('../../src/aiAssistant/store');
  const user = `sim:mem-${crypto.randomUUID().slice(0, 8)}`;
  const say = (text, interactive = null) =>
    engine.processInboundMessage({ tenantKey: 'assured-rewards', channel: 'simulator', externalUserId: user, contactName: 'Kiran (Acme Foods)', text, interactive });

  const hi = await say('Hi');
  assert.equal(hi.trace.fallbackReason, 'no_api_key');
  assert.match(hi.replies[0].text, /Ria/);
  const brand = await say("I'm a brand", { id: 'fb_intent_brand_onboarding', title: "I'm a brand" });
  assert.equal(brand.trace.intent, 'brand_onboarding');
  assert.ok(brand.replies[0].payload.buttons.some((b) => b.id === 'fb_intent_book_call'));
  const days = await say('Book a demo call', { id: 'fb_intent_book_call', title: 'Book a demo call' });
  assert.deepEqual(days.replies[0].payload.buttons.map((b) => b.title), ['Today', 'Tomorrow', 'This week']);
  const list = await say('This week', { id: 'fb_day_week', title: 'This week' });
  assert.equal(list.replies[0].type, 'list');
  const row = list.replies[0].payload.list.sections[0].rows[0];
  assert.match(row.description, /Brand Partnerships Desk|Customer Success Desk/);
  const done = await say(row.title, { id: row.id, title: row.title });
  assert.deepEqual(done.replies.map((r) => r.type), ['text', 'booking_confirmation']);
  assert.equal(done.replies[1].payload.booking.mode, 'video', 'assured-rewards demos default to video');
  assert.match(done.replies[1].payload.booking.meetingLink || '', /^https:\/\//);
  const store = await getStore();
  const { items } = await store.bookings.list({ conversationId: done.conversation.id });
  assert.equal(items.length, 1);
  assert.equal(items[0].topic, 'QR cashback campaign demo');
  assert.equal(done.lead.intentStage, 'booked');
});
