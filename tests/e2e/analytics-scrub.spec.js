import { test, expect } from '@playwright/test';
import { scrubRequest } from '../../src/utils/analyticsScrub.js';

const base = 'https://www.google-analytics.com/g/collect?v=2&tid=G-TEST';
const enc = encodeURIComponent;

test('Analytics only sends our own page views, with cleaned addresses', () => {
  const ours = scrubRequest(`${base}&en=page_view&epn.app_view=1&dl=${enc('https://www.munchieskk.my/order/123?ref=ABC#access_token=x')}`);
  expect(ours.url).toContain(`dl=${enc('https://www.munchieskk.my/order/:id')}`);
  expect(ours.url).not.toMatch(/ABC|access_token|123/);

  // Google's automatic events are dropped.
  expect(scrubRequest(`${base}&en=page_view&dl=${enc('https://www.munchieskk.my/menu')}`)).toBeNull();
  expect(scrubRequest(`${base}&en=click&ep.link_url=${enc('https://wa.me/60123456789?text=CLAIM')}`)).toBeNull();
  expect(scrubRequest(`${base}&en=page_view&epn.app_view=1&dl=${enc('https://www.munchieskk.my/admin')}`)).toBeNull();

  const batch = scrubRequest(base, `en=form_start&ep.form_id=phone\r\nen=user_engagement&ep.link_url=secret&dr=${enc('https://www.munchieskk.my/order/99')}`);
  expect(batch.body).toContain('en=user_engagement');
  expect(batch.body).not.toMatch(/form_start|secret|99/);
});
