'use strict';

/**
 * Tenant: Shahani Group concept demo - "Disha", an AI admissions counsellor on WhatsApp.
 * Not Shahani Group's official assistant: a concept demo prepared for Shahani Group by Assured Rewards.
 * Covers the group's two institutes: TSCFM (management, banking & finance and digital-marketing
 * programmes) and TSIT (AI, animation, VFX, gaming & design courses).
 *
 * Facts come from the official TSCFM and TSIT websites (researched Dec 2026; see
 * docs/ai-whatsapp-assistant/SHAHANI_GROUP_BRIEF.md). Structured programme facts live in
 * knowledge/shahaniCourses.js (read by the find_courses tool); articles live in the shahaniGroupKb and
 * admissionsGuidanceKb modules. Fees the institutes do not publish are never quoted or estimated.
 * Counsellors below are fictional demo profiles.
 *
 * Quick replies mirror the fallback engine's education main menu (Explore courses / Fees & eligibility /
 * Book counselling) - keep the two in step.
 */

const SPLIT_DAY = [['10:00', '13:30'], ['14:30', '18:30']];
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

// Shown in the showcase footer and appended (in italics) to fallback course replies: one plain line,
// no WhatsApp formatting characters.
const ADMISSIONS_DISCLAIMER =
  'Course details are as published on the TSCFM and TSIT websites (Dec 2026) and can change; the admissions ' +
  'team confirms fees, eligibility and dates before you apply. Admission and placement are never guaranteed.';

const tenant = {
  key: 'shahani-group-demo',
  name: 'Shahani Group',
  shortName: 'Shahani Group',
  assistantName: 'Disha',
  tagline: 'AI admissions counsellor on WhatsApp',
  vertical: 'education',
  isDemo: true,
  demoLabel: 'Concept demo prepared for Shahani Group',
  // Brand palette from shahanigroup.com (logo green #3a611d, footer #2a4614, lime accent #c6dd81).
  brand: {
    primary: '#3B611D',
    primaryDark: '#2A4614',
    accent: '#C6DD81',
    avatarInitials: 'SG',
  },
  // Not Shahani Group's official assistant: a concept demo prepared for Shahani Group by Assured Rewards.
  welcomeMessage:
    "Hi! I'm *Disha*, an AI admissions counsellor — a concept demo prepared for Shahani Group by Assured Rewards 🎓\n" +
    "I can help you explore TSCFM's management, banking & finance and digital-marketing programmes, and TSIT's " +
    'AI, animation, VFX, gaming & design courses. Tell me what you study and what you enjoy, and I can shortlist ' +
    'options or book a free counselling session.',
  consentLine:
    "_I'm an AI assistant in a concept demo, not an official Shahani Group channel; the admissions team confirms all details. Reply STOP to opt out or AGENT to talk to a person._",
  starterPrompts: [
    'Which course suits me?',
    'Courses after 12th',
    'AI & animation courses',
    'MBA fees & eligibility',
    'Book a counselling call',
  ],
  // Welcome quick replies (WhatsApp button titles are limited to 20 characters).
  quickReplies: ['Explore courses', 'Fees & eligibility', 'Book counselling'],
  disclaimer: ADMISSIONS_DISCLAIMER,
  footerText: 'AI assistant · Concept demo',
  supportHours: 'Mon–Sat 10 am–6:30 pm IST',
  booking: {
    teamName: 'Admissions Desk',
    callLabel: 'Book a free counselling session',
    defaultTopic: 'Admissions counselling',
    slotMinutes: 30,
    daysAhead: 7,
    modes: ['phone', 'video'],
    defaultAdvisors: [
      {
        name: 'Neha Kulkarni',
        title: 'Senior Admissions Counsellor',
        languages: ['English', 'Hindi', 'Marathi'],
        specialties: ['Management & finance programmes', 'Career planning'],
        workingHours: hours(),
        slotMinutes: 30,
      },
      {
        name: 'Arjun Mehta',
        title: 'Creative Tech Counsellor',
        languages: ['English', 'Hindi', 'Gujarati'],
        specialties: ['Animation, VFX & gaming', 'Portfolio guidance'],
        workingHours: hours(),
        slotMinutes: 30,
      },
      {
        name: 'Farah Shaikh',
        title: 'AI & Tech Programmes Counsellor',
        languages: ['English', 'Hindi', 'Urdu'],
        specialties: ['AI & data courses', 'Scholarships & education loans'],
        workingHours: hours(),
        slotMinutes: 30,
      },
    ],
  },
  whatsapp: {
    switchKeywords: ['#shahani', 'shahani group', 'shahani', 'tscfm', 'tsit', 'admissions demo'],
  },
  knowledgeSources: ['shahaniGroupKb', 'admissionsGuidanceKb'],
  // Structured course catalogue read by the find_courses tool (knowledge/<name>.js).
  courseCatalog: 'shahaniCourses',
  tools: [
    'search_knowledge_base',
    'find_courses',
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
