// Turns the live menu into plain HTML so search engines see real item names
// and prices in the page source, not "menu loading". Used only by
// prerender-seo.mjs at build time. Names and prices only (no descriptions).
const CATEGORY_ORDER = ['BBQ', 'PREMIUM', 'PLATTERS', 'SIDES', 'DRINKS'];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function fetchMenu(url, anonKey) {
  if (!url || !anonKey || url.includes('placeholder')) return null;
  try {
    const res = await fetch(
      `${url.replace(/\/$/, '')}/rest/v1/menu_items?select=name,category,price,promo_price,promo_start,promo_end,in_stock,sort_order&order=sort_order.asc.nullslast`,
      { headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` }, signal: AbortSignal.timeout(15000) }
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) && rows.length ? rows : null;
  } catch {
    return null;
  }
}

const money = (cents) => (cents / 100).toFixed(2);

function currentPrice(i, now = new Date()) {
  const dealOn = i.promo_price != null
    && (!i.promo_end || new Date(i.promo_end) > now)
    && (!i.promo_start || new Date(i.promo_start) <= now);
  return dealOn ? i.promo_price : i.price;
}

export function menuHtml(menu, heading = 'MunchiesKK menu') {
  const items = (menu || []).filter((i) => i && i.name && typeof i.price === 'number');
  if (!items.length) return '';
  const groups = new Map();
  for (const i of items) {
    const key = i.category || 'MENU';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  const keys = [
    ...CATEGORY_ORDER.filter((c) => groups.has(c)),
    ...[...groups.keys()].filter((c) => !CATEGORY_ORDER.includes(c)),
  ];
  const sections = keys.map((k) => `<h3>${esc(k)}</h3><ul>${groups.get(k)
    .map((i) => `<li>${esc(i.name)}: RM ${money(currentPrice(i))}</li>`).join('')}</ul>`).join('');
  return `<section id="seo-menu" aria-label="${esc(heading)}"><h2>${esc(heading)}</h2>${sections}</section>`;
}

export function priceRange(menu) {
  const prices = (menu || []).map((i) => i?.price).filter((p) => typeof p === 'number' && p > 0);
  return prices.length ? { minPriceCents: Math.min(...prices), maxPriceCents: Math.max(...prices) } : {};
}
