'use strict';

/**
 * Pure financial math used by the calculator tools and the fallback engine.
 * All results are illustrative - returns are not guaranteed.
 */

const { roundTo } = require('./helpers');

/** Years shown in yearly breakdowns: <= 6 rows, round steps, always includes the final year. */
function breakdownYears(totalYears) {
  const years = Math.max(1, Math.floor(totalYears));
  if (years <= 6) return Array.from({ length: years }, (_, i) => i + 1);
  const step = [2, 5, 10, 15, 20].find((s) => Math.ceil(years / s) <= 6) || Math.ceil(years / 6);
  const rows = [];
  for (let y = step; y < years; y += step) rows.push(y);
  rows.push(years);
  while (rows.length > 6) rows.splice(rows.length - 2, 1);
  return rows;
}

/**
 * Monthly SIP, contributions at the start of each month, optional annual step-up.
 * Without step-up this equals FV = P·((1+r)^n − 1)/r·(1+r), r = annual/12/100.
 */
function sipProjection({ monthlyAmount, annualReturnPct, years, annualStepUpPct = 0 }) {
  const r = annualReturnPct / 12 / 100;
  const months = Math.round(years * 12);
  const step = (annualStepUpPct || 0) / 100;
  const wanted = new Set(breakdownYears(years).map((y) => Math.min(months, y * 12)));
  wanted.add(months);
  if (wanted.size > 6) wanted.delete(Math.max(...[...wanted].filter((m) => m !== months)));
  let balance = 0;
  let invested = 0;
  let contribution = monthlyAmount;
  const rows = [];
  for (let m = 0; m < months; m += 1) {
    if (m > 0 && m % 12 === 0 && step) contribution *= 1 + step;
    invested += contribution;
    balance = (balance + contribution) * (1 + r);
    const done = m + 1;
    if (wanted.has(done)) {
      rows.push({
        year: roundTo(done / 12, 1),
        invested: Math.round(invested),
        value: Math.round(balance),
        monthlyContribution: Math.round(contribution),
      });
    }
  }
  return {
    investedAmount: Math.round(invested),
    estimatedValue: Math.round(balance),
    estimatedGains: Math.round(balance) - Math.round(invested),
    finalMonthlyContribution: Math.round(contribution),
    yearlyBreakdown: rows,
  };
}

/** Closed-form SIP future value (start-of-month contributions). */
function sipFutureValue(monthlyAmount, annualReturnPct, years) {
  const r = annualReturnPct / 12 / 100;
  const n = Math.round(years * 12);
  if (r === 0) return monthlyAmount * n;
  return monthlyAmount * ((Math.pow(1 + r, n) - 1) / r) * (1 + r);
}

/** Monthly SIP (start-of-month) needed to reach `target` in `years`. */
function requiredMonthlySip(target, annualReturnPct, years) {
  if (target <= 0) return 0;
  const r = annualReturnPct / 12 / 100;
  const n = Math.round(years * 12);
  if (n <= 0) return target;
  if (r === 0) return target / n;
  return target / (((Math.pow(1 + r, n) - 1) / r) * (1 + r));
}

/** Lumpsum compounded annually: FV = P(1+r)^n. */
function lumpsumProjection({ amount, annualReturnPct, years }) {
  const r = annualReturnPct / 100;
  const ys = breakdownYears(years).map((y) => Math.min(y, years));
  if (ys[ys.length - 1] !== years) {
    if (ys.length >= 6) ys.pop();
    ys.push(years);
  }
  const rows = ys.map((yy) => ({ year: roundTo(yy, 1), value: Math.round(amount * Math.pow(1 + r, yy)) }));
  const fv = amount * Math.pow(1 + r, years);
  return {
    investedAmount: Math.round(amount),
    estimatedValue: Math.round(fv),
    estimatedGains: Math.round(fv) - Math.round(amount),
    yearlyBreakdown: rows,
  };
}

function goalPlan({ targetAmountToday, years, inflationPct = 6, annualReturnPct = 12, existingSavings = 0 }) {
  const futureCost = targetAmountToday * Math.pow(1 + inflationPct / 100, years);
  const existingFutureValue = existingSavings * Math.pow(1 + annualReturnPct / 100, years);
  const gap = Math.max(0, futureCost - existingFutureValue);
  const monthly = requiredMonthlySip(gap, annualReturnPct, years);
  const lumpsum = gap / Math.pow(1 + annualReturnPct / 100, years);
  return {
    futureCost: Math.round(futureCost),
    existingSavingsFutureValue: Math.round(existingFutureValue),
    shortfall: Math.round(gap),
    requiredMonthlySip: Math.round(monthly),
    requiredLumpsumToday: Math.round(lumpsum),
    totalSipInvestment: Math.round(monthly * Math.round(years * 12)),
    onTrack: gap === 0,
  };
}

/**
 * Retirement corpus = present value at retirement of an inflation-growing annual
 * expense stream (withdrawn at the start of each year) over the retirement years.
 */
function retirementPlan({
  currentAge,
  retirementAge,
  monthlyExpenseToday,
  inflationPct = 6,
  preRetirementReturnPct = 12,
  postRetirementReturnPct = 7,
  lifeExpectancy = 85,
  existingCorpus = 0,
}) {
  const yearsToRetire = retirementAge - currentAge;
  const retirementYears = lifeExpectancy - retirementAge;
  const g = inflationPct / 100;
  const i = postRetirementReturnPct / 100;
  const monthlyAtRetirement = monthlyExpenseToday * Math.pow(1 + g, yearsToRetire);
  const annualAtRetirement = monthlyAtRetirement * 12;
  let corpus;
  if (Math.abs(i - g) < 1e-9) corpus = annualAtRetirement * retirementYears;
  else corpus = (annualAtRetirement * (1 - Math.pow((1 + g) / (1 + i), retirementYears)) / (i - g)) * (1 + i);
  const existingFv = existingCorpus * Math.pow(1 + preRetirementReturnPct / 100, yearsToRetire);
  const gap = Math.max(0, corpus - existingFv);
  const monthlySip = requiredMonthlySip(gap, preRetirementReturnPct, yearsToRetire);
  const lumpsum = gap / Math.pow(1 + preRetirementReturnPct / 100, yearsToRetire);
  return {
    yearsToRetire,
    retirementYears,
    monthlyExpenseAtRetirement: Math.round(monthlyAtRetirement),
    corpusRequired: Math.round(corpus),
    existingCorpusFutureValue: Math.round(existingFv),
    shortfall: Math.round(gap),
    monthlySipRequired: Math.round(monthlySip),
    lumpsumRequiredToday: Math.round(lumpsum),
  };
}

const FALL_POINTS = { sell_all: 0, sell_some: 8, hold: 18, buy_more: 25 };
const INCOME_POINTS = { unstable: 2, stable: 7, very_stable: 10 };
const EXPERIENCE_POINTS = { none: 2, some: 6, experienced: 10 };

/** Risk questionnaire -> score 0-100, profile and an illustrative allocation. */
function riskProfile({ age, investmentHorizonYears, reactionToFall, incomeStability, investmentExperience, dependents }) {
  let agePts;
  if (age < 30) agePts = 25;
  else if (age < 40) agePts = 20;
  else if (age < 50) agePts = 14;
  else if (age < 60) agePts = 8;
  else agePts = 3;
  const h = investmentHorizonYears;
  let horizonPts;
  if (h >= 10) horizonPts = 25;
  else if (h >= 7) horizonPts = 20;
  else if (h >= 5) horizonPts = 15;
  else if (h >= 3) horizonPts = 9;
  else horizonPts = 3;
  let depPts = 3;
  if (dependents != null) depPts = dependents <= 0 ? 5 : dependents <= 2 ? 3 : 1;
  const score = Math.max(
    0,
    Math.min(
      100,
      agePts + horizonPts + (FALL_POINTS[reactionToFall] ?? 8) + (INCOME_POINTS[incomeStability] ?? 7) +
        (EXPERIENCE_POINTS[investmentExperience] ?? 6) + depPts
    )
  );
  let profile = score < 40 ? 'conservative' : score < 70 ? 'moderate' : 'aggressive';
  const capped = [];
  if (h < 3 && profile !== 'conservative') {
    profile = 'conservative';
    capped.push('horizon under 3 years');
  } else if (h < 5 && profile === 'aggressive') {
    profile = 'moderate';
    capped.push('horizon under 5 years');
  }
  let equity = Math.round((15 + score * 0.7) / 5) * 5;
  const bands = { conservative: [15, 35], moderate: [40, 60], aggressive: [65, 80] };
  const [lo, hi] = bands[profile];
  equity = Math.min(hi, Math.max(lo, equity));
  const gold = 10;
  const debt = 100 - equity - gold;
  return {
    score,
    profile,
    illustrativeAllocation: { equityPct: equity, debtPct: debt, goldPct: gold },
    breakdown: {
      age: agePts,
      horizon: horizonPts,
      reactionToFall: FALL_POINTS[reactionToFall] ?? 8,
      incomeStability: INCOME_POINTS[incomeStability] ?? 7,
      experience: EXPERIENCE_POINTS[investmentExperience] ?? 6,
      dependents: depPts,
    },
    cappedBecause: capped,
  };
}

module.exports = {
  breakdownYears,
  sipProjection,
  sipFutureValue,
  requiredMonthlySip,
  lumpsumProjection,
  goalPlan,
  retirementPlan,
  riskProfile,
};
