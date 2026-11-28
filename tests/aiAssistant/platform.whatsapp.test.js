'use strict';

// WhatsApp channel: renderer limits, inbound parser, signature verification, webhook handler, reminders.
process.env.DATABASE_URL = 'postgresql://offline:offline@127.0.0.1:1/never_connect';
process.env.AI_STORE = 'memory';
process.env.AI_SEED_DEMO_DATA = 'false';
process.env.WHATSAPP_GRAPH_VERSION = 'v99.0';
process.env.WHATSAPP_PHONE_NUMBER_ID = '100000000000001';
process.env.WHATSAPP_ACCESS_TOKEN = 'test-access-token';
delete process.env.WHATSAPP_APP_SECRET;

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const Module = require('node:module');

const AI = path.resolve(__dirname, '../../src/aiAssistant');

const TENANTS = {
  'assured-rewards': { key: 'assured-rewards', name: 'Assured Rewards', shortName: 'Assured Rewards', assistantName: 'Ria', booking: { teamName: 'Brand Partnerships', defaultAdvisors: [] } },
  'bajaj-capital-demo': { key: 'bajaj-capital-demo', name: 'Bajaj Capital', shortName: 'Bajaj Capital', assistantName: 'Arth', booking: { teamName: 'Advisor Desk', defaultAdvisors: [] } },
};

const engineCalls = [];
const resolveCalls = [];
let engineDelayMs = 0;
const engineStub = {
  async processInboundMessage(input) {
    engineCalls.push(input);
    const { getStore } = require(path.join(AI, 'store'));
    const store = await getStore();
    if (input.externalMessageId && (await store.messages.existsByExternalId(input.externalMessageId))) return { duplicate: true };
    const conversation = await store.conversations.findOrCreate({
      tenantKey: input.tenantKey, channel: input.channel, externalUserId: input.externalUserId, contactName: input.contactName, contactPhone: input.contactPhone,
    });
    await store.messages.create({ conversationId: conversation.id, direction: 'inbound', sender: 'customer', text: input.text, externalMessageId: input.externalMessageId });
    if (engineDelayMs) await new Promise((resolve) => setTimeout(resolve, engineDelayMs));
    if (conversation.status === 'human_takeover') return { duplicate: false, conversation, replies: [], handledBy: 'human_pending' };
    const replies = [
      await store.messages.create({ conversationId: conversation.id, direction: 'outbound', sender: 'ai', type: 'text', text: `Echo: ${input.text}`, deliveryStatus: 'pending' }),
      await store.messages.create({
        conversationId: conversation.id, direction: 'outbound', sender: 'ai', type: 'buttons', text: 'Anything else?',
        payload: { buttons: [{ id: 'yes', title: 'Yes please' }, { id: 'no', title: 'No thanks' }] }, deliveryStatus: 'pending',
      }),
    ];
    return { duplicate: false, conversation: await store.conversations.getById(conversation.id), replies, handledBy: 'fallback' };
  },
};

const stubs = new Map([
  [path.join(AI, 'config'), { getAiConfig: () => ({}) }],
  [path.join(AI, 'tenants'), {
    getTenant: (key) => TENANTS[key] || null,
    listTenants: () => Object.values(TENANTS),
    resolveTenantForInbound: (input) => {
      resolveCalls.push(input);
      const { text, lastTenantKey } = input;
      return /#bajaj/i.test(text || '') ? { tenantKey: 'bajaj-capital-demo', switched: lastTenantKey !== 'bajaj-capital-demo' } : { tenantKey: lastTenantKey || 'assured-rewards', switched: false };
    },
  }],
  [path.join(AI, 'engine'), engineStub],
]);
const originalLoad = Module._load;
Module._load = function load(request, parent, ...rest) {
  if (parent && parent.filename && request.startsWith('.')) {
    const abs = path.resolve(path.dirname(parent.filename), request).replace(/\.js$/, '').replace(/[\\/]index$/, '');
    if (stubs.has(abs)) return stubs.get(abs);
  }
  return originalLoad.call(this, request, parent, ...rest);
};

const { renderMessage, truncate, splitText, LIMITS } = require(path.join(AI, 'channels/whatsappRenderer'));
const { parseWebhookPayload } = require(path.join(AI, 'channels/whatsappInbound'));
const handler = require(path.join(AI, 'channels/whatsappHandler'));
const { getStore, resetStoreForTests } = require(path.join(AI, 'store'));
const reminderWorker = require(path.join(AI, 'workers/reminderWorker'));

// Fake Graph API
const graphCalls = [];
let graphFailNext = 0;
globalThis.fetch = async (url, options = {}) => {
  const body = JSON.parse(options.body || '{}');
  graphCalls.push({ url: String(url), headers: options.headers, body });
  if (graphFailNext > 0) {
    graphFailNext -= 1;
    return new Response(JSON.stringify({ error: { code: 131047, message: 'Re-engagement message' } }), { status: 400, headers: { 'content-type': 'application/json' } });
  }
  if (body.status === 'read') return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${graphCalls.length}` }] }), { status: 200, headers: { 'content-type': 'application/json' } });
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

const codePoints = (s) => Array.from(s).length;

const webhook = ({ messages = [], statuses = [], phoneNumberId = '100000000000001', name = 'Asha', waId = '919800000001' } = {}) => ({
  object: 'whatsapp_business_account',
  entry: [{
    id: 'WABA',
    changes: [{
      field: 'messages',
      value: {
        messaging_product: 'whatsapp',
        metadata: { display_phone_number: '15550001111', phone_number_id: phoneNumberId },
        contacts: messages.length ? [{ profile: { name }, wa_id: waId }] : undefined,
        messages: messages.length ? messages : undefined,
        statuses: statuses.length ? statuses : undefined,
      },
    }],
  }],
});

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

test('renderer: text is split at 4096 code points without breaking emoji', () => {
  const long = `${'🙂 word '.repeat(900)}end`;
  const payloads = renderMessage({ type: 'text', text: long });
  assert.ok(payloads.length >= 2);
  for (const p of payloads) {
    assert.equal(p.type, 'text');
    assert.equal(p.text.preview_url, false);
    assert.ok(codePoints(p.text.body) <= LIMITS.textBody);
    assert.ok(!p.text.body.includes('�'));
  }
  assert.equal(payloads.map((p) => p.text.body).join(' ').replace(/\s+/g, ' '), long.replace(/\s+/g, ' ').trim());
  assert.deepEqual(renderMessage({ type: 'text', text: '   ' }), []);
  assert.deepEqual(splitText('short'), ['short']);
});

test('renderer: reply buttons respect limits (max 3, title 20, id 256, body 1024, footer 60)', () => {
  const [payload] = renderMessage({
    type: 'buttons',
    text: 'Pick one',
    payload: {
      footer: 'F'.repeat(80),
      buttons: [
        { id: 'a'.repeat(300), title: 'A very long button title indeed' },
        { id: 'b', title: 'Second' },
        { id: 'b', title: 'Duplicate id' },
        { id: 'c', title: 'second' },
        { id: 'd', title: 'Third' },
        { id: 'e', title: 'Fourth' },
      ],
    },
  });
  assert.equal(payload.type, 'interactive');
  const { interactive } = payload;
  assert.equal(interactive.type, 'button');
  assert.equal(interactive.body.text, 'Pick one');
  assert.ok(codePoints(interactive.footer.text) <= 60 && interactive.footer.text.endsWith('…'));
  const buttons = interactive.action.buttons;
  assert.equal(buttons.length, 3);
  assert.deepEqual(buttons.map((b) => b.type), ['reply', 'reply', 'reply']);
  assert.ok(buttons.every((b) => codePoints(b.reply.title) <= 20 && codePoints(b.reply.id) <= 256));
  assert.equal(buttons[0].reply.title, 'A very long button…');
  assert.deepEqual(buttons.slice(1).map((b) => b.reply.title), ['Second', 'Third'], 'duplicate ids/titles dropped');
});

test('renderer: body over 1024 is sent as text first, then the interactive with a short body', () => {
  const longBody = 'x'.repeat(1500);
  const payloads = renderMessage({ type: 'buttons', text: longBody, payload: { buttons: [{ id: '1', title: 'OK' }] } });
  assert.equal(payloads.length, 2);
  assert.equal(payloads[0].type, 'text');
  assert.equal(payloads[0].text.body, longBody);
  assert.equal(payloads[1].type, 'interactive');
  assert.ok(codePoints(payloads[1].interactive.body.text) <= 1024);
  assert.deepEqual(renderMessage({ type: 'buttons', text: 'No buttons', payload: { buttons: [] } }), [{ type: 'text', text: { body: 'No buttons', preview_url: false } }]);
});

test('renderer: lists keep <= 10 rows and truncate titles, descriptions, section titles and the button label', () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ id: `slot_${i}`, title: `Mon, 30 Nov · ${i + 10}:00 am extra long title`, description: 'D'.repeat(100) }));
  const [payload] = renderMessage({
    type: 'list',
    text: 'Pick a slot',
    payload: { list: { buttonLabel: 'View all available slots now', sections: [{ title: 'Available slots for this week', rows }, { title: 'More', rows: rows.map((r) => ({ ...r, id: `${r.id}_b` })) }] } },
  });
  const { interactive } = payload;
  assert.equal(interactive.type, 'list');
  assert.ok(codePoints(interactive.action.button) <= 20);
  const all = interactive.action.sections.flatMap((s) => s.rows);
  assert.equal(all.length, 10);
  for (const section of interactive.action.sections) assert.ok(codePoints(section.title) <= 24);
  for (const row of all) {
    assert.ok(codePoints(row.title) <= 24);
    assert.ok(codePoints(row.description) <= 72);
    assert.ok(codePoints(row.id) <= 200);
  }
  assert.equal(new Set(all.map((r) => r.id)).size, 10, 'row ids unique');
});

test('renderer: booking confirmation adds a cta_url button when there is a meeting link; notices are italic', () => {
  const payloads = renderMessage({
    type: 'booking_confirmation',
    text: '',
    payload: { booking: { advisorName: 'Priya Nair', advisorTitle: 'Advisor', timeLabel: 'Tue, 1 Dec · 11:00 am IST', mode: 'video', meetingLink: 'https://meet.jit.si/x-abcdefgh' } },
  });
  assert.equal(payloads.length, 2);
  assert.match(payloads[0].text.body, /Priya Nair/);
  const cta = payloads[1].interactive;
  assert.equal(cta.type, 'cta_url');
  assert.equal(cta.action.name, 'cta_url');
  assert.equal(cta.action.parameters.url, 'https://meet.jit.si/x-abcdefgh');
  assert.ok(codePoints(cta.action.parameters.display_text) <= 20);
  assert.equal(renderMessage({ type: 'booking_confirmation', text: 'Booked!', payload: { booking: { mode: 'phone' } } }).length, 1);
  const [notice] = renderMessage({ type: 'notice', text: 'Priya from Advisor Desk joined the chat\n\nSecond line' });
  assert.equal(notice.text.body, '_Priya from Advisor Desk joined the chat_\n\n_Second line_');
  const [cta2] = renderMessage({ type: 'cta_url', text: 'Open your wallet', payload: { cta: { label: 'Open the wallet page now', url: 'https://assuredrewards.in/wallet' } } });
  assert.equal(cta2.interactive.action.parameters.display_text, 'Open the wallet pag…');
  assert.equal(renderMessage({ type: 'cta_url', text: 'No URL', payload: { cta: { label: 'x', url: 'javascript:alert(1)' } } })[0].type, 'text');
  assert.equal(truncate('abc', 3), 'abc');
  assert.equal(truncate('abcd', 3), 'ab…');
});

// ---------------------------------------------------------------------------
// Inbound parser & signature
// ---------------------------------------------------------------------------

test('inbound: text, button_reply, list_reply, template button, unsupported media, reactions and statuses', () => {
  const body = webhook({
    messages: [
      { from: '919800000001', id: 'wamid.text', timestamp: '1764480600', type: 'text', text: { body: 'Hello there' } },
      { from: '919800000001', id: 'wamid.btn', timestamp: '1764480601', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'book', title: 'Book a call' } } },
      { from: '919800000001', id: 'wamid.list', timestamp: '1764480602', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'slot_a_1', title: 'Tue 1 Dec · 11:00 am', description: 'Priya' } } },
      { from: '919800000001', id: 'wamid.tpl', timestamp: '1764480603', type: 'button', button: { text: 'Yes', payload: 'YES_PAYLOAD' } },
      { from: '919800000001', id: 'wamid.img', timestamp: '1764480604', type: 'image', image: { id: 'media', mime_type: 'image/jpeg' } },
      { from: '919800000001', id: 'wamid.react', timestamp: '1764480605', type: 'reaction', reaction: { message_id: 'x', emoji: '👍' } },
    ],
    statuses: [{ id: 'wamid.out.1', status: 'delivered', recipient_id: '919800000001', timestamp: '1764480700' }],
  });
  const { messages, statuses } = parseWebhookPayload(body);
  assert.equal(messages.length, 6);
  const [text, btn, list, tpl, img, react] = messages;
  assert.equal(text.kind, 'text');
  assert.equal(text.text, 'Hello there');
  assert.equal(text.contactName, 'Asha');
  assert.equal(text.waId, '919800000001');
  assert.equal(text.phoneNumberId, '100000000000001');
  assert.equal(text.timestamp.toISOString(), '2025-11-30T05:30:00.000Z');
  assert.deepEqual(btn.interactive, { id: 'book', title: 'Book a call' });
  assert.equal(btn.text, 'Book a call');
  assert.deepEqual(list.interactive, { id: 'slot_a_1', title: 'Tue 1 Dec · 11:00 am', description: 'Priya' });
  assert.deepEqual(tpl.interactive, { id: 'YES_PAYLOAD', title: 'Yes' });
  assert.equal(img.kind, 'unsupported');
  assert.equal(img.unsupportedLabel, 'Photo');
  assert.equal(react.kind, 'ignored');
  assert.deepEqual(statuses.map((s) => [s.externalMessageId, s.status, s.recipientId]), [['wamid.out.1', 'delivered', '919800000001']]);
  assert.deepEqual(parseWebhookPayload(null), { messages: [], statuses: [] });
  assert.deepEqual(parseWebhookPayload({ entry: [{ changes: [{ value: {} }] }] }), { messages: [], statuses: [] });
});

test('signature: verified with HMAC-SHA256 when WHATSAPP_APP_SECRET is set', () => {
  const raw = Buffer.from(JSON.stringify({ hello: 'world' }));
  assert.equal(handler.verifyWhatsAppSignature(raw, ''), true, 'no secret -> accepted');
  process.env.WHATSAPP_APP_SECRET = 'app-secret';
  try {
    const good = `sha256=${crypto.createHmac('sha256', 'app-secret').update(raw).digest('hex')}`;
    assert.equal(handler.verifyWhatsAppSignature(raw, good), true);
    assert.equal(handler.verifyWhatsAppSignature(raw, good.toUpperCase().replace('SHA256=', 'sha256=')), true, 'hex case-insensitive');
    assert.equal(handler.verifyWhatsAppSignature(raw, `sha256=${'0'.repeat(64)}`), false);
    assert.equal(handler.verifyWhatsAppSignature(Buffer.from('tampered'), good), false);
    assert.equal(handler.verifyWhatsAppSignature(raw, 'sha1=abc'), false);
    assert.equal(handler.verifyWhatsAppSignature(undefined, good), false, 'missing raw body -> rejected');
  } finally {
    delete process.env.WHATSAPP_APP_SECRET;
  }
});

// ---------------------------------------------------------------------------
// Webhook handler
// ---------------------------------------------------------------------------

test('handler: auto-reply off -> nothing is processed (statuses still applied)', async () => {
  resetStoreForTests();
  process.env.AI_WHATSAPP_AUTOREPLY = 'false';
  engineCalls.length = 0;
  graphCalls.length = 0;
  const result = await quiet(() =>
    handler.handleWhatsAppWebhook(webhook({ messages: [{ from: '919800000001', id: 'wamid.off', type: 'text', text: { body: 'hi' } }] }), {}),
  );
  assert.equal(result.ignored, true);
  assert.equal(engineCalls.length, 0);
  assert.equal(graphCalls.length, 0);
});

test('handler: replies in order from the receiving number, records wamids, dedupes, and applies statuses', async () => {
  resetStoreForTests();
  process.env.AI_WHATSAPP_AUTOREPLY = 'true';
  engineCalls.length = 0;
  resolveCalls.length = 0;
  graphCalls.length = 0;
  const body = webhook({ phoneNumberId: '200000000000002', messages: [{ from: '919800000001', id: 'wamid.in.1', type: 'text', text: { body: 'What is SIP?' } }] });
  const result = await quiet(() => handler.handleWhatsAppWebhook(body, {}));
  assert.equal(result.ok, true);
  assert.equal(engineCalls.length, 1);
  assert.deepEqual(resolveCalls[0], { phoneNumberId: '200000000000002', text: 'What is SIP?', lastTenantKey: null, fromWaId: '919800000001' });
  assert.deepEqual(
    { tenantKey: engineCalls[0].tenantKey, channel: engineCalls[0].channel, externalUserId: engineCalls[0].externalUserId, contactPhone: engineCalls[0].contactPhone, contactName: engineCalls[0].contactName, text: engineCalls[0].text },
    { tenantKey: 'assured-rewards', channel: 'whatsapp', externalUserId: '919800000001', contactPhone: '919800000001', contactName: 'Asha', text: 'What is SIP?' },
  );
  const read = graphCalls.find((c) => c.body.status === 'read');
  assert.deepEqual(read.body, { messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.in.1', typing_indicator: { type: 'text' } });
  const sends = graphCalls.filter((c) => c.body.type);
  assert.equal(sends.length, 2);
  assert.ok(sends.every((c) => c.url === 'https://graph.facebook.com/v99.0/200000000000002/messages'), 'replies come from the receiving number');
  assert.equal(sends[0].headers.Authorization, 'Bearer test-access-token');
  assert.equal(sends[0].body.type, 'text');
  assert.equal(sends[0].body.to, '919800000001');
  assert.equal(sends[1].body.type, 'interactive');

  const store = await getStore();
  const conversation = await store.conversations.findLatestForContact({ channel: 'whatsapp', externalUserId: '919800000001' });
  assert.equal(conversation.metadata.whatsappPhoneNumberId, '200000000000002');
  const messages = await store.messages.listByConversation(conversation.id);
  const outbound = messages.filter((m) => m.direction === 'outbound');
  assert.ok(outbound.every((m) => m.deliveryStatus === 'sent' && /^wamid\.out\./.test(m.externalMessageId)));

  // duplicate delivery of the same webhook -> engine dedupes, nothing re-sent
  graphCalls.length = 0;
  await quiet(() => handler.handleWhatsAppWebhook(body, {}));
  assert.equal(graphCalls.filter((c) => c.body.type).length, 0);

  // statuses
  await quiet(() => handler.handleWhatsAppWebhook(webhook({ statuses: [{ id: outbound[0].externalMessageId, status: 'read', recipient_id: '919800000001' }] }), {}));
  assert.equal((await store.messages.getById(outbound[0].id)).deliveryStatus, 'read');
});

test('handler: failed sends are recorded and later replies are not sent', async () => {
  resetStoreForTests();
  process.env.AI_WHATSAPP_AUTOREPLY = 'true';
  graphCalls.length = 0;
  graphFailNext = 1;
  // Make the read receipt succeed: fail the first *send* only.
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    if (body.status === 'read') return new Response('{"success":true}', { status: 200, headers: { 'content-type': 'application/json' } });
    return original(url, options);
  };
  try {
    await quiet(() => handler.handleWhatsAppWebhook(webhook({ waId: '919800000009', messages: [{ from: '919800000009', id: 'wamid.fail', type: 'text', text: { body: 'hi' } }] }), {}));
  } finally {
    globalThis.fetch = original;
  }
  const store = await getStore();
  const conversation = await store.conversations.findLatestForContact({ channel: 'whatsapp', externalUserId: '919800000009' });
  const outbound = (await store.messages.listByConversation(conversation.id)).filter((m) => m.direction === 'outbound');
  assert.deepEqual(outbound.map((m) => m.deliveryStatus), ['failed', 'failed']);
});

test('handler: bad signature is dropped before anything runs', async () => {
  resetStoreForTests();
  process.env.AI_WHATSAPP_AUTOREPLY = 'true';
  process.env.WHATSAPP_APP_SECRET = 'app-secret';
  engineCalls.length = 0;
  try {
    const body = webhook({ messages: [{ from: '919800000001', id: 'wamid.sig', type: 'text', text: { body: 'hi' } }] });
    const raw = Buffer.from(JSON.stringify(body));
    const result = await quiet(() => handler.handleWhatsAppWebhook(body, { rawBody: raw, signature: 'sha256=deadbeef' }));
    assert.equal(result.reason, 'bad_signature');
    assert.equal(engineCalls.length, 0);
    const good = `sha256=${crypto.createHmac('sha256', 'app-secret').update(raw).digest('hex')}`;
    const ok = await quiet(() => handler.handleWhatsAppWebhook(body, { rawBody: raw, signature: good }));
    assert.equal(ok.ok, true);
    assert.equal(engineCalls.length, 1);
  } finally {
    delete process.env.WHATSAPP_APP_SECRET;
  }
});

test('handler: messages from one contact are processed strictly in order', async () => {
  resetStoreForTests();
  process.env.AI_WHATSAPP_AUTOREPLY = 'true';
  engineCalls.length = 0;
  engineDelayMs = 30;
  try {
    const first = handler.handleWhatsAppWebhook(webhook({ waId: '919811111111', messages: [{ from: '919811111111', id: 'wamid.seq.1', type: 'text', text: { body: 'first' } }] }), {});
    const second = handler.handleWhatsAppWebhook(webhook({ waId: '919811111111', messages: [{ from: '919811111111', id: 'wamid.seq.2', type: 'text', text: { body: 'second' } }] }), {});
    await quiet(() => Promise.all([first, second]));
  } finally {
    engineDelayMs = 0;
  }
  assert.deepEqual(engineCalls.map((c) => c.text), ['first', 'second']);
  const store = await getStore();
  const conversation = await store.conversations.findLatestForContact({ channel: 'whatsapp', externalUserId: '919811111111' });
  const texts = (await store.messages.listByConversation(conversation.id)).map((m) => m.text);
  assert.deepEqual(texts.slice(0, 3), ['first', 'Echo: first', 'Anything else?']);
  assert.equal(texts[3], 'second');
});

test('handler: unsupported media gets one polite reply (not one per photo) and is stored for the console', async () => {
  resetStoreForTests();
  process.env.AI_WHATSAPP_AUTOREPLY = 'true';
  engineCalls.length = 0;
  resolveCalls.length = 0;
  graphCalls.length = 0;
  const photo = (id) => ({ from: '919822222222', id, type: 'image', image: { id: 'media' } });
  await quiet(() => handler.handleWhatsAppWebhook(webhook({ waId: '919822222222', messages: [photo('wamid.p1'), photo('wamid.p2'), photo('wamid.p3')] }), {}));
  assert.equal(engineCalls.length, 0, 'the engine never sees media');
  assert.equal(resolveCalls[0].fromWaId, '919822222222', 'media also resolves the tenant with the sender id');
  const sends = graphCalls.filter((c) => c.body.type === 'text');
  assert.equal(sends.length, 1);
  assert.match(sends[0].body.text.body, /I can only read text messages for now/);
  const store = await getStore();
  const conversation = await store.conversations.findLatestForContact({ channel: 'whatsapp', externalUserId: '919822222222' });
  const messages = await store.messages.listByConversation(conversation.id);
  assert.deepEqual(messages.filter((m) => m.direction === 'inbound').map((m) => m.text), ['[Photo]', '[Photo]', '[Photo]']);
});

test('handler: never throws on garbage', async () => {
  process.env.AI_WHATSAPP_AUTOREPLY = 'true';
  for (const body of [null, 'nonsense', { entry: 'x' }, { entry: [{ changes: [{ value: { messages: [{}] } }] }] }]) {
    const result = await quiet(() => handler.handleWhatsAppWebhook(body, {}));
    assert.equal(typeof result, 'object');
  }
});

// ---------------------------------------------------------------------------
// Reminder worker
// ---------------------------------------------------------------------------

test('reminders: inside the 24 h window -> one WhatsApp reminder; samples, simulator and disabled -> none', async () => {
  resetStoreForTests();
  const store = await getStore();
  const advisor = await store.advisors.create({ tenantKey: 'bajaj-capital-demo', name: 'Priya Nair', title: 'Advisor' });
  const mkConversation = async (externalUserId, channel = 'whatsapp', metadata = null) => {
    const c = await store.conversations.findOrCreate({ tenantKey: 'bajaj-capital-demo', channel, externalUserId, contactPhone: channel === 'whatsapp' ? externalUserId : null });
    await store.messages.create({ conversationId: c.id, direction: 'inbound', sender: 'customer', text: 'hi' });
    if (metadata) await store.conversations.update(c.id, { metadata });
    return store.conversations.getById(c.id);
  };
  const live = await mkConversation('919833333333');
  const sample = await mkConversation('910000020001', 'whatsapp', { sample: true });
  const sim = await mkConversation('sim:abcdefgh', 'simulator');
  let minutes = 10;
  for (const conversation of [live, sample, sim]) {
    const start = new Date(Date.now() + minutes * 60000);
    await store.bookings.create({ tenantKey: 'bajaj-capital-demo', advisorId: advisor.id, conversationId: conversation.id, customerName: 'C', mode: 'video', meetingLink: 'https://meet.jit.si/x-abcdefgh', startAt: start, endAt: new Date(start.getTime() + 15 * 60000) });
    minutes += 15;
  }
  // Outside the 60-minute look-ahead: not due yet.
  const later = new Date(Date.now() + 90 * 60000);
  await store.bookings.create({ tenantKey: 'bajaj-capital-demo', advisorId: advisor.id, conversationId: live.id, customerName: 'C', startAt: later, endAt: new Date(later.getTime() + 1800e3) });
  graphCalls.length = 0;
  process.env.AI_REMINDERS_ENABLED = 'false';
  assert.deepEqual(await reminderWorker.runReminderPass(), { due: 0, claimed: 0, sent: 0 });
  process.env.AI_REMINDERS_ENABLED = 'true';
  const first = await quiet(() => reminderWorker.runReminderPass());
  assert.deepEqual(first, { due: 3, claimed: 3, sent: 1 });
  const sends = graphCalls.filter((c) => c.body.type === 'text');
  assert.equal(sends.length, 1);
  assert.equal(sends[0].body.to, '919833333333');
  assert.match(sends[0].body.text.body, /Reminder.*Priya Nair/s);
  assert.match(sends[0].body.text.body, /meet\.jit\.si/);
  const second = await quiet(() => reminderWorker.runReminderPass());
  assert.deepEqual(second, { due: 0, claimed: 0, sent: 0 }, 'never twice');
  const liveMessages = await store.messages.listByConversation(live.id);
  assert.equal(liveMessages[liveMessages.length - 1].deliveryStatus, 'sent');
});
