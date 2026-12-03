#!/usr/bin/env node
/* eslint-disable no-console */
'use strict';

/**
 * Seeds clearly-marked SAMPLE data (conversations, leads, bookings) for the AI WhatsApp Concierge
 * console into whatever store getStore() selects (AI_STORE=auto|prisma|memory).
 *
 * Safety: it never touches the database unless you pass --yes-write-to-database.
 *   - AI_STORE=memory: seeds an in-memory store (useful only to validate the seed; nothing persists).
 *     To see sample data in a running server, start it with AI_STORE=memory AI_SEED_DEMO_DATA=true.
 *   - AI_STORE=auto|prisma: refuses unless --yes-write-to-database is given, then writes to the
 *     database in DATABASE_URL. Every row is marked metadata.sample=true and the seed is idempotent.
 *
 * Usage:
 *   AI_STORE=memory node scripts/ai-assistant-seed-demo.js
 *   node scripts/ai-assistant-seed-demo.js --yes-write-to-database [--tenant shahani-group-demo]
 *   Tenants: assured-rewards (Ria), bajaj-capital-demo (Arth), shahani-group-demo (Disha).
 */

const path = require('node:path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') }); // shell variables win (no override)

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};

const usage = () => {
  console.log(
    [
      'Seed SAMPLE data for the AI assistant console.',
      '',
      '  AI_STORE=memory node scripts/ai-assistant-seed-demo.js            # dry run in memory',
      '  node scripts/ai-assistant-seed-demo.js --yes-write-to-database    # write to DATABASE_URL',
      '',
      'Options:',
      '  --tenant <key>             only seed one tenant (assured-rewards | bajaj-capital-demo | shahani-group-demo)',
      '  --yes-write-to-database    allow writing sample rows to the Prisma (PostgreSQL) store',
    ].join('\n'),
  );
};

let usedPrisma = false;

const main = async () => {
  if (has('--help') || has('-h')) {
    usage();
    return 0;
  }
  const allowDatabase = has('--yes-write-to-database');
  const { getStore, getPlatformSettings } = require('../src/aiAssistant/store');
  const mode = getPlatformSettings().store;

  if (mode !== 'memory' && !allowDatabase) {
    console.error(
      [
        `Refusing to run: AI_STORE=${mode} may select the PostgreSQL database (${mode === 'auto' ? 'auto-detected' : 'explicit'}).`,
        'Seeding writes SAMPLE rows. Re-run with --yes-write-to-database if that is really what you want,',
        'or use AI_STORE=memory for a dry run. Nothing was read or written.',
      ].join('\n'),
    );
    return 2;
  }

  const store = await getStore();
  usedPrisma = store.kind === 'prisma';
  if (store.kind === 'prisma' && !allowDatabase) {
    console.error('Refusing to write to the Prisma store without --yes-write-to-database.');
    return 2;
  }
  if (store.kind === 'prisma' && !store.healthy) {
    console.error(`The Prisma store is not healthy: ${store.note}`);
    return 1;
  }

  const { listTenants } = require('../src/aiAssistant/tenants');
  const only = valueOf('--tenant');
  const tenantKeys = listTenants()
    .map((tenant) => tenant.key)
    .filter((key) => !only || key === only);
  if (!tenantKeys.length) {
    console.error(`Unknown tenant "${only}".`);
    return 1;
  }

  const { seed } = require('../src/aiAssistant/services/demoSeed');
  const result = await seed({ store, tenantKeys, now: new Date() });
  console.log(`Seeded SAMPLE data into the ${store.kind} store:`);
  for (const [tenantKey, counts] of Object.entries(result.summary)) {
    console.log(
      `  ${tenantKey}: ${counts.conversations} conversations, ${counts.messages} messages, ${counts.leads} leads, ` +
        `${counts.bookings} bookings (${counts.skippedConversations} already present)`,
    );
  }
  for (const item of result.skipped) console.log(`  skipped ${item.tenantKey}: ${item.reason}`);
  if (store.kind === 'memory') {
    console.log('\nNote: this was the in-memory store, so the data is gone when this script exits.');
    console.log('To demo with sample data, start the API with AI_STORE=memory AI_SEED_DEMO_DATA=true.');
  }
  return 0;
};

main()
  .then(async (code) => {
    if (usedPrisma) {
      try {
        await require('../src/config/prismaClient').$disconnect();
      } catch {
        // already disconnected
      }
    }
    process.exit(code);
  })
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exit(1);
  });
