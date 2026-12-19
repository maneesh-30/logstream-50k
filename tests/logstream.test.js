import test from 'node:test';
import assert from 'node:assert/strict';
import { createGenerator, LEVELS } from '../js/generator.js';
import { createMatcher } from '../js/search.js';
import { LogStore, MAX_LOGS } from '../js/store.js';
import { getVisibleRange, MAX_ROWS, MAX_VIEWPORT_HEIGHT, OVERSCAN, ROW_HEIGHT } from '../js/virtual-list.js';

function filledStore(count, seed = 7) {
  const next = createGenerator(seed);
  const store = new LogStore();
  store.append(Array.from({ length: count }, (_, i) => next(i * 40)));
  return store;
}

test('the visible range never exceeds 60 rows and always covers the viewport', () => {
  for (const height of [0, 1, 300, 777, MAX_VIEWPORT_HEIGHT, 9999]) {
    for (const top of [0, 1, 23.5, 24, 5000.25, 50_000 * ROW_HEIGHT - height]) {
      const { start, end } = getVisibleRange(top, height, ROW_HEIGHT, 50_000);
      assert.ok(end - start <= MAX_ROWS, `${height}px at ${top}`);
      if (height > MAX_VIEWPORT_HEIGHT || top < 0) continue;
      assert.ok(start * ROW_HEIGHT <= top);
      assert.ok(Math.min(top + height, 50_000 * ROW_HEIGHT) <= end * ROW_HEIGHT, `covers ${height}px at ${top}`);
    }
  }
  assert.deepEqual(getVisibleRange(0, 240, 24, 3), { start: 0, end: 3 });
  assert.ok(OVERSCAN > 0);
});

test('filtering applies to old and new logs alike', () => {
  const store = filledStore(5000);
  store.setLevels(['ERROR', 'WARN']);
  const expected = store.logs.filter((log) => log.level === 'ERROR' || log.level === 'WARN');
  assert.deepEqual(store.rows, expected);

  const next = createGenerator(99);
  store.append(Array.from({ length: 2000 }, () => ({ ...next(0), id: store.logs.length + 1 })));
  assert.ok(store.rows.every((log) => log.level !== 'INFO' && log.level !== 'DEBUG'));
  assert.equal(store.rows.length, store.counts.ERROR + store.counts.WARN);
  assert.equal(LEVELS.reduce((sum, level) => sum + store.counts[level], 0), 7000);
});

test('matches are row numbers in the filtered list, including live logs', () => {
  const store = filledStore(5000);
  const matcher = createMatcher('timeout');
  store.setMatcher(matcher);
  store.setLevels(['ERROR']);
  store.append([
    { id: 5001, time: '', level: 'ERROR', text: 'auth: Timeout after 1ms' },
    { id: 5002, time: '', level: 'INFO', text: 'auth: timeout but filtered out' },
  ]);
  const expected = store.rows.flatMap((log, row) => (/timeout/i.test(log.text) ? [row] : []));
  assert.ok(expected.length > 1);
  assert.deepEqual(store.matches, expected);
  assert.equal(store.rows[store.matches.at(-1)].id, 5001);
});

test('old logs are dropped and everything still lines up', () => {
  const store = filledStore(MAX_LOGS);
  store.setLevels(['ERROR', 'DEBUG']);
  store.setMatcher(createMatcher('cache'));
  const before = store.rows.length;
  const dropped = store.append([{ id: MAX_LOGS + 1, time: '', level: 'DEBUG', text: 'cache: x' }]);
  assert.ok(dropped > 0 && store.logs.length < MAX_LOGS);
  assert.equal(store.rows.length, before + 1 - dropped);
  assert.ok(store.rows[0].id >= store.logs[0].id);
  for (const row of store.matches) assert.match(store.rows[row].text, /cache/i);
  assert.equal(store.matches.length, store.rows.filter((log) => /cache/i.test(log.text)).length);
  assert.equal(LEVELS.reduce((sum, level) => sum + store.counts[level], 0), store.logs.length);
});

test('plain search treats symbols as text', () => {
  const text = 'a.b (c) [x] a.b';
  assert.deepEqual(createMatcher('a.b').ranges(text), [[0, 3], [12, 15]]);
  assert.deepEqual(createMatcher('(c)').ranges(text), [[4, 7]]);
  assert.deepEqual(createMatcher('axb').ranges(text), []);
  assert.equal(createMatcher(''), null);
});

test('testing one log does not disturb highlighting another', () => {
  const matcher = createMatcher('timeout');
  assert.ok(matcher.testLog({ text: 'a long prefix and then timeout', level: 'ERROR', time: '' }));
  assert.deepEqual(matcher.ranges('timeout'), [[0, 7]]);
});

test('regex search works, rejects bad patterns and ignores empty matches', () => {
  assert.deepEqual(createMatcher('5\\d\\d', true).ranges('GET 500 503'), [[4, 7], [8, 11]]);
  assert.deepEqual(createMatcher('x*', true).ranges('aaxx'), [[2, 4]]);
  assert.equal(createMatcher('x*', true).testLog({ text: 'aaa', level: 'INFO', time: '' }), false);
  assert.equal(createMatcher('x*', true).testLog({ text: 'aax', level: 'INFO', time: '' }), true);
  assert.throws(() => createMatcher('(', true), SyntaxError);
});

test('rowOf finds a log, or the next one when it is filtered out', () => {
  const store = filledStore(3000);
  store.setLevels(['ERROR']);
  const row = Math.floor(store.rows.length / 2);
  assert.equal(store.rowOf(store.rows[row].id), row);
  assert.equal(store.rowOf(store.rows[row].id + 1), row + 1);
});
