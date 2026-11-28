'use strict';

/**
 * AI assistant configuration (ARCHITECTURE §10).
 *
 * getAiConfig() re-reads process.env on every call so tests and the console can
 * change settings without a restart. The returned object is a fresh plain object:
 * both a flat form (cfg.model, cfg.whatsappAutoReply, ...) and grouped views
 * (cfg.llm, cfg.whatsapp, cfg.simulator, ...) are provided for convenience.
 */

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const STORE_KINDS = ['auto', 'prisma', 'memory'];
const LOG_LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };

function readEnv(name) {
  const value = process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

function parseBool(raw, fallback) {
  if (raw === '' || raw == null) return fallback;
  if (/^(1|true|yes|on|y)$/i.test(raw)) return true;
  if (/^(0|false|no|off|n)$/i.test(raw)) return false;
  return fallback;
}

function parseIntInRange(raw, fallback, min, max) {
  if (raw === '' || raw == null) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function parseNumber(raw, fallback, min, max) {
  if (raw === '' || raw == null) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function parseJsonObject(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v.trim()) out[String(k).trim()] = v.trim();
      }
      return out;
    }
  } catch (_) {
    /* ignore malformed JSON */
  }
  return {};
}

/** "+91 98765 43210, 9123456789" -> ["9876543210", "9123456789"] (last 10 digits, deduped) */
function parsePhoneList(raw) {
  if (!raw) return [];
  const out = new Set();
  for (const part of String(raw).split(/[,;\n]+/)) {
    const digits = part.replace(/\D+/g, '');
    if (digits.length >= 10) out.add(digits.slice(-10));
  }
  return Array.from(out);
}

function maskId(value) {
  const s = String(value || '');
  if (!s) return null;
  if (s.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, s.length - 4))}${s.slice(-4)}`;
}

function getAiConfig() {
  const apiKey = readEnv('ANTHROPIC_API_KEY') || null;
  // Claude can be reached directly (ANTHROPIC_API_KEY) or through OpenRouter's Anthropic-compatible
  // Messages endpoint (OPENROUTER_API_KEY). AI_LLM_PROVIDER forces one; otherwise a direct key wins.
  const openrouterApiKey = readEnv('OPENROUTER_API_KEY') || null;
  const providerRaw = readEnv('AI_LLM_PROVIDER').toLowerCase();
  const llmProvider =
    providerRaw === 'anthropic' || providerRaw === 'openrouter' ? providerRaw : !apiKey && openrouterApiKey ? 'openrouter' : 'anthropic';
  const llmKey = llmProvider === 'openrouter' ? openrouterApiKey : apiKey;
  const openrouterBaseUrl = (readEnv('OPENROUTER_BASE_URL') || 'https://openrouter.ai/api').replace(/\/+$/, '');
  // Keep every request of a turn on one upstream provider (Anthropic by default): thinking blocks are
  // replayed between tool calls, and data stays with Anthropic. "any" = let OpenRouter route freely.
  const providerOrderRaw = readEnv('OPENROUTER_PROVIDER_ORDER');
  const openrouterProviderOrder =
    providerOrderRaw.toLowerCase() === 'any'
      ? []
      : (providerOrderRaw || 'anthropic')
          .split(',')
          .map((p) => p.trim().toLowerCase())
          .filter(Boolean);
  const openrouterAllowFallbacks = parseBool(readEnv('OPENROUTER_ALLOW_FALLBACKS'), false);
  const model = readEnv('AI_MODEL') || 'claude-opus-5-5';
  const effortRaw = readEnv('AI_EFFORT').toLowerCase();
  const effort = EFFORTS.includes(effortRaw) ? effortRaw : 'low';
  const fastMode = parseBool(readEnv('AI_FAST_MODE'), false);
  const maxToolIterations = parseIntInRange(readEnv('AI_MAX_TOOL_ITERATIONS'), 6, 1, 12);
  const requestTimeoutMs = parseIntInRange(readEnv('AI_REQUEST_TIMEOUT_MS'), 45000, 2000, 600000);
  const historyMessages = parseIntInRange(readEnv('AI_HISTORY_MESSAGES'), 20, 2, 100);
  const storeRaw = readEnv('AI_STORE').toLowerCase();
  const store = STORE_KINDS.includes(storeRaw) ? storeRaw : 'auto';
  const defaultTenant = readEnv('AI_DEFAULT_TENANT') || 'assured-rewards';

  const whatsappAutoReply = parseBool(readEnv('AI_WHATSAPP_AUTOREPLY'), false);
  const whatsappDefaultTenant = readEnv('AI_WHATSAPP_DEFAULT_TENANT') || 'assured-rewards';
  const whatsappTenantMap = parseJsonObject(readEnv('AI_WHATSAPP_TENANT_MAP'));
  const whatsappDisplayNumber = readEnv('AI_WHATSAPP_DISPLAY_NUMBER') || null;
  const whatsappAppSecret = readEnv('WHATSAPP_APP_SECRET') || null;
  const whatsappPhoneNumberId = readEnv('WHATSAPP_PHONE_NUMBER_ID') || null;
  const whatsappAccessToken = readEnv('WHATSAPP_ACCESS_TOKEN') || null;
  // v21.0 is removed on 21 Jan 2027; v25.0 is supported until 29 Jul 2028 (docs/ai-whatsapp-assistant/RESEARCH.md §2.1).
  const whatsappGraphVersion = readEnv('WHATSAPP_GRAPH_VERSION') || 'v25.0';
  const whatsappVerifyToken = readEnv('WHATSAPP_WEBHOOK_VERIFY_TOKEN') || null;
  // Demo tenants (isDemo: true) are reachable on WhatsApp only for allowlisted numbers,
  // or for everyone when AI_WHATSAPP_ALLOW_DEMO_TENANTS is exactly "true".
  const whatsappDemoAllowlist = parsePhoneList(readEnv('AI_WHATSAPP_DEMO_ALLOWLIST'));
  const whatsappAllowDemoTenants = readEnv('AI_WHATSAPP_ALLOW_DEMO_TENANTS') === 'true';

  const consoleAccessKey = readEnv('AI_CONSOLE_ACCESS_KEY') || null;
  const simulatorEnabled = parseBool(readEnv('AI_SIMULATOR_ENABLED'), true);
  const simulatorRateLimit = parseIntInRange(readEnv('AI_SIMULATOR_RATE_LIMIT'), 40, 1, 10000);
  const advisorNotifyEmail = readEnv('AI_ADVISOR_NOTIFY_EMAIL') || null;
  const remindersEnabled = parseBool(readEnv('AI_REMINDERS_ENABLED'), true);
  const usdInr = parseNumber(readEnv('AI_USD_INR'), 88, 1, 1000);
  const seedDemoData = parseBool(readEnv('AI_SEED_DEMO_DATA'), false);
  const publicAppUrl = readEnv('PUBLIC_APP_URL') || null;
  const logLevelRaw = readEnv('AI_LOG_LEVEL').toLowerCase();
  const logLevel = Object.prototype.hasOwnProperty.call(LOG_LEVELS, logLevelRaw) ? logLevelRaw : 'info';

  return {
    // Flat form
    anthropicApiKey: apiKey,
    apiKey,
    llmProvider,
    llmConfigured: Boolean(llmKey),
    openrouterApiKey,
    openrouterBaseUrl,
    openrouterProviderOrder,
    openrouterAllowFallbacks,
    model,
    effort,
    fastMode,
    maxToolIterations,
    requestTimeoutMs,
    historyMessages,
    store,
    storeMode: store,
    defaultTenant,
    whatsappAutoReply,
    whatsappDefaultTenant,
    whatsappTenantMap,
    whatsappDisplayNumber,
    whatsappAppSecret,
    whatsappPhoneNumberId,
    whatsappAccessToken,
    whatsappGraphVersion,
    whatsappVerifyToken,
    whatsappDemoAllowlist,
    whatsappAllowDemoTenants,
    consoleAccessKey,
    simulatorEnabled,
    simulatorRateLimit,
    advisorNotifyEmail,
    remindersEnabled,
    usdInr,
    seedDemoData,
    publicAppUrl,
    logLevel,

    // Grouped views
    llm: {
      provider: llmProvider,
      configured: Boolean(llmKey),
      model,
      effort,
      fastMode,
      maxToolIterations,
      requestTimeoutMs,
      historyMessages,
    },
    whatsapp: {
      configured: Boolean(whatsappAccessToken && whatsappPhoneNumberId),
      autoReply: whatsappAutoReply,
      defaultTenant: whatsappDefaultTenant,
      tenantMap: whatsappTenantMap,
      displayNumber: whatsappDisplayNumber,
      appSecret: whatsappAppSecret,
      signatureVerification: Boolean(whatsappAppSecret),
      phoneNumberId: whatsappPhoneNumberId,
      phoneNumberIdMasked: maskId(whatsappPhoneNumberId),
      accessToken: whatsappAccessToken,
      graphVersion: whatsappGraphVersion,
      verifyToken: whatsappVerifyToken,
      demoAllowlist: whatsappDemoAllowlist,
      allowDemoTenants: whatsappAllowDemoTenants,
    },
    simulator: { enabled: simulatorEnabled, rateLimit: simulatorRateLimit },
    reminders: { enabled: remindersEnabled },
    console: { accessKeyConfigured: Boolean(consoleAccessKey) },
  };
}

/** Small leveled logger; never logs raw phone numbers (callers mask them). */
function createLogger(scope) {
  const prefix = `[ai-assistant:${scope}]`;
  const enabled = (level) => {
    const current = getAiConfig().logLevel;
    return LOG_LEVELS[level] <= LOG_LEVELS[current];
  };
  return {
    debug: (...args) => enabled('debug') && console.log(prefix, ...args),
    info: (...args) => enabled('info') && console.log(prefix, ...args),
    warn: (...args) => enabled('warn') && console.warn(prefix, ...args),
    error: (...args) => enabled('error') && console.error(prefix, ...args),
  };
}

module.exports = { getAiConfig, createLogger, EFFORTS, STORE_KINDS };
