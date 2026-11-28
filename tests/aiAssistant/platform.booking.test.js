'use strict';

// bookingService: IST slot maths (process TZ forced to UTC), filters, lead time, double booking, slot ids, ICS.
process.env.TZ = 'UTC';
process.env.DATABASE_URL = 'postgresql://offline:offline@127.0.0.1:1/never_connect';
process.env.AI_STORE = 'memory';
process.env.AI_SEED_DEMO_DATA = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const AI = path.resolve(__dirname, '../../src/aiAssistant');
const SPLIT = [['10:00', '13:30'], ['14:30', '19:00']];
const HOURS = { mon: SPLIT, tue: SPLIT, wed: SPLIT, thu: SPLIT, fri: SPLIT, sat: SPLIT, sun: [] };

const TENANTS = {
  'test-wealth': {
    key: 'test-wealth',
    name: 'Test Wealth',
    shortName: 'Test Wealth',
    assistantName: 'Arth',
    isDemo: true,
    booking: {
      teamName: 'Advisor Desk',
      callLabel: 'Book a free advisor call',
      slotMinutes: 30,
      daysAhead: 7,
      modes: ['phone', 'video'],
      defaultAdvisors: [
        { name: 'Priya Nair', title: 'Senior Wealth Advisor', workingHours: HOURS, slotMinutes: 30 },
        { name: 'Rohit Verma', title: 'Tax Specialist', workingHours: HOURS, slotMinutes: 30 },
      ],
    },
  },
  'other-tenant': { key: 'other-tenant', name: 'Other', shortName: 'Other', booking: { defaultAdvisors: [{ name: 'Someone' }] } },
};

const leadCalls = [];
const notifyCalls = [];
const stubs = new Map([
  [path.join(AI, 'config'), { getAiConfig: () => ({}) }],
  [path.join(AI, 'tenants'), { getTenant: (key) => TENANTS[key] || null, listTenants: () => Object.values(TENANTS) }],
  [path.join(AI, 'services/leadService'), { onBookingCreated: async (input) => leadCalls.push(input) }],
  [path.join(AI, 'services/notificationService'), { notifyBookingCreated: async (input) => notifyCalls.push(input), notifyEscalation: async () => {} }],
]);
const originalLoad = Module._load;
Module._load = function load(request, parent, ...rest) {
  if (parent && parent.filename && request.startsWith('.')) {
    const abs = path.resolve(path.dirname(parent.filename), request).replace(/\.js$/, '').replace(/[\\/]index$/, '');
    if (stubs.has(abs)) return stubs.get(abs);
  }
  return originalLoad.call(this, request, parent, ...rest);
};

const booking = require(path.join(AI, 'services/bookingService'));
const { getStore, resetStoreForTests } = require(path.join(AI, 'store'));

const IST = 330 * 60 * 1000;
/** Epoch ms for an IST wall-clock time. */
const ist = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) - IST;
const istHour = (iso) => {
  const shifted = new Date(new Date(iso).getTime() + IST);
  return shifted.getUTCHours() + shifted.getUTCMinutes() / 60;
};
const istWeekday = (iso) => new Date(new Date(iso).getTime() + IST).getUTCDay();

const freshStore = async () => {
  resetStoreForTests();
  return getStore();
};

// Monday 30 Nov 2026, 09:00 IST (03:30 UTC)
const MONDAY_9AM = new Date(ist(2026, 11, 30, 9, 0));

test('the process really runs in UTC for these tests', () => {
  assert.equal(new Date(2026, 0, 1).getTimezoneOffset(), 0);
});

test('slots follow IST working hours, are aligned to 30 minutes and spread across days and advisors', async () => {
  const store = await freshStore();
  const slots = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: MONDAY_9AM, limit: 8 });
  assert.equal(slots.length, 8);
  const advisors = await store.advisors.list({ tenantKey: 'test-wealth' });
  assert.equal(advisors.length, 2, 'default advisors seeded');
  for (const slot of slots) {
    const hour = istHour(slot.startAt);
    assert.ok(hour >= 10 && hour + 0.5 <= 19, `inside working hours: ${slot.label}`);
    assert.ok(!(hour >= 13.5 && hour < 14.5), `not in the lunch break: ${slot.label}`);
    assert.equal((hour * 60) % 30, 0, 'aligned to 30 minutes');
    assert.notEqual(istWeekday(slot.startAt), 0, 'never on Sunday');
    assert.equal(new Date(slot.endAt) - new Date(slot.startAt), 30 * 60000);
    assert.match(slot.slotId, /^slot_[0-9a-f-]{36}_\d{13}$/);
    assert.deepEqual(booking.parseSlotId(slot.slotId), { advisorId: slot.advisorId, startAt: new Date(slot.startAt) });
  }
  const days = new Set(slots.map((s) => s.dayKey));
  assert.ok(days.size >= 2, 'spread across days');
  const hours = new Set(slots.map((s) => Math.floor(istHour(s.startAt))));
  assert.ok(hours.size >= 4, 'not all in one hour');
  assert.equal(new Set(slots.map((s) => s.advisorId)).size, 2, 'round-robin across advisors');
  assert.equal(slots[0].label, 'Mon, 30 Nov · 10:00 am');
  assert.equal(slots[0].dayLabel, 'Mon, 30 Nov');
  assert.equal(slots[0].timeLabel, '10:00 am');
  assert.equal(slots[0].relativeDay, 'today');
});

test('at least 60 minutes of lead time', async () => {
  await freshStore();
  const now = new Date(ist(2026, 11, 30, 11, 10)); // 11:10 IST
  const slots = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now, limit: 3 });
  assert.equal(slots[0].label, 'Mon, 30 Nov · 12:30 pm', 'first slot >= 12:10 and aligned');
  for (const slot of slots) assert.ok(new Date(slot.startAt).getTime() - now.getTime() >= 60 * 60000);
});

test('period filter: morning < 12:00, afternoon 12:00–17:00, evening >= 17:00', async () => {
  await freshStore();
  const check = async (period, predicate) => {
    const slots = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: MONDAY_9AM, period, limit: 8 });
    assert.ok(slots.length > 0, `${period} has slots`);
    for (const slot of slots) assert.ok(predicate(istHour(slot.startAt)), `${period}: ${slot.label}`);
  };
  await check('morning', (h) => h < 12);
  await check('afternoon', (h) => h >= 12 && h < 17);
  await check('evening', (h) => h >= 17);
  const any = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: MONDAY_9AM, period: 'any', limit: 8 });
  assert.equal(any.length, 8);
});

test('preferred day: today, tomorrow, this_week, YYYY-MM-DD and the engine-style from/days window', async () => {
  await freshStore();
  const today = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: MONDAY_9AM, day: 'today', limit: 8 });
  assert.ok(today.every((s) => s.dayKey === '2026-11-30'));
  assert.equal(today.length, 8);
  const tomorrow = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: MONDAY_9AM, preferredDay: 'tomorrow' });
  assert.ok(tomorrow.length && tomorrow.every((s) => s.dayKey === '2026-12-01'));
  const exact = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: MONDAY_9AM, date: '2026-12-03' });
  assert.ok(exact.length && exact.every((s) => s.dayKey === '2026-12-03'));
  const sunday = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: MONDAY_9AM, day: '2026-12-06' });
  assert.equal(sunday.length, 0, 'closed on Sunday');
  const week = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: new Date(ist(2026, 12, 5, 9, 0)), day: 'this_week', limit: 8 });
  assert.ok(week.every((s) => s.dayKey === '2026-12-05'), 'Saturday: only the rest of this week');
  // engine style: from = start of tomorrow (IST), days = 1
  const engine = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: MONDAY_9AM, from: new Date(ist(2026, 12, 1)), days: 1, period: 'any' });
  assert.ok(engine.length && engine.every((s) => s.dayKey === '2026-12-01'));
});

test('confirmed bookings are skipped; cancelled ones free the slot', async () => {
  const store = await freshStore();
  const first = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: MONDAY_9AM, day: 'today', limit: 60 });
  const [advisorA] = await store.advisors.list({ tenantKey: 'test-wealth' });
  const target = first.find((s) => s.advisorId === advisorA.id);
  const created = await booking.createBooking({ tenantKey: 'test-wealth', slotId: target.slotId, customerName: 'Asha', now: MONDAY_9AM });
  const again = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: MONDAY_9AM, day: 'today', advisorId: advisorA.id, limit: 60 });
  assert.ok(!again.some((s) => s.startAt === target.startAt), 'booked slot no longer offered for that advisor');
  await booking.cancelBooking({ bookingId: created.id, reason: 'customer asked' });
  const freed = await booking.getAvailableSlots({ tenantKey: 'test-wealth', now: MONDAY_9AM, day: 'today', advisorId: advisorA.id, limit: 60 });
  assert.ok(freed.some((s) => s.startAt === target.startAt));
  const cancelled = await store.bookings.getById(created.id);
  assert.equal(cancelled.status, 'cancelled');
  assert.match(cancelled.notes, /customer asked/);
});

test('createBooking: double booking, past, misaligned and foreign advisors are rejected', async () => {
  const store = await freshStore();
  const now = new Date(); // createBooking validates against the real clock by default
  const slots = await booking.getAvailableSlots({ tenantKey: 'test-wealth', limit: 2 });
  const conversation = await store.conversations.findOrCreate({ tenantKey: 'test-wealth', channel: 'simulator', externalUserId: 'sim:abcdefgh' });
  leadCalls.length = 0;
  notifyCalls.length = 0;
  const created = await booking.createBooking({
    tenantKey: 'test-wealth', slotId: slots[0].slotId, conversationId: conversation.id, customerName: '  Asha  ', topic: 'SIP', mode: 'video', source: 'simulator',
  });
  assert.equal(created.status, 'confirmed');
  assert.equal(created.customerName, 'Asha');
  assert.equal(created.advisor.name, slots[0].advisorName);
  assert.match(created.meetingLink, /^https:\/\/meet\.jit\.si\/test-wealth-[a-z0-9]{8}$/);
  assert.equal(leadCalls.length, 1, 'leadService.onBookingCreated called');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(notifyCalls.length, 1, 'advisor notification triggered');

  await assert.rejects(booking.createBooking({ tenantKey: 'test-wealth', slotId: slots[0].slotId, customerName: 'Ravi' }), { code: 'SLOT_TAKEN' });
  const phone = await booking.createBooking({ tenantKey: 'test-wealth', slotId: slots[1].slotId, customerName: 'Ravi', mode: 'carrier-pigeon' });
  assert.equal(phone.mode, 'phone');
  assert.equal(phone.meetingLink, null);

  const advisorId = slots[0].advisorId;
  await assert.rejects(
    booking.createBooking({ tenantKey: 'test-wealth', advisorId, startAt: new Date(now.getTime() - 3600e3), customerName: 'X' }),
    { code: 'IN_PAST' },
  );
  const misaligned = new Date(new Date(slots[0].startAt).getTime() + 24 * 3600e3 + 10 * 60000);
  await assert.rejects(booking.createBooking({ tenantKey: 'test-wealth', advisorId, startAt: misaligned, customerName: 'X' }), { code: 'INVALID_SLOT' });
  const lunch = new Date(ist(2031, 12, 1, 13, 30)); // a Monday, lunch break
  await assert.rejects(booking.createBooking({ tenantKey: 'test-wealth', advisorId, startAt: lunch, customerName: 'X' }), { code: 'INVALID_SLOT' });
  await assert.rejects(booking.createBooking({ tenantKey: 'test-wealth', slotId: 'slot_garbage', customerName: 'X' }), { code: 'INVALID_SLOT' });
  await assert.rejects(booking.createBooking({ tenantKey: 'other-tenant', slotId: slots[1].slotId, customerName: 'X' }), { code: 'ADVISOR_NOT_FOUND' });
  await store.advisors.update(advisorId, { active: false });
  const later = new Date(ist(2031, 12, 2, 11, 0));
  await assert.rejects(booking.createBooking({ tenantKey: 'test-wealth', advisorId, startAt: later, customerName: 'X' }), { code: 'ADVISOR_NOT_FOUND' });
  await assert.rejects(booking.createBooking({ tenantKey: 'nope', slotId: slots[1].slotId, customerName: 'X' }), { code: 'TENANT_NOT_FOUND' });
});

test('concurrent bookings of the same slot: exactly one wins', async () => {
  await freshStore();
  const [slot] = await booking.getAvailableSlots({ tenantKey: 'test-wealth', limit: 1 });
  const results = await Promise.allSettled(
    Array.from({ length: 5 }, (_, i) => booking.createBooking({ tenantKey: 'test-wealth', slotId: slot.slotId, customerName: `C${i}` })),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'SLOT_TAKEN'));
});

test('ensureDefaultAdvisors seeds once and never resurrects deactivated advisors', async () => {
  const store = await freshStore();
  const first = await booking.ensureDefaultAdvisors('test-wealth');
  const second = await booking.ensureDefaultAdvisors('test-wealth');
  assert.equal(first.length, 2);
  assert.deepEqual(second.map((a) => a.id), first.map((a) => a.id));
  assert.equal(first[0].name, 'Priya Nair', 'configured order kept');
  await store.advisors.update(first[0].id, { active: false });
  const third = await booking.ensureDefaultAdvisors('test-wealth');
  assert.equal(third.length, 2);
  assert.equal(third.find((a) => a.id === first[0].id).active, false);
  assert.equal(booking.deterministicUuid('x'), booking.deterministicUuid('x'));
});

test('parseSlotId handles uuids, underscores and junk', () => {
  const uuid = '6ea0eb76-8cd5-5422-9cc8-fbc9457b8393';
  assert.deepEqual(booking.parseSlotId(`slot_${uuid}_1764480600000`), { advisorId: uuid, startAt: new Date(1764480600000) });
  assert.deepEqual(booking.parseSlotId('slot_adv_with_underscores_1764480600000'), { advisorId: 'adv_with_underscores', startAt: new Date(1764480600000) });
  for (const bad of ['', 'slot_', 'slot__1764480600000', 'slot_abc_notanumber', 'nope_abc_1764480600000', null, 42, 'slot_abc_12']) {
    assert.equal(booking.parseSlotId(bad), null, `rejects ${bad}`);
  }
  assert.equal(booking.buildSlotId(uuid, 1764480600000), `slot_${uuid}_1764480600000`);
});

test('labels use Asia/Kolkata whatever the server time zone', () => {
  const d = new Date(Date.UTC(2026, 10, 30, 5, 30)); // 11:00 IST
  assert.equal(booking.formatSlotLabel(d), 'Mon, 30 Nov · 11:00 am');
  assert.equal(booking.formatTimeLabel(new Date(Date.UTC(2026, 10, 30, 6, 30))), '12:00 pm');
  assert.equal(booking.formatTimeLabel(new Date(Date.UTC(2026, 10, 30, 18, 45))), '12:15 am');
  assert.equal(booking.istDayKey(new Date(Date.UTC(2026, 10, 30, 19, 0))), '2026-12-01', '00:30 IST is already the next day');
});

test('buildIcs produces RFC 5545 output (CRLF, UTC times, escaping, folding)', () => {
  const ics = booking.buildIcs(
    {
      id: 'b-123',
      tenantKey: 'test-wealth',
      advisor: { id: 'a', name: 'Priya Nair', title: 'Senior Wealth Advisor' },
      customerName: 'Asha; K, "Test"',
      customerPhone: '919800000001',
      topic: 'Retirement plan\nwith NPS, PPF; and a very long topic line that definitely needs folding at seventy-five octets ✓',
      mode: 'video',
      startAt: new Date('2026-12-01T05:30:00Z'),
      endAt: new Date('2026-12-01T06:00:00Z'),
      status: 'confirmed',
      meetingLink: 'https://meet.jit.si/test-wealth-abcdefgh',
      notes: null,
    },
    { now: new Date('2026-11-28T10:00:00Z') },
  );
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'every newline is CRLF');
  assert.match(ics, /\r\nUID:b-123@ai-assistant\.assuredrewards\.in\r\n/);
  assert.match(ics, /\r\nDTSTAMP:20261128T100000Z\r\n/);
  assert.match(ics, /\r\nDTSTART:20261201T053000Z\r\n/);
  assert.match(ics, /\r\nDTEND:20261201T060000Z\r\n/);
  assert.match(ics, /\r\nLOCATION:https:\/\/meet\.jit\.si\/test-wealth-abcdefgh\r\n/);
  const unfolded = ics.replace(/\r\n /g, '');
  assert.match(unfolded, /SUMMARY:Test Wealth call: Asha\\; K\\, "Test" with Priya Nair\r\n/);
  assert.match(unfolded, /DESCRIPTION:[^\r]*Topic: Retirement plan\\nwith NPS\\, PPF\\; and/);
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `line <= 75 octets: ${line}`);
  const phoneIcs = booking.buildIcs({ id: 'b2', tenantKey: 'test-wealth', customerName: 'R', mode: 'phone', startAt: new Date(), endAt: new Date(), status: 'cancelled' });
  assert.match(phoneIcs, /\r\nLOCATION:Phone call\r\n/);
  assert.match(phoneIcs, /\r\nSTATUS:CANCELLED\r\n/);
});

test('listForConversation puts upcoming confirmed calls first', async () => {
  const store = await freshStore();
  const conversation = await store.conversations.findOrCreate({ tenantKey: 'test-wealth', channel: 'simulator', externalUserId: 'sim:zzzzzzzz' });
  const [advisor] = await booking.ensureDefaultAdvisors('test-wealth');
  const mk = (hoursFromNow, status) =>
    store.bookings.create({
      tenantKey: 'test-wealth', advisorId: advisor.id, conversationId: conversation.id, customerName: 'A', status,
      startAt: new Date(Date.now() + hoursFromNow * 3600e3), endAt: new Date(Date.now() + hoursFromNow * 3600e3 + 1800e3),
    });
  const past = await mk(-48, 'completed');
  const far = await mk(72, 'confirmed');
  const soon = await mk(5, 'confirmed');
  const cancelled = await mk(10, 'cancelled');
  const list = await booking.listForConversation(conversation.id);
  assert.deepEqual(list.map((b) => b.id), [soon.id, far.id, cancelled.id, past.id]);
});

test('workingHours validation', () => {
  assert.deepEqual(booking.normalizeWorkingHours({ mon: [['9:30', '12:00']] }).mon, [['09:30', '12:00']]);
  assert.deepEqual(booking.normalizeWorkingHours({ mon: [['9:30', '12:00']] }).sun, []);
  assert.throws(() => booking.normalizeWorkingHours({ mon: [['12:00', '09:00']] }), { code: 'INVALID_INPUT' });
  assert.throws(() => booking.normalizeWorkingHours({ mon: 'all day' }), { code: 'INVALID_INPUT' });
  assert.throws(() => booking.normalizeWorkingHours([]), { code: 'INVALID_INPUT' });
});
