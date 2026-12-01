// GrabFood Daily Entry: tick buttons instead of a dropdown, the Grab number typed as
// digits only, Enter to log, focus back on the number, and "same as last order".
import { test, expect } from '@playwright/test';
import { mockSupabase, loginAsDevAdmin } from './helpers.js';

const item = (id, name, category, price) => ({ id, name, category, price, description: 'x', image: '', in_stock: true, stock_quantity: 50, sort_order: Number(id) });
const MENU = [item('1', 'BBQ Beef', 'BBQ', 1290), item('2', 'Jucy Bae', 'PREMIUM', 1890), item('3', 'Pepsi', 'DRINKS', 350)];
const ADDONS = [
  { id: 'a1', name: 'Cheese', price: 300, stock_quantity: 50, sort_order: 1 },
  { id: 'a2', name: 'Egg', price: 200, stock_quantity: 50, sort_order: 2 },
];

test.use({ viewport: { width: 1024, height: 900 } });

test('A Grab order is entered with ticks, logged with Enter, and the form is ready for the next one', async ({ page }) => {
  const calls = [];
  await mockSupabase(page, { '/rest/v1/menu_items': MENU, '/rest/v1/addons': ADDONS, '/rest/v1/rpc/': null });
  await page.route('**/rest/v1/rpc/log_grabfood_daily_entry', async (route) => {
    calls.push(JSON.parse(route.request().postData() || '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ order_id: 'GF-2484', deducted_items: [{}], deducted_addons: [{}] }) });
  });
  await loginAsDevAdmin(page);
  await page.locator('.sidebar-item', { hasText: 'GrabFood' }).click();

  const num = page.getByPlaceholder('just the number, e.g. 2484');
  await num.fill('2484');
  await page.getByRole('button', { name: 'Cheese', exact: true }).click();
  await page.getByRole('button', { name: 'Cheese', exact: true }).click();
  await page.getByRole('button', { name: 'BBQ Beef', exact: true }).click();
  await expect(page.locator('.gt-summary')).toContainText('2× Cheese');
  await expect(page.locator('.gt-summary')).toContainText('1× BBQ Beef');

  await page.getByRole('button', { name: 'Remove one Cheese' }).click();
  await expect(page.locator('.gt-summary')).toContainText('1× Cheese');

  await page.getByPlaceholder('0.00').fill('25.50');
  await page.getByPlaceholder('0.00').press('Enter');
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0].p_grab_order_ref).toBe('GF-2484');
  expect(calls[0].p_net_total_cents).toBe(2550);
  expect(calls[0].p_items).toEqual([{ id: '1', name: 'BBQ Beef', quantity: 1 }]);
  expect(calls[0].p_addon_items).toEqual([{ id: 'a1', name: 'Cheese', quantity: 1 }]);

  // Ready for the next order: ticks cleared, the number field empty and focused.
  await expect(page.locator('.gt-summary')).toHaveCount(0);
  await expect(num).toBeFocused();
  await expect(num).toHaveValue('');

  // "Same as last order" brings the ticks back.
  await page.getByRole('button', { name: 'Same as last order' }).click();
  await expect(page.locator('.gt-summary')).toContainText('1× BBQ Beef');
  await expect(page.locator('.gt-summary')).toContainText('1× Cheese');
});

test('Logging with nothing ticked, or no number, is refused with a clear message', async ({ page }) => {
  const calls = [];
  await mockSupabase(page, { '/rest/v1/menu_items': MENU, '/rest/v1/addons': ADDONS, '/rest/v1/rpc/': null });
  await page.route('**/rest/v1/rpc/log_grabfood_daily_entry', async (route) => { calls.push(1); await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await loginAsDevAdmin(page);
  await page.locator('.sidebar-item', { hasText: 'GrabFood' }).click();
  const dialogs = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });

  await page.getByRole('button', { name: 'Log GrabFood Entry' }).click();
  await expect.poll(() => dialogs.length).toBe(1);
  expect(dialogs[0]).toMatch(/Grab order number/i);

  await page.getByPlaceholder('just the number, e.g. 2484').fill('GF 77');
  await page.getByPlaceholder('0.00').fill('10');
  await page.getByRole('button', { name: 'Log GrabFood Entry' }).click();
  await expect.poll(() => dialogs.length).toBe(2);
  expect(dialogs[1]).toMatch(/at least one item or add-on/i);
  expect(calls).toHaveLength(0);
});
