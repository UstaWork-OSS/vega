import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HERO_PHOTO_URL, resolveDishPhoto } from '../../src/lib/photos';

const seed = readFileSync(join(process.cwd(), 'scripts/demo-data.mjs'), 'utf8');
const seededDishes = [...seed.matchAll(/\bslug: '([a-z0-9-]+)',\n[\s\S]*?photoUrl: '([^']+)'/g)].map(
  (m): [string, string] => [m[1], m[2]],
);

function isShipped(url: string | undefined): boolean {
  return Boolean(url) && existsSync(join(process.cwd(), 'public', url ?? ''));
}

describe('dish photos', () => {
  it('finds the dishes of the demo menu', () => {
    expect(seededDishes.length).toBeGreaterThan(0);
  });

  it.each(seededDishes)('shows a shipped studio photo for %s', (slug, photoUrl) => {
    const seeded = resolveDishPhoto(slug, photoUrl);
    expect(seeded?.url).toBe(photoUrl);
    expect(isShipped(seeded?.url)).toBe(true);
    expect(seeded?.subject).toBeTruthy();

    const withoutPhoto = resolveDishPhoto(slug, '');
    expect(withoutPhoto).toEqual(seeded);
    expect(resolveDishPhoto(slug, `/images/dishes/${slug}.jpg`)).toEqual(withoutPhoto);
  });

  it('ships the hero photo', () => {
    expect(isShipped(resolveDishPhoto(undefined, HERO_PHOTO_URL)?.url)).toBe(true);
  });

  it('prefers the photo of the dish itself and does not call it illustrative', () => {
    const url = 'https://example.com/burger.jpg';
    expect(resolveDishPhoto('vega-double-smash', url)).toEqual({ url, subject: null });
  });

  it.each(['/images/missing.jpg', '//example.com/a.jpg', 'javascript:alert(1)'])(
    'shows the studio photo of a known dish instead of the unusable address %s',
    (photoUrl) => {
      const studio = resolveDishPhoto('vega-double-smash', '');
      expect(studio).not.toBeNull();
      expect(resolveDishPhoto('vega-double-smash', photoUrl)).toEqual(studio);
    },
  );

  it('has no photo for an unknown dish with no photo, a missing file or an unsafe address', () => {
    expect(resolveDishPhoto('new-dish', '')).toBeNull();
    expect(resolveDishPhoto('new-dish', '/images/missing.jpg')).toBeNull();
    expect(resolveDishPhoto('new-dish', '//example.com/a.jpg')).toBeNull();
    expect(resolveDishPhoto('new-dish', 'javascript:alert(1)')).toBeNull();
    expect(resolveDishPhoto('new-dish', '/images\\a.jpg')).toBeNull();
  });
});
