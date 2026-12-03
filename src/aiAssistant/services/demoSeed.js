'use strict';

/**
 * Demo seed: realistic, clearly-marked SAMPLE data so the advisor console has something to show.
 *
 *   seed({ store, tenantKeys, now }) -> { summary: { [tenantKey]: { conversations, messages, leads, bookings } }, skipped }
 *
 * - Every seeded conversation carries metadata.sample = true (the console can badge it; WhatsApp
 *   sends to sample conversations are always suppressed).
 * - People are fictional ("Ananya R."); WhatsApp numbers use the +91 00000 xxxxx range, which is
 *   not an assignable Indian mobile range, so nothing can ever reach a real person. The digit after
 *   the prefix identifies the tenant (SAMPLE_PHONE_TENANT_DIGIT), so tenants never share a number.
 * - Idempotent: a conversation that already has messages is skipped.
 * - Uses ONLY the store it is given (never getStore()), so it is safe to call while the store
 *   singleton is still initialising.
 */

const {
  ensureDefaultAdvisors,
  buildSlotId,
  istDayStartMs,
  istParts,
  formatSlotLabel,
  formatDayLabel,
  formatTimeLabel,
  intervalsFor,
  isAlignedToWorkingHours,
  slotMinutesOf,
} = require('./bookingService');

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MODEL = 'claude-opus-5-5';
const SAMPLE_PHONE_PREFIX = '9100000'; // +91 00000 xxxxx: never assigned to a real subscriber
// Digit that follows SAMPLE_PHONE_PREFIX in a tenant's sample numbers (unknown tenants: 9).
const SAMPLE_PHONE_TENANT_DIGIT = { 'assured-rewards': '1', 'bajaj-capital-demo': '2', 'shahani-group-demo': '3' };
const UNKNOWN_TENANT_PHONE_DIGIT = '9';
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const TOOL_LABELS = {
  search_knowledge_base: 'Knowledge base search',
  get_my_rewards_account: 'Rewards account lookup',
  calculate_sip: 'SIP calculator',
  calculate_lumpsum: 'Lumpsum calculator',
  calculate_goal_plan: 'Goal planner',
  calculate_retirement_corpus: 'Retirement planner',
  assess_risk_profile: 'Risk profiler',
  update_lead_profile: 'Lead profile update',
  get_available_slots: 'Slot finder',
  book_advisor_call: 'Call booking',
  cancel_advisor_call: 'Call cancellation',
  escalate_to_human: 'Human handoff',
  create_support_ticket: 'Support ticket',
  find_courses: 'Course finder',
};

const MF_DISCLAIMER = '_Mutual fund investments are subject to market risks, read all scheme related documents carefully._';

// ---------------------------------------------------------------------------
// Numbers (computed, so every figure in the sample chats is internally consistent)
// ---------------------------------------------------------------------------

const sipFutureValue = (monthly, years, annualPct) => {
  const i = annualPct / 12 / 100;
  const n = years * 12;
  return monthly * ((Math.pow(1 + i, n) - 1) / i) * (1 + i);
};

const stepUpSipValue = (monthly, years, annualPct, stepPct) => {
  const i = annualPct / 12 / 100;
  let value = 0;
  let amount = monthly;
  for (let year = 0; year < years; year += 1) {
    for (let month = 0; month < 12; month += 1) value = (value + amount) * (1 + i);
    amount *= 1 + stepPct / 100;
  }
  return value;
};

const sipNeeded = (target, years, annualPct) => target / sipFutureValue(1, years, annualPct);

const roundTo = (value, step) => Math.round(value / step) * step;

const inr = (value) => {
  const n = Number(value) || 0;
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} crore`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1).replace(/\.0$/, '')} lakh`;
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
};

const FIG = (() => {
  const sip15 = sipFutureValue(10000, 15, 12);
  const goalPlain = sipNeeded(5000000, 14, 12);
  const goalCost = 5000000 * Math.pow(1.08, 14);
  const expensesAt60 = 60000 * Math.pow(1.06, 25);
  const corpus = ((expensesAt60 * 12) * (1 - Math.pow(1.06 / 1.07, 25))) / (0.07 - 0.06);
  return {
    sip15,
    sip15Invested: 10000 * 12 * 15,
    sip15StepUp: stepUpSipValue(10000, 15, 12, 10),
    goalPlainSip: roundTo(goalPlain, 100),
    goalCost,
    goalInflatedSip: roundTo(sipNeeded(goalCost, 14, 12), 100),
    expensesAt60,
    corpus,
    retirementSip: roundTo(sipNeeded(corpus, 25, 12), 100),
    lumpsum10: 500000 * Math.pow(1.12, 10),
  };
})();

// ---------------------------------------------------------------------------
// Deterministic pseudo-random numbers (same seed -> same sample data)
// ---------------------------------------------------------------------------

const hashString = (value) => {
  let h = 2166136261;
  for (const char of String(value)) {
    h ^= char.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const rng = (seedText) => {
  let a = hashString(seedText) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const between = (random, min, max) => Math.round(min + random() * (max - min));

const costUsd = (usage) => {
  try {
    const { computeCostUsd } = require('../llm/claudeClient');
    if (typeof computeCostUsd === 'function') return Number(computeCostUsd(usage, MODEL).toFixed(6));
  } catch {
    // engine module unavailable: same Claude Opus 5.5 rates per million tokens
  }
  const cost = (usage.inputTokens * 4 + usage.outputTokens * 20 + usage.cacheReadTokens * 0.2 + usage.cacheWriteTokens * 5) / 1e6;
  return Number(cost.toFixed(6));
};

// ---------------------------------------------------------------------------
// Sample conversations
//   turn kinds: { c } customer text · { tap: 'buttons'|'list' } customer tap · { ai } AI turn ·
//               { notice, event, agent } system notice · { agent, name } advisor message
//   Slot rows / booking cards are generated from the conversation's booking.
// ---------------------------------------------------------------------------

const wealthConversations = () => [
  {
    key: 'bc-01',
    name: 'Ananya R.',
    channel: 'whatsapp',
    start: { day: -2, at: '11:05' },
    summary: 'Wants a ₹10k/month SIP for 15 years; video call booked with Priya.',
    tags: ['sip', 'high-intent'],
    lead: {
      stage: 'booked',
      score: 86,
      fields: {
        age: 29, city: 'Pune', occupation: 'Product designer', monthlyIncome: 120000, investmentAmount: 10000,
        investmentFrequency: 'monthly_sip', investmentHorizonYears: 15, goals: ['Wealth creation'], riskProfile: 'moderate',
        interests: ['SIP', 'Mutual funds'],
      },
    },
    booking: { day: 1, at: '11:00', advisor: 0, mode: 'video', status: 'confirmed', topic: 'SIP plan: ₹10k/month for 15 years' },
    turns: [
      { c: "Hi! I'm 29 and want to start investing. How does a SIP work?" },
      {
        ai: "Great time to start, Ananya! 🙌 A *SIP (Systematic Investment Plan)* invests a fixed amount in a mutual fund every month. You buy more units when markets dip and fewer when they rise (rupee-cost averaging), and you can start with as little as ₹500 and pause or stop any time.\n\nHow much would you like to invest each month, and for how long?",
        intent: 'sip_info',
        tools: [['search_knowledge_base', { query: 'how does a SIP work' }, '3 articles: SIP basics, rupee-cost averaging, minimum amounts']],
        kb: ['sip', 'systematic'],
        buttons: ['₹5,000 a month', '₹10,000 a month', 'Not sure yet'],
      },
      { c: '10k per month for 15 years. What could that become?' },
      {
        ai: `Here's a rough picture at an assumed *12% p.a.* return:\n\n• You invest: *${inr(FIG.sip15Invested)}*\n• Estimated value after 15 years: *${inr(FIG.sip15)}*\n• Estimated gains: *${inr(FIG.sip15 - FIG.sip15Invested)}*\n\nStepping the SIP up by 10% every year could take it to about *${inr(FIG.sip15StepUp)}*.\n\n${MF_DISCLAIMER}\n\nWould you like an advisor to suggest the right funds for you?`,
        intent: 'sip_calculation',
        tools: [
          ['calculate_sip', { monthly_amount: 10000, years: 15, expected_return_pct: 12 }, `future value ${inr(FIG.sip15)}; invested ${inr(FIG.sip15Invested)}`],
          ['update_lead_profile', { age: 29, investment_amount: 10000, investment_frequency: 'monthly_sip', investment_horizon_years: 15 }, 'lead updated (score 58, engaged)'],
        ],
        guardrails: ['disclaimer_added'],
        buttons: ['Book a free call', 'Check risk profile'],
      },
      { tap: 'buttons', title: 'Book a free call' },
      {
        ai: 'Sure! Here are the next open slots with our Advisor Desk 👇 Pick one that suits you.',
        intent: 'book_call',
        tools: [['get_available_slots', {}, '8 slots over 3 days']],
        slotList: true,
      },
      { tap: 'list' },
      {
        ai: "You're all set, Ananya! ✅ *Priya Nair* (Senior Wealth Advisor) will meet you on a video call. I'll send a reminder here an hour before.",
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Ananya', topic: 'SIP plan: ₹10k/month for 15 years', mode: 'video' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
  {
    key: 'bc-02',
    name: 'Vikram S.',
    channel: 'simulator',
    start: { day: -1, at: '18:40' },
    summary: 'Old regime; ₹90k of 80C room left. Considering an ELSS SIP.',
    tags: ['tax'],
    lead: { stage: 'engaged', score: 42, fields: { occupation: 'Salaried', goals: ['Tax saving'], interests: ['ELSS', '80C'] } },
    turns: [
      { c: "How can I save tax under 80C? I'm salaried." },
      {
        ai: "Under the *old tax regime*, Section 80C lets you deduct up to *₹1.5 lakh* a year. Popular options:\n\n• *ELSS mutual funds*: shortest lock-in (3 years), market-linked\n• *PPF*: 15-year, government-backed\n• EPF, life-insurance premiums, 5-year tax-saver FDs, home-loan principal, children's tuition fees\n\nThe *new regime* (now the default) doesn't allow 80C deductions, so it's worth comparing both. Which regime are you on?",
        intent: 'tax_saving',
        tools: [['search_knowledge_base', { query: '80C tax saving options salaried' }, '2 articles: Section 80C, old vs new regime']],
        kb: ['80c', 'tax'],
      },
      { c: 'Old regime. Already have 60k going to EPF' },
      {
        ai: 'Then you have about *₹90,000* of 80C room left this year. An ELSS SIP of *₹7,500 a month* would use it fully while staying invested for growth. NPS can add an extra *₹50,000* deduction under Section 80CCD(1B).\n\nWant me to show what ₹7,500 a month in ELSS could grow to?',
        intent: 'tax_saving',
        tools: [['update_lead_profile', { occupation: 'Salaried', goals: ['Tax saving'] }, 'lead updated (score 42, engaged)']],
        buttons: ['Show the numbers', 'Talk to an advisor'],
      },
      { c: 'maybe later, thanks!' },
      { ai: "Anytime, Vikram! 🙏 Remember, 80C investments must be made by 31 March. Message me whenever you're ready.", intent: 'thanks' },
    ],
  },
  {
    key: 'bc-03',
    name: 'Meera K.',
    channel: 'whatsapp',
    start: { minutesAgo: 150 },
    summary: 'Retirement plan at 35 (needs ~₹6.5 Cr). Has ₹12L EPF + ₹5L FDs. Call today with Rohit.',
    tags: ['retirement', 'high-intent'],
    lead: {
      stage: 'booked',
      score: 90,
      fields: {
        age: 35, city: 'Bengaluru', occupation: 'IT manager', monthlyIncome: 220000, investmentHorizonYears: 25,
        investmentFrequency: 'monthly_sip', investmentAmount: FIG.retirementSip, goals: ['Retirement'], riskProfile: 'moderate',
        interests: ['Retirement planning', 'NPS'], notes: 'Existing savings: ₹12L EPF, ₹5L FDs (sample)',
      },
    },
    booking: { today: true, advisor: 1, mode: 'phone', status: 'confirmed', topic: 'Retirement plan: target ~₹6.5 crore by 60' },
    turns: [
      { c: 'Namaste. I am 35 and my monthly expenses are about 60,000. How much do I need to retire at 60?' },
      {
        ai: `Namaste Meera 🙏 With 6% inflation, ₹60,000 a month today becomes about *${inr(FIG.expensesAt60)} a month* by age 60. To fund 25 years of retirement you'd need a corpus of roughly *${inr(FIG.corpus)}*.\n\nA SIP of about *₹${FIG.retirementSip.toLocaleString('en-IN')} a month* at an assumed 12% p.a. gets you there (less if you already have savings or EPF).\n\n${MF_DISCLAIMER}`,
        intent: 'retirement',
        tools: [[
          'calculate_retirement_corpus',
          { current_age: 35, retirement_age: 60, monthly_expenses: 60000, inflation_pct: 6, expected_return_pct: 12 },
          `corpus ${inr(FIG.corpus)}; SIP ₹${FIG.retirementSip.toLocaleString('en-IN')}/month`,
        ]],
        guardrails: ['disclaimer_added'],
      },
      { c: 'I already have 12 lakh in EPF and 5 lakh in FDs. Can an advisor look at all this?' },
      {
        ai: "Absolutely, that changes the picture nicely 👍 Our *Tax & Retirement Specialist* can build a complete plan with you. Here are today's open slots 👇",
        intent: 'book_call',
        tools: [
          ['update_lead_profile', { age: 35, goals: ['Retirement'], notes: 'EPF 12L, FD 5L' }, 'lead updated (score 74, qualified)'],
          ['get_available_slots', { preferred_day: 'today' }, '4 slots today'],
        ],
        slotList: true,
      },
      { tap: 'list' },
      {
        ai: '*Booked* ✅ Rohit Verma will call you on this number. Keep your EPF and FD details handy so he can include them in your plan.',
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Meera', topic: 'Retirement plan', mode: 'phone' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
  {
    key: 'bc-04',
    name: 'Arjun P.',
    channel: 'whatsapp',
    start: { day: -3, at: '20:10' },
    summary: "Daughter's college fund: ₹50L in 14 years. Evening video call with Priya.",
    tags: ['goal', 'child-education'],
    lead: {
      stage: 'booked',
      score: 81,
      fields: {
        age: 34, city: 'Ahmedabad', occupation: 'Business owner', goals: ['Child education'], investmentHorizonYears: 14,
        investmentFrequency: 'monthly_sip', investmentAmount: FIG.goalInflatedSip, riskProfile: 'moderate', interests: ['Goal planning'],
      },
    },
    booking: { day: 2, at: '17:30', advisor: 0, mode: 'video', status: 'confirmed', topic: "Daughter's education fund" },
    turns: [
      { c: 'My daughter is 4. I want 50 lakh for her college in 14 years. How much should I invest every month?' },
      {
        ai: `Lovely goal, Arjun 👧🎓 To reach *₹50 lakh in 14 years* at an assumed 12% p.a., you'd need a SIP of about *₹${FIG.goalPlainSip.toLocaleString('en-IN')} a month*.\n\nIf education costs keep rising ~8% a year, a course that costs ₹50 lakh today may cost about *${inr(FIG.goalCost)}* by then. Planning for that needs about *₹${FIG.goalInflatedSip.toLocaleString('en-IN')} a month*.\n\nWould you like an advisor to split this between equity and debt funds?`,
        intent: 'goal_planning',
        tools: [[
          'calculate_goal_plan',
          { target_amount: 5000000, years: 14, expected_return_pct: 12, inflation_pct: 8 },
          `SIP ₹${FIG.goalPlainSip.toLocaleString('en-IN')} (today's cost) / ₹${FIG.goalInflatedSip.toLocaleString('en-IN')} (inflation-adjusted)`,
        ]],
        guardrails: ['disclaimer_added'],
        buttons: ['Yes, book a call', 'Show other options'],
      },
      { c: 'Yes please. Evenings work best for me' },
      {
        ai: 'Here are the next evening slots 👇',
        intent: 'book_call',
        tools: [['get_available_slots', { period: 'evening' }, '6 evening slots']],
        slotList: true,
      },
      { tap: 'list' },
      {
        ai: "Done! ✅ Video call with *Priya Nair*. I've shared your goal with her so she comes prepared.",
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Arjun', topic: "Daughter's education fund", mode: 'video' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
  {
    key: 'bc-05',
    name: 'Farah N.',
    channel: 'whatsapp',
    start: { minutesAgo: 70 },
    status: 'human_takeover',
    agentName: 'Sana',
    unread: 1,
    summary: 'Term insurance (~₹2 Cr cover). Asked for a person; Sana is handling it live.',
    tags: ['insurance', 'handoff'],
    metadataExtra: { needsHuman: true, needsHumanReason: 'Wants a term-insurance comparison', needsHumanUrgency: 'normal' },
    lead: {
      stage: 'qualified',
      score: 68,
      fields: { age: 32, monthlyIncome: 150000, occupation: 'Consultant', city: 'Mumbai', goals: ['Family protection'], interests: ['Term insurance'] },
    },
    booking: { day: 1, at: '16:00', advisor: 2, mode: 'phone', status: 'confirmed', topic: 'Term insurance comparison', source: 'console' },
    turns: [
      { c: "I need a term insurance plan. I'm 32, non-smoker, earning 18 LPA. How much cover should I take?" },
      {
        ai: 'A common rule of thumb is cover of *10–15× your annual income*, so roughly *₹1.8–2.7 crore* for you, plus any outstanding loans. Premiums are lowest when you lock in young and healthy.\n\nWould you like a protection specialist to compare plans for you?',
        intent: 'insurance',
        tools: [['search_knowledge_base', { query: 'term insurance how much cover' }, '2 articles: term cover sizing, riders']],
        kb: ['term', 'insurance'],
        buttons: ['Yes, connect me', 'Not now'],
      },
      { c: 'Yes, connect me with a person please' },
      {
        ai: "Sure, Farah! I've alerted our Advisor Desk 🙏 A specialist will join this chat shortly.",
        intent: 'human_agent',
        tools: [['escalate_to_human', { reason: 'Wants a term-insurance comparison', urgency: 'normal' }, 'advisor desk notified']],
      },
      { notice: true, event: 'takeover', agent: 'Sana' },
      {
        agent: 'Hi Farah, Sana here 👋 For ₹2 crore of cover till 65, premiums for a healthy non-smoker your age usually start around ₹1,500–2,000 a month. Do you have any cover through your employer?',
        name: 'Sana',
      },
      { c: 'Yes, 20 lakh group cover from office. Can we talk tomorrow evening?' },
    ],
  },
  {
    key: 'bc-06',
    name: 'Rahul D.',
    channel: 'simulator',
    start: { day: -4, at: '13:20' },
    summary: 'Aggressive risk profile (82/100); wants an equity-heavy mix.',
    tags: ['risk-profile'],
    lead: {
      stage: 'qualified',
      score: 64,
      fields: { age: 27, riskProfile: 'aggressive', riskScore: 82, investmentHorizonYears: 10, goals: ['Wealth creation'], interests: ['Equity funds'] },
    },
    turns: [
      { c: "What's my risk profile?" },
      {
        ai: "Let's find out with 3 quick questions 🙂\n\n1️⃣ How long can you stay invested? (under 3 yrs / 3–7 yrs / 7+ yrs)\n2️⃣ If your portfolio fell 20% in a month, would you sell, hold or buy more?\n3️⃣ What matters more to you: steady returns or maximum growth?",
        intent: 'risk_profile',
      },
      { c: "7+ years, I'd buy more, max growth" },
      {
        ai: "You're an *Aggressive* investor (score 82/100) 🚀 You're comfortable riding out ups and downs for higher long-term growth. A typical mix: *75–85% equity* (flexi-cap, large & mid-cap) and *15–25% debt*.\n\n_This is an indicative profile, not investment advice._ Want an advisor to build a portfolio around it?",
        intent: 'risk_profile',
        tools: [
          ['assess_risk_profile', { horizon: '7_plus_years', drawdown_reaction: 'buy_more', priority: 'growth' }, 'aggressive (82/100)'],
          ['update_lead_profile', { risk_profile: 'aggressive', risk_score: 82 }, 'lead updated (score 64, qualified)'],
        ],
        buttons: ['Book a free call', 'Explain the mix'],
      },
      { tap: 'buttons', title: 'Explain the mix' },
      {
        ai: "• *Equity (75–85%)*: the growth engine; flexi-cap funds spread your money across company sizes\n• *Debt (15–25%)*: cushions market falls and covers near-term needs\n• *Rebalance once a year* back to your target mix\n\nShall I book a call to pick specific funds?",
        intent: 'market_query',
        tools: [['search_knowledge_base', { query: 'asset allocation aggressive investor' }, '2 articles: asset allocation, rebalancing']],
        kb: ['asset', 'allocation'],
      },
    ],
  },
  {
    key: 'bc-07',
    name: 'Sneha T.',
    channel: 'whatsapp',
    start: { day: -5, at: '10:30' },
    summary: 'Invested ₹5L bonus via STP after the advisor call. Converted.',
    tags: ['lumpsum', 'converted'],
    lead: {
      stage: 'converted',
      score: 94,
      fields: {
        age: 31, city: 'Hyderabad', occupation: 'Doctor', investmentAmount: 500000, investmentFrequency: 'lumpsum',
        investmentHorizonYears: 10, goals: ['Wealth creation'], riskProfile: 'moderate', interests: ['Lumpsum', 'STP'],
        notes: 'Invested the ₹5L bonus via STP into a flexi-cap fund (sample)',
      },
    },
    booking: { day: -3, at: '12:00', advisor: 0, mode: 'phone', status: 'completed', topic: 'Investing a ₹5 lakh bonus' },
    turns: [
      { c: 'I got a bonus of 5 lakh. Should I invest it all at once?' },
      {
        ai: `Congrats on the bonus, Sneha! 🎉 Invested for 10 years at an assumed 12% p.a., ₹5 lakh could grow to about *${inr(FIG.lumpsum10)}*.\n\nIf markets feel expensive, a *Systematic Transfer Plan (STP)* parks the money in a liquid fund and moves it into equity over 6–12 months, smoothing your entry price.\n\n${MF_DISCLAIMER}\n\nWant an advisor to suggest the split?`,
        intent: 'lumpsum',
        tools: [
          ['calculate_lumpsum', { amount: 500000, years: 10, expected_return_pct: 12 }, `future value ${inr(FIG.lumpsum10)}`],
          ['search_knowledge_base', { query: 'lumpsum vs STP' }, '2 articles: lumpsum vs SIP, STP'],
        ],
        kb: ['lumpsum', 'stp'],
        guardrails: ['disclaimer_added'],
      },
      { c: 'Yes, book a call this week' },
      { ai: 'Here you go 👇', intent: 'book_call', tools: [['get_available_slots', { preferred_day: 'this_week' }, '8 slots']], slotList: true },
      { tap: 'list' },
      {
        ai: 'Booked ✅ *Priya Nair* will call you. Have a great day, Sneha!',
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Sneha', topic: 'Investing a ₹5 lakh bonus', mode: 'phone' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
  {
    key: 'bc-08',
    name: 'Karan M.',
    channel: 'whatsapp',
    start: { day: -6, at: '21:05' },
    language: 'hi',
    summary: 'Hinglish: wants to start a ₹2,000 SIP, still deciding.',
    tags: ['sip', 'hinglish'],
    lead: { stage: 'new', score: 18, fields: { investmentAmount: 2000, investmentFrequency: 'monthly_sip', interests: ['SIP'] } },
    turns: [
      { c: 'SIP kya hota hai? 2000 se start kar sakte hai?' },
      {
        ai: 'Bilkul! 🙂 *SIP* matlab har mahine ek fixed amount mutual fund mein invest karna. Kai funds mein *₹500 se* bhi shuru kar sakte hain, toh ₹2,000 se aaram se start ho jayega.\n\nAap kitne saal ke liye invest karna chahenge?',
        intent: 'sip_info',
        tools: [['search_knowledge_base', { query: 'SIP kya hai minimum amount' }, '2 articles: SIP basics, minimum SIP amount']],
        kb: ['sip'],
      },
      { c: 'abhi pata nahi, sochta hu' },
      { ai: "Koi baat nahi! Jab bhi ready ho, bas 'SIP' likh kar bhejiye, main poora calculation kar dunga 📊", intent: 'other' },
    ],
  },
  {
    key: 'bc-09',
    name: 'Pooja G.',
    channel: 'simulator',
    start: { day: -2, at: '16:45' },
    summary: 'Pausing SIP during a job change; asked about EPF transfer.',
    tags: ['sip', 'epf'],
    lead: { stage: 'engaged', score: 38, fields: { occupation: 'Analyst', interests: ['SIP', 'EPF'] } },
    turns: [
      { c: 'Can I pause my SIP for 3 months? Job change happening' },
      {
        ai: "Yes, most fund houses let you *pause a SIP* for a few months without any penalty, and it restarts automatically. You could also lower the amount instead. Your existing units stay invested the whole time.\n\nAll the best with the new job, Pooja! 🎉 Would you like tips on moving your EPF?",
        intent: 'sip_info',
        tools: [['search_knowledge_base', { query: 'pause SIP' }, '1 article: pausing or stopping a SIP']],
        kb: ['sip', 'pause'],
        buttons: ['EPF transfer tips', 'No thanks'],
      },
      { tap: 'buttons', title: 'EPF transfer tips' },
      {
        ai: "When you switch jobs, *transfer* your EPF instead of withdrawing it, so the interest and tax benefits continue:\n\n1. Check your UAN is linked to Aadhaar and your bank account\n2. Share your UAN with the new employer\n3. Raise the transfer on the EPFO member portal\n\nIt usually completes within a few weeks.",
        intent: 'retirement',
        tools: [['search_knowledge_base', { query: 'EPF transfer job change' }, '1 article: EPF basics']],
        kb: ['epf'],
      },
    ],
  },
  {
    key: 'bc-10',
    name: 'Imran A.',
    channel: 'whatsapp',
    start: { day: -4, at: '19:30' },
    status: 'closed',
    summary: 'Unhappy with a negative year; declined a portfolio review.',
    tags: ['complaint'],
    lead: { stage: 'lost', score: 8, fields: { interests: ['Equity funds'] } },
    turns: [
      { c: 'My fund gave negative returns this year. This is useless' },
      {
        ai: "I understand the frustration, Imran. Equity funds can fall in any single year; that's normal market volatility, and long-term returns come from staying invested through these phases. It helps to compare your fund with its benchmark and category over 3–5 years.\n\nWould you like an advisor to review your portfolio with you?",
        intent: 'complaint',
        tools: [['search_knowledge_base', { query: 'negative returns equity fund short term' }, '2 articles: volatility, reviewing fund performance']],
        kb: ['volatility', 'performance'],
        buttons: ['Review my portfolio', 'Not interested'],
      },
      { tap: 'buttons', title: 'Not interested' },
      { ai: "No problem at all. If you ever want a second opinion, just type *advisor* and I'll set it up 🙏", intent: 'other' },
    ],
  },
  {
    key: 'bc-11',
    name: 'Devika J.',
    channel: 'whatsapp',
    start: { day: -6, at: '12:10' },
    summary: 'NPS vs PPF for retirement. Missed the call; needs a follow-up.',
    tags: ['retirement', 'follow-up'],
    lead: {
      stage: 'booked',
      score: 72,
      fields: { age: 41, city: 'Chennai', occupation: 'School principal', goals: ['Retirement'], interests: ['NPS', 'PPF'], notes: 'Missed the call; follow up (sample)' },
    },
    booking: { day: -2, at: '15:00', advisor: 1, mode: 'phone', status: 'no_show', topic: 'NPS vs PPF for retirement' },
    turns: [
      { c: 'Is NPS better than PPF for retirement?' },
      {
        ai: "Both are solid; they just do different jobs:\n\n• *PPF*: guaranteed, tax-free interest, 15-year lock-in, up to ₹1.5 lakh a year (80C)\n• *NPS*: market-linked (you choose the equity share), extra *₹50,000* deduction under 80CCD(1B); at 60 up to 60% can be withdrawn tax-free and the rest buys an annuity\n\nMany people use PPF for safety and NPS for growth. Want a specialist to suggest your mix?",
        intent: 'retirement',
        tools: [['search_knowledge_base', { query: 'NPS vs PPF retirement' }, '2 articles: NPS, PPF']],
        kb: ['nps', 'ppf'],
      },
      { c: 'Yes, any afternoon works' },
      { ai: 'Here are the next afternoon slots 👇', intent: 'book_call', tools: [['get_available_slots', { period: 'afternoon' }, '6 slots']], slotList: true },
      { tap: 'list' },
      {
        ai: 'Booked ✅ *Rohit Verma*, our Tax & Retirement Specialist, will call you.',
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Devika', topic: 'NPS vs PPF for retirement', mode: 'phone' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
  {
    key: 'bc-12',
    name: 'Nikhil B.',
    channel: 'whatsapp',
    start: { minutesAgo: 9 },
    unread: 2,
    summary: 'Saving for a car in 2 years; comparing FDs and mutual funds.',
    tags: ['new'],
    lead: { stage: 'new', score: 12, fields: { goals: ['Car purchase'], investmentHorizonYears: 2 } },
    turns: [
      { c: 'Hi' },
      { ai: 'WELCOME', intent: 'greeting', buttonsFromTenant: true },
      { c: 'Which is better, mutual funds or FD? Saving for a car in 2 years' },
      {
        ai: 'For a *2-year* goal, safety matters more than growth:\n\n• *Fixed or recurring deposits*: guaranteed returns, ideal for money you need soon\n• *Short-duration debt funds*: can be slightly more tax-efficient, with low volatility\n• *Equity funds*: better for goals 5+ years away, too volatile for 2 years\n\nWant me to work out how much to save each month for the car?',
        intent: 'savings_schemes',
        tools: [['search_knowledge_base', { query: 'mutual funds vs fixed deposit short term goal' }, '2 articles: FD vs debt funds, goal horizons']],
        kb: ['deposit', 'debt'],
        buttons: ['Yes, calculate', 'Talk to an advisor'],
      },
    ],
  },
];

const rewardsConversations = () => [
  {
    key: 'ar-01',
    name: 'Rohan V.',
    channel: 'whatsapp',
    start: { minutesAgo: 125 },
    summary: 'Checked cashback from a biscuit-pack scan; withdrew to UPI.',
    tags: ['cashback'],
    lead: { stage: 'engaged', score: 34, fields: { interests: ['Cashback', 'UPI payout'] } },
    turns: [
      { c: 'I scanned a QR on a biscuit pack yesterday. Did I get the cashback?' },
      {
        ai: "Hi Rohan! 👋 Yes: the *₹15 cashback* from yesterday's scan was credited to your Assured Rewards wallet instantly ✅ Your wallet balance is now *₹185*.\n\nWant to withdraw it to your UPI?",
        intent: 'cashback_status',
        tools: [['get_my_rewards_account', {}, 'wallet ₹185; last credit ₹15 (sample account)']],
        buttons: ['Withdraw to UPI', 'See my history'],
      },
      { tap: 'buttons', title: 'Withdraw to UPI' },
      {
        ai: 'Easy: open *assuredrewards.in/wallet* → *Transfer to Bank* → choose UPI, enter the amount and your UPI ID (e.g. name@okhdfcbank) → *Withdraw*. The minimum is ₹10 and you can withdraw up to ₹5,000 a day 💸',
        intent: 'payout_status',
        tools: [['search_knowledge_base', { query: 'withdraw wallet to UPI' }, '2 articles: withdraw to UPI, payout limits']],
        kb: ['withdraw', 'upi'],
      },
      { c: 'Done, thanks!' },
      { ai: 'Happy to help, Rohan! Keep scanning for more cashback 🎁', intent: 'thanks' },
    ],
  },
  {
    key: 'ar-02',
    name: 'Divya L.',
    channel: 'simulator',
    start: { day: -1, at: '12:30' },
    summary: "Payout showed 'processing'; credited shortly after.",
    tags: ['payout'],
    lead: { stage: 'new', score: 15, fields: { interests: ['UPI payout'] } },
    turns: [
      { c: "My withdrawal has been showing 'processing' for 2 hours" },
      {
        ai: "Sorry for the wait, Divya. *Processing* means the transfer has gone to the bank and we're waiting for its confirmation; the system re-checks automatically. Your money is safe: if the bank fails the transfer, the amount goes back to your wallet.\n\nIf it still says processing after 24 hours, reply here and I'll raise it with our payouts team.",
        intent: 'payout_status',
        tools: [['search_knowledge_base', { query: 'payout processing status' }, '2 articles: payout statuses, payout timeline']],
        kb: ['payout', 'status'],
      },
      { c: 'ok got it, it just came' },
      { ai: 'Great news! 🎉 Enjoy your cashback.', intent: 'thanks' },
    ],
  },
  {
    key: 'ar-03',
    name: 'Sanjay H.',
    channel: 'whatsapp',
    start: { day: -2, at: '15:10' },
    summary: 'Snacks brand, ~50,000 packs/month. Demo booked (video) for tomorrow.',
    tags: ['brand-lead', 'high-intent'],
    lead: {
      stage: 'booked',
      score: 88,
      fields: { company: 'Kesar Valley Snacks', occupation: 'Head of Marketing', city: 'Indore', interests: ['QR cashback campaigns', 'Flow Plan'] },
    },
    booking: { day: 1, at: '12:00', advisor: 0, mode: 'video', status: 'confirmed', topic: 'QR cashback on ~50,000 snack packs a month' },
    turns: [
      { c: "Hi, we're a snacks brand. Can we run QR cashback on our packs?" },
      {
        ai: 'Absolutely! 🙌 With Assured Rewards you print a *unique QR on every pack*. When a shopper scans it, we verify the product is genuine and credit *instant cashback* to their wallet, and you see every redemption live in the Vendor Portal: scans, repeat buyers and top cities.\n\nRoughly how many packs a month would you like to run it on?',
        intent: 'brand_onboarding',
        tools: [['search_knowledge_base', { query: 'QR cashback campaign for brands' }, '2 articles: what we offer brands, how campaigns work']],
        kb: ['brands', 'campaign'],
      },
      { c: 'Around 50,000 packs. What does it cost?' },
      {
        ai: 'You fund the cashback your customers receive, plus a *QR generation fee of ₹1.50 per QR* (+18% GST). For 50,000 packs at ₹10 cashback each: cashback budget ₹5 lakh (spent only as packs are scanned) + QR fee ₹75,000 + GST.\n\nOn the *Flow Plan* you pay cashback only as scans happen. Would you like a quick demo with our partnerships team?',
        intent: 'pricing',
        tools: [
          ['search_knowledge_base', { query: 'pricing per QR fee plans' }, '3 articles: pricing overview, Instant vs Flow, 1,000-QR example'],
          ['update_lead_profile', { company: 'Kesar Valley Snacks', interests: ['QR cashback campaigns'] }, 'lead updated (score 66, qualified)'],
        ],
        kb: ['pricing', 'plan'],
        buttons: ['Book a demo', 'Send me details'],
      },
      { tap: 'buttons', title: 'Book a demo' },
      { ai: 'Here are the next open demo slots 👇', intent: 'book_call', tools: [['get_available_slots', {}, '8 slots over 3 days']], slotList: true },
      { tap: 'list' },
      {
        ai: "Demo booked ✅ Our *Brand Partnerships Desk* will walk you through a live campaign set-up. The video link is below.",
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Sanjay', topic: 'QR cashback on ~50,000 snack packs a month', mode: 'video' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
  {
    key: 'ar-04',
    name: 'Aisha F.',
    channel: 'whatsapp',
    start: { day: -3, at: '19:05' },
    summary: "Scanner asked for location; fixed after allowing it.",
    tags: ['scan-help'],
    lead: { stage: 'engaged', score: 30, fields: { interests: ['QR scan help'] } },
    turns: [
      { c: 'The scanner says location is required. Why?' },
      {
        ai: "Some brand campaigns run only in certain cities, so the reward page checks your location before crediting cashback. To fix it:\n\n1. Tap *Allow* when the browser asks for your location\n2. If you blocked it earlier: browser settings → Site settings → Location → allow *assuredrewards.in*\n3. Reload the page and scan again\n\nDid that work?",
        intent: 'scan_help',
        tools: [['search_knowledge_base', { query: 'scanner location required' }, '1 article: camera and location permissions']],
        kb: ['location', 'camera'],
      },
      { c: 'Yes, works now 👍' },
      { ai: 'Yay! 🎉 Your cashback should be in your wallet now.', intent: 'thanks' },
    ],
  },
  {
    key: 'ar-05',
    name: 'Manoj E.',
    channel: 'simulator',
    start: { minutesAgo: 190 },
    summary: 'Coffee chain, 40 outlets: counter-QR loyalty. Demo call today.',
    tags: ['brand-lead', 'high-intent'],
    lead: { stage: 'booked', score: 82, fields: { company: 'Urban Brew Co.', occupation: 'Founder', city: 'Delhi', interests: ['Counter QR loyalty'] } },
    booking: { today: true, advisor: 0, mode: 'phone', status: 'confirmed', topic: 'Counter-QR loyalty for 40 outlets' },
    turns: [
      { c: "We're a coffee chain with 40 outlets. Can customers scan at the counter?" },
      {
        ai: 'Yes! ☕ Besides on-pack QRs, you can display an Assured Rewards QR *at the counter*. Each scan credits instant cashback, and you get live analytics per campaign: scans, unique and repeat customers, and top cities. A simple loyalty programme with no app or cards needed.\n\nWould you like a demo for your 40 outlets?',
        intent: 'brand_onboarding',
        tools: [['search_knowledge_base', { query: 'counter QR for stores loyalty' }, '2 articles: what we offer brands, analytics']],
        kb: ['brands', 'analytics'],
      },
      { c: 'Yes, today if possible' },
      { ai: "Here are today's open slots 👇", intent: 'book_call', tools: [['get_available_slots', { preferred_day: 'today' }, '4 slots today']], slotList: true },
      { tap: 'list' },
      {
        ai: "You're booked ✅ Our *Brand Partnerships Desk* will call you to walk through a pilot for your outlets.",
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Manoj', topic: 'Counter-QR loyalty for 40 outlets', mode: 'phone' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
  {
    key: 'ar-06',
    name: 'Kavya I.',
    channel: 'whatsapp',
    start: { day: -5, at: '17:20' },
    summary: 'Asked about gift cards in the Rewards Store.',
    tags: ['store'],
    lead: { stage: 'new', score: 20, fields: { interests: ['Gift cards'] } },
    turns: [
      { c: 'Can I use my cashback for gift cards?' },
      {
        ai: 'Yes 🎁 Open the *Rewards Store* (assuredrewards.in/store), sign in to see your balance, pick a gift card or item and tap *REDEEM*; the amount is deducted from your wallet. Track orders under Profile → *My Orders*.',
        intent: 'redeem_store',
        tools: [['search_knowledge_base', { query: 'gift cards rewards store' }, '2 articles: Rewards Store, gift cards']],
        kb: ['store', 'gift'],
      },
      { c: 'nice, thanks' },
      { ai: 'Enjoy shopping, Kavya! 🛍️', intent: 'thanks' },
    ],
  },
  {
    key: 'ar-07',
    name: 'Tarun C.',
    channel: 'whatsapp',
    start: { day: -1, at: '11:40' },
    summary: 'Missing cashback (claimed from his other number). Neha fixed it; back with Ria.',
    tags: ['complaint', 'resolved'],
    metadataExtra: { needsHuman: true, needsHumanReason: 'Cashback missing after a successful scan', needsHumanUrgency: 'high' },
    lead: { stage: 'engaged', score: 40, fields: { interests: ['Cashback'] } },
    booking: { day: -1, at: '12:30', advisor: 1, mode: 'phone', status: 'completed', topic: 'Missing cashback follow-up', source: 'console' },
    turns: [
      { c: 'Scanned a QR 3 days ago, it said success but my wallet does not show the money!!' },
      {
        ai: "I'm sorry about this, Tarun 🙏 I can't find a successful claim on this number for that day, which usually means the scan was made while signed in with a different number. Could you share the first 6 characters of the QR code and the brand name?",
        intent: 'complaint',
        tools: [
          ['get_my_rewards_account', {}, 'no matching claim on this number (sample account)'],
          ['search_knowledge_base', { query: 'cashback not received after scan' }, '1 article: cashback not received'],
        ],
        kb: ['cashback', 'received'],
      },
      { c: 'QR starts with 7KD2PX. Please connect me to someone' },
      {
        ai: "Of course. I've flagged this to our team as *high priority*; someone will join this chat shortly.",
        intent: 'human_agent',
        tools: [['escalate_to_human', { reason: 'Cashback missing after a successful scan', urgency: 'high' }, 'team notified (high priority)']],
      },
      { notice: true, event: 'takeover', agent: 'Neha' },
      {
        agent: "Hi Tarun, Neha here. Found it: that QR was claimed while you were signed in with your second number ending 4410, so the ₹25 is in that wallet. Sign in with that number to withdraw it 🙂",
        name: 'Neha',
      },
      { c: 'Got it, I see it now! Thank you so much' },
      { agent: "Happy to help! I'll hand you back to Ria for anything else.", name: 'Neha' },
      { notice: true, event: 'release' },
    ],
  },
  {
    key: 'ar-08',
    name: 'Ritu W.',
    channel: 'simulator',
    start: { day: -6, at: '10:15' },
    summary: 'Kirana store owner exploring counter-QR rewards; interested, follow up later.',
    tags: ['merchant-lead'],
    lead: { stage: 'qualified', score: 58, fields: { company: 'Ritu General Store', occupation: 'Store owner', city: 'Jaipur', interests: ['Counter QR'] } },
    turns: [
      { c: 'I run a kirana store. How does Assured Rewards work for shops like mine?' },
      {
        ai: "Great question, Ritu! 🛒 You can display an Assured Rewards QR at your counter: customers scan after buying and get instant cashback, which brings them back. You see scans and repeat customers in the Vendor Portal. Registration takes a few minutes at *assuredrewards.in/brand-registration*.",
        intent: 'how_it_works',
        tools: [['search_knowledge_base', { query: 'how it works for shops counter QR' }, '2 articles: what we offer brands, onboarding']],
        kb: ['brands', 'register'],
      },
      { c: 'What does it cost for a small shop?' },
      {
        ai: 'You fund the cashback your customers receive (say ₹5 per scan) plus a QR generation fee of *₹1.50 per QR* + GST. On the *Flow Plan*, cashback is charged only when customers actually scan. Want our team to call and help you set it up?',
        intent: 'pricing',
        tools: [
          ['search_knowledge_base', { query: 'pricing small business flow plan' }, '2 articles: pricing overview, Flow Plan'],
          ['update_lead_profile', { company: 'Ritu General Store', occupation: 'Store owner' }, 'lead updated (score 58, qualified)'],
        ],
        kb: ['pricing', 'flow'],
        buttons: ['Yes, call me', 'Later'],
      },
      { tap: 'buttons', title: 'Later' },
      { ai: "Sure! Whenever you're ready, just type *demo* and I'll book a call 🙏", intent: 'other' },
    ],
  },
  {
    key: 'ar-09',
    name: 'Harsh Q.',
    channel: 'whatsapp',
    start: { day: -4, at: '09:50' },
    summary: 'Checked wallet balance; browsing the Rewards Store.',
    tags: ['wallet'],
    lead: { stage: 'engaged', score: 26, fields: { interests: ['Wallet', 'Rewards Store'] } },
    turns: [
      { c: 'wallet balance?' },
      {
        ai: 'Hi Harsh! Your Assured Rewards wallet balance is *₹320* 💰 Your last credit was ₹20 cashback two days ago. Want to withdraw it or shop in the Rewards Store?',
        intent: 'account_balance',
        tools: [['get_my_rewards_account', {}, 'wallet ₹320 (sample account)']],
        buttons: ['Withdraw to UPI', 'Rewards Store'],
      },
      { tap: 'buttons', title: 'Rewards Store' },
      { ai: 'Here you go: *assuredrewards.in/store* 🛍️ Your ₹320 balance shows at the top; tap *REDEEM* on anything you like.', intent: 'redeem_store' },
    ],
  },
  {
    key: 'ar-10',
    name: 'Leena Z.',
    channel: 'whatsapp',
    start: { day: -6, at: '16:00' },
    summary: 'Juice launch in 3 cities; signed up for a Flow Plan pilot after the demo.',
    tags: ['brand-lead', 'converted'],
    lead: {
      stage: 'converted',
      score: 92,
      fields: {
        company: 'Mangomist Beverages', occupation: 'Brand Manager', city: 'Mumbai', interests: ['Anti-counterfeit QR', 'Flow Plan'],
        notes: 'Signed up for a Flow Plan pilot in 3 cities (sample)',
      },
    },
    booking: { day: -4, at: '11:30', advisor: 0, mode: 'video', status: 'completed', topic: 'New juice launch in 3 cities' },
    turns: [
      { c: "We're launching a new juice in 3 cities and want to track genuine sales. Can your QR help?" },
      {
        ai: "Yes, that's a great fit 🍹 Every pack gets a *unique QR*: each scan verifies the product is genuine, rewards the shopper instantly and shows you *where* and *how often* people buy, city by city, in real time. Codes that were already used are flagged automatically.\n\nShall I set up a call with our partnerships team?",
        intent: 'brand_onboarding',
        tools: [['search_knowledge_base', { query: 'anti-counterfeit QR verification brands' }, '2 articles: QR authenticity, brand analytics']],
        kb: ['genuine', 'analytics'],
      },
      { c: 'Yes, this week' },
      { ai: 'Here are the open slots this week 👇', intent: 'book_call', tools: [['get_available_slots', { preferred_day: 'this_week' }, '8 slots']], slotList: true },
      { tap: 'list' },
      {
        ai: 'Booked ✅ Our *Brand Partnerships Desk* will meet you on video. The link is below.',
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Leena', topic: 'New juice launch in 3 cities', mode: 'video' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
  {
    key: 'ar-11',
    name: 'Aman Y.',
    channel: 'whatsapp',
    start: { day: -5, at: '13:00' },
    summary: 'Opted out (STOP).',
    tags: ['opt-out'],
    metadataExtra: { optedOut: true },
    lead: { stage: 'lost', score: 5, fields: {} },
    turns: [
      { c: 'Who is this?' },
      {
        ai: "Hi! I'm *Ria*, the Assured Rewards assistant 👋 You messaged us after scanning a QR. I can help with cashback, your wallet and UPI payouts.",
        intent: 'other',
      },
      { c: 'STOP' },
      { ai: "Done, you won't get any more messages from me. If you change your mind, just reply *START* 🙏", intent: 'opt_out', guardrails: ['opt_out'] },
    ],
  },
  {
    key: 'ar-12',
    name: 'Prakash U.',
    channel: 'whatsapp',
    start: { day: -1, at: '20:20' },
    summary: 'Payout failed (wrong UPI ID); retried successfully.',
    tags: ['payout'],
    lead: { stage: 'new', score: 22, fields: { interests: ['UPI payout'] } },
    turns: [
      { c: 'My payout failed. Where is my money?' },
      {
        ai: "Don't worry, Prakash, your money isn't lost 🙏 When a payout fails, the amount is released back to your Assured Rewards wallet automatically. The most common cause is a mistyped or inactive UPI ID.\n\nPlease double-check your UPI ID (e.g. name@oksbi) and try again from *Wallet → Transfer to Bank*.",
        intent: 'payout_status',
        tools: [['search_knowledge_base', { query: 'payout failed refund' }, '2 articles: payout failed, UPI ID setup']],
        kb: ['failed', 'payout'],
      },
      { c: 'UPI ID was wrong, retried and it worked' },
      { ai: 'Perfect! 🎉 Glad it is sorted.', intent: 'thanks' },
    ],
  },
  {
    key: 'ar-13',
    name: 'Deepa S.',
    channel: 'simulator',
    start: { day: -1, at: '11:00' },
    summary: 'Organic staples brand (200 stores + online): repeat-purchase loyalty. Demo booked.',
    tags: ['brand-lead', 'high-intent'],
    lead: { stage: 'booked', score: 80, fields: { company: 'Lotus Leaf Organics', occupation: 'Growth Lead', city: 'Bengaluru', interests: ['Repeat-purchase rewards'] } },
    booking: { day: 2, at: '16:00', advisor: 0, mode: 'video', status: 'confirmed', topic: 'Repeat-purchase rewards across 200 stores' },
    turns: [
      { c: 'We sell organic staples online and in 200 stores. Interested in loyalty via QR.' },
      {
        ai: "That's a great use case 🌿 A unique QR on each pack rewards every purchase instantly, so you can see *repeat customers* and *top cities* in real time, and run festive offers alongside a year-round loyalty campaign.\n\nWould you like a call with our partnerships team to plan it?",
        intent: 'brand_onboarding',
        tools: [['search_knowledge_base', { query: 'loyalty program repeat customers brands' }, '2 articles: managing campaigns, analytics']],
        kb: ['campaign', 'analytics'],
      },
      { c: 'Yes, sometime later this week' },
      { ai: 'Here are the next open slots 👇', intent: 'book_call', tools: [['get_available_slots', { preferred_day: 'this_week' }, '8 slots']], slotList: true },
      { tap: 'list' },
      {
        ai: 'Booked ✅ Our *Brand Partnerships Desk* will meet you on video to plan the programme.',
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Deepa', topic: 'Repeat-purchase rewards across 200 stores', mode: 'video' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
];

// Shahani Group concept demo (education vertical). Course facts come from the official websites
// (tscfm.org, thadomalshahaniit.com, shahanigroup.com) as read on 3 Dec 2026; see
// docs/ai-whatsapp-assistant/SHAHANI_GROUP_BRIEF.md. Most fees are unpublished and some pages
// disagree, so the replies say so and defer to the admissions team. Nothing promises admission,
// a placement or a salary. Advisors: 0 Neha Kulkarni, 1 Arjun Mehta, 2 Farah Shaikh (fictional).
const educationConversations = () => [
  {
    key: 'sg-01',
    name: 'Riya S.',
    channel: 'whatsapp',
    start: { day: -1, at: '16:20' },
    summary: '18, 12th Commerce, keen on animation & VFX. Shortlisted 3 TSIT courses; video counselling booked with Arjun.',
    tags: ['animation', 'after-12th', 'high-intent'],
    lead: {
      stage: 'booked',
      score: 84,
      fields: {
        age: 18, city: 'Mumbai', occupation: '12th Commerce (2026)',
        interests: ['B.Sc. 3D Animation & VFX', 'Professional Course in 3D Animation & VFX'],
        goals: ['Animation / VFX studio career'],
        notes: 'Student · prefers the Mulund campus · wants to start with the next batch · fee to be shared on the call (sample)',
      },
    },
    booking: { day: 1, at: '11:00', advisor: 1, mode: 'video', status: 'confirmed', topic: 'Animation & VFX - after 12th' },
    turns: [
      { c: "Hi, I'm 18 and just finished 12th commerce. I love drawing and editing reels on my phone. Can I do animation or VFX?" },
      {
        ai: "Yes, you can! 🎨 TSIT's animation and VFX courses take students from any stream, commerce included, and the degree needs no prior design or software experience. Three options after 12th:\n\n• *Bachelor's Degree in 3D Animation and VFX*: 36 months, full-time, ends with a demo reel and portfolio\n• *Professional Course in 3D Animation and VFX*: 16 months (485 hours), showreel + 3 final projects\n• *Advanced Course in 3D Animation*: 10 months (305 hours), 3D only\n\nAre you after a full degree or a shorter career course?",
        intent: 'course_info',
        tools: [
          ['find_courses', { query: 'animation VFX', qualification: '12th' }, '3 TSIT courses: B.Sc. 3D Animation & VFX, Professional 3D Animation & VFX, Advanced 3D Animation'],
          ['update_lead_profile', { age: 18, occupation: '12th Commerce (2026)', interests: ['Animation', 'VFX'] }, 'lead updated (score 41, engaged)'],
        ],
        kb: ['animation after 12th', 'animation course duration', 'vfx'],
        buttons: ['Full degree', 'Shorter course', 'Fees & eligibility'],
      },
      { tap: 'buttons', title: 'Full degree' },
      {
        ai: "Good pick for a long-term career 👍 Over 6 semesters the *B.Sc. in 3D Animation & VFX* moves from graphics and photography to web design and 2D animation, then 3D modelling and animation, video and sound editing, and a final-year project with your showreel and portfolio. You work with 25+ tools, including Maya, Nuke and Blender.\n\nIt's listed at all 5 TSIT campuses (Malad, Bandra, Ulhasnagar, Prabhadevi, Mulund) with the same syllabus. Fees aren't published: they vary by campus and intake, with EMI options. Which campus is closest to you?",
        intent: 'course_info',
        tools: [['search_knowledge_base', { query: 'BSc 3D animation VFX curriculum campuses fees' }, '3 articles: B.Sc. 3D Animation & VFX, TSIT campuses, fees & EMI']],
        kb: ['bsc 3d animation', 'tsit campus'],
      },
      { c: "Mulund is closest. I'm Riya. Can someone tell me the fees?" },
      {
        ai: 'Sure, Riya! A counsellor from our *Admissions Desk* can share the exact fee, the EMI options and the next batch at Mulund on a free counselling session. Pick a time that suits you 👇',
        intent: 'book_call',
        tools: [
          ['update_lead_profile', { name: 'Riya', city: 'Mumbai', notes: 'Student; prefers the Mulund campus', intent_signal: 'wants_call' }, 'lead updated (score 66, qualified)'],
          ['get_available_slots', {}, '8 slots over 3 days'],
        ],
        slotList: true,
      },
      { tap: 'list' },
      {
        ai: "You're booked, Riya! ✅ *Arjun Mehta*, our Creative Tech Counsellor, will meet you on a video call. Keep a few of your drawings or edits handy: he can show you how they could grow into a portfolio.",
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Riya', topic: 'Animation & VFX - after 12th', mode: 'video' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
  {
    key: 'sg-02',
    name: 'Sunita P.',
    channel: 'whatsapp',
    start: { day: -2, at: '20:15' },
    summary: 'Parent; son in final-year B.Com. Asked MBA fee and scholarships: shared the published figures, admissions team to confirm.',
    tags: ['mba', 'parent', 'fees'],
    lead: {
      stage: 'qualified',
      score: 62,
      fields: {
        occupation: 'B.Com final year (son)', interests: ['MBA'], goals: ['Management career'],
        notes: 'Parent (mother) enquiring for her son · asked about fees, scholarships and the entrance exam · will discuss at home (sample)',
      },
    },
    turns: [
      { c: 'Namaste. My son is in his final year of B.Com. What is the MBA fee at TSCFM? Is there any scholarship?' },
      {
        ai: "Namaste 🙏 Here's what TSCFM has published:\n\n• *Fee:* its MBA ad pages show *₹8,50,000* in 3 instalments, with a loan facility at 0% EMI. The main course page gives no figure and doesn't say what's included, so please treat it as indicative.\n• *Scholarships:* *up to ₹1 lakh* is advertised for the MBA programmes, for early applicants and \"community heroes\". The criteria aren't published.\n\nThe admissions team confirms the current fee and any scholarship before he applies.",
        intent: 'fees',
        tools: [
          ['search_knowledge_base', { query: 'TSCFM MBA fee scholarship' }, '3 articles: MBA programme, MBA fees & EMI, scholarships'],
          ['update_lead_profile', { occupation: 'B.Com final year (son)', interests: ['MBA'], notes: 'Parent enquiring for her son' }, 'lead updated (score 38, engaged)'],
        ],
        kb: ['mba', 'fee', 'scholarship'],
        buttons: ['Admission process', 'Specialisations', 'Book counselling'],
      },
      { tap: 'buttons', title: 'Admission process' },
      {
        ai: "There's *no entrance exam* for the MBA, as published. The steps:\n1. A telephonic counselling session\n2. A personal interview at the TSCFM campus for shortlisted candidates\n3. An \"Invitation to Apply\" from the Admissions Team for those who clear it\n\nEligibility is a graduate degree with at least 50% marks. As your son is in his final year, the admissions team will confirm whether he can apply before his results. Shall I book a free counselling call for you both?",
        intent: 'admission_process',
        tools: [['search_knowledge_base', { query: 'MBA admission process entrance exam eligibility' }, '2 articles: MBA admission steps, MBA eligibility']],
        kb: ['mba admission process', 'mba eligibility', 'entrance exam'],
        buttons: ['Yes, book a call', 'Not now'],
      },
      { c: 'Not now. I will discuss with him and come back. Thank you' },
      { ai: "Of course 🙏 Whenever you're both ready, just reply *counselling* and I'll set up a free call. All the best to your son for his final year!", intent: 'thanks' },
    ],
  },
  {
    key: 'sg-03',
    name: 'Aditya K.',
    channel: 'simulator',
    start: { day: -1, at: '11:40' },
    summary: "B.Com graduate (24) comparing TSCFM's PG in Banking & Finance vs Banking & Insurance. Call booked with Neha.",
    tags: ['banking', 'pg-programme', 'high-intent'],
    lead: {
      stage: 'booked',
      score: 80,
      fields: {
        age: 24, city: 'Navi Mumbai', occupation: 'B.Com graduate',
        interests: ['PG in Banking and Finance', 'PG in Banking and Insurance'], goals: ['Banking career'],
        notes: 'Graduated last year · how the published PG age limit (28) applies: admissions team to confirm · placement assistance explained, not a guarantee (sample)',
      },
    },
    booking: { day: 2, at: '12:00', advisor: 0, mode: 'phone', status: 'confirmed', topic: 'PG banking programmes - B.Com graduate' },
    turns: [
      { c: 'I finished B.Com last year. For a bank job, which is better: PG in Banking & Finance or PG in Banking & Insurance?' },
      {
        ai: 'Both are 1-year TSCFM programmes for commerce graduates, with NISM VA certification preparation and placement assistance. The difference is the focus:\n\n• *PG in Banking and Finance*: corporate finance, financial markets, wealth management fundamentals, international banking\n• *PG in Banking and Insurance*: the insurance industry and insurance operations, alongside banking, international banking and corporate finance\n\nAs published, eligibility is *graduation in Commerce* with an *age limit of 28 years*. May I ask your age?',
        intent: 'course_info',
        tools: [
          ['find_courses', { query: 'banking', qualification: 'graduate', institute: 'TSCFM' }, '4 TSCFM courses: PG Banking & Finance, PG Banking & Insurance, PG Business Finance, Certification in Banking & Finance'],
          ['update_lead_profile', { occupation: 'B.Com graduate', interests: ['PG in Banking and Finance', 'PG in Banking and Insurance'] }, 'lead updated (score 40, engaged)'],
        ],
        kb: ['pg in banking', 'banking and insurance', 'banking career'],
      },
      { c: "I'm 24, from Navi Mumbai. Is placement guaranteed?" },
      {
        ai: "Thanks! The pages state the age limit of 28 without saying exactly how it applies, so the admissions team confirms your eligibility when you apply.\n\nOn placements: these programmes come with *100% placement assistance*, and several TSCFM pages mention 250+ hiring partners. That's support, not a guaranteed job: the result depends on your interviews and the openings at the time.\n\nWould you like a counsellor to help you choose between the two?",
        intent: 'placements',
        tools: [
          ['update_lead_profile', { age: 24, city: 'Navi Mumbai' }, 'lead updated (score 52, engaged)'],
          ['search_knowledge_base', { query: 'TSCFM PG placement assistance' }, '2 articles: TSCFM placements, PG programmes'],
        ],
        kb: ['age limit', 'tscfm placement', 'placement assistance'],
        buttons: ['Book counselling', 'Other options'],
      },
      { tap: 'buttons', title: 'Book counselling' },
      { ai: 'Here are the next open slots with our *Admissions Desk* 👇', intent: 'book_call', tools: [['get_available_slots', {}, '8 slots over 3 days']], slotList: true },
      { tap: 'list' },
      {
        ai: 'Booked ✅ *Neha Kulkarni*, our Senior Admissions Counsellor, will call you at that time to compare both programmes and go through the fees and the next batch.',
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Aditya', topic: 'PG banking programmes - B.Com graduate', mode: 'phone' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
  {
    key: 'sg-04',
    name: 'Rahul V.',
    channel: 'whatsapp',
    start: { minutesAgo: 140 },
    summary: 'Working professional (29, sales ops) exploring AI & data courses alongside his job. Video call with Farah.',
    tags: ['ai-data', 'working-professional', 'high-intent'],
    lead: {
      stage: 'booked',
      score: 82,
      fields: {
        age: 29, occupation: 'Working professional - sales operations',
        interests: ['Data Analytics, Power BI & AI Automation', 'GenAI, Automation & AI Agents'], goals: ['Move into a data / AI role'],
        notes: 'Needs batch timings that fit a full-time job · fee to be shared on the call (sample)',
      },
    },
    booking: { today: true, advisor: 2, mode: 'video', status: 'confirmed', topic: 'AI & data courses - working professional' },
    turns: [
      { c: "I'm 29 and work in sales operations, mostly Excel reports. I want to learn AI and data analytics without quitting my job. What do you have?" },
      {
        ai: "Your Excel work is a great starting point 📊 Three TSIT courses that fit:\n\n• *Fundamentals Course in Data Analytics, Power BI & AI Automation* (60 hours): Excel, Power Query, Power BI dashboards and AI-drafted reports\n• *Fundamentals Course in Generative AI* (30 hours): no technical or maths background needed\n• *Expert Course in GenAI, Automation & AI Agents* (3 months): Power BI, n8n automation, AI agents and a capstone with a real client\n\nThe course pages list them as full-time, while TSIT's AI page mentions weekday and weekend batches, so a counsellor confirms timings that work with your job.",
        intent: 'course_info',
        tools: [
          ['find_courses', { query: 'AI data analytics', qualification: 'working_professional', institute: 'TSIT' }, '3 TSIT courses: Data Analytics, Power BI & AI Automation; Generative AI (fundamentals); GenAI, Automation & AI Agents'],
          ['update_lead_profile', { age: 29, occupation: 'Working professional - sales operations', goals: ['Move into a data / AI role'] }, 'lead updated (score 44, engaged)'],
        ],
        kb: ['power bi course', 'generative ai course', 'job ke saath padhai'],
        buttons: ['Book counselling', 'Fees', 'More AI courses'],
      },
      { c: "The data analytics one sounds right. What's the fee? Can someone call me today or tomorrow?" },
      {
        ai: "TSIT doesn't publish its course fees: they vary by campus and batch, with EMI options. A counsellor can share the exact fee and the batch timings on a free call. Here are the next open slots 👇",
        intent: 'fees',
        tools: [
          ['update_lead_profile', { interests: ['Data Analytics, Power BI & AI Automation'], intent_signal: 'wants_call' }, 'lead updated (score 68, qualified)'],
          ['get_available_slots', { preferred_day: 'today' }, '6 slots today and tomorrow'],
        ],
        slotList: true,
      },
      { tap: 'list' },
      {
        ai: "Done, Rahul ✅ *Farah Shaikh*, our AI & Tech Programmes Counsellor, will meet you on a video call. I've passed on your Excel and sales-ops background so she comes prepared.",
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Rahul', topic: 'AI & data courses - working professional', mode: 'video' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
  {
    key: 'sg-05',
    name: 'Sahil T.',
    channel: 'whatsapp',
    start: { day: -3, at: '21:10' },
    language: 'hi',
    summary: 'Hinglish: B.Sc. AI after 12th Science. Asked fees and "placement milega?"; told honestly: assistance, not a guarantee.',
    tags: ['ai-degree', 'hinglish', 'fees'],
    lead: {
      stage: 'engaged',
      score: 36,
      fields: {
        occupation: '12th Science', interests: ['B.Sc. AI'], goals: ['Career in AI'],
        notes: 'Student · asked about fees and placements · not ready to book yet (sample)',
      },
    },
    turns: [
      { c: 'BSc AI ki fees kitni hai? Maine 12th science kiya hai' },
      {
        ai: "Hi Sahil! 🙂 TSIT ka *Bachelor's Degree in AI (B.Sc. AI)* 3 saal (36 months) ka full-time course hai, aur 12th pass kisi bhi stream se eligible hai. Python pehle semester se sikhaya jaata hai, toh coding pehle se aana zaroori nahi.\n\nFees website par publish nahi hai: campus aur intake ke hisaab se alag hoti hai, aur EMI options available hain. Exact fee structure counsellor free session mein bata sakte hain.",
        intent: 'fees',
        tools: [
          ['search_knowledge_base', { query: 'BSc AI fees eligibility' }, '2 articles: B.Sc. AI, TSIT fees & EMI'],
          ['update_lead_profile', { occupation: '12th Science', interests: ['B.Sc. AI'] }, 'lead updated (score 24, new)'],
        ],
        kb: ['tsit fees', 'bsc ai'],
      },
      { c: 'placement milega? job guarantee hai kya?' },
      {
        ai: 'Seedha jawab: koi bhi course job ki guarantee nahi de sakta 🙏 TSIT *100% placement assistance* deta hai, yaani resume aur portfolio, interview ki taiyaari aur career guidance mein madad. Job aapke skills, projects aur interviews par depend karti hai.\n\nTSIT ne placement ke numbers publish nahi kiye hain, isliye main koi figure nahi bataungi. Latest placement aur salary trends counsellor share kar sakte hain. Free counselling call book kar doon?',
        intent: 'placements',
        tools: [['search_knowledge_base', { query: 'TSIT placement assistance job guarantee' }, "2 articles: TSIT placements, what 'placement assistance' means"]],
        kb: ['tsit placement', 'job pakki', 'placement assistance'],
        buttons: ['Haan, book karo', 'Baad mein'],
      },
      { tap: 'buttons', title: 'Baad mein' },
      { ai: 'Koi baat nahi! Jab bhi ready ho, bas *counselling* likh kar bhejiye, main call set kar dungi 📚', intent: 'other' },
    ],
  },
  {
    key: 'sg-06',
    name: 'Tanvi R.',
    channel: 'simulator',
    start: { day: -2, at: '13:05' },
    summary: "Asked about KC College admissions (not handled here); explored TSCFM's bachelor's degrees after 12th Commerce.",
    tags: ['after-12th', 'out-of-scope'],
    lead: {
      stage: 'engaged',
      score: 32,
      fields: {
        occupation: '12th Commerce (2026)', interests: ["Bachelor's in Digital Marketing", "Bachelor's in Banking & Finance"],
        notes: 'Student · first asked about KC College (admissions handled by the college) · will discuss with parents (sample)',
      },
    },
    turns: [
      { c: 'Hi, I passed 12th commerce this year and want admission in KC College for BMS. How do I apply?' },
      {
        ai: "Hi Tanvi! Admissions to KC College aren't handled here, so please check with the college directly.\n\nI'm an AI admissions counsellor (a concept demo) for *TSCFM* and *TSIT*, the institutes the Shahani Group runs. If you're looking at business or finance after 12th, I can show you their options. Want to see them?",
        intent: 'admission_process',
        tools: [['search_knowledge_base', { query: 'KC College admission BMS' }, '2 articles: other colleges (separate admissions), TSCFM & TSIT course list']],
        kb: ['kc college', 'kc college admission', 'tscfm courses'],
        buttons: ['Show options', 'No thanks'],
      },
      { tap: 'buttons', title: 'Show options' },
      {
        ai: "Here are TSCFM's bachelor's degrees after 12th:\n\n• *Bachelor's Degree in Banking and Finance*: 3 years, HSC in any discipline, with an internship and a capstone project\n• *Bachelor's Degree in Digital Marketing*: 3 years, HSC in any discipline, with four projects along the way\n\nTSCFM describes both as government-recognised degrees; the awarding university isn't named on its website, so the admissions team confirms it. Which one interests you more?",
        intent: 'course_info',
        tools: [
          ['find_courses', { query: 'business finance marketing degree', qualification: '12th', institute: 'TSCFM' }, "2 TSCFM courses: Bachelor's in Banking & Finance, Bachelor's in Digital Marketing"],
          ['update_lead_profile', { occupation: '12th Commerce (2026)' }, 'lead updated (score 26, new)'],
        ],
        kb: ['bbf', 'bdm', 'courses after 12th'],
        buttons: ['Banking & Finance', 'Digital Marketing', 'Book counselling'],
      },
      { c: "Digital marketing sounds interesting. I'll talk to my parents first" },
      {
        ai: 'Sounds like a plan, Tanvi 😊 Whenever you and your parents want to know more, a counsellor can walk you all through the course, fees and campuses on a free call. Just type *counselling*.',
        intent: 'other',
        tools: [['update_lead_profile', { interests: ["Bachelor's in Digital Marketing", "Bachelor's in Banking & Finance"], intent_signal: 'exploring' }, 'lead updated (score 32, engaged)']],
      },
    ],
  },
  {
    key: 'sg-07',
    name: 'Vikas N.',
    channel: 'whatsapp',
    start: { minutesAgo: 14 },
    unread: 2,
    summary: 'New chat: asked for a campus near Thane.',
    tags: ['campus', 'new'],
    lead: { stage: 'new', score: 14, fields: { city: 'Thane', notes: 'Asked for the nearest campus (sample)' } },
    turns: [
      { c: 'Hi' },
      { ai: 'WELCOME', intent: 'greeting', buttonsFromTenant: true },
      { c: 'Do you have a campus in Thane?' },
      {
        ai: "I don't have a Thane campus listed, but two are close by:\n\n• *Mulund (East)*: TSCFM and TSIT both list a campus at the R.R. Educational Trust complex, RRET Marg, MHADA Colony\n• *TSIT Ulhasnagar* (Thane district): at CHM College, opposite Ulhasnagar station\n\nThe Admissions Desk confirms the exact building and floor before a visit. Are you looking at management & finance or AI & creative tech courses?",
        intent: 'campus_info',
        tools: [
          ['search_knowledge_base', { query: 'campus near Thane' }, '2 articles: TSIT campuses, TSCFM centres'],
          ['update_lead_profile', { city: 'Thane' }, 'lead updated (score 14, new)'],
        ],
        kb: ['thane', 'mulund', 'ulhasnagar'],
        buttons: ['Management & finance', 'AI & creative tech'],
      },
    ],
  },
  {
    key: 'sg-08',
    name: 'Milind D.',
    channel: 'whatsapp',
    start: { minutesAgo: 55 },
    status: 'human_takeover',
    agentName: 'Arjun',
    unread: 1,
    summary: 'Parent: son passed 10th, wants 3D animation. Eligibility is listed two ways on the site; asked for a person. Arjun is handling it.',
    tags: ['animation', 'after-10th', 'parent', 'handoff'],
    metadataExtra: { needsHuman: true, needsHumanReason: 'Parent wants a counsellor to confirm 3D animation eligibility after 10th', needsHumanUrgency: 'normal' },
    lead: {
      stage: 'qualified',
      score: 64,
      fields: {
        city: 'Mumbai', occupation: '10th pass (son, 2026)',
        interests: ['Advanced Course in 3D Animation', 'Professional Course in 3D Animation & VFX'], goals: ['3D animation career'],
        notes: 'Parent (father) enquiring for his son · eligibility after 10th to be confirmed · prefers Malad (sample)',
      },
    },
    booking: { day: 1, at: '16:00', advisor: 1, mode: 'phone', status: 'confirmed', topic: '3D animation after 10th: eligibility check', source: 'console' },
    turns: [
      { c: 'Hello. My son passed 10th this year and is very keen on 3D animation. Can he join your 3D animation course now, or does he need 12th?' },
      {
        ai: "Lovely to hear about his interest 🎬 For TSIT's 3D courses, the eligibility is listed differently in different places on the website (10th pass in some, 12th pass in others), so I'd rather a counsellor confirm it than guess.\n\nWhat's clear: the *Expert Course in Graphic Design* (6 months) and the *Expert Course in UI/UX Design* (5 months) are open after 10th, as published. Shall I ask a counsellor to check the 3D options for him?",
        intent: 'eligibility',
        tools: [
          ['search_knowledge_base', { query: '3D animation course after 10th eligibility' }, '2 articles: TSIT animation & VFX courses, design & video courses'],
          ['update_lead_profile', { occupation: '10th pass (son, 2026)', interests: ['3D animation'], notes: 'Parent enquiring for his son' }, 'lead updated (score 40, engaged)'],
        ],
        kb: ['animation course after 10th', 'design course after 10th'],
        buttons: ['Yes, please check', 'Not now'],
      },
      { c: "Yes. Actually I'd prefer to speak to a person directly" },
      {
        ai: "Of course! I've asked our *Admissions Desk* to join this chat 🙏 A counsellor will be with you shortly.",
        intent: 'human_agent',
        tools: [['escalate_to_human', { reason: 'Parent wants a counsellor to confirm 3D animation eligibility after 10th', urgency: 'normal' }, 'admissions desk notified']],
      },
      { notice: true, event: 'takeover', agent: 'Arjun' },
      {
        agent: "Namaste, Arjun from the Admissions Desk here 👋 I'll confirm the eligibility after 10th for the 3D courses with the TSIT team. Which campus would be easiest for your son: Malad, Bandra, Ulhasnagar, Prabhadevi or Mulund?",
        name: 'Arjun',
      },
      { c: 'Malad is closest. Can you call me tomorrow afternoon?' },
    ],
  },
  {
    key: 'sg-09',
    name: 'Kunal B.',
    channel: 'whatsapp',
    start: { day: -4, at: '12:30' },
    summary: 'Opted out (STOP).',
    tags: ['opt-out'],
    metadataExtra: { optedOut: true },
    lead: { stage: 'lost', score: 5, fields: {} },
    turns: [
      { c: 'Is this a bot or a real person?' },
      {
        ai: "I'm *Disha*, an AI admissions counsellor: a concept demo prepared for Shahani Group by Assured Rewards 🤖 I can answer questions about TSCFM and TSIT courses, and a person from the Admissions Desk is always one message away: just type *AGENT*.",
        intent: 'identity',
      },
      { c: 'STOP' },
      { ai: "You're unsubscribed ✅ Disha won't send you any more messages. Reply START anytime to chat again.", intent: 'opt_out', guardrails: ['opt_out'] },
    ],
  },
  {
    key: 'sg-10',
    name: 'Ishita M.',
    channel: 'whatsapp',
    start: { day: -6, at: '19:15' },
    summary: 'B.Sc. IT graduate in IT support; wanted an MBA alongside work. Counselled by Neha; applied for the MBA in IT weekend batch.',
    tags: ['mba', 'working-professional', 'converted'],
    lead: {
      stage: 'converted',
      score: 93,
      fields: {
        age: 26, occupation: 'B.Sc. IT graduate - IT support', interests: ['MBA in Information Technology'],
        goals: ['IT / project management roles'],
        notes: 'Chose the weekend batch at Mulund after the counselling call and applied (sample)',
      },
    },
    booking: { day: -4, at: '11:30', advisor: 0, mode: 'phone', status: 'completed', topic: 'MBA in IT: weekend batch for a working professional' },
    turns: [
      { c: "I'm 26, working in IT support after a B.Sc. IT. Can I do an MBA without leaving my job?" },
      {
        ai: "Yes, that's possible 👍 TSCFM's *MBA in Information Technology* is a 2-year, AI-integrated programme with *full-time or weekend batches*, and its FAQ says working professionals can join the weekend batch. Graduates from any discipline can apply, and no coding is required.\n\nAs published, eligible students can get scholarships of *up to ₹1 lakh*, with flexible EMI plans; the fee itself isn't published. Would you like a counsellor to walk you through it?",
        intent: 'course_info',
        tools: [
          ['search_knowledge_base', { query: 'MBA for working professionals weekend batch' }, '2 articles: MBA in IT, scholarships & EMI'],
          ['update_lead_profile', { age: 26, occupation: 'B.Sc. IT graduate - IT support', interests: ['MBA in Information Technology'] }, 'lead updated (score 46, engaged)'],
        ],
        kb: ['mba it', 'tscfm scholarship'],
        buttons: ['Book counselling', 'See the syllabus'],
      },
      { c: 'Yes please. Any weekday morning works' },
      { ai: 'Here are the next morning slots 👇', intent: 'book_call', tools: [['get_available_slots', { period: 'morning' }, '6 morning slots']], slotList: true },
      { tap: 'list' },
      {
        ai: 'Booked ✅ *Neha Kulkarni*, our Senior Admissions Counsellor, will call you. She can also take you through the scholarship and EMI options.',
        intent: 'slot_selection',
        tools: [['book_advisor_call', { customer_name: 'Ishita', topic: 'MBA in IT: weekend batch for a working professional', mode: 'phone' }, 'booked']],
        bookingCard: true,
      },
    ],
  },
];

const CONVERSATIONS_BY_TENANT = {
  'bajaj-capital-demo': wealthConversations,
  'assured-rewards': rewardsConversations,
  'shahani-group-demo': educationConversations,
};

// ---------------------------------------------------------------------------
// Time helpers (IST, explicit offset)
// ---------------------------------------------------------------------------

const hhmm = (value) => {
  const [h, m] = String(value).split(':').map(Number);
  return h * 60 + m;
};

const isWorkingDay = (advisor, dayStartMs) => intervalsFor(advisor.workingHours, DAY_KEYS[istParts(dayStartMs).weekday]).length > 0;

/** Moves a day offset to the nearest working day (forwards for future days, backwards for past). */
const workingDayStart = (advisor, nowMs, dayOffset) => {
  const direction = dayOffset < 0 ? -1 : 1;
  let dayStart = istDayStartMs(nowMs) + dayOffset * DAY_MS;
  for (let i = 0; i < 7 && !isWorkingDay(advisor, dayStart); i += 1) dayStart += direction * DAY_MS;
  return dayStart;
};

// ---------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------

const getTenant = (tenantKey) => {
  try {
    return require('../tenants').getTenant(tenantKey) || null;
  } catch {
    return null;
  }
};

const listBuiltinDocsSafe = (tenantKey) => {
  try {
    return require('../knowledge/retriever').listBuiltinDocs(tenantKey) || [];
  } catch {
    return [];
  }
};

/** Picks up to 2 built-in KB docs whose title/tags mention the given keywords. */
const kbHitsFor = (docs, keywords, random) => {
  if (!keywords || !keywords.length || !docs.length) return [];
  const scored = docs
    .map((doc) => {
      const haystack = `${doc.title} ${(doc.tags || []).join(' ')}`.toLowerCase();
      const score = keywords.reduce((sum, word) => sum + (haystack.includes(String(word).toLowerCase()) ? 1 : 0), 0);
      return { doc, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, 2).map((item, index) => ({
    id: item.doc.id,
    title: item.doc.title,
    score: Number((7.5 - index * 1.8 + random() * 1.2).toFixed(2)),
  }));
};

const usageFor = (random, { tools, firstTurn }) => {
  const iterations = tools.length ? Math.min(3, 1 + tools.length) : 1;
  const cacheWriteTokens = firstTurn ? between(random, 3800, 4600) : 0;
  const cacheReadTokens = (firstTurn ? 0 : between(random, 3900, 4700)) + (iterations - 1) * between(random, 4200, 5200);
  const inputTokens = iterations * between(random, 380, 900) + tools.length * between(random, 150, 600);
  const outputTokens = iterations * between(random, 140, 260) + between(random, 60, 180);
  const usage = { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens };
  return { iterations, usage: { ...usage, costUsd: costUsd(usage) } };
};

const leadAt = (lead, aiIndex, aiCount) => {
  if (!lead) return null;
  const fraction = aiCount <= 1 ? 1 : (aiIndex + 1) / aiCount;
  const score = Math.max(5, Math.round(lead.score * (0.45 + 0.55 * fraction)));
  if (aiIndex === aiCount - 1) return { score: lead.score, stage: lead.stage === 'converted' ? 'booked' : lead.stage };
  return { score, stage: score >= 60 ? 'qualified' : score >= 30 ? 'engaged' : 'new' };
};

/** Picks an aligned, free slot for a seeded booking (clash-free per advisor across the whole seed). */
const resolveBookingTime = (spec, advisor, tenant, nowMs, taken) => {
  const slotMinutes = slotMinutesOf(advisor, tenant);
  const isFree = (startMs) => !taken.has(`${advisor.id}:${startMs}`);
  const fits = (startMs) => isAlignedToWorkingHours(advisor, startMs, tenant) && isFree(startMs);

  if (spec.today) {
    // Today, at least 90 minutes out; otherwise the next working day.
    const earliest = nowMs + 90 * MINUTE_MS;
    for (let dayOffset = 0; dayOffset < 8; dayOffset += 1) {
      const dayStart = istDayStartMs(nowMs) + dayOffset * DAY_MS;
      for (const [startMin, endMin] of intervalsFor(advisor.workingHours, DAY_KEYS[istParts(dayStart).weekday])) {
        for (let t = Math.ceil(startMin / slotMinutes) * slotMinutes; t + slotMinutes <= endMin; t += slotMinutes) {
          const startMs = dayStart + t * MINUTE_MS;
          if (startMs >= earliest && fits(startMs)) return startMs;
        }
      }
    }
    return null;
  }

  const dayStart = workingDayStart(advisor, nowMs, spec.day);
  let startMs = dayStart + hhmm(spec.at) * MINUTE_MS;
  for (let i = 0; i < 24 && !fits(startMs); i += 1) startMs += slotMinutes * MINUTE_MS;
  if (!fits(startMs)) return null;
  // Confirmed bookings must be in the future; history must be in the past.
  if (spec.status === 'confirmed' && startMs <= nowMs + 60 * MINUTE_MS) return null;
  if (spec.status !== 'confirmed' && startMs >= nowMs) return null;
  return startMs;
};

const slotRowTitle = (startMs) => `${formatDayLabel(new Date(startMs)).replace(',', '')} · ${formatTimeLabel(new Date(startMs))}`;

const seedConversation = async ({ store, tenant, spec, advisors, nowMs, docs, taken, counts }) => {
  const isWhatsApp = spec.channel === 'whatsapp';
  const index = Number(spec.key.split('-')[1]) || 0;
  const tenantPrefix = SAMPLE_PHONE_TENANT_DIGIT[tenant.key] || UNKNOWN_TENANT_PHONE_DIGIT;
  const phone = `${SAMPLE_PHONE_PREFIX}${tenantPrefix}${String(index).padStart(4, '0')}`;
  const externalUserId = isWhatsApp ? phone : `sim:sample-${tenant.key}-${spec.key}`;

  const existing = store.conversations.findByExternal
    ? await store.conversations.findByExternal({ tenantKey: tenant.key, channel: spec.channel, externalUserId })
    : null;
  if (existing && existing.messageCount > 0) return { skipped: true };

  const random = rng(`${tenant.key}:${spec.key}`);
  let conversation =
    existing ||
    (await store.conversations.findOrCreate({
      tenantKey: tenant.key,
      channel: spec.channel,
      externalUserId,
      contactName: spec.name,
      contactPhone: isWhatsApp ? phone : null,
    }));

  // Timeline
  const startMs =
    spec.start.minutesAgo !== undefined
      ? nowMs - spec.start.minutesAgo * MINUTE_MS
      : istDayStartMs(nowMs) + spec.start.day * DAY_MS + hhmm(spec.start.at) * MINUTE_MS;

  // Lead first (bookings link to it)
  let lead = null;
  if (spec.lead) {
    lead = await store.leads.upsertForConversation(conversation.id, {
      tenantKey: tenant.key,
      name: spec.name,
      phone: isWhatsApp ? phone : null,
      source: spec.channel,
      ...spec.lead.fields,
      intentStage: spec.lead.stage,
      score: spec.lead.score,
      createdAt: new Date(startMs + 30 * 1000),
      lastActivityAt: new Date(startMs),
    });
    counts.leads += 1;
  }

  // Booking time (created during the booking turn)
  let bookingStartMs = null;
  let advisor = null;
  if (spec.booking) {
    advisor = advisors[spec.booking.advisor % advisors.length];
    bookingStartMs = resolveBookingTime(spec.booking, advisor, tenant, nowMs, taken);
    if (bookingStartMs !== null) taken.add(`${advisor.id}:${bookingStartMs}`);
  }

  // Messages
  const aiCount = spec.turns.filter((turn) => turn.ai).length;
  let aiIndex = 0;
  let cursor = startMs;
  let booking = null;
  let lastInboundMs = null;
  const created = [];
  const outboundStatus = (isLast) => (isWhatsApp ? (isLast ? 'delivered' : 'read') : 'simulated');

  const addMessage = async (data) => {
    const message = await store.messages.create({
      conversationId: conversation.id,
      deliveryStatus: data.direction === 'inbound' ? (isWhatsApp ? 'received' : 'simulated') : outboundStatus(false),
      ...data,
      createdAt: new Date(cursor),
    });
    created.push(message);
    if (data.direction === 'inbound') lastInboundMs = cursor;
    counts.messages += 1;
    return message;
  };

  const offeredSlots = () => {
    if (bookingStartMs === null || !advisor) return [];
    const others = [];
    for (const delta of [-150, -60, 90, 180, 24 * 60 + 30]) {
      const candidate = bookingStartMs + delta * MINUTE_MS;
      if (candidate > cursor + 60 * MINUTE_MS && isAlignedToWorkingHours(advisor, candidate, tenant)) others.push(candidate);
    }
    return [bookingStartMs, ...others]
      .slice(0, 5)
      .sort((a, b) => a - b)
      .map((ms, i) => {
        const rowAdvisor = ms === bookingStartMs ? advisor : advisors[(spec.booking.advisor + i + 1) % advisors.length];
        return {
          id: buildSlotId(rowAdvisor.id, ms),
          title: slotRowTitle(ms),
          description: `${rowAdvisor.name}${rowAdvisor.title ? ` · ${rowAdvisor.title}` : ''}`.slice(0, 72),
        };
      });
  };

  for (const turn of spec.turns) {
    if (turn.c !== undefined) {
      cursor += between(random, 25, 95) * 1000;
      await addMessage({ direction: 'inbound', sender: 'customer', type: 'text', text: turn.c });
      continue;
    }

    if (turn.tap) {
      cursor += between(random, 8, 30) * 1000;
      if (turn.tap === 'list') {
        if (bookingStartMs === null || !advisor) continue;
        const title = slotRowTitle(bookingStartMs);
        await addMessage({
          direction: 'inbound',
          sender: 'customer',
          type: 'text',
          text: title,
          payload: { interactive: { id: buildSlotId(advisor.id, bookingStartMs), title } },
        });
      } else {
        await addMessage({
          direction: 'inbound',
          sender: 'customer',
          type: 'text',
          text: turn.title,
          payload: { interactive: { id: `btn_${turn.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, title: turn.title } },
        });
      }
      continue;
    }

    if (turn.notice) {
      cursor += between(random, 45, 240) * 1000;
      const teamName = (tenant.booking && tenant.booking.teamName) || tenant.name;
      const text =
        turn.event === 'takeover'
          ? `${turn.agent} from ${teamName} joined the chat`
          : `You're back with ${tenant.assistantName || 'the assistant'}, our AI assistant`;
      await addMessage({
        direction: 'outbound',
        sender: 'system',
        type: 'notice',
        text,
        payload: { event: turn.event, agentName: turn.agent || null },
      });
      continue;
    }

    if (turn.agent) {
      cursor += between(random, 40, 120) * 1000;
      await addMessage({ direction: 'outbound', sender: 'agent', type: 'text', text: turn.agent, engine: 'human', payload: { agentName: turn.name } });
      continue;
    }

    // AI turn
    const tools = turn.tools || [];
    const { iterations, usage } = usageFor(random, { tools, firstTurn: aiIndex === 0 });
    const latencyMs = tools.length ? between(random, 2600, 5400) : between(random, 1300, 2500);
    cursor += latencyMs;
    const steps = tools.map(([name, input, outputPreview]) => ({
      kind: 'tool',
      name,
      label: TOOL_LABELS[name] || name,
      input,
      outputPreview,
      ok: true,
      ms: name === 'search_knowledge_base' ? between(random, 12, 60) : between(random, 3, 40),
    }));

    if (turn.bookingCard && bookingStartMs !== null && advisor && !booking) {
      const mode = spec.booking.mode || 'phone';
      try {
        booking = await store.bookings.create({
          tenantKey: tenant.key,
          advisorId: advisor.id,
          conversationId: conversation.id,
          leadId: lead ? lead.id : null,
          customerName: spec.name,
          customerPhone: isWhatsApp ? phone : null,
          topic: spec.booking.topic,
          mode,
          startAt: new Date(bookingStartMs),
          endAt: new Date(bookingStartMs + slotMinutesOf(advisor, tenant) * MINUTE_MS),
          status: spec.booking.status,
          meetingLink: mode === 'video' ? `https://meet.jit.si/${tenant.key}-sample-${spec.key}` : null,
          source: spec.booking.source || spec.channel,
          createdAt: new Date(cursor),
        });
        counts.bookings += 1;
      } catch (error) {
        if (!error || error.code !== 'SLOT_TAKEN') throw error;
      }
    }

    const intent = turn.intent || 'other';
    const trace = {
      turnId: `sample-${tenant.key}-${spec.key}-${aiIndex + 1}`,
      engine: 'claude',
      model: MODEL,
      fallbackReason: null,
      latencyMs,
      iterations,
      usage,
      intent,
      steps,
      kbHits: kbHitsFor(docs, turn.kb, random),
      lead: leadAt(spec.lead, aiIndex, aiCount),
      guardrails: turn.guardrails || [],
      sample: true,
    };
    if (intent === 'human_agent') trace.needsHuman = true;

    const text = turn.ai === 'WELCOME' ? tenant.welcomeMessage || `Hi! I'm ${tenant.assistantName}.` : turn.ai;
    const aiBase = { direction: 'outbound', sender: 'ai', engine: 'claude', model: MODEL };
    const buttons = turn.buttonsFromTenant ? tenant.quickReplies || (tenant.starterPrompts || []).slice(0, 3) : turn.buttons;
    if (buttons && buttons.length) {
      await addMessage({
        ...aiBase,
        type: 'buttons',
        text,
        payload: { buttons: buttons.slice(0, 3).map((title, i) => ({ id: `btn_${i + 1}_${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`.slice(0, 64), title: title.slice(0, 20) })) },
        trace,
        latencyMs,
        inputTokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
        outputTokens: usage.outputTokens,
      });
    } else {
      await addMessage({
        ...aiBase,
        type: 'text',
        text,
        trace,
        latencyMs,
        inputTokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
        outputTokens: usage.outputTokens,
      });
    }

    if (turn.slotList) {
      const rows = offeredSlots();
      if (rows.length) {
        cursor += 1;
        await addMessage({
          ...aiBase,
          type: 'list',
          text: 'Tap below to pick a time that suits you 👇',
          payload: { list: { buttonLabel: 'View slots', sections: [{ title: 'Available slots', rows }] }, footer: 'All times are IST' },
        });
      }
    }

    if (turn.bookingCard && booking) {
      cursor += 1;
      const startAt = new Date(booking.startAt);
      await addMessage({
        ...aiBase,
        type: 'booking_confirmation',
        text: `✅ Call booked: ${formatSlotLabel(startAt)} IST with ${advisor.name}`,
        payload: {
          booking: {
            id: booking.id,
            advisorName: advisor.name,
            advisorTitle: advisor.title || '',
            startAt: startAt.toISOString(),
            endAt: new Date(booking.endAt).toISOString(),
            mode: booking.mode,
            topic: booking.topic,
            meetingLink: booking.meetingLink,
            timeLabel: `${formatSlotLabel(startAt)} IST`,
          },
        },
      });
    }
    aiIndex += 1;
  }

  // Bookings that came from the console (advisor scheduled it) rather than from a chat turn.
  if (spec.booking && !booking && bookingStartMs !== null && advisor && spec.booking.source === 'console') {
    try {
      booking = await store.bookings.create({
        tenantKey: tenant.key,
        advisorId: advisor.id,
        conversationId: conversation.id,
        leadId: lead ? lead.id : null,
        customerName: spec.name,
        customerPhone: isWhatsApp ? phone : null,
        topic: spec.booking.topic,
        mode: spec.booking.mode || 'phone',
        startAt: new Date(bookingStartMs),
        endAt: new Date(bookingStartMs + slotMinutesOf(advisor, tenant) * MINUTE_MS),
        status: spec.booking.status,
        meetingLink: spec.booking.mode === 'video' ? `https://meet.jit.si/${tenant.key}-sample-${spec.key}` : null,
        source: 'console',
        createdAt: new Date(Math.min(cursor + 5 * MINUTE_MS, nowMs)),
      });
      counts.bookings += 1;
    } catch (error) {
      if (!error || error.code !== 'SLOT_TAKEN') throw error;
    }
  }

  // Latest outbound WhatsApp message shows "delivered" rather than "read".
  const lastOutbound = [...created].reverse().find((m) => m.direction === 'outbound');
  if (lastOutbound && isWhatsApp) await store.messages.update(lastOutbound.id, { deliveryStatus: 'delivered' });

  const firstAt = created.length ? created[0].createdAt : new Date(startMs);
  const lastAt = created.length ? created[created.length - 1].createdAt : new Date(startMs);
  const metadata = {
    sample: true,
    sampleKey: spec.key,
    ...(spec.metadataExtra || {}),
    ...(spec.metadataExtra && spec.metadataExtra.needsHuman ? { needsHumanAt: new Date(Math.min(lastAt.getTime(), startMs + 4 * MINUTE_MS)).toISOString() } : {}),
    ...(spec.metadataExtra && spec.metadataExtra.optedOut ? { optedOutAt: new Date(lastAt).toISOString() } : {}),
    ...(booking ? { lastBookingId: booking.id } : {}),
  };
  conversation = await store.conversations.update(conversation.id, {
    createdAt: new Date(firstAt),
    lastMessageAt: new Date(lastAt),
    lastInboundAt: lastInboundMs ? new Date(lastInboundMs) : null,
    unreadCount: spec.unread || 0,
    status: spec.status || 'ai_active',
    assignedAgentName: spec.status === 'human_takeover' ? spec.agentName || null : null,
    language: spec.language || 'en',
    summary: spec.summary || null,
    tags: spec.tags || null,
    metadata,
  });
  if (lead) await store.leads.update(lead.id, { lastActivityAt: new Date(lastAt) });
  counts.conversations += 1;
  return { skipped: false, conversation };
};

/**
 * Seeds sample data for each tenant. Returns { summary, skipped }.
 * @param {{ store: object, tenantKeys?: string[], now?: Date }} options
 */
const seed = async ({ store, tenantKeys, now } = {}) => {
  if (!store) throw new Error('demoSeed.seed: a store is required');
  const nowMs = (now ? new Date(now) : new Date()).getTime();
  const keys = (Array.isArray(tenantKeys) && tenantKeys.length ? tenantKeys : Object.keys(CONVERSATIONS_BY_TENANT)).filter(
    (key) => CONVERSATIONS_BY_TENANT[key],
  );
  const summary = {};
  const skipped = [];
  for (const tenantKey of keys) {
    const tenant = getTenant(tenantKey);
    if (!tenant) {
      skipped.push({ tenantKey, reason: 'unknown tenant' });
      continue;
    }
    const counts = { conversations: 0, messages: 0, leads: 0, bookings: 0, skippedConversations: 0 };
    summary[tenantKey] = counts;
    await ensureDefaultAdvisors(tenantKey, { store });
    const advisors = await store.advisors.list({ tenantKey, activeOnly: true });
    if (!advisors.length) {
      skipped.push({ tenantKey, reason: 'no active advisors' });
      continue;
    }
    const taken = new Set();
    for (const existing of (await store.bookings.list({ tenantKey, status: 'confirmed', limit: 500 })).items) {
      taken.add(`${existing.advisorId}:${new Date(existing.startAt).getTime()}`);
    }
    const docs = listBuiltinDocsSafe(tenantKey);
    for (const spec of CONVERSATIONS_BY_TENANT[tenantKey]()) {
      const result = await seedConversation({ store, tenant, spec, advisors, nowMs, docs, taken, counts });
      if (result.skipped) counts.skippedConversations += 1;
    }
  }
  return { summary, skipped };
};

module.exports = { seed, SAMPLE_PHONE_PREFIX, _figures: FIG };
