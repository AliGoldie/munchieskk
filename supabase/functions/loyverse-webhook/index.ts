import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { classifyReceipt, isRetryable } from './receipts.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-loyverse-signature',
};

async function verifyLoyverseSignature(rawBody: string, signatureHeader: string | null, secret: string | null): Promise<boolean> {
  if (!secret) {
    console.error('[LOYVERSE WEBHOOK] Secret not configured in env vars.');
    return false;
  }
  if (!signatureHeader) {
    console.error('[LOYVERSE WEBHOOK] Missing X-Loyverse-Signature header — rejecting.');
    return false;
  }
  try {
    const encoder    = new TextEncoder();
    const cleanHdr   = signatureHeader.trim();

    const key256     = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig256     = await crypto.subtle.sign('HMAC', key256, encoder.encode(rawBody));
    const hex256     = Array.from(new Uint8Array(sig256)).map(b => b.toString(16).padStart(2, '0')).join('');
    const b64256     = btoa(String.fromCharCode(...new Uint8Array(sig256)));
    if (cleanHdr === hex256 || cleanHdr === b64256) return true;

    const keySha1    = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const sigSha1    = await crypto.subtle.sign('HMAC', keySha1, encoder.encode(rawBody));
    const hexSha1    = Array.from(new Uint8Array(sigSha1)).map(b => b.toString(16).padStart(2, '0')).join('');
    const b64Sha1    = btoa(String.fromCharCode(...new Uint8Array(sigSha1)));
    if (cleanHdr === hexSha1 || cleanHdr === b64Sha1) return true;

    console.error('[LOYVERSE WEBHOOK] Signature mismatch — rejecting.');
    return false;
  } catch (err) {
    console.error('[LOYVERSE WEBHOOK] Signature error:', err);
    return false;
  }
}

function extractReceipts(payload: any): any[] {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (payload.data && typeof payload.data === 'object') {
    return Array.isArray(payload.data) ? payload.data : [payload.data];
  }
  if (Array.isArray(payload.receipts)) return payload.receipts;
  if (payload.receipt_number || payload.receipt_id || payload.id || payload.total_money !== undefined) {
    return [payload];
  }
  return [];
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const rawBody         = await req.text();
    const signatureHeader = req.headers.get('x-loyverse-signature') || req.headers.get('X-Loyverse-Signature');
    const secret          = Deno.env.get('LOYVERSE_CLIENT_SECRET') || Deno.env.get('LOYVERSE_WEBHOOK_SECRET') || Deno.env.get('LOYVERSE_API_TOKEN') || null;

    const isValid = await verifyLoyverseSignature(rawBody, signatureHeader, secret);
    if (!isValid) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    let payload: any = {};
    try { payload = JSON.parse(rawBody); }
    catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const receipts = extractReceipts(payload);
    if (receipts.length === 0) {
      return new Response(JSON.stringify({ message: 'No receipts in payload', processed: 0 }), {
        status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    );

    let processedCount = 0;
    // Set when something failed that a resend could fix: answer 500 so Loyverse
    // sends the batch again. Everything here is safe to run twice.
    let retry = false;

    const failed = (what: string, receiptId: string, error: { code?: string; message?: string } | null) => {
      const again = isRetryable(error);
      console.error(
        '[LOYVERSE WEBHOOK] ' + what + ' failed for receipt ' + receiptId +
        (again ? ' (will retry)' : ' (NOT RECORDED, a retry cannot fix it)') + ':', error?.code, error?.message
      );
      if (again) retry = true;
    };

    for (const receipt of receipts) {
      if (!receipt || typeof receipt !== 'object') continue;
      const receiptNumber = receipt.receipt_number || receipt.receipt_id || receipt.id;
      if (!receiptNumber) {
        console.warn('[LOYVERSE WEBHOOK] Receipt with no ID — skipping.');
        continue;
      }

      const externalId   = String(receiptNumber);

      // Refunds and cancelled receipts are never recorded as sales and never
      // touch stock: they mark the original order refunded.
      const action = classifyReceipt(receipt, externalId);
      if (action.kind === 'skip') {
        console.warn('[LOYVERSE WEBHOOK] Receipt ' + externalId + ' skipped: ' + action.reason);
        continue;
      }
      if (action.kind === 'refund') {
        const { data: result, error: refundErr } = await supabase.rpc('record_loyverse_refund', {
          p_receipt_number: action.receiptNumber,
          p_sale_number:    action.saleNumber,
          p_amount_cents:   action.amountCents,
          p_refunded_at:    action.at,
          p_cancelled:      action.cancelled,
        });
        if (refundErr) {
          failed('Refund', externalId, refundErr);
          continue;
        }
        console.log('[LOYVERSE WEBHOOK] Refund ' + externalId + ' for sale ' + action.saleNumber + ': ' + result);
        processedCount++;
        continue;
      }
      const totalCents   = Math.round(Number(receipt.total_money ?? receipt.total ?? 0) * 100);
      const createdAt    = receipt.created_at || receipt.receipt_date || new Date().toISOString();
      const customerName = receipt.customer_name || receipt.customer_id || 'Walk-in Guest';
      const rawLineItems: any[] = Array.isArray(receipt.line_items) ? receipt.line_items : [];

      const orderItems = rawLineItems.length > 0
        ? rawLineItems.map((li: any) => ({
            name:     li.item_name || li.name || 'POS Item',
            quantity: Number(li.quantity || 1),
            price:    Math.round(Number(li.price || li.total_money || 0) * 100),
            loyverse_item_id: li.item_id || null,
          }))
        : [{ name: 'Loyverse Walk-in Sale', quantity: 1, price: totalCents, loyverse_item_id: null }];

      const { error: upsertErr } = await supabase
        .from('orders')
        .upsert(
          {
            external_id:    externalId,
            channel:        'Loyverse',
            status:         'COLLECTED',
            total:          totalCents,
            items:          orderItems,
            payment_method: 'Loyverse POS',
            customer_name:  String(customerName),
            customer_phone: 'No Phone',
            created_at:     createdAt,
          },
          // A repeated delivery must not overwrite the order: it could turn a
          // refunded or voided order back into a sale.
          { onConflict: 'external_id', ignoreDuplicates: true }
        );

      if (upsertErr) {
        failed('Saving the sale', externalId, upsertErr);
        continue;
      }

      // Apply any refund that arrived before this sale did.
      const { error: applyErr } = await supabase.rpc('apply_loyverse_refunds', { p_sale_number: externalId });
      if (applyErr) {
        failed('Checking refunds', externalId, applyErr);
      }

      const { data: existingOrder, error: fetchErr } = await supabase
        .from('orders')
        .select('id, stock_decremented')
        .eq('external_id', externalId)
        .single();

      if (fetchErr || !existingOrder) {
        failed('Reading the order', externalId, fetchErr);
        continue;
      }

      if (existingOrder.stock_decremented === true) {
        console.log('[LOYVERSE WEBHOOK] Receipt ' + externalId + ' already stock-decremented — skipping retry.');
        processedCount++;
        continue;
      }

      const loyverseIds = rawLineItems.map((li: any) => li.item_id).filter(Boolean);

      const { data: menuMatches, error: menuErr } = await supabase
        .from('menu_items')
        .select('id, name, loyverse_item_id')
        .in('loyverse_item_id', loyverseIds.length > 0 ? loyverseIds : ['__none__']);

      if (menuErr) {
        failed('Menu lookup', externalId, menuErr);
        continue;
      }

      const menuMap = new Map<string, any>();
      (menuMatches || []).forEach((row: any) => menuMap.set(row.loyverse_item_id, row));

      const deductions: { item_id: string; quantity: number }[] = [];
      const unmappedItems: { loyverse_item_id: string; name: string; quantity: number }[] = [];

      for (const li of rawLineItems) {
        const loyId = li.item_id;
        const qty   = Number(li.quantity || 1);
        const liName = li.item_name || li.name || 'Unknown';

        if (!loyId) {
          console.warn('[LOYVERSE WEBHOOK] Line item in receipt ' + externalId + ' has no item_id — skipping line.');
          unmappedItems.push({ loyverse_item_id: '(none)', name: liName, quantity: qty });
          continue;
        }

        const menuRow = menuMap.get(loyId);
        if (!menuRow) {
          console.warn(
            '[LOYVERSE WEBHOOK] [UNMAPPED ITEM] Receipt ' + externalId + ': ' +
            'Loyverse item_id="' + loyId + '" name="' + liName + '" qty=' + qty + ' — ' +
            'no matching menu_items.loyverse_item_id. Stock NOT decremented for this line.'
          );
          unmappedItems.push({ loyverse_item_id: loyId, name: liName, quantity: qty });
          continue;
        }

        deductions.push({ item_id: menuRow.id, quantity: qty });
      }

      // All lines at once, and only once per order.
      const { data: stock, error: stockErr } = await supabase.rpc('apply_loyverse_stock', {
        p_order_id: existingOrder.id,
        p_lines:    deductions,
      });

      if (stockErr) {
        failed('Stock deduction', externalId, stockErr);
        continue;
      }
      if (stock?.short?.length) {
        console.warn('[LOYVERSE WEBHOOK] Receipt ' + externalId + ' sold more than site stock:', JSON.stringify(stock.short));
      }

      const { error: noteErr } = await supabase
        .from('orders')
        .update({ unmapped_loyverse_items: unmappedItems.length > 0 ? unmappedItems : null })
        .eq('id', existingOrder.id);

      if (noteErr) {
        console.error('[LOYVERSE WEBHOOK] Could not note unmapped items on ' + existingOrder.id + ':', noteErr.message);
      }

      processedCount++;
    }

    return new Response(
      JSON.stringify({ success: !retry, processed: processedCount }),
      { status: retry ? 500 : 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (err: any) {
    console.error('[LOYVERSE WEBHOOK] Unhandled error:', err);
    return new Response(
      JSON.stringify({ error: err.message || 'Internal Server Error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
