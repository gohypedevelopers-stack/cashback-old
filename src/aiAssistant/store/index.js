'use strict';

/**
 * Store selection (ARCHITECTURE.md §5).
 *
 *   AI_STORE=memory -> in-memory store
 *   AI_STORE=prisma -> Prisma store (even when unhealthy: requests then fail loudly)
 *   AI_STORE=auto   -> Prisma when the AI tables answer a probe query, otherwise memory (loud warning)
 *
 * `await getStore()` resolves to an initialised singleton; `resetStoreForTests()` drops it.
 * This module also exposes getPlatformSettings(): the platform's view of the §10 env
 * variables (engine config first, env fallback) shared by routes, channels and workers.
 */

const { createMemoryStore } = require('./memoryStore');

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const readAiConfig = () => {
  try {
    const config = require('../config');
    const value = typeof config.getAiConfig === 'function' ? config.getAiConfig() : null;
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
};

const firstDefined = (...values) => values.find((value) => value !== undefined && value !== null && value !== '');

const asBool = (value, fallback) => {
  if (typeof value === 'boolean') return value;
  if (value === undefined || value === null || value === '') return fallback;
  const s = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(s)) return true;
  if (['false', '0', 'no', 'off'].includes(s)) return false;
  return fallback;
};

const asNumber = (value, fallback, { min = -Infinity, max = Infinity } = {}) => {
  const n = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};

const asString = (value, fallback = '') => {
  if (value === undefined || value === null) return fallback;
  const s = String(value).trim();
  return s || fallback;
};

const parseTenantMap = (value) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) return { ...value };
  const raw = asString(value);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [phoneNumberId, tenantKey] of Object.entries(parsed)) {
      if (typeof tenantKey === 'string' && tenantKey.trim()) out[String(phoneNumberId).trim()] = tenantKey.trim();
    }
    return out;
  } catch {
    return {};
  }
};

/** Number of distinct phone numbers in AI_WHATSAPP_DEMO_ALLOWLIST (the numbers themselves never leave this module). */
const countAllowlist = (value) => {
  // Entries are separated by commas, semicolons or new lines (a number may itself contain spaces).
  const list = Array.isArray(value) ? value : String(value || '').split(/[,;\r\n]+/);
  return new Set(list.map((item) => String(item).replace(/\D/g, '')).filter(Boolean)).size;
};

/** Platform settings. Reads the engine config (getAiConfig) first, falling back to process.env. Never cached. */
const getPlatformSettings = () => {
  const cfg = readAiConfig();
  const env = process.env;
  const storeMode = asString(firstDefined(cfg.store, cfg.storeMode, env.AI_STORE), 'auto').toLowerCase();
  return {
    store: ['auto', 'prisma', 'memory'].includes(storeMode) ? storeMode : 'auto',
    seedDemoData: asBool(firstDefined(cfg.seedDemoData, env.AI_SEED_DEMO_DATA), false),
    defaultTenant: asString(firstDefined(cfg.defaultTenant, cfg.defaultTenantKey, env.AI_DEFAULT_TENANT), 'assured-rewards'),
    whatsappAutoReply: asBool(firstDefined(cfg.whatsappAutoReply, cfg.whatsappAutoreply, env.AI_WHATSAPP_AUTOREPLY), false),
    whatsappDefaultTenant: asString(
      firstDefined(cfg.whatsappDefaultTenant, cfg.whatsappDefaultTenantKey, env.AI_WHATSAPP_DEFAULT_TENANT),
      'assured-rewards',
    ),
    whatsappTenantMap: parseTenantMap(firstDefined(cfg.whatsappTenantMap, env.AI_WHATSAPP_TENANT_MAP)),
    whatsappDisplayNumber: asString(firstDefined(cfg.whatsappDisplayNumber, env.AI_WHATSAPP_DISPLAY_NUMBER), '') || null,
    whatsappAppSecret: asString(firstDefined(cfg.whatsappAppSecret, env.WHATSAPP_APP_SECRET), ''),
    // Demo tenants (e.g. bajaj-capital-demo) stay off the public number unless allowed (enforced by the engine's tenant resolver).
    whatsappDemoTenantsAllowed:
      typeof firstDefined(cfg.whatsappAllowDemoTenants, cfg.whatsappDemoTenantsAllowed) === 'boolean'
        ? firstDefined(cfg.whatsappAllowDemoTenants, cfg.whatsappDemoTenantsAllowed)
        : asString(env.AI_WHATSAPP_ALLOW_DEMO_TENANTS).toLowerCase() === 'true',
    whatsappDemoAllowlistCount: countAllowlist(firstDefined(cfg.whatsappDemoAllowlist, env.AI_WHATSAPP_DEMO_ALLOWLIST)),
    consoleAccessKey: asString(firstDefined(cfg.consoleAccessKey, env.AI_CONSOLE_ACCESS_KEY), ''),
    simulatorEnabled: asBool(firstDefined(cfg.simulatorEnabled, env.AI_SIMULATOR_ENABLED), true),
    simulatorRateLimit: Math.floor(asNumber(firstDefined(cfg.simulatorRateLimit, env.AI_SIMULATOR_RATE_LIMIT), 40, { min: 1, max: 100000 })),
    advisorNotifyEmail: asString(firstDefined(cfg.advisorNotifyEmail, env.AI_ADVISOR_NOTIFY_EMAIL), ''),
    remindersEnabled: asBool(firstDefined(cfg.remindersEnabled, env.AI_REMINDERS_ENABLED), true),
    usdInr: asNumber(firstDefined(cfg.usdInr, cfg.usdToInr, env.AI_USD_INR), 88, { min: 0.0001, max: 100000 }),
  };
};

// ---------------------------------------------------------------------------
// Store singleton
// ---------------------------------------------------------------------------

let storePromise = null;

const banner = (lines) => {
  const width = Math.max(...lines.map((line) => line.length)) + 4;
  const bar = '!'.repeat(width);
  return ['', bar, ...lines.map((line) => `! ${line.padEnd(width - 4)} !`), bar, ''].join('\n');
};

const listTenantKeys = () => {
  try {
    const tenants = require('../tenants');
    const list = typeof tenants.listTenants === 'function' ? tenants.listTenants() : [];
    return (list || []).map((tenant) => tenant && tenant.key).filter(Boolean);
  } catch {
    return [];
  }
};

const seedMemoryIfRequested = async (store) => {
  if (!getPlatformSettings().seedDemoData) return;
  try {
    const { seed } = require('../services/demoSeed');
    const tenantKeys = listTenantKeys();
    const result = await seed({ store, tenantKeys, now: new Date() });
    console.log('[AI Store] Seeded SAMPLE demo data into the memory store:', JSON.stringify(result.summary || result));
  } catch (error) {
    console.error('[AI Store] Demo seed failed (continuing with an empty memory store):', error);
  }
};

const createMemory = async (note) => {
  const store = createMemoryStore({ note });
  await store.init();
  await seedMemoryIfRequested(store);
  return store;
};

const selectStore = async () => {
  const { store: mode } = getPlatformSettings();

  if (mode === 'memory') {
    return createMemory('In-memory store (AI_STORE=memory): per process, data resets on restart.');
  }

  let prismaStore = null;
  let reason = null;
  try {
    const { createPrismaStore } = require('./prismaStore');
    prismaStore = createPrismaStore();
    await prismaStore.init();
    if (prismaStore.healthy) {
      console.log(`[AI Store] Using the Prisma store (AI_STORE=${mode}).`);
      return prismaStore;
    }
    reason = prismaStore.note;
  } catch (error) {
    reason = `Prisma store unavailable: ${String((error && error.message) || error).split('\n')[0]}`;
  }

  if (mode === 'prisma') {
    console.error(
      banner([
        'AI ASSISTANT: AI_STORE=prisma but the database check failed.',
        String(reason || 'unknown error').slice(0, 160),
        'AI requests will fail until this is fixed (or set AI_STORE=auto|memory).',
      ]),
    );
    if (prismaStore) return prismaStore;
    const error = new Error(reason || 'Prisma store unavailable');
    error.code = 'STORE_UNAVAILABLE';
    throw error;
  }

  console.warn(
    banner([
      'AI ASSISTANT: falling back to the IN-MEMORY store (AI_STORE=auto).',
      String(reason || 'Database check failed.').slice(0, 160),
      'Conversations, leads and bookings are NOT persisted and are per process',
      '(not shared across PM2 cluster workers). Apply the AI migration to persist.',
    ]),
  );
  return createMemory(`In-memory fallback (AI_STORE=auto): ${String(reason || 'database check failed').slice(0, 200)}`);
};

/** Resolves to the initialised store singleton (shared promise; retried after a failure). */
const getStore = async () => {
  if (!storePromise) {
    storePromise = selectStore().catch((error) => {
      storePromise = null;
      throw error;
    });
  }
  return storePromise;
};

/** Status for /console/system without forcing a store to start. */
const getStoreStatus = async () => {
  try {
    const store = await getStore();
    return { kind: store.kind, healthy: Boolean(store.healthy), note: store.note || null };
  } catch (error) {
    return { kind: getPlatformSettings().store, healthy: false, note: String((error && error.message) || error) };
  }
};

/** Tests only: forget the singleton (next getStore() builds a fresh one). */
const resetStoreForTests = () => {
  storePromise = null;
};

module.exports = {
  getStore,
  getStoreStatus,
  resetStoreForTests,
  getPlatformSettings,
};
