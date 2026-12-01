import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { type StockItemInventoryFilter, useStockItem, useStockItemTransactions } from '../../stock-items.resource';
import {
  fetchBinCardTransactions,
  fetchPrintTransactions,
  fetchStockBalance,
  partyUuidForLocation,
  PRINT_MAX_ROWS,
  PRINT_PAGE_SIZE,
  parseTypedDate,
  toTransactionPeriod,
  useStockItemsTransactions,
  withRunningBalance,
} from './transactions.resource';
import { openmrsFetch } from '@openmrs/esm-framework';
import { toQueryParams } from '../../../core/api/api';
import { useParties } from '../../../stock-lookups/stock-lookups.resource';
import Transactions from './transactions.component';

// Every text goes through t: shown as « t:key », an English literal shows as itself (#638)
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, _default?: string, options?: Record<string, unknown>) =>
      `t:${key}` +
      (options
        ? Object.entries(options)
            .filter(([name]) => name !== 'interpolation')
            .map(([name, value]) => `|${name}=${value}`)
            .join('')
        : ''),
  }),
}));
vi.mock('../../stock-items.resource', () => ({
  useStockItemTransactions: vi.fn(),
  useStockItem: vi.fn(),
}));
vi.mock('../../../stock-lookups/stock-lookups.resource', () => ({
  useParties: vi.fn(),
  useStockTagLocations: () => ({ stockLocations: [] }),
}));
vi.mock('../../../core/components/table/table.component', () => ({
  default: ({ columns, data, children }) => (
    <>
      {children?.()}
      <table>
        <tbody>
          <tr>
            {columns.map((column) => (
              <th key={column.key}>{column.header}</th>
            ))}
          </tr>
          {data.map((row) => (
            <tr key={row.id}>
              {columns.map((column) => (
                <td key={column.key}>{typeof row[column.key] === 'string' ? row[column.key] : null}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  ),
}));
// The print button's props, to print from the tab as the button would
const printAction = vi.hoisted(() => ({ props: null as null | { getPrintRows: () => Promise<{ rows: Array<any> }> } }));
vi.mock('./printout/transactions-print-action.component', () => ({
  default: (props) => {
    printAction.props = props;
    return null;
  },
}));
vi.mock('./transaction-filters/transaction-locations-filter.component', () => ({ default: () => null }));
vi.mock('../../../stock-operations/stock-operation-reference.component', () => ({ default: () => null }));

const transaction = {
  uuid: 'tx-1',
  dateCreated: new Date(2026, 10, 13),
  partyName: 'Box 1',
  quantity: 7,
  packagingUomName: 'Comprimé',
  packagingUomFactor: 1,
  stockOperationTypeName: 'Stock Issue',
  stockOperationStatus: 'COMPLETED',
  isPatientTransaction: false,
};

const parties = [
  { uuid: 'party-a', locationUuid: 'loc-a', name: 'Pharmacy' },
  { uuid: 'party-b', locationUuid: 'loc-b', name: 'Store' },
];

const mockResources = (transactions = [transaction]) => {
  vi.mocked(useParties).mockReturnValue({
    items: { results: parties },
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useParties>);
  vi.mocked(useStockItemTransactions).mockReturnValue({
    items: { results: transactions, totalCount: transactions.length },
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useStockItemTransactions>);
  vi.mocked(useStockItem).mockReturnValue({ item: { dispensingUnitName: 'Comprimé' } } as unknown as ReturnType<
    typeof useStockItem
  >);
};

describe('Stock item transactions', () => {
  it('translates the column headers', () => {
    mockResources();
    const { result } = renderHook(() => useStockItemsTransactions({ stockItemUuid: 'item-uuid' }));

    for (const headers of [result.current.tableHeaders, result.current.binCardHeaders]) {
      expect(headers.every(({ header }) => header.startsWith('t:'))).toBe(true);
    }
  });

  it('translates quantities, statuses and patient dispenses', () => {
    mockResources([transaction, { ...transaction, uuid: 'tx-2', quantity: -3, isPatientTransaction: true }]);
    render(<Transactions stockItemUuid="item-uuid" />);

    expect(screen.getByText('t:transactionQuantity|quantity=7|unit=Comprimé|factor=1')).toBeInTheDocument();
    expect(screen.getByText('t:transactionQuantity|quantity=3|unit=Comprimé|factor=1')).toBeInTheDocument();
    expect(screen.getAllByText('t:completed')).toHaveLength(2);
    expect(screen.getByText('t:patientDispense')).toBeInTheDocument();
    expect(screen.queryByText(/ of 1/)).not.toBeInTheDocument();
  });

  it('bounds a period to whole local days, end day included', () => {
    const { dateMin, dateMax } = toTransactionPeriod(new Date(2026, 10, 24, 15, 30), new Date(2026, 10, 24, 9));
    expect(new Date(dateMin)).toEqual(new Date(2026, 10, 24, 0, 0, 0, 0));
    expect(new Date(dateMax)).toEqual(new Date(2026, 10, 24, 23, 59, 59, 999));
    expect(toTransactionPeriod(null, undefined)).toEqual({ dateMin: null, dateMax: null });
    expect(toTransactionPeriod(new Date(2026, 10, 24), null).dateMax).toBeNull();
  });

  it('sends the period to the server, back on page 1, and drops it when cleared', () => {
    mockResources();
    const { result } = renderHook(() => useStockItemsTransactions({ stockItemUuid: 'item-uuid' }));
    const lastFilter = () => vi.mocked(useStockItemTransactions).mock.calls.at(-1)[0] as StockItemInventoryFilter;

    act(() => result.current.setCurrentPage(3));
    expect(lastFilter().startIndex).toBe(2);

    act(() => result.current.setPeriod(new Date(2026, 10, 24), new Date(2026, 10, 25)));
    expect(lastFilter().startIndex).toBe(0);
    expect(new Date(lastFilter().dateMin)).toEqual(new Date(2026, 10, 24));
    expect(new Date(lastFilter().dateMax)).toEqual(new Date(2026, 10, 25, 23, 59, 59, 999));
    act(() => result.current.setCurrentPage(2));
    act(() => result.current.setLocationUuid('loc-a'));
    expect(lastFilter().startIndex).toBe(0);
    expect(lastFilter().partyUuid).toBe('party-a');
    expect(lastFilter().dateMin).not.toBeNull();

    act(() => result.current.setPeriod(null, null));
    expect(lastFilter().dateMin).toBeNull();
    expect(lastFilter().dateMax).toBeNull();
  });

  it('filters by the location party: the transactions endpoint ignores locationUuid', () => {
    expect(partyUuidForLocation(parties as never, 'loc-b')).toBe('party-b');
    // No party for the location: nothing matches, never the unfiltered list
    expect(partyUuidForLocation(parties as never, 'loc-x')).toBe('loc-x');

    mockResources();
    const { result } = renderHook(() => useStockItemsTransactions({ stockItemUuid: 'item-uuid' }));
    const lastFilter = () => vi.mocked(useStockItemTransactions).mock.calls.at(-1)[0] as StockItemInventoryFilter;

    act(() => result.current.setLocationUuid('loc-b'));
    expect(lastFilter().partyUuid).toBe('party-b');
    expect(lastFilter().locationUuid).toBeUndefined();
    // « All locations » removes the filter
    act(() => result.current.setLocationUuid(''));
    expect(lastFilter().partyUuid).toBeUndefined();
    expect(lastFilter().locationUuid).toBeUndefined();
  });

  it('refetches with the new page size, from page 1, keeping location and period', () => {
    mockResources();
    const { result } = renderHook(() => useStockItemsTransactions({ stockItemUuid: 'item-uuid' }));
    const lastFilter = () => vi.mocked(useStockItemTransactions).mock.calls.at(-1)[0] as StockItemInventoryFilter;

    act(() => result.current.setLocationUuid('loc-a'));
    act(() => result.current.setPeriod(new Date(2026, 10, 24), null));
    act(() => result.current.setCurrentPage(3));
    act(() => result.current.setPageSize(50));

    expect(result.current.currentPage).toBe(1);
    expect(result.current.currentPageSize).toBe(50);
    expect(lastFilter().limit).toBe(50);
    expect(lastFilter().startIndex).toBe(0);
    expect(lastFilter().partyUuid).toBe('party-a');
    expect(lastFilter().dateMin).not.toBeNull();
  });

  it('prints with the stock item, location and both ends of the period, in pages of at most 100', async () => {
    const pageOf = (n: number) => Array.from({ length: n }, () => transaction);
    vi.mocked(openmrsFetch)
      .mockResolvedValueOnce({ data: { results: pageOf(100), totalCount: 230 } } as never)
      .mockResolvedValueOnce({ data: { results: pageOf(100) } } as never)
      .mockResolvedValueOnce({ data: { results: pageOf(30) } } as never);
    mockResources();
    const { result } = renderHook(() => useStockItemsTransactions({ stockItemUuid: 'item-uuid' }));
    act(() => result.current.setLocationUuid('loc-b'));
    act(() => result.current.setPeriod(new Date(2026, 10, 24), new Date(2026, 10, 25)));
    act(() => result.current.setCurrentPage(3));

    const { rows, truncated } = await fetchPrintTransactions(result.current.transactionFilter);
    expect(rows).toHaveLength(230);
    expect(truncated).toBe(false);
    const urls = vi
      .mocked(openmrsFetch)
      .mock.calls.slice(-3)
      .map((call) => call[0] as string);
    expect(urls).toHaveLength(3);
    urls.forEach((url) => {
      expect(url).toContain(`limit=${PRINT_PAGE_SIZE}`);
      expect(url).toContain('partyUuid=party-b');
      expect(url).toContain('stockItemUuid=item-uuid');
      expect(url).toContain('dateMin=');
      expect(url).toContain('dateMax=');
    });
    // The first page has no startIndex (0 is left out) and asks the total; the next pages are 1 and 2
    expect(urls[0]).not.toMatch(/startIndex=/);
    expect(urls[0]).toContain('totalCount=true');
    expect(urls[1]).toContain('startIndex=1');
    expect(urls[2]).toContain('startIndex=2');
    expect(urls[1]).toContain('totalCount=false');
  });

  it('stops at a short page, and cuts a very long list at the cap', async () => {
    vi.mocked(openmrsFetch).mockReset();
    vi.mocked(openmrsFetch).mockResolvedValueOnce({ data: { results: [transaction, transaction] } } as never);
    expect((await fetchPrintTransactions({})).rows).toHaveLength(2);
    expect(openmrsFetch).toHaveBeenCalledTimes(1);

    vi.mocked(openmrsFetch).mockReset();
    vi.mocked(openmrsFetch).mockResolvedValue({
      data: { results: Array.from({ length: PRINT_PAGE_SIZE }, () => transaction), totalCount: 99999 },
    } as never);
    const capped = await fetchPrintTransactions({});
    expect(capped.rows).toHaveLength(PRINT_MAX_ROWS);
    expect(capped.truncated).toBe(true);
    expect(openmrsFetch).toHaveBeenCalledTimes(PRINT_MAX_ROWS / PRINT_PAGE_SIZE);
    vi.mocked(openmrsFetch).mock.calls.forEach((call) => expect(call[0]).not.toMatch(/limit=(?!100(&|$))/));
  });

  it('sends dateMax with dateMin when both days are set, and drops each when cleared', () => {
    mockResources();
    const { result } = renderHook(() => useStockItemsTransactions({ stockItemUuid: 'item-uuid' }));
    const lastFilter = () => vi.mocked(useStockItemTransactions).mock.calls.at(-1)[0] as StockItemInventoryFilter;
    act(() => result.current.setPeriod(new Date(2026, 10, 24), new Date(2026, 10, 24)));
    expect(toQueryParams(lastFilter())).toMatch(/dateMin=.*dateMax=/);
    act(() => result.current.setPeriod(null, new Date(2026, 10, 24)));
    expect(lastFilter().dateMin).toBeNull();
    expect(lastFilter().dateMax).not.toBeNull();
  });

  it('reads a typed day as DD/MM/YYYY', () => {
    expect(parseTypedDate('24/11/2026')).toEqual(new Date(2026, 10, 24));
    expect(parseTypedDate(' 4/1/2026 ')).toEqual(new Date(2026, 0, 4));
    expect(parseTypedDate('')).toBeNull();
    expect(parseTypedDate('31/02/2026')).toBeNull();
    expect(parseTypedDate('24/11')).toBeNull();
  });

  describe('start and end dates (#997)', () => {
    const november = { from: new Date(2026, 10, 1), to: new Date(2026, 10, 30) };
    const lastFilter = () => vi.mocked(useStockItemTransactions).mock.calls.at(-1)[0] as StockItemInventoryFilter;
    const startBox = () => screen.getByLabelText<HTMLInputElement>('t:startDate');
    const endBox = () => screen.getByLabelText<HTMLInputElement>('t:endDate');
    // Each picker has its own calendar, the start one first
    const calendarDay = (picker: 'start' | 'end', label: string) =>
      screen.getAllByLabelText(label)[picker === 'start' ? 0 : 1];

    it('opens on the period given, each box with its own day', () => {
      mockResources();
      render(<Transactions stockItemUuid="item-uuid" defaultPeriod={november} />);
      expect(startBox().value).toBe('01/11/2026');
      expect(endBox().value).toBe('30/11/2026');
      // Two calendars: one per box, not one range
      expect(screen.getAllByLabelText('November 10, 2026')).toHaveLength(2);
    });

    it('keeps the end date when a start day is picked in the calendar, and the reverse', () => {
      mockResources();
      render(<Transactions stockItemUuid="item-uuid" defaultPeriod={november} />);

      fireEvent.click(startBox());
      fireEvent.click(calendarDay('start', 'November 10, 2026'));
      expect(startBox().value).toBe('10/11/2026');
      expect(endBox().value).toBe('30/11/2026');
      expect(new Date(lastFilter().dateMin)).toEqual(new Date(2026, 10, 10));
      expect(new Date(lastFilter().dateMax)).toEqual(new Date(2026, 10, 30, 23, 59, 59, 999));

      fireEvent.click(endBox());
      fireEvent.click(calendarDay('end', 'November 20, 2026'));
      expect(startBox().value).toBe('10/11/2026');
      expect(endBox().value).toBe('20/11/2026');
      expect(new Date(lastFilter().dateMin)).toEqual(new Date(2026, 10, 10));
      expect(new Date(lastFilter().dateMax)).toEqual(new Date(2026, 10, 20, 23, 59, 59, 999));
    });

    it('keeps the other date when a day is typed in one box', () => {
      mockResources();
      render(<Transactions stockItemUuid="item-uuid" defaultPeriod={november} />);

      fireEvent.change(startBox(), { target: { value: '05/11/2026' } });
      fireEvent.blur(startBox());
      expect(endBox().value).toBe('30/11/2026');
      expect(new Date(lastFilter().dateMin)).toEqual(new Date(2026, 10, 5));
      expect(new Date(lastFilter().dateMax)).toEqual(new Date(2026, 10, 30, 23, 59, 59, 999));

      fireEvent.change(endBox(), { target: { value: '15/11/2026' } });
      fireEvent.blur(endBox());
      expect(startBox().value).toBe('05/11/2026');
      expect(new Date(lastFilter().dateMin)).toEqual(new Date(2026, 10, 5));
      expect(new Date(lastFilter().dateMax)).toEqual(new Date(2026, 10, 15, 23, 59, 59, 999));

      // Emptying one box drops only its own end of the period
      fireEvent.change(startBox(), { target: { value: '' } });
      fireEvent.blur(startBox());
      expect(endBox().value).toBe('15/11/2026');
      expect(lastFilter().dateMin).toBeNull();
      expect(lastFilter().dateMax).not.toBeNull();
    });
  });

  describe('bin card balance (#945)', () => {
    const movement = (uuid: string, day: number, quantity: number, packagingUomFactor: number | string = 1) => ({
      ...transaction,
      uuid,
      dateCreated: new Date(2026, 10, day, 10),
      quantity,
      packagingUomFactor,
    });
    // As the server lists them: newest first
    const newestFirst = [movement('c', 15, -2, 10), movement('b', 14, -30), movement('a', 13, 100)];

    it('gives each movement the stock after it, oldest first, from the stock before the period', () => {
      const rows = withRunningBalance(newestFirst, { opening: 40 });
      expect(rows.map((row) => row.uuid)).toEqual(['a', 'b', 'c']);
      // A box of 10 counts 10 dispensing units
      expect(rows.map((row) => row.balance)).toEqual([140, 110, 90]);
    });

    it('runs back from the stock at the end when only the newest movements were collected', () => {
      expect(withRunningBalance(newestFirst, { closing: 90 }).map((row) => row.balance)).toEqual([140, 110, 90]);
    });

    it('keeps the server order for movements of the same instant, and decimal factors exact', () => {
      const sameInstant = [movement('out', 13, -1, '0.1'), movement('in', 13, 3, '0.1')];
      const rows = withRunningBalance(sameInstant, { opening: 0 });
      expect(rows.map((row) => row.uuid)).toEqual(['in', 'out']);
      expect(rows.map((row) => row.balance)).toEqual([0.3, 0.2]);
    });

    it('asks the stock just before the period, at the printed location, expired batches included', async () => {
      vi.mocked(openmrsFetch).mockReset();
      vi.mocked(openmrsFetch)
        .mockResolvedValueOnce({ data: { results: newestFirst, totalCount: 3 } } as never)
        // What the server answers to v=default: the rows' fields and the total
        .mockResolvedValueOnce({ data: { results: [{ quantity: 40 }], total: 40.0 } } as never);
      const dateMin = new Date(2026, 10, 13).toISOString();
      const filter = { stockItemUuid: 'item-uuid', partyUuid: 'party-b', dateMin, dateMax: null };

      const { rows, truncated } = await fetchBinCardTransactions(filter);
      expect(truncated).toBe(false);
      expect(rows.map((row) => row.balance)).toEqual([140, 110, 90]);

      const url = new URL(vi.mocked(openmrsFetch).mock.calls[1][0] as string, 'http://x');
      expect(url.pathname).toMatch(/\/stockmanagement\/stockiteminventory$/);
      expect(url.searchParams.get('stockItemUuid')).toBe('item-uuid');
      expect(url.searchParams.get('partyUuid')).toBe('party-b');
      expect(url.searchParams.get('excludeExpired')).toBe('false');
      expect(url.searchParams.get('groupBy')).toBe('StockItemOnly');
      // Without a representation the rows come back empty (#945 on UAT)
      expect(url.searchParams.get('v')).toBe('default');
      // The server counts movements created at or before `date`: the last millisecond before the period
      expect(new Date(url.searchParams.get('date')).getTime()).toBe(new Date(dateMin).getTime() - 1);
    });

    it('reads the stock from the total when the rows carry no quantity (the answer seen on UAT)', async () => {
      vi.mocked(openmrsFetch).mockReset();
      vi.mocked(openmrsFetch)
        .mockResolvedValueOnce({ data: { results: newestFirst, totalCount: 3 } } as never)
        .mockResolvedValueOnce({ data: { results: [{}], total: 132.0 } } as never);
      const dateMin = new Date(2026, 10, 1).toISOString();
      const { rows } = await fetchBinCardTransactions({ stockItemUuid: 'item-uuid', dateMin });
      expect(rows.map((row) => row.balance)).toEqual([232, 202, 182]);

      // An older module answers `total` as a list: the rows' quantities then
      vi.mocked(openmrsFetch).mockReset();
      vi.mocked(openmrsFetch).mockResolvedValueOnce({
        data: { results: [{ quantity: 100 }, { quantity: 32 }], total: null },
      } as never);
      expect(await fetchStockBalance({ stockItemUuid: 'item-uuid' }, dateMin)).toBe(132);
    });

    it('starts from nothing without a start date, and sums every location when none is chosen', async () => {
      vi.mocked(openmrsFetch).mockReset();
      vi.mocked(openmrsFetch).mockResolvedValueOnce({ data: { results: newestFirst, totalCount: 3 } } as never);
      const { rows } = await fetchBinCardTransactions({ stockItemUuid: 'item-uuid' });
      expect(rows.map((row) => row.balance)).toEqual([100, 70, 50]);
      expect(openmrsFetch).toHaveBeenCalledTimes(1);

      vi.mocked(openmrsFetch).mockReset();
      vi.mocked(openmrsFetch).mockResolvedValueOnce({ data: { results: [{ quantity: 4 }], total: 4.0 } } as never);
      expect(await fetchStockBalance({ stockItemUuid: 'item-uuid' }, null)).toBe(4);
      const url = vi.mocked(openmrsFetch).mock.calls[0][0] as string;
      expect(url).not.toMatch(/partyUuid=|locationUuid=|date=/);
    });

    it('runs a list cut at the cap back from the stock at the end of the period', async () => {
      vi.mocked(openmrsFetch).mockReset();
      vi.mocked(openmrsFetch).mockImplementation(async (url: string) =>
        url.includes('stockiteminventory')
          ? ({ data: { results: [{}], total: 500.0 } } as never)
          : ({
              data: {
                results: Array.from({ length: PRINT_PAGE_SIZE }, (_, i) => movement(`m${i}`, 13, -1)),
                totalCount: 99999,
              },
            } as never),
      );
      const dateMax = new Date(2026, 10, 30, 23, 59, 59, 999).toISOString();
      const { rows, truncated } = await fetchBinCardTransactions({ stockItemUuid: 'item-uuid', dateMax });
      expect(truncated).toBe(true);
      expect(rows.at(-1).balance).toBe(500);
      expect(rows[0].balance).toBe(500 + PRINT_MAX_ROWS - 1);
      const inventoryUrl = vi
        .mocked(openmrsFetch)
        .mock.calls.map((call) => call[0] as string)
        .find((url) => url.includes('stockiteminventory'));
      expect(new URL(inventoryUrl, 'http://x').searchParams.get('date')).toBe(dateMax);
      vi.mocked(openmrsFetch).mockReset();
    });

    it('prints each balance in the dispensing unit, not the movement packaging unit', async () => {
      mockResources([{ ...transaction, packagingUomName: 'Boîte', packagingUomFactor: 10 }]);
      render(<Transactions stockItemUuid="item-uuid" />);
      vi.mocked(openmrsFetch).mockReset();
      vi.mocked(openmrsFetch).mockResolvedValueOnce({
        data: { results: [{ ...transaction, quantity: 2, packagingUomName: 'Boîte', packagingUomFactor: 10 }] },
      } as never);

      const { rows } = await printAction.props.getPrintRows();
      expect(rows.map((row) => row.balance)).toEqual(['20 Comprimé']);
      expect(rows[0].totalin).toBe('20');
      // The on-screen list carries no balance: it is not the stock after each movement
      expect(screen.queryByText(/Comprimé$/)).not.toBeInTheDocument();
    });
  });
});
