'use strict';

/**
 * End-to-end scenario checks against a running AI assistant server (scripts/ai-demo-server.js).
 * Exercises the real HTTP routes: simulator, advisor console, knowledge base, bookings and the
 * WhatsApp webhook (with signature verification, demo allowlist and username/BSUID contacts).
 *
 *   const { runChecks } = require('./checks');
 *   const { passed, failed, results } = await runChecks({ base, consoleKey, expectEngine, appSecret, mockUrl });
 */

const crypto = require('node:crypto');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const newSessionId = () => `e2e${crypto.randomBytes(8).toString('hex')}`;
const summarize = (replies) =>
  (replies || []).map((r) => `${r.type}: ${String(r.text || '').slice(0, 70).replace(/\n/g, ' ')}`).join('  ||  ');

async function runChecks({
  base,
  consoleKey,
  expectEngine = 'fallback',
  appSecret = '',
  mockStats = null,
  allowlistedWaId = '919900000001',
  log = () => {},
}) {
  const results = [];
  const check = (name, condition, detail = '') => {
    results.push({ name, ok: Boolean(condition), detail: condition ? '' : String(detail).slice(0, 400) });
    return Boolean(condition);
  };

  const call = async (method, path, { body, key = false } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'X-AI-Console-Key': consoleKey } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const type = res.headers.get('content-type') || '';
    const data = type.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  };
  const simulate = (tenantKey, sessionId, text, extra = {}) =>
    call('POST', '/api/ai-assistant/public/simulator/message', { body: { tenantKey, sessionId, text, contactName: 'E2E Tester', ...extra } });
  const signed = (payload) => {
    const raw = JSON.stringify(payload);
    const headers = { 'Content-Type': 'application/json' };
    if (appSecret) headers['X-Hub-Signature-256'] = `sha256=${crypto.createHmac('sha256', appSecret).update(raw).digest('hex')}`;
    return { raw, headers };
  };
  const waPayload = ({ waId, bsuid, text, name = 'WA Tester' }) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '919000000000', phone_number_id: '1234567890' },
              contacts: [{ profile: { name }, ...(waId ? { wa_id: waId } : {}), ...(bsuid ? { user_id: bsuid } : {}) }],
              messages: [
                {
                  ...(waId ? { from: waId } : {}),
                  ...(bsuid ? { from_user_id: bsuid } : {}),
                  id: `wamid.E2E${crypto.randomBytes(6).toString('hex')}`,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const waitAfterWebhook = () => sleep(expectEngine === 'claude' ? 2500 : 1200);
  const whatsappConversation = async (externalUserId) => {
    const list = await call('GET', '/api/ai-assistant/console/conversations?channel=whatsapp&limit=100', { key: true });
    return (list.data.items || []).find((c) => c.externalUserId === externalUserId) || null;
  };

  // 1. Public tenant list
  const tenants = await call('GET', '/api/ai-assistant/public/tenants');
  check('tenants endpoint answers', tenants.status === 200, JSON.stringify(tenants.data));
  const keys = (tenants.data.tenants || []).map((t) => t.key);
  check('both tenants are listed', keys.includes('assured-rewards') && keys.includes('bajaj-capital-demo'), keys.join(','));
  const bajaj = (tenants.data.tenants || []).find((t) => t.key === 'bajaj-capital-demo') || {};
  check('public tenant has branding and starter prompts', bajaj.brand && bajaj.brand.primary && (bajaj.starterPrompts || []).length > 0, JSON.stringify(bajaj));
  check('public tenant hides internals (knowledge, tools)', !('knowledge' in bajaj) && !('tools' in bajaj), Object.keys(bajaj).join(','));

  // 2. Financial-planning conversation: greet -> SIP -> ready -> slots -> tap -> booking
  const s = newSessionId();
  const greet = await simulate('bajaj-capital-demo', s, 'Hi');
  check('greeting is answered', greet.status === 200 && (greet.data.replies || []).length >= 1, JSON.stringify(greet.data));
  check(`greeting handled by the ${expectEngine} engine`, greet.data.trace && greet.data.trace.engine === expectEngine, JSON.stringify(greet.data.trace));
  log(`  greet   -> ${summarize(greet.data.replies)}`);

  const sip = await simulate('bajaj-capital-demo', s, 'I can invest 10000 per month in a SIP for 15 years. How much will I get?');
  const sipTools = ((sip.data.trace && sip.data.trace.steps) || []).map((st) => st.name);
  check('SIP question runs the SIP calculator', sipTools.includes('calculate_sip'), `tools=${sipTools.join(',')} ${summarize(sip.data.replies)}`);
  check('SIP answer shows rupee amounts', (sip.data.replies || []).some((r) => /₹/.test(r.text || '')), summarize(sip.data.replies));
  log(`  sip     -> ${summarize(sip.data.replies)}`);

  const ready = await simulate('bajaj-capital-demo', s, "I'm ready to start. Can an advisor call me tomorrow?");
  const listReply = (ready.data.replies || []).find((r) => r.type === 'list');
  check('"ready to invest" offers a list of advisor slots', Boolean(listReply), summarize(ready.data.replies));
  log(`  ready   -> ${summarize(ready.data.replies)}`);
  const row = listReply && listReply.payload && listReply.payload.list && listReply.payload.list.sections[0].rows[0];
  check('slot ids have the slot_<advisor>_<time> format', row && /^slot_.+_\d{12,}$/.test(row.id), JSON.stringify(row));
  check(
    'slot list respects WhatsApp limits (10 rows, 24/72 chars)',
    listReply && listReply.payload.list.sections.every((sec) => sec.rows.length <= 10 && sec.rows.every((r) => r.title.length <= 24 && (r.description || '').length <= 72)),
    JSON.stringify(listReply && listReply.payload.list),
  );
  if (row) {
    const tap = await simulate('bajaj-capital-demo', s, row.title, { interactive: { id: row.id, title: row.title } });
    check('tapping a slot books the call (confirmation card)', (tap.data.replies || []).some((r) => r.type === 'booking_confirmation'), summarize(tap.data.replies));
    check('lead moves to stage "booked"', tap.data.lead && tap.data.lead.intentStage === 'booked', JSON.stringify(tap.data.lead));
    log(`  book    -> ${summarize(tap.data.replies)}`);
    const s2 = newSessionId();
    await simulate('bajaj-capital-demo', s2, 'Hi');
    const clash = await simulate('bajaj-capital-demo', s2, row.title, { interactive: { id: row.id, title: row.title } });
    check('the same slot cannot be booked twice', !(clash.data.replies || []).some((r) => r.type === 'booking_confirmation'), summarize(clash.data.replies));
  }

  // 3. Privacy guardrail
  const pii = await simulate('bajaj-capital-demo', s, 'my PAN is ABCDE1234F and aadhaar 2345 6789 0123');
  const history = await call('GET', `/api/ai-assistant/public/simulator/history?tenantKey=bajaj-capital-demo&sessionId=${s}`);
  const inboundText = (history.data.messages || []).filter((m) => m.direction === 'inbound').map((m) => m.text).join(' | ');
  check('PAN and Aadhaar are never stored', !/ABCDE1234F/.test(inboundText) && !/2345 6789 0123/.test(inboundText), inboundText.slice(-300));
  check('privacy guardrail is recorded in the trace', ((pii.data.trace && pii.data.trace.guardrails) || []).some((g) => /pii/.test(g)), JSON.stringify(pii.data.trace && pii.data.trace.guardrails));

  // 4. Opt-out
  const so = newSessionId();
  await simulate('assured-rewards', so, 'Hello');
  const stop = await simulate('assured-rewards', so, 'STOP');
  check('STOP is confirmed', (stop.data.replies || []).length >= 1, JSON.stringify(stop.data));
  const silent = await simulate('assured-rewards', so, 'are you there?');
  check('after STOP the assistant stays silent', (silent.data.replies || []).length === 0 && silent.data.handledBy === 'opted_out', JSON.stringify(silent.data));
  const start = await simulate('assured-rewards', so, 'START');
  check('START resumes replies', (start.data.replies || []).length >= 1, JSON.stringify(start.data));

  // 5. Rewards account (simulator -> sample data)
  const balance = await simulate('assured-rewards', newSessionId(), 'Where is my cashback? What is my wallet balance?');
  const balanceTools = ((balance.data.trace && balance.data.trace.steps) || []).map((st) => st.name);
  check('cashback question looks up the rewards account', balanceTools.includes('get_my_rewards_account'), balanceTools.join(','));

  // 6. Advisor console
  const noKey = await call('GET', '/api/ai-assistant/console/system');
  check('console refuses requests without the access key', noKey.status === 401 && noKey.data.code === 'CONSOLE_AUTH_REQUIRED', JSON.stringify(noKey.data));
  const system = await call('GET', '/api/ai-assistant/console/system', { key: true });
  check('console system status works', system.status === 200 && system.data.store && system.data.llm, JSON.stringify(system.data));
  check('system status never echoes the access key', !JSON.stringify(system.data).includes(consoleKey), 'console key leaked');
  const overview = await call('GET', '/api/ai-assistant/console/overview?tenantKey=bajaj-capital-demo&days=7', { key: true });
  check('overview KPIs and charts load', overview.status === 200 && overview.data.kpis && Array.isArray(overview.data.timeseries), JSON.stringify(overview.data));
  const list = await call('GET', '/api/ai-assistant/console/conversations?tenantKey=bajaj-capital-demo&limit=100', { key: true });
  const mine = (list.data.items || []).find((c) => c.externalUserId === `sim:${s}`);
  check('the conversation appears in the inbox', Boolean(mine), JSON.stringify(list.data).slice(0, 300));
  if (mine) {
    const detail = await call('GET', `/api/ai-assistant/console/conversations/${mine.id}`, { key: true });
    check('conversation detail has the full thread', detail.status === 200 && (detail.data.messages || []).length >= 8, `${detail.status} ${(detail.data.messages || []).length}`);
    check('AI messages carry a "why the AI said this" trace', (detail.data.messages || []).some((m) => m.sender === 'ai' && m.trace && m.trace.turnId), 'no traces');
    const take = await call('POST', `/api/ai-assistant/console/conversations/${mine.id}/takeover`, { key: true, body: { agentName: 'Priya' } });
    check('advisor can take over', take.status === 200 && take.data.conversation.status === 'human_takeover', JSON.stringify(take.data));
    const during = await simulate('bajaj-capital-demo', s, 'Hello? is someone there?');
    check('AI stays quiet while an advisor owns the chat', (during.data.replies || []).length === 0 && during.data.handledBy === 'human_pending', JSON.stringify(during.data));
    const reply = await call('POST', `/api/ai-assistant/console/conversations/${mine.id}/reply`, { key: true, body: { text: 'Hi, this is Priya - calling you shortly!', agentName: 'Priya' } });
    check('advisor reply is stored', reply.status === 200 && reply.data.message && reply.data.message.sender === 'agent', JSON.stringify(reply.data));
    const simHistory = await call('GET', `/api/ai-assistant/public/simulator/history?tenantKey=bajaj-capital-demo&sessionId=${s}`);
    check('customer sees the advisor message and the "joined" notice', (simHistory.data.messages || []).some((m) => m.sender === 'agent') && (simHistory.data.messages || []).some((m) => m.type === 'notice'), 'missing agent message/notice');
    const release = await call('POST', `/api/ai-assistant/console/conversations/${mine.id}/release`, { key: true });
    check('advisor can hand the chat back to the AI', release.status === 200 && release.data.conversation.status === 'ai_active', JSON.stringify(release.data));
  }
  const leads = await call('GET', '/api/ai-assistant/console/leads?tenantKey=bajaj-capital-demo', { key: true });
  check('leads pipeline loads with stage counts', leads.status === 200 && Array.isArray(leads.data.items) && leads.data.stageCounts, JSON.stringify(leads.data).slice(0, 300));
  const myLead = (leads.data.items || []).find((l) => mine && l.conversationId === mine.id);
  check('the lead has a score', myLead && myLead.score > 0, JSON.stringify(myLead));
  if (myLead) {
    const updated = await call('PATCH', `/api/ai-assistant/console/leads/${myLead.id}`, { key: true, body: { intentStage: 'converted', notes: 'Started SIP' } });
    check('advisor can move the lead to "converted"', updated.status === 200 && updated.data.lead.intentStage === 'converted', JSON.stringify(updated.data));
  }
  const bookings = await call('GET', '/api/ai-assistant/console/bookings?tenantKey=bajaj-capital-demo', { key: true });
  const myBooking = (bookings.data.items || []).find((b) => mine && b.conversationId === mine.id);
  check('the booking appears in the agenda with its advisor', Boolean(myBooking) && myBooking.advisor && myBooking.advisor.name, JSON.stringify(bookings.data).slice(0, 300));
  if (myBooking) {
    const ics = await call('GET', `/api/ai-assistant/console/bookings/${myBooking.id}/ics`, { key: true });
    check('calendar invite (.ics) downloads', ics.status === 200 && String(ics.headers.get('content-type')).includes('text/calendar') && /BEGIN:VCALENDAR/.test(ics.data), `${ics.status} ${ics.headers.get('content-type')}`);
    const done = await call('PATCH', `/api/ai-assistant/console/bookings/${myBooking.id}`, { key: true, body: { status: 'completed' } });
    check('booking can be marked completed', done.status === 200 && done.data.booking.status === 'completed', JSON.stringify(done.data));
  }
  const advisors = await call('GET', '/api/ai-assistant/console/advisors?tenantKey=bajaj-capital-demo', { key: true });
  check('default advisors exist', advisors.status === 200 && (advisors.data.items || []).length >= 3, JSON.stringify(advisors.data).slice(0, 200));
  const slots = await call('GET', '/api/ai-assistant/console/slots?tenantKey=bajaj-capital-demo&days=5', { key: true });
  check('open slots are listed', slots.status === 200 && (slots.data.slots || []).length > 0, JSON.stringify(slots.data).slice(0, 200));

  // 7. Knowledge base: add -> retrieve -> delete
  const kb = await call('GET', '/api/ai-assistant/console/knowledge?tenantKey=bajaj-capital-demo', { key: true });
  check('built-in knowledge base is loaded', kb.status === 200 && (kb.data.items || []).filter((d) => d.source === 'builtin').length >= 10, `${(kb.data.items || []).length} docs`);
  const created = await call('POST', '/api/ai-assistant/console/knowledge', {
    key: true,
    body: { tenantKey: 'bajaj-capital-demo', title: 'Weekend advisor desk', category: 'Service', content: 'Our advisor desk takes weekend video calls on Saturdays from 10 am to 2 pm IST for working professionals.', tags: ['weekend', 'saturday'] },
  });
  check('a custom knowledge doc can be added', created.status === 200 || created.status === 201, JSON.stringify(created.data));
  const search = await call('POST', '/api/ai-assistant/console/knowledge/search', { key: true, body: { tenantKey: 'bajaj-capital-demo', query: 'can I get a call on saturday weekend' } });
  check('retrieval finds the new doc immediately', (search.data.results || []).some((r) => r.title === 'Weekend advisor desk'), JSON.stringify(search.data).slice(0, 300));
  if (created.data && created.data.item && created.data.item.id) {
    const removed = await call('DELETE', `/api/ai-assistant/console/knowledge/${created.data.item.id}`, { key: true });
    check('custom doc can be deleted', removed.status === 200, JSON.stringify(removed.data));
  }
  const feed = await call('GET', `/api/ai-assistant/console/feed?tenantKey=bajaj-capital-demo&since=${encodeURIComponent(new Date(Date.now() - 3600e3).toISOString())}`, { key: true });
  check('live activity feed works', feed.status === 200 && Array.isArray(feed.data.events), JSON.stringify(feed.data).slice(0, 200));

  // 8. Input validation
  const badTenant = await call('POST', '/api/ai-assistant/public/simulator/message', { body: { tenantKey: 'nope', sessionId: newSessionId(), text: 'hi' } });
  check('unknown tenant is rejected', badTenant.status === 400 || badTenant.status === 404, `${badTenant.status}`);
  const badSession = await call('POST', '/api/ai-assistant/public/simulator/message', { body: { tenantKey: 'assured-rewards', sessionId: 'x', text: 'hi' } });
  check('malformed session id is rejected', badSession.status === 400, `${badSession.status}`);

  // 9. WhatsApp webhook (auto-reply on; no Meta credentials, so delivery is attempted and marked failed)
  {
    const { raw, headers } = signed(waPayload({ waId: allowlistedWaId, text: 'Hi Bajaj Capital' }));
    const hook = await fetch(`${base}/api/webhooks/whatsapp`, { method: 'POST', headers, body: raw });
    check('webhook acknowledges Meta with 200', hook.status === 200, `${hook.status}`);
    await waitAfterWebhook();
    const conv = await whatsappConversation(allowlistedWaId);
    check('allowlisted number can reach the Bajaj demo with its keyword', conv && conv.tenantKey === 'bajaj-capital-demo', JSON.stringify(conv));
    if (conv) {
      const detail = await call('GET', `/api/ai-assistant/console/conversations/${conv.id}`, { key: true });
      check('WhatsApp message gets an AI reply', (detail.data.messages || []).some((m) => m.direction === 'outbound'), JSON.stringify(detail.data.messages));
    }
  }
  {
    const stranger = `9177${Math.floor(10000000 + Math.random() * 89999999)}`;
    const { raw, headers } = signed(waPayload({ waId: stranger, text: 'Hi Bajaj Capital' }));
    await fetch(`${base}/api/webhooks/whatsapp`, { method: 'POST', headers, body: raw });
    await waitAfterWebhook();
    const conv = await whatsappConversation(stranger);
    check('a non-allowlisted number stays on Assured Rewards', conv && conv.tenantKey === 'assured-rewards', JSON.stringify(conv));
  }
  {
    const bsuid = `IN.${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const { raw, headers } = signed(waPayload({ bsuid, text: 'Where is my cashback?', name: 'Username User' }));
    await fetch(`${base}/api/webhooks/whatsapp`, { method: 'POST', headers, body: raw });
    await waitAfterWebhook();
    const conv = await whatsappConversation(bsuid);
    check('a username-only contact (no phone, BSUID) is handled', conv && !conv.contactPhone, JSON.stringify(conv));
  }
  if (appSecret) {
    const forged = `9188${Math.floor(10000000 + Math.random() * 89999999)}`;
    await fetch(`${base}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=deadbeef' },
      body: JSON.stringify(waPayload({ waId: forged, text: 'Hi' })),
    });
    await sleep(800);
    check('a webhook with a bad signature is dropped', !(await whatsappConversation(forged)), 'conversation created despite a bad signature');
  }

  // 10. The strict mock Claude API saw only valid requests
  if (mockStats) {
    const stats = mockStats();
    check('every Claude request was valid for the real API', stats.violations.length === 0, stats.violations.slice(0, 6).join(' ;; '));
    check('the Claude code path was really used', stats.requests > 0, 'no requests reached the mock API');
  }

  const failed = results.filter((r) => !r.ok).length;
  return { passed: results.length - failed, failed, results };
}

module.exports = { runChecks };
