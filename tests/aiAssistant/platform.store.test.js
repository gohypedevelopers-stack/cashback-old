'use strict';

// Platform store tests: memory-store semantics, store selection, and the Prisma store against a fake client.
process.env.DATABASE_URL = 'postgresql://offline:offline@127.0.0.1:1/never_connect';
process.env.AI_STORE = 'memory';
process.env.AI_SEED_DEMO_DATA = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const AI = path.resolve(__dirname, '../../src/aiAssistant');

// Stub engine-owned modules so these tests only exercise platform code.
const stubs = new Map([[path.join(AI, 'config'), { getAiConfig: () => ({}) }]]);
const originalLoad = Module._load;
Module._load = function load(request, parent, ...rest) {
  if (parent && parent.filename && request.startsWith('.')) {
    const abs = path.resolve(path.dirname(parent.filename), request).replace(/\.js$/, '').replace(/[\\/]index$/, '');
    if (stubs.has(abs)) return stubs.get(abs);
  }
  return originalLoad.call(this, request, parent, ...rest);
};

const { createMemoryStore } = require(path.join(AI, 'store/memoryStore'));
const { createPrismaStore } = require(path.join(AI, 'store/prismaStore'));
const storeIndex = require(path.join(AI, 'store'));
const { Prisma } = require('@prisma/client');

const newStore = () => createMemoryStore();

const seedConversation = async (store, overrides = {}) =>
  store.conversations.findOrCreate({
    tenantKey: 'bajaj-capital-demo',
    channel: 'whatsapp',
    externalUserId: '919800000001',
    contactName: 'Asha',
    contactPhone: '919800000001',
    ...overrides,
  });

test('memory: findOrCreate is idempotent, refreshes the name and reopens closed chats', async () => {
  const store = newStore();
  const a = await seedConversation(store);
  const b = await seedConversation(store, { contactName: 'Asha K' });
  assert.equal(a.id, b.id);
  assert.equal(b.contactName, 'Asha K');
  assert.equal(b.status, 'ai_active');
  await store.conversations.update(a.id, { status: 'closed' });
  const c = await seedConversation(store);
  assert.equal(c.id, a.id);
  assert.equal(c.status, 'ai_active');
  const other = await seedConversation(store, { tenantKey: 'assured-rewards' });
  assert.notEqual(other.id, a.id, 'same contact on another tenant is another conversation');
  assert.equal((await store.conversations.findByExternal({ tenantKey: 'assured-rewards', channel: 'whatsapp', externalUserId: '919800000001' })).id, other.id);
  await assert.rejects(store.conversations.findOrCreate({ tenantKey: 'x' }), { code: 'INVALID_INPUT' });
});

test('memory: messages update conversation counters; inbound bumps unread and lastInboundAt', async () => {
  const store = newStore();
  const conversation = await seedConversation(store);
  const inbound = await store.messages.create({ conversationId: conversation.id, direction: 'inbound', sender: 'customer', text: 'Hi', externalMessageId: 'wamid.1' });
  await store.messages.create({ conversationId: conversation.id, direction: 'outbound', sender: 'ai', type: 'buttons', text: 'Hello', payload: { buttons: [{ id: 'a', title: 'A' }] } });
  const after = await store.conversations.getById(conversation.id);
  assert.equal(after.messageCount, 2);
  assert.equal(after.unreadCount, 1);
  assert.equal(after.lastInboundAt.getTime(), inbound.createdAt.getTime());
  assert.ok(after.lastMessageAt >= inbound.createdAt);
  assert.equal(await store.messages.existsByExternalId('wamid.1'), true);
  assert.equal(await store.messages.existsByExternalId('wamid.nope'), false);
  await assert.rejects(
    store.messages.create({ conversationId: conversation.id, direction: 'inbound', sender: 'customer', text: 'dup', externalMessageId: 'wamid.1' }),
    { code: 'DUPLICATE_EXTERNAL_ID' },
  );
  await assert.rejects(store.messages.create({ conversationId: 'missing', direction: 'inbound', sender: 'customer', text: 'x' }), { code: 'NOT_FOUND' });
  await assert.rejects(store.messages.create({ conversationId: conversation.id, direction: 'sideways', sender: 'customer', text: 'x' }), { code: 'INVALID_INPUT' });
});

test('memory: same-millisecond messages keep their order; listByConversation returns the newest N oldest-first', async () => {
  const store = newStore();
  const conversation = await seedConversation(store);
  const ids = [];
  for (let i = 0; i < 6; i += 1) {
    ids.push((await store.messages.create({ conversationId: conversation.id, direction: 'outbound', sender: 'ai', text: `m${i}` })).id);
  }
  const all = await store.messages.listByConversation(conversation.id, { limit: 50 });
  assert.deepEqual(all.map((m) => m.id), ids);
  for (let i = 1; i < all.length; i += 1) assert.ok(all[i].createdAt > all[i - 1].createdAt, 'strictly increasing timestamps');
  const last3 = await store.messages.listByConversation(conversation.id, { limit: 3 });
  assert.deepEqual(last3.map((m) => m.text), ['m3', 'm4', 'm5']);
  const afterSecond = await store.messages.listByConversation(conversation.id, { after: all[1].createdAt });
  assert.deepEqual(afterSecond.map((m) => m.text), ['m2', 'm3', 'm4', 'm5']);
  const beforeThird = await store.messages.listByConversation(conversation.id, { before: all[2].createdAt });
  assert.deepEqual(beforeThird.map((m) => m.text), ['m0', 'm1']);
});

test('memory: returned objects are clones', async () => {
  const store = newStore();
  const conversation = await seedConversation(store);
  conversation.status = 'hacked';
  conversation.metadata = { evil: true };
  const fresh = await store.conversations.getById(conversation.id);
  assert.equal(fresh.status, 'ai_active');
  assert.equal(fresh.metadata, null);
  const updated = await store.conversations.update(conversation.id, { metadata: { a: { b: 1 } }, unknownField: 'ignored' });
  updated.metadata.a.b = 2;
  assert.equal((await store.conversations.getById(conversation.id)).metadata.a.b, 1);
  assert.equal('unknownField' in (await store.conversations.getById(conversation.id)), false);
});

test('memory: delivery status never moves backwards', async () => {
  const store = newStore();
  const conversation = await seedConversation(store);
  const message = await store.messages.create({ conversationId: conversation.id, direction: 'outbound', sender: 'ai', text: 'x', deliveryStatus: 'pending' });
  await store.messages.update(message.id, { externalMessageId: 'wamid.out', deliveryStatus: 'sent' });
  await store.messages.updateDeliveryStatusByExternalId('wamid.out', 'read');
  await store.messages.updateDeliveryStatusByExternalId('wamid.out', 'delivered');
  assert.equal((await store.messages.getById(message.id)).deliveryStatus, 'read');
  const second = await store.messages.create({ conversationId: conversation.id, direction: 'outbound', sender: 'ai', text: 'y', externalMessageId: 'wamid.two', deliveryStatus: 'sent' });
  await store.messages.updateDeliveryStatusByExternalId('wamid.two', 'failed');
  assert.equal((await store.messages.getById(second.id)).deliveryStatus, 'failed');
  await store.messages.updateDeliveryStatusByExternalId('wamid.unknown', 'read'); // no throw
});

test('memory: list sorts by lastMessageAt, paginates, searches case-insensitively and builds summaries', async () => {
  const store = newStore();
  const now = Date.now();
  const names = ['Ravi Kumar', 'Meena Shah', 'John Dsouza'];
  const conversations = [];
  for (const [i, name] of names.entries()) {
    const conversation = await seedConversation(store, { externalUserId: `91980000000${i}`, contactName: name, contactPhone: `91980000000${i}` });
    await store.messages.create({
      conversationId: conversation.id,
      direction: 'inbound',
      sender: 'customer',
      text: `hello from ${name}\n  with   spaces`,
      createdAt: new Date(now - (3 - i) * 60000),
    });
    conversations.push(conversation);
  }
  await store.leads.upsertForConversation(conversations[0].id, { tenantKey: 'bajaj-capital-demo', name: 'Ravindra K', score: 70, intentStage: 'qualified', investmentAmount: '25,000' });
  const advisor = await store.advisors.create({ tenantKey: 'bajaj-capital-demo', name: 'Priya' });
  await store.bookings.create({
    tenantKey: 'bajaj-capital-demo',
    advisorId: advisor.id,
    conversationId: conversations[0].id,
    customerName: 'Ravi',
    startAt: new Date(now + 3600e3),
    endAt: new Date(now + 3600e3 + 1800e3),
  });

  const page = await store.conversations.list({ tenantKey: 'bajaj-capital-demo', limit: 2 });
  assert.equal(page.total, 3);
  assert.deepEqual(page.items.map((c) => c.contactName), ['John Dsouza', 'Meena Shah']);
  const page2 = await store.conversations.list({ tenantKey: 'bajaj-capital-demo', limit: 2, offset: 2 });
  assert.deepEqual(page2.items.map((c) => c.contactName), ['Ravi Kumar']);
  const ravi = page2.items[0];
  assert.equal(ravi.lastMessagePreview, 'hello from Ravi Kumar with spaces');
  assert.equal(ravi.lastMessageSender, 'customer');
  assert.equal(ravi.lead.name, 'Ravindra K');
  assert.equal(ravi.lead.investmentAmount, 25000);
  assert.equal(ravi.upcomingBooking.advisorName, 'Priya');

  assert.equal((await store.conversations.list({ search: 'MEENA' })).total, 1);
  assert.equal((await store.conversations.list({ search: '9800000002' })).total, 1);
  assert.equal((await store.conversations.list({ search: 'ravindra' })).items[0].id, conversations[0].id, 'matches lead.name');
  assert.equal((await store.conversations.list({ search: 'nobody' })).total, 0);
  await store.conversations.update(conversations[1].id, { status: 'closed' });
  assert.equal((await store.conversations.list({ status: 'open' })).total, 2);
  assert.equal((await store.conversations.list({ status: 'closed' })).total, 1);
  assert.equal((await store.conversations.list({ channel: 'simulator' })).total, 0);
});

test('memory: leads upsert, list with stage counts, sort and search', async () => {
  const store = newStore();
  const stages = [['new', 10], ['engaged', 40], ['qualified', 75], ['booked', 88], ['qualified', 60]];
  for (const [i, [stage, score]] of stages.entries()) {
    const conversation = await seedConversation(store, { externalUserId: `91990000000${i}`, contactName: `Lead ${i}` });
    const lead = await store.leads.upsertForConversation(conversation.id, { tenantKey: 'bajaj-capital-demo', name: `Lead ${i}`, intentStage: stage, score, city: i === 2 ? 'Pune' : null });
    const again = await store.leads.upsertForConversation(conversation.id, { score, age: '41.4' });
    assert.equal(again.id, lead.id);
    assert.equal(again.age, 41);
  }
  const result = await store.leads.list({ tenantKey: 'bajaj-capital-demo' });
  assert.equal(result.total, 5);
  assert.deepEqual(result.items.map((l) => l.score), [88, 75, 60, 40, 10]);
  assert.deepEqual(result.stageCounts, { new: 1, engaged: 1, qualified: 2, booked: 1, converted: 0, lost: 0 });
  const qualified = await store.leads.list({ tenantKey: 'bajaj-capital-demo', stage: 'qualified' });
  assert.equal(qualified.total, 2);
  assert.equal(qualified.stageCounts.booked, 1, 'stage counts ignore the stage filter');
  assert.equal((await store.leads.list({ search: 'pune' })).total, 1);
  assert.equal((await store.leads.list({ minScore: 70 })).total, 2);
  assert.ok(qualified.items[0].conversation.contactName.startsWith('Lead'));
});

test('memory: bookings reject overlaps with SLOT_TAKEN; adjacent and cancelled are fine', async () => {
  const store = newStore();
  const advisor = await store.advisors.create({ tenantKey: 'bajaj-capital-demo', name: 'Priya' });
  const other = await store.advisors.create({ tenantKey: 'bajaj-capital-demo', name: 'Rohit' });
  const at = (h, m) => new Date(Date.UTC(2026, 11, 1, h, m));
  const base = { tenantKey: 'bajaj-capital-demo', customerName: 'Asha' };
  const first = await store.bookings.create({ ...base, advisorId: advisor.id, startAt: at(5, 30), endAt: at(6, 0) });
  assert.equal(first.advisor.name, 'Priya');
  await assert.rejects(store.bookings.create({ ...base, advisorId: advisor.id, startAt: at(5, 45), endAt: at(6, 15) }), { code: 'SLOT_TAKEN' });
  await assert.rejects(store.bookings.create({ ...base, advisorId: advisor.id, startAt: at(5, 30), endAt: at(6, 0) }), { code: 'SLOT_TAKEN' });
  await store.bookings.create({ ...base, advisorId: advisor.id, startAt: at(6, 0), endAt: at(6, 30) }); // adjacent
  await store.bookings.create({ ...base, advisorId: other.id, startAt: at(5, 30), endAt: at(6, 0) }); // other advisor
  await store.bookings.update(first.id, { status: 'cancelled' });
  await store.bookings.create({ ...base, advisorId: advisor.id, startAt: at(5, 30), endAt: at(6, 0) }); // freed by cancel
  await assert.rejects(store.bookings.create({ ...base, advisorId: 'nope', startAt: at(9, 0), endAt: at(9, 30) }), { code: 'ADVISOR_NOT_FOUND' });
  const list = await store.bookings.list({ tenantKey: 'bajaj-capital-demo', status: 'confirmed' });
  assert.equal(list.total, 3);
  assert.ok(list.items.every((b, i, arr) => i === 0 || arr[i - 1].startAt <= b.startAt), 'startAt ascending');
  const confirmed = await store.bookings.listConfirmedForAdvisor(advisor.id, at(5, 0), at(7, 0));
  assert.equal(confirmed.length, 2);
});

test('memory: reminder claims succeed exactly once', async () => {
  const store = newStore();
  const advisor = await store.advisors.create({ tenantKey: 'assured-rewards', name: 'Desk' });
  const soon = new Date(Date.now() + 30 * 60000);
  const booking = await store.bookings.create({ tenantKey: 'assured-rewards', advisorId: advisor.id, customerName: 'A', startAt: soon, endAt: new Date(soon.getTime() + 1800e3) });
  const due = await store.bookings.listDueForReminder({ from: new Date(), to: new Date(Date.now() + 3600e3) });
  assert.deepEqual(due.map((b) => b.id), [booking.id]);
  assert.equal(await store.bookings.claimReminder(booking.id), true);
  assert.equal(await store.bookings.claimReminder(booking.id), false);
  assert.equal((await store.bookings.listDueForReminder({ from: new Date(), to: new Date(Date.now() + 3600e3) })).length, 0);
});

test('memory: knowledge CRUD and stats window', async () => {
  const store = newStore();
  const doc = await store.knowledge.create({ tenantKey: 'assured-rewards', title: 'Diwali offer', content: 'Double cashback this week', tags: ['diwali'] });
  assert.equal((await store.knowledge.list({ tenantKey: 'assured-rewards' })).length, 1);
  await store.knowledge.update(doc.id, { active: false });
  assert.equal((await store.knowledge.list({ tenantKey: 'assured-rewards', activeOnly: true })).length, 0);
  await store.knowledge.remove(doc.id);
  await assert.rejects(store.knowledge.remove(doc.id), { code: 'NOT_FOUND' });

  const conversation = await seedConversation(store);
  await store.messages.create({
    conversationId: conversation.id,
    direction: 'outbound',
    sender: 'ai',
    text: 'answer',
    trace: { intent: 'sip_info', latencyMs: 1200, usage: { costUsd: 0.01, inputTokens: 10, outputTokens: 5 }, steps: [{ kind: 'tool', name: 'calculate_sip', input: { big: 'x' } }], kbHits: [{ id: 'a' }] },
  });
  const stats = await store.stats.window({ tenantKey: 'bajaj-capital-demo', from: new Date(Date.now() - 3600e3), to: new Date(Date.now() + 1000) });
  assert.equal(stats.conversations.length, 1);
  assert.equal(stats.messages.length, 1);
  assert.equal(stats.messages[0].trace.intent, 'sip_info');
  assert.equal(stats.messages[0].trace.usage.costUsd, 0.01);
  assert.equal(stats.messages[0].trace.steps[0].name, 'calculate_sip');
  assert.equal(stats.messages[0].trace.steps[0].input, undefined, 'tool inputs are not copied into stats');
});

test('store index: AI_STORE=memory gives a memory singleton; reset drops it', async () => {
  storeIndex.resetStoreForTests();
  const a = await storeIndex.getStore();
  const b = await storeIndex.getStore();
  assert.equal(a, b);
  assert.equal(a.kind, 'memory');
  assert.equal(a.healthy, true);
  storeIndex.resetStoreForTests();
  const c = await storeIndex.getStore();
  assert.notEqual(c, a);
  const status = await storeIndex.getStoreStatus();
  assert.equal(status.kind, 'memory');
  assert.match(status.note, /memory/i);
});

test('settings: env is parsed with safe defaults', () => {
  const saved = { ...process.env };
  try {
    process.env.AI_WHATSAPP_AUTOREPLY = 'TRUE';
    process.env.AI_SIMULATOR_RATE_LIMIT = 'abc';
    process.env.AI_WHATSAPP_TENANT_MAP = '{"111":"bajaj-capital-demo","222":""}';
    process.env.AI_USD_INR = '83.5';
    const settings = storeIndex.getPlatformSettings();
    assert.equal(settings.whatsappAutoReply, true);
    assert.equal(settings.simulatorRateLimit, 40);
    assert.deepEqual(settings.whatsappTenantMap, { 111: 'bajaj-capital-demo' });
    assert.equal(settings.usdInr, 83.5);
    assert.equal(settings.remindersEnabled, true);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

// ---------------------------------------------------------------------------
// Prisma store against a fake client (no database is ever contacted)
// ---------------------------------------------------------------------------

const decimal = (n) => ({ toNumber: () => n, d: [n] });

const fakePrisma = (overrides = {}) => {
  const calls = [];
  const record = (name, fn) => async (...args) => {
    calls.push({ name, args });
    return fn(...args);
  };
  const client = {
    calls,
    aiConversation: {
      count: record('aiConversation.count', async () => 0),
      findUnique: record('aiConversation.findUnique', async () => ({ id: 'c1', lastMessageAt: new Date(Date.now() - 1000) })),
      update: record('aiConversation.update', async ({ data }) => ({ id: 'c1', ...data })),
      findMany: record('aiConversation.findMany', async () => []),
    },
    aiMessage: {
      create: record('aiMessage.create', async ({ data }) => ({ id: 'm1', ...data })),
      updateMany: record('aiMessage.updateMany', async () => ({ count: 1 })),
      findFirst: record('aiMessage.findFirst', async () => null),
    },
    aiLead: {
      findUnique: record('aiLead.findUnique', async () => ({ id: 'l1', monthlyIncome: decimal(125000.5), investmentAmount: null, goals: ['retirement'] })),
    },
    aiAdvisor: { findUnique: record('aiAdvisor.findUnique', async () => ({ id: 'a1' })) },
    aiBooking: {
      findFirst: record('aiBooking.findFirst', async () => null),
      create: record('aiBooking.create', async ({ data }) => ({ id: 'b1', ...data, Advisor: { id: 'a1', name: 'Priya', title: 'Advisor' } })),
      updateMany: record('aiBooking.updateMany', async () => ({ count: 1 })),
    },
    $queryRaw: record('$queryRaw', async () => []),
    async $transaction(fn, options) {
      calls.push({ name: '$transaction', args: [options] });
      return fn(client);
    },
    ...overrides,
  };
  return client;
};

test('prisma: init marks the store unhealthy when the AI tables are missing (P2021)', async () => {
  const prisma = fakePrisma();
  prisma.aiConversation.count = async () => {
    const error = new Error('The table `public.AiConversation` does not exist');
    error.code = 'P2021';
    throw error;
  };
  const store = createPrismaStore({ prisma });
  await store.init();
  assert.equal(store.healthy, false);
  assert.match(store.note, /migration/i);
  const healthy = createPrismaStore({ prisma: fakePrisma() });
  await healthy.init();
  assert.equal(healthy.healthy, true);
});

test('prisma: init times out instead of hanging on an unreachable database', async () => {
  const prisma = fakePrisma();
  prisma.aiConversation.count = () => new Promise(() => {});
  const store = createPrismaStore({ prisma, probeTimeoutMs: 50 });
  await store.init();
  assert.equal(store.healthy, false);
  assert.match(store.note, /unreachable|did not answer/i);
});

test('prisma: bookings.create runs a Serializable transaction and re-checks overlap', async () => {
  const prisma = fakePrisma();
  const store = createPrismaStore({ prisma });
  const input = { tenantKey: 't', advisorId: 'a1', customerName: 'Asha', startAt: new Date('2026-12-01T05:30:00Z'), endAt: new Date('2026-12-01T06:00:00Z') };
  const booking = await store.bookings.create(input);
  assert.equal(booking.advisor.name, 'Priya');
  assert.equal(booking.Advisor, undefined);
  const tx = prisma.calls.find((c) => c.name === '$transaction');
  assert.equal(tx.args[0].isolationLevel, Prisma.TransactionIsolationLevel.Serializable);
  const overlapQuery = prisma.calls.find((c) => c.name === 'aiBooking.findFirst').args[0].where;
  assert.deepEqual(overlapQuery, { advisorId: 'a1', status: 'confirmed', startAt: { lt: input.endAt }, endAt: { gt: input.startAt } });

  const clash = fakePrisma();
  clash.aiBooking.findFirst = async () => ({ id: 'other' });
  await assert.rejects(createPrismaStore({ prisma: clash }).bookings.create(input), { code: 'SLOT_TAKEN' });

  let attempts = 0;
  const conflict = fakePrisma();
  conflict.$transaction = async () => {
    attempts += 1;
    const error = new Error('Transaction failed due to a write conflict or a deadlock. Please retry your transaction');
    error.code = 'P2034';
    throw error;
  };
  await assert.rejects(createPrismaStore({ prisma: conflict }).bookings.create(input), { code: 'SLOT_TAKEN' });
  assert.equal(attempts, 2, 'retried once before reporting SLOT_TAKEN');

  let flaky = 0;
  const transient = fakePrisma();
  const realTransaction = transient.$transaction;
  transient.$transaction = async (fn, options) => {
    flaky += 1;
    if (flaky === 1) {
      const error = new Error('could not serialize access due to read/write dependencies among transactions');
      throw error;
    }
    return realTransaction.call(transient, fn, options);
  };
  const retried = await createPrismaStore({ prisma: transient }).bookings.create(input);
  assert.equal(retried.id, 'b1');
});

test('prisma: messages.create updates counters inside the same transaction', async () => {
  const prisma = fakePrisma();
  const store = createPrismaStore({ prisma });
  const message = await store.messages.create({ conversationId: 'c1', direction: 'inbound', sender: 'customer', text: 'hi', payload: null });
  assert.equal(message.id, 'm1');
  const names = prisma.calls.map((c) => c.name);
  assert.deepEqual(names.slice(0, 4), ['$transaction', 'aiConversation.findUnique', 'aiMessage.create', 'aiConversation.update']);
  const update = prisma.calls.find((c) => c.name === 'aiConversation.update').args[0].data;
  assert.deepEqual(update.messageCount, { increment: 1 });
  assert.deepEqual(update.unreadCount, { increment: 1 });
  assert.ok(update.lastInboundAt instanceof Date);
  const created = prisma.calls.find((c) => c.name === 'aiMessage.create').args[0].data;
  assert.equal(created.payload, Prisma.DbNull, 'Json null is written as DbNull');
});

test('prisma: Decimal columns come back as numbers; delivery status and reminder claims are atomic', async () => {
  const prisma = fakePrisma();
  const store = createPrismaStore({ prisma });
  const lead = await store.leads.getById('l1');
  assert.equal(lead.monthlyIncome, 125000.5);
  assert.deepEqual(lead.goals, ['retirement']);

  await store.messages.updateDeliveryStatusByExternalId('wamid.x', 'delivered');
  const where = prisma.calls.find((c) => c.name === 'aiMessage.updateMany').args[0].where;
  assert.equal(where.externalMessageId, 'wamid.x');
  assert.deepEqual(where.OR[1].deliveryStatus.in.sort(), ['failed', 'pending', 'sent', 'simulated'].sort());

  assert.equal(await store.bookings.claimReminder('b1'), true);
  const claim = prisma.calls.find((c) => c.name === 'aiBooking.updateMany').args[0];
  assert.deepEqual(claim.where, { id: 'b1', reminderSentAt: null });
  prisma.aiBooking.updateMany = async () => ({ count: 0 });
  assert.equal(await store.bookings.claimReminder('b1'), false);
});

test('prisma: conversation list uses one query for last-message previews and falls back when raw SQL fails', async () => {
  const row = {
    id: 'c1', tenantKey: 't', channel: 'whatsapp', externalUserId: '91', contactName: 'A', status: 'ai_active', lastMessageAt: new Date(),
    Lead: { id: 'l1', name: 'Lead', score: 50, intentStage: 'engaged', investmentAmount: decimal(5000) },
    Bookings: [],
  };
  const prisma = fakePrisma();
  prisma.aiConversation.count = async () => 1;
  prisma.aiConversation.findMany = async () => [row];
  prisma.$queryRaw = async () => [{ conversationId: 'c1', sender: 'ai', text: 'Latest   reply', createdAt: new Date() }];
  const store = createPrismaStore({ prisma });
  const { items, total } = await store.conversations.list({ search: 'a' });
  assert.equal(total, 1);
  assert.equal(items[0].lastMessagePreview, 'Latest reply');
  assert.equal(items[0].lead.investmentAmount, 5000);
  assert.equal(items[0].Lead, undefined);

  const failing = fakePrisma();
  failing.aiConversation.count = async () => 1;
  failing.aiConversation.findMany = async () => [row];
  failing.$queryRaw = async () => {
    throw new Error('raw query failed');
  };
  failing.aiMessage.findFirst = async () => ({ conversationId: 'c1', sender: 'customer', text: 'fallback', createdAt: new Date() });
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const result = await createPrismaStore({ prisma: failing }).conversations.list({});
    assert.equal(result.items[0].lastMessagePreview, 'fallback');
  } finally {
    console.warn = originalWarn;
  }
});
