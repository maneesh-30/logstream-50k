/**
 * Holds the logs and answers "what is on row n?". Pure data, no DOM.
 *
 *   logs     everything received, oldest first
 *   rows     the logs that pass the level filter; row n on screen is rows[n]
 *   matches  row numbers that match the search, in ascending order
 *
 * Because matches stores row numbers within the filtered list, the scroll
 * position of any match is simply row * rowHeight, whatever the filter is.
 */
import { LEVELS } from './generator.js';

export const MAX_LOGS = 150_000;
const TRIM_TO = 140_000;

/** Index of the first item that is not before the target. Items must be sorted. */
export function lowerBound(items, isBefore) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (isBefore(items[middle])) low = middle + 1;
    else high = middle;
  }
  return low;
}

export class LogStore {
  logs = [];
  rows = [];
  matches = [];
  counts = Object.fromEntries(LEVELS.map((level) => [level, 0]));
  #levels = new Set(LEVELS);
  #matcher = null;

  /**
   * Adds new logs to the end.
   * @returns {number} how many rows were dropped from the top to bound memory.
   */
  append(batch) {
    for (const log of batch) {
      this.logs.push(log);
      this.counts[log.level]++;
      this.#addRow(log);
    }
    return this.logs.length > MAX_LOGS ? this.#trim() : 0;
  }

  setLevels(levels) {
    this.#levels = new Set(levels);
    this.rows = [];
    this.matches = [];
    for (const log of this.logs) this.#addRow(log);
  }

  setMatcher(matcher) {
    this.#matcher = matcher;
    this.matches = [];
    if (!matcher) return;
    this.rows.forEach((log, row) => { if (matcher.testLog(log)) this.matches.push(row); });
  }

  /** The row showing this log id, or the next one along if it is filtered out. */
  rowOf(id) {
    return lowerBound(this.rows, (log) => log.id < id);
  }

  /** The position in `matches` of the nearest match at or after a row. */
  matchAtOrAfter(row) {
    return lowerBound(this.matches, (match) => match < row);
  }

  #addRow(log) {
    if (!this.#levels.has(log.level)) return;
    if (this.#matcher?.testLog(log)) this.matches.push(this.rows.length);
    this.rows.push(log);
  }

  /** Drops the oldest logs in one large step, so this runs rarely. */
  #trim() {
    const removed = this.logs.splice(0, this.logs.length - TRIM_TO);
    for (const log of removed) this.counts[log.level]--;
    const droppedRows = this.rowOf(this.logs[0].id);
    this.rows.splice(0, droppedRows);
    this.matches = this.matches.slice(this.matchAtOrAfter(droppedRows)).map((row) => row - droppedRows);
    return droppedRows;
  }
}
