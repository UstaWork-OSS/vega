import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { demoData } from '../../../scripts/demo-data.mjs';

const CATEGORY_SLUGS = ['starters', 'smash-grill', 'wood-fired-sides', 'desserts-drinks'];

/** Runs the seed against a recording client and returns the photos it writes. */
async function seedPhotos(storedPhoto?: (slug: string) => string) {
  const inserted = new Map<string, string>();
  const updated: string[] = [];

  const client = {
    async query(text: string, values: unknown[] = []): Promise<{ rows: Array<Record<string, unknown>> }> {
      if (text.includes('SELECT id, slug FROM menu_categories')) {
        return { rows: CATEGORY_SLUGS.map((slug, index) => ({ id: index + 1, slug })) };
      }
      if (text.includes('SELECT id, photo_url FROM menu_items')) {
        return storedPhoto ? { rows: [{ id: 1, photo_url: storedPhoto(String(values[0])) }] } : { rows: [] };
      }
      if (text.includes('INSERT INTO menu_items')) {
        inserted.set(String(values[1]), String(values[7]));
        return { rows: [{ id: inserted.size }] };
      }
      if (text.includes('UPDATE menu_items SET photo_url')) {
        updated.push(String(values[1]));
      }
      return { rows: [] };
    },
  };

  await demoData(client, {});
  return { inserted, updated };
}

function expectShipped(photoUrl: string) {
  expect(photoUrl.startsWith('/images/')).toBe(true);
  expect(existsSync(join(process.cwd(), 'public', photoUrl)), photoUrl).toBe(true);
}

describe('demo dish photos', () => {
  it('gives every new dish a photo that is shipped with the application', async () => {
    const { inserted, updated } = await seedPhotos();
    expect(inserted.size).toBeGreaterThanOrEqual(10);
    for (const photoUrl of inserted.values()) expectShipped(photoUrl);
    expect(updated).toEqual([]);
  });

  it('repairs dishes an earlier seed left without a photo or with a missing file', async () => {
    const dishCount = (await seedPhotos()).inserted.size;
    for (const stored of [() => '', (slug: string) => `/images/dishes/${slug}.jpg`]) {
      const { inserted, updated } = await seedPhotos(stored);
      expect(inserted.size).toBe(0);
      expect(updated).toHaveLength(dishCount);
      updated.forEach(expectShipped);
    }
  });

  it('keeps a photo chosen in the dashboard', async () => {
    const { updated } = await seedPhotos(() => 'https://photos.example/chosen.jpg');
    expect(updated).toEqual([]);
  });
});
