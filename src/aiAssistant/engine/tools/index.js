'use strict';

/**
 * Tool registry + executor shared by the Claude loop and the fallback engine,
 * so both produce identical trace steps.
 */

const { createLogger } = require('../../config');
const { ensureObject, ToolInputError } = require('./validation');
const { preview, truncate } = require('./helpers');

const log = createLogger('tools');

const MODULES = [
  require('./searchKnowledgeBase'),
  require('./findCourses'),
  require('./getMyRewardsAccount'),
  require('./calculateSip'),
  require('./calculateLumpsum'),
  require('./calculateGoalPlan'),
  require('./calculateRetirementCorpus'),
  require('./assessRiskProfile'),
  require('./updateLeadProfile'),
  require('./getAvailableSlots'),
  require('./bookAdvisorCall'),
  require('./cancelAdvisorCall'),
  require('./escalateToHuman'),
  require('./createSupportTicket'),
];

const TOOLS = Object.fromEntries(MODULES.map((m) => [m.name, m]));
const TOOL_LABELS = Object.fromEntries(MODULES.map((m) => [m.name, m.label]));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** Tool definitions for a tenant, in the tenant's (stable) order - keeps the prompt cache warm. */
function getToolDefinitions(tenant) {
  return (tenant.tools || [])
    .filter((n) => TOOLS[n])
    .map((n) => {
      const def = clone(TOOLS[n].definition);
      if (TOOLS[n].strict === false) delete def.strict;
      return def;
    });
}

function isToolEnabled(tenant, toolName) {
  return Boolean(TOOLS[toolName]) && (tenant.tools || []).includes(toolName);
}

function sanitizeInputForTrace(input) {
  const out = {};
  for (const [k, v] of Object.entries(input || {})) {
    if (typeof v === 'string') out[k] = truncate(v, 200);
    else if (Array.isArray(v)) out[k] = v.slice(0, 10).map((x) => (typeof x === 'string' ? truncate(x, 80) : x));
    else out[k] = v;
  }
  return out;
}

/**
 * Creates the per-turn mutable state handed to tools as ctx.turnState.
 * Metadata patches are merged into conversation.metadata in memory (single source
 * of truth); flushMetadata() persists the merged object (writes are serialized).
 */
function createTurnState({ turnId, conversation, getStore }) {
  const state = {
    turnId,
    steps: [],
    kbHits: [],
    offeredSlots: [],
    booking: null,
    cancelledBooking: null,
    escalated: false,
    calculations: [],
    accountLookup: null,
    ticket: null,
    linkedUserId: null,
    lead: null,
    metadataDirty: false,
    _write: Promise.resolve(),
    patchMetadata(patch) {
      conversation.metadata = { ...(conversation.metadata || {}), ...(patch || {}) };
      state.metadataDirty = true;
    },
    flushMetadata() {
      state._write = state._write
        .then(async () => {
          const store = await getStore();
          const updated = await store.conversations.update(conversation.id, { metadata: { ...(conversation.metadata || {}) } });
          state.metadataDirty = false;
          return updated;
        })
        .catch((err) => {
          log.warn(`metadata flush failed: ${err && err.message}`);
        });
      return state._write;
    },
  };
  return state;
}

/**
 * Runs one tool call. Never throws.
 * @returns {Promise<{ output: object, isError: boolean, ok: boolean, step: object }>}
 */
async function executeTool(toolName, rawInput, ctx) {
  const started = Date.now();
  const tool = TOOLS[toolName];
  let input = {};
  let output;
  let isError = false;
  try {
    if (!tool || !isToolEnabled(ctx.tenant, toolName)) {
      throw new ToolInputError(`Unknown tool "${toolName}" for this assistant`);
    }
    input = ensureObject(rawInput);
    output = await tool.handler(input, ctx);
    if (output == null || typeof output !== 'object') output = { ok: true, result: output == null ? null : output };
  } catch (err) {
    isError = true;
    if (err instanceof ToolInputError) {
      output = { ok: false, error: 'INVALID_INPUT', message: err.message };
    } else {
      log.warn(`tool ${toolName} failed: ${err && err.message ? err.message.split('\n')[0] : err}`);
      output = { ok: false, error: 'TOOL_FAILED', message: 'This action failed. Apologise briefly and offer another way to help (for example the team).' };
    }
  }
  const ok = !isError && !(output && output.ok === false);
  const step = {
    kind: 'tool',
    name: toolName,
    label: TOOL_LABELS[toolName] || toolName,
    input: sanitizeInputForTrace(input),
    outputPreview: preview(output, 160),
    ok,
    ms: Date.now() - started,
  };
  if (ctx.turnState) ctx.turnState.steps.push(step);
  return { output, isError, ok, step };
}

/** Counts used by the strict-schema guard (API limits: 20 strict tools, 24 optional params, 16 unions). */
function strictSchemaStats(definitions) {
  let strictTools = 0;
  let optionalParams = 0;
  let unionParams = 0;
  const walk = (schema) => {
    if (!schema || typeof schema !== 'object') return;
    if (schema.type === 'object' && schema.properties) {
      const required = new Set(schema.required || []);
      for (const [key, prop] of Object.entries(schema.properties)) {
        if (!required.has(key)) optionalParams += 1;
        if (prop && (prop.anyOf || Array.isArray(prop.type))) unionParams += 1;
        walk(prop);
      }
    }
    if (schema.items) walk(schema.items);
  };
  for (const def of definitions) {
    if (!def.strict) continue;
    strictTools += 1;
    walk(def.input_schema);
  }
  return { strictTools, optionalParams, unionParams };
}

module.exports = {
  TOOLS,
  TOOL_LABELS,
  getToolDefinitions,
  isToolEnabled,
  createTurnState,
  executeTool,
  strictSchemaStats,
};
