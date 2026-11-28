'use strict';

// End-to-end through the REAL engine (fallback mode: no ANTHROPIC_API_KEY), memory store, no database.
process.env.DATABASE_URL = 'postgresql://offline:offline@127.0.0.1:1/never_connect';
process.env.AI_STORE = 'memory';
process.env.ANTHROPIC_API_KEY = '';
process.env.AI_SEED_DEMO_DATA = 'false';
process.env.AI_LOG_LEVEL = 'error';
process.env.AI_CONSOLE_ACCESS_KEY = 'e2e-console-key';
process.env.AI_WHATSAPP_AUTOREPLY = 'true';
process.env.WHATSAPP_GRAPH_VERSION = 'v99.0';
process.env.WHATSAPP_PHONE_NUMBER_ID = '100000000000001';
process.env.WHATSAPP_ACCESS_TOKEN = 'e2e-token';
delete process.env.WHATSAPP_APP_SECRET;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const AI = path.resolve(__dirname, '../../src/aiAssistant');
const engineReady = ['engine/index.js', 'tenants/index.js', 'knowledge/retriever.js', 'services/leadService.js', 'config.js'].every((file) =>
  fs.existsSync(path.join(AI, file)),
);

const realFetch = globalThis.fetch;
const graphCalls = [];
globalThis.fetch = async (url, options = {}) => {
  if (String(url).startsWith('https://graph.facebook.com/')) {
    const body = JSON.parse(options.body || '{}');
    graphCalls.push({ url: String(url), body });
    return new Response(JSON.stringify(body.status === 'read' ? { success: true } : { messages: [{ id: `wamid.e2e.${graphCalls.length}` }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  return realFetch(url, options);
};

let server;
let base;

test.before(async () => {
  if (!engineReady) return;
  const express = require('express');
  const { aiAssistantRouter } = require(path.join(AI, 'index'));
  const app = express();
  app.use('/api/ai-assistant', aiAssistantRouter);
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api/ai-assistant`;
});
test.after(() => (server ? new Promise((resolve) => server.close(resolve)) : undefined));

const quiet = async (fn) => {
  const saved = [console.log, console.info, console.warn];
  console.log = console.info = console.warn = () => {};
  try {
    return await fn();
  } finally {
    [console.log, console.info, console.warn] = saved;
  }
};

const simulator = (sessionId, tenantKey) => async (body) => {
  const response = await quiet(() =>
    globalThis.fetch(`${base}/public/simulator/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tenantKey, sessionId, contactName: 'Asha Verma', ...body }),
    }),
  );
  assert.equal(response.status, 200, `simulator answered ${response.status}`);
  return response.json();
};

test('e2e: simulator -> real fallback engine -> slot list -> booking -> console', { skip: !engineReady && 'engine files not present yet' }, async () => {
  const send = simulator('e2eSessionBooking1', 'bajaj-capital-demo');

  const first = await send({ text: 'How does a SIP work?' });
  assert.equal(first.handledBy, 'fallback');
  assert.ok(first.replies.length >= 1);
  assert.equal(first.trace.engine, 'fallback');
  assert.ok(first.replies.every((m) => m.direction === 'outbound' && m.deliveryStatus === 'simulated'));

  // Ask for a call, then follow the assistant's prompts (day buttons, then the slot list).
  let turn = await send({ text: 'I want to book a call with an advisor' });
  let list = null;
  for (let step = 0; step < 4 && !list; step += 1) {
    list = turn.replies.find((m) => m.type === 'list' && m.payload && m.payload.list);
    if (list) break;
    const buttons = turn.replies.find((m) => m.type === 'buttons');
    const choice = buttons && (buttons.payload.buttons.find((b) => /this week/i.test(b.title)) || buttons.payload.buttons.find((b) => /tomorrow|today|advisor|call/i.test(b.title)));
    turn = choice ? await send({ interactive: { id: choice.id, title: choice.title } }) : await send({ text: 'Show me available slots this week' });
  }
  assert.ok(list, 'the assistant offered a slot list');
  const rows = list.payload.list.sections.flatMap((section) => section.rows);
  assert.ok(rows.length >= 1 && rows.length <= 10);
  assert.ok(rows.every((row) => /^slot_/.test(row.id)));

  let confirmation = null;
  turn = await send({ interactive: { id: rows[0].id, title: rows[0].title } });
  for (let step = 0; step < 2 && !confirmation; step += 1) {
    confirmation = turn.replies.find((m) => m.type === 'booking_confirmation');
    if (!confirmation) turn = await send({ text: 'My name is Asha Verma' });
  }
  assert.ok(confirmation, 'booking confirmed in chat');
  assert.ok(confirmation.payload.booking.id);

  const { getStore } = require(path.join(AI, 'store'));
  const store = await getStore();
  const booking = await store.bookings.getById(confirmation.payload.booking.id);
  assert.equal(booking.status, 'confirmed');
  assert.equal(booking.conversationId, turn.conversationId);
  assert.equal(booking.advisor.name, confirmation.payload.booking.advisorName);
  const lead = await store.leads.getByConversation(turn.conversationId);
  assert.equal(lead.intentStage, 'booked');
  assert.equal(booking.leadId, lead.id);

  const headers = { 'X-AI-Console-Key': 'e2e-console-key' };
  const detail = await (await globalThis.fetch(`${base}/console/conversations/${turn.conversationId}`, { headers })).json();
  assert.equal(detail.bookings.length, 1);
  assert.equal(detail.lead.intentStage, 'booked');
  const overview = await (await globalThis.fetch(`${base}/console/overview?tenantKey=bajaj-capital-demo`, { headers })).json();
  assert.equal(overview.kpis.bookings, 1);
  assert.equal(overview.kpis.upcomingBookings, 1);
  const ics = await globalThis.fetch(`${base}/console/bookings/${booking.id}/ics`, { headers });
  assert.equal(ics.status, 200);
  assert.match(await ics.text(), /BEGIN:VEVENT/);

  // The same slot cannot be booked twice: a second customer gets alternatives, not a double booking.
  const other = simulator('e2eSessionBooking2', 'bajaj-capital-demo');
  await other({ text: 'Book a call please' });
  const clash = await other({ interactive: { id: rows[0].id, title: rows[0].title } });
  assert.equal(clash.replies.filter((m) => m.type === 'booking_confirmation').length, 0, 'no second confirmation for a taken slot');
  const confirmed = await store.bookings.list({ status: 'confirmed' });
  assert.equal(confirmed.items.filter((b) => b.startAt.getTime() === booking.startAt.getTime() && b.advisorId === booking.advisorId).length, 1);
});

test('e2e: WhatsApp webhook -> real engine -> rendered Graph payloads within limits', { skip: !engineReady && 'engine files not present yet' }, async () => {
  const { handleWhatsAppWebhook } = require(path.join(AI, 'index'));
  graphCalls.length = 0;
  const body = {
    entry: [{
      changes: [{
        value: {
          metadata: { phone_number_id: '100000000000001', display_phone_number: '15550001111' },
          contacts: [{ wa_id: '919812345678', profile: { name: 'Ravi' } }],
          messages: [{ from: '919812345678', id: 'wamid.e2e.in.1', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Hi, how do I withdraw my cashback to UPI?' } }],
        },
      }],
    }],
  };
  const result = await quiet(() => handleWhatsAppWebhook(body, {}));
  assert.equal(result.ok, true);
  const sends = graphCalls.filter((c) => c.body.type);
  assert.ok(sends.length >= 1, 'replied on WhatsApp');
  for (const { url, body: payload } of sends) {
    assert.equal(url, 'https://graph.facebook.com/v99.0/100000000000001/messages');
    assert.equal(payload.to, '919812345678');
    if (payload.type === 'text') assert.ok(Array.from(payload.text.body).length <= 4096);
    if (payload.type === 'interactive' && payload.interactive.type === 'button') {
      assert.ok(payload.interactive.action.buttons.length <= 3);
      assert.ok(payload.interactive.action.buttons.every((b) => Array.from(b.reply.title).length <= 20));
      assert.ok(Array.from(payload.interactive.body.text).length <= 1024);
    }
  }
  const { getStore } = require(path.join(AI, 'store'));
  const store = await getStore();
  const conversation = await store.conversations.findLatestForContact({ channel: 'whatsapp', externalUserId: '919812345678' });
  const outbound = (await store.messages.listByConversation(conversation.id)).filter((m) => m.direction === 'outbound');
  assert.ok(outbound.length >= 1 && outbound.every((m) => m.deliveryStatus === 'sent' && m.externalMessageId));

  // Redelivery of the same webhook is deduplicated by the engine: nothing is sent again.
  graphCalls.length = 0;
  await quiet(() => handleWhatsAppWebhook(body, {}));
  assert.equal(graphCalls.filter((c) => c.body.type).length, 0);
});
