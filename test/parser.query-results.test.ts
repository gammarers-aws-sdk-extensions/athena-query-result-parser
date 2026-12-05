import {
  AthenaClient,
  GetQueryResultsCommand,
  QueryResultType,
  type GetQueryResultsCommandInput,
  type GetQueryResultsCommandOutput,
  type ResultSet,
} from '@aws-sdk/client-athena';
import {
  AthenaGetQueryResultsClient,
  AthenaQueryResultParser,
  AthenaQueryResultParserInvalidMaxRowsError,
  AthenaQueryResultParserMaxRowsExceededError,
  type ParsedRow,
} from '../src';

const METADATA_PRESENT = 'present';
const METADATA_ABSENT = 'absent';

type ResultSetMetadataPresence = typeof METADATA_PRESENT | typeof METADATA_ABSENT;

const makeResultSet = (
  columnNames: string[],
  rows: string[][],
  metadata: ResultSetMetadataPresence = METADATA_PRESENT,
): ResultSet => {
  const result: ResultSet = {
    Rows: rows.map((values) => ({
      Data: values.map((value) => ({ VarCharValue: value })),
    })),
  };
  if (metadata === METADATA_ABSENT) {
    return result;
  }
  return {
    ...result,
    ResultSetMetadata: {
      ColumnInfo: columnNames.map((Name) => ({ Name, Type: 'varchar' })),
    },
  };
};

type StoredPage = {
  resultSet?: ResultSet;
  nextToken?: string;
};

const createClient = (pages: StoredPage[]): {
  client: AthenaGetQueryResultsClient;
  inputs: GetQueryResultsCommandInput[];
} => {
  const inputs: GetQueryResultsCommandInput[] = [];
  const client: AthenaGetQueryResultsClient = {
    async send(command: GetQueryResultsCommand): Promise<GetQueryResultsCommandOutput> {
      inputs.push(command.input);
      const page = pages[inputs.length - 1];
      return {
        $metadata: {},
        ResultSet: page?.resultSet,
        NextToken: page?.nextToken,
      };
    },
  };
  return { client, inputs };
};

const collect = async (
  rows: AsyncGenerator<ParsedRow, void, undefined>,
): Promise<ParsedRow[]> => {
  const collected: ParsedRow[] = [];
  for await (const row of rows) {
    collected.push(row);
  }
  return collected;
};

describe('parseQueryResultsIter', () => {
  const firstPage = makeResultSet(
    ['id', 'name'],
    [
      ['id', 'name'],
      ['1', 'Alice'],
    ],
  );
  const secondPage = makeResultSet(
    ['id', 'name'],
    [['id', 'name']],
    METADATA_ABSENT,
  );

  it('should accept an AthenaClient', () => {
    const client = new AthenaClient({});
    const accepted: AthenaGetQueryResultsClient = client;
    expect(typeof accepted.send).toBe('function');
    client.destroy();
  });

  it('should skip the header on the first page and keep a header-like row on the next page', async () => {
    const parser = new AthenaQueryResultParser({ reusePolicy: 'fresh-each-parse' });
    const { client, inputs } = createClient([
      { resultSet: firstPage, nextToken: 'page-2' },
      { resultSet: secondPage },
    ]);

    const rows = await collect(parser.parseQueryResultsIter(client, {
      QueryExecutionId: 'query-1',
      MaxResults: 2,
      QueryResultType: QueryResultType.DATA_ROWS,
    }));

    expect(rows).toEqual([
      { id: '1', name: 'Alice' },
      { id: 'id', name: 'name' },
    ]);
    expect(inputs).toEqual([
      {
        QueryExecutionId: 'query-1',
        NextToken: undefined,
        MaxResults: 2,
        QueryResultType: 'DATA_ROWS',
      },
      {
        QueryExecutionId: 'query-1',
        NextToken: 'page-2',
        MaxResults: 2,
        QueryResultType: 'DATA_ROWS',
      },
    ]);
    expect(parser.getHeaders()).toEqual(['id', 'name']);
  });

  it('should stop before the next page when cumulative maxRows is reached', async () => {
    const parser = new AthenaQueryResultParser();
    const { client, inputs } = createClient([
      {
        resultSet: makeResultSet(['id'], [['id'], ['1'], ['2']]),
        nextToken: 'page-2',
      },
      {
        resultSet: makeResultSet(['id'], [['3'], ['4']], METADATA_ABSENT),
        nextToken: 'page-3',
      },
      {
        resultSet: makeResultSet(['id'], [['5']], METADATA_ABSENT),
      },
    ]);

    const rows = await collect(parser.parseQueryResultsIter(client, {
      QueryExecutionId: 'query-2',
    }, { maxRows: 3 }));

    expect(rows).toEqual([{ id: '1' }, { id: '2' }, { id: '3' }]);
    expect(inputs).toHaveLength(2);
  });

  it('should not request another page when the first page fills maxRows', async () => {
    const parser = new AthenaQueryResultParser();
    const { client, inputs } = createClient([
      {
        resultSet: makeResultSet(['id'], [['1'], ['2']]),
        nextToken: 'page-2',
      },
      {
        resultSet: makeResultSet(['id'], [['3']], METADATA_ABSENT),
      },
    ]);

    const rows = await collect(parser.parseQueryResultsIter(client, {
      QueryExecutionId: 'query-3',
    }, { maxRows: 2, skipHeaderRow: false }));

    expect(rows).toEqual([{ id: '1' }, { id: '2' }]);
    expect(inputs).toHaveLength(1);
  });

  it('should throw before yielding the page that crosses maxRows', async () => {
    const parser = new AthenaQueryResultParser();
    const { client, inputs } = createClient([
      {
        resultSet: makeResultSet(['id'], [['id'], ['1']]),
        nextToken: 'page-2',
      },
      {
        resultSet: makeResultSet(['id'], [['2'], ['3']], METADATA_ABSENT),
        nextToken: 'page-3',
      },
    ]);
    const rows: ParsedRow[] = [];

    await expect(async () => {
      for await (const row of parser.parseQueryResultsIter(client, {
        QueryExecutionId: 'query-4',
      }, { maxRows: 2, maxRowsExceededBehavior: 'throw' })) {
        rows.push(row);
      }
    }).rejects.toMatchObject({
      name: 'AthenaQueryResultParserMaxRowsExceededError',
      actual: 3,
      maxRows: 2,
    });

    expect(rows).toEqual([{ id: '1' }]);
    expect(inputs).toHaveLength(2);

    const fresh = new AthenaQueryResultParser({ reusePolicy: 'fresh-each-parse' });
    const held = createClient([
      { resultSet: makeResultSet(['id'], [['1'], ['2']]) },
    ]);
    await expect(collect(fresh.parseQueryResultsIter(held.client, {
      QueryExecutionId: 'query-4b',
    }, {
      maxRows: 1,
      maxRowsExceededBehavior: 'throw',
      skipHeaderRow: false,
    }))).rejects.toBeInstanceOf(AthenaQueryResultParserMaxRowsExceededError);
    expect(fresh.parseResultSet(makeResultSet(['n'], [['n'], ['9']]))).toEqual([{ n: '9' }]);
  });

  it('should throw AthenaQueryResultParserMaxRowsExceededError from the iterator', async () => {
    const parser = new AthenaQueryResultParser();
    const { client } = createClient([
      { resultSet: makeResultSet(['id'], [['1'], ['2']]) },
    ]);

    await expect(collect(parser.parseQueryResultsIter(client, {
      QueryExecutionId: 'query-5',
    }, {
      maxRows: 1,
      maxRowsExceededBehavior: 'throw',
      skipHeaderRow: false,
    }))).rejects.toBeInstanceOf(AthenaQueryResultParserMaxRowsExceededError);
  });

  it('should reject invalid maxRows before sending GetQueryResults', async () => {
    const parser = new AthenaQueryResultParser();
    const { client, inputs } = createClient([
      { resultSet: makeResultSet(['id'], [['1']]) },
    ]);

    await expect(collect(parser.parseQueryResultsIter(client, {
      QueryExecutionId: 'query-6',
    }, { maxRows: -1 }))).rejects.toBeInstanceOf(AthenaQueryResultParserInvalidMaxRowsError);
    expect(inputs).toHaveLength(0);
  });

  it('should throw when a page is unavailable and unavailableResultBehavior is throw', async () => {
    const parser = new AthenaQueryResultParser();
    const { client, inputs } = createClient([
      { nextToken: 'page-2' },
      { resultSet: makeResultSet(['id'], [['1']]) },
    ]);

    await expect(collect(parser.parseQueryResultsIter(client, {
      QueryExecutionId: 'query-7',
    }, { unavailableResultBehavior: 'throw' }))).rejects.toThrow(
      'ResultSet is undefined; cannot parse rows.',
    );
    expect(inputs).toHaveLength(1);
  });

  it('should read one execution from parseQueryResultsIterOnce', async () => {
    const { client } = createClient([
      {
        resultSet: makeResultSet(['id'], [['id'], ['1']]),
        nextToken: 'page-2',
      },
      {
        resultSet: makeResultSet(['id'], [['2']], METADATA_ABSENT),
      },
    ]);

    const rows = await collect(AthenaQueryResultParser.parseQueryResultsIterOnce(client, {
      QueryExecutionId: 'query-8',
    }));

    expect(rows).toEqual([{ id: '1' }, { id: '2' }]);
  });
});
