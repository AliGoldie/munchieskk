// The Location page shows the shop's real hours and contact links, the home page
// has a short FAQ whose text matches the FAQPage data, and the footer links to
// the Location page.
import { test, expect } from '@playwright/test';
import { mockSupabase } from './helpers.js';

const MENU = [{ id: 'm1', name: 'Test Burger', category: 'BBQ', price: 1290, in_stock: true, stock_quantity: 5, sort_order: 1 }];
const STORE = {
  id: 'main_store', status: 'OPEN', special_closures: [], arcade_enabled: false,
  weekly_schedule: {
    Mon: { enabled: true, open: '17:00', close: '23:00' }, Tue: { enabled: true, open: '17:00', close: '23:00' },
    Wed: { enabled: true, open: '17:00', close: '23:00' }, Thu: { enabled: true, open: '17:00', close: '23:00' },
    Fri: { enabled: true, open: '17:00', close: '23:00' }, Sat: { enabled: true, open: '17:00', close: '23:00' },
    Sun: { enabled: false, open: '17:00', close: '23:00' },
  },
};

test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });

test('Location page shows hours, map link and WhatsApp, with one heading', async ({ page }) => {
  await mockSupabase(page, { '/rest/v1/menu_items': MENU, '/rest/v1/store_settings': [STORE] });
  await page.goto('/location', { waitUntil: 'networkidle' });
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('h1')).toContainText('LOCATION');
  await expect(page.locator('.location-hours')).toContainText('5:00 PM to 11:00 PM');
  await expect(page.locator('.location-hours tr', { hasText: 'Sunday' })).toContainText('Closed');
  await expect(page.getByRole('link', { name: 'Open in Google Maps' })).toHaveAttribute('href', /google\.com\/maps/);
  await expect(page.locator('.location-page').getByRole('link', { name: /WhatsApp/ })).toHaveAttribute('href', /wa\.me\/60103818100/);
  await expect(page).toHaveTitle(/Location, Hours & Contact/);
});

test('Home has an FAQ that matches its structured data, and a footer link to Location', async ({ page }) => {
  await mockSupabase(page, { '/rest/v1/menu_items': MENU, '/rest/v1/store_settings': [STORE] });
  await page.goto('/', { waitUntil: 'networkidle' });
  const items = page.locator('.c-faq-item');
  await expect(items).toHaveCount(5);
  await items.first().locator('summary').click();
  await expect(items.first()).toContainText('Penampang');
  const ld = JSON.parse(await page.locator('script#ld-faq').textContent());
  expect(ld['@type']).toBe('FAQPage');
  expect(ld.mainEntity).toHaveLength(5);
  for (let i = 0; i < 5; i++) {
    await expect(items.nth(i).locator('summary')).toHaveText(ld.mainEntity[i].name);
    await expect(items.nth(i).locator('p')).toHaveText(ld.mainEntity[i].acceptedAnswer.text);
  }
  await expect(page.locator('.site-footer-links a[href="/location"]')).toBeVisible();
});
