'use strict';

/**
 * Demo seed for the Shahani Group concept demo (education vertical): sample conversations, leads with
 * the education lead fields (occupation = current education, interests = programmes, goals = career
 * goals, notes) and counselling bookings, on the '3' sample-number range. Also checks that the other
 * tenants keep their own ranges and that the sample replies stay honest (no invented fees, no promises).
 */

process.env.AI_LOG_LEVEL = process.env.AI_LOG_LEVEL || 'silent';
process.env.AI_STORE = 'memory';
process.env.AI_SEED_DEMO_DATA = 'false';
process.env.DATABASE_URL = 'postgresql://offline:offline@127.0.0.1:1/never_connect';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const AI = path.resolve(__dirname, '../../src/aiAssistant');
const { createMemoryStore } = require(path.join(AI, 'store/memoryStore'));
const { seed, SAMPLE_PHONE_PREFIX } = require(path.join(AI, 'services/demoSeed'));

const TENANT = 'shahani-group-demo';
const PREFIX = { 'assured-rewards': `${SAMPLE_PHONE_PREFIX}1`, 'bajaj-capital-demo': `${SAMPLE_PHONE_PREFIX}2`, [TENANT]: `${SAMPLE_PHONE_PREFIX}3` };
const COUNSELLORS = ['Neha Kulkarni', 'Arjun Mehta', 'Farah Shaikh'];
// Wednesday 2 Dec 2026, 10:00 IST: deterministic.
const NOW = new Date('2026-12-02T04:30:00.000Z');

let store;
let result;
let conversations;
let leads;
let bookings;
const messagesOf = new Map();

before(async () => {
  store = createMemoryStore();
  if (typeof store.init === 'function') await store.init();
  result = await seed({ store, tenantKeys: ['assured-rewards', 'bajaj-capital-demo', TENANT], now: NOW });
  conversations = (await store.conversations.list({ tenantKey: TENANT, limit: 200 })).items;
  leads = (await store.leads.list({ tenantKey: TENANT, limit: 200 })).items;
  bookings = (await store.bookings.list({ tenantKey: TENANT, limit: 500 })).items;
  for (const conversation of conversations) {
    messagesOf.set(conversation.id, await store.messages.listByConversation(conversation.id, { limit: 1000 }));
  }
});

const byName = (name) => {
  const conversation = conversations.find((c) => c.contactName === name);
  assert.ok(conversation, `sample conversation for ${name}`);
  return conversation;
};
const leadOf = (name) => {
  const lead = leads.find((l) => l.name === name);
  assert.ok(lead, `sample lead for ${name}`);
  return lead;
};

test('education seed: conversations, leads and bookings are created for shahani-group-demo', () => {
  const counts = result.summary[TENANT];
  assert.ok(counts, 'tenant seeded');
  assert.deepEqual(result.skipped, []);
  assert.ok(counts.conversations >= 8, `at least 8 conversations (got ${counts.conversations})`);
  assert.equal(counts.leads, counts.conversations, 'one lead per conversation');
  assert.ok(counts.bookings >= 4, `at least 4 bookings (got ${counts.bookings})`);
  assert.equal(counts.skippedConversations, 0);
  assert.equal(conversations.length, counts.conversations);
  assert.equal(leads.length, counts.leads);
  assert.equal(bookings.length, counts.bookings);

  const stages = new Set(leads.map((l) => l.intentStage));
  for (const stage of ['new', 'engaged', 'qualified', 'booked', 'lost']) assert.ok(stages.has(stage), `a ${stage} lead`);
  for (const conversation of conversations) {
    assert.equal(conversation.metadata.sample, true, 'marked sample');
    assert.ok(conversation.messageCount > 0);
  }
});

test("education seed: sample numbers use the tenant's own '3' range; other tenants keep 1 and 2", async () => {
  for (const [tenantKey, prefix] of Object.entries(PREFIX)) {
    const list = (await store.conversations.list({ tenantKey, limit: 200 })).items;
    const whatsapp = list.filter((c) => c.channel === 'whatsapp');
    assert.ok(whatsapp.length > 0, `${tenantKey} has WhatsApp samples`);
    for (const c of whatsapp) {
      assert.ok(c.contactPhone.startsWith(prefix), `${tenantKey}: ${c.contactPhone} starts with ${prefix}`);
      assert.equal(c.contactPhone.length, 12, '+91 00000 xxxxx');
      assert.equal(c.externalUserId, c.contactPhone);
    }
    for (const c of list.filter((x) => x.channel === 'simulator')) {
      assert.ok(c.externalUserId.startsWith(`sim:sample-${tenantKey}-`), c.externalUserId);
      assert.equal(c.contactPhone, null);
    }
  }
  const all = (await store.conversations.list({ limit: 200 })).items.filter((c) => c.contactPhone);
  assert.equal(new Set(all.map((c) => c.contactPhone)).size, all.length, 'no sample number is shared between tenants');
});

test('education seed: leads carry the education fields (current education, programmes, career goals, notes)', () => {
  const riya = leadOf('Riya S.');
  assert.equal(riya.intentStage, 'booked');
  assert.equal(riya.occupation, '12th Commerce (2026)');
  assert.ok(Array.isArray(riya.interests) && riya.interests.includes('B.Sc. 3D Animation & VFX'));
  assert.ok(Array.isArray(riya.goals) && riya.goals.length > 0);
  assert.match(riya.notes, /Mulund/);
  assert.equal(riya.phone, `${PREFIX[TENANT]}0001`);
  assert.equal(riya.source, 'whatsapp');

  const parent = leadOf('Sunita P.');
  assert.equal(parent.intentStage, 'qualified');
  assert.match(parent.notes, /Parent/);
  assert.deepEqual(parent.interests, ['MBA']);

  const graduate = leadOf('Aditya K.');
  assert.equal(graduate.occupation, 'B.Com graduate');
  assert.equal(graduate.phone, null, 'simulator leads have no phone');

  const withEducation = leads.filter((l) => l.occupation);
  assert.ok(withEducation.length >= 8, 'most leads record the current education');
  for (const lead of leads.filter((l) => l.intentStage !== 'lost')) {
    assert.ok(lead.notes && lead.notes.endsWith('(sample)'), `${lead.name}: notes are marked sample`);
    if (lead.interests !== null && lead.interests !== undefined) assert.ok(Array.isArray(lead.interests));
    if (lead.goals !== null && lead.goals !== undefined) assert.ok(Array.isArray(lead.goals));
  }
});

test('education seed: counselling bookings with the fictional Admissions Desk counsellors', async () => {
  const advisors = await store.advisors.list({ tenantKey: TENANT, activeOnly: false });
  assert.deepEqual(advisors.map((a) => a.name).sort(), COUNSELLORS.slice().sort());
  const advisorName = new Map(advisors.map((a) => [a.id, a.name]));
  const conversationIds = new Set(conversations.map((c) => c.id));

  for (const booking of bookings) {
    assert.equal(booking.tenantKey, TENANT);
    assert.ok(advisorName.has(booking.advisorId), 'booked with a Shahani counsellor');
    assert.ok(conversationIds.has(booking.conversationId));
    assert.ok(['confirmed', 'completed'].includes(booking.status), booking.status);
    const start = new Date(booking.startAt).getTime();
    if (booking.status === 'confirmed') assert.ok(start > NOW.getTime(), 'confirmed bookings are in the future');
    else assert.ok(start < NOW.getTime(), 'completed bookings are in the past');
    if (booking.customerPhone) assert.ok(booking.customerPhone.startsWith(PREFIX[TENANT]));
    if (booking.mode === 'video') assert.match(booking.meetingLink, /shahani-group-demo-sample-sg-/);
  }
  const riya = bookings.find((b) => b.customerName === 'Riya S.');
  assert.ok(riya, 'Riya booked from the chat');
  assert.equal(advisorName.get(riya.advisorId), 'Arjun Mehta');
  assert.equal(riya.status, 'confirmed');
  assert.ok(bookings.some((b) => b.source === 'console'), 'one booking scheduled from the console after the takeover');
  assert.ok(bookings.some((b) => b.status === 'completed'), 'one past counselling call');

  const booked = conversations.filter((c) => (messagesOf.get(c.id) || []).some((m) => m.type === 'booking_confirmation'));
  assert.ok(booked.length >= 3, 'booking cards in the chats');
  for (const c of booked) assert.ok(c.metadata.lastBookingId, 'conversation links its booking');
});

test('education seed: human takeover, opt-out and Hinglish samples', () => {
  const takeover = conversations.filter((c) => c.status === 'human_takeover');
  assert.equal(takeover.length, 1);
  assert.equal(takeover[0].assignedAgentName, 'Arjun');
  assert.equal(takeover[0].metadata.needsHuman, true);
  const takeoverMessages = messagesOf.get(takeover[0].id);
  assert.ok(takeoverMessages.some((m) => m.type === 'notice' && /Admissions Desk joined the chat/.test(m.text)));
  assert.ok(takeoverMessages.some((m) => m.sender === 'agent'));

  const optedOut = conversations.filter((c) => c.metadata.optedOut);
  assert.equal(optedOut.length, 1);
  assert.ok(optedOut[0].metadata.optedOutAt);
  assert.equal(leadOf(optedOut[0].contactName).intentStage, 'lost');

  assert.equal(byName('Sahil T.').language, 'hi');
});

test('education seed: AI traces show the course finder and stay honest about fees and outcomes', () => {
  let courseFinderSteps = 0;
  for (const conversation of conversations) {
    for (const message of messagesOf.get(conversation.id)) {
      if (message.sender === 'ai' && message.trace) {
        assert.equal(message.trace.sample, true);
        for (const step of message.trace.steps) {
          if (step.name === 'find_courses') {
            courseFinderSteps += 1;
            assert.equal(step.label, 'Course finder');
          }
        }
      }
      if (!['ai', 'agent'].includes(message.sender) || !message.text) continue;
      // Rupee figures: only the two the websites publish (MBA landing-page fee, scholarship cap).
      for (const amount of message.text.match(/₹\s?[\d,.]+(?:\s?(?:lakh|crore))?/g) || []) {
        assert.ok(['₹8,50,000', '₹1 lakh'].includes(amount), `unpublished figure ${amount} in: ${message.text}`);
      }
      // "Guarantee" only ever appears negated.
      if (/guarantee/i.test(message.text)) assert.match(message.text, /\b(not|nahi|can't|cannot|no)\b/i, message.text);
    }
  }
  assert.ok(courseFinderSteps >= 3, 'find_courses used in several samples');
});

test('education seed: seeding again is a no-op', async () => {
  const again = await seed({ store, tenantKeys: [TENANT], now: NOW });
  const counts = again.summary[TENANT];
  assert.equal(counts.conversations, 0);
  assert.equal(counts.skippedConversations, conversations.length);
  assert.equal((await store.bookings.list({ tenantKey: TENANT, limit: 500 })).items.length, bookings.length);
  assert.equal((await store.leads.list({ tenantKey: TENANT, limit: 200 })).items.length, leads.length);
});
