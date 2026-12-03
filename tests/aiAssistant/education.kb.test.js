'use strict';

/**
 * Knowledge-base tests for the Shahani Group admissions concept demo ("Disha"):
 * knowledge/shahaniGroupKb.js (institution facts, `sg-`) and knowledge/admissionsGuidanceKb.js
 * (general guidance, `ag-`). No network, no database: the custom-docs store is an empty fake.
 * Run: npm run test:ai
 */

process.env.AI_LOG_LEVEL = process.env.AI_LOG_LEVEL || 'silent';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');

const shahaniKb = require('../../src/aiAssistant/knowledge/shahaniGroupKb');
const guidanceKb = require('../../src/aiAssistant/knowledge/admissionsGuidanceKb');
const retriever = require('../../src/aiAssistant/knowledge/retriever');
const runtime = require('../../src/aiAssistant/engine/tools/runtime');
const tenants = require('../../src/aiAssistant/tenants');

const TENANT = 'shahani-group-demo';
const ALL_DOCS = [...shahaniKb, ...guidanceKb];
// search_knowledge_base hands at most 900 characters of a doc's content to the model.
const MAX_CONTENT_CHARS = 900;
const OFFICIAL_SOURCE = /^https:\/\/(shahanigroup\.com|tscfm\.org|thadomalshahaniit\.com|ask\.careers|asktalentservices\.com|thesagefoundation\.org)\//;
// Central numbers as published: TSCFM/TSIT call, TSCFM WhatsApp, Ask Talent Services, SAGE Foundation.
const ALLOWED_PHONES = new Set(['9930978000', '8828424404', '9930979000', '9930984000']);
const FEE_DOCS = ['sg-tscfm-fees-loans', 'sg-tsit-fees-loans'];
const OTHER_TENANT_ID = /^(bc|fin|ar)-/;
const EDUCATION_ID = /^(sg|ag)-/;

function phoneNumbersIn(textValue) {
  const found = [];
  for (const m of textValue.matchAll(/\+91[\s-]?(\d[\d\s-]{8,13}\d)/g)) found.push(m[1].replace(/\D/g, ''));
  for (const m of textValue.matchAll(/\b[6-9]\d{9}\b/g)) found.push(m[0]);
  return found;
}

async function searchIds(query, limit = 3, tenantKey = TENANT) {
  const hits = await retriever.searchKnowledge(tenantKey, query, { limit });
  return hits.map((h) => h.id);
}

// ------------------------------------------------------------------ module shape

describe('education KB modules', () => {
  test('both modules export arrays with unique, correctly prefixed ids', () => {
    assert.ok(Array.isArray(shahaniKb) && shahaniKb.length >= 25, 'shahaniGroupKb exports an array of docs');
    assert.ok(Array.isArray(guidanceKb) && guidanceKb.length >= 12, 'admissionsGuidanceKb exports an array of docs');
    const ids = ALL_DOCS.map((d) => d.id);
    assert.equal(new Set(ids).size, ids.length, 'doc ids are unique across both modules');
    for (const d of shahaniKb) assert.match(d.id, /^sg-[a-z0-9-]+$/, d.id);
    for (const d of guidanceKb) assert.match(d.id, /^ag-[a-z0-9-]+$/, d.id);
  });

  test('every doc has id, title, category, tags, content, source and asOf', () => {
    for (const d of ALL_DOCS) {
      for (const key of ['id', 'title', 'category', 'content', 'source', 'asOf']) {
        assert.equal(typeof d[key], 'string', `${d.id}.${key}`);
        assert.ok(d[key].trim().length > 0, `${d.id}.${key} is empty`);
      }
      assert.ok(Array.isArray(d.tags) && d.tags.length >= 5, `${d.id} needs search tags`);
      assert.ok(d.tags.every((t) => typeof t === 'string' && t.trim()), `${d.id} has an empty tag`);
      assert.equal(d.asOf, '2026-12', `${d.id}.asOf`);
      assert.ok(d.content.length <= MAX_CONTENT_CHARS, `${d.id} content is ${d.content.length} chars (max ${MAX_CONTENT_CHARS})`);
    }
  });

  test('institution docs cite an official URL; guidance docs are labelled as general', () => {
    for (const d of shahaniKb) assert.match(d.source, OFFICIAL_SOURCE, `${d.id} source`);
    for (const d of guidanceKb) {
      assert.doesNotMatch(d.source, /^https?:/i, `${d.id} is general guidance, not a cited page`);
      assert.match(d.source, /general/i, `${d.id} source label`);
    }
  });

  test('content is WhatsApp-friendly plain text', () => {
    for (const d of ALL_DOCS) {
      assert.doesNotMatch(d.content, /^#/m, `${d.id} uses a markdown heading`);
      assert.doesNotMatch(d.content, /^\s*\|.*\|\s*$/m, `${d.id} uses a markdown table`);
      assert.doesNotMatch(d.content, /\*\*/, `${d.id} uses markdown bold`);
    }
  });

  test('content rules: no salary figures, invented numbers, stale intakes or promises', () => {
    for (const d of ALL_DOCS) {
      assert.doesNotMatch(d.content, /\bLPA\b|per annum|\bCTC\b|package of/i, `${d.id} quotes a salary figure`);
      // Known site errors / unverifiable claims flagged by the research must not be repeated.
      assert.doesNotMatch(d.content, /at least 28 years|Motu Patlu|creators of Animates|Guaranteed Interview/i, `${d.id} repeats a flagged claim`);
      for (const phone of phoneNumbersIn(d.content)) {
        assert.ok(ALLOWED_PHONES.has(phone), `${d.id} has an unexpected phone number ${phone}`);
      }
      // Any mention of a guarantee must be a negation or a warning.
      for (const line of d.content.split('\n').filter((l) => /guarant/i.test(l))) {
        assert.match(line, /\b(not|no|never|neither|nothing|cannot|cautious|careful)\b/i, `${d.id}: "${line}"`);
      }
    }
    // Past 2026 intakes appear only in the batch-dates doc, which says they are not upcoming.
    const staleIntake = ALL_DOCS.filter((d) => /\b(January|March) 2026\b/.test(d.content)).map((d) => d.id);
    assert.deepEqual(staleIntake, ['sg-batch-dates']);
    assert.match(shahaniKb.find((d) => d.id === 'sg-batch-dates').content, /not upcoming/);
  });

  test('contested website details are stated neutrally, never one side silently', () => {
    for (const d of shahaniKb) {
      if (/Medhavi/.test(d.content)) assert.match(d.content, /Global Open University/, `${d.id}: MBA awarding university`);
      if (/Advanced Course in VFX/.test(d.content) && /10 months/.test(d.content)) assert.match(d.content, /9 months/, `${d.id}: VFX duration`);
    }
    const mba = shahaniKb.find((d) => d.id === 'sg-tscfm-mba');
    assert.match(mba.content, /admissions team confirms which university awards the degree/);
    const geMba = shahaniKb.find((d) => d.id === 'sg-tscfm-global-executive-mba');
    assert.match(geMba.content, /3\+ years/);
    assert.match(geMba.content, /preferred but not mandatory/);
    const bscAi = shahaniKb.find((d) => d.id === 'sg-tsit-bsc-ai');
    assert.match(bscAi.content, /5 \(/);
    assert.match(bscAi.content, /lists 3 \(/);
    const affiliation = shahaniKb.find((d) => d.id === 'sg-tsit-degree-affiliation');
    assert.match(affiliation.content, /University of Mumbai/);
    assert.match(affiliation.content, /3D Animation and VFX: no awarding university is named/);
  });
});

// ------------------------------------------------------------------ retrieval

describe('education KB retrieval (shahani-group-demo)', () => {
  before(() => {
    retriever.__resetForTests();
    runtime.setTestDeps({ store: { knowledge: { list: async () => [] } } });
  });

  after(() => {
    runtime.resetTestDeps();
    retriever.__resetForTests();
  });

  test('the tenant lists docs from both modules and none from other tenants', () => {
    const tenant = tenants.getTenant(TENANT);
    assert.ok(tenant, 'shahani-group-demo tenant is registered');
    assert.ok(tenant.knowledgeSources.includes('shahaniGroupKb'));
    assert.ok(tenant.knowledgeSources.includes('admissionsGuidanceKb'));
    const docs = retriever.listBuiltinDocs(TENANT);
    const ids = new Set(docs.map((d) => d.id));
    for (const d of ALL_DOCS) assert.ok(ids.has(d.id), `${d.id} survives normalisation and is listed`);
    assert.ok(docs.some((d) => d.id.startsWith('sg-')) && docs.some((d) => d.id.startsWith('ag-')));
    assert.ok(docs.every((d) => !OTHER_TENANT_ID.test(d.id)), 'no Bajaj Capital / Assured Rewards docs');
    assert.ok(docs.every((d) => d.origin === 'builtin'));
  });

  test('top hits make sense for typical student questions (English and Hinglish)', async () => {
    const cases = [
      ['MBA eligibility', ['sg-tscfm-mba']],
      ['TSIT animation course duration', ['sg-tsit-animation-vfx-gaming-courses', 'sg-tsit-bsc-animation-vfx']],
      ['fees', FEE_DOCS],
      ['kitni fees hai', FEE_DOCS],
      ['refund policy', ['sg-tscfm-refund-policy']],
      ['placement', ['sg-tscfm-placements', 'sg-tsit-placements', 'ag-placement-assistance-meaning']],
      ['contact number', ['sg-contact-admissions']],
      ['campus Mulund', ['sg-tscfm-campuses', 'sg-tsit-campuses']],
      ['B.Sc AI affiliation', ['sg-tsit-degree-affiliation']],
      ['documents required', ['ag-documents-for-admission']],
      ['education loan', ['ag-education-loans-emi', ...FEE_DOCS]],
      ['KC College admission', ['sg-other-colleges']],
      ['Courses after 12th', ['sg-courses-after-12th']],
      ['BSc AI', ['sg-tsit-bsc-ai']],
      ['next batch kab hai', ['sg-batch-dates']],
      ['hostel milega?', ['sg-hostel-facilities']],
      ['is this bot official', ['sg-about-this-assistant']],
      ['who is the chairman', ['sg-leadership']],
      ['Which course suits me?', ['ag-choosing-a-course']],
    ];
    for (const [query, expected] of cases) {
      const ids = await searchIds(query);
      assert.ok(ids.length > 0, `"${query}" returned nothing`);
      assert.ok(expected.includes(ids[0]), `"${query}" -> top hit ${ids[0]} (expected one of ${expected.join(', ')}; got ${ids.join(', ')})`);
    }
  });

  test('fee and campus questions surface both institutes', async () => {
    const fees = await searchIds('fees', 3);
    for (const id of FEE_DOCS) assert.ok(fees.includes(id), `fees -> ${fees.join(', ')}`);
    const campuses = await searchIds('campus Mulund', 3);
    assert.ok(campuses.includes('sg-tscfm-campuses') && campuses.includes('sg-tsit-campuses'), campuses.join(', '));
  });

  test('hits carry source and asOf so answers can be cited', async () => {
    const [hit] = await retriever.searchKnowledge(TENANT, 'TSCFM refund policy', { limit: 1 });
    assert.equal(hit.id, 'sg-tscfm-refund-policy');
    assert.equal(hit.source, 'https://tscfm.org/refund-and-cancellation-policy/');
    assert.equal(hit.asOf, '2026-12');
    assert.equal(hit.origin, 'builtin');
    assert.ok(hit.content.length <= MAX_CONTENT_CHARS);
  });

  test('Bajaj Capital and Assured Rewards searches are unaffected', async () => {
    assert.ok(retriever.listBuiltinDocs('bajaj-capital-demo').every((d) => !EDUCATION_ID.test(d.id)));
    assert.ok(retriever.listBuiltinDocs('assured-rewards').every((d) => !EDUCATION_ID.test(d.id)));

    const bajajIds = await searchIds('MBA fees education loan scholarship placement', 5, 'bajaj-capital-demo');
    assert.ok(bajajIds.every((id) => !EDUCATION_ID.test(id)), bajajIds.join(', '));
    if (retriever.listBuiltinDocs('bajaj-capital-demo').some((d) => d.id === 'fin-sip-basics')) {
      const sip = await searchIds('How does a SIP work?', 3, 'bajaj-capital-demo');
      assert.equal(sip[0], 'fin-sip-basics');
    }
    if (retriever.listBuiltinDocs('bajaj-capital-demo').some((d) => d.id === 'bc-contact-channels')) {
      const contact = await searchIds('bajaj capital contact number', 3, 'bajaj-capital-demo');
      assert.equal(contact[0], 'bc-contact-channels');
    }

    const arIds = await searchIds('cashback withdrawal fees contact number', 5, 'assured-rewards');
    assert.ok(arIds.every((id) => !EDUCATION_ID.test(id)), arIds.join(', '));
    if (retriever.listBuiltinDocs('assured-rewards').length) assert.ok(arIds.some((id) => id.startsWith('ar-')), arIds.join(', '));
  });
});
