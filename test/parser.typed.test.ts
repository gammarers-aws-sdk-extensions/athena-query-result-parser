import type { ColumnInfo, ResultSet, Row } from '@aws-sdk/client-athena';
import {
  AthenaQueryResultParser,
  AthenaQueryResultParserUnparseableValueError,
  type TypedParsedRow,
  type TypedRowParser,
} from '../src';

const makeColumnInfo = (
  cols: { name: string; type?: string; precision?: number; scale?: number }[],
): ColumnInfo[] => cols.map(({ name, type, precision, scale }) => ({
  Name: name,
  Type: type,
  Precision: precision,
  Scale: scale,
}));

const makeRow = (values: (string | null)[]): Row => ({
  Data: values.map((value) => (value != null ? { VarCharValue: value } : {})),
});

const makeTypedResultSet = (
  cols: { name: string; type?: string; precision?: number; scale?: number }[],
  rows: (string | null)[][],
): ResultSet => ({
  ResultSetMetadata: { ColumnInfo: makeColumnInfo(cols) },
  Rows: rows.map((values) => makeRow(values)),
});

const amountColumns = [
  { name: 'n', type: 'integer' },
  { name: 'amount', type: 'decimal', precision: 10, scale: 2 },
  { name: 'id', type: 'decimal', precision: 20, scale: 0 },
  { name: 'raw' },
];

describe('column metadata', () => {
  it('should return null from getColumnInfo before headers exist', () => {
    const parser = new AthenaQueryResultParser();
    expect(parser.getColumnInfo()).toBeNull();
  });

  it('should keep Type, Precision, and Scale from the first metadata', () => {
    const parser = new AthenaQueryResultParser();
    const first = makeColumnInfo(amountColumns);
    parser.initHeaders(first);
    first[1].Scale = 9;

    const stored = parser.getColumnInfo();
    expect(stored).toEqual([
      { Name: 'n', Type: 'integer' },
      { Name: 'amount', Type: 'decimal', Precision: 10, Scale: 2 },
      { Name: 'id', Type: 'decimal', Precision: 20, Scale: 0 },
      { Name: 'raw', Type: undefined },
    ]);

    if (stored != null) {
      stored[1].Scale = 4;
    }
    expect(parser.getColumnInfo()?.[1].Scale).toBe(2);

    parser.initHeaders(makeColumnInfo([
      { name: 'amount', type: 'decimal', precision: 4, scale: 4 },
    ]));
    expect(parser.getColumnInfo()).toEqual([
      { Name: 'n', Type: 'integer' },
      { Name: 'amount', Type: 'decimal', Precision: 10, Scale: 2 },
      { Name: 'id', Type: 'decimal', Precision: 20, Scale: 0 },
      { Name: 'raw', Type: undefined },
    ]);
  });

  it('should clear stored column metadata on reset', () => {
    const parser = new AthenaQueryResultParser();
    parser.initHeaders(makeColumnInfo([{ name: 'n', type: 'integer' }]));
    parser.reset();
    expect(parser.getHeaders()).toBeNull();
    expect(parser.getColumnInfo()).toBeNull();
  });
});

describe('parseResultSetTyped', () => {
  const firstPage = (): ResultSet => makeTypedResultSet(
    [
      { name: 'n', type: 'integer' },
      { name: 'amount', type: 'decimal', precision: 10, scale: 2 },
      { name: 'raw' },
    ],
    [
      ['n', 'amount', 'raw'],
      ['7', '1.50', 'text'],
    ],
  );

  it('should convert cells and keep that metadata for a later page without ColumnInfo', () => {
    const parser = new AthenaQueryResultParser();
    expect(parser.parseResultSetTyped(firstPage())).toEqual([
      { n: 7, amount: '1.50', raw: 'text' },
    ]);

    const secondPage: ResultSet = {
      Rows: [makeRow(['8', '1.500', 'more'])],
    };
    expect(parser.parseResultSetTyped(secondPage, {
      unparseableValueBehavior: 'null',
    })).toEqual([
      { n: 8, amount: null, raw: 'more' },
    ]);
    expect(parser.getColumnInfo()).toEqual([
      { Name: 'n', Type: 'integer' },
      { Name: 'amount', Type: 'decimal', Precision: 10, Scale: 2 },
      { Name: 'raw', Type: undefined },
    ]);
  });

  it('should ignore ColumnInfo on a later page', () => {
    const parser = new AthenaQueryResultParser();
    parser.parseResultSetTyped(firstPage());

    const secondPage = makeTypedResultSet(
      [
        { name: 'n', type: 'varchar' },
        { name: 'amount', type: 'decimal', precision: 10, scale: 4 },
        { name: 'raw', type: 'varchar' },
      ],
      [['8', '1.500', 'more']],
    );
    expect(parser.parseResultSetTyped(secondPage, {
      unparseableValueBehavior: 'null',
    })).toEqual([
      { n: 8, amount: null, raw: 'more' },
    ]);
  });

  it('should keep a header-like row on a later page', () => {
    const parser = new AthenaQueryResultParser();
    parser.parseResultSetTyped(firstPage());

    const secondPage: ResultSet = {
      Rows: [makeRow(['n', 'amount', 'raw'])],
    };
    expect(parser.parseResultSetTyped(secondPage, {
      unparseableValueBehavior: 'null',
    })).toEqual([
      { n: null, amount: null, raw: 'raw' },
    ]);
  });

  it('should apply maxRows to the current page only', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeTypedResultSet(
      [{ name: 'n', type: 'integer' }],
      [['1'], ['2'], ['3']],
    );
    const detailed = parser.parseResultSetTypedDetailed(resultSet, {
      maxRows: 1,
      skipHeaderRow: false,
    });
    expect(detailed.rows).toEqual([{ n: 1 }]);
    expect(detailed.diagnostics).toMatchObject({
      unavailableReason: null,
      rawRowCount: 3,
      parsedRowCount: 1,
      truncatedByMaxRows: true,
    });

    expect(parser.parseResultSetTyped(resultSet, {
      maxRows: 1,
      skipHeaderRow: false,
    })).toEqual([{ n: 1 }]);
  });

  it('should yield typed rows from parseResultSetTypedIter', () => {
    const parser = new AthenaQueryResultParser();
    expect([...parser.parseResultSetTypedIter(firstPage())]).toEqual([
      { n: 7, amount: '1.50', raw: 'text' },
    ]);
  });

  it('should return an empty typed result when the ResultSet is undefined', () => {
    const parser = new AthenaQueryResultParser();
    expect(parser.parseResultSetTyped(undefined)).toEqual([]);
    expect(parser.parseResultSetTypedDetailed(undefined).diagnostics.unavailableReason)
      .toBe('result-set-undefined');
    expect([...parser.parseResultSetTypedIter(undefined)]).toEqual([]);
  });

  it('should throw from typed parses when unavailableResultBehavior is throw', () => {
    const parser = new AthenaQueryResultParser();
    const options = { unavailableResultBehavior: 'throw' as const };
    expect(() => parser.parseResultSetTyped(undefined, options)).toThrow(
      'ResultSet is undefined; cannot parse rows.',
    );
    expect(() => parser.parseResultSetTypedDetailed(undefined, options)).toThrow(
      'ResultSet is undefined; cannot parse rows.',
    );
    expect(() => [...parser.parseResultSetTypedIter(undefined, options)]).toThrow(
      'ResultSet is undefined; cannot parse rows.',
    );
  });

  it('should throw AthenaQueryResultParserUnparseableValueError when a cell does not match its type', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeTypedResultSet(
      [{ name: 'n', type: 'integer' }],
      [['nope']],
    );
    expect(() => parser.parseResultSetTyped(resultSet, {
      unparseableValueBehavior: 'throw',
      skipHeaderRow: false,
    })).toThrow(AthenaQueryResultParserUnparseableValueError);
  });

  it('should pass timeZone and dateValue through to conversion', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeTypedResultSet(
      [
        { name: 'created_at', type: 'timestamp' },
        { name: 'birth_date', type: 'date' },
      ],
      [['2026-01-01 00:00:00.000', '2026-01-01']],
    );
    const [row] = parser.parseResultSetTyped(resultSet, {
      timeZone: 'Asia/Tokyo',
      dateValue: 'instant',
      skipHeaderRow: false,
    });
    expect(row.created_at).toBeInstanceOf(Date);
    expect(row.birth_date).toBeInstanceOf(Date);
    if (row.created_at instanceof Date) {
      expect(row.created_at.toISOString()).toBe('2025-12-31T15:00:00.000Z');
    }
    if (row.birth_date instanceof Date) {
      expect(row.birth_date.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    }
  });

  it('should map typed rows and drop nulls', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeTypedResultSet(
      [{ name: 'n', type: 'integer' }],
      [['1'], ['2']],
    );
    const rowParser: TypedRowParser<number> = (row: TypedParsedRow) => {
      if (typeof row.n !== 'number' || row.n === 2) return null;
      return row.n;
    };
    expect(parser.parseResultSetTypedWith(resultSet, rowParser, {
      skipHeaderRow: false,
    })).toEqual([1]);
  });

  it('should parse one ResultSet from the typed Once helpers', () => {
    const resultSet = firstPage();
    expect(AthenaQueryResultParser.parseResultSetTypedOnce(resultSet)).toEqual([
      { n: 7, amount: '1.50', raw: 'text' },
    ]);
    expect(AthenaQueryResultParser.parseResultSetTypedOnce(resultSet)).toEqual([
      { n: 7, amount: '1.50', raw: 'text' },
    ]);

    const detailed = AthenaQueryResultParser.parseResultSetTypedDetailedOnce(resultSet);
    expect(detailed.rows).toEqual([{ n: 7, amount: '1.50', raw: 'text' }]);
    expect(detailed.diagnostics.parsedRowCount).toBe(1);
    expect(detailed.diagnostics.truncatedByMaxRows).toBe(false);

    expect([...AthenaQueryResultParser.parseResultSetTypedIterOnce(resultSet)]).toEqual([
      { n: 7, amount: '1.50', raw: 'text' },
    ]);

    const rowParser: TypedRowParser<number> = (row) => (
      typeof row.n === 'number' ? row.n : null
    );
    expect(AthenaQueryResultParser.parseResultSetTypedWithOnce(resultSet, rowParser)).toEqual([7]);
  });
});
