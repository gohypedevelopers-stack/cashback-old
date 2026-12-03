'use strict';

/**
 * Shahani Group course catalogue (knowledge/shahaniCourses.js) and the find_courses tool, plus the
 * Shahani tenant copy that points students at it. No network, no database.
 * Run: npm run test:ai
 */

process.env.AI_LOG_LEVEL = process.env.AI_LOG_LEVEL || 'silent';
delete process.env.ANTHROPIC_API_KEY;

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const tools = require('../../src/aiAssistant/engine/tools');
const findCourses = require('../../src/aiAssistant/engine/tools/findCourses');
const courses = require('../../src/aiAssistant/knowledge/shahaniCourses');
const tenants = require('../../src/aiAssistant/tenants');

const edu = tenants.getTenant('shahani-group-demo');
const bajaj = tenants.getTenant('bajaj-capital-demo');
const ar = tenants.getTenant('assured-rewards');

const QUALS = ['10th', '12th', 'diploma', 'graduate', 'postgraduate', 'working_professional'];
const RANK = { '10th': 1, '12th': 2, diploma: 2, graduate: 3, postgraduate: 4, working_professional: 3 };
const COURSE_KEYS = [
  'campuses', 'category', 'caveat', 'display', 'duration', 'eligibility', 'fees', 'highlights', 'id', 'institute', 'level',
  'mode', 'name', 'url',
];
const byId = new Map(courses.map((c) => [c.id, c]));

function makeCtx(tenant) {
  const conversation = { id: 'conv-catalog-test', metadata: {} };
  const turnState = tools.createTurnState({
    turnId: 'turn-catalog-test',
    conversation,
    getStore: async () => {
      throw new Error('find_courses must not touch the store');
    },
  });
  return { tenant, conversation, turnState };
}

function find(input, tenant = edu) {
  return findCourses.handler(input, makeCtx(tenant));
}

/** True when a student at `qualification` may take the course as published. */
function openTo(course, qualification) {
  return course.qualifications.some((q) => q === qualification || (q !== 'working_professional' && RANK[q] <= RANK[qualification]));
}

// ------------------------------------------------------------------ catalogue

describe('shahaniCourses catalogue', () => {
  test('lists every current TSCFM (18) and TSIT (20) programme exactly once', () => {
    assert.ok(Array.isArray(courses));
    assert.equal(courses.filter((c) => c.institute === 'TSCFM').length, 18);
    assert.equal(courses.filter((c) => c.institute === 'TSIT').length, 20);
    assert.equal(byId.size, courses.length, 'ids are unique');
    assert.equal(new Set(courses.map((c) => c.name.toLowerCase())).size, courses.length, 'names are unique');
  });

  test('every course has the documented shape', () => {
    for (const c of courses) {
      const at = c.id;
      assert.match(c.id, /^(tscfm|tsit)-[a-z0-9]+(-[a-z0-9]+)*$/, at);
      assert.ok(['TSCFM', 'TSIT'].includes(c.institute), at);
      assert.ok(c.id.startsWith(`${c.institute.toLowerCase()}-`), at);
      for (const key of ['name', 'category', 'level', 'duration', 'mode', 'eligibility', 'url']) {
        assert.equal(typeof c[key], 'string', `${at}.${key}`);
        assert.ok(c[key].trim(), `${at}.${key}`);
      }
      assert.ok(Array.isArray(c.qualifications), at);
      for (const q of c.qualifications) assert.ok(QUALS.includes(q), `${at}: ${q}`);
      assert.ok(c.fees === null || (typeof c.fees === 'string' && c.fees.trim()), `${at}.fees`);
      for (const key of ['campuses', 'highlights', 'keywords']) {
        assert.ok(Array.isArray(c[key]) && c[key].length > 0, `${at}.${key}`);
        for (const v of c[key]) assert.ok(typeof v === 'string' && v.trim(), `${at}.${key}`);
      }
      for (const k of c.keywords) assert.equal(k, k.toLowerCase(), `${at}: keyword "${k}" is lower-case`);
      const host = { TSCFM: 'tscfm.org', TSIT: 'thadomalshahaniit.com' }[c.institute];
      const url = new URL(c.url);
      assert.equal(url.protocol, 'https:', at);
      assert.ok(url.host === host || url.host === `www.${host}`, `${at}: ${url.host}`);
      assert.equal(c.asOf, '2026-12', at);
      if (c.caveat !== undefined) assert.ok(typeof c.caveat === 'string' && c.caveat.trim(), `${at}.caveat`);
    }
  });

  test('no salary figures, guarantees, the IB age line or outdated batch dates', () => {
    const text = JSON.stringify(courses);
    assert.doesNotMatch(text, /\bLPA\b|salar|per annum|\bCTC\b/i);
    assert.doesNotMatch(text, /guarantee|100\s*%\s*(placement|job)/i);
    assert.doesNotMatch(text, /at least 28/i);
    assert.doesNotMatch(text, /\b(jan|mar)[a-z]*\.?\s+2026\b/i);
  });

  test('fees appear only where the institute publishes them, with their source', () => {
    const withFees = courses.filter((c) => c.fees);
    assert.deepEqual(withFees.map((c) => c.id), ['tscfm-mba']);
    assert.match(withFees[0].fees, /as advertised/i);
  });

  test('contested facts carry a neutral caveat and the conservative value', () => {
    for (const id of [
      'tscfm-mba',
      'tscfm-global-executive-mba',
      'tscfm-diploma-digital-marketing',
      'tsit-pro-3d-animation-vfx',
      'tsit-adv-3d-animation',
      'tsit-adv-vfx',
    ]) {
      assert.ok(byId.get(id).caveat, `${id} has a caveat`);
    }
    for (const c of courses.filter((x) => x.caveat)) assert.match(c.caveat, /admissions team/i, c.id);
    // Where the website contradicts itself, the stricter reading is the one used for filtering.
    assert.deepEqual(byId.get('tsit-adv-3d-animation').qualifications, ['12th']);
    assert.deepEqual(byId.get('tsit-pro-3d-animation-vfx').qualifications, ['12th']);
    assert.deepEqual(byId.get('tscfm-diploma-digital-marketing').qualifications, ['graduate']);
    assert.deepEqual(byId.get('tscfm-global-executive-mba').qualifications, ['working_professional']);
  });

  test('student-facing text has no WhatsApp formatting characters or links', () => {
    for (const c of courses) {
      const shown = [c.name, c.duration, c.mode, c.eligibility, c.fees || '', c.caveat || '', ...c.campuses, ...c.highlights].join('\n');
      assert.doesNotMatch(shown, /[*_]|https?:/, c.id);
    }
  });
});

// ------------------------------------------------------------------ find_courses handler

describe('find_courses', () => {
  test('"animation" ranks TSIT animation & VFX programmes first', async () => {
    const out = await find({ query: 'animation' });
    assert.equal(out.ok, true);
    assert.ok(out.count >= 1);
    assert.equal(out.courses[0].institute, 'TSIT');
    assert.equal(out.courses[0].category, 'Animation & VFX');
    for (const c of out.courses) assert.equal(c.institute, 'TSIT');
  });

  test('"investment banking" finds the TSCFM investment-banking certificate first', async () => {
    const out = await find({ query: 'investment banking' });
    assert.equal(out.courses[0].id, 'tscfm-cib');
    for (const c of out.courses) assert.equal(c.institute, 'TSCFM');
  });

  test('specific words beat their synonyms; management means the MBAs', async () => {
    assert.deepEqual((await find({ query: 'tax' })).courses.map((c) => c.id), ['tscfm-pg-indirect-taxes']);
    assert.equal((await find({ query: 'vfx' })).courses[0].id, 'tsit-adv-vfx');
    assert.equal((await find({ query: 'mba' })).courses[0].id, 'tscfm-mba');
    const management = await find({ query: 'management' });
    assert.equal(management.courses[0].id, 'tscfm-mba');
    assert.ok(!management.courses.some((c) => c.id === 'tscfm-acwm'), 'wealth management is not a management programme');
    assert.equal((await find({ query: 'data science' })).courses[0].id, 'tsit-fun-data-analytics-power-bi');
    const coding = await find({ query: 'programming', limit: 5 });
    assert.ok(coding.count >= 1);
    for (const c of coding.courses) {
      const course = byId.get(c.id);
      assert.match([...course.keywords, ...course.highlights].join(' '), /python|sql|coding/i, c.id);
    }
  });

  test('a 12th pass student never gets graduate-only programmes', async () => {
    for (const query of ['finance', 'marketing', 'management', 'ai', 'animation', undefined]) {
      const out = await find({ query, qualification: '12th', limit: 5 });
      for (const c of out.courses) assert.ok(openTo(byId.get(c.id), '12th'), `${query}: ${c.id}`);
    }
    const mba = await find({ query: 'mba', qualification: '12th' });
    assert.equal(mba.count, 0);
    assert.deepEqual(mba.courses, []);
    assert.match(mba.note, /not open to 12th pass students/);
  });

  test('a qualification in the query is applied ("AI after 12th")', async () => {
    const out = await find({ query: 'AI after 12th' });
    assert.ok(out.count >= 1);
    assert.equal(out.courses[0].id, 'tsit-bsc-ai');
    for (const c of out.courses) assert.ok(openTo(byId.get(c.id), '12th'), c.id);
    assert.match(out.note, /Filters read from the query \(qualification: 12th pass students\)/);
    assert.match(out.note, /publish eligibility; the admissions team confirms/);
  });

  test('10th pass students see only programmes published as open to them', async () => {
    const out = await find({ qualification: '10th', limit: 5 });
    assert.ok(out.count >= 1);
    for (const c of out.courses) assert.ok(openTo(byId.get(c.id), '10th'), c.id);
    const animation = await find({ query: 'animation', qualification: '10th' });
    assert.equal(animation.count, 0);
    assert.match(animation.note, /the admissions team confirms whether 10th pass students can join/);
  });

  test('graduates are pointed at courses for their level before a second bachelor\'s degree', async () => {
    const out = await find({ query: 'animation', qualification: 'graduate' });
    assert.ok(out.count >= 2);
    assert.notEqual(out.courses[0].level, "Bachelor's degree");
  });

  test('institute filter keeps results to one institute and points elsewhere when empty', async () => {
    const tsit = await find({ institute: 'TSIT', limit: 5 });
    assert.equal(tsit.count, 5);
    for (const c of tsit.courses) assert.equal(c.institute, 'TSIT');
    const fromQuery = await find({ query: 'TSCFM courses' });
    assert.ok(fromQuery.count >= 1);
    for (const c of fromQuery.courses) assert.equal(c.institute, 'TSCFM');
    assert.match(fromQuery.note, /Filters read from the query \(institute: TSCFM\)/);
    const none = await find({ query: 'animation', institute: 'TSCFM' });
    assert.equal(none.count, 0);
    assert.deepEqual(none.courses, []);
    assert.match(none.note, /outside TSCFM: .*\(TSIT\)/);
  });

  test('nonsense finds nothing and says so', async () => {
    const out = await find({ query: 'xyzzy quantum plumbing' });
    assert.equal(out.ok, true);
    assert.equal(out.count, 0);
    assert.deepEqual(out.courses, []);
    assert.match(out.note, /No programme in the catalogue matches/);
    assert.match(out.note, /TSCFM \(.+\); TSIT \(.+\)/);
    assert.match(out.note, /counselling session/);
  });

  test('Hinglish filler is ignored', async () => {
    const out = await find({ query: 'mujhe animation course karna hai' });
    assert.equal(out.courses[0].category, 'Animation & VFX');
  });

  test('limit: default 3, clamped to 1-5', async () => {
    assert.equal((await find({ query: 'ai' })).count, 3);
    assert.equal((await find({ query: 'ai', limit: 1 })).count, 1);
    assert.equal((await find({ query: 'ai', limit: 5 })).count, 5);
    assert.equal((await find({ query: 'ai', limit: 99 })).count, 5);
    assert.equal((await find({ query: 'ai', limit: 0 })).count, 1);
  });

  test('an empty query returns a spread across institutes and areas', async () => {
    const out = await find({});
    assert.equal(out.count, 3);
    assert.deepEqual(new Set(out.courses.map((c) => c.institute)), new Set(['TSCFM', 'TSIT']));
    assert.equal(new Set(out.courses.map((c) => `${c.institute}|${c.category}`)).size, 3);
    assert.match(out.note, /spread across areas/);
  });

  test('returns exactly the documented contract', async () => {
    const out = await find({ query: 'mba' });
    assert.deepEqual(Object.keys(out).sort(), ['count', 'courses', 'note', 'ok']);
    assert.equal(out.count, out.courses.length);
    for (const c of out.courses) {
      assert.deepEqual(Object.keys(c).sort(), COURSE_KEYS);
      assert.ok(c.fees === null || typeof c.fees === 'string', c.id);
      assert.ok(c.caveat === null || typeof c.caveat === 'string', c.id);
      assert.ok(Array.isArray(c.campuses) && Array.isArray(c.highlights), c.id);
    }
    const mba = out.courses.find((c) => c.id === 'tscfm-mba');
    assert.match(mba.fees, /as advertised/);
    assert.match(mba.display, /• Fees: /);
    assert.equal(out.courses.find((c) => c.id !== 'tscfm-mba').fees, null);
    assert.match(out.note, /as published on the institutes' websites \(Dec 2026\) and can change/);
    assert.match(out.note, /Fees not listed are shared by the admissions team/);
    assert.match(out.note, /Never guarantee admission, placement or salaries/);
    assert.match(out.note, /counselling session/);
    assert.match(out.note, /Mention each caveat/);
  });

  test('display is a short WhatsApp summary for every programme', () => {
    const catalog = findCourses.loadCatalog('shahaniCourses');
    assert.equal(catalog.entries.length, courses.length);
    for (const { course } of catalog.entries) {
      const display = findCourses.buildDisplay(course);
      const [header, ...rest] = display.split('\n');
      assert.ok(display.length <= 350, `${course.id}: ${display.length}`);
      assert.ok(header.startsWith('*') && header.includes(`* (${course.institute})`), course.id);
      for (const line of rest) assert.ok(line.startsWith('• '), `${course.id}: ${line}`);
      assert.doesNotMatch(display, /\*\*|\]\(|https?:\/\//, course.id);
    }
  });

  test('records returned courses in the knowledge trace without touching other turn state', async () => {
    const ctx = makeCtx(edu);
    const out = await findCourses.handler({ query: 'vfx' }, ctx);
    assert.deepEqual(ctx.turnState.kbHits.map((h) => h.id), out.courses.map((c) => `course:${c.id}`));
    for (const hit of ctx.turnState.kbHits) {
      assert.equal(typeof hit.title, 'string');
      assert.equal(typeof hit.score, 'number');
    }
    assert.deepEqual(ctx.turnState.steps, []);
    assert.equal(ctx.turnState.metadataDirty, false);
    assert.deepEqual(ctx.conversation.metadata, {});
    // Works without a turn state, or with one that has no knowledge trace.
    assert.equal((await findCourses.handler({ query: 'vfx' }, { tenant: edu })).count, out.count);
    assert.equal((await findCourses.handler({ query: 'vfx' }, { tenant: edu, turnState: { steps: [] } })).count, out.count);
  });

  test('a missing or invalid catalogue gives NO_CATALOG, never a guess', async () => {
    for (const courseCatalog of [undefined, '', '../knowledge/shahaniCourses', 'shahani-courses', 'doesNotExistCatalog', 'retriever']) {
      const out = await find({ query: 'animation' }, { ...edu, courseCatalog });
      assert.equal(out.ok, false, String(courseCatalog));
      assert.equal(out.error, 'NO_CATALOG', String(courseCatalog));
      assert.match(out.message, /counselling session/);
    }
  });
});

// ------------------------------------------------------------------ executor + registry

describe('find_courses through the tool executor', () => {
  test('runs for the Shahani tenant with a "Course finder" trace step', async () => {
    const ctx = makeCtx(edu);
    const r = await tools.executeTool('find_courses', { query: 'animation', qualification: '12th' }, ctx);
    assert.equal(r.ok, true);
    assert.equal(r.isError, false);
    assert.equal(r.output.courses[0].institute, 'TSIT');
    assert.equal(r.step.name, 'find_courses');
    assert.equal(r.step.label, 'Course finder');
    assert.deepEqual(r.step.input, { query: 'animation', qualification: '12th' });
    assert.deepEqual(ctx.turnState.steps, [r.step]);
    assert.ok(ctx.turnState.kbHits.length >= 1);
  });

  test('bad input is reported as INVALID_INPUT', async () => {
    const r = await tools.executeTool('find_courses', { query: 'ai', limit: 'lots' }, makeCtx(edu));
    assert.equal(r.ok, false);
    assert.equal(r.output.error, 'INVALID_INPUT');
  });

  test('Bajaj Capital and Assured Rewards cannot call it', async () => {
    for (const tenant of [bajaj, ar]) {
      const ctx = makeCtx(tenant);
      const r = await tools.executeTool('find_courses', { query: 'animation' }, ctx);
      assert.equal(r.ok, false, tenant.key);
      assert.equal(r.output.error, 'INVALID_INPUT', tenant.key);
      assert.equal(tools.isToolEnabled(tenant, 'find_courses'), false, tenant.key);
      assert.deepEqual(ctx.turnState.kbHits, [], tenant.key);
    }
  });
});

describe('tool registry and definitions', () => {
  test('find_courses is registered right after search_knowledge_base', () => {
    const names = Object.keys(tools.TOOLS);
    assert.equal(names[names.indexOf('search_knowledge_base') + 1], 'find_courses');
    assert.equal(tools.TOOL_LABELS.find_courses, 'Course finder');
  });

  test('the definition is strict, optional-only and closed', () => {
    const def = tools.TOOLS.find_courses.definition;
    assert.equal(def.name, 'find_courses');
    assert.equal(def.strict, true);
    assert.equal(def.input_schema.type, 'object');
    assert.equal(def.input_schema.additionalProperties, false);
    assert.deepEqual(def.input_schema.required, []);
    assert.deepEqual(Object.keys(def.input_schema.properties), ['query', 'qualification', 'institute', 'limit']);
    assert.deepEqual(def.input_schema.properties.qualification.enum, QUALS);
    assert.deepEqual(def.input_schema.properties.institute.enum, ['TSCFM', 'TSIT']);
    assert.equal(def.input_schema.properties.limit.type, 'integer');
    assert.doesNotMatch(JSON.stringify(def), /"(minimum|maximum|minLength|maxLength|pattern|format)"/);
  });

  test('Shahani gets find_courses in its stable tool order, within the strict-schema budget', () => {
    const defs = tools.getToolDefinitions(edu);
    assert.deepEqual(defs.map((d) => d.name), edu.tools);
    assert.equal(defs[1].name, 'find_courses');
    const stats = tools.strictSchemaStats(defs);
    assert.ok(stats.strictTools <= 20, JSON.stringify(stats));
    assert.ok(stats.optionalParams <= 24, JSON.stringify(stats));
    assert.ok(stats.unionParams <= 16, JSON.stringify(stats));
  });

  test('Bajaj Capital and Assured Rewards tool definitions are unchanged', () => {
    const expected = {
      'bajaj-capital-demo': [
        'search_knowledge_base', 'calculate_sip', 'calculate_lumpsum', 'calculate_goal_plan', 'calculate_retirement_corpus',
        'assess_risk_profile', 'update_lead_profile', 'get_available_slots', 'book_advisor_call', 'cancel_advisor_call',
        'escalate_to_human',
      ],
      'assured-rewards': [
        'search_knowledge_base', 'get_my_rewards_account', 'update_lead_profile', 'get_available_slots', 'book_advisor_call',
        'cancel_advisor_call', 'escalate_to_human', 'create_support_ticket',
      ],
    };
    for (const tenant of [bajaj, ar]) {
      assert.deepEqual(tenant.tools, expected[tenant.key], tenant.key);
      assert.deepEqual(tools.getToolDefinitions(tenant).map((d) => d.name), tenant.tools, tenant.key);
    }
    // Byte-identical with or without find_courses registered (keeps their prompt caches warm).
    const before = [bajaj, ar].map((t) => JSON.stringify(tools.getToolDefinitions(t)));
    const saved = tools.TOOLS.find_courses;
    delete tools.TOOLS.find_courses;
    try {
      assert.deepEqual([bajaj, ar].map((t) => JSON.stringify(tools.getToolDefinitions(t))), before);
    } finally {
      tools.TOOLS.find_courses = saved;
    }
  });
});

// ------------------------------------------------------------------ tenant copy

describe('Shahani tenant copy', () => {
  test('welcome discloses the concept demo and covers both institutes', () => {
    assert.match(edu.welcomeMessage, /^Hi! I'm \*Disha\*, an AI admissions counsellor/);
    assert.ok(edu.welcomeMessage.includes('concept demo prepared for Shahani Group by Assured Rewards'));
    assert.match(edu.welcomeMessage, /TSCFM/);
    assert.match(edu.welcomeMessage, /TSIT/);
    assert.ok([...edu.welcomeMessage].length <= 420, String(edu.welcomeMessage.length));
  });

  test('quick replies and starter prompts fit WhatsApp', () => {
    assert.equal(edu.quickReplies.length, 3);
    for (const q of edu.quickReplies) assert.ok(q.length <= 20, q);
    assert.equal(edu.starterPrompts.length, 5);
    for (const s of edu.starterPrompts) assert.ok(s.length <= 32, s);
  });

  test('consent line and disclaimer stay honest and plain', () => {
    assert.match(edu.consentLine, /^_[^_*\n]+_$/);
    assert.match(edu.consentLine, /\bSTOP\b/);
    assert.match(edu.consentLine, /\bAGENT\b/);
    assert.match(edu.consentLine, /concept demo/);
    assert.doesNotMatch(edu.disclaimer, /[*_\n]/);
    assert.match(edu.disclaimer, /admissions team/);
  });

  test('identity, booking and tool wiring are unchanged', () => {
    assert.equal(edu.key, 'shahani-group-demo');
    assert.equal(edu.assistantName, 'Disha');
    assert.equal(edu.vertical, 'education');
    assert.equal(edu.isDemo, true);
    assert.equal(edu.courseCatalog, 'shahaniCourses');
    assert.deepEqual(edu.knowledgeSources, ['shahaniGroupKb', 'admissionsGuidanceKb']);
    assert.deepEqual(edu.booking.defaultAdvisors.map((a) => a.name), ['Neha Kulkarni', 'Arjun Mehta', 'Farah Shaikh']);
    assert.deepEqual(edu.tools, [
      'search_knowledge_base', 'find_courses', 'update_lead_profile', 'get_available_slots', 'book_advisor_call',
      'cancel_advisor_call', 'escalate_to_human',
    ]);
  });
});
