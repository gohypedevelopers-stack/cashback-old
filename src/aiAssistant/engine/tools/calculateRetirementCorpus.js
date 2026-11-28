'use strict';

const finance = require('./finance');
const { readNumber, ToolInputError, readIllustrativeReturn } = require('./validation');
const { formatINR } = require('./helpers');
const { money } = require('./calculateSip');

const name = 'calculate_retirement_corpus';

const definition = {
  name,
  description:
    'Estimates the retirement corpus needed to cover monthly expenses (inflated to retirement and growing with ' +
    'inflation afterwards) until life expectancy, and the monthly SIP / one-time investment needed to build it. ' +
    'Defaults: inflation 6%, pre-retirement return 12%, post-retirement return 7%, life expectancy 85, existing ' +
    'corpus 0 - mention the defaults you relied on. Quote the preformatted values in `display`; results are illustrative.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      current_age: { type: 'integer', description: 'Current age in years' },
      retirement_age: { type: 'integer', description: 'Planned retirement age, e.g. 60' },
      monthly_expense_today: { type: 'number', description: "Monthly household expenses in today's rupees" },
      inflation_pct: { type: 'number', description: 'Yearly inflation in percent (default 6)' },
      pre_retirement_return_pct: { type: 'number', description: 'Assumed return until retirement in percent (default 12; limited to 2-13%, AMFI best practice).' },
      post_retirement_return_pct: { type: 'number', description: 'Assumed return after retirement in percent (default 7; limited to 2-13%, AMFI best practice).' },
      life_expectancy: { type: 'integer', description: 'Plan until this age (default 85)' },
      existing_corpus: { type: 'number', description: 'Retirement savings already built, in rupees (default 0)' },
    },
    required: ['current_age', 'retirement_age', 'monthly_expense_today'],
    additionalProperties: false,
  },
};

function calculateRetirementCorpus(params) {
  const p = finance.retirementPlan(params);
  return {
    inputs: params,
    yearsToRetire: p.yearsToRetire,
    retirementYears: p.retirementYears,
    monthlyExpenseAtRetirement: p.monthlyExpenseAtRetirement,
    corpusRequired: p.corpusRequired,
    existingCorpusFutureValue: p.existingCorpusFutureValue,
    shortfall: p.shortfall,
    monthlySipRequired: p.monthlySipRequired,
    lumpsumRequiredToday: p.lumpsumRequiredToday,
    display: {
      monthlyExpenseToday: formatINR(params.monthlyExpenseToday),
      monthlyExpenseAtRetirement: formatINR(p.monthlyExpenseAtRetirement),
      corpusRequired: money(p.corpusRequired),
      monthlySipRequired: formatINR(p.monthlySipRequired),
      lumpsumRequiredToday: money(p.lumpsumRequiredToday),
      ...(params.existingCorpus ? { existingCorpusFutureValue: money(p.existingCorpusFutureValue) } : {}),
    },
    assumptions:
      `${params.inflationPct}% inflation; ${params.preRetirementReturnPct}% p.a. before and ${params.postRetirementReturnPct}% ` +
      `p.a. after retirement; expenses covered from age ${params.retirementAge} to ${params.lifeExpectancy}.`,
    note: 'Illustrative; returns are not guaranteed',
  };
}

async function handler(input, ctx) {
  const currentAge = readNumber(input, 'current_age', { required: true, min: 18, max: 79, integer: true });
  const retirementAge = readNumber(input, 'retirement_age', { required: true, min: 30, max: 80, integer: true });
  if (retirementAge <= currentAge) throw new ToolInputError('retirement_age must be greater than current_age', 'retirement_age');
  const monthlyExpenseToday = readNumber(input, 'monthly_expense_today', { required: true, min: 1000, max: 100000000 });
  const inflationPct = readNumber(input, 'inflation_pct', { min: 0, max: 15, defaultValue: 6 });
  const preRate = readIllustrativeReturn(input, 'pre_retirement_return_pct', ctx, { defaultValue: 12 });
  const postRate = readIllustrativeReturn(input, 'post_retirement_return_pct', ctx, { defaultValue: 7 });
  const preRetirementReturnPct = preRate.value;
  const postRetirementReturnPct = postRate.value;
  const returnRateNote = [preRate.note, postRate.note].filter(Boolean).join(' ') || null;
  const lifeExpectancy = readNumber(input, 'life_expectancy', { min: 50, max: 105, integer: true, defaultValue: 85 });
  if (lifeExpectancy <= retirementAge) throw new ToolInputError('life_expectancy must be greater than retirement_age', 'life_expectancy');
  const existingCorpus = readNumber(input, 'existing_corpus', { min: 0, max: 100000000000, defaultValue: 0 });
  if (ctx && ctx.turnState) ctx.turnState.calculations.push('retirement');
  const result = calculateRetirementCorpus({
    currentAge,
    retirementAge,
    monthlyExpenseToday,
    inflationPct,
    preRetirementReturnPct,
    postRetirementReturnPct,
    lifeExpectancy,
    existingCorpus,
  });
  return returnRateNote ? { ...result, returnRateNote } : result;
}

module.exports = { name, label: 'Retirement planner', definition, handler, calculateRetirementCorpus };
