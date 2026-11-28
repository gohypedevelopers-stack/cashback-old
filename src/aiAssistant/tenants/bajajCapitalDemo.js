'use strict';

/**
 * Tenant: Bajaj Capital concept demo - AI financial-planning assistant on WhatsApp.
 * Advisors below are fictional demo staff profiles.
 */

const SPLIT_DAY = [['10:00', '13:30'], ['14:30', '19:00']];
const WORKING_HOURS = {
  mon: SPLIT_DAY,
  tue: SPLIT_DAY,
  wed: SPLIT_DAY,
  thu: SPLIT_DAY,
  fri: SPLIT_DAY,
  sat: SPLIT_DAY,
  sun: [],
};

function hours() {
  return JSON.parse(JSON.stringify(WORKING_HOURS));
}

const MF_DISCLAIMER =
  'Mutual fund investments are subject to market risks, read all scheme related documents carefully.';

const tenant = {
  key: 'bajaj-capital-demo',
  name: 'Bajaj Capital',
  shortName: 'Bajaj Capital',
  assistantName: 'Arth',
  tagline: 'AI financial-planning assistant on WhatsApp',
  vertical: 'wealth',
  isDemo: true,
  demoLabel: 'Concept demo prepared for Bajaj Capital',
  brand: {
    primary: '#0B3D91',
    primaryDark: '#072B66',
    accent: '#F2B705',
    avatarInitials: 'BC',
  },
  // Not Bajaj Capital's official assistant: a concept demo prepared for Bajaj Capital by Assured Rewards.
  welcomeMessage:
    "Namaste! I'm *Arth*, an AI financial-planning assistant — a concept demo prepared for Bajaj Capital by Assured Rewards 🙏\n" +
    'Ask me about SIPs, tax saving, insurance or retirement. I can run quick calculations, ' +
    "check your risk profile and book a free call with an advisor whenever you're ready.",
  consentLine:
    "_I'm an AI assistant (concept demo), not investment advice — reply STOP to opt out or AGENT to talk to a person._",
  starterPrompts: [
    'How does a SIP work?',
    'Save tax under 80C',
    'Plan ₹1 crore for retirement',
    "What's my risk profile?",
    'Talk to an advisor',
  ],
  // Welcome quick replies (WhatsApp button titles are limited to 20 characters).
  quickReplies: ['How does SIP work?', 'Save tax (80C)', 'Talk to an advisor'],
  disclaimer: MF_DISCLAIMER,
  footerText: 'AI assistant · Not investment advice',
  supportHours: 'Mon–Sat 10 am–7 pm IST',
  booking: {
    teamName: 'Advisor Desk',
    callLabel: 'Book a free advisor call',
    defaultTopic: 'Financial planning',
    slotMinutes: 30,
    daysAhead: 7,
    modes: ['phone', 'video'],
    defaultAdvisors: [
      {
        name: 'Priya Nair',
        title: 'Senior Wealth Advisor',
        languages: ['English', 'Hindi', 'Malayalam'],
        specialties: ['Mutual funds', 'Retirement'],
        workingHours: hours(),
        slotMinutes: 30,
      },
      {
        name: 'Rohit Verma',
        title: 'Tax & Retirement Specialist',
        languages: ['English', 'Hindi'],
        specialties: ['Tax planning', 'NPS'],
        workingHours: hours(),
        slotMinutes: 30,
      },
      {
        name: 'Sana Qureshi',
        title: 'Insurance & Protection Advisor',
        languages: ['English', 'Hindi', 'Urdu'],
        specialties: ['Term & health insurance'],
        workingHours: hours(),
        slotMinutes: 30,
      },
    ],
  },
  whatsapp: {
    switchKeywords: ['#bajaj', 'bajaj capital', 'bajaj', 'wealth demo'],
  },
  knowledgeSources: ['financialPlanningKb', 'bajajCapitalKb'],
  tools: [
    'search_knowledge_base',
    'calculate_sip',
    'calculate_lumpsum',
    'calculate_goal_plan',
    'calculate_retirement_corpus',
    'assess_risk_profile',
    'update_lead_profile',
    'get_available_slots',
    'book_advisor_call',
    'cancel_advisor_call',
    'escalate_to_human',
  ],
};

Object.defineProperty(tenant, 'knowledge', {
  enumerable: false,
  get() {
    // eslint-disable-next-line global-require
    return require('../knowledge/retriever').listBuiltinDocs(tenant.key);
  },
});

module.exports = tenant;
