// Sign-in screen: Google (white, coloured G) and Facebook (blue, white f) buttons with their marks on the
// left, the whole form fits a short phone screen, and guests see "Join free" in the header and on Home.
import { test, expect } from '@playwright/test';
import { mockSupabase, loginAsDevAdmin, goClientSide } from './helpers.js';

test.use({ viewport: { width: 390, height: 700 }, isMobile: true, hasTouch: true });

test('Google and Facebook buttons carry their marks and brand colours, and the form fits above the menu', async ({ page }) => {
  await mockSupabase(page, { '/rest/v1/rpc/': null });
  await page.goto('/login', { waitUntil: 'networkidle' });

  const google = page.getByRole('button', { name: 'Continue with Google' });
  const facebook = page.getByRole('button', { name: 'Continue with Facebook' });
  await expect(google.locator('svg')).toHaveCount(1);
  await expect(facebook.locator('svg')).toHaveCount(1);
  expect(await google.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(255, 255, 255)');
  expect(await facebook.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(24, 119, 242)');

  // The mark sits to the left of the words.
  const g = await google.evaluate((e) => ({ svg: e.querySelector('svg').getBoundingClientRect().right, text: e.querySelector('span').getBoundingClientRect().left }));
  expect(g.svg).toBeLessThanOrEqual(g.text);

  // The whole card sits above the bottom menu on a short phone screen, with nothing sticking out sideways.
  const m = await page.evaluate(() => ({
    cardBottom: document.querySelector('.login-card').getBoundingClientRect().bottom,
    navTop: document.querySelector('.bottom-nav').getBoundingClientRect().top,
    wide: document.documentElement.scrollWidth,
  }));
  expect(m.cardBottom).toBeLessThanOrEqual(m.navTop);
  expect(m.wide).toBeLessThanOrEqual(391);
});

test('Sign-up screen has both buttons too', async ({ page }) => {
  await mockSupabase(page, { '/rest/v1/rpc/': null });
  await page.goto('/signup', { waitUntil: 'networkidle' });
  await expect(page.getByRole('button', { name: 'Sign up with Google' }).locator('svg')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Sign up with Facebook' }).locator('svg')).toHaveCount(1);
});

test('Guests see Join free in the header and on Home; it is not on the sign-in pages and logged-in customers do not see it', async ({ page }) => {
  await mockSupabase(page, { '/rest/v1/rpc/': null });
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.locator('.join-chip')).toHaveAttribute('href', '/signup');
  await expect(page.locator('.c-hero-join')).toHaveAttribute('href', '/signup');

  await page.goto('/login', { waitUntil: 'networkidle' });
  await expect(page.locator('.join-chip')).toHaveCount(0);

  await loginAsDevAdmin(page);
  await goClientSide(page, '/');
  await expect(page.locator('.c-hero-cta')).toBeVisible();
  await expect(page.locator('.join-chip')).toHaveCount(0);
  await expect(page.locator('.c-hero-join')).toHaveCount(0);
});
