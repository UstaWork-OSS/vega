import type { KdsBoardResponse, OrderDto, WaiterCallDto } from '@/lib/contract';
import { ApiClientError, type KdsBoardCursors } from '@/lib/vega-client';

export type BoardList = keyof KdsBoardResponse['pages'];

/** The cursors that led to the shown page of each list; none on the first page. */
export type BoardPages = Readonly<Record<BoardList, readonly number[]>>;

export interface BoardView {
  board: KdsBoardResponse;
  pages: BoardPages;
}

export const FIRST_PAGES: BoardPages = { orders: [], waiterCalls: [], recentOrders: [] };

const LISTS: readonly BoardList[] = ['orders', 'waiterCalls', 'recentOrders'];

function cursorsOf(pages: BoardPages): KdsBoardCursors {
  return {
    ordersAfter: pages.orders.at(-1),
    callsAfter: pages.waiterCalls.at(-1),
    recentAfter: pages.recentOrders.at(-1),
  };
}

export function pagesAfter(view: BoardView, list: BoardList): BoardPages {
  const cursor = view.board.pages[list].nextCursor;
  return cursor === null ? view.pages : { ...view.pages, [list]: [...view.pages[list], cursor] };
}

export function pagesBefore(view: BoardView, list: BoardList): BoardPages {
  return { ...view.pages, [list]: view.pages[list].slice(0, -1) };
}

/** Loads the given pages; a later page that has emptied gives way to the first. */
export async function loadBoardView(
  pages: BoardPages,
  fetchBoard: (cursors: KdsBoardCursors) => Promise<KdsBoardResponse>,
): Promise<BoardView> {
  let board: KdsBoardResponse;
  try {
    board = await fetchBoard(cursorsOf(pages));
  } catch (err) {
    const onFirstPages = LISTS.every((list) => pages[list].length === 0);
    if (onFirstPages || !(err instanceof ApiClientError) || err.code !== 'INVALID_CURSOR') throw err;
    return { board: await fetchBoard({}), pages: FIRST_PAGES };
  }
  const emptied = LISTS.filter((list) => pages[list].length > 0 && board[list].length === 0);
  if (emptied.length === 0) return { board, pages };
  const settled = { ...pages };
  for (const list of emptied) settled[list] = [];
  return { board: await fetchBoard(cursorsOf(settled)), pages: settled };
}

/** Puts a changed order into active work or, once finished, into the history. */
export function mergeOrder(view: BoardView, order: OrderDto): BoardView {
  const { board, pages } = view;
  if (!board.orders.some((o) => o.id === order.id)) return view;
  if (order.status !== 'served' && order.status !== 'cancelled') {
    return {
      pages,
      board: { ...board, orders: board.orders.map((o) => (o.id === order.id ? order : o)) },
    };
  }

  const history = board.recentOrders.filter((o) => o.id !== order.id);
  const oldest = history.at(-1);
  // The history is sorted by id: an older order can belong to a later page.
  const onShownPage =
    pages.recentOrders.length === 0 &&
    (board.pages.recentOrders.nextCursor === null || (oldest !== undefined && order.id > oldest.id));
  return {
    pages,
    board: {
      ...board,
      orders: board.orders.filter((o) => o.id !== order.id),
      recentOrders: onShownPage ? [...history, order].sort((a, b) => b.id - a.id) : history,
      pages: {
        ...board.pages,
        orders: { ...board.pages.orders, total: Math.max(0, board.pages.orders.total - 1) },
        recentOrders: { ...board.pages.recentOrders, total: board.pages.recentOrders.total + 1 },
      },
    },
  };
}

/** Updates a changed call; a resolved one leaves the board. */
export function mergeCall(view: BoardView, call: WaiterCallDto): BoardView {
  const { board, pages } = view;
  if (!board.waiterCalls.some((c) => c.id === call.id)) return view;
  if (call.status !== 'resolved') {
    return {
      pages,
      board: { ...board, waiterCalls: board.waiterCalls.map((c) => (c.id === call.id ? call : c)) },
    };
  }
  const info = board.pages.waiterCalls;
  return {
    pages,
    board: {
      ...board,
      waiterCalls: board.waiterCalls.filter((c) => c.id !== call.id),
      pages: { ...board.pages, waiterCalls: { ...info, total: Math.max(0, info.total - 1) } },
    },
  };
}
