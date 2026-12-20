/** Runs a pattern over every log, away from the page. See regex-trial.js. */
import { createMatcher } from './search.js';

addEventListener('message', ({ data: { query, texts } }) => {
  postMessage('started');
  const matcher = createMatcher(query, true);
  // ranges() looks for every match, which is the most work the page will ask for.
  for (const text of texts) matcher.ranges(text);
  postMessage('finished');
});
