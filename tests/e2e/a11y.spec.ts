import { expect, test } from '@playwright/test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ErrorState } from '../../src/components/ErrorState';
import { copy } from '../../src/lib/copy';
import { noSeriousViolation, VIEWPORTS } from './support/accessibility';

// These pages need no data. The code dialog and the opened-table panel need a
// table and a signed-in owner, so journey.spec.ts checks them.

for (const viewport of VIEWPORTS) {
  test.describe(`accessibility on a ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('the public page', async ({ page }) => {
      await page.goto('/');
      await noSeriousViolation(page);
    });

    for (const path of ['/login', '/signup']) {
      test(`the staff entry ${path}`, async ({ page }) => {
        await page.goto(path);
        await noSeriousViolation(page);
      });
    }

    test('a staff page opened while signed out', async ({ page }) => {
      await page.goto('/staff');
      // The loading state can arrive first, before the browser moves on to the
      // sign-in page: scan that page, not the one being left.
      await page.waitForURL((url) => url.pathname === '/login');
      await expect(page.locator('#login-email')).toBeVisible();
      await noSeriousViolation(page);
    });

    test('the not-found page', async ({ page }) => {
      const response = await page.goto('/a-page-that-does-not-exist');
      expect(response?.status()).toBe(404);
      await noSeriousViolation(page);
    });

    test('the error state', async ({ page }) => {
      // The error state, as error.tsx shows it, inside the real layout and
      // styles: a page that fails cannot be called up on purpose. Wait for
      // networkidle so client hydration finishes before replacing <main>.
      await page.goto('/', { waitUntil: 'networkidle' });
      const markup = renderToStaticMarkup(createElement(ErrorState, { onRetry: () => {} }));
      await page.evaluate((html) => {
        const main = document.querySelector('main');
        if (main) main.innerHTML = html;
      }, markup);
      await expect(page.getByRole('alert', { name: copy.error.title })).toBeVisible();
      await noSeriousViolation(page);
    });
  });
}
