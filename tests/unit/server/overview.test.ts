import type { Pool } from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { RESTAURANT_TIME_ZONE } from '@/lib/contract';
import { getAdminOverview } from '@/lib/server/admin';

const holder = globalThis as unknown as { appPool?: Pool };

describe('getAdminOverview', () => {
  afterEach(() => {
    delete holder.appPool;
  });

  it('counts the summary, the hours and the best sellers from the same local day start', async () => {
    const dayStart = new Date('2026-05-01T21:00:00.000Z');
    const queries: Array<{ text: string; values: unknown[] }> = [];
    holder.appPool = {
      async query(text: string, values: unknown[] = []) {
        queries.push({ text, values });
        return { rows: text.includes('AS day_start') ? [{ day_start: dayStart }] : [] };
      },
    } as unknown as Pool;

    const overview = await getAdminOverview();
    const valuesOf = (part: string) => queries.find((query) => query.text.includes(part))?.values;

    expect(valuesOf('AS day_start')).toEqual([RESTAURANT_TIME_ZONE]);
    expect(valuesOf('AS today_revenue')).toEqual([dayStart]);
    expect(valuesOf('EXTRACT(HOUR')).toEqual([dayStart, RESTAURANT_TIME_ZONE]);
    expect(valuesOf('AS qty_sold')).toEqual([dayStart]);
    expect(overview.topItems).toEqual([]);
    expect(overview.hourlyOrders).toHaveLength(24);
  });
});
