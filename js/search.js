/** Turns what the user typed into something that can test and highlight text. */

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * @returns a matcher, or null for an empty query.
 * @throws SyntaxError if `isRegex` is set and the pattern is invalid.
 */
export function createMatcher(query, isRegex = false) {
  if (!query) return null;
  const pattern = new RegExp(isRegex ? query : escapeRegExp(query), 'gi');

  /** Finds every [start, end) in the text. Empty matches, as in /x*\/, are skipped. */
  function ranges(text) {
    const found = [];
    pattern.lastIndex = 0; // matchAll starts from here, and test() moves it
    for (const match of text.matchAll(pattern)) {
      if (match[0]) found.push([match.index, match.index + match[0].length]);
    }
    return found;
  }

  function test(text) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      if (match[0]) return true;
      pattern.lastIndex++; // step over an empty match
    }
    return false;
  }

  return { ranges, testLog: (log) => test(log.text) || test(log.level) || test(log.time) };
}
