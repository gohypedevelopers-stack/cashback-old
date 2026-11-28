'use strict';

const finance = require('./finance');
const { readNumber, readString, readIllustrativeReturn } = require('./validation');
const { formatINR } = require('./helpers');
const { money } = require('./calculateSip');

const name = 'calculate_goal_plan';

const definition = {
  name,
  description:
    "Plans a savings goal (house, child's education, car, wedding, travel...). Inflates today's cost to the goal year " +
    'and returns the monthly SIP or one-time amount needed, net of existing savings. Defaults: inflation 6%, return 12%, ' +
    'existing savings 0 - mention any default you relied on. Quote the preformatted values in `display`; results are ' +
    'illustrative.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      goal_name: { type: 'string', description: 'Short goal label, e.g. "Child\'s higher education"' },
      target_amount_today: { type: 'number', description: "Cost of the goal in today's rupees, e.g. 2500000" },
      years: { type: 'number', description: 'Years until the goal, e.g. 12' },
      inflation_pct: { type: 'number', description: 'Expected yearly inflation of this cost in percent (default 6)' },
      annual_return_pct: { type: 'number', description: 'Assumed annual return in percent (default 12; limited to 2-13%, AMFI best practice).' },
      existing_savings: { type: 'number', description: 'Rupees already saved for this goal (default 0)' },
    },
    required: ['goal_name', 'target_amount_today', 'years'],
    additionalProperties: false,
  },
};

function calculateGoalPlan({ goalName, targetAmountToday, years, inflationPct = 6, annualReturnPct = 12, existingSavings = 0 }) {
  const p = finance.goalPlan({ targetAmountToday, years, inflationPct, annualReturnPct, existingSavings });
  return {
    goal: goalName,
    inputs: { targetAmountToday, years, inflationPct, annualReturnPct, existingSavings },
    futureCost: p.futureCost,
    requiredMonthlySip: p.requiredMonthlySip,
    requiredLumpsumToday: p.requiredLumpsumToday,
    existingSavingsFutureValue: p.existingSavingsFutureValue,
    shortfall: p.shortfall,
    onTrack: p.onTrack,
    display: {
      targetAmountToday: money(targetAmountToday),
      futureCost: money(p.futureCost),
      requiredMonthlySip: formatINR(p.requiredMonthlySip),
      requiredLumpsumToday: money(p.requiredLumpsumToday),
      ...(existingSavings ? { existingSavingsFutureValue: money(p.existingSavingsFutureValue) } : {}),
    },
    assumptions: `${inflationPct}% yearly inflation on the goal cost; ${annualReturnPct}% p.a. assumed return; SIP contributions at the start of each month.`,
    note: 'Illustrative; returns are not guaranteed',
  };
}

async function handler(input, ctx) {
  const goalName = readString(input, 'goal_name', { max: 80, defaultValue: 'Goal' });
  const targetAmountToday = readNumber(input, 'target_amount_today', { required: true, min: 1000, max: 100000000000 });
  const years = readNumber(input, 'years', { required: true, min: 0.5, max: 50 });
  const inflationPct = readNumber(input, 'inflation_pct', { min: 0, max: 20, defaultValue: 6 });
  const rate = readIllustrativeReturn(input, 'annual_return_pct', ctx, { defaultValue: 12 });
  const existingSavings = readNumber(input, 'existing_savings', { min: 0, max: 100000000000, defaultValue: 0 });
  if (ctx && ctx.turnState) ctx.turnState.calculations.push('goal');
  const result = calculateGoalPlan({ goalName, targetAmountToday, years, inflationPct, annualReturnPct: rate.value, existingSavings });
  return rate.note ? { ...result, returnRateNote: rate.note, returnPctUsed: rate.value } : result;
}

module.exports = { name, label: 'Goal planner', definition, handler, calculateGoalPlan };
