/**
 * A virtualised list with a fixed pool of row elements.
 *
 * The spacer is as tall as every row put together, so the scrollbar is real.
 * Only rows near the viewport have elements, and those elements are recycled:
 * row n always uses pool[n % pool.length]. Scrolling by one row therefore
 * rebinds exactly one element and leaves the rest alone.
 */
export const ROW_HEIGHT = 24;
export const MAX_ROWS = 60; // hard cap on .log-row elements
export const OVERSCAN = 5;

/** The tallest viewport that MAX_ROWS elements can fill, overscan included. */
export const MAX_VIEWPORT_HEIGHT = (MAX_ROWS - OVERSCAN * 2 - 1) * ROW_HEIGHT;

const EASING = 0.3; // share of the remaining distance covered per frame

// New rows land while the user is still scrolling down to the end, so stopping
// this close to it counts as arriving.
const FOLLOW_DISTANCE = 8 * ROW_HEIGHT;

export function getVisibleRange(scrollTop, viewportHeight, rowHeight, totalCount, overscan = OVERSCAN) {
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const visibleCount = Math.ceil(viewportHeight / rowHeight) + 1 + overscan * 2;
  const end = Math.min(totalCount, start + Math.min(visibleCount, MAX_ROWS));
  return { start, end };
}

export class VirtualList {
  #pool = [];
  #count = 0;
  #version = 0; // raised when rows must be redrawn although they have not moved
  #frame = 0;
  #lastTop = 0;
  #pinned = true;

  /**
   * @param options.createRow () => element with class "log-row"
   * @param options.bindRow (element, rowNumber) => void
   * @param options.onPinChange (isPinned) => void
   */
  constructor({ viewport, spacer, createRow, bindRow, onPinChange, onRender }) {
    Object.assign(this, { viewport, spacer, createRow, bindRow, onPinChange, onRender });
    viewport.style.setProperty('--row-height', `${ROW_HEIGHT}px`);
    viewport.style.maxHeight = `${MAX_VIEWPORT_HEIGHT}px`;

    viewport.addEventListener('scroll', () => this.#handleScroll(), { passive: true });
    // These fire before the browser scrolls, so following stops at once rather
    // than fighting the first few pixels of the user's movement.
    viewport.addEventListener('wheel', (event) => { if (event.deltaY < 0) this.unpin(); }, { passive: true });
    viewport.addEventListener('keydown', (event) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) this.unpin();
    });
    new ResizeObserver(() => this.#resizePool()).observe(viewport);
    this.#resizePool();
  }

  get isPinned() { return this.#pinned; }
  /** Browsers can report 479.98 for 480, so allow a sliver before rounding down. */
  get firstVisibleRow() { return Math.floor(this.viewport.scrollTop / ROW_HEIGHT + 0.05); }
  get visibleRows() { return this.viewport.clientHeight / ROW_HEIGHT; }

  setCount(count) {
    if (count === this.#count) return;
    this.#count = count;
    this.spacer.style.height = `${count * ROW_HEIGHT}px`;
    this.#lastTop = this.viewport.scrollTop; // a shorter list may have moved us
    this.schedule();
  }

  /** Redraws every visible row, for example after the search changes. */
  invalidate() {
    this.#version++;
    this.schedule();
  }

  /** Follows the newest row until the user scrolls up. */
  pin() {
    this.#setPinned(true);
    this.schedule();
  }

  unpin() { this.#setPinned(false); }

  /** Puts a row in the middle of the viewport. */
  centreRow(row) {
    this.unpin();
    this.#scrollTo((row + 0.5) * ROW_HEIGHT - this.viewport.clientHeight / 2);
  }

  /** Puts a row at the top of the viewport. */
  alignRow(row, offset = 0) { this.#scrollTo(row * ROW_HEIGHT + offset); }

  schedule() {
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      if (this.#pinned) this.#follow();
      this.#render();
    });
  }

  #setPinned(pinned) {
    if (pinned === this.#pinned) return;
    this.#pinned = pinned;
    this.onPinChange(pinned);
  }

  /**
   * Following only ever moves down, and every move made by code is noted in
   * #lastTop. So if the position is now higher than #lastTop, the user did it.
   */
  #handleScroll() {
    const top = this.viewport.scrollTop;
    if (top < this.#lastTop - 1) this.unpin();
    else if (top > this.#lastTop && this.#bottom - top < FOLLOW_DISTANCE) this.pin();
    this.#lastTop = top;
    this.schedule();
  }

  get #bottom() {
    return Math.max(0, this.#count * ROW_HEIGHT - this.viewport.clientHeight);
  }

  #scrollTo(top) {
    this.viewport.scrollTop = top;
    this.#lastTop = this.viewport.scrollTop;
    this.schedule();
  }

  /** Eases towards the newest row, skipping most of the way if it is far off. */
  #follow() {
    const bottom = this.#bottom;
    const top = this.viewport.scrollTop;
    const distance = bottom - top;
    if (Math.abs(distance) < 1) return;
    const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (isCalm || distance < 2) {
      this.#scrollTo(bottom);
      return;
    }
    const from = Math.max(top, bottom - this.viewport.clientHeight);
    this.#scrollTo(from + Math.max(1, (bottom - from) * EASING));
  }

  #resizePool() {
    const { clientHeight } = this.viewport;
    const size = Math.min(MAX_ROWS, Math.ceil(clientHeight / ROW_HEIGHT) + 1 + OVERSCAN * 2);
    if (size === this.#pool.length) return this.schedule();
    while (this.#pool.length > size) this.#pool.pop().element.remove();
    while (this.#pool.length < size) {
      const element = this.createRow();
      element.hidden = true;
      this.spacer.append(element);
      this.#pool.push({ element, row: -1, version: -1 });
    }
    this.invalidate(); // n % pool.length has changed for every row
  }

  #render() {
    const { start, end } = getVisibleRange(this.viewport.scrollTop, this.viewport.clientHeight, ROW_HEIGHT, this.#count);
    const used = new Set();
    for (let row = start; row < end; row++) {
      const slot = this.#pool[row % this.#pool.length];
      used.add(slot);
      if (slot.row === row && slot.version === this.#version) continue;
      slot.row = row;
      slot.version = this.#version;
      slot.element.hidden = false;
      slot.element.style.transform = `translateY(${row * ROW_HEIGHT}px)`;
      this.bindRow(slot.element, row);
    }
    for (const slot of this.#pool) {
      if (used.has(slot) || slot.row === -1) continue;
      slot.row = -1;
      slot.element.hidden = true;
    }
    this.onRender();
  }
}
