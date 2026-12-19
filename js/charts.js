/** The two small canvases: a map of the whole log, and errors per second. */

const COLORS = { ERROR: '#c3271b', WARN: '#d99000', match: '#1d4fd7', window: '#16352420', edge: '#163524', bar: '#c3271b', base: '#8aa394' };

/** Sizes a canvas to its box at the screen's real resolution. */
function prepare(canvas) {
  const { clientWidth: width, clientHeight: height } = canvas;
  const ratio = devicePixelRatio || 1;
  const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  return { context, width, height };
}

/**
 * Squeezes every row into the height of the strip. Each pixel line shows how
 * many of the rows behind it are errors (from the left) and warnings (after
 * them), so a burst of errors stands out among 50,000 lines.
 */
export function summariseRows(rows, height) {
  const errors = new Float32Array(height);
  const warnings = new Float32Array(height);
  const totals = new Float32Array(height);
  for (let i = 0; i < rows.length; i++) {
    const y = Math.floor((i / rows.length) * height);
    totals[y]++;
    if (rows[i].level === 'ERROR') errors[y]++;
    else if (rows[i].level === 'WARN') warnings[y]++;
  }
  for (let y = 0; y < height; y++) {
    if (!totals[y]) continue;
    errors[y] /= totals[y];
    warnings[y] /= totals[y];
  }
  return { errors, warnings };
}

export function drawMap(canvas, store, firstRow, visibleRows) {
  const { context: ctx, width, height } = prepare(canvas);
  const total = store.rows.length;
  if (!total || !height) return;
  const { errors, warnings } = summariseRows(store.rows, Math.floor(height));

  for (let y = 0; y < errors.length; y++) {
    // The square root lifts small shares, so a lone error is still visible.
    const errorWidth = Math.sqrt(errors[y]) * width * 0.8;
    ctx.fillStyle = COLORS.ERROR;
    ctx.fillRect(0, y, errorWidth, 1);
    ctx.fillStyle = COLORS.WARN;
    ctx.fillRect(errorWidth, y, warnings[y] * width * 0.5, 1);
  }

  ctx.fillStyle = COLORS.match;
  let lastY = -1;
  for (const row of store.matches) {
    const y = Math.floor((row / total) * height);
    if (y === lastY) continue;
    ctx.fillRect(width - 10, y, 10, 2);
    lastY = y;
  }

  const windowHeight = Math.max(8, (visibleRows / total) * height);
  const windowTop = Math.min((firstRow / total) * height, height - windowHeight);
  ctx.fillStyle = COLORS.window;
  ctx.fillRect(0, windowTop, width, windowHeight);
  ctx.strokeStyle = COLORS.edge;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, windowTop + 1, width - 2, Math.max(6, windowHeight - 2));
}

const SECONDS = 60;

/** Counts errors in one-second buckets and keeps the last minute. */
export class ErrorRate {
  #buckets = new Array(SECONDS).fill(0);

  /** Counts errors that happened some whole seconds ago; 0 is the current second. */
  add(count, secondsAgo = 0) {
    if (secondsAgo < SECONDS) this.#buckets[SECONDS - 1 - secondsAgo] += count;
  }

  /** Call once per second. */
  advance() {
    this.#buckets.shift();
    this.#buckets.push(0);
  }

  get perMinute() { return this.#buckets.reduce((sum, count) => sum + count, 0); }

  draw(canvas) {
    const { context: ctx, width, height } = prepare(canvas);
    const peak = Math.max(4, ...this.#buckets);
    const step = width / SECONDS;
    ctx.fillStyle = COLORS.base;
    ctx.fillRect(0, height - 1, width, 1);
    ctx.fillStyle = COLORS.bar;
    this.#buckets.forEach((count, i) => {
      const barHeight = (count / peak) * (height - 2);
      ctx.fillRect(i * step, height - 1 - barHeight, Math.max(1, step - 1), barHeight);
    });
  }
}
