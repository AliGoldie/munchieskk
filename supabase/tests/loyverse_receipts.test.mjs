// Run via `npm run test:webhook`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyReceipt, isRetryable } from '../functions/loyverse-webhook/receipts.ts';

const base = { receipt_number: '2-1008', total_money: 17.52, receipt_date: '2026-12-29T03:00:00Z', cancelled_at: null, refund_for: null };
const run = (extra) => classifyReceipt({ ...base, ...extra }, '2-1008');

test('a normal sale, with or without receipt_type', () => {
  assert.deepEqual(run({ receipt_type: 'SALE' }), { kind: 'sale' });
  assert.deepEqual(run({}), { kind: 'sale' });
});

test('a refund receipt points at its sale and is not a sale', () => {
  assert.deepEqual(run({ receipt_type: 'REFUND', refund_for: '2-1005' }), {
    kind: 'refund', receiptNumber: '2-1008', saleNumber: '2-1005', amountCents: 1752, at: base.receipt_date, cancelled: false,
  });
});

test('a cancelled refund receipt is flagged', () => {
  assert.equal(run({ receipt_type: 'REFUND', refund_for: '2-1005', cancelled_at: base.receipt_date }).cancelled, true);
});

test('a cancelled sale voids itself', () => {
  const r = run({ receipt_type: 'SALE', cancelled_at: '2026-12-29T04:00:00Z' });
  assert.deepEqual([r.kind, r.saleNumber, r.amountCents], ['refund', '2-1008', null]);
});

test('anything unclear is skipped, never counted as a sale', () => {
  assert.equal(run({ receipt_type: 'REFUND' }).kind, 'skip');
  assert.equal(run({ receipt_type: 'REFUND', refund_for: '2-1005', total_money: undefined }).kind, 'skip');
  assert.equal(run({ receipt_type: 'SOMETHING' }).kind, 'skip');
});

test('retry only what a retry can fix', () => {
  assert.equal(isRetryable({ code: '23502' }), false); // missing value
  assert.equal(isRetryable({ code: '22007' }), false); // bad date
  assert.equal(isRetryable({ code: '57014' }), true);  // timeout
  assert.equal(isRetryable({ code: 'PGRST202' }), true); // function not there yet
  assert.equal(isRetryable({}), true);                 // network error
  assert.equal(isRetryable(null), true);
});
