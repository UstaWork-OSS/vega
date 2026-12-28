import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteLegacyOrderRefs, readOrderRefs, writeOrderRefs } from '@/lib/order-refs';
import { vegaClient } from '@/lib/vega-client';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

let localStorage = memoryStorage();
let sessionStorage = memoryStorage();

beforeEach(() => {
  localStorage = memoryStorage();
  sessionStorage = memoryStorage();
  vi.stubGlobal('window', { localStorage, sessionStorage });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('order references', () => {
  it('are kept for the browser session only, per table', () => {
    const ref = { id: 7, token: randomUUID() };
    writeOrderRefs('T01', [ref]);
    expect(readOrderRefs('T01')).toEqual([ref]);
    expect(readOrderRefs('T02')).toEqual([]);
    expect(readOrderRefs(null)).toEqual([]);
    expect(sessionStorage.length).toBe(1);
    expect(localStorage.length).toBe(0);
  });

  it('leave nothing behind once the last one is removed', () => {
    writeOrderRefs('T01', [{ id: 7, token: randomUUID() }]);
    writeOrderRefs('T01', []);
    expect(sessionStorage.length).toBe(0);
  });

  it('ignore stored values that are not references', () => {
    writeOrderRefs('T01', [{ id: 7, token: randomUUID() }]);
    const key = sessionStorage.key(0) ?? '';
    sessionStorage.setItem(key, '[null, {"id": 1}]');
    expect(readOrderRefs('T01')).toEqual([]);
    sessionStorage.setItem(key, 'not json');
    expect(readOrderRefs('T01')).toEqual([]);
  });

  it('of earlier versions are deleted, and nothing else is', () => {
    localStorage.setItem('vega_orders_T01', '[]');
    localStorage.setItem('vega_cart_T01', '[]');
    localStorage.setItem('vega_orders_T02', '[]');
    deleteLegacyOrderRefs();
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem('vega_cart_T01')).toBe('[]');
  });
});

describe('vegaClient', () => {
  function stubFetch() {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({}));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('sends the tracking token as a header and never in the address', async () => {
    const fetchMock = stubFetch();
    const token = randomUUID();
    await vegaClient.getOrder(7, token);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/orders/7');
    expect(new Headers(init?.headers).get('X-Order-Token')).toBe(token);
  });

  it('sends only the kitchen board cursors that are set', async () => {
    const fetchMock = stubFetch();
    await vegaClient.getKdsBoard();
    await vegaClient.getKdsBoard({ ordersAfter: 12, callsAfter: null, recentAfter: 3 });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/kds/orders',
      '/api/kds/orders?ordersAfter=12&recentAfter=3',
    ]);
  });
});
