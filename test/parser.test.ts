import type { Row, ColumnInfo, ResultSet } from '@aws-sdk/client-athena';
import { AthenaQueryResultValueConverter } from 'athena-query-result-value-converter';
import {
  AthenaQueryResultParserColumnCountMismatchError,
  AthenaQueryResultParserDuplicateColumnNameError,
  AthenaQueryResultParserHeaderRowMismatchError,
  AthenaQueryResultParserInvalidMaxRowsError,
  AthenaQueryResultParserMaxRowsExceededError,
  AthenaQueryResultParser,
  AthenaQueryResultParserError,
  AthenaQueryResultParserUnavailableResultError,
  AthenaQueryResultParserArgumentError,
  AthenaQueryResultParserUnparseableValueError,
  headersFromMeta,
  rowToObject,
  isHeaderRow,
  EXTRA_COLUMNS_KEY,
  rowToTypedObject,
  toNumber,
  toBoolean,
  toDate,
  type ParsedRow,
} from '../src';

const makeColumnInfo = (names: string[]): ColumnInfo[] =>
  names.map((Name) => ({ Name, Type: 'varchar' }));

const makeColumnInfoWithTypes = (
  cols: { name: string; type: string; precision?: number; scale?: number }[],
): ColumnInfo[] => cols.map(({ name, type, precision, scale }) => ({
  Name: name,
  Type: type,
  Precision: precision,
  Scale: scale,
}));

const makeRow = (values: (string | null)[]): Row => ({
  Data: values.map((v) => (v != null ? { VarCharValue: v } : {})),
});

const makeResultSet = (columnNames: string[], rows: (string | null)[][]): ResultSet => {
  const columnInfo = makeColumnInfo(columnNames);
  return {
    ResultSetMetadata: { ColumnInfo: columnInfo },
    Rows: rows.map((r) => makeRow(r)),
  };
};

const makeResultSetWithTypes = (
  cols: { name: string; type: string }[],
  rows: (string | null)[][],
): ResultSet => {
  const columnInfo = makeColumnInfoWithTypes(cols);
  return {
    ResultSetMetadata: { ColumnInfo: columnInfo },
    Rows: rows.map((r) => makeRow(r)),
  };
};

describe('error hierarchy', () => {
  it('should throw AthenaQueryResultParserDuplicateColumnNameError with code and duplicates', () => {
    const columnInfo = makeColumnInfo(['a', 'a', 'b', 'b']);
    expect(() => headersFromMeta(columnInfo)).toThrow(AthenaQueryResultParserDuplicateColumnNameError);
    try {
      headersFromMeta(columnInfo);
    } catch (error) {
      expect(error).toBeInstanceOf(AthenaQueryResultParserError);
      expect(error).toMatchObject({
        code: 'duplicate-column-name',
        duplicates: ['a', 'b'],
      });
    }
  });

  it('should throw AthenaQueryResultParserColumnCountMismatchError with code and counts', () => {
    const row = makeRow(['a']);
    const headers = ['h1', 'h2'];
    expect(() =>
      rowToObject(row, headers, { columnCountMismatchBehavior: 'throw', rowIndex: 2 }),
    ).toThrow(AthenaQueryResultParserColumnCountMismatchError);
    try {
      rowToObject(row, headers, { columnCountMismatchBehavior: 'throw', rowIndex: 2 });
    } catch (error) {
      expect(error).toMatchObject({
        code: 'column-count-mismatch',
        expected: 2,
        actual: 1,
        rowIndex: 2,
      });
    }
  });

  it('should throw AthenaQueryResultParserUnavailableResultError with code and reason', () => {
    const parser = new AthenaQueryResultParser();
    expect(() =>
      parser.parseResultSet(undefined, { unavailableResultBehavior: 'throw' }),
    ).toThrow(AthenaQueryResultParserUnavailableResultError);
    try {
      parser.parseResultSet(undefined, { unavailableResultBehavior: 'throw' });
    } catch (error) {
      expect(error).toMatchObject({
        code: 'unavailable-result',
        reason: 'result-set-undefined',
      });
    }
  });

  it('should throw AthenaQueryResultParserHeaderRowMismatchError with code', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], [['1'], ['2']]);
    expect(() => parser.parseResultSet(resultSet, { skipHeaderRow: true })).toThrow(
      AthenaQueryResultParserHeaderRowMismatchError,
    );
    try {
      parser.parseResultSet(resultSet, { skipHeaderRow: true });
    } catch (error) {
      expect(error).toMatchObject({ code: 'header-row-mismatch' });
    }
  });

  it('should throw AthenaQueryResultParserInvalidMaxRowsError with code and maxRows', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], [['1']]);
    expect(() =>
      parser.parseResultSet(resultSet, { maxRows: -1, skipHeaderRow: false }),
    ).toThrow(AthenaQueryResultParserInvalidMaxRowsError);
    try {
      parser.parseResultSet(resultSet, { maxRows: -1, skipHeaderRow: false });
    } catch (error) {
      expect(error).toMatchObject({
        code: 'invalid-max-rows',
        maxRows: -1,
      });
    }
  });

  it('should throw AthenaQueryResultParserUnparseableValueError with code and cell details', () => {
    const row = makeRow(['not-a-number']);
    const headers = ['n'];
    const columnInfo = makeColumnInfoWithTypes([{ name: 'n', type: 'bigint' }]);
    const options = { unparseableValueBehavior: 'throw' as const, rowIndex: 4 };
    expect(() => rowToTypedObject(row, headers, columnInfo, options)).toThrow(
      AthenaQueryResultParserUnparseableValueError,
    );
    try {
      rowToTypedObject(row, headers, columnInfo, options);
    } catch (error) {
      expect(error).toBeInstanceOf(AthenaQueryResultParserError);
      expect(error).toMatchObject({
        code: 'unparseable-value',
        columnName: 'n',
        columnType: 'bigint',
        value: 'not-a-number',
        rowIndex: 4,
      });
    }

    const withoutType = new AthenaQueryResultParserUnparseableValueError('n', undefined, 'x');
    expect(withoutType.message).toBe('Unparseable value for column "n": "x"');
    expect(withoutType.columnType).toBeUndefined();
  });

  it('should throw AthenaQueryResultParserMaxRowsExceededError with code and counts', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], [['1'], ['2'], ['3']]);
    expect(() =>
      parser.parseResultSet(resultSet, {
        maxRows: 2,
        maxRowsExceededBehavior: 'throw',
        skipHeaderRow: false,
      }),
    ).toThrow(AthenaQueryResultParserMaxRowsExceededError);
    try {
      parser.parseResultSet(resultSet, {
        maxRows: 2,
        maxRowsExceededBehavior: 'throw',
        skipHeaderRow: false,
      });
    } catch (error) {
      expect(error).toMatchObject({
        code: 'max-rows-exceeded',
        actual: 3,
        maxRows: 2,
      });
    }
  });
});

describe('value conversion utilities', () => {
  it('toNumber should return null for null/empty/unparseable values', () => {
    expect(toNumber(null)).toBeNull();
    expect(toNumber('')).toBeNull();
    expect(toNumber('   ')).toBeNull();
    expect(toNumber('not-a-number')).toBeNull();
  });

  it('toNumber should parse finite numbers', () => {
    expect(toNumber('0')).toBe(0);
    expect(toNumber('  1.25 ')).toBe(1.25);
    expect(toNumber('-10')).toBe(-10);
  });

  it('toNumber should accept Athena Infinity and NaN spellings', () => {
    expect(toNumber('Infinity')).toBe(Number.POSITIVE_INFINITY);
    expect(toNumber('-Infinity')).toBe(Number.NEGATIVE_INFINITY);
    expect(Object.is(toNumber('NaN'), Number.NaN)).toBe(true);
    expect(toNumber('+Infinity')).toBeNull();
    expect(toNumber('infinity')).toBeNull();
  });

  it('toBoolean should return null for null/empty/unrecognized values', () => {
    expect(toBoolean(null)).toBeNull();
    expect(toBoolean('')).toBeNull();
    expect(toBoolean('   ')).toBeNull();
    expect(toBoolean('yes')).toBeNull();
    expect(toBoolean('1')).toBeNull();
  });

  it('toBoolean should parse true/false (case-insensitive)', () => {
    expect(toBoolean('true')).toBe(true);
    expect(toBoolean('TRUE')).toBe(true);
    expect(toBoolean(' false ')).toBe(false);
  });

  it('toDate should return null for null/empty/unparseable values', () => {
    expect(toDate(null)).toBeNull();
    expect(toDate('')).toBeNull();
    expect(toDate('   ')).toBeNull();
    expect(toDate('not-a-date')).toBeNull();
  });

  it('toDate should parse Athena timestamp literals', () => {
    const d = toDate('2026-01-01 00:00:00.000');
    expect(d).not.toBeNull();
    expect(d!.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('toDate should apply a named zone suffix', () => {
    const d = toDate('2026-01-01 00:00:00.000 America/Los_Angeles');
    expect(d).not.toBeNull();
    expect(d!.toISOString()).toBe('2026-01-01T08:00:00.000Z');
  });

  it('toDate should return null for ISO T/Z text', () => {
    expect(toDate('2026-01-01T00:00:00.000Z')).toBeNull();
  });

  it('toDate should throw AthenaQueryResultParserArgumentError for an unusable time zone', () => {
    expect(() => toDate('2026-01-01 00:00:00.000', { timeZone: 'Not/AZone' }))
      .toThrow(AthenaQueryResultParserArgumentError);
  });

  it('should rethrow an unexpected converter failure', () => {
    const unexpected = new Error('converter failed');
    const convert = jest.spyOn(AthenaQueryResultValueConverter, 'convert').mockImplementation(() => {
      throw unexpected;
    });
    const row = makeRow(['1']);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'n', type: 'integer' }]);

    try {
      expect(() => rowToTypedObject(row, ['n'], columnInfo)).toThrow(unexpected);
    } finally {
      convert.mockRestore();
    }
  });
});

describe('headersFromMeta', () => {
  it('should return header array from ColumnInfo', () => {
    const columnInfo = makeColumnInfo(['a', 'b', 'c']);
    expect(headersFromMeta(columnInfo)).toEqual(['a', 'b', 'c']);
  });

  it('should fall back to col_0, col_1, ... when Name is missing', () => {
    const columnInfo: ColumnInfo[] = [
      { Name: undefined, Type: undefined },
      { Name: undefined, Type: undefined },
      { Name: undefined, Type: undefined },
    ];
    expect(headersFromMeta(columnInfo)).toEqual(['col_0', 'col_1', 'col_2']);
  });

  it('should throw by default when duplicate column names exist', () => {
    const columnInfo = makeColumnInfo(['a', 'a']);
    expect(() => headersFromMeta(columnInfo)).toThrow(
      'Duplicate column names detected',
    );
  });

  it('should suffix duplicate column names when configured', () => {
    const columnInfo = makeColumnInfo(['a', 'a', 'a']);
    expect(
      headersFromMeta(columnInfo, { duplicateColumnNames: 'suffix' }),
    ).toEqual(['a', 'a_2', 'a_3']);
  });
});

describe('rowToObject', () => {
  it('should return key-value object from Row and headers', () => {
    const row = makeRow(['v1', 'v2', 'v3']);
    const headers = ['x', 'y', 'z'];
    expect(rowToObject(row, headers)).toEqual({ x: 'v1', y: 'v2', z: 'v3' });
  });

  it('should convert missing cells to null', () => {
    const row = makeRow(['a', null, 'c']);
    const headers = ['h1', 'h2', 'h3'];
    expect(rowToObject(row, headers)).toEqual({ h1: 'a', h2: null, h3: 'c' });
  });

  it('should pad with null when row has fewer cells than headers (silent default)', () => {
    const row = makeRow(['a']);
    const headers = ['h1', 'h2', 'h3'];
    expect(rowToObject(row, headers)).toEqual({ h1: 'a', h2: null, h3: null });
  });

  it('should discard surplus cells when row has more cells than headers (silent default)', () => {
    const row = makeRow(['a', 'b', 'c', 'd']);
    const headers = ['h1', 'h2'];
    expect(rowToObject(row, headers)).toEqual({ h1: 'a', h2: 'b' });
  });

  it('should throw in strict mode when column counts differ', () => {
    const row = makeRow(['a']);
    const headers = ['h1', 'h2'];
    expect(() =>
      rowToObject(row, headers, { columnCountMismatchBehavior: 'throw' }),
    ).toThrow('Column count mismatch: expected 2 column(s) but row has 1');
  });

  it('should include row index in strict mode error when provided', () => {
    const row = makeRow(['a', 'b', 'c']);
    const headers = ['h1', 'h2'];
    expect(() =>
      rowToObject(row, headers, {
        columnCountMismatchBehavior: 'throw',
        rowIndex: 3,
      }),
    ).toThrow('Column count mismatch at row index 3: expected 2 column(s) but row has 3');
  });

  it('should warn in warn mode when column counts differ', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const row = makeRow(['a']);
    const headers = ['h1', 'h2'];
    expect(
      rowToObject(row, headers, { columnCountMismatchBehavior: 'warn' }),
    ).toEqual({ h1: 'a', h2: null });
    expect(warnSpy).toHaveBeenCalledWith(
      'Column count mismatch: expected 2 column(s) but row has 1',
    );
    warnSpy.mockRestore();
  });

  it('should store surplus cells under __extra in extra mode', () => {
    const row = makeRow(['a', 'b', 'c', 'd']);
    const headers = ['h1', 'h2'];
    expect(
      rowToObject(row, headers, { columnCountMismatchBehavior: 'extra' }),
    ).toEqual({ h1: 'a', h2: 'b', [EXTRA_COLUMNS_KEY]: ['c', 'd'] });
  });

  it('should not add __extra when row length matches headers in extra mode', () => {
    const row = makeRow(['a', 'b']);
    const headers = ['h1', 'h2'];
    expect(
      rowToObject(row, headers, { columnCountMismatchBehavior: 'extra' }),
    ).toEqual({ h1: 'a', h2: 'b' });
  });
});

describe('rowToTypedObject', () => {
  it('should convert values from ColumnInfo without rounding bigint or decimal', () => {
    const row = makeRow([
      '1',
      '9223372036854775807',
      '1.50',
      '1.25',
      'true',
      '2026-01-01 00:00:00.000',
      'Alice',
    ]);
    const headers = ['id', 'user_id', 'amount', 'score', 'is_active', 'created_at', 'name'];
    const columnInfo = makeColumnInfoWithTypes([
      { name: 'id', type: 'integer' },
      { name: 'user_id', type: 'bigint' },
      { name: 'amount', type: 'decimal', precision: 10, scale: 2 },
      { name: 'score', type: 'double' },
      { name: 'is_active', type: 'boolean' },
      { name: 'created_at', type: 'timestamp' },
      { name: 'name', type: 'varchar' },
    ]);

    const obj = rowToTypedObject(row, headers, columnInfo);
    expect(obj.id).toBe(1);
    expect(obj.user_id).toBe('9223372036854775807');
    expect(obj.amount).toBe('1.50');
    expect(obj.score).toBe(1.25);
    expect(obj.is_active).toBe(true);
    expect(obj.created_at).toBeInstanceOf(Date);
    expect((obj.created_at as Date).toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(obj.name).toBe('Alice');
  });

  it.each([
    ['tinyint', '-128', -128],
    ['tinyint', '127', 127],
    ['smallint', '-32768', -32768],
    ['smallint', '32767', 32767],
    ['int', '-2147483648', -2147483648],
    ['int', '2147483647', 2147483647],
    ['integer', '42', 42],
  ] as const)('should convert %s %s to number %s', (type, raw, expected) => {
    const row = makeRow([raw]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'n', type }]);
    expect(rowToTypedObject(row, ['n'], columnInfo)).toEqual({ n: expected });
  });

  it.each([
    ['tinyint', '128'],
    ['tinyint', '-129'],
    ['smallint', '32768'],
    ['int', '2147483648'],
    ['integer', '1.5'],
    ['integer', '1e2'],
    ['int', '99999999999999999999'],
  ] as const)('should keep out-of-range %s value %s', (type, raw) => {
    const row = makeRow([raw]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'n', type }]);
    expect(rowToTypedObject(row, ['n'], columnInfo)).toEqual({ n: raw });
  });

  it.each([
    '1',
    '+1',
    '9007199254740993',
    '9223372036854775807',
    '-9223372036854775808',
  ] as const)('should preserve bigint %s as text', (raw) => {
    const row = makeRow([`  ${raw}  `]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'id', type: 'bigint' }]);
    expect(rowToTypedObject(row, ['id'], columnInfo)).toEqual({ id: raw });
  });

  it('should keep a bigint outside signed 64 bits as text by default', () => {
    const row = makeRow(['9223372036854775808']);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'id', type: 'bigint' }]);
    expect(rowToTypedObject(row, ['id'], columnInfo)).toEqual({ id: '9223372036854775808' });
  });

  it('should preserve decimal scale from ColumnInfo and from the type string', () => {
    const fromMetadata = makeColumnInfoWithTypes([
      { name: 'amount', type: 'decimal', precision: 10, scale: 2 },
    ]);
    const fromType = makeColumnInfoWithTypes([{ name: 'amount', type: 'decimal(10,2)' }]);
    const row = makeRow(['1.50']);

    expect(rowToTypedObject(row, ['amount'], fromMetadata)).toEqual({ amount: '1.50' });
    expect(rowToTypedObject(row, ['amount'], fromType)).toEqual({ amount: '1.50' });
  });

  it('should keep decimal text when the type string is not decimal(p,s)', () => {
    const row = makeRow(['1.50']);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'amount', type: 'decimal(10' }]);
    expect(rowToTypedObject(row, ['amount'], columnInfo)).toEqual({ amount: '1.50' });
  });

  it('should keep a decimal string when precision and scale are absent', () => {
    const row = makeRow(['1.50']);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'amount', type: 'decimal' }]);
    expect(rowToTypedObject(row, ['amount'], columnInfo)).toEqual({ amount: '1.50' });
  });

  it('should limit total digits when only precision is present', () => {
    const columnInfo = makeColumnInfoWithTypes([{ name: 'amount', type: 'decimal', precision: 4 }]);
    expect(rowToTypedObject(makeRow(['12.3']), ['amount'], columnInfo)).toEqual({ amount: '12.3' });
    expect(rowToTypedObject(makeRow(['1234.5']), ['amount'], columnInfo)).toEqual({ amount: '1234.5' });
  });

  it('should keep a scale-zero decimal identifier as text', () => {
    const row = makeRow(['9007199254740993']);
    const columnInfo = makeColumnInfoWithTypes([
      { name: 'id', type: 'decimal', precision: 20, scale: 0 },
    ]);
    expect(rowToTypedObject(row, ['id'], columnInfo)).toEqual({ id: '9007199254740993' });
  });

  it('should reject a decimal when precision is lower than scale', () => {
    const row = makeRow(['1.00']);
    const columnInfo = makeColumnInfoWithTypes([
      { name: 'amount', type: 'decimal', precision: 2, scale: 4 },
    ]);
    expect(rowToTypedObject(row, ['amount'], columnInfo)).toEqual({ amount: '1.00' });
  });

  it('should ignore invalid precision and scale and use decimal(p,s) on Type', () => {
    const row = makeRow(['1.50']);
    const columnInfo = makeColumnInfoWithTypes([
      { name: 'amount', type: 'decimal(10,2)', precision: -1, scale: 1.5 },
    ]);
    expect(rowToTypedObject(row, ['amount'], columnInfo)).toEqual({ amount: '1.50' });
  });

  it.each([
    ['double', 'not-a-number'],
    ['boolean', 'yes'],
    ['timestamp', 'not-a-date'],
  ] as const)('should keep unparseable %s value %s', (type, raw) => {
    const row = makeRow([raw]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'n', type }]);
    expect(rowToTypedObject(row, ['n'], columnInfo)).toEqual({ n: raw });
  });

  it('should prefer ColumnInfo precision and scale over decimal(p,s) in Type', () => {
    const row = makeRow(['1.50']);
    const columnInfo = makeColumnInfoWithTypes([
      { name: 'amount', type: 'decimal(10,2)', precision: 3, scale: 0 },
    ]);
    expect(rowToTypedObject(row, ['amount'], columnInfo)).toEqual({ amount: '1.50' });
  });

  it.each([
    ['999.99', '999.99'],
    ['1.5', '1.5'],
    ['0001.50', '0001.50'],
  ] as const)('should accept decimal %s within decimal(5,2)', (raw, expected) => {
    const row = makeRow([raw]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'amount', type: 'decimal(5,2)' }]);
    expect(rowToTypedObject(row, ['amount'], columnInfo)).toEqual({ amount: expected });
  });

  it.each([
    '1000.00',
    '1.500',
    'not-a-decimal',
  ] as const)('should keep decimal %s that exceeds decimal(5,2)', (raw) => {
    const row = makeRow([raw]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'amount', type: 'decimal(5,2)' }]);
    expect(rowToTypedObject(row, ['amount'], columnInfo)).toEqual({ amount: raw });
  });

  it('should keep a null cell as null', () => {
    const row = makeRow([null]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'id', type: 'bigint' }]);
    expect(rowToTypedObject(row, ['id'], columnInfo)).toEqual({ id: null });
  });

  it('should keep original string when unparseable (default)', () => {
    const row = makeRow(['not-a-number']);
    const headers = ['n'];
    const columnInfo = makeColumnInfoWithTypes([{ name: 'n', type: 'bigint' }]);
    expect(rowToTypedObject(row, headers, columnInfo)).toEqual({ n: 'not-a-number' });
  });

  it('should convert unparseable values to null when configured', () => {
    const row = makeRow(['not-a-number']);
    const headers = ['n'];
    const columnInfo = makeColumnInfoWithTypes([{ name: 'n', type: 'bigint' }]);
    expect(
      rowToTypedObject(row, headers, columnInfo, { unparseableValueBehavior: 'null' }),
    ).toEqual({ n: null });
  });

  it('should throw AthenaQueryResultParserUnparseableValueError when configured', () => {
    const row = makeRow(['not-a-number']);
    const headers = ['n'];
    const columnInfo = makeColumnInfoWithTypes([{ name: 'n', type: 'integer' }]);
    expect(() =>
      rowToTypedObject(row, headers, columnInfo, { unparseableValueBehavior: 'throw' }),
    ).toThrow(
      'Unparseable value for column "n" (integer): "not-a-number"',
    );
  });

  it('should parse a json cell', () => {
    const row = makeRow(['{"a":1}', '[1,true,null]', 'null']);
    const columnInfo = makeColumnInfoWithTypes([
      { name: 'obj', type: 'json' },
      { name: 'list', type: 'json' },
      { name: 'empty', type: 'json' },
    ]);
    expect(rowToTypedObject(row, ['obj', 'list', 'empty'], columnInfo)).toEqual({
      obj: { a: 1 },
      list: [1, true, null],
      empty: null,
    });
  });

  it('should keep json text that is not JSON', () => {
    const row = makeRow(['{']);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'payload', type: 'json' }]);
    expect(rowToTypedObject(row, ['payload'], columnInfo)).toEqual({ payload: '{' });
  });

  it('should keep array, map, row, and struct display text', () => {
    const row = makeRow(['[1]', '{k=1}', '{name=Ada}', '{name=Ada}']);
    const columnInfo = makeColumnInfoWithTypes([
      { name: 'items', type: 'array(integer)' },
      { name: 'attrs', type: 'map(varchar,integer)' },
      { name: 'person', type: 'row(name varchar)' },
      { name: 'legacy', type: 'struct<name:varchar>' },
    ]);
    expect(rowToTypedObject(row, ['items', 'attrs', 'person', 'legacy'], columnInfo)).toEqual({
      items: '[1]',
      attrs: '{k=1}',
      person: '{name=Ada}',
      legacy: '{name=Ada}',
    });
  });

  it.each([
    ['double', 'Infinity', Number.POSITIVE_INFINITY],
    ['double', '-Infinity', Number.NEGATIVE_INFINITY],
    ['double', '+Infinity', Number.POSITIVE_INFINITY],
    ['float', '  Infinity  ', Number.POSITIVE_INFINITY],
    ['real', 'NaN', Number.NaN],
  ] as const)('should convert non-finite %s %s to a number', (type, raw, expected) => {
    const row = makeRow([raw]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'n', type }]);
    const converted = rowToTypedObject(row, ['n'], columnInfo, {
      unparseableValueBehavior: 'throw',
    }).n;
    expect(typeof converted).toBe('number');
    expect(Object.is(converted, expected)).toBe(true);
  });

  it.each([
    ['double', 'nan'],
    ['double', 'infinity'],
    ['integer', 'Infinity'],
    ['varchar', 'NaN'],
  ] as const)('should keep %s value %s that is not an Athena non-finite literal', (type, raw) => {
    const row = makeRow([raw]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'n', type }]);
    expect(rowToTypedObject(row, ['n'], columnInfo)).toEqual({ n: raw });
  });

  it.each([
    ['timestamp with time zone', '2026-01-01 00:00:00.000 America/Los_Angeles', new Date('2026-01-01T08:00:00.000Z')],
    ['time', '12:34:56.789', '12:34:56.789'],
    ['date', '2026-01-01', '2026-01-01'],
    ['timestamp(6)', '2026-01-01 00:00:00.123456', '2026-01-01 00:00:00.123456'],
    ['timestamp(6)', '2026-01-01 00:00:00.123', '2026-01-01 00:00:00.123'],
    ['timestamp(6) with time zone', '2026-01-01 00:00:00.123456 America/Los_Angeles', '2026-01-01 00:00:00.123456 America/Los_Angeles'],
  ] as const)('should convert %s literal %s with an explicit temporal parser', (type, raw, expected) => {
    const row = makeRow([raw]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'value', type }]);
    const converted = rowToTypedObject(row, ['value'], columnInfo).value;
    if (expected instanceof Date) {
      expect(converted).toBeInstanceOf(Date);
      expect((converted as Date).toISOString()).toBe(expected.toISOString());
      return;
    }
    expect(converted).toBe(expected);
  });

  it.each([
    ['timestamp', '2026-01-01 00:00:00.000 UTC', '2026-01-01T00:00:00.000Z'],
    ['timestamp', '2026-01-01 00:00:00 UTC', '2026-01-01T00:00:00.000Z'],
    ['timestamp(0)', '2026-01-01 00:00:00.000', '2026-01-01T00:00:00.000Z'],
    ['timestamp', '2026-01-01', '2026-01-01T00:00:00.000Z'],
  ] as const)('should convert timestamp %s value %s when toDate can read it', (type, raw, iso) => {
    const row = makeRow([raw]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'created_at', type }]);
    const converted = rowToTypedObject(row, ['created_at'], columnInfo, {
      unparseableValueBehavior: 'throw',
    }).created_at;
    expect(converted).toBeInstanceOf(Date);
    expect((converted as Date).toISOString()).toBe(iso);
  });

  it('should let a zone suffix win over the session time zone', () => {
    const row = makeRow(['2026-01-01 00:00:00.000 UTC']);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'created_at', type: 'timestamp' }]);
    const converted = rowToTypedObject(row, ['created_at'], columnInfo, {
      timeZone: 'Asia/Tokyo',
    }).created_at;
    expect((converted as Date).toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('should interpret an extra zero fraction in the session time zone', () => {
    const row = makeRow(['2026-01-01 00:00:00.0']);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'created_at', type: 'timestamp(0)' }]);
    const converted = rowToTypedObject(row, ['created_at'], columnInfo, {
      timeZone: 'Asia/Tokyo',
      unparseableValueBehavior: 'null',
    }).created_at;
    expect((converted as Date).toISOString()).toBe('2025-12-31T15:00:00.000Z');
  });

  it.each([
    ['timestamp with time zone', '2026-01-01 00:00:00.000+00:00'],
    ['date', '2026-01-01 00:00:00.000'],
    ['time', '12:34:56.1234'],
    ['timestamp(6)', '2026-01-01 00:00:00.1234567'],
  ] as const)('should keep %s value %s that toDate cannot represent', (type, raw) => {
    const row = makeRow([raw]);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'value', type }]);
    expect(rowToTypedObject(row, ['value'], columnInfo)).toEqual({ value: raw });
  });

  it('should interpret a zone-less timestamp in the given time zone', () => {
    const row = makeRow(['2026-01-01 00:00:00.000']);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'created_at', type: 'timestamp' }]);
    const converted = rowToTypedObject(row, ['created_at'], columnInfo, {
      timeZone: 'Asia/Tokyo',
    }).created_at;
    expect(converted).toBeInstanceOf(Date);
    expect((converted as Date).toISOString()).toBe('2025-12-31T15:00:00.000Z');
  });

  it('should return a UTC-midnight Date when dateValue is instant', () => {
    const row = makeRow(['2026-01-01']);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'birth_date', type: 'date' }]);
    const converted = rowToTypedObject(row, ['birth_date'], columnInfo, {
      dateValue: 'instant',
    }).birth_date;
    expect(converted).toBeInstanceOf(Date);
    expect((converted as Date).toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('should throw the parser unparseable error for a timestamp(6) that is not a literal', () => {
    const row = makeRow(['not-a-timestamp']);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'created_at', type: 'timestamp(6)' }]);
    expect(() => rowToTypedObject(row, ['created_at'], columnInfo, {
      unparseableValueBehavior: 'throw',
      rowIndex: 2,
    })).toThrow(
      'Unparseable value at row index 2 for column "created_at" (timestamp(6)): "not-a-timestamp"',
    );
  });

  it('should throw AthenaQueryResultParserArgumentError for an unusable time zone', () => {
    const row = makeRow(['2026-01-01 00:00:00.000']);
    const columnInfo = makeColumnInfoWithTypes([{ name: 'created_at', type: 'timestamp' }]);
    expect(() => rowToTypedObject(row, ['created_at'], columnInfo, {
      timeZone: 'Not/AZone',
    })).toThrow(AthenaQueryResultParserArgumentError);
    try {
      rowToTypedObject(row, ['created_at'], columnInfo, { timeZone: 'Not/AZone' });
    } catch (error) {
      expect(error).toBeInstanceOf(AthenaQueryResultParserError);
      expect(error).toMatchObject({ code: 'argument' });
    }
  });

  it('should store surplus cells under __extra in extra mode', () => {
    const row = makeRow(['1', 'Alice', 'surplus1', 'surplus2']);
    const headers = ['id', 'name'];
    const columnInfo = makeColumnInfoWithTypes([
      { name: 'id', type: 'integer' },
      { name: 'name', type: 'varchar' },
    ]);
    expect(
      rowToTypedObject(row, headers, columnInfo, { columnCountMismatchBehavior: 'extra' }),
    ).toEqual({ id: 1, name: 'Alice', [EXTRA_COLUMNS_KEY]: ['surplus1', 'surplus2'] });
  });
});

describe('isHeaderRow', () => {
  it('should return true when row matches headers', () => {
    const headers = ['a', 'b', 'c'];
    const row = makeRow(['a', 'b', 'c']);
    expect(isHeaderRow(row, headers)).toBe(true);
  });

  it('should return false when row does not match headers', () => {
    const headers = ['a', 'b', 'c'];
    const row = makeRow(['x', 'y', 'z']);
    expect(isHeaderRow(row, headers)).toBe(false);
  });

  it('should return false for empty row', () => {
    const headers = ['a'];
    const row = makeRow([]);
    expect(isHeaderRow(row, headers)).toBe(false);
  });
});
describe('instance', () => {
  it('should return null from getHeaders before initHeaders', () => {
    const parser = new AthenaQueryResultParser();
    expect(parser.getHeaders()).toBeNull();
  });

  it('should set headers via initHeaders and return them via getHeaders', () => {
    const parser = new AthenaQueryResultParser();
    const columnInfo = makeColumnInfo(['id', 'name']);
    parser.initHeaders(columnInfo);
    expect(parser.getHeaders()).toEqual(['id', 'name']);
  });

  it('should convert ResultSet to ParsedRow array with parseResultSet', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id', 'name'],
      [
        ['id', 'name'], // header row (skipped)
        ['1', 'Alice'],
        ['2', 'Bob'],
      ],
    );
    const rows = parser.parseResultSet(resultSet);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ id: '1', name: 'Alice' });
    expect(rows[1]).toEqual({ id: '2', name: 'Bob' });
  });

  it('should record auto header-row decision', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id', 'name'],
      [
        ['id', 'name'], // header row (skipped)
        ['1', 'Alice'],
      ],
    );
    parser.parseResultSet(resultSet);
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'auto',
      skipped: true,
      strategy: 'exact',
      reason: 'exact-match',
    });
  });

  it('should record disabled decision when skipHeaderRow is false', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], [['id']]);
    parser.parseResultSet(resultSet, { skipHeaderRow: false });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'disabled',
      skipped: false,
      reason: 'skipHeaderRow:false',
    });
  });

  it('should record forced decision when skipHeaderRow is true', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], [['id'], ['1']]);
    parser.parseResultSet(resultSet, { skipHeaderRow: true });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'forced',
      skipped: true,
      reason: 'skipHeaderRow:true',
    });
  });

  it('should record forced decision when skipHeaderRow is true but Rows is empty', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], []);
    const rows = parser.parseResultSet(resultSet, { skipHeaderRow: true });
    expect(rows).toEqual([]);
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'forced',
      skipped: false,
      reason: 'skipHeaderRow:true',
    });
  });

  it('should throw by default when skipHeaderRow is true but first row is not a header row', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], [['1'], ['2']]);
    expect(() => parser.parseResultSet(resultSet, { skipHeaderRow: true })).toThrow(
      'skipHeaderRow:true was specified but the first row does not look like a header row',
    );
  });

  it('should keep the first row when skipHeaderRow is true and mismatch behavior is keep', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], [['1'], ['2']]);
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: true,
      forcedSkipHeaderRowMismatchBehavior: 'keep',
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ id: '1' });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'forced',
      skipped: false,
      reason: 'skipHeaderRow:true:not-header-row',
    });
  });

  it('should skip the first row when skipHeaderRow is true and mismatch behavior is skip', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], [['1'], ['2']]);
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: true,
      forcedSkipHeaderRowMismatchBehavior: 'skip',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ id: '2' });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'forced',
      skipped: true,
      reason: 'skipHeaderRow:true:not-header-row',
    });
  });

  it('should unconditionally skip the first row when skipFirstRow is true', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], [['1'], ['2']]);
    const rows = parser.parseResultSet(resultSet, { skipFirstRow: true });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ id: '2' });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'forced',
      skipped: true,
      reason: 'skipFirstRow:true',
    });
  });

  it('should record no-rows decision when ResultSet has no rows', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet: ResultSet = {
      ResultSetMetadata: { ColumnInfo: makeColumnInfo(['id']) },
      Rows: [],
    };
    parser.parseResultSet(resultSet, { skipHeaderRow: 'auto' });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'auto',
      skipped: false,
      strategy: 'exact',
      reason: 'no-rows',
    });
  });

  it('should record already-dropped decision when header was dropped previously', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id'],
      [
        ['id'], // header row (skipped)
        ['1'],
      ],
    );
    parser.parseResultSet(resultSet, { skipHeaderRow: 'auto' });
    // second call in the same parser instance: do not drop again
    parser.parseResultSet(resultSet, { skipHeaderRow: 'auto' });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'auto',
      skipped: false,
      strategy: 'exact',
      reason: 'already-dropped',
    });
  });

  it('should isolate each parse when reusePolicy is fresh-each-parse', () => {
    const parser = new AthenaQueryResultParser({
      reusePolicy: 'fresh-each-parse',
    });
    const resultSet = makeResultSet(
      ['id'],
      [
        ['id'],
        ['1'],
      ],
    );
    expect(parser.parseResultSet(resultSet)).toEqual([{ id: '1' }]);
    // Without fresh-each-parse, the second call would keep the header-like row.
    expect(parser.parseResultSet(resultSet)).toEqual([{ id: '1' }]);
    expect(parser.getReusePolicy()).toBe('fresh-each-parse');
  });

  it('should expose active query state for reset guidance', () => {
    const parser = AthenaQueryResultParser.create();
    expect(parser.hasActiveQueryState()).toBe(false);
    parser.parseResultSet(makeResultSet(['id'], [['1']]), {
      skipHeaderRow: false,
    });
    expect(parser.hasActiveQueryState()).toBe(true);
    parser.reset();
    expect(parser.hasActiveQueryState()).toBe(false);
  });

  it('should parse independently via parseResultSetOnce', () => {
    const resultSet = makeResultSet(
      ['id'],
      [
        ['id'],
        ['1'],
      ],
    );
    expect(AthenaQueryResultParser.parseResultSetOnce(resultSet)).toEqual([
      { id: '1' },
    ]);
    expect(AthenaQueryResultParser.parseResultSetOnce(resultSet)).toEqual([
      { id: '1' },
    ]);
  });

  it('should support detailed/iter/with once helpers', () => {
    const resultSet = makeResultSet(
      ['id', 'name'],
      [
        ['id', 'name'],
        ['1', 'Alice'],
      ],
    );
    const detailed = AthenaQueryResultParser.parseResultSetDetailedOnce(resultSet);
    expect(detailed.rows).toEqual([{ id: '1', name: 'Alice' }]);
    expect(detailed.diagnostics.headerRowDecision?.skipped).toBe(true);

    expect([...AthenaQueryResultParser.parseResultSetIterOnce(resultSet)]).toEqual([
      { id: '1', name: 'Alice' },
    ]);

    const mapped = AthenaQueryResultParser.parseResultSetWithOnce(
      resultSet,
      (row) => row.id,
    );
    expect(mapped).toEqual(['1']);
  });

  it('should avoid false-positive header skipping in safe strategy when all columns are varchar', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id', 'name'],
      [
        ['id', 'name'], // could be a legitimate data row
        ['1', 'Alice'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: 'auto',
      headerRowDetectionStrategy: 'safe',
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ id: 'id', name: 'name' });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'auto',
      skipped: false,
      strategy: 'safe',
      reason: 'safe:no-type-evidence',
    });
  });

  it('should not skip a +Infinity double that matches its header', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSetWithTypes(
      [{ name: '+Infinity', type: 'double' }],
      [
        ['+Infinity'],
        ['1.5'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: 'auto',
      headerRowDetectionStrategy: 'safe',
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ '+Infinity': '+Infinity' });
    expect(parser.getLastHeaderRowDecision()?.reason).toBe('safe:no-type-evidence');
  });

  it('should not skip a non-finite double that matches its header', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSetWithTypes(
      [{ name: 'Infinity', type: 'double' }],
      [
        ['Infinity'],
        ['1.5'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: 'auto',
      headerRowDetectionStrategy: 'safe',
    });
    expect(rows).toEqual([
      { Infinity: 'Infinity' },
      { Infinity: '1.5' },
    ]);
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'auto',
      skipped: false,
      strategy: 'safe',
      reason: 'safe:no-type-evidence',
    });
  });

  it('should not skip a zoned timestamp literal that matches its header', () => {
    const parser = new AthenaQueryResultParser();
    const literal = '2026-01-01 00:00:00.000 UTC';
    const resultSet = makeResultSetWithTypes(
      [{ name: literal, type: 'timestamp' }],
      [
        [literal],
        ['2026-02-01 00:00:00.000'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: 'auto',
      headerRowDetectionStrategy: 'safe',
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ [literal]: literal });
    expect(parser.getLastHeaderRowDecision()?.skipped).toBe(false);
  });

  it('should not skip in safe strategy when a json column name is not JSON', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSetWithTypes(
      [{ name: 'payload', type: 'json' }],
      [
        ['payload'],
        ['{"a":1}'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: 'auto',
      headerRowDetectionStrategy: 'safe',
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ payload: 'payload' });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'auto',
      skipped: false,
      strategy: 'safe',
      reason: 'safe:no-type-evidence',
    });
  });

  it('should not skip in safe strategy when every column is string-like', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSetWithTypes(
      [
        { name: 'label', type: 'string' },
        { name: 'code', type: 'char(2)' },
        { name: 'blob', type: 'varbinary' },
      ],
      [
        ['label', 'code', 'blob'],
        ['Ada', 'ab', '00'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: 'auto',
      headerRowDetectionStrategy: 'safe',
    });
    expect(rows).toHaveLength(2);
    expect(parser.getLastHeaderRowDecision()?.reason).toBe('safe:no-type-evidence');
  });

  it('should rethrow an unexpected converter failure during safe header detection', () => {
    const unexpected = new Error('converter failed');
    const convert = jest.spyOn(AthenaQueryResultValueConverter, 'convert').mockImplementation(() => {
      throw unexpected;
    });
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSetWithTypes(
      [{ name: 'id', type: 'bigint' }],
      [
        ['id'],
        ['1'],
      ],
    );

    try {
      expect(() => parser.parseResultSet(resultSet, {
        skipHeaderRow: 'auto',
        headerRowDetectionStrategy: 'safe',
      })).toThrow(unexpected);
    } finally {
      convert.mockRestore();
    }
  });

  it('should not skip in safe strategy when complex column types are always parseable', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSetWithTypes(
      [
        { name: 'payload', type: 'array' },
        { name: 'name', type: 'varchar' },
      ],
      [
        ['payload', 'name'],
        ['[1]', 'Alice'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: 'auto',
      headerRowDetectionStrategy: 'safe',
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ payload: 'payload', name: 'name' });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'auto',
      skipped: false,
      strategy: 'safe',
      reason: 'safe:no-type-evidence',
    });
  });

  it('should skip header row in safe strategy when type evidence exists', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSetWithTypes(
      [
        { name: 'id', type: 'bigint' },
        { name: 'name', type: 'varchar' },
      ],
      [
        ['id', 'name'], // header row
        ['1', 'Alice'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: 'auto',
      headerRowDetectionStrategy: 'safe',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ id: '1', name: 'Alice' });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'auto',
      skipped: true,
      strategy: 'safe',
      reason: 'safe:type-evidence',
    });
  });

  it('should skip header row in safe strategy for boolean type evidence', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSetWithTypes(
      [
        { name: 'is_active', type: 'boolean' },
        { name: 'name', type: 'varchar' },
      ],
      [
        ['is_active', 'name'], // header row
        ['true', 'Alice'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: 'auto',
      headerRowDetectionStrategy: 'safe',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ is_active: 'true', name: 'Alice' });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'auto',
      skipped: true,
      strategy: 'safe',
      reason: 'safe:type-evidence',
    });
  });

  it('should skip header row in safe strategy for timestamp(6) type evidence', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSetWithTypes(
      [
        { name: 'created_at', type: 'timestamp(6)' },
        { name: 'name', type: 'varchar' },
      ],
      [
        ['created_at', 'name'],
        ['2026-01-01 00:00:00.123456', 'Alice'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: 'auto',
      headerRowDetectionStrategy: 'safe',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      created_at: '2026-01-01 00:00:00.123456',
      name: 'Alice',
    });
  });

  it('should skip header row in safe strategy for timestamp type evidence', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSetWithTypes(
      [
        { name: 'created_at', type: 'timestamp' },
        { name: 'name', type: 'varchar' },
      ],
      [
        ['created_at', 'name'], // header row
        ['2026-01-01 00:00:00.000', 'Alice'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, {
      skipHeaderRow: 'auto',
      headerRowDetectionStrategy: 'safe',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ created_at: '2026-01-01 00:00:00.000', name: 'Alice' });
    expect(parser.getLastHeaderRowDecision()).toEqual({
      mode: 'auto',
      skipped: true,
      strategy: 'safe',
      reason: 'safe:type-evidence',
    });
  });

  it('should throw when ResultSet has duplicate column names by default', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['a', 'a'], [['1', '2']]);
    expect(() => parser.parseResultSet(resultSet)).toThrow(
      'Duplicate column names detected',
    );
  });

  it('should suffix duplicate columns when configured via parseResultSet options', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['a', 'a'], [['1', '2']]);
    expect(
      parser.parseResultSet(resultSet, { duplicateColumnNames: 'suffix' })[0],
    ).toEqual({ a: '1', a_2: '2' });
  });

  it('should allow duplicate columns when configured and overwrite earlier values', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['a', 'a'], [['1', '2']]);
    expect(
      parser.parseResultSet(resultSet, { duplicateColumnNames: 'allow' })[0],
    ).toEqual({ a: '2' });
  });

  it('should avoid suffix collisions when column names already contain suffix-like names', () => {
    const columnInfo = makeColumnInfo(['a', 'a', 'a_2', 'a']);
    expect(headersFromMeta(columnInfo, { duplicateColumnNames: 'suffix' })).toEqual([
      'a',
      'a_3',
      'a_2',
      'a_4',
    ]);
  });

  it('should force skip first row with skipFirstRow: true', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id', 'name'],
      [
        ['1', 'Alice'],
        ['2', 'Bob'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, { skipFirstRow: true });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ id: '2', name: 'Bob' });
  });

  it('should disable header skipping with skipHeaderRow: false', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id', 'name'],
      [
        ['id', 'name'], // header-like row
        ['1', 'Alice'],
      ],
    );
    const rows = parser.parseResultSet(resultSet, { skipHeaderRow: false });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ id: 'id', name: 'name' });
    expect(rows[1]).toEqual({ id: '1', name: 'Alice' });
  });

  it('should return empty array when parseResultSet is given undefined', () => {
    const parser = new AthenaQueryResultParser();
    expect(parser.parseResultSet(undefined)).toEqual([]);
  });

  it('should expose unavailableReason via parseResultSetDetailed for undefined ResultSet', () => {
    const parser = new AthenaQueryResultParser();
    const result = parser.parseResultSetDetailed(undefined);
    expect(result.rows).toEqual([]);
    expect(result.diagnostics).toEqual({
      unavailableReason: 'result-set-undefined',
      headerRowDecision: null,
      headers: null,
      rawRowCount: 0,
      parsedRowCount: 0,
      truncatedByMaxRows: false,
    });
  });

  it('should expose unavailableReason via parseResultSetDetailed when metadata is missing', () => {
    const parser = new AthenaQueryResultParser();
    const result = parser.parseResultSetDetailed({ Rows: [makeRow(['1'])] });
    expect(result.rows).toEqual([]);
    expect(result.diagnostics.unavailableReason).toBe('headers-unavailable');
    expect(result.diagnostics.headers).toBeNull();
    expect(result.diagnostics.parsedRowCount).toBe(0);
    expect(result.diagnostics.truncatedByMaxRows).toBe(false);
  });

  it('should report null unavailableReason for a genuine empty Rows array', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id', 'name'], []);
    const result = parser.parseResultSetDetailed(resultSet);
    expect(result.rows).toEqual([]);
    expect(result.diagnostics.unavailableReason).toBeNull();
    expect(result.diagnostics.headers).toEqual(['id', 'name']);
    expect(result.diagnostics.rawRowCount).toBe(0);
    expect(result.diagnostics.parsedRowCount).toBe(0);
    expect(result.diagnostics.truncatedByMaxRows).toBe(false);
    expect(result.diagnostics.headerRowDecision).toEqual({
      mode: 'auto',
      skipped: false,
      strategy: 'exact',
      reason: 'no-rows',
    });
  });

  it('should throw when unavailableResultBehavior is throw and ResultSet is undefined', () => {
    const parser = new AthenaQueryResultParser();
    expect(() =>
      parser.parseResultSet(undefined, { unavailableResultBehavior: 'throw' }),
    ).toThrow('ResultSet is undefined; cannot parse rows.');
  });

  it('should throw when unavailableResultBehavior is throw and headers are unavailable', () => {
    const parser = new AthenaQueryResultParser();
    expect(() =>
      parser.parseResultSet(
        { Rows: [] },
        { unavailableResultBehavior: 'throw' },
      ),
    ).toThrow(
      'Headers are unavailable: ResultSet has no ColumnInfo metadata and headers have not been initialized.',
    );
  });

  it('should not throw for genuine empty Rows when unavailableResultBehavior is throw', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], []);
    expect(
      parser.parseResultSet(resultSet, { unavailableResultBehavior: 'throw' }),
    ).toEqual([]);
  });

  it('should include header decision and counts in parseResultSetDetailed diagnostics', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id', 'name'],
      [
        ['id', 'name'],
        ['1', 'Alice'],
      ],
    );
    const result = parser.parseResultSetDetailed(resultSet);
    expect(result.rows).toEqual([{ id: '1', name: 'Alice' }]);
    expect(result.diagnostics.unavailableReason).toBeNull();
    expect(result.diagnostics.rawRowCount).toBe(2);
    expect(result.diagnostics.parsedRowCount).toBe(1);
    expect(result.diagnostics.truncatedByMaxRows).toBe(false);
    expect(result.diagnostics.headerRowDecision?.skipped).toBe(true);
  });

  it('should truncate rows when maxRows is set', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id'],
      [['1'], ['2'], ['3'], ['4']],
    );
    const result = parser.parseResultSetDetailed(resultSet, {
      maxRows: 2,
      skipHeaderRow: false,
    });
    expect(result.rows).toEqual([{ id: '1' }, { id: '2' }]);
    expect(result.diagnostics.parsedRowCount).toBe(2);
    expect(result.diagnostics.truncatedByMaxRows).toBe(true);
  });

  it('should not truncate when row count is within maxRows', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id'],
      [['1'], ['2']],
    );
    const result = parser.parseResultSetDetailed(resultSet, {
      maxRows: 10,
      skipHeaderRow: false,
    });
    expect(result.rows).toEqual([{ id: '1' }, { id: '2' }]);
    expect(result.diagnostics.parsedRowCount).toBe(2);
    expect(result.diagnostics.truncatedByMaxRows).toBe(false);
  });

  it('should throw when maxRows is exceeded and maxRowsExceededBehavior is throw', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id'],
      [['1'], ['2'], ['3']],
    );
    expect(() =>
      parser.parseResultSet(resultSet, {
        maxRows: 2,
        maxRowsExceededBehavior: 'throw',
        skipHeaderRow: false,
      }),
    ).toThrow('Parsed row count (3) exceeds maxRows (2).');
  });

  it('should reject invalid maxRows values', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(['id'], [['1']]);
    expect(() =>
      parser.parseResultSet(resultSet, { maxRows: -1, skipHeaderRow: false }),
    ).toThrow('maxRows must be a non-negative integer when specified.');
    expect(() =>
      parser.parseResultSet(resultSet, { maxRows: 1.5, skipHeaderRow: false }),
    ).toThrow('maxRows must be a non-negative integer when specified.');
  });

  it('should yield rows lazily via parseResultSetIter', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id', 'name'],
      [
        ['id', 'name'],
        ['1', 'Alice'],
        ['2', 'Bob'],
      ],
    );
    const rows = [...parser.parseResultSetIter(resultSet)];
    expect(rows).toEqual([
      { id: '1', name: 'Alice' },
      { id: '2', name: 'Bob' },
    ]);
  });

  it('should honor maxRows in parseResultSetIter', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id'],
      [['1'], ['2'], ['3']],
    );
    const rows = [
      ...parser.parseResultSetIter(resultSet, {
        maxRows: 2,
        skipHeaderRow: false,
      }),
    ];
    expect(rows).toEqual([{ id: '1' }, { id: '2' }]);
  });

  it('should yield nothing from parseResultSetIter for undefined ResultSet', () => {
    const parser = new AthenaQueryResultParser();
    expect([...parser.parseResultSetIter(undefined)]).toEqual([]);
  });

  it('should throw from parseResultSetIter when unavailableResultBehavior is throw', () => {
    const parser = new AthenaQueryResultParser();
    expect(() => [
      ...parser.parseResultSetIter(undefined, {
        unavailableResultBehavior: 'throw',
      }),
    ]).toThrow('ResultSet is undefined; cannot parse rows.');
  });

  it('should apply custom parser with parseResultSetWith and filter out nulls', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id', 'name'],
      [['1', 'Alice'], ['2', 'Bob'], ['3', '']],
    );
    type Item = { id: string; name: string };
    const rowParser = (row: ParsedRow): Item | null => {
      if (!row.name) return null;
      return { id: row.id ?? '', name: row.name };
    };
    const results = parser.parseResultSetWith(resultSet, rowParser);
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({ id: '1', name: 'Alice' });
    expect(results[1]).toEqual({ id: '2', name: 'Bob' });
  });

  it('should pass skipHeaderRow option through parseResultSetWith', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id', 'name'],
      [
        ['id', 'name'], // header-like row
        ['1', 'Alice'],
      ],
    );
    const results = parser.parseResultSetWith(
      resultSet,
      (row) => row,
      { skipHeaderRow: false },
    );
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({ id: 'id', name: 'name' });
    expect(results[1]).toEqual({ id: '1', name: 'Alice' });
  });

  it('should clear headers and state on reset', () => {
    const parser = new AthenaQueryResultParser();
    parser.initHeaders(makeColumnInfo(['a', 'b']));
    expect(parser.getHeaders()).toEqual(['a', 'b']);
    parser.reset();
    expect(parser.getHeaders()).toBeNull();
    expect(parser.getLastHeaderRowDecision()).toBeNull();
  });

  it('should throw when parseResultSet encounters a short row in strict mode', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id', 'name'],
      [['1', 'Alice'], ['2']],
    );
    expect(() =>
      parser.parseResultSet(resultSet, { columnCountMismatchBehavior: 'throw' }),
    ).toThrow('Column count mismatch at row index 1: expected 2 column(s) but row has 1');
  });

  it('should store surplus cells via parseResultSet in extra mode', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id', 'name'],
      [['1', 'Alice', 'extra1', 'extra2']],
    );
    const rows = parser.parseResultSet(resultSet, {
      columnCountMismatchBehavior: 'extra',
      skipHeaderRow: false,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      id: '1',
      name: 'Alice',
      [EXTRA_COLUMNS_KEY]: ['extra1', 'extra2'],
    });
  });

  it('should pass columnCountMismatchBehavior through parseResultSetWith', () => {
    const parser = new AthenaQueryResultParser();
    const resultSet = makeResultSet(
      ['id'],
      [['1', 'surplus']],
    );
    const results = parser.parseResultSetWith(
      resultSet,
      (row: ParsedRow) => row,
      { columnCountMismatchBehavior: 'extra', skipHeaderRow: false },
    );
    expect(results[0]).toEqual({ id: '1', [EXTRA_COLUMNS_KEY]: ['surplus'] });
  });
});
