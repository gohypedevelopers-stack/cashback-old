#!/usr/bin/env node
'use strict';

/**
 * Standalone, database-free server for the AI WhatsApp Concierge — for local testing and laptop demos.
 *
 *   npm run ai:demo                     (from cashback backend/cashback)
 *
 * What it does
 * - Serves ONLY the AI assistant API (/api/ai-assistant/*) and the WhatsApp webhook route.
 * - Uses the in-memory store, pre-filled with clearly-marked SAMPLE conversations, leads and bookings
 *   (AI_SEED_DEMO_DATA=false for an empty start). Everything resets when you stop the server.
 *
 * What it never does
 * - It never reads .env (that file points at the real database) and never connects to any database.
 * - It never starts the RBL payout or bulk-export workers.
 * - It never sends real WhatsApp messages (unless AI_DEMO_ALLOW_WHATSAPP_SEND=true).
 *
 * Settings come from .env.ai-demo in this folder (copy .env.ai-demo.example) or from the shell:
 *   ANTHROPIC_API_KEY      Claude key; leave empty to test the built-in rules engine
 *   OPENROUTER_API_KEY     alternative: reach Claude through OpenRouter (used when ANTHROPIC_API_KEY is empty)
 *   AI_CONSOLE_ACCESS_KEY  key for the advisor console (a random one is generated and printed if empty)
 *   PORT                   default 5000 (the frontend's .env.development.local points there)
 */

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');

// ---- 1. settings -------------------------------------------------------------
// .env.ai-demo when it exists; otherwise ONLY the AI / LLM / WhatsApp lines of the normal .env
// (never its database or other settings). Shell variables always win.
const dotenv = require('dotenv');
const envChoice = process.env.AI_DEMO_ENV_FILE;
const demoFile = envChoice === 'none' ? null : path.join(ROOT, envChoice || '.env.ai-demo');
let settingsSource = 'shell only';
if (demoFile && fs.existsSync(demoFile)) {
  dotenv.config({ path: demoFile, override: false });
  settingsSource = path.basename(demoFile);
} else if (envChoice !== 'none' && fs.existsSync(path.join(ROOT, '.env'))) {
  const parsed = dotenv.parse(fs.readFileSync(path.join(ROOT, '.env')));
  for (const [key, value] of Object.entries(parsed)) {
    if (/^(AI_|OPENROUTER_|ANTHROPIC_|WHATSAPP_)/.test(key) && process.env[key] === undefined) process.env[key] = value;
  }
  settingsSource = '.env (AI and WhatsApp lines only)';
}

// ---- 2. safety ---------------------------------------------------------------
// Test-only escape hatch: the Prisma e2e test may point at the throwaway in-memory PostgreSQL on :54329.
const testDatabaseUrl = process.env.AI_DEMO_TEST_DATABASE_URL || '';
if (testDatabaseUrl && !/^postgresql:\/\/[^@]+@127\.0\.0\.1:54329\//.test(testDatabaseUrl)) {
  console.error('AI_DEMO_TEST_DATABASE_URL may only point at the throwaway test database on 127.0.0.1:54329.');
  process.exit(1);
}
process.env.DATABASE_URL = testDatabaseUrl || 'postgresql://ai-demo:ai-demo@127.0.0.1:1/no_database?connect_timeout=1';
process.env.AI_STORE = testDatabaseUrl ? 'prisma' : 'memory';
if (process.env.AI_DEMO_ALLOW_WHATSAPP_SEND !== 'true') process.env.WHATSAPP_ACCESS_TOKEN = '';
for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'RBL_CLIENT_ID', 'RBL_CLIENT_SECRET']) process.env[key] = '';
// Sample data for the demo dashboards: AI_DEMO_SEED_DATA=false for an empty start. (The production
// setting AI_SEED_DEMO_DATA in .env is ignored here, so the same .env can keep it false.)
process.env.AI_SEED_DEMO_DATA = process.env.AI_DEMO_SEED_DATA || (settingsSource === path.basename(demoFile || '') && process.env.AI_SEED_DEMO_DATA) || 'true';
// Admin logins are signed with the real JWT_SECRET; here the console uses its access key instead.
process.env.JWT_SECRET = crypto.randomBytes(24).toString('hex');
let generatedKey = false;
if (!process.env.AI_CONSOLE_ACCESS_KEY) {
  process.env.AI_CONSOLE_ACCESS_KEY = `demo-${crypto.randomBytes(4).toString('hex')}`;
  generatedKey = true;
}
const PORT = Number(process.env.PORT || 5000);
const HOST = process.env.AI_DEMO_HOST || '127.0.0.1';

// Prisma Client silently copies .env into process.env the first time it is loaded (it fills only
// variables that are still undefined). Define every remaining .env key as empty, so nothing from .env
// reaches this server except the settings chosen above — no stray API key, token or password.
if (fs.existsSync(path.join(ROOT, '.env'))) {
  for (const key of Object.keys(dotenv.parse(fs.readFileSync(path.join(ROOT, '.env'))))) {
    if (process.env[key] === undefined) process.env[key] = '';
  }
}

// ---- 3. server ---------------------------------------------------------------
const express = require('express');
const ai = require('../src/aiAssistant');
const whatsappWebhookRoutes = require('../src/routes/whatsappWebhookRoutes');

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  // The dev frontend (http://localhost:3000) calls this server directly.
  if (req.headers.origin) {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-AI-Console-Key');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
});
app.use(
  express.json({
    verify: (req, res, buf) => {
      if (req.originalUrl && req.originalUrl.startsWith('/api/webhooks/whatsapp')) req.rawBody = Buffer.from(buf);
    },
  }),
);
app.use('/api/webhooks/whatsapp', whatsappWebhookRoutes);
app.use('/api/ai-assistant', ai.aiAssistantRouter);
app.get('/', (req, res) => res.type('text').send('AI WhatsApp Concierge demo server is running. API: /api/ai-assistant'));
app.use((err, req, res, next) => {
  console.error('[ai-demo] unhandled error', err);
  res.status(err.status || 500).json({ message: err.message || 'Internal error', code: 'SERVER_ERROR' });
});

try {
  ai.startAiAssistantWorkers();
} catch (error) {
  console.error('[ai-demo] could not start workers:', error.message);
}

const server = app.listen(PORT, HOST, () => {
  const info = require('../src/aiAssistant/llm/claudeClient').getModelInfo();
  const engine = info.configured
    ? `Claude ${info.model}${info.provider === 'openrouter' ? ' via OpenRouter' : ''}`
    : 'Rules engine (no ANTHROPIC_API_KEY or OPENROUTER_API_KEY set)';
  const waSend = process.env.AI_DEMO_ALLOW_WHATSAPP_SEND === 'true' && Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
  const waAutoReply = String(process.env.AI_WHATSAPP_AUTOREPLY || '').toLowerCase() === 'true';
  const whatsapp = waSend
    ? `sending ON · auto-reply ${waAutoReply ? 'ON' : 'OFF (set AI_WHATSAPP_AUTOREPLY=true)'} · signature check ${process.env.WHATSAPP_APP_SECRET ? 'ON' : 'OFF (set WHATSAPP_APP_SECRET)'} · webhook http://${HOST}:${PORT}/api/webhooks/whatsapp`
    : 'off (simulator only) - see .env.ai-demo.example to test real WhatsApp';
  const lines = [
    '',
    '  AI WhatsApp Concierge — local demo server',
    `  API          http://${HOST}:${PORT}/api/ai-assistant`,
    `  Settings     ${settingsSource}`,
    `  Engine       ${engine}`,
    `  WhatsApp     ${whatsapp}`,
    `  Data         ${testDatabaseUrl ? 'TEST PostgreSQL on :54329' : `in-memory${process.env.AI_SEED_DEMO_DATA === 'true' ? ' + sample data' : ''} (resets on restart)`}`,
    `  Console key  ${process.env.AI_CONSOLE_ACCESS_KEY}${generatedKey ? '   (generated; set AI_CONSOLE_ACCESS_KEY to fix it)' : ''}`,
    '',
    '  Next: in the project root run `npm run dev`, then open',
    '    http://localhost:3000/ai-assistant           pitch page + live WhatsApp simulator',
    '    http://localhost:3000/ai-assistant/console   advisor console (enter the console key)',
    '',
  ];
  console.log(lines.join('\n'));
});
server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[ai-demo] Port ${PORT} is busy. Stop the other server (or set PORT=5001 and point the frontend at it).`);
  } else {
    console.error('[ai-demo] server error:', error);
  }
  process.exit(1);
});

const stop = () => server.close(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
