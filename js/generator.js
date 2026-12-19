/**
 * Makes realistic server logs. Most of the time errors are rare, but now and
 * then an "incident" begins and they arrive in a burst, so there is something
 * worth finding.
 *
 * log: { id, time, level, text }
 */
export const LEVELS = ['INFO', 'WARN', 'ERROR', 'DEBUG'];

const SERVICES = ['api-gateway', 'auth', 'billing', 'search', 'media', 'worker', 'postgres', 'cache'];
const ROUTES = ['/v1/login', '/v1/orders', '/v1/search', '/v1/users/me', '/v1/upload', '/health'];
const REGIONS = ['ap-south-1', 'eu-west-1', 'us-east-1'];

const MESSAGES = {
  INFO: [
    (r) => `GET ${r.pick(ROUTES)} 200 in ${r.int(4, 180)}ms`,
    (r) => `POST ${r.pick(ROUTES)} 201 in ${r.int(20, 320)}ms`,
    (r) => `session opened for user ${r.int(1000, 99999)}`,
    (r) => `job ${r.hex()} finished after ${r.int(1, 40)}s`,
    (r) => `deploy ${r.hex()} healthy in ${r.pick(REGIONS)}`,
  ],
  WARN: [
    (r) => `slow query took ${r.int(800, 4200)}ms on table orders`,
    (r) => `retry ${r.int(1, 4)} of 5 for job ${r.hex()}`,
    (r) => `memory at ${r.int(81, 94)}% on node ${r.int(1, 24)}`,
    (r) => `rate limit close for client ${r.int(100, 999)}`,
  ],
  ERROR: [
    (r) => `connection refused by 10.0.${r.int(0, 9)}.${r.int(2, 250)}:5432`,
    (r) => `GET ${r.pick(ROUTES)} 500 in ${r.int(900, 9000)}ms trace=${r.hex()}`,
    (r) => `timeout after 30000ms waiting for ${r.pick(SERVICES)}`,
    (r) => `payment ${r.hex()} failed: card_declined`,
  ],
  DEBUG: [
    (r) => `cache miss key=user:${r.int(1000, 99999)}`,
    (r) => `acquired lock ${r.hex()} in ${r.int(1, 30)}ms`,
    (r) => `flushed ${r.int(10, 500)} events to disk`,
    // Logs carry whatever users send. This one must show up as plain text.
    (r) => `user-agent="<img src=x onerror=alert(${r.int(1, 9)})>" rejected`,
  ],
};

/** A small seeded random source (mulberry32), so tests are repeatable. */
function createRandom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  return { next, int, pick: (list) => list[int(0, list.length - 1)], hex: () => int(0x100000, 0xffffff).toString(16) };
}

const pad = (n, width = 2) => String(n).padStart(width, '0');

function formatTime(ms) {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/** Returns a function that makes the next log for a given timestamp. */
export function createGenerator(seed = Date.now()) {
  const random = createRandom(seed);
  let nextId = 1;
  let incidentLeft = 0;

  return function nextLog(ms) {
    if (incidentLeft > 0) incidentLeft--;
    else if (random.next() < 0.0004) incidentLeft = random.int(150, 900);

    const roll = random.next();
    const errorShare = incidentLeft ? 0.4 : 0.015;
    let level = 'INFO';
    if (roll < errorShare) level = 'ERROR';
    else if (roll < errorShare + 0.1) level = 'WARN';
    else if (roll < errorShare + 0.3) level = 'DEBUG';

    return {
      id: nextId++,
      time: formatTime(ms),
      level,
      text: `${random.pick(SERVICES)}: ${random.pick(MESSAGES[level])(random)}`,
    };
  };
}
