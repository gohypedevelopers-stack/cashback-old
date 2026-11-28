'use strict';

/**
 * Advisor-console authentication.
 *
 * Accepts either
 *   - X-AI-Console-Key equal (timing-safe) to AI_CONSOLE_ACCESS_KEY (when that is set), or
 *   - Authorization: Bearer <JWT> of an active admin user (jwt.verify + prisma.user lookup).
 * A matching key wins even when a non-admin Bearer token is also sent (the console forwards
 * whatever user is logged in). Otherwise 401 { code: "CONSOLE_AUTH_REQUIRED" }.
 *
 * The DB lookup is wrapped in try/catch (the database may be down in offline memory mode) and
 * cached briefly because the console polls every few seconds.
 */

const crypto = require('node:crypto');
const { getPlatformSettings } = require('../store');

const POSITIVE_TTL_MS = 60 * 1000;
const NEGATIVE_TTL_MS = 15 * 1000;
const CACHE_MAX = 500;

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest();

/** Constant-time string comparison (hashing first hides the length). */
const safeEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  return crypto.timingSafeEqual(sha256(a), sha256(b));
};

const LOOKUP_TIMEOUT_MS = 5000;

const withTimeout = (promise, ms) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('user lookup timed out')), ms);
      if (timer.unref) timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
};

const defaultFindUserById = async (id) => {
  const prisma = require('../../config/prismaClient');
  return withTimeout(
    prisma.user.findUnique({ where: { id }, select: { id: true, name: true, email: true, role: true, status: true } }),
    LOOKUP_TIMEOUT_MS,
  );
};

const unauthorized = (res) =>
  res.status(401).json({
    message: 'Advisor console access requires the console access key or an admin login.',
    code: 'CONSOLE_AUTH_REQUIRED',
  });

const createConsoleAuth = ({ findUserById = defaultFindUserById, getSettings = getPlatformSettings } = {}) => {
  const cache = new Map(); // sha256(token) hex -> { user|null, expires }

  const remember = (key, user) => {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { user, expires: Date.now() + (user ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS) });
  };

  const verifyAdminToken = async (token) => {
    const secret = process.env.JWT_SECRET;
    if (!token || !secret) return null;
    const cacheKey = sha256(token).toString('hex');
    const cached = cache.get(cacheKey);
    if (cached && cached.expires > Date.now()) return cached.user;
    let user = null;
    try {
      const decoded = require('jsonwebtoken').verify(token, secret);
      const id = decoded && typeof decoded === 'object' ? decoded.id : null;
      if (id) {
        const row = await findUserById(String(id));
        if (row && row.role === 'admin' && (!row.status || row.status === 'active')) {
          user = { id: row.id, name: row.name || null, email: row.email || null };
        }
      }
    } catch {
      user = null; // bad/expired token, or the database is unavailable
    }
    remember(cacheKey, user);
    return user;
  };

  const middleware = async (req, res, next) => {
    try {
      const { consoleAccessKey } = getSettings();
      const providedKey = req.get('x-ai-console-key');
      if (consoleAccessKey && providedKey && safeEqual(String(providedKey).trim(), consoleAccessKey)) {
        req.consoleUser = { method: 'key', id: null, name: null, email: null };
        return next();
      }
      const header = req.get('authorization') || '';
      const match = /^Bearer\s+(.+)$/i.exec(header.trim());
      if (match) {
        const user = await verifyAdminToken(match[1].trim());
        if (user) {
          req.consoleUser = { method: 'jwt', ...user };
          return next();
        }
      }
      return unauthorized(res);
    } catch (error) {
      return next(error);
    }
  };

  middleware.clearCache = () => cache.clear();
  return middleware;
};

const consoleAuth = createConsoleAuth();

module.exports = { consoleAuth, createConsoleAuth, safeEqual };
