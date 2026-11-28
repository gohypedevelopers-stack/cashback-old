#!/usr/bin/env node
'use strict';

/**
 * End-to-end test of the AI WhatsApp Concierge:   npm run test:ai:e2e
 *
 * Starts, on free local ports:
 *   1. a strict mock of the Anthropic API (rejects anything the real API would reject),
 *   2. the AI demo server with NO API key       -> tests the rules engine,
 *   3. the AI demo server wired to the mock API -> tests the full Claude tool-use code path,
 * then runs every scenario check (tests/aiAssistant/e2e/checks.js) against both servers and stops them.
 *
 * Safe by construction: the servers use scripts/ai-demo-server.js (in-memory store, no .env, no database,
 * no real WhatsApp sends, no real Claude calls).
 */

const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { startMockAnthropic } = require('./mockAnthropic');
const { runChecks } = require('./checks');

const ROOT = path.join(__dirname, '..', '..', '..');
const DEMO_SERVER = path.join(ROOT, 'scripts', 'ai-demo-server.js');
const CONSOLE_KEY = 'e2e-console-key';
const APP_SECRET = 'e2e-app-secret';
const ALLOWLISTED = '919900000001';
const verbose = process.argv.includes('--verbose');

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

function startDemoServer({ port, extraEnv, label }) {
  const env = {
    ...process.env,
    AI_DEMO_ENV_FILE: 'none',
    PORT: String(port),
    AI_SEED_DEMO_DATA: 'false',
    AI_DEMO_SEED_DATA: 'false',
    AI_CONSOLE_ACCESS_KEY: CONSOLE_KEY,
    WHATSAPP_APP_SECRET: APP_SECRET,
    AI_WHATSAPP_AUTOREPLY: 'true',
    AI_WHATSAPP_DEMO_ALLOWLIST: ALLOWLISTED,
    AI_WHATSAPP_ALLOW_DEMO_TENANTS: 'false',
    AI_WHATSAPP_DISPLAY_NUMBER: '',
    AI_SIMULATOR_RATE_LIMIT: '500',
    AI_LOG_LEVEL: 'warn',
    WHATSAPP_GRAPH_VERSION: 'v25.0',
    ANTHROPIC_AUTH_TOKEN: '',
    WHATSAPP_ACCESS_TOKEN: '',
    AI_DEMO_ALLOW_WHATSAPP_SEND: 'false',
    ...extraEnv,
  };
  const child = spawn(process.execPath, [DEMO_SERVER], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  child.label = label;
  child.logs = () => output;
  return child;
}

async function waitForServer(base, child, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) throw new Error(`${child.label} exited early:\n${child.logs()}`);
    try {
      const res = await fetch(`${base}/api/ai-assistant/public/tenants`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${child.label} did not start within ${timeoutMs} ms:\n${child.logs()}`);
}

function printResults(title, outcome) {
  console.log(`\n== ${title}: ${outcome.passed}/${outcome.passed + outcome.failed} checks passed`);
  for (const r of outcome.results) {
    if (!r.ok) console.log(`   FAIL  ${r.name}\n         ${r.detail}`);
    else if (verbose) console.log(`   ok    ${r.name}`);
  }
}

async function main() {
  const children = [];
  const mock = await startMockAnthropic({ port: 0 });
  const openrouterMock = await startMockAnthropic({ port: 0 }); // stands in for https://openrouter.ai/api
  const cleanup = async () => {
    for (const child of children) if (child.exitCode === null) child.kill();
    await mock.close();
    await openrouterMock.close();
  };
  process.on('SIGINT', () => cleanup().then(() => process.exit(130)));

  let failed = 0;
  try {
    const [fallbackPort, claudePort, openrouterPort] = [await freePort(), await freePort(), await freePort()];
    const fallback = startDemoServer({
      port: fallbackPort,
      label: 'rules-engine server',
      // No key; the base URL still points at the mock so nothing can ever reach the real API.
      extraEnv: { ANTHROPIC_API_KEY: '', OPENROUTER_API_KEY: '', ANTHROPIC_BASE_URL: mock.url, OPENROUTER_BASE_URL: mock.url },
    });
    const claude = startDemoServer({
      port: claudePort,
      label: 'Claude-path server',
      extraEnv: { ANTHROPIC_API_KEY: 'sk-ant-e2e-mock-key', OPENROUTER_API_KEY: '', ANTHROPIC_BASE_URL: mock.url, AI_MODEL: 'claude-opus-5-5', AI_EFFORT: 'low', AI_FAST_MODE: 'false' },
    });
    const openrouter = startDemoServer({
      port: openrouterPort,
      label: 'OpenRouter-path server',
      extraEnv: { ANTHROPIC_API_KEY: '', OPENROUTER_API_KEY: 'sk-or-e2e-mock-key', OPENROUTER_BASE_URL: openrouterMock.url, ANTHROPIC_BASE_URL: mock.url, AI_MODEL: 'claude-opus-5-5', AI_EFFORT: 'low', AI_LLM_PROVIDER: '' },
    });
    children.push(fallback, claude, openrouter);
    const fallbackBase = `http://127.0.0.1:${fallbackPort}`;
    const claudeBase = `http://127.0.0.1:${claudePort}`;
    const openrouterBase = `http://127.0.0.1:${openrouterPort}`;
    await Promise.all([waitForServer(fallbackBase, fallback), waitForServer(claudeBase, claude), waitForServer(openrouterBase, openrouter)]);

    const log = verbose ? (line) => console.log(line) : () => {};
    console.log('Running scenario checks against the rules engine (no API key)...');
    const a = await runChecks({ base: fallbackBase, consoleKey: CONSOLE_KEY, expectEngine: 'fallback', appSecret: APP_SECRET, allowlistedWaId: ALLOWLISTED, log });
    printResults('Rules engine', a);
    console.log('\nRunning scenario checks through the Claude tool-use path (strict mock API)...');
    const b = await runChecks({ base: claudeBase, consoleKey: CONSOLE_KEY, expectEngine: 'claude', appSecret: APP_SECRET, allowlistedWaId: ALLOWLISTED, mockStats: mock.stats, log });
    printResults('Claude path', b);
    const stats = mock.stats();
    console.log(`\nMock Anthropic API: ${stats.requests} requests, ${stats.violations.length} contract violations`);

    console.log('\nRunning scenario checks through OpenRouter (strict mock of its Anthropic-compatible API)...');
    const directRequestsBefore = mock.stats().requests;
    const c = await runChecks({ base: openrouterBase, consoleKey: CONSOLE_KEY, expectEngine: 'claude', appSecret: APP_SECRET, allowlistedWaId: ALLOWLISTED, mockStats: openrouterMock.stats, log });
    const orRequests = openrouterMock.stats().all;
    const wire = [
      ['every request uses Bearer auth (no x-api-key)', orRequests.length > 0 && orRequests.every((r) => r.auth === 'bearer')],
      ['every request names the OpenRouter model anthropic/claude-opus-5.5', orRequests.every((r) => r.model === 'anthropic/claude-opus-5.5')],
      ['every request pins the Anthropic provider', orRequests.every((r) => r.provider && r.provider.order && r.provider.order[0] === 'anthropic')],
      ['no Anthropic-only beta extras are sent', orRequests.every((r) => !r.hasFallbacks && !r.beta)],
      ['nothing was sent to the direct Anthropic endpoint', mock.stats().requests === directRequestsBefore],
    ];
    for (const [name, ok] of wire) c.results.push({ name: `OpenRouter wire: ${name}`, ok, detail: ok ? '' : JSON.stringify(orRequests.slice(0, 2)) });
    c.failed = c.results.filter((r) => !r.ok).length;
    c.passed = c.results.length - c.failed;
    printResults('OpenRouter path', c);
    failed = a.failed + b.failed + c.failed;
    if (failed && verbose) {
      for (const child of children) console.log(`\n---- ${child.label} log ----\n${child.logs().slice(-4000)}`);
    }
  } finally {
    await cleanup();
  }
  console.log(failed ? `\nE2E FAILED: ${failed} check(s) failed (re-run with --verbose for details)` : '\nE2E PASSED');
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error('E2E run crashed:', error);
  process.exit(2);
});
