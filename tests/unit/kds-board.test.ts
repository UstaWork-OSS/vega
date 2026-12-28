import { describe, expect, it, vi } from 'vitest';
import type { KdsBoardResponse, OrderDto, OrderStatus, WaiterCallDto, WaiterCallStatus } from '@/lib/contract';
import {
  FIRST_PAGES,
  loadBoardView,
  mergeCall,
  mergeOrder,
  pagesAfter,
  pagesBefore,
  type BoardView,
} from '@/lib/kds-board';
import { ApiClientError, type KdsBoardCursors } from '@/lib/vega-client';

const AT = '2026-01-01T12:00:00.000Z';

function order(id: number, status: OrderStatus): OrderDto {
  return {
    id,
    orderNumber: `VG-${id}`,
    tableCode: 'T01',
    tableLabelEn: 'Table 1',
    tableLabelTr: 'Masa 1',
    status,
    totalKurus: 100,
    notes: '',
    createdAt: AT,
    updatedAt: AT,
    items: [],
  };
}

function call(id: number, status: WaiterCallStatus): WaiterCallDto {
  return {
    id,
    tableCode: 'T01',
    tableLabelEn: 'Table 1',
    tableLabelTr: 'Masa 1',
    kind: 'waiter',
    status,
    note: '',
    createdAt: AT,
    resolvedAt: null,
  };
}

function board(over: Partial<KdsBoardResponse> = {}): KdsBoardResponse {
  return {
    orders: [order(5, 'ready'), order(6, 'pending')],
    waiterCalls: [call(1, 'open'), call(2, 'open')],
    recentOrders: [order(9, 'served'), order(4, 'cancelled')],
    pages: {
      orders: { nextCursor: 6, total: 12 },
      waiterCalls: { nextCursor: null, total: 2 },
      recentOrders: { nextCursor: null, total: 2 },
    },
    ...over,
  };
}

const view: BoardView = { board: board(), pages: FIRST_PAGES };
const ids = (list: Array<{ id: number }>) => list.map((entry) => entry.id);

describe('changes on the kitchen board', () => {
  it('keeps an order that is still active in its place', () => {
    const next = mergeOrder(view, order(6, 'preparing')).board;
    expect(next.orders.map((o) => o.status)).toEqual(['ready', 'preparing']);
    expect(next.pages).toEqual(view.board.pages);
  });

  it.each(['served', 'cancelled'] as const)('moves a %s order into the history', (status) => {
    const next = mergeOrder(view, order(5, status)).board;
    expect(ids(next.orders)).toEqual([6]);
    expect(ids(next.recentOrders)).toEqual([9, 5, 4]);
    expect(next.pages.orders.total).toBe(11);
    expect(next.pages.recentOrders.total).toBe(3);
  });

  it('only counts a finished order that belongs to another history page', () => {
    const later = mergeOrder({ ...view, pages: { ...FIRST_PAGES, recentOrders: [20] } }, order(5, 'served'));
    expect(ids(later.board.recentOrders)).toEqual([9, 4]);
    expect(later.board.pages.recentOrders.total).toBe(3);
  });

  it('drops a resolved call and keeps an acknowledged one', () => {
    const resolved = mergeCall(view, call(1, 'resolved')).board;
    expect(ids(resolved.waiterCalls)).toEqual([2]);
    expect(resolved.pages.waiterCalls.total).toBe(1);
    const acknowledged = mergeCall(view, call(1, 'acknowledged')).board;
    expect(acknowledged.waiterCalls[0].status).toBe('acknowledged');
    expect(acknowledged.pages.waiterCalls.total).toBe(2);
  });
});

describe('kitchen board pages', () => {
  it('goes forward with the cursor of the list and back again', () => {
    const next = pagesAfter(view, 'orders');
    expect(next).toEqual({ ...FIRST_PAGES, orders: [6] });
    expect(pagesBefore({ ...view, pages: next }, 'orders')).toEqual(FIRST_PAGES);
    expect(pagesAfter(view, 'waiterCalls')).toEqual(FIRST_PAGES);
  });

  it('refreshes the page that is shown', async () => {
    const fetchBoard = vi.fn<(cursors: KdsBoardCursors) => Promise<KdsBoardResponse>>(async () => board());
    const pages = { orders: [6, 14], waiterCalls: [], recentOrders: [3] };
    expect((await loadBoardView(pages, fetchBoard)).pages).toEqual(pages);
    expect(fetchBoard).toHaveBeenCalledTimes(1);
    expect(fetchBoard.mock.calls[0][0]).toMatchObject({ ordersAfter: 14, recentAfter: 3 });
  });

  it('returns an emptied later page to the first and leaves the other lists', async () => {
    const fetchBoard = vi.fn(async (cursors: KdsBoardCursors) =>
      cursors.ordersAfter ? board({ orders: [] }) : board(),
    );
    const loaded = await loadBoardView({ orders: [6], waiterCalls: [], recentOrders: [3] }, fetchBoard);
    expect(loaded.pages).toEqual({ orders: [], waiterCalls: [], recentOrders: [3] });
    expect(ids(loaded.board.orders)).toEqual([5, 6]);
  });

  it('starts over when the server refuses a cursor, and reports other failures', async () => {
    const refuse = async (cursors: KdsBoardCursors) => {
      if (cursors.ordersAfter) throw new ApiClientError('', 400, 'INVALID_CURSOR');
      return board();
    };
    expect((await loadBoardView({ ...FIRST_PAGES, orders: [6] }, refuse)).pages).toEqual(FIRST_PAGES);
    const failure = new ApiClientError('', 500);
    await expect(loadBoardView(FIRST_PAGES, () => Promise.reject(failure))).rejects.toBe(failure);
  });
});
