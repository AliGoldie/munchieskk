// Until online payment is connected, checkout is honest: pay at the counter by
// DuitNow QR or cash. No online methods, no fake QR, and no "Payment Successful".
import { test, expect } from '@playwright/test';
import { mockSupabase, loginAsDevAdmin, goClientSide } from './helpers.js';

const CART = [{ id: '1', cartItemId: '1', name: 'BBQ Beef', price: 1290, quantity: 1, selectedAddons: [], category: 'BBQ' }];

test.use({ viewport: { width: 375, height: 800 } });

test('Checkout offers QR or cash at the counter, with no online payment methods', async ({ page }) => {
  await page.addInitScript((cart) => localStorage.setItem('munchies_cart', JSON.stringify(cart)), CART);
  await mockSupabase(page, { '/rest/v1/rpc/': null });
  await loginAsDevAdmin(page);
  await goClientSide(page, '/payment');

  await expect(page.getByRole('heading', { name: 'How will you pay?' })).toBeVisible();
  await expect(page.getByText('You pay at the counter when you collect your order.')).toBeVisible();
  const cards = page.locator('.method-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText('DuitNow QR at the counter');
  await expect(cards.nth(1)).toContainText('Cash at the counter');

  for (const gone of ["Touch 'n Go", 'FPX', 'Pay instantly', 'Scan this code']) {
    await expect(page.getByText(gone, { exact: false })).toHaveCount(0);
  }
  await expect(page.locator('.pay-btn')).toContainText('Place Order (RM 12.90)');
  await expect(page.getByText('Payment Successful')).toHaveCount(0);
});

test('Placing an order without choosing how to pay asks the customer to choose', async ({ page }) => {
  await page.addInitScript((cart) => localStorage.setItem('munchies_cart', JSON.stringify(cart)), CART);
  await mockSupabase(page, { '/rest/v1/rpc/': null });
  await loginAsDevAdmin(page);
  await goClientSide(page, '/payment');
  const dialogs = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await page.locator('.pay-btn').click();
  await expect.poll(() => dialogs.length).toBe(1);
  expect(dialogs[0]).toMatch(/payment method/i);
});
