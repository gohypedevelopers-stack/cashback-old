'use strict';

/**
 * Small in-process fixed-window rate limiter (per PM2 worker; good enough to stop abuse of
 * the public simulator, which costs Claude tokens).
 *
 * Client IP = first X-Forwarded-For entry when present (nginx in front; Express "trust proxy"
 * is not enabled in this app), else req.socket.remoteAddress.
 */

// Client IP behind nginx (deploy/nginx-assuredrewards.conf.example sets X-Real-IP $remote_addr and
// appends $remote_addr to X-Forwarded-For). Clients can forge the FIRST X-Forwarded-For entry, so
// trust X-Real-IP, then the LAST X-Forwarded-For entry (the one nginx added), then the socket.
const getClientIp = (req) => {
  const headers = (req && req.headers) || {};
  const headerValue = (name) => {
    const value = headers[name];
    return String(Array.isArray(value) ? value[value.length - 1] : value || '').trim();
  };
  const realIp = headerValue('x-real-ip');
  const forwardedChain = headerValue('x-forwarded-for')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const lastForwarded = forwardedChain.length ? forwardedChain[forwardedChain.length - 1] : '';
  const ip = realIp || lastForwarded || (req.socket && req.socket.remoteAddress) || req.ip || 'unknown';
  return String(ip).replace(/^::ffff:/i, '');
};

/**
 * createRateLimiter({ windowMs, max }) -> { check(key) -> { allowed, limit, remaining, resetAt, retryAfterSec }, reset() }
 * `max` may be a function (read on every call, so env changes apply without a restart).
 */
const createRateLimiter = ({ windowMs, max }) => {
  const hits = new Map();
  let lastSweep = Date.now();

  const sweep = (now) => {
    for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
    lastSweep = now;
  };

  const check = (key, now = Date.now()) => {
    const limit = Math.max(1, Math.floor(Number(typeof max === 'function' ? max() : max) || 1));
    if (now - lastSweep > windowMs || hits.size > 50000) sweep(now);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    return {
      allowed: entry.count <= limit,
      limit,
      remaining: Math.max(0, limit - entry.count),
      resetAt: entry.resetAt,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  };

  return { check, reset: () => hits.clear() };
};

const sendLimited = (res, result, message) => {
  res.set('Retry-After', String(result.retryAfterSec));
  return res.status(429).json({ message, code: 'RATE_LIMITED', retryAfterSec: result.retryAfterSec });
};

/** Express middleware limiting by client IP. */
const ipRateLimit = ({ windowMs, max, message = 'Too many requests. Please wait a moment and try again.' }) => {
  const limiter = createRateLimiter({ windowMs, max });
  const middleware = (req, res, next) => {
    const result = limiter.check(getClientIp(req));
    res.set('X-RateLimit-Limit', String(result.limit));
    res.set('X-RateLimit-Remaining', String(result.remaining));
    if (!result.allowed) return sendLimited(res, result, message);
    return next();
  };
  middleware.reset = limiter.reset;
  return middleware;
};

module.exports = { getClientIp, createRateLimiter, ipRateLimit, sendLimited };
