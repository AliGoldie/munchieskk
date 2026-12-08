// Placing an order is safe to repeat: the same checkout sends the same key, a limit message is shown
// in plain words, and checkout still works if the database function is not there yet.
import { test, expect } from '@playwright/test';
import { mockSupabase, loginAsDevAdmin, goClientSide } from './helpers.js';

const MENU = [{ id: '1', name: 'BBQ Beef', category: 'BBQ', price: 1290, description: 'x', image: '', in_stock: true, stock_quantity: 50, sort_order: 1 }];
const CART = [{ id: '1', cartItemId: '1', name: 'BBQ Beef', category: 'BBQ', price: 1290, quantity: 1, selectedAddons: [] }];

test.use({ viewport: { width: 390, height: 900 } });

async function openCheckout(page) {
  await page.addInitScript((cart) => localStorage.setItem('munchies_cart', JSON.stringify(cart)), CART);
  await mockSupabase(page, { '/rest/v1/menu_items': MENU, '/rest/v1/rpc/': null });
  await loginAsDevAdmin(page);
  await goClientSide(page, '/payment');
  await page.locator('.method-card', { hasText: 'Cash at the counter' }).click();
}

test('A retry after a lost answer sends the same key, so the server can return the first order', async ({ page }) => {
  await openCheckout(page);
  const bodies = [];
  let n = 0;
  await page.route('**/rest/v1/rpc/place_order_once', async (route) => {
    bodies.push(JSON.parse(route.request().postData() || '{}'));
    n += 1;
    if (n === 1) return route.abort('failed'); // the answer is lost in the tunnel
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify('MP-0112-001') });
  });
  const dialogs = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });

  await page.locator('.pay-btn').click();
  await expect.poll(() => dialogs.length, { timeout: 15000 }).toBe(1); // "we couldn't complete that"
  await page.locator('.pay-btn').click();
  await expect.poll(() => bodies.length, { timeout: 15000 }).toBe(2);

  expect(bodies[0].p_request_key).toBeTruthy();
  expect(bodies[1].p_request_key).toBe(bodies[0].p_request_key);
  await expect(page.getByText('Order Placed!')).toBeVisible({ timeout: 15000 });
});

test('A limit from the server is shown in plain words', async ({ page }) => {
  await openCheckout(page);
  await page.route('**/rest/v1/rpc/place_order_once', (route) => route.fulfill({
    status: 400, contentType: 'application/json',
    body: JSON.stringify({ code: 'P0001', message: 'ORDER_LIMIT: You already have 5 orders in progress. Please wait for the kitchen to finish some of them.' }),
  }));
  const dialogs = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await page.locator('.pay-btn').click();
  await expect.poll(() => dialogs.length, { timeout: 15000 }).toBe(1);
  expect(dialogs[0]).toBe('You already have 5 orders in progress. Please wait for the kitchen to finish some of them.');
});

test('If the new database function is not installed yet, checkout falls back to the old one', async ({ page }) => {
  await openCheckout(page);
  const used = [];
  await page.route('**/rest/v1/rpc/place_order_once', (route) => {
    used.push('once');
    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.place_order_once' }) });
  });
  await page.route('**/rest/v1/rpc/place_order', (route) => {
    used.push('old');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify('MP-0112-002') });
  });
  await page.locator('.pay-btn').click();
  await expect(page.getByText('Order Placed!')).toBeVisible({ timeout: 15000 });
  expect(used).toEqual(['once', 'old']);
});
