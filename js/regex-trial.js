/**
 * Tries a regex out before the page relies on it.
 *
 * Some patterns, such as (\w+\s?)+$x, take longer than a lifetime on one line,
 * and JavaScript cannot interrupt a regex once it has started. A worker can be
 * shut down, though. So the worker goes first, and the page only ever runs a
 * pattern that has already got through every log.
 */
const TIME_LIMIT = 1000; // ms, for all the logs together

let worker = null;
let finish = null; // ends the trial that is running, if there is one

const startWorker = () => new Worker(new URL('./regex-worker.js', import.meta.url), { type: 'module' });

/**
 * Only one trial runs at a time. Starting another abandons the one before.
 *
 * @param {string} query a valid pattern
 * @param {string[]} texts
 * @returns {Promise<'ok' | 'slow' | 'failed' | 'abandoned'>}
 */
export function tryRegex(query, texts, createWorker = startWorker, limit = TIME_LIMIT) {
  finish?.('abandoned');
  return new Promise((resolve) => {
    let timer = 0;
    finish = (result) => {
      clearTimeout(timer);
      finish = null;
      if (result !== 'ok') { // it may be stuck, so it cannot be used again
        worker?.terminate();
        worker = null;
      }
      resolve(result);
    };
    try {
      worker ??= createWorker();
    } catch {
      finish('failed');
      return;
    }
    worker.onerror = () => finish?.('failed');
    worker.onmessage = ({ data }) => {
      // The clock starts once the worker is running, not while it loads.
      if (data === 'started') timer = setTimeout(() => finish?.('slow'), limit);
      else finish?.('ok');
    };
    worker.postMessage({ query, texts });
  });
}
