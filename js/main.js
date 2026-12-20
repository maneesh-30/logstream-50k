/** Connects the stream, the store and the page. */
import { createGenerator } from './generator.js';
import { LogStore, MAX_LOGS } from './store.js';
import { createMatcher } from './search.js';
import { tryRegex } from './regex-trial.js';
import { ROW_HEIGHT, VirtualList } from './virtual-list.js';
import { drawMap, ErrorRate } from './charts.js';

const INITIAL_LOGS = 50_000;
const LOGS_PER_SECOND = 25;
const MAX_CATCH_UP = 5_000; // after the computer sleeps, do not replay hours
const MAP_INTERVAL = 250;

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat('en-US');

const store = new LogStore();
const errorRate = new ErrorRate();
const nextLog = createGenerator();

let matcher = null;
let currentMatchId = null; // the log that Next and Previous last landed on
let isStreaming = true;
let unseen = 0; // rows that arrived while the user was reading further up
let mapIsStale = true;

const list = new VirtualList({
  viewport: $('viewport'),
  spacer: $('spacer'),
  createRow,
  bindRow,
  onPinChange: renderJumpButton,
  onRender() {
    mapIsStale = true;
    // Counted from the page itself, not from what the code believes it made.
    $('nodes').textContent = document.querySelectorAll('.log-row').length;
  },
});

/* ---------- Rows ---------- */

function createRow() {
  const row = document.createElement('div');
  row.className = 'log-row';
  for (const name of ['line', 'time', 'level', 'text']) {
    const cell = document.createElement('span');
    cell.className = name;
    row.append(cell);
  }
  return row;
}

function bindRow(element, rowNumber) {
  const log = store.rows[rowNumber];
  const [line, time, level, text] = element.children;
  element.className = `log-row ${log.level.toLowerCase()}`;
  element.classList.toggle('bar', Math.floor(rowNumber / 3) % 2 === 1);
  element.classList.toggle('current', log.id === currentMatchId);
  element.title = log.text;
  line.textContent = log.id;
  setHighlighted(time, log.time);
  setHighlighted(level, log.level);
  setHighlighted(text, log.text);
}

/** Writes text with matches marked. Only text nodes are made, so markup in a log stays text. */
function setHighlighted(element, text) {
  const ranges = matcher?.ranges(text) ?? [];
  if (!ranges.length) {
    element.textContent = text;
    return;
  }
  const parts = [];
  let from = 0;
  for (const [start, end] of ranges) {
    const mark = document.createElement('mark');
    mark.textContent = text.slice(start, end);
    parts.push(text.slice(from, start), mark);
    from = end;
  }
  element.replaceChildren(...parts, text.slice(from));
}

/* Rows move and are reused while the log streams, so the line that was pressed
   may be somewhere else by the time the button comes up. Remember which it was. */
let pressedId = null;
$('viewport').addEventListener('pointerdown', (event) => {
  const row = event.target.closest('.log-row');
  pressedId = row && event.button === 0 ? Number(row.firstChild.textContent) : null;
});
$('viewport').addEventListener('click', () => {
  // Dragging across a line selects text, which is not a request to copy it all.
  if (pressedId !== null && getSelection().isCollapsed) copyLog(pressedId);
  pressedId = null;
});

async function copyLog(id) {
  const log = store.rows[store.rowOf(id)];
  if (log?.id !== id) return; // dropped or filtered out in the meantime
  try {
    await navigator.clipboard.writeText(`${log.time} ${log.level} ${log.text}`);
    say(`Copied line ${number.format(id)}.`);
  } catch {
    say('This browser would not copy the line. Select the text and copy it instead.');
  }
}

/* ---------- Stream ---------- */

let lastEmit = performance.now();
let owed = 0;

/** Emits however many logs are due. Counting time keeps 25/s exact on slow timers. */
function pump() {
  const now = performance.now();
  owed = Math.min(owed + ((now - lastEmit) / 1000) * LOGS_PER_SECOND, MAX_CATCH_UP);
  lastEmit = now;
  const due = Math.floor(owed);
  if (!due) return;
  owed -= due;

  const wallClock = Date.now();
  const batch = Array.from({ length: due }, (_, i) =>
    nextLog(wallClock - ((due - 1 - i) * 1000) / LOGS_PER_SECOND));
  errorRate.add(batch.filter((log) => log.level === 'ERROR').length);
  receive(batch);
}

function receive(batch) {
  const rowsBefore = store.rows.length;
  const dropped = store.append(batch);
  const added = store.rows.length + dropped - rowsBefore;
  if (dropped) {
    // Rows above have gone. Move up by the same amount so the view holds still.
    const top = $('viewport').scrollTop;
    list.setCount(store.rows.length);
    list.alignRow(0, Math.max(0, top - dropped * ROW_HEIGHT));
    list.invalidate();
    say(`Keeping the latest ${number.format(MAX_LOGS)} logs. Older ones were dropped to save memory.`);
  } else {
    list.setCount(store.rows.length);
  }
  if (!list.isPinned && added) {
    unseen += added;
    renderJumpButton();
  }
  mapIsStale = true;
  renderCounts();
}

$('stream').addEventListener('click', () => {
  isStreaming = !isStreaming;
  lastEmit = performance.now();
  owed = 0;
  $('stream').textContent = isStreaming ? 'Pause stream' : 'Resume stream';
  $('stream').classList.toggle('paused', !isStreaming);
  say(isStreaming ? `Streaming ${LOGS_PER_SECOND} logs per second.` : 'Stream paused. Scrolling, filters and search still work.');
});

/* ---------- Filters ---------- */

$('levels').addEventListener('change', () => {
  // Remember which log is at the top, so filtering does not lose your place.
  const anchor = store.rows[list.firstVisibleRow]?.id ?? 0;
  store.setLevels([...$('levels').querySelectorAll('input:checked')].map((input) => input.value));
  list.setCount(store.rows.length);
  if (!list.isPinned) list.alignRow(store.rowOf(anchor));
  list.invalidate();
  renderCounts();
});

/* ---------- Search ---------- */

let searchTimer = 0;
let searched = ''; // what the results on screen are for
let searching = null; // settles when the search in progress is done
const currentSearch = () => JSON.stringify([$('query').value, $('regex').checked]);

$('query').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(search, 120);
});
$('regex').addEventListener('change', search);

/** Searches again if the query has changed. Resolves once the results are in. */
function search() {
  clearTimeout(searchTimer);
  if (currentSearch() !== searched) {
    searched = currentSearch();
    searching = runSearch(searched);
  }
  return searching;
}

async function runSearch(request) {
  const query = $('query').value;
  const isRegex = $('regex').checked;
  let found = null;
  let problem = '';
  try {
    found = createMatcher(query, isRegex);
  } catch (error) {
    problem = `That pattern is not valid yet: ${error.message.replace(/^Invalid regular expression: /, '')}`;
  }
  if (found && isRegex) {
    const result = await tryRegex(query, store.logs.flatMap((log) => [log.text, log.level, log.time]));
    if (request !== searched) return; // the query changed while we waited
    if (result !== 'ok') found = null;
    if (result === 'slow') problem = 'That pattern takes too long to run, so it was stopped. Try a simpler one.';
    if (result === 'failed') {
      problem = 'That pattern could not be checked, so it was not run. Press Enter to try again.';
      searched = '';
    }
  }
  matcher = found;
  currentMatchId = null;
  store.setMatcher(matcher);
  list.invalidate();
  $('query').setAttribute('aria-invalid', String(Boolean(problem)));
  $('query-error').textContent = problem;
  renderCounts();
}

/** Moves to the next (1) or previous (-1) match, wrapping at the ends. */
function goToMatch(direction) {
  const { matches, rows } = store;
  if (!matches.length) return;

  // Continue from the current match while it is in view. If the user has
  // scrolled away from it, continue from where they are looking instead.
  const top = list.firstVisibleRow;
  const currentRow = currentMatchId === null ? -1 : store.rowOf(currentMatchId);
  const isInView = rows[currentRow]?.id === currentMatchId && currentRow >= top && currentRow <= top + list.visibleRows;

  let position;
  if (isInView) position = store.matchAtOrAfter(currentRow) + direction;
  else position = store.matchAtOrAfter(top) + (direction > 0 ? 0 : -1);
  position = (position + matches.length) % matches.length;

  // matches holds row numbers in the filtered list, so the row is all that is
  // needed to work out scrollTop, whichever levels are showing.
  const row = matches[position];
  currentMatchId = rows[row].id;
  list.centreRow(row);
  list.invalidate();
  renderCounts();
}

$('next').addEventListener('click', () => goToMatch(1));
$('previous').addEventListener('click', () => goToMatch(-1));
$('search').addEventListener('submit', (event) => event.preventDefault());
$('query').addEventListener('keydown', async (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    const asked = currentSearch();
    await search();
    if (asked === currentSearch()) goToMatch(event.shiftKey ? -1 : 1);
  } else if (event.key === 'Escape') {
    $('query').value = '';
    search();
  }
});
addEventListener('keydown', (event) => {
  if (event.target.matches('input')) return;
  if (event.key === '/') {
    event.preventDefault();
    $('query').focus();
  } else if (event.key.toLowerCase() === 'c' && !event.ctrlKey && !event.metaKey && !event.altKey && currentMatchId !== null) {
    copyLog(currentMatchId);
  }
});

/* ---------- Jump to latest, and the map ---------- */

$('jump').addEventListener('click', () => {
  list.pin();
  $('viewport').focus({ preventScroll: true });
});

function renderJumpButton() {
  if (list?.isPinned) unseen = 0;
  $('jump').hidden = list.isPinned;
  $('jump').textContent = unseen ? `Jump to latest (${number.format(unseen)} new)` : 'Jump to latest';
}

$('map').addEventListener('pointerdown', (event) => {
  $('map').setPointerCapture(event.pointerId);
  jumpToMapPoint(event);
});
$('map').addEventListener('pointermove', (event) => {
  if ($('map').hasPointerCapture(event.pointerId)) jumpToMapPoint(event);
});

function jumpToMapPoint(event) {
  const share = (event.clientY - $('map').getBoundingClientRect().top) / $('map').clientHeight;
  const last = store.rows.length - 1;
  if (last >= 0) list.centreRow(Math.round(Math.min(1, Math.max(0, share)) * last));
}

/* ---------- Readouts ---------- */

function renderCounts() {
  $('total').textContent = number.format(store.logs.length);
  $('filtered').textContent = number.format(store.rows.length);
  for (const [level, count] of Object.entries(store.counts)) $(`count-${level}`).textContent = number.format(count);

  const { matches } = store;
  $('next').disabled = $('previous').disabled = !matches.length;
  $('empty').hidden = store.rows.length > 0;
  if (!matcher) {
    $('match-count').textContent = '';
  } else if (currentMatchId !== null && store.rows[store.rowOf(currentMatchId)]?.id === currentMatchId) {
    const position = store.matchAtOrAfter(store.rowOf(currentMatchId)) + 1;
    $('match-count').textContent = `${number.format(position)} of ${number.format(matches.length)}`;
  } else {
    $('match-count').textContent = `${number.format(matches.length)} ${matches.length === 1 ? 'match' : 'matches'}`;
  }
}

function say(text) { $('message').textContent = text; }

/* ---------- Start ---------- */

const loadStart = performance.now();
const openingTime = Date.now();
store.append(Array.from({ length: INITIAL_LOGS }, (_, i) =>
  nextLog(openingTime - ((INITIAL_LOGS - i) * 1000) / LOGS_PER_SECOND)));
for (let i = 1; i <= 60 * LOGS_PER_SECOND; i++) {
  if (store.logs.at(-i).level === 'ERROR') errorRate.add(1, Math.floor(i / LOGS_PER_SECOND));
}
list.setCount(store.rows.length);
renderCounts();
say(`Loaded ${number.format(INITIAL_LOGS)} logs in ${Math.round(performance.now() - loadStart)} ms. Click a line to copy it.`);

lastEmit = performance.now();
setInterval(() => { if (isStreaming) pump(); }, 1000 / LOGS_PER_SECOND);
function renderErrorRate() {
  errorRate.draw($('spark'));
  $('error-rate').textContent = errorRate.perMinute;
  errorRate.advance();
}
renderErrorRate();
setInterval(renderErrorRate, 1000);
setInterval(() => {
  if (!mapIsStale || document.hidden) return;
  mapIsStale = false;
  drawMap($('map'), store, list.firstVisibleRow, list.visibleRows);
}, MAP_INTERVAL);
