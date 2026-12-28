import { randomBytes } from 'node:crypto';
import { expect, test, type Page, type Response } from '@playwright/test';
import type {
  ApiError,
  AuthUserResponse,
  CreateOrderRequest,
  CreateOrderResponse,
  KdsBoardResponse,
  Locale,
  OpenTableVisitResponse,
  OrderDetailResponse,
  StaffSetupRequest,
  TableResponse,
  VisitStatusResponse,
  WaiterCallResponse,
} from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { noSeriousViolation, VIEWPORTS } from './support/accessibility';
import {
  activeOrderNumbers,
  addPendingOrders,
  callApi,
  createShop,
  expectRefusal,
  journeyValue,
  missingValues,
  orderFor,
  withDatabase,
  type Shop,
} from './support/install';

const en = getDict('en');
const tr = getDict('tr');
const LOCALES: readonly Locale[] = ['en', 'tr'];

// The code dialog is the only dialog a guest types a single-line value into.
function codeDialog(page: Page) {
  return page.getByRole('dialog').filter({ has: page.locator('input') });
}

function answerTo(method: string, path: RegExp, status?: number) {
  return (response: Response) =>
    response.request().method() === method &&
    path.test(new URL(response.url()).pathname) &&
    (status === undefined || response.status() === status);
}

async function enterCode(page: Page, code: string): Promise<Response> {
  const input = codeDialog(page).getByRole('textbox');
  await input.fill(code);
  const [response] = await Promise.all([
    page.waitForResponse(answerTo('POST', /^\/api\/visits$/)),
    input.press('Enter'),
  ]);
  return response;
}

/** Wrong in its last character only, so the form itself lets it through. */
function wrongCodeLike(code: string): string {
  const last = code.at(-1);
  const other = [...code].find((char) => /[a-z0-9]/i.test(char) && char !== last) ?? '';
  return `${code.slice(0, -1)}${other}`;
}

/** The code as a person may see it: grouped with spaces or dashes, or not. */
function shownCode(code: string): RegExp {
  return new RegExp([...code.replace(/[\s-]/g, '')].join('[\\s-]*'));
}

test.describe('guest, staff and kitchen journey', () => {
  // Each test builds on the state the one before it left in the install.
  test.describe.configure({ mode: 'serial' });
  test.skip(
    missingValues.length > 0,
    `The journey needs a throwaway install and these values: ${missingValues.join(', ')}`,
  );

  let staff: Page;
  let guest: Page;
  let shop: Shop;
  let visitCode = '';
  let placed: CreateOrderResponse;
  let placedRequest: CreateOrderRequest;
  let callId = 0;
  const guestUrls: string[] = [];

  test.beforeAll(async ({ browser }) => {
    staff = await (await browser.newContext()).newPage();
    guest = await (await browser.newContext()).newPage();
    guest.on('request', (request) => guestUrls.push(request.url()));
  });

  test.afterAll(async () => {
    await staff?.context().close();
    await guest?.context().close();
  });

  const tracker = () => guest.locator('#menu-tracker-sec');

  const readPlacedOrder = <T,>() =>
    callApi<T>(guest, 'GET', `/api/orders/${placed.order.id}`, undefined, {
      'X-Order-Token': placed.trackingToken,
    });

  async function showTable(locale: Locale) {
    const words = getDict(locale).tables;
    await staff.goto('/tables');
    await staff.evaluate((value) => window.localStorage.setItem('vega_locale', value), locale);
    await staff.reload();
    await staff.getByRole('searchbox', { name: words.searchAria }).fill(shop.tableCode);
    await staff.getByRole('cell', { name: shop.tableCode, exact: true }).click();
  }

  async function openTable(): Promise<OpenTableVisitResponse> {
    const [response] = await Promise.all([
      staff.waitForResponse(answerTo('POST', /^\/api\/admin\/tables\/\d+\/visit$/)),
      // The only control beside the table that speaks of opening or of a code.
      staff
        .getByRole('main')
        .getByRole('button', { name: /open|code|aç|kod/i })
        .first()
        .click(),
    ]);
    expect(response.status()).toBe(201);
    const visit = (await response.json()) as OpenTableVisitResponse;
    await expect(staff.getByText(shownCode(visit.code)).first()).toBeVisible();
    return visit;
  }

  async function submitSetup(setupCode: string) {
    await staff.goto('/signup');
    await expect(
      staff.getByRole('heading', { name: en.signup.setupTitle }),
      'the install must not have any staff account yet',
    ).toBeVisible();
    await staff.getByLabel(en.signup.setupCodeLabel, { exact: true }).fill(setupCode);
    await staff.getByLabel(en.team.nameLabel, { exact: true }).fill('Journey Owner');
    await staff.getByLabel(en.team.emailLabel, { exact: true }).fill(journeyValue('E2E_STAFF_EMAIL'));
    await staff
      .getByLabel(en.team.passwordLabel, { exact: true })
      .fill(journeyValue('E2E_STAFF_PASSWORD'));
    const [response] = await Promise.all([
      staff.waitForResponse((r) => new URL(r.url()).pathname === '/api/auth/setup'),
      staff.getByRole('button', { name: en.signup.setupSubmit }).click(),
    ]);
    return response;
  }

  test('setup refuses a wrong code and creates no account', async () => {
    // An operator may choose a long code: the form must send all of it.
    const wrongCode = randomBytes(64).toString('hex');
    const response = await submitSetup(wrongCode);
    const sent = response.request().postDataJSON() as StaffSetupRequest;
    expect(sent.setupCode).toBe(wrongCode);
    expect(response.status()).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'INVALID_SETUP_CODE' });
    expect((await callApi(staff, 'GET', '/api/auth/me')).status).toBe(401);

    await staff.reload();
    await expect(staff.getByRole('heading', { name: en.signup.setupTitle })).toBeVisible();
  });

  test('the operator’s code creates the owner once', async ({ page }) => {
    const response = await submitSetup(journeyValue('OWNER_SETUP_CODE'));
    expect(response.status()).toBe(201);

    // The form navigates away after success, which can interrupt a first try.
    await expect(async () => {
      const me = await callApi<AuthUserResponse>(staff, 'GET', '/api/auth/me');
      expect(me.status).toBe(200);
      expect(me.body.user.role).toBe('admin');
    }).toPass({ timeout: 15_000 });

    await page.goto('/signup');
    await expect(page.getByRole('heading', { name: en.signup.title })).toBeVisible();
    await expect(page.getByLabel(en.signup.setupCodeLabel, { exact: true })).toHaveCount(0);

    await staff.goto('/admin');
    await expect(staff.getByRole('heading', { name: en.admin.title })).toBeVisible();
    shop = await createShop(staff);
  });

  test('the login page offers no demo credentials', async ({ page }) => {
    await page.goto('/login');
    for (const [language, words] of [
      ['EN', en],
      ['TR', tr],
    ] as const) {
      await page.getByRole('button', { name: language, exact: true }).click();
      await expect(page.getByRole('heading', { name: words.login.title })).toBeVisible();
      await expect(page.getByRole('button', { name: /demo/i })).toHaveCount(0);
      await expect(page.getByText(/(admin|kitchen)@vega\.local/i)).toHaveCount(0);
      expect(await page.content()).not.toMatch(/vega-(admin|kitchen)-\d+/i);
    }
    await expect(page.getByLabel(tr.login.emailLabel, { exact: true })).toHaveValue('');
    await expect(page.getByLabel(tr.login.passwordLabel, { exact: true })).toHaveValue('');
  });

  test('the public page has no table mode', async ({ page }) => {
    const menuRequests: URL[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/menu') menuRequests.push(url);
    });
    await page.goto('/');
    await expect(page.getByText(shop.dishNameEn).first()).toBeVisible();
    // The top bar and the order tracker both say it.
    await expect(page.getByText(en.previewBadge, { exact: true }).first()).toBeVisible();

    for (const name of [en.modeTable, en.callWaiter, en.requestBill]) {
      await expect(
        page.getByRole('button', { name, exact: true, disabled: false }),
        `${name} must not be usable without a table URL`,
      ).toHaveCount(0);
    }
    expect(menuRequests.length).toBeGreaterThan(0);
    expect(menuRequests.filter((url) => url.searchParams.get('tableCode'))).toEqual([]);
  });

  test('a table URL browses the menu without a code', async ({ page }) => {
    await page.goto(`/t/${shop.tableCode}`);
    await expect(page.getByText(en.tableBadge(shop.tableCode), { exact: true })).toBeVisible();
    await expect(page.getByText(shop.dishNameEn).first()).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const status = await callApi<VisitStatusResponse>(
      page,
      'GET',
      `/api/visits?tableCode=${encodeURIComponent(shop.tableCode)}`,
    );
    expect(status).toEqual({ status: 200, body: { grant: null } });
  });

  test('calling a waiter without a code asks for one', async ({ page }) => {
    await page.goto(`/t/${shop.tableCode}`);
    await page.getByRole('button', { name: en.callWaiter, exact: true }).click();
    await expect(codeDialog(page)).toBeVisible();
    await expect(page.getByText(en.waiterSent, { exact: true })).toHaveCount(0);
  });

  test('the server refuses orders, calls and wrong codes without a visit', async ({ page }) => {
    await page.goto(`/t/${shop.tableCode}`);
    const { tableCode } = shop;
    await expectRefusal(
      callApi<ApiError>(page, 'POST', '/api/orders', orderFor(shop)),
      403,
      'VISIT_REQUIRED',
    );
    await expectRefusal(
      callApi<ApiError>(page, 'POST', '/api/waiter-calls', { tableCode, kind: 'waiter' }),
      403,
      'VISIT_REQUIRED',
    );
    await expectRefusal(
      callApi<ApiError>(page, 'POST', '/api/visits', { tableCode, code: 'WRONG-CODE' }),
      403,
      'INVALID_VISIT_CODE',
    );
  });

  test('staff open the table and get a short-lived code', async () => {
    await showTable('en');
    const visit = await openTable();
    expect(visit.table).toMatchObject({ code: shop.tableCode, occupancy: 'occupied' });
    const minutesLeft = (new Date(visit.expiresAt).getTime() - Date.now()) / 60_000;
    expect(minutesLeft).toBeGreaterThan(8);
    expect(minutesLeft).toBeLessThan(12);
    visitCode = visit.code;
  });

  test('sending an order asks for the code, then the order is tracked', async () => {
    await guest.goto(`/t/${shop.tableCode}`);
    await guest.getByRole('button', { name: shop.dishNameEn, exact: true }).first().click();
    await guest.getByRole('button', { name: en.addToOrder, exact: true }).click();
    await guest.getByRole('button', { name: en.viewOrder(1) }).click();
    const send = guest.getByRole('button', { name: en.placeOrder, exact: true });
    await send.click();
    await expect(codeDialog(guest)).toBeVisible();

    const refused = await enterCode(guest, wrongCodeLike(visitCode));
    expect(refused.status()).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'INVALID_VISIT_CODE' });
    await expect(codeDialog(guest)).toBeVisible();

    const created = guest.waitForResponse(answerTo('POST', /^\/api\/orders$/, 201));
    expect((await enterCode(guest, visitCode)).status()).toBe(201);
    await expect(codeDialog(guest)).toHaveCount(0);
    // Sending stays the guest's decision. The confirmation message can lie over
    // the button for about four seconds, so this waits until it can be pressed.
    await send.click({ timeout: 10_000 });
    const response = await created;
    placed = (await response.json()) as CreateOrderResponse;
    placedRequest = response.request().postDataJSON() as CreateOrderRequest;

    await expect(tracker().getByText(placed.order.orderNumber, { exact: true })).toBeVisible();
    const read = await readPlacedOrder<OrderDetailResponse>();
    expect(read.status).toBe(200);
    expect(read.body.order.id).toBe(placed.order.id);
    const retry = await callApi<CreateOrderResponse>(guest, 'POST', '/api/orders', placedRequest);
    expect(retry.status).toBe(201);
    expect(retry.body.order.id).toBe(placed.order.id);
  });

  test('the guest calls a waiter without entering the code again', async () => {
    const [response] = await Promise.all([
      guest.waitForResponse(answerTo('POST', /^\/api\/waiter-calls$/)),
      guest.getByRole('button', { name: en.callWaiter, exact: true }).click(),
    ]);
    expect(response.status()).toBe(201);
    callId = ((await response.json()) as WaiterCallResponse).call.id;
    await expect(guest.getByText(en.waiterSent, { exact: true })).toBeVisible();
  });

  test('tracking tokens stay out of request URLs and localStorage', async () => {
    await guest.reload();
    await expect(tracker().getByText(placed.order.orderNumber, { exact: true })).toBeVisible();

    const { trackingToken } = placed;
    const secrets = [trackingToken, ...trackingToken.split('.').filter((part) => part.length > 15)];
    const stored = await guest.evaluate(() => JSON.stringify({ ...window.localStorage }));
    const urls = guestUrls.map((url) => decodeURIComponent(url));
    expect(urls.some((url) => url.includes(`/api/orders/${placed.order.id}`))).toBe(true);
    for (const secret of secrets) {
      expect(urls.some((url) => url.includes(secret)), 'token in a request URL').toBe(false);
      expect(stored.includes(secret), 'token in localStorage').toBe(false);
    }
    expect(guestUrls.filter((url) => new URL(url).searchParams.has('token'))).toEqual([]);

    const cookies = await guest.context().cookies();
    expect(cookies.find((cookie) => cookie.name === 'vega_visit')).toMatchObject({
      httpOnly: true,
      expires: -1,
    });
  });

  test('the kitchen works the order and the call, and a resolved call stays closed', async () => {
    await staff.goto('/kds');
    const ticket = staff.getByRole('article').filter({ hasText: placed.order.orderNumber });
    await expect(ticket).toContainText(shop.dishNameEn);
    await ticket.getByRole('button', { name: en.kds.startPreparing, exact: true }).click();
    // The status badge and the step of the same name.
    await expect(tracker().getByText(en.orderStatus.preparing, { exact: true })).toHaveCount(2, {
      timeout: 15_000,
    });

    const resolve = staff.getByRole('button', { name: en.kds.resolve, exact: true });
    const call = staff
      .getByRole('region', { name: en.kds.alertsHeading })
      .locator('div')
      .filter({ hasText: shop.tableCode })
      .filter({ has: resolve })
      .last();
    await call.getByRole('button', { name: en.kds.acknowledge, exact: true }).click();
    await expect(call).toContainText(en.waiterCallStatus.acknowledged);
    await call.getByRole('button', { name: en.kds.resolve, exact: true }).click();
    await expect(call).toHaveCount(0);

    const path = `/api/kds/waiter-calls/${callId}`;
    await expectRefusal(
      callApi<ApiError>(staff, 'PATCH', path, { status: 'acknowledged' }),
      409,
      'CALL_RESOLVED',
    );
    const again = await callApi<WaiterCallResponse>(staff, 'PATCH', path, { status: 'resolved' });
    expect(again.status).toBe(200);
    expect(again.body.call.status).toBe('resolved');
  });

  test('releasing the table ends everything the guest could do', async () => {
    await showTable('en');
    await staff.getByRole('button', { name: en.tables.edit, exact: true }).click();
    const drawer = staff.getByRole('dialog');
    const status = drawer.getByLabel(en.tables.colStatus, { exact: true });
    await expect(status).toHaveValue('occupied');
    await status.selectOption('available');
    const [response] = await Promise.all([
      staff.waitForResponse(answerTo('PATCH', /^\/api\/admin\/tables\/\d+$/)),
      drawer.getByRole('button', { name: en.tables.save, exact: true }).click(),
    ]);
    expect(response.status()).toBe(200);
    expect(((await response.json()) as TableResponse).table.occupancy).toBe('available');

    const { tableCode } = shop;
    await expectRefusal(readPlacedOrder<ApiError>(), 403, 'VISIT_REQUIRED');
    for (const body of [placedRequest, orderFor(shop)]) {
      await expectRefusal(callApi<ApiError>(guest, 'POST', '/api/orders', body), 403, 'VISIT_REQUIRED');
    }
    await expectRefusal(
      callApi<ApiError>(guest, 'POST', '/api/visits', { tableCode, code: visitCode }),
      403,
      'INVALID_VISIT_CODE',
    );
    await guest.getByRole('button', { name: en.callWaiter, exact: true }).click();
    await expect(codeDialog(guest)).toBeVisible();
  });

  for (const viewport of VIEWPORTS) {
    for (const locale of LOCALES) {
      const where = `on a ${viewport.name} in ${locale.toUpperCase()}`;
      const size = { width: viewport.width, height: viewport.height };

      test(`the code dialog is accessible ${where}`, async ({ page }) => {
        await page.setViewportSize(size);
        await page.addInitScript((value) => window.localStorage.setItem('vega_locale', value), locale);
        await page.goto(`/t/${shop.tableCode}`);
        await page.getByRole('button', { name: getDict(locale).callWaiter, exact: true }).click();
        await expect(codeDialog(page)).toBeVisible();
        await noSeriousViolation(page);
      });

      test(`the opened-table panel is accessible ${where}`, async () => {
        await staff.setViewportSize(size);
        await showTable(locale);
        await openTable();
        await noSeriousViolation(staff);
      });
    }
  }

  test('every active order is reachable when there is more than one page', async () => {
    test.setTimeout(120_000);
    const board = async (query = '') => {
      const result = await callApi<KdsBoardResponse>(staff, 'GET', `/api/kds/orders${query}`);
      expect(result.status).toBe(200);
      return result.body;
    };
    const active = await withDatabase(async (client) => {
      for (let batch = 0; batch < 10; batch += 1) {
        await addPendingOrders(client, placed.order.id, 60);
        if ((await board()).pages.orders.nextCursor !== null) break;
      }
      return activeOrderNumbers(client);
    });

    const first = await board();
    expect(first.pages.orders.nextCursor).not.toBeNull();
    const listed = first.orders.map((order) => order.orderNumber);
    let after = first.pages.orders.nextCursor;
    while (after !== null && listed.length < active.length) {
      const next = await board(`?ordersAfter=${after}`);
      expect(next.pages.orders.total).toBe(active.length);
      listed.push(...next.orders.map((order) => order.orderNumber));
      after = next.pages.orders.nextCursor;
    }
    expect(after).toBeNull();
    expect(listed).toEqual(active);

    // The same through the screen, whether it replaces a page or adds to it.
    await staff.evaluate(() => window.localStorage.setItem('vega_locale', 'en'));
    await staff.goto('/kds');
    const missing = new Set(active);
    while (missing.size > 0) {
      const before = missing.size;
      await expect
        .poll(async () => {
          const shown = await staff.locator('.kds-order-no').allTextContents();
          for (const orderNumber of shown) missing.delete(orderNumber.trim());
          return missing.size;
        })
        .toBeLessThan(before);
      if (missing.size === 0) break;
      await staff.getByRole('button', { name: /more|next/i, disabled: false }).first().click();
    }
  });

  test('signing out closes protected pages, also with the back button', async () => {
    await staff.goto('/admin');
    await staff.goto('/kds');
    await staff.getByRole('button', { name: en.staff.signOut, exact: true }).click();
    await staff.waitForURL((url) => url.pathname === '/login');
    await staff.goBack();
    await staff.waitForURL((url) => url.pathname === '/login');
    await expect(staff.getByRole('heading', { name: en.login.title })).toBeVisible();
    await expect(staff.getByRole('button', { name: en.staff.signOut })).toHaveCount(0);
    await expect(staff.getByRole('heading', { name: en.admin.title })).toHaveCount(0);
    expect((await callApi(staff, 'GET', '/api/auth/me')).status).toBe(401);
    expect((await callApi(staff, 'GET', '/api/kds/orders')).status).toBe(401);
  });

  test('signing in again returns to the page that was asked for', async () => {
    await staff.goto('/tables');
    await staff.waitForURL((url) => url.pathname === '/login');
    await staff.getByLabel(en.login.emailLabel, { exact: true }).fill(journeyValue('E2E_STAFF_EMAIL'));
    await staff
      .getByLabel(en.login.passwordLabel, { exact: true })
      .fill(journeyValue('E2E_STAFF_PASSWORD'));
    await staff.getByRole('button', { name: en.login.submit, exact: true }).click();
    await staff.waitForURL((url) => url.pathname === '/tables');
    await expect(staff.getByRole('heading', { name: en.tables.title })).toBeVisible();

    await staff.goto('/login');
    await staff.waitForURL((url) => url.pathname === '/admin');
  });
});
