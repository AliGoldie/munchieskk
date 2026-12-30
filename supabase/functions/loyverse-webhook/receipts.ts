// What a Loyverse receipt means to us. Pure, so it can be tested without Deno.
// Fields: https://developer.loyverse.com/docs/#tag/Receipts

export type ReceiptAction =
  | { kind: 'sale' }
  | { kind: 'refund'; receiptNumber: string; saleNumber: string; amountCents: number | null; at: string | null; cancelled: boolean }
  | { kind: 'skip'; reason: string };

export function classifyReceipt(receipt: any, receiptNumber: string): ReceiptAction {
  const type = String(receipt.receipt_type || 'SALE').toUpperCase();

  if (type === 'REFUND') {
    if (!receipt.refund_for) return { kind: 'skip', reason: 'refund receipt without refund_for' };
    // total_money is positive on refunds: the amount given back.
    const money = Number(receipt.total_money);
    if (!Number.isFinite(money)) return { kind: 'skip', reason: 'refund receipt without total_money' };
    return {
      kind: 'refund',
      receiptNumber,
      saleNumber: String(receipt.refund_for),
      amountCents: Math.round(Math.abs(money) * 100),
      at: receipt.receipt_date || receipt.created_at || null,
      cancelled: Boolean(receipt.cancelled_at),
    };
  }

  if (type !== 'SALE') return { kind: 'skip', reason: 'unknown receipt_type ' + type };

  // A cancelled sale: the whole order is voided (amountCents null).
  if (receipt.cancelled_at) {
    return { kind: 'refund', receiptNumber, saleNumber: receiptNumber, amountCents: null, at: receipt.cancelled_at, cancelled: false };
  }

  return { kind: 'sale' };
}

// Should Loyverse send it again? Not for bad data (Postgres classes 22 and 23):
// it would fail every time, and after 48 hours of failures Loyverse switches the
// webhook off. Anything else (database down, function missing) is worth a retry.
export function isRetryable(error: { code?: string } | null): boolean {
  return !/^2[23]/.test(error?.code || '');
}
