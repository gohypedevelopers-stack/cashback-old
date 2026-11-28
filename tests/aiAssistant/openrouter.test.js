'use strict';

// Claude through OpenRouter's Anthropic-compatible Messages API (OPENROUTER_API_KEY).

process.env.AI_STORE = 'memory';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@127.0.0.1:1/unreachable';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const AI = path.join(__dirname, '..', '..', 'src', 'aiAssistant');
const claude = require(path.join(AI, 'llm/claudeClient'));

const KEYS = ['ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'AI_LLM_PROVIDER', 'OPENROUTER_BASE_URL', 'OPENROUTER_PROVIDER_ORDER', 'OPENROUTER_ALLOW_FALLBACKS', 'AI_MODEL', 'AI_FAST_MODE', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN'];

const withEnv = async (vars, fn) => {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, vars);
  try {
    return await fn();
  } finally {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
};

const request = () =>
  claude.buildRequest({
    system: [{ type: 'text', text: 'static', cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: 'hi' }],
    tools: [{ name: 't', description: 'd', strict: true, input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } }],
  });

test('openrouter: an OpenRouter key alone selects OpenRouter with mapped model, pinned provider, no beta extras', async () => {
  await withEnv({ OPENROUTER_API_KEY: 'sk-or-test' }, async () => {
    const body = request();
    assert.equal(body.model, 'anthropic/claude-opus-5.5');
    assert.deepEqual(body.provider, { order: ['anthropic'], allow_fallbacks: false });
    assert.equal(body.betas, undefined);
    assert.equal(body.fallbacks, undefined);
    assert.equal(body.output_config.effort, 'low');
    assert.equal(body.tools[0].strict, true);
    assert.equal(body.system[0].cache_control.type, 'ephemeral');
    const info = claude.getModelInfo();
    assert.equal(info.provider, 'openrouter');
    assert.equal(info.model, 'anthropic/claude-opus-5.5');
  });
});

test('openrouter: a direct Anthropic key wins unless AI_LLM_PROVIDER=openrouter', async () => {
  await withEnv({ OPENROUTER_API_KEY: 'sk-or-test', ANTHROPIC_API_KEY: 'sk-ant-test' }, async () => {
    const body = request();
    assert.equal(body.model, 'claude-opus-5-5');
    assert.deepEqual(body.betas, ['server-side-fallback-2026-07-01']);
    assert.equal(body.provider, undefined);
  });
  await withEnv({ OPENROUTER_API_KEY: 'sk-or-test', ANTHROPIC_API_KEY: 'sk-ant-test', AI_LLM_PROVIDER: 'openrouter' }, async () => {
    assert.equal(request().model, 'anthropic/claude-opus-5.5');
  });
});

test('openrouter: model ids, provider routing options and pricing', async () => {
  assert.equal(claude.canonicalModel('anthropic/claude-sonnet-5.5'), 'claude-sonnet-5-5');
  assert.equal(claude.canonicalModel('claude-opus-5-5[1m]'), 'claude-opus-5-5');
  assert.equal(claude.openRouterModel('claude-haiku-5-5'), 'anthropic/claude-haiku-5.5');
  assert.equal(claude.openRouterModel('@preset/claude-concierge'), '@preset/claude-concierge');
  const sonnet = claude.computeCostUsd({ input_tokens: 1e6 }, 'anthropic/claude-sonnet-5.5');
  assert.equal(sonnet, 2);
  await withEnv({ OPENROUTER_API_KEY: 'sk-or-test', OPENROUTER_PROVIDER_ORDER: 'any', AI_MODEL: 'claude-sonnet-5-5' }, async () => {
    const body = request();
    assert.equal(body.provider, undefined);
    assert.equal(body.model, 'anthropic/claude-sonnet-5.5');
  });
});

test('openrouter: the real SDK posts to <base>/v1/messages with Bearer auth and no x-api-key', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body: JSON.parse(raw) });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'msg_or',
          type: 'message',
          role: 'assistant',
          model: 'anthropic/claude-opus-5.5',
          content: [{ type: 'text', text: 'Hello from OpenRouter' }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 12, output_tokens: 5 },
        }),
      );
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  claude.__setClientForTests(undefined); // use the real SDK
  try {
    await withEnv({ OPENROUTER_API_KEY: 'sk-or-unit-test', OPENROUTER_BASE_URL: base, ANTHROPIC_BASE_URL: 'http://127.0.0.1:1' }, async () => {
      const { response, request: sent } = await claude.createMessage({
        system: [{ type: 'text', text: 'static', cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: 'hi' }],
      });
      assert.equal(response.content[0].text, 'Hello from OpenRouter');
      assert.equal(sent.model, 'anthropic/claude-opus-5.5');
    });
  } finally {
    server.close();
    claude.__setClientForTests(undefined);
  }
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, '/v1/messages', 'plain Messages endpoint (no beta query) under the OpenRouter base');
  assert.equal(seen[0].headers.authorization, 'Bearer sk-or-unit-test');
  assert.equal(seen[0].headers['x-api-key'], undefined, 'OpenRouter keys must not be sent as x-api-key');
  assert.equal(seen[0].headers['anthropic-beta'], undefined);
  assert.equal(seen[0].body.model, 'anthropic/claude-opus-5.5');
  assert.deepEqual(seen[0].body.provider, { order: ['anthropic'], allow_fallbacks: false });
  assert.equal(seen[0].body.fallbacks, undefined);
});
