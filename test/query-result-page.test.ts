import {
  hasNextQueryResultPage,
  hasReachedMaxRows,
  pageExceedsMaxRows,
} from '../src/core/query-result-page';

describe('query result page limits', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['next-token', true],
  ] as const)('hasNextQueryResultPage(%j) is %s', (nextToken, expected) => {
    expect(hasNextQueryResultPage(nextToken)).toBe(expected);
  });

  it.each([
    [0, undefined, false],
    [2, undefined, false],
    [0, 0, true],
    [1, 2, false],
    [2, 2, true],
    [3, 2, true],
  ] as const)('hasReachedMaxRows(%s, %s) is %s', (emitted, maxRows, expected) => {
    expect(hasReachedMaxRows(emitted, maxRows)).toBe(expected);
  });

  it.each([
    [0, 0, 0, false],
    [0, 1, 0, true],
    [1, 1, 2, false],
    [1, 2, 2, true],
    [2, 1, 2, true],
  ] as const)(
    'pageExceedsMaxRows(%s, %s, %s) is %s',
    (emitted, pageRowCount, maxRows, expected) => {
      expect(pageExceedsMaxRows(emitted, pageRowCount, maxRows)).toBe(expected);
    },
  );
});
