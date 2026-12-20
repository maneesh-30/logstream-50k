# LogStream 50K

A live log viewer that holds 50,000 lines and counting, with never more than 60 rows in the page.

Built for Script Wars 2026 (Task 04) with plain HTML, CSS and JavaScript. No libraries, no build step.

**Live demo:** https://maneesh-30.github.io/logstream-50k/

![Scrolling up, filtering by level, stepping through matches, then jumping back to the latest log](screenshots/demo.gif)

## Try it in 30 seconds

1. Scroll up while logs are arriving. Following stops at once, and **Jump to latest** counts what you are missing.
2. Turn off **INFO** and **DEBUG**. You stay at the same point in time.
3. Type `timeout`, then press Enter a few times. Each press lands on the next match.
4. Click a red patch in the strip on the right. That is a burst of errors, and you go straight to it.

To check the row limit yourself, run this in the console at any time:

```js
document.querySelectorAll('.log-row').length
```

| Live | Regex search with a level filter |
|---|---|
| ![All levels, following the newest log](screenshots/live.png) | ![Slow 500 responses found by regex](screenshots/search.png) |

## Features

**Checkpoint 1: virtualised list and hard DOM cap**
- 50,000 logs at the start, then 25 per second
- At most 60 `.log-row` elements, whatever the window size or zoom
- A full-height spacer, so the scrollbar is true to size
- Pause and resume, plus live totals for all logs, filtered logs and rows in the page

**Checkpoint 2: sticky scroll, filters and search**
- Follows the newest log until you scroll up, then waits for **Jump to latest**
- Level filters that apply to old and new logs alike
- Search with a match count, highlights, and Next and Previous that wrap at the ends

**Optional extras from the brief**
- Regex search. An unfinished pattern gets an explanation, not an error, and one that would freeze the page is stopped
- A canvas sparkline of errors per second over the last minute

**Beyond the brief**
- **A map of the whole log.** The strip on the right squeezes every row into one picture: red for errors, amber for warnings, blue for matches. Click or drag to move
- Click a line to copy it, or press C to copy the current match
- Bounded memory: at 150,000 logs the oldest 10,000 are dropped, and the view does not move when it happens

### Keyboard

| Key | Action |
|---|---|
| `/` | Go to the search box |
| Enter / Shift+Enter | Next / previous match |
| Esc | Clear the search |
| C | Copy the current match, when you are not in the search box |
| Arrow keys, Page Up, Page Down, Home, End | Scroll, when the log is focused |

## User stories

Every story in the brief is done, with the optional ones:

- [x] 50,000 logs at the start and 25 more every second, with the page still responsive
- [x] Never more than 60 `.log-row` elements: run `document.querySelectorAll('.log-row').length` in the console at any time
- [x] Smooth scrolling with a true-to-size scrollbar, and no gaps or overlapping rows
- [x] Follows new logs, stops as soon as you scroll up, and **Jump to latest** starts it again
- [x] INFO, WARN, ERROR and DEBUG filters for old and new logs
- [x] Live search with a match count and highlights: try `timeout`
- [x] **Next match** and **Previous match** go straight to the row, however far away it is
- [x] Live totals for all logs, filtered logs and rows in the page, plus **Pause stream**
- [x] No console errors
- [x] Optional: regex search with a message for an invalid pattern, and a chart of errors per second
- [x] Virtual scrolling explained and both questions answered below

## How it works

`LogStore` ([js/store.js](js/store.js)) keeps three arrays:

| Array | Holds |
|---|---|
| `logs` | Everything received |
| `rows` | The logs that pass the level filter. Row *n* on screen is `rows[n]` |
| `matches` | The row numbers that match the search, in order |

A new log is checked against the filter and the search once, as it arrives. Nothing is filtered or searched again while streaming.

`VirtualList` ([js/virtual-list.js](js/virtual-list.js)) turns row numbers into elements. Every change only asks for a frame, so any number of logs and scroll events share one update per `requestAnimationFrame`.

Log text is written with `textContent` and text nodes only. The generator sends lines such as `<img src=x onerror=alert(1)>` on purpose, and they show up as text.

### Regexes that never finish

A pattern such as `(\w+\s?)+$x` can take longer than a lifetime on a single line, and JavaScript cannot interrupt a regex once it has started. A worker can be shut down from outside, though. So `tryRegex()` ([js/regex-trial.js](js/regex-trial.js)) first runs the pattern over every log in a worker. If that takes more than a second, the worker is stopped and you are asked for a simpler pattern. The page itself only runs patterns that got through.

### About `generator.js`

The task page mentions a starter `generator.js`, but I could not find a download for it, so [js/generator.js](js/generator.js) is my own. It makes mostly routine logs with an occasional burst of errors. To use another source, pass its logs to `receive()` in [js/main.js](js/main.js) as `{ id, time, level, text }`, with ids that go up.

## Questions from the brief

### 1. How are `.log-row` elements updated on scroll, and why never more than 60?

**A fixed pool is reused.** `#resizePool()` creates just enough rows for the viewport. Scrolling never creates or removes one.

`#render()` works out which rows are visible and gives each one a fixed seat in the pool:

```js
const slot = this.#pool[row % this.#pool.length];
if (slot.row === row && slot.version === this.#version) continue;
```

Because of the `%`, scrolling down by one row means one element gets new text and a new `translateY`. All the others already show the right log and are skipped.

**The limit holds in three places:**

1. `#resizePool()` is the only code that creates rows, and its size is `Math.min(MAX_ROWS, …)`, where `MAX_ROWS` is 60.
2. `getVisibleRange()` never returns more than `MAX_ROWS` rows.
3. Zooming out makes the window taller in CSS pixels, so 60 rows might not fill it. The viewport has a `max-height` of `MAX_VIEWPORT_HEIGHT`: 60 rows, minus 10 for overscan and 1 for a half-scrolled row, times 24px, which is 1,176px. Past that point the list stops growing, so there are no blank gaps either.

I checked this on every animation frame during loading, fast scrolling, filtering, and at a window size of 5,760 × 3,600. The highest count was 60.

### 2. Telling your scroll from auto-scroll, and finding `scrollTop` for Next match

**Scrolling.** Auto-scroll only ever moves down, and `#scrollTo()` writes each position it sets into `#lastTop`. When a scroll event arrives, `#handleScroll()` compares:

```js
if (top < this.#lastTop - 1) this.unpin();
```

If the position is higher up than where the code left it, only you could have moved it. The wheel, Page Up, Home and Arrow Up also call `unpin()` directly. Those events fire *before* the browser scrolls, so following stops before the first pixel of movement. Scrolling back to the end, or pressing **Jump to latest**, starts it again.

**Next match.** `matches` holds row numbers within the *filtered* list, not positions in the full log. So the filter needs no special handling, and `centreRow()` is plain arithmetic:

```js
(row + 0.5) * ROW_HEIGHT - viewport.clientHeight / 2
```

For example, if the next match is row 1,000 of the filtered list and the viewport is 742px tall, `scrollTop` is 1,000.5 × 24 − 371 = **23,641**. That puts the match in the middle. The row does not need to exist in the page yet: setting `scrollTop` causes a render, and the pool fills in around it.

When a level is switched on or off, `setLevels()` rebuilds `rows` and `matches` together, so the numbers never go out of date.

## Run it locally

The code uses JavaScript modules, which browsers only load over HTTP, so open it through any static server:

```
python -m http.server 8000
```

Then visit `http://localhost:8000`.

To run the tests (Node 20 or later, nothing to install):

```
node --test
```

## Files

| File | Job |
|---|---|
| `js/virtual-list.js` | Row pool, `getVisibleRange()`, sticky scroll |
| `js/store.js` | Logs, filtered rows and matches |
| `js/search.js` | Text and regex matching |
| `js/regex-trial.js`, `js/regex-worker.js` | Try a regex in a worker first, with a time limit |
| `js/charts.js` | The log map and the error sparkline |
| `js/generator.js` | Makes the logs |
| `js/main.js` | Streaming, user input and readouts |
| `tests/logstream.test.js` | Tests for everything that does not need a browser |
