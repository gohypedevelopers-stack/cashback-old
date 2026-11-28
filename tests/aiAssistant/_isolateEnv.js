'use strict';

/**
 * Loaded before every AI test file (`npm run test:ai` uses `node --test --require` with this file).
 *
 * Prisma Client silently copies the backend .env into process.env the first time it is required
 * (it fills only variables that are still undefined). Without this file a test could therefore pick
 * up the real OPENROUTER_API_KEY / WhatsApp token / database URL and make real, billed calls.
 * Pre-defining every .env key as empty, and blanking LLM keys that may live in the user's shell,
 * keeps every test hermetic. Tests that need a key set it themselves.
 */

const fs = require('node:fs');
const path = require('node:path');

const envPath = path.join(__dirname, '..', '..', '.env');
if (fs.existsSync(envPath)) {
  const { parse } = require('dotenv');
  for (const key of Object.keys(parse(fs.readFileSync(envPath)))) {
    if (process.env[key] === undefined) process.env[key] = '';
  }
}

for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'OPENROUTER_API_KEY', 'OPENROUTER_BASE_URL', 'AI_LLM_PROVIDER', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_APP_SECRET']) {
  process.env[key] = '';
}
// Never a real database in tests.
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/unreachable';
process.env.AI_TEST_ISOLATED = '1';
