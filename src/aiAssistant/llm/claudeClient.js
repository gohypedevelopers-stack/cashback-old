'use strict';

/**
 * Anthropic SDK wrapper (ARCHITECTURE §7).
 *
 * - client.beta.messages.create with model = AI_MODEL (default claude-opus-5-5)
 * - output_config.effort = AI_EFFORT (default "low"); no `thinking` field (Opus 5.5 always
 *   thinks adaptively; disabling it is a 400); no temperature/top_p/top_k; max_tokens 8192
 * - server-side refusal fallback (betas + fallbacks: "default") on models that support it
 * - optional fast mode (speed: "fast", Opus 5.5 only) with one standard-speed retry on 429
 */

const { getAiConfig, createLogger } = require('../config');

const log = createLogger('claude');

const MAX_TOKENS = 8192;
const SERVER_FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const SERVER_FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5', 'claude-fable-5-1', 'claude-fable-5-2']);
const FAST_MODE_MODELS = new Set(['claude-opus-5-5']);

// $ per million tokens: input / output / cache read / cache write (5-minute)
const PRICING = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};
const DEFAULT_PRICING_MODEL = 'claude-opus-5-5';

let sdkCache;
function loadSdk() {
  if (sdkCache !== undefined) return sdkCache;
  try {
    // eslint-disable-next-line global-require
    const sdk = require('@anthropic-ai/sdk');
    sdkCache = sdk.default || sdk;
  } catch (err) {
    log.error(`@anthropic-ai/sdk not available: ${err && err.message}`);
    sdkCache = null;
  }
  return sdkCache;
}

let clientCache = { key: null, client: null };
let testClient; // undefined = use real SDK; null = force "not configured"; object = fake SDK client

// OpenRouter model IDs for our canonical Claude IDs (OpenRouter uses "anthropic/claude-opus-5.5").
const OPENROUTER_MODEL_IDS = {
  'claude-opus-5-5': 'anthropic/claude-opus-5.5',
  'claude-sonnet-5-5': 'anthropic/claude-sonnet-5.5',
  'claude-haiku-5-5': 'anthropic/claude-haiku-5.5',
  'claude-opus-5': 'anthropic/claude-opus-5',
  'claude-sonnet-5': 'anthropic/claude-sonnet-5',
};

/** "anthropic/claude-opus-5.5" / "claude-opus-5-5[1m]" -> "claude-opus-5-5" (pricing, feature checks). */
function canonicalModel(model) {
  return String(model || '')
    .trim()
    .replace(/^anthropic\//, '')
    .replace(/\[[^\]]*\]$/, '')
    .replace(/(\d)\.(\d)$/, '$1-$2');
}

/** Model ID to send to OpenRouter: explicit OpenRouter IDs/presets pass through, Claude IDs are mapped. */
function openRouterModel(model) {
  const raw = String(model || '').trim();
  if (raw.includes('/') || raw.startsWith('@')) return raw;
  const canonical = canonicalModel(raw);
  return OPENROUTER_MODEL_IDS[canonical] || `anthropic/${canonical.replace(/-(\d+)-(\d+)$/, '-$1.$2')}`;
}

const usingOpenRouter = (cfg) => cfg.llmProvider === 'openrouter';

function getClient() {
  if (testClient !== undefined) return testClient;
  const cfg = getAiConfig();
  const openrouter = usingOpenRouter(cfg);
  const secret = openrouter ? cfg.openrouterApiKey : cfg.anthropicApiKey;
  if (!secret) return null;
  const key = `${cfg.llmProvider}|${secret}|${cfg.requestTimeoutMs}|${openrouter ? cfg.openrouterBaseUrl : ''}`;
  if (clientCache.key !== key) {
    const Anthropic = loadSdk();
    if (!Anthropic) return null;
    clientCache = {
      key,
      client: openrouter
        ? // OpenRouter's Anthropic-compatible endpoint: Bearer auth, no x-api-key (apiKey must stay null).
          new Anthropic({ apiKey: null, authToken: secret, baseURL: cfg.openrouterBaseUrl, timeout: cfg.requestTimeoutMs, maxRetries: 2 })
        : new Anthropic({ apiKey: secret, timeout: cfg.requestTimeoutMs, maxRetries: 2 }),
    };
  }
  return clientCache.client;
}

function isConfigured() {
  return Boolean(getClient());
}

function getModelInfo() {
  const cfg = getAiConfig();
  const openrouter = usingOpenRouter(cfg);
  return {
    provider: openrouter ? 'openrouter' : 'anthropic',
    model: openrouter ? openRouterModel(cfg.model) : canonicalModel(cfg.model),
    effort: cfg.effort,
    fastMode: Boolean(cfg.fastMode && FAST_MODE_MODELS.has(canonicalModel(cfg.model))),
    configured: isConfigured(),
  };
}

/** Builds the exact request body sent to the Messages API (direct Anthropic or OpenRouter). */
function buildRequest({ system, messages, tools, model, effort, fastMode } = {}) {
  const cfg = getAiConfig();
  const requested = model || cfg.model;
  const canonical = canonicalModel(requested);
  const openrouter = usingOpenRouter(cfg);
  const body = {
    model: openrouter ? openRouterModel(requested) : canonical,
    max_tokens: MAX_TOKENS,
    system,
    messages,
    output_config: { effort: effort || cfg.effort },
  };
  if (Array.isArray(tools) && tools.length) body.tools = tools;
  if (openrouter) {
    // OpenRouter attaches Anthropic beta features itself; route only to the pinned provider(s).
    if (cfg.openrouterProviderOrder.length) {
      body.provider = { order: cfg.openrouterProviderOrder, allow_fallbacks: cfg.openrouterAllowFallbacks };
    }
  } else if (SERVER_FALLBACK_MODELS.has(canonical)) {
    body.betas = [SERVER_FALLBACK_BETA];
    body.fallbacks = 'default';
  }
  const fast = fastMode != null ? fastMode : cfg.fastMode;
  if (fast && FAST_MODE_MODELS.has(canonical)) body.speed = 'fast';
  return body;
}

function sdkErrorClass(name) {
  const Anthropic = loadSdk();
  return Anthropic && typeof Anthropic[name] === 'function' ? Anthropic[name] : null;
}

function isInstance(err, name) {
  const C = sdkErrorClass(name);
  return Boolean(C && err instanceof C);
}

function isRateLimitError(err) {
  return isInstance(err, 'RateLimitError') || (err && err.status === 429);
}

/** Maps an error to the trace fallbackReason. */
function classifyError(err) {
  if (!err) return 'api_error';
  if (err.code === 'NOT_CONFIGURED') return 'no_api_key';
  if (err.code === 'TURN_TIMEOUT' || err.name === 'AbortError') return 'timeout';
  if (isInstance(err, 'APIConnectionTimeoutError') || isInstance(err, 'APIUserAbortError')) return 'timeout';
  if (err.status === 408 || err.status === 504) return 'timeout';
  return 'api_error';
}

function describeError(err) {
  if (!err) return 'unknown error';
  const status = err.status ? `${err.status} ` : '';
  let kind = 'Error';
  for (const name of [
    'AuthenticationError',
    'PermissionDeniedError',
    'BadRequestError',
    'NotFoundError',
    'RateLimitError',
    'OverloadedError',
    'InternalServerError',
    'APIConnectionTimeoutError',
    'APIConnectionError',
    'APIUserAbortError',
    'APIError',
  ]) {
    if (isInstance(err, name)) {
      kind = name;
      break;
    }
  }
  const msg = String(err.message || '').split('\n')[0].slice(0, 300);
  return `${kind} ${status}${msg}`.trim();
}

/** True for a 400 caused by strict-schema compilation limits (lets the engine retry non-strict). */
function isSchemaComplexityError(err) {
  if (!err || err.status !== 400) return false;
  const msg = `${err.message || ''} ${(err.error && JSON.stringify(err.error)) || ''}`.toLowerCase();
  return msg.includes('too complex') || msg.includes('compilation') || (msg.includes('strict') && msg.includes('schema'));
}

function withDeadline(fn, ms) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const err = new Error(`Claude request exceeded ${ms}ms`);
      err.code = 'TURN_TIMEOUT';
      reject(err);
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([Promise.resolve().then(() => fn(controller.signal)), deadline]).finally(() => clearTimeout(timer));
}

// Optional request features (server-side fallback beta, fast mode). If an account or platform rejects
// them, one plain retry keeps Claude answering; after a successful plain retry they stay off for this
// process, so a single unsupported parameter can never silently push every turn onto the rules engine.
let optionalFeaturesOff = false;

const hasOptionalFeatures = (body) => Boolean(body.betas || body.fallbacks || body.speed);
const withoutOptionalFeatures = (body) => {
  const { betas, fallbacks, speed, ...plain } = body;
  return plain;
};

/**
 * Sends one Messages request.
 * @returns {Promise<{ response: object, request: object, fastModeUsed: boolean }>}
 */
async function createMessage(params, { deadlineMs } = {}) {
  const client = getClient();
  if (!client) {
    const err = new Error('Anthropic API key is not configured');
    err.code = 'NOT_CONFIGURED';
    throw err;
  }
  const cfg = getAiConfig();
  let body = buildRequest(params);
  if (optionalFeaturesOff) body = withoutOptionalFeatures(body);
  const limit = deadlineMs || Math.round(cfg.requestTimeoutMs * 1.25);
  // OpenRouter gets the plain Messages endpoint (no beta features are sent there).
  const api =
    usingOpenRouter(cfg) && client.messages && typeof client.messages.create === 'function' ? client.messages : client.beta.messages;
  const send = (b) => withDeadline((signal) => api.create(b, { signal }), limit);
  try {
    const response = await send(body);
    return { response, request: body, fastModeUsed: Boolean(body.speed) };
  } catch (err) {
    if (body.speed && isRateLimitError(err)) {
      log.warn('fast mode rate-limited; retrying once at standard speed');
      const { speed, ...standard } = body;
      const response = await send(standard);
      return { response, request: standard, fastModeUsed: false };
    }
    if ((err && (err.status === 400 || err.status === 403)) && hasOptionalFeatures(body) && !isSchemaComplexityError(err)) {
      const plain = withoutOptionalFeatures(body);
      const response = await send(plain); // throws the real error if the plain request fails too
      optionalFeaturesOff = true;
      log.warn(
        `Claude rejected optional features (${describeError(err)}); continuing without server-side fallbacks / fast mode for this process`,
      );
      return { response, request: plain, fastModeUsed: false };
    }
    throw err;
  }
}

function priceFor(model) {
  // OpenRouter bills Claude at Anthropic's list prices; map its IDs ("anthropic/claude-sonnet-5.5") too.
  return PRICING[model] || PRICING[canonicalModel(model)] || PRICING[DEFAULT_PRICING_MODEL];
}

/** USD cost for a usage object (fast mode = 2x). */
function computeCostUsd(usage = {}, model = DEFAULT_PRICING_MODEL, { fast = false } = {}) {
  const p = priceFor(model);
  const input = Number(usage.input_tokens ?? usage.inputTokens ?? 0) || 0;
  const output = Number(usage.output_tokens ?? usage.outputTokens ?? 0) || 0;
  const cacheRead = Number(usage.cache_read_input_tokens ?? usage.cacheReadTokens ?? 0) || 0;
  const cacheWrite = Number(usage.cache_creation_input_tokens ?? usage.cacheWriteTokens ?? 0) || 0;
  const cost = (input * p.input + output * p.output + cacheRead * p.cacheRead + cacheWrite * p.cacheWrite) / 1e6;
  return cost * (fast ? 2 : 1);
}

/**
 * Normalized usage for one response. When a server-side fallback ran, the declined
 * attempt is billed too, so iterations are summed with each attempt's own model price.
 */
function usageFromResponse(response, { fast = false } = {}) {
  const usage = (response && response.usage) || {};
  const model = (response && response.model) || DEFAULT_PRICING_MODEL;
  const iterations = Array.isArray(usage.iterations) ? usage.iterations : null;
  const billable = iterations ? iterations.filter((i) => i && (i.type === 'message' || i.type === 'fallback_message')) : [];
  const useIterations = billable.length > 0 && billable.some((i) => i.type === 'fallback_message');
  const rows = useIterations ? billable : [usage];
  const total = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
  for (const row of rows) {
    total.inputTokens += Number(row.input_tokens || 0);
    total.outputTokens += Number(row.output_tokens || 0);
    total.cacheReadTokens += Number(row.cache_read_input_tokens || 0);
    total.cacheWriteTokens += Number(row.cache_creation_input_tokens || 0);
    total.costUsd += computeCostUsd(row, (useIterations && row.model) || model, { fast });
  }
  return total;
}

function __setClientForTests(client) {
  testClient = client;
  optionalFeaturesOff = false;
}

module.exports = {
  MAX_TOKENS,
  PRICING,
  SERVER_FALLBACK_MODELS,
  getModelInfo,
  isConfigured,
  getClient,
  buildRequest,
  createMessage,
  classifyError,
  describeError,
  isSchemaComplexityError,
  computeCostUsd,
  usageFromResponse,
  loadSdk,
  canonicalModel,
  openRouterModel,
  __setClientForTests,
};
