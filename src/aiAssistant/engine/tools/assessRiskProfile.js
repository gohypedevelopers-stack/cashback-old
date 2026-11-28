'use strict';

const finance = require('./finance');
const leadService = require('../../services/leadService');
const { readNumber, readEnum } = require('./validation');
const { createLogger } = require('../../config');

const log = createLogger('tool:risk');
const name = 'assess_risk_profile';

const REACTIONS = ['sell_all', 'sell_some', 'hold', 'buy_more'];
const INCOME = ['unstable', 'stable', 'very_stable'];
const EXPERIENCE = ['none', 'some', 'experienced'];

const definition = {
  name,
  description:
    "Scores the customer's risk profile (0-100: conservative / moderate / aggressive) and returns an illustrative " +
    'equity/debt/gold mix. Collect the answers conversationally first (2-3 short questions; quick-reply buttons work ' +
    'well). Present the result as educational and illustrative - not a recommendation - and offer an advisor call for a ' +
    'proper assessment. The result is saved to the lead profile automatically.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      age: { type: 'integer', description: 'Age in years' },
      investment_horizon_years: { type: 'number', description: 'How long the money can stay invested, in years' },
      reaction_to_20pct_fall: {
        type: 'string',
        enum: REACTIONS,
        description: 'What they would do if their investments fell 20% in a few months',
      },
      income_stability: { type: 'string', enum: INCOME, description: 'How stable their income is' },
      investment_experience: { type: 'string', enum: EXPERIENCE, description: 'Experience with market-linked investments' },
      dependents: { type: 'integer', description: 'Number of financial dependents, if known' },
    },
    required: ['age', 'investment_horizon_years', 'reaction_to_20pct_fall', 'income_stability', 'investment_experience'],
    additionalProperties: false,
  },
};

const REACTION_TEXT = {
  sell_all: 'selling everything after a 20% fall',
  sell_some: 'selling part of the investments after a 20% fall',
  hold: 'holding through a 20% fall',
  buy_more: 'buying more after a 20% fall',
};

async function handler(input, ctx) {
  const age = readNumber(input, 'age', { required: true, min: 16, max: 100, integer: true });
  const horizon = readNumber(input, 'investment_horizon_years', { required: true, min: 0, max: 60 });
  const reaction = readEnum(input, 'reaction_to_20pct_fall', REACTIONS, { required: true });
  const income = readEnum(input, 'income_stability', INCOME, { required: true });
  const experience = readEnum(input, 'investment_experience', EXPERIENCE, { required: true });
  const dependents = readNumber(input, 'dependents', { min: 0, max: 20, integer: true, defaultValue: null });

  const r = finance.riskProfile({
    age,
    investmentHorizonYears: horizon,
    reactionToFall: reaction,
    incomeStability: income,
    investmentExperience: experience,
    dependents,
  });

  const explanation =
    `Score ${r.score}/100 (${r.profile}). Age ${age}, a ${horizon}-year horizon, ${REACTION_TEXT[reaction]}, ` +
    `${income.replace('_', ' ')} income and ${experience === 'none' ? 'no' : experience} market experience` +
    `${dependents != null ? `, ${dependents} dependent${dependents === 1 ? '' : 's'}` : ''}.` +
    (r.cappedBecause.length ? ` Profile capped because of the ${r.cappedBecause.join(', ')}.` : '');

  if (ctx && ctx.conversation) {
    try {
      const lead = await leadService.upsertLeadProfile({
        conversation: ctx.conversation,
        fields: { riskProfile: r.profile, riskScore: r.score, age, investmentHorizonYears: Math.round(horizon) },
      });
      ctx.lead = lead;
      if (ctx.turnState) ctx.turnState.lead = lead;
    } catch (err) {
      log.warn(`could not save risk profile: ${err && err.message}`);
    }
  }
  if (ctx && ctx.turnState) ctx.turnState.calculations.push('risk');

  return {
    score: r.score,
    profile: r.profile,
    illustrativeAllocation: r.illustrativeAllocation,
    explanation,
    note: 'Illustrative only - not a recommendation. An advisor can do a full risk assessment and suggest suitable options.',
  };
}

module.exports = { name, label: 'Risk profiler', definition, handler };
