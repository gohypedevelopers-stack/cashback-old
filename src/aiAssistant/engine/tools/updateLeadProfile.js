'use strict';

const leadService = require('../../services/leadService');
const { readEnum } = require('./validation');

const name = 'update_lead_profile';

const INTENT_SIGNALS = ['exploring', 'comparing', 'ready_to_invest', 'wants_call', 'not_interested'];

/*
 * Not marked strict on purpose: the API caps optional parameters across all strict
 * tool schemas in one request at 24, and this tool alone has 14. The handler
 * validates every field (leadService.sanitizeFields) and ignores bad values.
 */
const definition = {
  name,
  description:
    'Saves what the customer has told you about themselves to their lead profile. Call it silently - never mention ' +
    'it - whenever they reveal any of these fields, passing only the fields you learned (amounts in rupees as plain ' +
    'numbers). Also pass intent_signal whenever their buying intent changes: exploring (just learning), comparing ' +
    '(weighing options), ready_to_invest (wants to start), wants_call (asked for a call/demo), not_interested. ' +
    'Returns the lead score, stage and the fields still missing.',
  input_schema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: "Customer's name" },
      city: { type: 'string' },
      age: { type: 'integer' },
      occupation: { type: 'string', description: 'e.g. "Software engineer", "Business owner"' },
      company: { type: 'string', description: 'Company or brand name (brand leads)' },
      email: { type: 'string' },
      monthly_income: { type: 'number', description: 'Monthly income in rupees' },
      investment_amount: { type: 'number', description: 'Amount they want to invest (monthly SIP or lumpsum), or campaign budget for brands' },
      investment_frequency: { type: 'string', enum: ['monthly_sip', 'lumpsum', 'both'] },
      investment_horizon_years: { type: 'integer' },
      goals: { type: 'array', items: { type: 'string' }, description: 'e.g. ["retirement", "child education"]' },
      interests: { type: 'array', items: { type: 'string' }, description: 'Products/topics of interest, e.g. ["ELSS", "term insurance"]' },
      intent_signal: { type: 'string', enum: INTENT_SIGNALS },
      notes: { type: 'string', description: 'One-line context useful for the advisor. No sensitive data.' },
    },
    required: [],
    additionalProperties: false,
  },
};

async function handler(input, ctx) {
  const intentSignal = readEnum(input, 'intent_signal', INTENT_SIGNALS);
  const { fields, rejected } = leadService.sanitizeFields(input);
  if (intentSignal && ctx.turnState) ctx.turnState.patchMetadata({ intentSignal });
  const lead = await leadService.upsertLeadProfile({
    conversation: ctx.conversation,
    fields: input,
    signals: {
      ...(intentSignal ? { intentSignal } : {}),
      ...(ctx.turnState && ctx.turnState.booking ? { hasBooking: true } : {}),
    },
  });
  ctx.lead = lead;
  if (ctx.turnState) ctx.turnState.lead = lead;
  return {
    ok: true,
    saved: Object.keys(fields),
    ...(rejected.length ? { ignored: rejected } : {}),
    score: lead ? lead.score : null,
    stage: lead ? lead.intentStage : null,
    missingFields: leadService.missingFieldsFor(lead, ctx.tenant.vertical),
  };
}

module.exports = { name, label: 'Lead profile update', definition, handler, strict: false };
