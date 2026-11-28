#!/usr/bin/env node
'use strict';

/**
 * One-way REAL WhatsApp test — no tunnel and no change to Meta's webhook.
 *
 * You type the customer's message here; the local demo server (`npm run ai:demo` with
 * AI_DEMO_ALLOW_WHATSAPP_SEND=true) answers it exactly as it would a real WhatsApp message and SENDS the
 * reply to your phone's WhatsApp (real buttons, slot lists, booking cards). Whatever you type on the phone
 * still goes to production (Meta's webhook), so continue the conversation from this command.
 *
 *   npm run ai:wa-send -- --to 919812345678 --chat           interactive: keep typing, /tap 1, /quit
 *   npm run ai:wa-send -- --to 919812345678 "Hi"             one message
 *   npm run ai:wa-send -- --to 919812345678 --tap 1          tap option 1 of the last buttons/list
 *
 * WhatsApp rule: replies reach you only if YOUR phone sent any message to the business number in the
 * last 24 hours. Send "Hi" from your phone first.
 */

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const readline = require('node:readline');

const ROOT = path.join(__dirname, '..');
const envFile = path.join(ROOT, '.env.ai-demo');
if (fs.existsSync(envFile)) require('dotenv').config({ path: envFile, override: false });

// ---- arguments ---------------------------------------------------------------
const argv = process.argv.slice(2);
const opts = { to: process.env.AI_WA_TEST_TO || '', name: 'WhatsApp Tester', tap: null, chat: false, text: [] };
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  if (a === '--to') opts.to = argv[++i] || '';
  else if (a === '--name') opts.name = argv[++i] || opts.name;
  else if (a === '--tap') opts.tap = Number(argv[++i]);
  else if (a === '--chat') opts.chat = true;
  else opts.text.push(a);
}
const to = String(opts.to).replace(/\D/g, '');
if (!/^\d{11,15}$/.test(to)) {
  console.log('Usage: npm run ai:wa-send -- --to 919812345678 --chat   (your WhatsApp number with country code)');
  process.exit(1);
}

const PORT = Number(process.env.PORT || 5000);
const BASE = `http://127.0.0.1:${PORT}`;
const CONSOLE_KEY = process.env.AI_CONSOLE_ACCESS_KEY || '';
const APP_SECRET = process.env.WHATSAPP_APP_SECRET || '';
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || 'local-test';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const api = async (p) => {
  const res = await fetch(`${BASE}/api/ai-assistant${p}`, { headers: { 'X-AI-Console-Key': CONSOLE_KEY } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${p} -> HTTP ${res.status} ${data.message || ''}`);
  return data;
};

const HINTS = {
  131047: 'Outside the 24-hour window: send any message (e.g. "Hi") from your phone to the business number, then try again.',
  131026: 'WhatsApp could not deliver to this number (not on WhatsApp, or an old app version).',
  131030: 'Recipient is not in the allowed list of a TEST number (add it in Meta → WhatsApp → API Setup).',
  190: 'The access token is invalid or expired: generate a new WHATSAPP_ACCESS_TOKEN.',
  131056: 'Too many messages to this number too fast: wait a minute.',
};

async function postWebhook(message) {
  const payload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'local-test',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: process.env.AI_WHATSAPP_DISPLAY_NUMBER || '', phone_number_id: PHONE_NUMBER_ID },
              contacts: [{ profile: { name: opts.name }, wa_id: to }],
              messages: [{ from: to, id: `wamid.LOCALTEST.${crypto.randomBytes(8).toString('hex')}`, timestamp: String(Math.floor(Date.now() / 1000)), ...message }],
            },
          },
        ],
      },
    ],
  };
  const raw = JSON.stringify(payload);
  const headers = { 'Content-Type': 'application/json' };
  if (APP_SECRET) headers['X-Hub-Signature-256'] = `sha256=${crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`;
  const res = await fetch(`${BASE}/api/webhooks/whatsapp`, { method: 'POST', headers, body: raw });
  if (res.status !== 200) throw new Error(`webhook answered HTTP ${res.status}`);
}

async function findConversation() {
  const list = await api(`/console/conversations?channel=whatsapp&search=${to}&limit=10`);
  return (list.items || []).find((c) => String(c.externalUserId) === to) || null;
}

function optionsOf(message) {
  const payload = (message && message.payload) || {};
  if (payload.list) return payload.list.sections.flatMap((s) => s.rows).map((r) => ({ kind: 'list', ...r }));
  if (payload.buttons) return payload.buttons.map((b) => ({ kind: 'button', ...b }));
  return [];
}

let lastOptions = [];

function printReply(m) {
  const status = m.deliveryStatus === 'sent' ? '✔ sent to WhatsApp' : m.deliveryStatus === 'failed' ? '✖ NOT delivered' : `· ${m.deliveryStatus || 'pending'}`;
  console.log(`\n  ${m.sender === 'agent' ? 'Advisor' : 'AI'} [${m.type}]  ${status}`);
  for (const line of String(m.text || '').split('\n')) console.log(`    ${line}`);
  const options = optionsOf(m);
  if (options.length) {
    lastOptions = options;
    options.forEach((o, i) => console.log(`      ${i + 1}) ${o.title}${o.description ? `  — ${o.description}` : ''}`));
    console.log('      (tap one with:  /tap <number>)');
  }
  const err = m.payload && m.payload.deliveryError;
  if (m.deliveryStatus === 'failed' && err) {
    console.log(`    Reason: ${err.message}${err.code ? ` (code ${err.code})` : ''}`);
    if (HINTS[err.code]) console.log(`    → ${HINTS[err.code]}`);
  }
}

async function sendAndShow(message, label, { echo = true } = {}) {
  const before = new Date(Date.now() - 1000).toISOString();
  await postWebhook(message);
  if (echo) console.log(`\nyou> ${label}`); // in --chat mode the terminal already shows what was typed
  let conversation = null;
  const started = Date.now();
  const seen = new Set();
  let lastNew = 0;
  while (Date.now() - started < 120000) {
    await sleep(700);
    conversation = conversation || (await findConversation());
    if (!conversation) continue;
    const { messages } = await api(`/console/conversations/${conversation.id}/messages?after=${encodeURIComponent(before)}`);
    const outbound = (messages || []).filter((m) => m.direction === 'outbound' && m.type !== 'notice' && m.deliveryStatus !== 'pending');
    for (const m of outbound) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      printReply(m);
      lastNew = Date.now();
    }
    if (seen.size && Date.now() - lastNew > 2500) break; // all replies of this turn are in
  }
  if (!seen.size) {
    const detail = conversation ? await api(`/console/conversations/${conversation.id}`) : null;
    const status = detail && detail.conversation && detail.conversation.status;
    if (status === 'human_takeover') console.log('  (an advisor has taken over this chat in the console, so the AI stays quiet)');
    else console.log('  (no reply yet — check the `npm run ai:demo` terminal for errors)');
  }
}

async function tap(n) {
  if (!lastOptions.length) {
    const conversation = await findConversation();
    if (conversation) {
      const { messages } = await api(`/console/conversations/${conversation.id}/messages`);
      const last = [...(messages || [])].reverse().find((m) => m.direction === 'outbound' && optionsOf(m).length);
      lastOptions = optionsOf(last);
    }
  }
  const option = lastOptions[n - 1];
  if (!option) {
    console.log(`  No option ${n}. ${lastOptions.length ? `Choose 1-${lastOptions.length}.` : 'The last reply had no buttons or list.'}`);
    return;
  }
  const interactive =
    option.kind === 'list'
      ? { type: 'list_reply', list_reply: { id: option.id, title: option.title, ...(option.description ? { description: option.description } : {}) } }
      : { type: 'button_reply', button_reply: { id: option.id, title: option.title } };
  await sendAndShow({ type: 'interactive', interactive }, `[tapped] ${option.title}`);
}

async function main() {
  try {
    const system = await api('/console/system');
    const wa = system.whatsapp || {};
    if (!wa.autoReply) console.log('Warning: AI_WHATSAPP_AUTOREPLY is not true in .env.ai-demo — the AI will not answer.');
    if (process.env.AI_DEMO_ALLOW_WHATSAPP_SEND !== 'true') console.log('Warning: AI_DEMO_ALLOW_WHATSAPP_SEND is not true — replies will NOT be sent to WhatsApp.');
    console.log(`Talking to the local assistant as +${to} · replies go to that number's WhatsApp · engine: ${system.llm && system.llm.configured ? system.llm.model : 'rules engine'}`);
  } catch (error) {
    console.log(`Cannot reach the demo server on ${BASE} (${error.message}). Start it with: npm run ai:demo`);
    process.exit(1);
  }

  if (opts.tap) {
    await tap(opts.tap);
    return;
  }
  if (opts.text.length) {
    await sendAndShow({ type: 'text', text: { body: opts.text.join(' ') } }, opts.text.join(' '));
    if (!opts.chat) return;
  }
  if (!opts.chat && !opts.text.length) opts.chat = true;

  console.log('\nType a message and press Enter.  /tap <n> taps an option · /quit exits');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'you> ' });
  rl.prompt();
  for await (const line of rl) {
    const input = line.trim();
    if (input === '/quit' || input === '/exit') break;
    if (/^\/tap\s+\d+$/.test(input)) await tap(Number(input.split(/\s+/)[1]));
    else if (input) await sendAndShow({ type: 'text', text: { body: input } }, input, { echo: false });
    rl.prompt();
  }
  rl.close();
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error('Error:', error.message);
    process.exit(1);
  },
);
