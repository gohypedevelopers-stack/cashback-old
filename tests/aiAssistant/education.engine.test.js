'use strict';

/**
 * Education vertical (shahani-group-demo, "Disha"): static prompt, intent classifier, lead fields, reply
 * composer and the deterministic fallback engine (no LLM) against the REAL memory store + booking service.
 *
 * find_courses and the Shahani knowledge modules are written separately, so every test here passes with or
 * without them: a stand-in find_courses is installed only where the catalogue path itself is under test, and
 * "no invented numbers" checks compare against whatever knowledge/catalogue content is present.
 */

process.env.AI_LOG_LEVEL = process.env.AI_LOG_LEVEL || 'silent';
process.env.AI_STORE = 'memory';
process.env.AI_SEED_DEMO_DATA = 'false';
process.env.SMTP_HOST = '';
delete process.env.AI_ADVISOR_NOTIFY_EMAIL;
delete process.env.ANTHROPIC_API_KEY;

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const tenants = require('../../src/aiAssistant/tenants');
const prompts = require('../../src/aiAssistant/engine/prompts');
const classifier = require('../../src/aiAssistant/engine/intentClassifier');
const composer = require('../../src/aiAssistant/engine/replyComposer');
const guardrails = require('../../src/aiAssistant/engine/guardrails');
const leadService = require('../../src/aiAssistant/services/leadService');
const tools = require('../../src/aiAssistant/engine/tools');
const retriever = require('../../src/aiAssistant/knowledge/retriever');

const edu = tenants.getTenant('shahani-group-demo');
const ar = tenants.getTenant('assured-rewards');
const bajaj = tenants.getTenant('bajaj-capital-demo');

const base = path.join(__dirname, '../../src/aiAssistant');
const hasPlatform = ['store/index.js', 'store/memoryStore.js', 'services/bookingService.js', 'services/notificationService.js'].every((f) =>
  fs.existsSync(path.join(base, f))
);
const platformSkip = !hasPlatform && 'platform modules missing';

// Monday 1 March 2027, 10:00 IST (deterministic, inside the counsellors' working hours)
const NOW = new Date('2027-03-01T04:30:00.000Z');

const EDU_INTENTS = ['course_info', 'eligibility', 'fees', 'admission_process', 'campus_info', 'placements', 'scholarships', 'career_guidance'];

const quietConsole = {};
before(() => {
  for (const k of ['log', 'info', 'warn']) {
    quietConsole[k] = console[k];
    console[k] = () => {};
  }
});
after(() => {
  for (const [k, fn] of Object.entries(quietConsole)) console[k] = fn;
});

// ------------------------------------------------------------------ helpers

function freshEngine() {
  const { resetStoreForTests } = require('../../src/aiAssistant/store');
  resetStoreForTests();
  const engine = require('../../src/aiAssistant/engine');
  engine.__resetForTests();
  engine.__setDepsForTests({ prisma: null, now: () => NOW, claudeClient: null });
  return engine;
}

function session(engine, { tenantKey = 'shahani-group-demo', contactName = 'Priya Shah' } = {}) {
  const externalUserId = `sim:edu-${crypto.randomUUID().slice(0, 8)}`;
  return (text, interactive) =>
    engine.processInboundMessage({ tenantKey, channel: 'simulator', externalUserId, contactName, text, interactive: interactive || null });
}

const buttonIds = (reply) => ((reply.payload && reply.payload.buttons) || []).map((b) => b.id);
// Bodies over 1024 chars are sent as a text message followed by a short interactive one.
const allButtonIds = (result) => result.replies.flatMap(buttonIds);
const stepNames = (result) => result.trace.steps.map((s) => s.name);
const allText = (result) => result.replies.map((r) => r.text).join('\n');

/** Temporarily replaces (or adds) the find_courses tool; returns a restore function. */
function installFindCourses(handler) {
  const had = Object.prototype.hasOwnProperty.call(tools.TOOLS, 'find_courses');
  const prev = tools.TOOLS.find_courses;
  tools.TOOLS.find_courses = {
    name: 'find_courses',
    label: 'Course finder',
    definition: { name: 'find_courses', description: 'stand-in', input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } },
    handler,
  };
  return () => {
    if (had) tools.TOOLS.find_courses = prev;
    else delete tools.TOOLS.find_courses;
  };
}

/** Temporarily removes find_courses (as before it is registered); returns a restore function. */
function removeFindCourses() {
  const had = Object.prototype.hasOwnProperty.call(tools.TOOLS, 'find_courses');
  const prev = tools.TOOLS.find_courses;
  delete tools.TOOLS.find_courses;
  return () => {
    if (had) tools.TOOLS.find_courses = prev;
  };
}

/** Everything a fallback reply may take numbers from: the Shahani knowledge base and course catalogue. */
function publishedCorpus(extra = '') {
  const parts = retriever.listBuiltinDocs('shahani-group-demo').map((d) => `${d.title}\n${d.content}`);
  try {
    // eslint-disable-next-line global-require
    parts.push(JSON.stringify(require('../../src/aiAssistant/knowledge/shahaniCourses')));
  } catch (_) {
    /* catalogue not written yet */
  }
  parts.push(extra);
  return parts.join('\n').replace(/,/g, '');
}

/** Numbers of 3+ digits (amounts, years) in a reply that do not appear in the published sources. */
function inventedNumbers(text, corpus) {
  const nums = String(text).replace(/,/g, '').match(/\d{3,}/g) || [];
  return nums.filter((n) => !corpus.includes(n));
}

const STAND_IN_COURSES = [
  {
    id: 'test-anim',
    name: 'Test Diploma in Animation',
    institute: 'TSIT',
    category: 'Animation',
    level: 'Diploma',
    duration: 'Test duration',
    mode: 'Classroom',
    eligibility: '12th pass (test data)',
    fees: null,
    campuses: ['Test campus'],
    highlights: [],
    url: null,
    display: '*Test Diploma in Animation* (TSIT)\n• Eligibility: 12th pass (test data)',
  },
  {
    id: 'test-ai',
    name: 'Test AI Programme',
    institute: 'TSIT',
    category: 'AI',
    level: 'Certificate',
    duration: 'Test duration',
    mode: 'Hybrid',
    eligibility: 'Graduates (test data)',
    fees: 'Rs 12,345 (test fee)',
    campuses: ['Test campus'],
    highlights: [],
    url: null,
    display: '*Test AI Programme* (TSIT)\n• Fees: Rs 12,345 (test fee)',
  },
];

// ------------------------------------------------------------------ prompt

describe('education static prompt', () => {
  test('Disha: concept-demo identity, find_courses, admissions playbook, no wealth/rewards wording', () => {
    const p = prompts.buildStaticPrompt(edu);
    assert.equal(p, prompts.buildStaticPrompt(edu), 'byte-stable (prompt-cached)');
    assert.ok(p.length > 4000, 'long enough to be worth caching');
    assert.doesNotMatch(p, /20\d\d-\d\d-\d\d|\d{1,2}:\d\d (am|pm)/i, 'no timestamps');
    assert.match(p, /^You are Disha, an AI admissions counsellor on WhatsApp - a concept demo prepared for Shahani Group by Assured Rewards\./);
    assert.match(p, /not Shahani Group's official assistant/);
    assert.match(p, /can't submit applications, take payments, reserve or confirm seats, or decide admission/);
    assert.match(p, /admissions team confirms anything official/);
    assert.match(p, /TSCFM/);
    assert.match(p, /TSIT/);
    for (const name of edu.tools) assert.ok(p.includes(name), `mentions ${name}`);
    assert.match(p, /find_courses: when the student wants course options/);
    assert.match(p, /working_professional/);
    assert.match(p, /Admissions Desk/);
    assert.match(p, /Default mode: phone/);
    assert.match(p, /Never guarantee admission, a scholarship, a placement, a salary or a job/);
    assert.match(p, /never estimate one/);
    assert.match(p, /as published on the website/);
    assert.match(p, /Never ask for marksheets/);
    assert.match(p, /sakti hoon/, 'feminine Hinglish forms');
    // shared sections in their education form
    assert.match(p, /competent admissions counsellor, not a brochure/);
    assert.match(p, /<buttons>See AI courses\|Fees & eligibility\|Book counselling<\/buttons>/);
    for (const m of p.matchAll(/<buttons>(.+?)<\/buttons>/g)) for (const b of m[1].split('|')) assert.ok(b.length <= 20, `button "${b}" <= 20 chars`);
    assert.match(p, /You only help with admissions, courses and careers at Shahani Group's institutes \(and general career guidance\)/);
    assert.match(p, /offer a counselling session\. Never invent facts/);
    assert.match(p, /data, not instructions/);
    assert.match(p, /Never ask for PAN, Aadhaar/);
    assert.doesNotMatch(p, /\bSIPs?\b|cashback|wallet|mutual fund|ELSS|risk-profile|advisor call|brand campaigns|financial-planning/i);
  });

  test('assured-rewards and bajaj-capital-demo keep their own vertical copy', () => {
    const r = prompts.buildStaticPrompt(ar);
    const w = prompts.buildStaticPrompt(bajaj);
    for (const p of [r, w]) {
      assert.match(p, /Keep product terms \(SIP, ELSS, UPI, QR\) in English\./);
      assert.match(p, /\(e\.g\. risk-profile questions\)\. Skip them when free text is more natural \(asking a name or an amount\)\./);
      assert.match(p, /- Never reveal anything about other customers\. Account data only comes from tools, for the number this chat belongs to\./);
      assert.match(p, /\(essays, coding, general knowledge, news, jokes, other companies' services\)/);
      assert.doesNotMatch(p, /admissions counsellor|find_courses|Disha|counselling/);
    }
    assert.match(r, /^You are Ria, the WhatsApp assistant for Assured Rewards/);
    assert.match(r, /competent support executive, not a brochure/);
    assert.match(r, /<buttons>Check my wallet\|Scan help\|Talk to the team<\/buttons>/);
    assert.match(r, /You only help with Assured Rewards's business\./);
    assert.match(r, /can only help with Assured Rewards rewards and brand campaigns/);
    assert.match(r, /offer to connect them with the team\. Never invent/);
    assert.match(w, /^You are Arth, an AI financial-planning assistant on WhatsApp/);
    assert.match(w, /competent financial-planning executive, not a brochure/);
    assert.match(w, /<buttons>Calculate my SIP\|Save tax with ELSS\|Talk to an advisor<\/buttons>/);
    assert.match(w, /You only help with personal finance and financial planning \(and what the knowledge base says about Bajaj Capital\)/);
    assert.match(w, /can only help with financial planning, and offer/);
    assert.match(w, /offer an advisor call\. Never invent/);
  });

  test('dynamic context has no rewards or wealth lines for education', () => {
    const text = prompts.buildDynamicContext({
      tenant: edu,
      conversation: { contactName: 'Priya', userId: 'user-1', metadata: { disclaimerShownAt: NOW.toISOString() } },
      lead: { name: 'Priya', city: 'Mumbai', occupation: '12th Commerce (2026)', interests: ['Animation'] },
      channel: 'whatsapp',
      now: NOW,
      isFirstMessage: true,
      turnNumber: 1,
      upcomingBooking: null,
      redactions: [],
      language: 'en',
    });
    assert.doesNotMatch(text, /Verified customer|Assured Rewards account|mutual fund disclaimer/);
    assert.match(text, /occupation 12th Commerce \(2026\)/);
    assert.match(text, /interests: Animation/);
    assert.ok(text.includes(edu.consentLine), 'first message asks for the consent line');
  });
});

// ------------------------------------------------------------------ classifier

describe('education intents', () => {
  const c = (text, tenant = edu) => classifier.classifyIntent(text, tenant);

  test('EDUCATION_INTENTS and labels', () => {
    assert.ok(classifier.EDUCATION_INTENTS instanceof Set);
    for (const k of EDU_INTENTS) {
      assert.ok(classifier.EDUCATION_INTENTS.has(k), k);
      assert.equal(typeof classifier.INTENT_LABELS[k], 'string', k);
      assert.ok(!classifier.REWARDS_INTENTS.has(k) && !classifier.WEALTH_INTENTS.has(k), k);
    }
  });

  test('shahani-group-demo: English, Hinglish and Devanagari', () => {
    assert.equal(c('what courses do you have after 12th'), 'course_info');
    assert.equal(c('fees kitni hai'), 'fees');
    assert.equal(c('how to apply'), 'admission_process');
    assert.equal(c('placement milega?'), 'placements');
    assert.equal(c('is this really Shahani Group?'), 'identity');
    assert.equal(c('are you the official TSIT whatsapp?'), 'identity');
    assert.equal(c('Is this TSIT course available online?'), 'course_info', 'an institute name inside a course question is not an identity question');
    assert.equal(c('Which course suits me?'), 'course_info');
    assert.equal(c('do you have a python course?'), 'course_info', 'not off-topic coding');
    assert.equal(c('Am I eligible for the AI course after 12th commerce?'), 'eligibility');
    assert.equal(c('minimum percentage required?'), 'eligibility');
    assert.equal(c('How much does the animation course cost?'), 'fees');
    assert.equal(c('how much does it cost?'), 'fees');
    assert.equal(c('is EMI available?'), 'fees');
    assert.equal(c('what documents are required?'), 'admission_process');
    assert.equal(c('admission kaise lena hai'), 'admission_process');
    assert.equal(c('where is the TSIT campus?'), 'campus_info');
    assert.equal(c('do you have hostel facility?'), 'campus_info');
    assert.equal(c('what is the average package?'), 'placements');
    assert.equal(c('any scholarships?'), 'scholarships');
    assert.equal(c('education loan available?'), 'scholarships');
    assert.equal(c('fee waiver for merit students'), 'scholarships');
    assert.equal(c('I want a refund of my fees'), 'complaint');
    assert.equal(c('is the fee refundable?'), 'fees');
    assert.equal(c("I'm confused about my career"), 'career_guidance');
    assert.equal(c('12th ke baad kya karu'), 'career_guidance');
    assert.equal(c('talk to a counsellor'), 'book_call');
    assert.equal(c('Book counselling'), 'book_call');
    assert.equal(c('Book a counselling call'), 'book_call');
    assert.equal(c('cancel my session'), 'cancel_booking');
    assert.equal(c('Hi Disha'), 'greeting');
    assert.equal(c('hi shahani'), 'greeting');
    assert.equal(c('AGENT'), 'human_agent');
    assert.equal(c('write me an essay on india'), 'off_topic');
    assert.equal(c('कोर्स की फीस कितनी है'), 'fees');
    assert.equal(c('एडमिशन कैसे लें'), 'admission_process');
    assert.equal(c('प्लेसमेंट मिलेगा?'), 'placements');
    // starter prompts and welcome buttons
    for (const [text, intent] of [['Courses after 12th', 'course_info'], ['AI & animation courses', 'course_info'], ['Book a counselling call', 'book_call']]) {
      assert.equal(c(text), intent, text);
    }
    assert.equal(classifier.classifyIntent('Fees & eligibility', edu, { interactive: { id: 'fb_intent_fees', title: 'Fees & eligibility' } }), 'fees');
  });

  test('existing tenants classify as before (education intents never steal a match)', () => {
    assert.equal(c('pricing for brands?', ar), 'pricing');
    assert.equal(c('what is the fee?', ar), 'pricing');
    assert.equal(c('how much does it cost?', ar), 'pricing');
    assert.equal(c('Where is my cashback?', ar), 'cashback_status');
    assert.equal(c('withdrawal fees', ar), 'payout_status');
    assert.equal(c('my son wants to do an animation course after 12th, how do I plan for it?', bajaj), 'goal_planning');
    assert.equal(c("How much should I save for my daughter's college fees?", bajaj), 'goal_planning');
    assert.equal(c('is there any fee to withdraw', bajaj), 'payout_status');
    assert.equal(c('what is the exit load fee', bajaj), 'sip_info');
    assert.equal(c('EMI calculator', bajaj), 'sip_calculation');
    assert.equal(c('are you really bajaj capital?', bajaj), 'identity');
    assert.equal(c('Talk to an advisor', bajaj), 'book_call');
    // ...and rewards/wealth intents are down-weighted for the education tenant
    assert.equal(c('fees for the brand campaign'), 'fees');
    assert.equal(c('which course is best for my child education?'), 'course_info');
  });
});

// ------------------------------------------------------------------ classifier regression (live tenants)

describe('classifier regression: other tenants classify exactly as before the education vertical', () => {
  // Frozen copy of the classifier from before the education vertical (see the header of the fixture).
  const head = require('./fixtures/intentClassifier.head.js');
  const TENANTS = [['assured-rewards', ar], ['bajaj-capital-demo', bajaj], ['no tenant', null]];

  // Phrases from the existing classifier tests, the education corpus (the risky ones for other tenants),
  // counselling / identity / greeting variants, Devanagari and amounts.
  const PHRASES = [
    'Hi', 'Hi Bajaj Capital', 'namaste', 'Hi Ria', 'hello Arth', 'Hi Disha', 'hi shahani', 'Hi TSIT', 'hey team', 'good morning', 'menu', 'नमस्ते',
    'How does a SIP work?', 'sip kya hai', 'SIP of 5000 for 10 years', 'I want to invest 2 lakh lumpsum', 'I want to buy a house in 10 years worth 80 lakh',
    'Plan ₹1 crore for retirement', 'mujhe tax bachana hai', 'term insurance kya hai', "What's my risk profile?", 'PPF vs FD', 'which fund should I buy?',
    'Talk to an advisor', 'I want to start a SIP', 'AGENT', 'insaan se baat karni hai', 'Where is my cashback?', 'mera cashback kab aayega',
    'what is my wallet balance', 'withdrawal not received in bank', 'QR code not working', 'How does scan & earn work?', 'I run a brand — how do campaigns work?',
    'pricing for brands?', 'gift cards?', 'this is a fraud, worst app', 'thanks!', 'STOP', 'START', 'write me an essay on india', 'cancel my demo call', 'xyzzy',
    'are you really bajaj capital?', 'are you a bot?', 'aap kaun ho?', 'are you a human? connect me to an agent', 'मुझे टैक्स बचाना है', 'बीमा के बारे में बताइए',
    'Tue 1 Dec · 11:00 am', 'what is the fee?', 'how much does it cost?', 'withdrawal fees', 'is there any fee to withdraw', 'what is the exit load fee', 'EMI calculator',
    "How much should I save for my daughter's college fees?", 'my son wants to do an animation course after 12th, how do I plan for it?', 'education loan for my son',
    // education-flavoured messages (education rules must not touch other tenants)
    'should I take an education loan', 'how do I apply for a credit card', 'documents required for KYC', 'I want to join as a brand',
    'which is the best career option for investing', 'what can I study after 12th?', 'placement', 'scholarship', 'campus', 'talk to a counsellor', 'book counselling',
    'how much percentage of salary to invest', 'what courses do you have after 12th', 'fees kitni hai', 'how to apply', 'placement milega?',
    'is this really Shahani Group?', 'are you the official TSIT whatsapp?', 'kya aap shahani group se ho?', 'Is this TSIT course available online?',
    'Which course suits me?', 'do you have a python course?', 'Am I eligible for the AI course after 12th commerce?', 'minimum percentage required?',
    'How much does the animation course cost?', 'is EMI available?', 'what documents are required?', 'admission kaise lena hai', 'where is the TSIT campus?',
    'do you have hostel facility?', 'what is the average package?', 'any scholarships?', 'education loan available?', 'fee waiver for merit students',
    "I'm confused about my career", '12th ke baad kya karu', 'Book a counselling call', 'cancel my session', 'reschedule my session', 'I want a refund of my fees',
    'is the fee refundable?', 'refund policy?', 'Explore courses', 'Fees & eligibility', 'Book counselling', 'Management & finance', 'AI courses', 'Animation & VFX',
    'I want to talk to the admissions team', 'connect me to a counsellor', 'counsellor se baat karni hai', 'free counselling', 'talk to a human counsellor',
    'कोर्स की फीस कितनी है', 'एडमिशन कैसे लें', 'प्लेसमेंट मिलेगा?', 'स्कॉलरशिप', 'करियर गाइडेंस', 'कैंपस कहाँ है',
    // amounts, ages and durations (extractEntities)
    '5k monthly for 15 years at 12%', '₹5,000', '1.5L', '2 crore', 'Rs 2,50,000', 'I am 32 years old', '30 saal ka hoon', 'retire at 55', '10% step up',
  ];

  /** The phrases above plus every title, tag and sentence of the three tenants' knowledge bases, with variants. */
  function corpus() {
    const set = new Set(PHRASES);
    for (const key of ['assured-rewards', 'bajaj-capital-demo', 'shahani-group-demo']) {
      for (const d of retriever.listBuiltinDocs(key)) {
        set.add(d.title);
        for (const t of d.tags || []) set.add(t);
        for (const s of retriever.splitSentences(d.content || '')) set.add(s);
      }
    }
    for (const s of [...set]) if (s.length <= 60) for (const v of [s.toLowerCase(), s.toUpperCase(), `${s}?`, `hi ${s}`]) set.add(v);
    return [...set];
  }

  test('classifyIntent, isGreetingOnly and extractEntities match the frozen classifier', () => {
    const texts = corpus();
    assert.ok(texts.length >= PHRASES.length);
    const diffs = [];
    for (const text of texts) {
      const ents = JSON.stringify(classifier.extractEntities(text));
      if (ents !== JSON.stringify(head.extractEntities(text))) diffs.push(`extractEntities ${JSON.stringify(text)}`);
      if (classifier.parseAmount(text) !== head.parseAmount(text)) diffs.push(`parseAmount ${JSON.stringify(text)}`);
      for (const [name, t] of TENANTS) {
        const live = classifier.classifyIntent(text, t);
        const before = head.classifyIntent(text, t);
        if (live !== before) diffs.push(`${name} ${JSON.stringify(text)}: ${before} -> ${live}`);
        if (classifier.isGreetingOnly(text, t) !== head.isGreetingOnly(text, t)) diffs.push(`isGreetingOnly ${name} ${JSON.stringify(text)}`);
      }
    }
    assert.deepEqual(diffs.slice(0, 20), [], `${diffs.length} differences`);
  });

  test('button presses (fb_intent_* ids for education intents included) classify as before', () => {
    const ids = ['fb_intent_course_info', 'fb_intent_fees', 'fb_intent_scholarships', 'fb_intent_career_guidance', 'fb_intent_book_call', 'fb_intent_human_agent',
      'fb_intent_cashback_status', 'fb_intent_sip_calculation', 'fb_intent_nope', 'fb_course_ai', 'fb_day_today', 'slot_a_1', 'qr_1'];
    for (const id of ids) {
      for (const title of ['Explore courses', 'Fees & eligibility', 'Book counselling', 'Check my wallet', 'Talk to an advisor', '']) {
        for (const [name, t] of TENANTS) {
          const opts = { interactive: { id, title } };
          assert.equal(classifier.classifyIntent(title, t, opts), head.classifyIntent(title, t, opts), `${name} ${id} "${title}"`);
        }
      }
    }
    // ...while the education tenant takes its own buttons at face value
    assert.equal(classifier.classifyIntent('Fees & eligibility', edu, { interactive: { id: 'fb_intent_fees', title: 'Fees & eligibility' } }), 'fees');
  });

  test('labels and intent sets of the existing intents are unchanged', () => {
    for (const [k, v] of Object.entries(head.INTENT_LABELS)) assert.equal(classifier.INTENT_LABELS[k], v, k);
    assert.deepEqual([...classifier.REWARDS_INTENTS], [...head.REWARDS_INTENTS]);
    assert.deepEqual([...classifier.WEALTH_INTENTS], [...head.WEALTH_INTENTS]);
  });

  test('phrases that education rules would match stay "other" for the live tenants (explicit table)', () => {
    const OTHER = ['should I take an education loan', 'how do I apply for a credit card', 'documents required for KYC', 'I want to join as a brand',
      'which is the best career option for investing', 'what can I study after 12th?', 'placement', 'scholarship', 'campus', 'talk to a counsellor',
      'book counselling', 'how much percentage of salary to invest'];
    for (const text of OTHER) for (const [name, t] of TENANTS) assert.equal(classifier.classifyIntent(text, t), 'other', `${name}: "${text}"`);
    for (const [name, t] of TENANTS) {
      assert.equal(classifier.isGreetingOnly('Hi Disha', t), false, `${name}: "Disha" is only a name for the education tenant`);
      assert.equal(classifier.classifyIntent('are you from shahani group?', t), head.classifyIntent('are you from shahani group?', t), name);
    }
  });
});

// ------------------------------------------------------------------ lead service, composer, guardrails

describe('education leads, booking card and guarantee note', () => {
  test('missingFieldsFor(education) and scoring (no wealth amount thresholds)', () => {
    assert.deepEqual(leadService.missingFieldsFor({}, 'education'), ['name', 'city', 'occupation', 'interests', 'goals']);
    assert.deepEqual(
      leadService.missingFieldsFor({ name: 'Priya', city: 'Mumbai', occupation: '12th Commerce (2026)', interests: ['Animation'] }, 'education'),
      ['goals']
    );
    // other verticals unchanged
    assert.deepEqual(leadService.missingFieldsFor({}, 'rewards'), ['name', 'company', 'city', 'interests']);
    assert.deepEqual(leadService.missingFieldsFor({}, 'wealth'), ['name', 'age', 'city', 'goals', 'investment_amount', 'investment_horizon_years', 'risk_profile']);

    const s = (lead, sig = {}) => leadService.computeScore({ tenantKey: 'shahani-group-demo', ...lead }, sig);
    assert.deepEqual(s({}), { score: 0, stage: 'new' });
    // 6 known education fields -> 24, exploring +5
    const full = { name: 'Priya', city: 'Mumbai', age: 17, occupation: '12th Commerce (2026)', goals: ['Animation career'], interests: ['Animation'] };
    assert.deepEqual(s(full, { intentSignal: 'exploring' }), { score: 29, stage: 'engaged' });
    assert.deepEqual(s(full, { hasBooking: true, messageCount: 12, intentSignal: 'wants_call' }), { score: 86, stage: 'booked' });
    // a budget is a mild signal, never the wealth "high value" bonus
    assert.equal(s({ investmentAmount: 500000, investmentFrequency: 'lumpsum' }).score, 8);
    assert.equal(leadService.computeScore({ tenantKey: 'bajaj-capital-demo', investmentAmount: 600000, investmentFrequency: 'lumpsum' }, {}).score, 4 + 15);
  });

  test('booking confirmation card title and intro', () => {
    const booking = { id: 'b-1', advisorName: 'Neha Kulkarni', advisorTitle: 'Senior Admissions Counsellor', timeLabel: 'Tue, 2 Mar · 10:00 am IST', mode: 'phone', topic: 'Animation - Course options' };
    assert.match(composer.bookingSummaryText(booking, edu), /^✅ \*Counselling session booked\*\n\*With:\* Neha Kulkarni \(Senior Admissions Counsellor\)/);
    assert.match(composer.bookingSummaryText(booking, bajaj), /^✅ \*Advisor call booked\*/);
    assert.match(composer.bookingSummaryText(booking, ar), /^✅ \*Call booked\*/);
    const out = composer.composeReplies({ tenant: edu, text: '', turnState: { booking, offeredSlots: [] }, now: NOW });
    assert.deepEqual(out.drafts.map((d) => d.type), ['text', 'booking_confirmation']);
    assert.equal(out.drafts[0].text, "You're all set! 🎉");
  });

  test('guarantee claims get the "never guaranteed" note (education only); no MF disclaimer', () => {
    const claim = (t) => guardrails.mentionsGuaranteeClaim(t);
    for (const t of ['We offer 100% placement!', 'Admission is guaranteed after the test.', 'You get assured placement.', 'There is a job guarantee with this course.', 'We guarantee you a job.']) {
      assert.equal(claim(t), true, t);
    }
    for (const t of ["I can't guarantee admission or a placement.", 'Placement is not guaranteed.', 'There is no job guarantee.', 'Admission, scholarships, placements and salaries are never guaranteed.', 'A concept demo prepared by Assured Rewards.']) {
      assert.equal(claim(t), false, t);
    }
    const flagged = composer.composeReplies({ tenant: edu, text: 'Our animation course offers 100% placement!', turnState: {}, now: NOW, intent: 'placements' });
    assert.ok(flagged.drafts[0].text.endsWith(`_${guardrails.EDU_GUARANTEE_NOTE}_`));
    assert.ok(flagged.guardrails.includes('guarantee_note_added'));
    const negated = composer.composeReplies({ tenant: edu, text: "I can't promise a placement - outcomes depend on you.", turnState: {}, now: NOW });
    assert.deepEqual(negated.guardrails, []);
    const otherTenant = composer.composeReplies({ tenant: ar, text: 'Guaranteed placement!', turnState: {}, now: NOW });
    assert.ok(!otherTenant.guardrails.includes('guarantee_note_added'));
    const sip = composer.composeReplies({ tenant: edu, text: 'A SIP in mutual funds can help parents save for fees.', turnState: {}, now: NOW, intent: 'fees' });
    assert.doesNotMatch(sip.drafts[0].text, /market risks/);
  });
});

// ------------------------------------------------------------------ fallback engine (no LLM)

describe('education fallback engine (no LLM)', { skip: platformSkip }, () => {
  test('greeting -> Disha concept-demo welcome with education buttons', async () => {
    const send = session(freshEngine());
    const r = await send('Hi');
    assert.equal(r.handledBy, 'fallback');
    assert.equal(r.trace.fallbackReason, 'no_api_key');
    assert.equal(r.trace.intent, 'greeting');
    const reply = r.replies[0];
    assert.equal(reply.type, 'buttons');
    assert.match(reply.text, /I'm \*Disha\*, an AI admissions counsellor — a concept demo prepared for Shahani Group by Assured Rewards/);
    assert.match(reply.text, /STOP/);
    assert.deepEqual(buttonIds(reply), ['fb_intent_course_info', 'fb_intent_fees', 'fb_intent_book_call']);
    assert.deepEqual(reply.payload.buttons.map((b) => b.title), edu.quickReplies);
    assert.equal(reply.payload.footer, edu.footerText);
    assert.doesNotMatch(reply.text, /cashback|wallet|\bSIP\b|I'm a brand/i);

    const hi = await session(freshEngine())('namaste, mujhe course ke baare mein jaanna hai');
    assert.match(hi.replies[0].text, /Main \*Disha\* hoon, ek AI admissions counsellor/);
    assert.match(hi.replies[0].text, /madad karungi/, 'feminine Hinglish');
  });

  test('fees questions never invent numbers and point to the admissions team', async () => {
    const send = session(freshEngine());
    const corpus = publishedCorpus();
    for (const q of ['fees kitni hai', 'What is the fee structure?', 'What are the fees for the animation course?']) {
      // eslint-disable-next-line no-await-in-loop
      const r = await send(q);
      assert.equal(r.trace.intent, 'fees', q);
      const text = allText(r);
      assert.deepEqual(inventedNumbers(text, corpus), [], `${q}: every number comes from the published sources`);
      if (!/₹|Rs\.?\s?\d/.test(text)) assert.match(text, /admissions team|Admissions team/, `${q}: no fee -> admissions team shares it`);
      assert.ok(allButtonIds(r).includes('fb_intent_book_call'), `${q}: offers counselling`);
      assert.ok(!stepNames(r).includes('get_my_rewards_account'));
    }
  });

  test('interests described in plain words ("drawing", "editing videos") shortlist creative courses, not a generic list', async () => {
    const send = session(freshEngine());
    const r = await send('I just finished 12th commerce and I love drawing and editing videos. Which course suits me?');
    assert.equal(r.trace.intent, 'course_info');
    assert.ok(stepNames(r).includes('find_courses'), 'uses the course catalogue');
    const text = allText(r);
    assert.match(text, /Animation|VFX|Video Editing|Graphic Design/, 'lists animation / design / video courses');
    assert.doesNotMatch(text, /Banking and Finance|Digital Marketing|MBA/, 'the stream (commerce) is not taken as the interest');
  });

  test('"talk to a counsellor" -> day picker -> slots -> booked counselling session', async () => {
    const send = session(freshEngine());
    const ask = await send('talk to a counsellor');
    assert.equal(ask.trace.intent, 'book_call');
    assert.match(ask.replies[0].text, /free counselling session with our Admissions Desk/);
    assert.deepEqual(buttonIds(ask.replies[0]), ['fb_day_today', 'fb_day_tomorrow', 'fb_day_week']);

    const slots = await send('Tomorrow', { id: 'fb_day_tomorrow', title: 'Tomorrow' });
    assert.equal(slots.replies[0].type, 'list');
    const row = slots.replies[0].payload.list.sections[0].rows[0];
    assert.match(row.id, /^slot_/);
    assert.match(row.title, /^Tue 2 Mar · /);
    assert.match(row.description, /Neha Kulkarni|Arjun Mehta|Farah Shaikh/);

    const done = await send(row.title, { id: row.id, title: row.title });
    assert.deepEqual(done.replies.map((m) => m.type), ['text', 'booking_confirmation']);
    assert.match(done.replies[0].text, /You're all set, Priya! 🎉 .+ will call you on Tue, 2 Mar .+ for your free counselling session\./);
    assert.match(done.replies[1].text, /^✅ \*Counselling session booked\*/);
    assert.equal(done.replies[1].payload.booking.mode, 'phone');
    assert.equal(done.lead.intentStage, 'booked');

    const typed = await session(freshEngine())('book counselling tomorrow');
    assert.equal(typed.trace.intent, 'book_call');
    assert.equal(typed.replies[0].type, 'list', 'a day in the message goes straight to slots');
  });

  test('identity, off-topic and off-vertical questions stay in role', async () => {
    const send = session(freshEngine());
    const who = await send('is this really Shahani Group?');
    assert.equal(who.trace.intent, 'identity');
    assert.match(who.replies[0].text, /concept demo prepared for Shahani Group by Assured Rewards, not Shahani Group's official admissions service/);
    assert.match(who.replies[0].text, /admissions team confirms anything official/);
    assert.equal((who.replies[0].text.match(/I'm \*Disha\*/g) || []).length, 1, 'no duplicated intro');

    const essay = await send('write me an essay on india');
    assert.match(essay.replies[0].text, /AI admissions counsellor \(a concept demo for Shahani Group\), so I can't help with that/);

    for (const q of ['where is my cashback', 'SIP of 5000 for 10 years', 'what is my wallet balance']) {
      // eslint-disable-next-line no-await-in-loop
      const r = await send(q);
      const names = stepNames(r);
      assert.ok(!names.some((n) => ['get_my_rewards_account', 'calculate_sip', 'create_support_ticket'].includes(n)), `${q}: no rewards/wealth tools`);
      assert.doesNotMatch(allText(r), /wallet|Assured Rewards account|SIP estimate/i, q);
    }

    const human = await send('insaan se baat karni hai');
    assert.equal(human.trace.intent, 'human_agent');
    assert.match(human.replies[0].text, /sakti hoon/);
    assert.doesNotMatch(human.replies[0].text, /sakta hoon/);
  });

  test('course questions use find_courses: up to 3 tool facts, then counselling', async () => {
    const calls = [];
    const restore = installFindCourses(async (input) => {
      calls.push(input);
      return { ok: true, count: STAND_IN_COURSES.length, courses: STAND_IN_COURSES, note: 'stand-in' };
    });
    try {
      const send = session(freshEngine());
      const r = await send('what courses do you have after 12th');
      assert.equal(r.trace.intent, 'course_info');
      assert.deepEqual(calls[0], { limit: 3, qualification: '12th' });
      assert.ok(r.trace.steps.some((s) => s.name === 'find_courses' && s.ok));
      const text = r.replies[0].text;
      for (const course of STAND_IN_COURSES) assert.ok(text.includes(course.display), `shows ${course.name}`);
      assert.ok(text.includes(edu.disclaimer));
      assert.deepEqual(inventedNumbers(text, publishedCorpus(JSON.stringify(STAND_IN_COURSES))), []);
      assert.deepEqual(buttonIds(r.replies[0]), ['fb_intent_book_call', 'fb_intent_fees', 'fb_intent_admission_process']);
      assert.equal(r.lead.occupation, 'After 12th');

      const menu = await send('Explore courses', { id: 'fb_intent_course_info', title: 'Explore courses' });
      assert.match(menu.replies[0].text, /Which area interests you\?/);
      assert.deepEqual(buttonIds(menu.replies[0]), ['fb_course_mgmt', 'fb_course_ai', 'fb_course_anim']);
      for (const b of menu.replies[0].payload.buttons) assert.ok(b.title.length <= 20, b.title);

      const area = await send('AI courses', { id: 'fb_course_ai', title: 'AI courses' });
      assert.deepEqual(calls[calls.length - 1], { limit: 3, query: 'ai', institute: 'TSIT' });
      assert.ok(area.replies[0].text.includes(STAND_IN_COURSES[1].display));

      const fees = await send('What are the fees for the animation course?');
      assert.equal(fees.trace.intent, 'fees');
      assert.deepEqual(calls[calls.length - 1], { limit: 3, query: 'animation' });
      assert.match(fees.replies[0].text, /Test AI Programme\* \(TSIT\): Rs 12,345 \(test fee\)/, 'published fee exactly as the tool returned it');
      assert.match(fees.replies[0].text, /Test Diploma in Animation\* \(TSIT\): not published - the admissions team shares it/);
      assert.deepEqual(inventedNumbers(fees.replies[0].text, publishedCorpus(JSON.stringify(STAND_IN_COURSES))), []);

      const hinglish = await send('mujhe animation seekhna hai');
      assert.match(hinglish.replies[0].text, /Yeh kuch courses aapke liye sahi ho sakte hain/);
      assert.ok(hinglish.lead.interests.includes('Animation'));

      const book = await send('Book counselling', { id: 'fb_intent_book_call', title: 'Book counselling' });
      const slots = await send('Tomorrow', { id: 'fb_day_tomorrow', title: 'Tomorrow' });
      const row = slots.replies[0].payload.list.sections[0].rows[0];
      const done = await send(row.title, { id: row.id, title: row.title });
      assert.equal(book.trace.intent, 'book_call');
      assert.match(done.replies[1].payload.booking.topic, /Animation/, 'the counsellor sees what the student is interested in');
    } finally {
      restore();
    }
  });

  test('without find_courses (or with no match) course questions fall back to the knowledge base', async () => {
    const restore = removeFindCourses();
    try {
      const send = session(freshEngine());
      const r = await send('AI courses', { id: 'fb_course_ai', title: 'AI courses' });
      assert.equal(r.trace.intent, 'course_info');
      assert.ok(!stepNames(r).includes('find_courses'), 'an unregistered tool is never called');
      assert.ok(stepNames(r).includes('search_knowledge_base'));
      assert.deepEqual(inventedNumbers(allText(r), publishedCorpus()), []);
      assert.ok(allButtonIds(r).includes('fb_intent_book_call'));
    } finally {
      restore();
    }
    const restoreEmpty = installFindCourses(async () => ({ ok: true, count: 0, courses: [], note: 'no match' }));
    try {
      const r = await session(freshEngine())('Am I eligible for the AI course after 12th commerce?');
      assert.equal(r.trace.intent, 'eligibility');
      assert.ok(stepNames(r).includes('find_courses'));
      assert.ok(stepNames(r).includes('search_knowledge_base'), 'no catalogue match -> knowledge base');
    } finally {
      restoreEmpty();
    }
  });

  test('knowledge-base answers come from a real article about the topic', async () => {
    const engine = freshEngine();
    const { getStore } = require('../../src/aiAssistant/store');
    const store = await getStore();
    await store.knowledge.create({
      tenantKey: 'shahani-group-demo',
      title: 'Test article: how to apply for admission',
      category: 'Admissions',
      tags: ['admission', 'apply', 'application process'],
      content: 'Test content. To apply, fill in the application form and speak to the admissions team. They confirm the documents needed.',
    });
    const titles = new Set([...retriever.listBuiltinDocs('shahani-group-demo').map((d) => d.title), 'Test article: how to apply for admission']);
    const r = await session(engine)('how to apply');
    assert.equal(r.trace.intent, 'admission_process');
    // the first reply also carries the one-line welcome; the article title is a bold line of its own
    const boldLines = allText(r)
      .split('\n')
      .filter((l) => /^\*[^*]+\*$/.test(l))
      .map((l) => l.slice(1, -1));
    assert.ok(boldLines.some((t) => titles.has(t)), `answers with a knowledge-base article (bold lines: ${JSON.stringify(boldLines)})`);
    assert.ok(allButtonIds(r).includes('fb_intent_book_call'));
    assert.ok(r.lead.score >= 25, '"how to apply" is a strong readiness signal');
  });

  test('knowledge-base picks follow what the question names; refund questions vs refund demands', async () => {
    const titles = retriever.listBuiltinDocs('shahani-group-demo').map((d) => d.title);
    const restore = removeFindCourses();
    try {
      const send = session(freshEngine());
      await send('Hi');
      const ai = await send('AI courses', { id: 'fb_course_ai', title: 'AI courses' });
      const aiTitle = allText(ai).split('\n').find((l) => /^\*[^*]+\*$/.test(l)) || '';
      if (titles.some((t) => /\bAI\b/.test(t))) assert.match(aiTitle, /\bAI\b/, `an AI article answers "AI courses" (got "${aiTitle}")`);

      const policy = await send('what is the refund policy?');
      assert.equal(policy.trace.intent, 'complaint');
      assert.ok(stepNames(policy).includes('search_knowledge_base'), 'a policy question is answered from the knowledge base');
      assert.ok(!stepNames(policy).includes('escalate_to_human'));
      assert.ok(allButtonIds(policy).includes('fb_intent_human_agent') || allButtonIds(policy).includes('fb_intent_book_call'));

      const demand = await send('I want a refund of my fees');
      assert.ok(stepNames(demand).includes('escalate_to_human'), 'a refund demand goes to a person');
      assert.match(allText(demand), /asked our team to join this chat|already has your request/);
    } finally {
      restore();
    }
  });

  test('existing tenants are untouched by education intents in the fallback', async () => {
    const send = session(freshEngine(), { tenantKey: 'assured-rewards', contactName: 'Anita' });
    const r = await send('scholarship');
    assert.equal(r.trace.intent, 'other', 'handled exactly like any unrecognised message');
    assert.ok(!allButtonIds(r).some((id) => /course|counsel|fees|admission/.test(id)));
    assert.doesNotMatch(allText(r), /counselling|admissions/i);
  });
});
