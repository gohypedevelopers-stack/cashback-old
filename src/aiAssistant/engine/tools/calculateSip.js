'use strict';

const finance = require('./finance');
const { readNumber, readIllustrativeReturn } = require('./validation');
const { formatINR, formatINRShort } = require('./helpers');

const name = 'calculate_sip';

const definition = {
  name,
  description:
    'Projects a monthly SIP (contributions at the start of each month, monthly compounding) with an optional yearly ' +
    'step-up. Use it for every SIP projection instead of doing the maths yourself, and quote the preformatted values in ' +
    '`display`. Results are illustrative: say the return is an assumption, not a guarantee. If the customer gives no ' +
    'return rate, use 12 for equity mutual funds and mention that it is assumed.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      monthly_amount: { type: 'number', description: 'Monthly SIP amount in rupees, e.g. 5000' },
      annual_return_pct: { type: 'number', description: 'Assumed annual return in percent, e.g. 12. Illustrations are limited to 2-13% (AMFI best practice); higher values are capped and the result says so.' },
      years: { type: 'number', description: 'Investment duration in years, e.g. 10' },
      annual_step_up_pct: { type: 'number', description: 'Optional yearly increase of the SIP amount in percent, e.g. 10' },
    },
    required: ['monthly_amount', 'annual_return_pct', 'years'],
    additionalProperties: false,
  },
};

function money(v) {
  return v >= 100000 ? `${formatINRShort(v)} (${formatINR(v)})` : formatINR(v);
}

function calculateSip({ monthlyAmount, annualReturnPct, years, annualStepUpPct = 0 }) {
  const p = finance.sipProjection({ monthlyAmount, annualReturnPct, years, annualStepUpPct });
  return {
    inputs: { monthlyAmount, annualReturnPct, years, annualStepUpPct },
    investedAmount: p.investedAmount,
    estimatedValue: p.estimatedValue,
    estimatedGains: p.estimatedGains,
    ...(annualStepUpPct ? { finalMonthlyContribution: p.finalMonthlyContribution } : {}),
    yearlyBreakdown: p.yearlyBreakdown.map(({ year, invested, value }) => ({ year, invested, value })),
    display: {
      monthlyAmount: formatINR(monthlyAmount),
      investedAmount: money(p.investedAmount),
      estimatedValue: money(p.estimatedValue),
      estimatedGains: money(p.estimatedGains),
      ...(annualStepUpPct ? { finalMonthlyContribution: formatINR(p.finalMonthlyContribution) } : {}),
    },
    assumptions:
      `${annualReturnPct}% p.a. assumed return, compounded monthly; contributions at the start of each month` +
      `${annualStepUpPct ? `; SIP increased by ${annualStepUpPct}% every year` : ''}; before taxes, exit loads and expenses.`,
    note: 'Illustrative; returns are not guaranteed',
  };
}

async function handler(input, ctx) {
  const monthlyAmount = readNumber(input, 'monthly_amount', { required: true, min: 100, max: 10000000 });
  const rate = readIllustrativeReturn(input, 'annual_return_pct', ctx, { required: true });
  const years = readNumber(input, 'years', { required: true, min: 0.5, max: 50 });
  const annualStepUpPct = readNumber(input, 'annual_step_up_pct', { min: 0, max: 50, defaultValue: 0 });
  if (ctx && ctx.turnState) ctx.turnState.calculations.push('sip');
  const result = calculateSip({ monthlyAmount, annualReturnPct: rate.value, years, annualStepUpPct });
  return rate.note ? { ...result, returnRateNote: rate.note, returnPctUsed: rate.value } : result;
}

module.exports = { name, label: 'SIP calculator', definition, handler, calculateSip, money };
