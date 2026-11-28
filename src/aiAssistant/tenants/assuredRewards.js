'use strict';

/**
 * Tenant: Assured Rewards (our own product - "we run this ourselves").
 * Customer support (cashback, wallet, UPI payouts, QR scans) + brand-partner sales.
 */

const WEEKDAY_HOURS = [['10:00', '18:00']];
const SATURDAY_HOURS = [['10:00', '14:00']];
const WORKING_HOURS = {
  mon: WEEKDAY_HOURS,
  tue: WEEKDAY_HOURS,
  wed: WEEKDAY_HOURS,
  thu: WEEKDAY_HOURS,
  fri: WEEKDAY_HOURS,
  sat: SATURDAY_HOURS,
  sun: [],
};

function hours() {
  return JSON.parse(JSON.stringify(WORKING_HOURS));
}

const tenant = {
  key: 'assured-rewards',
  name: 'Assured Rewards',
  shortName: 'Assured Rewards',
  assistantName: 'Ria',
  tagline: 'Rewards help & brand partnerships on WhatsApp',
  vertical: 'rewards',
  isDemo: false,
  demoLabel: null,
  brand: {
    primary: '#059669',
    primaryDark: '#047857',
    accent: '#F59E0B',
    avatarInitials: 'AR',
  },
  welcomeMessage:
    "Hi! I'm *Ria*, the Assured Rewards assistant 👋\n" +
    'I can help you track cashback, check your wallet and UPI payouts and sort out QR-scan issues. ' +
    'Run a brand? I can explain QR cashback campaigns and book a demo with our partnerships team.',
  consentLine: "_I'm an AI assistant — reply STOP to opt out or AGENT to talk to a person._",
  starterPrompts: [
    'Where is my cashback?',
    'How does scan & earn work?',
    'I run a brand — how do campaigns work?',
    'Talk to the team',
  ],
  // Welcome quick replies (WhatsApp button titles are limited to 20 characters).
  quickReplies: ["Where's my cashback?", 'How it works', "I'm a brand"],
  disclaimer:
    'Ria is an AI assistant and can make mistakes. For account issues, type AGENT to reach our team.',
  footerText: 'Assured Rewards · AI assistant',
  supportHours: 'Mon–Fri 10 am–6 pm, Sat 10 am–2 pm IST',
  booking: {
    teamName: 'Brand Partnerships',
    callLabel: 'Book a demo call',
    defaultTopic: 'Assured Rewards demo',
    slotMinutes: 30,
    daysAhead: 7,
    modes: ['video', 'phone'],
    defaultAdvisors: [
      {
        name: 'Brand Partnerships Desk',
        title: 'Campaign specialist',
        languages: ['English', 'Hindi'],
        specialties: ['QR cashback campaigns', 'Brand onboarding'],
        workingHours: hours(),
        slotMinutes: 30,
      },
      {
        name: 'Customer Success Desk',
        title: 'Rewards support',
        languages: ['English', 'Hindi'],
        specialties: ['Cashback & wallet help', 'UPI payouts'],
        workingHours: hours(),
        slotMinutes: 30,
      },
    ],
  },
  whatsapp: {
    switchKeywords: ['#assured', 'assured rewards', 'rewards demo'],
  },
  // Built-in knowledge modules (src/aiAssistant/knowledge/<name>.js); see `knowledge` getter.
  knowledgeSources: ['assuredRewardsKb'],
  tools: [
    'search_knowledge_base',
    'get_my_rewards_account',
    'update_lead_profile',
    'get_available_slots',
    'book_advisor_call',
    'cancel_advisor_call',
    'escalate_to_human',
    'create_support_ticket',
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
