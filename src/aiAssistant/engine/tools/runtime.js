'use strict';

/**
 * Runtime dependency registry for the engine side.
 *
 * Platform modules (store, bookingService, notificationService) and the app's
 * Prisma client are required lazily, inside functions, so the engine loads even
 * before those files exist. Tests replace any of them with fakes through
 * setTestDeps() (re-exported by engine/index.js as __setDepsForTests).
 */

const { createLogger } = require('../../config');

const log = createLogger('runtime');
const overrides = {};
const loggedFailures = new Set();

function has(key) {
  return Object.prototype.hasOwnProperty.call(overrides, key);
}

function logOnce(key, err) {
  if (loggedFailures.has(key)) return;
  loggedFailures.add(key);
  log.warn(`${key} unavailable: ${err && err.message ? err.message.split('\n')[0] : err}`);
}

async function getStore() {
  if (has('store')) return overrides.store;
  // eslint-disable-next-line global-require
  const mod = require('../../store');
  return mod.getStore();
}

function getBookingService() {
  if (has('bookingService')) return overrides.bookingService;
  try {
    // eslint-disable-next-line global-require
    return require('../../services/bookingService');
  } catch (err) {
    logOnce('bookingService', err);
    return null;
  }
}

function getNotificationService() {
  if (has('notificationService')) return overrides.notificationService;
  try {
    // eslint-disable-next-line global-require
    return require('../../services/notificationService');
  } catch (err) {
    logOnce('notificationService', err);
    return null;
  }
}

/** The app's PrismaClient (Assured Rewards core tables) or null when unavailable. */
function getPrisma() {
  if (has('prisma')) return overrides.prisma || null;
  try {
    // eslint-disable-next-line global-require
    return require('../../../config/prismaClient');
  } catch (err) {
    logOnce('prisma', err);
    return null;
  }
}

function now() {
  if (has('now') && typeof overrides.now === 'function') {
    const value = overrides.now();
    return value instanceof Date ? new Date(value.getTime()) : new Date(value);
  }
  return new Date();
}

/** Pass { key: value } to override, { key: undefined } to restore the real module. */
function setTestDeps(deps = {}) {
  for (const [key, value] of Object.entries(deps)) {
    if (value === undefined) delete overrides[key];
    else overrides[key] = value;
  }
}

function resetTestDeps() {
  for (const key of Object.keys(overrides)) delete overrides[key];
}

function getOverride(key) {
  return has(key) ? overrides[key] : undefined;
}

module.exports = {
  getStore,
  getBookingService,
  getNotificationService,
  getPrisma,
  now,
  setTestDeps,
  resetTestDeps,
  getOverride,
  hasOverride: has,
};
