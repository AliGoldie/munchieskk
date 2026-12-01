// GrabFood Daily Entry: tap a burger, tick the add-ons it had (only the ones it allows), see a
// rough cost and margin, log with Enter, and edit an entry that was logged wrongly.
import { test, expect } from '@playwright/test';
import { mockSupabase, loginAsDevAdmin } from './helpers.js';

const item = (id, name, category, price, cost) => ({ id, name, category, price, cost_price: cost, description: 'x', image: '', in_stock: true, stock_quantity: 50, sort_order: Number(id) });
const MENU = [item('1', 'BBQ Beef', 'BBQ', 1290, 500), item('2', 'Jucy Bae', 'PREMIUM', 1890, 700), item('3', 'Pepsi', 'DRINKS', 350, 150)];
const ADDONS = [
  { id: 'a1', name: 'Cheese', price: 300, cost_price: 54, stock_quantity: 50, sort_order: 1 },
  { id: 'a2', name: 'Egg', price: 200, cost_price: 67, stock_quantity: 50, sort_order: 2 },
  { id: 'a3', name: 'Beef Strips', price: 450, cost_price: 150, stock_quantity: 50, sort_order: 3 },
];
// BBQ Beef allows Cheese and Egg only; Jucy Bae allows Beef Strips only.
const LINKS = [{ menu_item_id: '1', addon_id: 'a1' }, { menu_item_id: '1', addon_id: 'a2' }, { menu_item_id: '2', addon_id: 'a3' }];

test.use({ viewport: { width: 1024, height: 1000 } });

async function open(page, extra = {}) {
  await mockSupabase(page, { '/rest/v1/menu_items': MENU, '/rest/v1/addons': ADDONS, '/rest/v1/item_addons': LINKS, ...extra, '/rest/v1/rpc/': null });
  await loginAsDevAdmin(page);
  await page.locator('.sidebar-item', { hasText: 'GrabFood' }).click();
}

test('Add-ons go on the burger they belong to, with a rough cost, and Enter logs the entry', async ({ page }) => {
  const calls = [];
  await open(page);
  await page.route('**/rest/v1/rpc/log_grabfood_daily_entry', async (route) => {
    calls.push(JSON.parse(route.request().postData() || '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ order_id: 'GRB-0112-001', deducted_items: [{}], deducted_addons: [{}] }) });
  });

  await page.getByPlaceholder('just the number, e.g. 2484').fill('2484');
  await page.getByRole('button', { name: 'BBQ Beef', exact: true }).click();

  // The BBQ Beef line shows only the add-ons it allows (Cheese, Egg), not Beef Strips.
  const line = page.getByTestId('grab-line').first();
  await expect(line.getByRole('button', { name: 'Cheese', exact: true })).toBeVisible();
  await expect(line.getByRole('button', { name: 'Egg', exact: true })).toBeVisible();
  await expect(line.getByRole('button', { name: 'Beef Strips', exact: true })).toHaveCount(0);

  await line.getByRole('button', { name: 'Cheese', exact: true }).click();
  await line.getByRole('button', { name: 'Cheese', exact: true }).click(); // double cheese
  await line.getByRole('button', { name: 'Egg', exact: true }).click();

  // Jucy Bae with its own add-on on a separate line.
  await page.getByRole('button', { name: 'Jucy Bae', exact: true }).click();
  const second = page.getByTestId('grab-line').nth(1);
  await second.getByRole('button', { name: 'Beef Strips', exact: true }).click();

  // Cost: BBQ 5.00 + Cheese x2 1.08 + Egg 0.67 + Jucy 7.00 + Beef Strips 1.50 = RM 15.25
  await expect(page.getByTestId('grab-cost')).toContainText('Rough cost RM 15.25');
  await page.getByPlaceholder('0.00').fill('30.00');
  await expect(page.getByTestId('grab-cost')).toContainText('Margin about RM 14.75 (49%)');

  await page.getByPlaceholder('0.00').press('Enter');
  await expect.poll(() => calls.length).toBe(1);
  const c = calls[0];
  expect(c.p_grab_order_ref).toBe('GF-2484');
  expect(c.p_net_total_cents).toBe(3000);
  expect(c.p_items).toEqual([
    { id: '1', name: 'BBQ Beef', quantity: 1, selectedAddons: [{ id: 'a1', name: 'Cheese', price: 300 }, { id: 'a1', name: 'Cheese', price: 300 }, { id: 'a2', name: 'Egg', price: 200 }] },
    { id: '2', name: 'Jucy Bae', quantity: 1, selectedAddons: [{ id: 'a3', name: 'Beef Strips', price: 450 }] },
  ]);
  expect(c.p_addon_items).toEqual([{ id: 'a1', name: 'Cheese', quantity: 2 }, { id: 'a2', name: 'Egg', quantity: 1 }, { id: 'a3', name: 'Beef Strips', quantity: 1 }]);

  // Ready for the next order: cleared, the number field focused, and "Same as last order" restores it.
  await expect(page.getByTestId('grab-line')).toHaveCount(0);
  await expect(page.getByPlaceholder('just the number, e.g. 2484')).toBeFocused();
  await page.getByRole('button', { name: 'Same as last order' }).click();
  await expect(page.getByTestId('grab-line')).toHaveCount(2);
});

test('Two of the same burger with different add-ons are two lines, and add-ons count for each burger', async ({ page }) => {
  const calls = [];
  await open(page);
  await page.route('**/rest/v1/rpc/log_grabfood_daily_entry', async (route) => {
    calls.push(JSON.parse(route.request().postData() || '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ order_id: 'GRB-0112-002' }) });
  });
  await page.getByPlaceholder('just the number, e.g. 2484').fill('77');
  await page.getByRole('button', { name: 'BBQ Beef', exact: true }).click();
  await page.getByRole('button', { name: 'One more BBQ Beef' }).click(); // 2 burgers
  await page.getByTestId('grab-line').first().getByRole('button', { name: 'Egg', exact: true }).click();
  await page.getByRole('button', { name: '+ Another BBQ Beef with different add-ons' }).click();
  await expect(page.getByTestId('grab-line')).toHaveCount(2);
  await page.getByPlaceholder('0.00').fill('40');
  await page.getByRole('button', { name: 'Log GrabFood Entry' }).click();
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0].p_items.map(i => [i.quantity, i.selectedAddons.length])).toEqual([[2, 1], [1, 0]]);
  // Egg on each of the 2 burgers = 2 eggs of stock.
  expect(calls[0].p_addon_items).toEqual([{ id: 'a2', name: 'Egg', quantity: 2 }]);
});

test('A wrongly logged entry can be edited and saved, replacing the old one in a single step', async ({ page }) => {
  const edits = [];
  const OLD = { id: 'GRB-0112-001', channel: 'Grab', status: 'COLLECTED', total: 2550, notes: 'GF-2484', created_at: '2026-11-30T16:00:00+00:00',
    items: [{ id: '1', name: 'BBQ Beef', quantity: 1, selectedAddons: [{ id: 'a1', name: 'Cheese', price: 300 }] }] };
  await open(page, { '/rest/v1/orders': [OLD] });
  await page.route('**/rest/v1/rpc/edit_grabfood_entry', async (route) => {
    edits.push(JSON.parse(route.request().postData() || '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ order_id: 'GRB-0112-002' }) });
  });

  const row = page.locator('tr', { hasText: 'GF-2484' });
  await expect(row).toContainText('BBQ Beef ×1 (+ Cheese)');
  await row.getByRole('button', { name: 'Edit' }).click();

  await expect(page.locator('.gl-edit-banner')).toContainText('Editing GF-2484');
  await expect(page.getByPlaceholder('just the number, e.g. 2484')).toHaveValue('2484');
  await expect(page.getByPlaceholder('0.00')).toHaveValue('25.50');
  // The add-on that was ticked comes back ticked; add an Egg and change the payout.
  const line = page.getByTestId('grab-line').first();
  await expect(line.getByRole('button', { name: 'Cheese', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await line.getByRole('button', { name: 'Egg', exact: true }).click();
  await page.getByPlaceholder('0.00').fill('27.00');
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect.poll(() => edits.length).toBe(1);
  expect(edits[0].p_order_id).toBe('GRB-0112-001');
  expect(edits[0].p_grab_order_ref).toBe('GF-2484');
  expect(edits[0].p_net_total_cents).toBe(2700);
  expect(edits[0].p_items[0].selectedAddons.map(a => a.name)).toEqual(['Cheese', 'Egg']);
  await expect(page.locator('.gl-edit-banner')).toHaveCount(0);
});

test('Logging with no number, or nothing ticked, is refused with a clear message', async ({ page }) => {
  const calls = [];
  await open(page);
  await page.route('**/rest/v1/rpc/log_grabfood_daily_entry', async (route) => { calls.push(1); await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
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
