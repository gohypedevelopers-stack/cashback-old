'use strict';

/**
 * Strict mock of the Anthropic Messages API for end-to-end tests of the AI engine.
 *
 * - Validates every request against the rules the real API enforces for claude-opus-5-5: no thinking
 *   disable / sampling params / forced tool_choice; strict-schema limits (20 strict tools, 24 optional
 *   params, 16 union params, additionalProperties:false, no min/max keywords); cache_control on the
 *   static system block; tool_use <-> tool_result pairing; thinking blocks replayed verbatim within a
 *   turn; text-only history across turns; the fallback beta header when `fallbacks` is sent.
 * - Answers with scripted tool calls so the whole agent loop (including booking) is exercised.
 * - A violation is answered with HTTP 400, like the real API, and recorded in stats().violations.
 *
 *   const mock = await startMockAnthropic({ port: 0 });  // mock.url, mock.stats(), mock.close()
 */

const http = require('node:http');
const crypto = require('node:crypto');

const UNSUPPORTED_SCHEMA_KEYS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'pattern'];

function checkSchema(schema, where, problems) {
  if (!schema || typeof schema !== 'object') return;
  for (const key of UNSUPPORTED_SCHEMA_KEYS) if (key in schema) problems.push(`${where}: unsupported keyword "${key}" in a strict schema`);
  if (schema.type === 'object' || (Array.isArray(schema.type) && schema.type.includes('object'))) {
    if (schema.additionalProperties !== false) problems.push(`${where}: object without additionalProperties:false`);
    for (const [name, sub] of Object.entries(schema.properties || {})) checkSchema(sub, `${where}.${name}`, problems);
  }
  if (schema.items) checkSchema(schema.items, `${where}[]`, problems);
  for (const key of ['anyOf', 'allOf', 'oneOf']) if (Array.isArray(schema[key])) schema[key].forEach((s, i) => checkSchema(s, `${where}.${key}[${i}]`, problems));
}

const textOf = (content) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n')
      : '';

function startMockAnthropic({ port = 0, host = '127.0.0.1' } = {}) {
  const violations = [];
  const requests = [];
  const issuedSignatures = new Set();

  const signature = () => {
    const sig = `sig_${crypto.randomBytes(12).toString('hex')}`;
    issuedSignatures.add(sig);
    return sig;
  };
  const toolUseId = () => `toolu_${crypto.randomBytes(10).toString('hex')}`;

  function validate(req, body) {
    const problems = [];
    if (!req.headers['x-api-key'] && !req.headers.authorization) problems.push('missing x-api-key');
    if (!req.headers['anthropic-version']) problems.push('missing anthropic-version header');
    if (typeof body.model !== 'string' || !body.model) problems.push('model missing');
    if (!Number.isInteger(body.max_tokens) || body.max_tokens < 1024) problems.push(`max_tokens too small: ${body.max_tokens}`);
    if ('thinking' in body && !(body.thinking && body.thinking.type === 'adaptive')) problems.push(`thinking must be omitted or adaptive, got ${JSON.stringify(body.thinking)}`);
    for (const key of ['temperature', 'top_p', 'top_k']) if (key in body) problems.push(`${key} is rejected`);
    const effort = body.output_config && body.output_config.effort;
    if (effort && !['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) problems.push(`bad effort ${effort}`);
    if (body.tool_choice && !['auto', 'none'].includes(body.tool_choice.type)) problems.push(`forced tool_choice "${body.tool_choice.type}" is rejected`);
    if ('fallbacks' in body && !String(req.headers['anthropic-beta'] || '').includes('server-side-fallback-2026-07-01')) problems.push('fallbacks without the server-side-fallback beta header');
    if (body.speed && body.speed !== 'fast') problems.push(`bad speed ${body.speed}`);

    let strictTools = 0;
    let optionalParams = 0;
    let unionParams = 0;
    const count = (schema) => {
      if (!schema || typeof schema !== 'object') return;
      if (schema.type === 'object' && schema.properties) {
        const required = new Set(schema.required || []);
        for (const [key, prop] of Object.entries(schema.properties)) {
          if (!required.has(key)) optionalParams += 1;
          if (prop && (prop.anyOf || Array.isArray(prop.type))) unionParams += 1;
          count(prop);
        }
      }
      if (schema.items) count(schema.items);
    };
    const names = new Set();
    for (const [i, tool] of (body.tools || []).entries()) {
      if (!tool.name || !tool.description) problems.push(`tools[${i}] missing name/description`);
      if (names.has(tool.name)) problems.push(`duplicate tool ${tool.name}`);
      names.add(tool.name);
      if (!tool.input_schema || tool.input_schema.type !== 'object') problems.push(`tools[${i}] input_schema must be an object schema`);
      if (tool.strict === true) {
        strictTools += 1;
        checkSchema(tool.input_schema, `tools.${tool.name}`, problems);
        count(tool.input_schema);
      }
    }
    if (strictTools > 20) problems.push(`too many strict tools: ${strictTools}`);
    if (optionalParams > 24) problems.push(`too many optional params across strict schemas: ${optionalParams}`);
    if (unionParams > 16) problems.push(`too many union params across strict schemas: ${unionParams}`);

    if (!Array.isArray(body.system) || !body.system.length) problems.push('system should be an array of text blocks');
    else if (!body.system[0].cache_control || body.system[0].cache_control.type !== 'ephemeral') problems.push('first system block lacks cache_control');

    const messages = body.messages || [];
    if (!messages.length) problems.push('messages empty');
    if (messages[0] && messages[0].role !== 'user') problems.push('first message must be user');
    messages.forEach((m, i) => {
      if (!['user', 'assistant'].includes(m.role)) problems.push(`messages[${i}] unexpected role ${m.role}`);
      if (typeof m.content === 'string' && !m.content.trim()) problems.push(`messages[${i}] empty text`);
      if (Array.isArray(m.content) && !m.content.length) problems.push(`messages[${i}] empty content`);
      if (!Array.isArray(m.content)) return;
      const results = m.content.filter((b) => b.type === 'tool_result');
      if (!results.length) return;
      const prev = messages[i - 1];
      const uses = prev && Array.isArray(prev.content) ? prev.content.filter((b) => b.type === 'tool_use') : [];
      const useIds = new Set(uses.map((u) => u.id));
      const resultIds = new Set(results.map((r) => r.tool_use_id));
      for (const r of results) if (!useIds.has(r.tool_use_id)) problems.push(`messages[${i}] tool_result ${r.tool_use_id} without a tool_use`);
      for (const id of useIds) if (!resultIds.has(id)) problems.push(`messages[${i}] missing tool_result for ${id}`);
      const thinking = prev.content.filter((b) => b.type === 'thinking');
      if (!thinking.length) problems.push(`messages[${i - 1}] assistant tool turn lost its thinking block`);
      for (const t of thinking) if (!issuedSignatures.has(t.signature)) problems.push(`messages[${i - 1}] thinking block was modified`);
    });
    let lastUserText = 0;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.role === 'user' && (typeof m.content === 'string' || m.content.some((b) => b.type === 'text'))) {
        lastUserText = i;
        break;
      }
    }
    messages.slice(0, lastUserText).forEach((m, i) => {
      if (Array.isArray(m.content) && m.content.some((b) => b.type === 'thinking' || b.type === 'tool_use')) {
        problems.push(`messages[${i}] an earlier turn replays thinking/tool_use (history must be text-only across turns)`);
      }
    });
    return problems;
  }

  function decide(body) {
    const messages = body.messages;
    const last = messages[messages.length - 1];
    const systemText = (body.system || []).map((b) => b.text).join('\n');
    const toolNames = new Set((body.tools || []).map((t) => t.name));
    const thinking = { type: 'thinking', thinking: '', signature: signature() };

    if (Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_result')) {
      const uses = messages[messages.length - 2].content.filter((b) => b.type === 'tool_use');
      const byId = Object.fromEntries(last.content.map((r) => [r.tool_use_id, r]));
      const parsed = uses.map((u) => {
        try {
          const raw = typeof byId[u.id].content === 'string' ? byId[u.id].content : textOf(byId[u.id].content);
          return { name: u.name, data: JSON.parse(raw) };
        } catch {
          return { name: u.name, data: null };
        }
      });
      const main = parsed.find((p) => p.name !== 'update_lead_profile') || parsed[0];
      const d = main.data || {};
      let text = 'Done. Anything else?';
      if (main.name === 'calculate_sip') text = `It could grow to about *₹${Math.round(d.estimatedValue || 0).toLocaleString('en-IN')}* (illustrative).<buttons>Book a call|Tax saving tips</buttons>`;
      else if (main.name === 'get_available_slots') text = 'Here are the next open slots with our advisors - pick one.';
      else if (main.name === 'book_advisor_call') text = d.ok ? `All set! Your call is confirmed for *${d.booking.timeLabel}* with ${d.booking.advisorName}.` : 'That slot was just taken - here are other options.';
      else if (main.name === 'search_knowledge_base') {
        const hits = d.results || d.hits || [];
        text = hits.length ? `Here's what I found: *${hits[0].title}*.<buttons>Talk to an advisor|More info</buttons>` : "I don't have that detail - shall I connect you with the team?";
      } else if (main.name === 'get_my_rewards_account') text = `Your wallet balance is *₹${d.walletBalance || 0}*${d.isSampleData ? ' (demo data)' : ''}.`;
      return { content: [thinking, { type: 'text', text }], stop_reason: 'end_turn' };
    }

    const lower = (textOf(last.content) || String(last.content || '')).toLowerCase();
    const slot = systemText.match(/slot_[0-9a-zA-Z-]+_\d{10,}/);
    if (slot && /slot/.test(lower) && toolNames.has('book_advisor_call')) {
      return { content: [thinking, { type: 'tool_use', id: toolUseId(), name: 'book_advisor_call', input: { slot_id: slot[0], customer_name: 'Demo Investor', topic: 'Retirement & tax planning', mode: 'video' } }], stop_reason: 'tool_use' };
    }
    if (/sip|per month|monthly/.test(lower) && toolNames.has('calculate_sip')) {
      const amount = Number((lower.match(/(\d[\d,]*)\s*(?:per month|a month|monthly)/) || [])[1]?.replace(/,/g, '') || 5000);
      const years = Number((lower.match(/(\d+)\s*(?:years|yrs|year)/) || [])[1] || 10);
      return {
        content: [
          thinking,
          { type: 'tool_use', id: toolUseId(), name: 'calculate_sip', input: { monthly_amount: amount, annual_return_pct: 12, years } },
          { type: 'tool_use', id: toolUseId(), name: 'update_lead_profile', input: { investment_amount: amount, investment_frequency: 'monthly_sip', investment_horizon_years: years, intent_signal: 'exploring' } },
        ],
        stop_reason: 'tool_use',
      };
    }
    if (/call|advisor|ready|demo/.test(lower) && toolNames.has('get_available_slots')) {
      return { content: [thinking, { type: 'tool_use', id: toolUseId(), name: 'get_available_slots', input: { preferred_day: 'tomorrow', period: 'any' } }], stop_reason: 'tool_use' };
    }
    if (/cashback|wallet|balance/.test(lower) && toolNames.has('get_my_rewards_account')) {
      return { content: [thinking, { type: 'tool_use', id: toolUseId(), name: 'get_my_rewards_account', input: {} }], stop_reason: 'tool_use' };
    }
    if (/^(hi|hello|hey)\b/.test(lower)) {
      return { content: [thinking, { type: 'text', text: 'Hi! How can I help you today?<buttons>How SIP works|Talk to advisor</buttons>' }], stop_reason: 'end_turn' };
    }
    return { content: [thinking, { type: 'tool_use', id: toolUseId(), name: 'search_knowledge_base', input: { query: lower.slice(0, 120) } }], stop_reason: 'tool_use' };
  }

  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: `no route ${req.method} ${req.url}` } }));
      return;
    }
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'invalid JSON' } }));
        return;
      }
      const problems = validate(req, body);
      requests.push({
        path: req.url,
        auth: req.headers['x-api-key'] ? 'x-api-key' : /^Bearer /.test(String(req.headers.authorization || '')) ? 'bearer' : 'none',
        model: body.model,
        effort: body.output_config && body.output_config.effort,
        beta: req.headers['anthropic-beta'] || null,
        provider: body.provider || null,
        hasFallbacks: 'fallbacks' in body,
        problems,
      });
      if (problems.length) {
        violations.push(...problems);
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: problems.join(' | ') } }));
        return;
      }
      const { content, stop_reason } = decide(body);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: `msg_${crypto.randomBytes(8).toString('hex')}`,
          type: 'message',
          role: 'assistant',
          model: body.model,
          content,
          stop_reason,
          stop_sequence: null,
          stop_details: null,
          usage: { input_tokens: 1400, output_tokens: 180, cache_read_input_tokens: 2900, cache_creation_input_tokens: 0 },
        }),
      );
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const { port: actual } = server.address();
      resolve({
        url: `http://${host}:${actual}`,
        stats: () => ({ requests: requests.length, violations: violations.slice(), last: requests[requests.length - 1] || null, all: requests.slice() }),
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

module.exports = { startMockAnthropic };
