# Athena Query Result Parser

[![npm version](https://img.shields.io/npm/v/athena-query-result-parser?style=flat-square)](https://www.npmjs.com/package/athena-query-result-parser)
[![license](https://img.shields.io/npm/l/athena-query-result-parser?style=flat-square)](https://www.npmjs.com/package/athena-query-result-parser)
[![Node.js](https://img.shields.io/node/v/athena-query-result-parser?style=flat-square)](https://www.npmjs.com/package/athena-query-result-parser)
[![build](https://img.shields.io/github/actions/workflow/status/gammarers-aws-sdk-extensions/athena-query-result-parser/build.yml?label=build&style=flat-square)](https://github.com/gammarers-aws-sdk-extensions/athena-query-result-parser/actions/workflows/build.yml)

A TypeScript library that parses [Amazon Athena](https://aws.amazon.com/athena/) query result `ResultSet` objects (from `@aws-sdk/client-athena`) into header-based row objects. It supports metadata-driven headers, configurable header-row skipping, column-count mismatch handling, typed parser errors, diagnostics, streaming, row limits, and custom row transformers.

## Features

- **Header-based parsing**: Builds column names from `ResultSetMetadata.ColumnInfo` and maps each row to a key-value object.
- **Header row handling**: `skipHeaderRow` option lets callers choose `'auto' | true | false` (`'auto'` by default).
- **Robust header auto-detection**: `headerRowDetectionStrategy` (`'exact' | 'safe'`) reduces false positives when using `skipHeaderRow: 'auto'`.
- **Duplicate column name handling**: `duplicateColumnNames` (`'throw' | 'suffix' | 'allow'`).
- **Column-count mismatch handling**: `columnCountMismatchBehavior` (`'silent' | 'throw' | 'warn' | 'extra'`).
- **Typed parser errors**: `AthenaQueryResultParserError` hierarchy with stable `code` values and structured fields for programmatic handling.
- **Parse diagnostics**: `parseResultSetDetailed()` exposes why a result is empty (`unavailableReason`) and whether `maxRows` truncated output.
- **Streaming**: `parseResultSetIter()` yields rows lazily without allocating a full `ParsedRow[]`.
- **Row limits**: `maxRows` / `maxRowsExceededBehavior` cap or reject oversized pages.
- **Stateless one-shot APIs**: `parseResultSetOnce` and related `*Once` helpers for single `ResultSet` parses.
- **Stateful pagination**: Instance parsers retain headers, column `Type` / `Precision` / `Scale`, and header-row-dropped state across pages of one query; use `reset()`, `reusePolicy: 'fresh-each-parse'`, or `*Once` to avoid cross-query misuse.
- **Query result pages**: `parseQueryResultsIter()` calls `GetQueryResults`, judges the header row on the first page, and applies `maxRows` across pages.
- **Typed ResultSet parsing**: `parseResultSetTyped()`, `parseResultSetTypedDetailed()`, `parseResultSetTypedIter()`, and `parseResultSetTypedWith()` convert each cell from the stored column metadata. `*Once` helpers parse one `ResultSet` without retaining that state.
- **Custom row parsing**: `parseResultSetWith<T>()` transforms each row; rows that return `null` are filtered out.
- **Value conversion helpers**: `toNumber`, `toBoolean`, and `toDate` for `string | null` values.
- **Type-aware row conversion**: `rowToTypedObject` converts cells from `ColumnInfo` (`Type`, and `Precision` / `Scale` for decimals and temporal types). `bigint`, `decimal`, and `time` stay strings. `date` stays `YYYY-MM-DD` text. `real`, `float`, and `double` become numbers, including `Infinity`, `-Infinity`, `+Infinity`, and `NaN`. `json` is parsed. `array`, `map`, `row`, and `struct` stay the original display string. A `timestamp` becomes a `Date` when its precision fits in milliseconds, and keeps finer text as written. A zone suffix is applied even when the column type omits `with time zone`.
- **Static helpers**: `headersFromMeta`, `rowToObject`, `isHeaderRow`, and the `*Once` helpers are exported for use without managing instance lifecycle.

## Installation

### npm

```bash
npm install athena-query-result-parser
```

### yarn

```bash
yarn add athena-query-result-parser
```

### pnpm

```bash
pnpm add athena-query-result-parser
```

`@aws-sdk/client-athena` (v3) is a dependency. Import `Row`, `ColumnInfo`, and `ResultSet` from that package.

## Usage

### One-off parse (recommended)

Prefer the stateless `*Once` helpers when you have a single `ResultSet`:

```typescript
import { parseResultSetOnce } from 'athena-query-result-parser';
import type { ResultSet } from '@aws-sdk/client-athena';

const resultSet: ResultSet = {
  ResultSetMetadata: {
    ColumnInfo: [
      { Name: 'id', Type: 'varchar' },
      { Name: 'name', Type: 'varchar' },
    ],
  },
  Rows: [
    { Data: [{ VarCharValue: 'id' }, { VarCharValue: 'name' }] },
    { Data: [{ VarCharValue: '1' }, { VarCharValue: 'Alice' }] },
  ],
};

const rows = parseResultSetOnce(resultSet);
// [{ id: '1', name: 'Alice' }]
```

`AthenaQueryResultParser.parseResultSetOnce(resultSet)` is the same call.

### Paginate pages of one query

Use an instance when consecutive `GetQueryResults` pages share headers and should skip the header row only once:

```typescript
const parser = AthenaQueryResultParser.create();
parser.parseResultSet(page1);
parser.parseResultSet(page2); // keeps headers, column metadata, and headerRowDropped

if (parser.hasActiveQueryState()) {
  parser.reset(); // required before a different query
}
parser.parseResultSet(otherQueryPage1);
```

To reuse one instance across queries without calling `reset()` yourself:

```typescript
const parser = new AthenaQueryResultParser({ reusePolicy: 'fresh-each-parse' });
```

| Use case | Recommended API |
|----------|-----------------|
| One `ResultSet` | `parseResultSetOnce` (or other `*Once` helpers) |
| Multiple pages of one query | `create()` / `new AthenaQueryResultParser()`, then `reset()` before another query |
| Every `GetQueryResults` page of one execution | `parseQueryResultsIter` (or `parseQueryResultsIterOnce`) |
| Reuse one instance across queries without `reset` | `{ reusePolicy: 'fresh-each-parse' }` |

### Read GetQueryResults pages

`parseQueryResultsIter` sends `GetQueryResults` until Athena omits `NextToken`. The header row is judged on the first page. A later page keeps its first row even when the cells equal the column names. `maxRows` counts data rows across pages. The default `'truncate'` stops once that many rows have been yielded and does not request another page. `'throw'` throws `AthenaQueryResultParserMaxRowsExceededError` before yielding the page that crosses the limit. Rows from earlier pages are already yielded, and `actual` is the data-row count through that page.

Call `reset()` before using the same `'paginate'` instance for a different query execution.

```typescript
import { AthenaClient } from '@aws-sdk/client-athena';
import { AthenaQueryResultParser } from 'athena-query-result-parser';

const client = new AthenaClient({});
const parser = AthenaQueryResultParser.create();

for await (const row of parser.parseQueryResultsIter(client, {
  QueryExecutionId: 'query-id',
  MaxResults: 1000,
})) {
  // row is a ParsedRow
}

for await (const row of parser.parseQueryResultsIter(client, {
  QueryExecutionId: 'query-id',
}, { maxRows: 10 })) {
  // stops after 10 data rows
}
```

### Typed rows from a ResultSet

`parseResultSetTyped` uses the same header and `maxRows` rules as `parseResultSet`, then converts each cell with `rowToTypedObject`. The instance keeps `Type`, `Precision`, and `Scale` from the first page that has `ColumnInfo`. A later page can omit metadata and still convert.

```typescript
import { AthenaQueryResultParser } from 'athena-query-result-parser';

const parser = AthenaQueryResultParser.create();

const firstPage = {
  ResultSetMetadata: {
    ColumnInfo: [
      { Name: 'id', Type: 'integer' },
      { Name: 'amount', Type: 'decimal', Precision: 10, Scale: 2 },
    ],
  },
  Rows: [
    { Data: [{ VarCharValue: 'id' }, { VarCharValue: 'amount' }] },
    { Data: [{ VarCharValue: '1' }, { VarCharValue: '1.50' }] },
  ],
};

const secondPage = {
  Rows: [
    { Data: [{ VarCharValue: '2' }, { VarCharValue: '3.50' }] },
  ],
};

parser.parseResultSetTyped(firstPage);
// [{ id: 1, amount: '1.50' }]

parser.parseResultSetTyped(secondPage);
// [{ id: 2, amount: '3.50' }]
```

`maxRows` still applies to the current page. A fraction longer than the stored `Scale` follows `unparseableValueBehavior` (default `'keep'`).

### Safer auto header skipping

If you use `skipHeaderRow: 'auto'` and want to reduce the chance of accidentally dropping a real data row that happens to equal the headers, use `headerRowDetectionStrategy: 'safe'`:

```typescript
const rows = parser.parseResultSet(resultSet, {
  skipHeaderRow: 'auto',
  headerRowDetectionStrategy: 'safe',
});

const decision = parser.getLastHeaderRowDecision();
// decision tells you whether the first row was skipped and why
```

### Diagnostics

```typescript
const { rows, diagnostics } = parser.parseResultSetDetailed(resultSet);
if (diagnostics.unavailableReason != null) {
  // 'result-set-undefined' | 'headers-unavailable'
}
// diagnostics.truncatedByMaxRows is true when maxRows truncated the output
```

### Streaming

Process rows one at a time without allocating a full `ParsedRow[]`:

```typescript
for (const row of parser.parseResultSetIter(resultSet, { maxRows: 1000 })) {
  // handle row
}
```

Note: the Athena `ResultSet.Rows` array is still held by the SDK payload; this API avoids a second full array of parsed objects.

### Strict column-count validation

By default, rows shorter than the header count are padded with `null`, and surplus cells are discarded. Use `'throw'` to fail fast instead of silently losing data:

```typescript
const rows = parser.parseResultSet(resultSet, {
  columnCountMismatchBehavior: 'throw',
});
```

### Error handling

When a `'throw'` option is triggered, the parser throws a typed subclass of `AthenaQueryResultParserError`. Each error exposes a stable `code` and structured fields for logging or branching:

```typescript
import {
  AthenaQueryResultParser,
  AthenaQueryResultParserError,
  AthenaQueryResultParserDuplicateColumnNameError,
  AthenaQueryResultParserColumnCountMismatchError,
} from 'athena-query-result-parser';

const reportParseError = (error: unknown): void => {
  if (error instanceof AthenaQueryResultParserDuplicateColumnNameError) {
    console.error(error.code, error.duplicates);
    return;
  }
  if (error instanceof AthenaQueryResultParserColumnCountMismatchError) {
    console.error(error.code, error.expected, error.actual, error.rowIndex);
    return;
  }
  if (error instanceof AthenaQueryResultParserError) {
    console.error(error.code, error.message);
  }
};

try {
  AthenaQueryResultParser.parseResultSetOnce(resultSet, {
    columnCountMismatchBehavior: 'throw',
  });
} catch (error) {
  reportParseError(error);
}
```

| Class | `code` | When thrown | Extra fields |
|-------|--------|-------------|--------------|
| `AthenaQueryResultParserDuplicateColumnNameError` | `duplicate-column-name` | `duplicateColumnNames: 'throw'` (default) | `duplicates` |
| `AthenaQueryResultParserColumnCountMismatchError` | `column-count-mismatch` | `columnCountMismatchBehavior: 'throw'` | `expected`, `actual`, `rowIndex?` |
| `AthenaQueryResultParserUnavailableResultError` | `unavailable-result` | `unavailableResultBehavior: 'throw'` | `reason` (`'result-set-undefined' \| 'headers-unavailable'`) |
| `AthenaQueryResultParserHeaderRowMismatchError` | `header-row-mismatch` | `skipHeaderRow: true` with a non-header first row and `forcedSkipHeaderRowMismatchBehavior: 'throw'` (default) | — |
| `AthenaQueryResultParserInvalidMaxRowsError` | `invalid-max-rows` | `maxRows` is not a non-negative integer | `maxRows` |
| `AthenaQueryResultParserArgumentError` | `argument` | `timeZone` or `dateValue` cannot be used | — |
| `AthenaQueryResultParserMaxRowsExceededError` | `max-rows-exceeded` | `maxRowsExceededBehavior: 'throw'` | `actual`, `maxRows` |
| `AthenaQueryResultParserUnparseableValueError` | `unparseable-value` | `unparseableValueBehavior: 'throw'` | `columnName`, `columnType`, `value`, `rowIndex?` |

Check a subclass before `AthenaQueryResultParserError`. Every parser failure extends that base class and exposes `code`.

### Preserving surplus columns

When a row has more cells than headers, store the extra values under `__extra`:

```typescript
import { EXTRA_COLUMNS_KEY } from 'athena-query-result-parser';

const rows = parser.parseResultSet(resultSet, {
  columnCountMismatchBehavior: 'extra',
  skipHeaderRow: false,
});
// e.g. { id: '1', name: 'Alice', __extra: ['surplus1', 'surplus2'] }
// or access via rows[0][EXTRA_COLUMNS_KEY]
```

### Safe value conversion helpers

```typescript
import { toNumber, toBoolean, toDate } from 'athena-query-result-parser';

const n = toNumber(row.count);        // number | null
const b = toBoolean(row.is_active);   // boolean | null
const d = toDate('2026-01-01 00:00:00.000'); // Date → 2026-01-01T00:00:00.000Z
```

`toNumber` returns `null` for empty text and for text that is not a number. `Infinity`, `-Infinity`, and `NaN` are numbers. `+Infinity` returns `null`.

`toDate(value, options)` takes `ToDateOptions`. It accepts an Athena timestamp literal or `YYYY-MM-DD`. A zone suffix on the timestamp wins. A timestamp without a suffix uses `timeZone` (default `UTC`). An unusable name throws `AthenaQueryResultParserArgumentError`. ISO `T` / `Z` text returns `null`.

### Type-aware row conversion (ColumnInfo.Type based)

```typescript
import { rowToTypedObject } from 'athena-query-result-parser';
import type { ColumnInfo, Row } from '@aws-sdk/client-athena';

const typed = rowToTypedObject(row, headers, columnInfo);
// integer / tinyint / smallint → number
// bigint → string (exact decimal text, including values above Number.MAX_SAFE_INTEGER)
// decimal → string (trailing scale kept; Precision and Scale come from ColumnInfo)
// double / float / real → number, including Infinity, -Infinity, +Infinity, and NaN; boolean → boolean
// json → parsed JSON; array / map / row / struct stay the original display string
// date → 'YYYY-MM-DD'
// timestamp / timestamp(p) / timestamp with time zone → Date when precision is milliseconds or coarser
// a zone suffix on a zone-less timestamp is still a Date
// time / time(p) → time text

const zoned = rowToTypedObject(row, headers, columnInfo, {
  timeZone: 'Asia/Tokyo',
  dateValue: 'instant',
});

const typedStrict = rowToTypedObject(row, headers, columnInfo, {
  unparseableValueBehavior: 'throw',
});
```

### Custom row parser

```typescript
import { AthenaQueryResultParser, type ParsedRow } from 'athena-query-result-parser';

type User = { id: string; name: string };

const rowParser = (row: ParsedRow): User | null => {
  if (row.name == null || row.name === '') return null;
  return { id: row.id ?? '', name: row.name };
};

const users = AthenaQueryResultParser.parseResultSetWithOnce(resultSet, rowParser);
// users: User[] (rows with empty name are omitted)
```

### Static helpers

```typescript
import {
  headersFromMeta,
  rowToObject,
  rowToTypedObject,
  isHeaderRow,
  parseResultSetOnce,
  parseResultSetDetailedOnce,
  parseResultSetIterOnce,
  parseResultSetWithOnce,
  parseResultSetTypedOnce,
  parseResultSetTypedDetailedOnce,
  parseResultSetTypedIterOnce,
  parseResultSetTypedWithOnce,
  EXTRA_COLUMNS_KEY,
  toNumber,
  toBoolean,
  toDate,
} from 'athena-query-result-parser';
import type { ColumnInfo, Row } from '@aws-sdk/client-athena';

const headers = headersFromMeta(columnInfo);           // string[]
const obj = rowToObject(row, headers);                 // ParsedRow
const objStrict = rowToObject(row, headers, {
  columnCountMismatchBehavior: 'throw',
});
const typed = rowToTypedObject(row, headers, columnInfo);
const typedRows = parseResultSetTypedOnce(resultSet);
const isHeader = isHeaderRow(row, headers);            // boolean
```

## Options

### Construction

Passed to `new AthenaQueryResultParser({ ... })` or `AthenaQueryResultParser.create({ ... })`.

| Option | Default | Description |
|--------|---------|-------------|
| `reusePolicy` | `'paginate'` | `ParserReusePolicy`. `'paginate'` keeps headers, column `Type` / `Precision` / `Scale`, and the header-row-dropped flag across pages of one query. `'fresh-each-parse'` calls `reset()` before every parse. |

### `ParseResultSetOptions`

Accepted by `parseResultSet`, `parseResultSetDetailed`, `parseResultSetIter`, `parseResultSetWith`, `parseQueryResultsIter`, and the `*Once` helpers.

| Option | Default | Description |
|--------|---------|-------------|
| `skipHeaderRow` | `'auto'` | `SkipHeaderRowOption`. `'auto'` skips the first row only when it matches the headers, once per instance in `'paginate'` mode. `true` skips it only when it looks like a header, and throws `AthenaQueryResultParserHeaderRowMismatchError` when it does not. `false` never skips it. |
| `skipFirstRow` | `false` | Drops the first row unconditionally. |
| `forcedSkipHeaderRowMismatchBehavior` | `'throw'` | `ForcedSkipHeaderRowMismatchBehavior`. Used when `skipHeaderRow` is `true` and the first row is not a header. `'throw'` throws `AthenaQueryResultParserHeaderRowMismatchError`. `'keep'` keeps the row. `'skip'` drops it. |
| `duplicateColumnNames` | `'throw'` | `DuplicateColumnNameBehavior`. `'throw'` throws `AthenaQueryResultParserDuplicateColumnNameError`. `'suffix'` renames duplicates (`col`, `col_2`, `col_3`, ...). `'allow'` keeps duplicates; later columns overwrite earlier ones in `rowToObject`. |
| `headerRowDetectionStrategy` | `'exact'` | `HeaderRowDetectionStrategy`. Used when `skipHeaderRow` is `'auto'`. `'exact'` skips on an exact header match. `'safe'` also requires type evidence that the row is unlikely to be data. |
| `columnCountMismatchBehavior` | `'silent'` | `ColumnCountMismatchBehavior`. `'silent'` pads missing cells with `null` and drops surplus cells. `'throw'` throws `AthenaQueryResultParserColumnCountMismatchError`. `'warn'` logs `console.warn` and uses the `'silent'` mapping. `'extra'` stores surplus cells under `__extra`. |
| `unavailableResultBehavior` | `'silent'` | `UnavailableResultBehavior`. When `ResultSet` is `undefined` or headers cannot be determined. `'silent'` returns `[]` or yields nothing. `'throw'` throws `AthenaQueryResultParserUnavailableResultError`. Does not apply when headers exist and `Rows` is empty. |
| `maxRows` | omitted | Non-negative integer cap on data rows after header skipping. Omit for no limit. Invalid values throw `AthenaQueryResultParserInvalidMaxRowsError`. Page parsers apply it to one `ResultSet`. `parseQueryResultsIter` counts it across pages and does not request another page after the cap is reached. |
| `maxRowsExceededBehavior` | `'truncate'` | `MaxRowsExceededBehavior`. `'truncate'` returns or yields the first `maxRows` rows. `'throw'` throws `AthenaQueryResultParserMaxRowsExceededError` before producing rows. Ignored when `maxRows` is omitted. |

### `ParseQueryResultsInput`

Second argument of `parseQueryResultsIter` and `parseQueryResultsIterOnce`. `NextToken` stays with the iterator. Pass `ParseResultSetOptions` as the third argument.

| Option | Default | Description |
|--------|---------|-------------|
| `QueryExecutionId` | required | Athena query execution to read. |
| `MaxResults` | omitted | Maximum rows Athena returns in one `GetQueryResults` response. |
| `QueryResultType` | omitted | `QueryResultType` from `@aws-sdk/client-athena`. `DATA_ROWS` or `DATA_MANIFEST`. Omit to leave the field unset. |

### `ParseResultSetTypedOptions`

Accepted by `parseResultSetTyped`, `parseResultSetTypedDetailed`, `parseResultSetTypedIter`, `parseResultSetTypedWith`, and the typed `*Once` helpers. Includes every `ParseResultSetOptions` field. The extra fields match `RowToTypedObjectOptions`.

| Option | Default | Description |
|--------|---------|-------------|
| `unparseableValueBehavior` | `'keep'` | `UnparseableValueBehavior`. `'keep'` returns the original string. `'null'` returns `null`. `'throw'` throws `AthenaQueryResultParserUnparseableValueError`. |
| `timeZone` | `'UTC'` | IANA time zone for a `timestamp` without a zone suffix. `timestamp with time zone` uses the suffix. An unusable name throws `AthenaQueryResultParserArgumentError`. |
| `dateValue` | `'string'` | `DateValueKind`. `'string'` returns `date` as `YYYY-MM-DD`. `'instant'` returns a UTC-midnight `Date`. |

### Row helpers

`RowToObjectOptions` supplies `columnCountMismatchBehavior` and `rowIndex`. `RowToTypedObjectOptions` adds the remaining options in this table. `toDate` takes `ToDateOptions`, which has `timeZone` only.

| Option | Default | Description |
|--------|---------|-------------|
| `columnCountMismatchBehavior` | `'silent'` | `ColumnCountMismatchBehavior`. Same values as on `ParseResultSetOptions`. |
| `rowIndex` | omitted | Zero-based row index included in throw and warn messages. |
| `unparseableValueBehavior` | `'keep'` | `UnparseableValueBehavior`. `'keep'` returns the original string. `'null'` returns `null`. `'throw'` throws `AthenaQueryResultParserUnparseableValueError`. Applies to `rowToTypedObject`. |
| `timeZone` | `'UTC'` | IANA time zone for a `timestamp` without a zone suffix. `timestamp with time zone` uses the suffix. An unusable name throws `AthenaQueryResultParserArgumentError`. Applies to `rowToTypedObject` and `toDate`. |
| `dateValue` | `'string'` | `DateValueKind`. `'string'` returns `date` as `YYYY-MM-DD`. `'instant'` returns a UTC-midnight `Date`. Applies to `rowToTypedObject`. |

`tinyint`, `smallint`, `int`, and `integer` become `number` when the cell is a base-10 integer inside that type's range. `bigint` stays a string when it fits in signed 64 bits. `decimal` stays a string, including trailing fractional zeros. Digit limits for `decimal` use `ColumnInfo.Precision` and `ColumnInfo.Scale`, or `decimal(p,s)` on `Type` when those fields are absent. `real`, `float`, and `double` become `number`. `json` is parsed. `array`, `map`, `row`, and `struct` stay the original display string.

`timestamp`, `timestamp(p)`, and the `with time zone` forms accept Athena literals such as `2026-01-01 00:00:00.000` and `2026-01-01 00:00:00.000 America/Los_Angeles`. Precision comes from `ColumnInfo.Precision`, then `(p)`, then 3. Precision above 3 stays the original text, including the zone suffix, so fractional digits are not cut down to milliseconds. `time` and `time(p)` stay text. `date` accepts `YYYY-MM-DD` only.

## Requirements

- Node.js >= 20

## License

This project is licensed under the Apache-2.0 License.
