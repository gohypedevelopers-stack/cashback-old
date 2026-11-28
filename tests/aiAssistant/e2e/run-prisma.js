#!/usr/bin/env node
'use strict';

/**
 * Prisma-store test on a THROWAWAY in-memory PostgreSQL (PGlite):   npm run test:ai:prisma
 *
 * 1. starts PGlite (real PostgreSQL compiled to WebAssembly) on 127.0.0.1:54329 — nothing on disk,
 * 2. applies every migration in prisma/migrations (including 20261128120000_ai_whatsapp_assistant),
 * 3. seeds the sample data through the Prisma store,
 * 4. runs the full scenario checks against the demo server in Prisma mode.
 *
 * Every database client gets DATABASE_URL pointing at :54329, and `prisma migrate status` must report
 * that address before anything is written. Your real database is never contacted.
 */

const path = require('node:path');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { runChecks } = require('./checks');

const ROOT = path.join(__dirname, '..', '..', '..');
const PRISMA_CLI = path.join(ROOT, 'node_modules', 'prisma', 'build', 'index.js');
const DEMO_SERVER = path.join(ROOT, 'scripts', 'ai-demo-server.js');
const PG_PORT = 54329;
// pgbouncer=true: PGlite multiplexes one Postgres session, so avoid named prepared statements.
const DB_URL = `postgresql://postgres:postgres@127.0.0.1:${PG_PORT}/postgres?sslmode=disable&pgbouncer=true&connection_limit=3`;
const CONSOLE_KEY = 'e2e-console-key';
const APP_SECRET = 'e2e-app-secret';

const run = (args, { env = {}, label } = {}) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env, DATABASE_URL: DB_URL, PRISMA_HIDE_UPDATE_MESSAGE: '1' } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, out, label }));
  });

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

async function main() {
  let PGlite;
  let PGLiteSocketServer;
  try {
    ({ PGlite } = await import('@electric-sql/pglite'));
    ({ PGLiteSocketServer } = await import('@electric-sql/pglite-socket'));
  } catch {
    console.log('PGlite is not installed. Run:  npm install -D @electric-sql/pglite @electric-sql/pglite-socket');
    process.exit(1);
  }

  const db = await PGlite.create();
  const pg = new PGLiteSocketServer({ db, port: PG_PORT, host: '127.0.0.1', maxConnections: 10 });
  try {
    await pg.start();
  } catch (error) {
    console.error(`Could not start the throwaway PostgreSQL on port ${PG_PORT}: ${error.message}`);
    process.exit(1);
  }
  let server = null;
  let exitCode = 1;
  try {
    // Guard: Prisma must be talking to the throwaway database before anything is written.
    const status = await run([PRISMA_CLI, 'migrate', 'status', '--schema', 'prisma/schema.prisma']);
    if (!status.out.includes(`127.0.0.1:${PG_PORT}`)) {
      throw new Error(`Refusing to continue: prisma did not target the throwaway database.\n${status.out}`);
    }
    const deploy = await run([PRISMA_CLI, 'migrate', 'deploy', '--schema', 'prisma/schema.prisma']);
    if (deploy.code !== 0 || !/successfully applied/i.test(deploy.out)) throw new Error(`migrate deploy failed:\n${deploy.out}`);
    console.log('1/3  All migrations applied to a fresh PostgreSQL.');

    const seed = await run(
      [
        '-e',
        `if (!/127\\.0\\.0\\.1:${PG_PORT}\\//.test(process.env.DATABASE_URL || '')) { console.error('REFUSING'); process.exit(9); }
         process.argv.splice(1, 0, 'seed'); process.argv.push('--yes-write-to-database');
         require(${JSON.stringify(path.join(ROOT, 'scripts', 'ai-assistant-seed-demo.js'))});`,
      ],
      { env: { AI_STORE: 'prisma' } },
    );
    if (!/Seeded SAMPLE data/.test(seed.out)) throw new Error(`seeding failed:\n${seed.out}`);
    console.log(`2/3  ${seed.out.split('\n').filter((l) => /conversations/.test(l)).map((l) => l.trim()).join(' | ')}`);

    const port = await freePort();
    server = spawn(process.execPath, [DEMO_SERVER], {
      cwd: ROOT,
      env: {
        ...process.env,
        AI_DEMO_ENV_FILE: 'none',
        AI_DEMO_TEST_DATABASE_URL: DB_URL,
        PORT: String(port),
        AI_SEED_DEMO_DATA: 'false',
    AI_DEMO_SEED_DATA: 'false',
        AI_CONSOLE_ACCESS_KEY: CONSOLE_KEY,
        WHATSAPP_APP_SECRET: APP_SECRET,
        AI_WHATSAPP_AUTOREPLY: 'true',
        AI_WHATSAPP_DEMO_ALLOWLIST: '919900000001',
        AI_WHATSAPP_ALLOW_DEMO_TENANTS: 'false',
        AI_SIMULATOR_RATE_LIMIT: '500',
        AI_LOG_LEVEL: 'warn',
        ANTHROPIC_API_KEY: '',
        ANTHROPIC_AUTH_TOKEN: '',
        OPENROUTER_API_KEY: '',
        WHATSAPP_ACCESS_TOKEN: '',
        AI_DEMO_ALLOW_WHATSAPP_SEND: 'false',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    server.stdout.on('data', (d) => (logs += d));
    server.stderr.on('data', (d) => (logs += d));
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 100; i += 1) {
      if (server.exitCode !== null) throw new Error(`demo server exited:\n${logs}`);
      try {
        if ((await fetch(`${base}/api/ai-assistant/public/tenants`)).ok) break;
      } catch {
        // starting
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    const outcome = await runChecks({ base, consoleKey: CONSOLE_KEY, expectEngine: 'fallback', appSecret: APP_SECRET });
    console.log(`3/3  Scenario checks on the Prisma store: ${outcome.passed}/${outcome.passed + outcome.failed} passed`);
    for (const r of outcome.results) if (!r.ok) console.log(`     FAIL  ${r.name}\n           ${r.detail}`);
    if (/P20\d\d|PrismaClient|Invalid `prisma/i.test(logs)) console.log(`\nServer log mentions Prisma errors:\n${logs.slice(-3000)}`);
    exitCode = outcome.failed ? 1 : 0;
  } catch (error) {
    console.error(error.message);
  } finally {
    if (server && server.exitCode === null) server.kill();
    await pg.stop().catch(() => {});
    await db.close().catch(() => {});
  }
  console.log(exitCode ? '\nPRISMA TEST FAILED' : '\nPRISMA TEST PASSED (throwaway database discarded)');
  process.exit(exitCode);
}

main();
