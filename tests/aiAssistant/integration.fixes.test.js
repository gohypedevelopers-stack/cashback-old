'use strict';

// Regression tests for fixes made while integrating the AI WhatsApp Concierge:
// WhatsApp username contacts (BSUIDs), identity safety, AMFI calculator bounds, demo-tenant links,
// client-IP trust, takeover clearing "needs human", and the store health note.

process.env.AI_STORE = 'memory';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@127.0.0.1:1/unreachable';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const AI = path.join(__dirname, '..', '..', 'src', 'aiAssistant');

const withEnv = async (vars, fn) => {
  const saved = {};
  for (const [key, value] of Object.entries(vars)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

const BSUID = 'IN.13491208655302741918';

// ---------------------------------------------------------------------------
// WhatsApp username contacts (business-scoped user IDs)
// ---------------------------------------------------------------------------

test('inbound: a username contact without a phone is kept and keyed on its BSUID', () => {
  const { parseWebhookPayload } = require(path.join(AI, 'channels/whatsappInbound'));
  const body = {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: '111', display_phone_number: '919000000000' },
              contacts: [{ profile: { name: 'Asha', username: 'asha.k' }, user_id: BSUID }],
              messages: [{ from_user_id: BSUID, id: 'wamid.A1', timestamp: '1764300000', type: 'text', text: { body: 'Hi' } }],
              statuses: [{ id: 'wamid.OUT1', status: 'delivered', recipient_user_id: BSUID }],
            },
          },
        ],
      },
    ],
  };
  const { messages, statuses } = parseWebhookPayload(body);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].waId, '');
  assert.equal(messages[0].bsuid, BSUID);
  assert.equal(messages[0].senderId, BSUID);
  assert.equal(messages[0].username, 'asha.k');
  assert.equal(messages[0].contactName, 'Asha');
  assert.equal(statuses[0].recipientId, BSUID);
});

test('inbound: a phone contact still keys on the phone and never mistakes a BSUID for digits', () => {
  const { parseWebhookPayload } = require(path.join(AI, 'channels/whatsappInbound'));
  const body = {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: '111' },
              contacts: [{ profile: { name: 'Ravi' }, wa_id: '919812345678', user_id: BSUID }],
              messages: [{ from: '919812345678', from_user_id: BSUID, id: 'wamid.B1', type: 'text', text: { body: 'Hello' } }],
            },
          },
        ],
      },
    ],
  };
  const [message] = parseWebhookPayload(body).messages;
  assert.equal(message.waId, '919812345678');
  assert.equal(message.senderId, '919812345678');
  assert.equal(message.bsuid, BSUID);
});

test('client: sends to a BSUID with "recipient" (no "to") and to a phone with "to"', async () => {
  const client = require(path.join(AI, 'channels/whatsappClient'));
  const bodies = [];
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.SENT' }] }) };
  };
  try {
    await withEnv(
      { WHATSAPP_GRAPH_VERSION: 'v25.0', WHATSAPP_PHONE_NUMBER_ID: '111', WHATSAPP_ACCESS_TOKEN: 'test-token' },
      async () => {
        const payload = { type: 'text', text: { body: 'Hi', preview_url: false } };
        const a = await client.sendMessage({ to: BSUID, payload, phoneNumberId: '111' });
        const b = await client.sendMessage({ to: '919812345678', payload, phoneNumberId: '111' });
        assert.equal(a.ok, true);
        assert.equal(b.ok, true);
      },
    );
  } finally {
    global.fetch = realFetch;
  }
  assert.equal(bodies[0].recipient, BSUID);
  assert.equal('to' in bodies[0], false);
  assert.equal(bodies[1].to, '919812345678');
  assert.equal('recipient' in bodies[1], false);
});

test('rewards account: a BSUID conversation is never matched to a phone number', async () => {
  const engine = require(path.join(AI, 'engine'));
  const account = require(path.join(AI, 'engine/tools/getMyRewardsAccount'));
  const lookups = [];
  const fakePrisma = {
    user: {
      findUnique: async () => null,
      findFirst: async (args) => {
        lookups.push(args);
        return null;
      },
    },
  };
  engine.__setDepsForTests({ prisma: fakePrisma });
  try {
    const out = await account.handler({}, {
      channel: 'whatsapp',
      conversation: { externalUserId: BSUID, contactPhone: null, userId: null },
      turnState: null,
    });
    assert.equal(out.found, false);
    assert.equal(lookups.length, 0, 'no phone lookup may be derived from a BSUID');

    await account.handler({}, {
      channel: 'whatsapp',
      conversation: { externalUserId: '919812345678', contactPhone: '919812345678', userId: null },
      turnState: null,
    });
    assert.equal(lookups.length, 1);
    assert.ok(JSON.stringify(lookups[0]).includes('9812345678'));
  } finally {
    engine.__resetForTests();
  }
});

// ---------------------------------------------------------------------------
// AMFI calculator bounds (2-13% illustrative returns) for the wealth tenant
// ---------------------------------------------------------------------------

test('calculators: wealth tenant caps assumed returns to 13% and says so; other tenants do not', async () => {
  const sip = require(path.join(AI, 'engine/tools/calculateSip'));
  const lumpsum = require(path.join(AI, 'engine/tools/calculateLumpsum'));
  const wealth = { tenant: { vertical: 'wealth' }, turnState: { calculations: [] } };
  const rewards = { tenant: { vertical: 'rewards' }, turnState: { calculations: [] } };

  const capped = await sip.handler({ monthly_amount: 10000, annual_return_pct: 18, years: 10 }, wealth);
  const atCap = await sip.handler({ monthly_amount: 10000, annual_return_pct: 13, years: 10 }, wealth);
  assert.equal(capped.returnPctUsed, 13);
  assert.match(capped.returnRateNote, /2-13%/);
  assert.equal(Math.round(capped.estimatedValue), Math.round(atCap.estimatedValue));
  assert.equal(atCap.returnRateNote, undefined);

  const raised = await lumpsum.handler({ amount: 100000, annual_return_pct: 1, years: 5 }, wealth);
  assert.equal(raised.returnPctUsed, 2);

  const uncapped = await sip.handler({ monthly_amount: 10000, annual_return_pct: 18, years: 10 }, rewards);
  assert.equal(uncapped.returnRateNote, undefined);
  assert.ok(uncapped.estimatedValue > capped.estimatedValue);
});

test('calculators: retirement corpus caps both pre- and post-retirement returns for wealth', async () => {
  const retirement = require(path.join(AI, 'engine/tools/calculateRetirementCorpus'));
  const out = await retirement.handler(
    { current_age: 34, retirement_age: 55, monthly_expense_today: 60000, pre_retirement_return_pct: 16, post_retirement_return_pct: 14 },
    { tenant: { vertical: 'wealth' }, turnState: { calculations: [] } },
  );
  assert.match(out.returnRateNote, /asked 16%, used 13%/);
  assert.match(out.returnRateNote, /asked 14%, used 13%/);
});

// ---------------------------------------------------------------------------
// Demo tenant links, client IP, takeover, store note
// ---------------------------------------------------------------------------

test('public tenants: a demo tenant publishes no wa.me link unless demo tenants are open to everyone', async () => {
  const tenants = require(path.join(AI, 'tenants'));
  const bajaj = tenants.getTenant('bajaj-capital-demo');
  const assured = tenants.getTenant('assured-rewards');
  await withEnv({ AI_WHATSAPP_DISPLAY_NUMBER: '+91 98765 43210', AI_WHATSAPP_ALLOW_DEMO_TENANTS: 'false' }, async () => {
    assert.equal(tenants.toPublicTenant(bajaj).whatsapp.link, null);
    assert.match(tenants.toPublicTenant(assured).whatsapp.link, /^https:\/\/wa\.me\/919876543210\?text=/);
  });
  await withEnv({ AI_WHATSAPP_DISPLAY_NUMBER: '+91 98765 43210', AI_WHATSAPP_ALLOW_DEMO_TENANTS: 'true' }, async () => {
    assert.match(tenants.toPublicTenant(bajaj).whatsapp.link, /^https:\/\/wa\.me\/919876543210\?text=Hi%20Bajaj%20Capital$/);
  });
});

test('client IP: trusts X-Real-IP, then the last X-Forwarded-For hop (first entry is spoofable)', () => {
  const { getClientIp } = require(path.join(AI, 'middleware/rateLimit'));
  const socket = { remoteAddress: '::ffff:127.0.0.1' };
  assert.equal(getClientIp({ headers: { 'x-real-ip': '203.0.113.9', 'x-forwarded-for': '1.2.3.4, 203.0.113.9' }, socket }), '203.0.113.9');
  assert.equal(getClientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 198.51.100.7' }, socket }), '198.51.100.7');
  assert.equal(getClientIp({ headers: {}, socket }), '127.0.0.1');
});

test('takeover clears the "needs human" flag and records who resolved it', async () => {
  const { createMemoryStore } = require(path.join(AI, 'store/memoryStore'));
  const { takeOver } = require(path.join(AI, 'routes/consoleRoutes'));
  const store = createMemoryStore();
  const conversation = await store.conversations.findOrCreate({ tenantKey: 'bajaj-capital-demo', channel: 'simulator', externalUserId: 'sim:fixes0001' });
  await store.conversations.update(conversation.id, { metadata: { needsHuman: true, needsHumanReason: 'asked for a person', lastSlots: [] } });
  const fresh = await store.conversations.getById(conversation.id);
  const { conversation: after } = await takeOver(store, fresh, 'Priya');
  assert.equal(after.status, 'human_takeover');
  assert.equal(after.metadata.needsHuman, false);
  assert.equal(after.metadata.needsHumanResolvedBy, 'Priya');
  assert.deepEqual(after.metadata.lastSlots, [], 'other metadata is kept');
});

test('graph API version defaults to a supported release', async () => {
  const { getAiConfig } = require(path.join(AI, 'config'));
  await withEnv({ WHATSAPP_GRAPH_VERSION: undefined }, async () => {
    const cfg = getAiConfig();
    const version = cfg.whatsappGraphVersion || (cfg.whatsapp && cfg.whatsapp.graphVersion);
    assert.equal(version, 'v25.0');
  });
});

// ---------------------------------------------------------------------------
// Claude client: an account that rejects optional features still gets Claude answers
// ---------------------------------------------------------------------------

test('claude client: a 400 caused by optional features is retried plain, then they stay off', async () => {
  const claude = require(path.join(AI, 'llm/claudeClient'));
  const bodies = [];
  const ok = { id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Hi' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 2 } };
  const fakeClient = {
    beta: {
      messages: {
        create: async (body) => {
          bodies.push(body);
          if (body.fallbacks || body.betas) {
            const err = new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"fallbacks: unknown parameter"}}');
            err.status = 400;
            throw err;
          }
          return ok;
        },
      },
    },
  };
  claude.__setClientForTests(fakeClient);
  try {
    await withEnv({ AI_MODEL: 'claude-opus-5-5' }, async () => {
      const first = await claude.createMessage({ system: [{ type: 'text', text: 'x' }], messages: [{ role: 'user', content: 'hi' }] });
      assert.equal(first.response.stop_reason, 'end_turn');
      assert.equal(bodies.length, 2, 'one rejected request + one plain retry');
      assert.ok(bodies[0].fallbacks, 'first attempt carries the optional features');
      assert.equal(bodies[1].fallbacks, undefined);
      assert.equal(bodies[1].betas, undefined);
      await claude.createMessage({ system: [{ type: 'text', text: 'x' }], messages: [{ role: 'user', content: 'again' }] });
      assert.equal(bodies.length, 3, 'later requests go out plain straight away');
      assert.equal(bodies[2].fallbacks, undefined);
    });
  } finally {
    claude.__setClientForTests(undefined);
  }
});

test('claude client: a 400 unrelated to optional features is not masked', async () => {
  const claude = require(path.join(AI, 'llm/claudeClient'));
  let calls = 0;
  const fakeClient = {
    beta: {
      messages: {
        create: async () => {
          calls += 1;
          const err = new Error('400 messages: roles must alternate');
          err.status = 400;
          throw err;
        },
      },
    },
  };
  claude.__setClientForTests(fakeClient);
  try {
    await withEnv({ AI_MODEL: 'claude-opus-5-5' }, async () => {
      await assert.rejects(() => claude.createMessage({ system: [{ type: 'text', text: 'x' }], messages: [{ role: 'user', content: 'hi' }] }), /roles must alternate/);
      assert.equal(calls, 2, 'one plain retry, then the real error surfaces');
    });
  } finally {
    claude.__setClientForTests(undefined);
  }
});
