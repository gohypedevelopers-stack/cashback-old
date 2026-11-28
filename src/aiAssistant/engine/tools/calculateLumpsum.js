'use strict';

const finance = require('./finance');
const { readNumber, readIllustrativeReturn } = require('./validation');
const { formatINR } = require('./helpers');
const { money } = require('./calculateSip');

const name = 'calculate_lumpsum';

const definition = {
  name,
  description:
    'Projects a one-time (lumpsum) investment compounded annually: FV = P(1+r)^n. Use it for every lumpsum projection ' +
    'and quote the preformatted values in `display`. Results are illustrative; the return is an assumption.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      amount: { type: 'number', description: 'One-time investment in rupees, e.g. 200000' },
      annual_return_pct: { type: 'number', description: 'Assumed annual return in percent, e.g. 12. Illustrations are limited to 2-13% (AMFI best practice); higher values are capped and the result says so.' },
      years: { type: 'number', description: 'Holding period in years, e.g. 10' },
    },
    required: ['amount', 'annual_return_pct', 'years'],
    additionalProperties: false,
  },
};

function calculateLumpsum({ amount, annualReturnPct, years }) {
  const p = finance.lumpsumProjection({ amount, annualReturnPct, years });
  return {
    inputs: { amount, annualReturnPct, years },
    investedAmount: p.investedAmount,
    estimatedValue: p.estimatedValue,
    estimatedGains: p.estimatedGains,
    yearlyBreakdown: p.yearlyBreakdown,
    display: {
      amount: formatINR(amount),
      estimatedValue: money(p.estimatedValue),
      estimatedGains: money(p.estimatedGains),
    },
    assumptions: `${annualReturnPct}% p.a. assumed return, compounded annually; before taxes and expenses.`,
    note: 'Illustrative; returns are not guaranteed',
  };
}

async function handler(input, ctx) {
  const amount = readNumber(input, 'amount', { required: true, min: 1000, max: 10000000000 });
  const rate = readIllustrativeReturn(input, 'annual_return_pct', ctx, { required: true });
  const years = readNumber(input, 'years', { required: true, min: 0.5, max: 50 });
  if (ctx && ctx.turnState) ctx.turnState.calculations.push('lumpsum');
  const result = calculateLumpsum({ amount, annualReturnPct: rate.value, years });
  return rate.note ? { ...result, returnRateNote: rate.note, returnPctUsed: rate.value } : result;
}

module.exports = { name, label: 'Lumpsum calculator', definition, handler, calculateLumpsum };
