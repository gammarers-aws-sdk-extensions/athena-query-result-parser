/**
 * Returns whether another `GetQueryResults` page should be requested.
 *
 * Athena omits `NextToken` on the last page. An empty token also ends the loop.
 *
 * @param nextToken - Token from the previous `GetQueryResults` response.
 * @returns `true` when the token can be sent as the next page.
 */
export const hasNextQueryResultPage = (nextToken: string | undefined): boolean =>
  typeof nextToken === 'string' && nextToken.length > 0;

/**
 * Returns whether the rows already emitted fill `maxRows`.
 *
 * An omitted limit never stops the loop. A limit of `0` stops before the first row.
 *
 * @param emitted - Data rows already yielded across pages.
 * @param maxRows - Cumulative row limit, or `undefined` when there is no limit.
 * @returns `true` when no further row should be yielded.
 */
export const hasReachedMaxRows = (
  emitted: number,
  maxRows: number | undefined,
): boolean => maxRows != null && emitted >= maxRows;

/**
 * Returns whether this page's data rows would pass the cumulative limit.
 *
 * Call this before yielding the page when `maxRowsExceededBehavior` is `'throw'`.
 *
 * @param emitted - Data rows already yielded from earlier pages.
 * @param pageRowCount - Data rows on the page just read.
 * @param maxRows - Cumulative row limit.
 * @returns `true` when yielding the page would exceed `maxRows`.
 */
export const pageExceedsMaxRows = (
  emitted: number,
  pageRowCount: number,
  maxRows: number,
): boolean => emitted + pageRowCount > maxRows;
