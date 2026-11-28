'use strict';

const { searchKnowledge } = require('../../knowledge/retriever');
const { readString, readNumber } = require('./validation');
const { truncateAtSentence } = require('./helpers');

const name = 'search_knowledge_base';

const definition = {
  name,
  description:
    "Searches this business's knowledge base (product guides, policies, fees, timelines, FAQs and educational " +
    'articles). Call it before answering any question about products, policies, processes, fees, limits, tax rules ' +
    'or the company itself, and base your answer only on the returned content. Write the query as a short ' +
    'English keyword phrase (translate Hindi/Hinglish), e.g. "ELSS lock-in period" or "cashback credit time". ' +
    'If nothing relevant comes back, say you do not have that detail instead of guessing.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Short keyword-style search query in English.' },
      max_results: { type: 'integer', description: 'How many articles to return, 1-5 (default 3).' },
    },
    required: ['query'],
    additionalProperties: false,
  },
};

async function handler(input, ctx) {
  const query = readString(input, 'query', { required: true, max: 200 });
  const limit = readNumber(input, 'max_results', { min: 1, max: 5, integer: true, defaultValue: 3 });
  const hits = await searchKnowledge(ctx.tenant.key, query, { limit });
  const relevant = hits.filter((h, i) => i === 0 || h.score >= hits[0].score * 0.25);
  if (ctx.turnState) {
    ctx.turnState.kbMeta = ctx.turnState.kbMeta || {};
    for (const h of relevant) ctx.turnState.kbMeta[h.id] = { score: h.score, coverage: h.coverage == null ? 1 : h.coverage };
    for (const h of relevant) {
      const prev = ctx.turnState.kbHits.find((k) => k.id === h.id);
      if (!prev) ctx.turnState.kbHits.push({ id: h.id, title: h.title, score: h.score });
      else if (h.score > prev.score) prev.score = h.score;
    }
  }
  if (!relevant.length) {
    return {
      hits: [],
      note: 'No matching articles. Do not guess - say you do not have that detail and offer to connect the customer with the team.',
    };
  }
  return {
    hits: relevant.map((h) => ({
      id: h.id,
      title: h.title,
      category: h.category,
      content: truncateAtSentence(h.content, 900),
      source: h.source || null,
      ...(h.asOf ? { asOf: h.asOf } : {}),
    })),
  };
}

module.exports = { name, label: 'Knowledge base search', definition, handler };
