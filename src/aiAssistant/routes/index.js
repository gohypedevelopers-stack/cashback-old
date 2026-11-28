'use strict';

/**
 * Router mounted at /api/ai-assistant (ARCHITECTURE.md §11).
 * All responses are JSON; errors are { message, code } with HTTP 400/401/404/409/429/500.
 */

const express = require('express');
const publicRoutes = require('./publicRoutes');
const consoleRoutes = require('./consoleRoutes');
const { consoleAuth } = require('../middleware/consoleAuth');

const STATUS_BY_CODE = {
  INVALID_INPUT: 400,
  VALIDATION_ERROR: 400,
  INVALID_JSON: 400,
  INVALID_TENANT: 400,
  INVALID_SESSION: 400,
  INVALID_DATE: 400,
  INVALID_STAGE: 400,
  INVALID_SLOT: 400,
  IN_PAST: 400,
  EMPTY_MESSAGE: 400,
  TEXT_TOO_LONG: 400,
  BUILTIN_READ_ONLY: 400,
  CONSOLE_AUTH_REQUIRED: 401,
  NOT_FOUND: 404,
  TENANT_NOT_FOUND: 404,
  ADVISOR_NOT_FOUND: 404,
  SIMULATOR_DISABLED: 404,
  SLOT_TAKEN: 409,
  DUPLICATE: 409,
  DUPLICATE_EXTERNAL_ID: 409,
  OUTSIDE_24H_WINDOW: 409,
  RATE_LIMITED: 429,
};

const PUBLIC_MESSAGES = {
  500: 'Something went wrong on our side. Please try again.',
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  if (res.headersSent) return undefined;
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'The request body is not valid JSON.', code: 'INVALID_JSON' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(400).json({ message: 'The request body is too large.', code: 'PAYLOAD_TOO_LARGE' });
  }
  const code = err && typeof err.code === 'string' && /^[A-Z][A-Z0-9_]+$/.test(err.code) ? err.code : null;
  let status = Number(err && err.status) || (code && STATUS_BY_CODE[code]) || 500;
  if (status < 400 || status > 599) status = 500;
  if (status >= 500) {
    console.error('[AI Assistant] Request failed:', req.method, req.originalUrl, err);
    return res.status(500).json({ message: PUBLIC_MESSAGES[500], code: code && STATUS_BY_CODE[code] ? code : 'INTERNAL_ERROR' });
  }
  return res.status(status).json({ message: (err && err.message) || 'Request failed', code: code || 'ERROR' });
};

const router = express.Router();

// The app-level express.json() normally parsed the body already (body-parser then skips).
router.use(express.json({ limit: '200kb' }));
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.use('/public', publicRoutes.router);
router.use('/console', consoleAuth, consoleRoutes.router);

router.use((req, res) => {
  res.status(404).json({ message: `No AI assistant endpoint at ${req.method} ${req.originalUrl.split('?')[0]}`, code: 'NOT_FOUND' });
});
router.use(errorHandler);

module.exports = router;
module.exports.aiAssistantRouter = router;
module.exports.errorHandler = errorHandler;
