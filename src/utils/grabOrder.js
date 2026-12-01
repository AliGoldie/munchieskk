// Helpers for the GrabFood Daily Entry. One entry = a few "burger lines"; each line is
// one menu item, a quantity, and the add-ons that were added to it (per burger).
//   line = { id, itemId, qty, addons: { [addonId]: count } }
// The saved order stores the lines with their add-ons in the same "selectedAddons"
// shape web orders use, so Analytics can cost them. Add-on stock comes off by the totals.

let counter = 0;
export const newLineId = () => `l${Date.now().toString(36)}${(counter++).toString(36)}`;

const sameId = (a, b) => String(a) === String(b);

// Tap an item: one more of the plain (no add-ons) line for that item, or a new line.
export function addItemLine(lines, itemId) {
  const plain = lines.find(l => sameId(l.itemId, itemId) && Object.keys(l.addons).length === 0);
  if (plain) return lines.map(l => (l === plain ? { ...l, qty: l.qty + 1 } : l));
  return [...lines, { id: newLineId(), itemId: String(itemId), qty: 1, addons: {} }];
}

export function changeLineQty(lines, lineId, delta) {
  return lines
    .map(l => (l.id === lineId ? { ...l, qty: l.qty + delta } : l))
    .filter(l => l.qty > 0);
}

export function changeLineAddon(lines, lineId, addonId, delta) {
  return lines.map(l => {
    if (l.id !== lineId) return l;
    const next = { ...l.addons };
    const n = Math.max(0, (next[addonId] || 0) + delta);
    if (n === 0) delete next[addonId]; else next[addonId] = n;
    return { ...l, addons: next };
  });
}

export const duplicateLine = (lines, lineId) => {
  const src = lines.find(l => l.id === lineId);
  if (!src) return lines;
  const i = lines.indexOf(src);
  return [...lines.slice(0, i + 1), { id: newLineId(), itemId: src.itemId, qty: 1, addons: {} }, ...lines.slice(i + 1)];
};

export const cloneLines = (lines) => lines.map(l => ({ ...l, id: newLineId(), addons: { ...l.addons } }));

// The request the database function takes: the lines (with their add-ons) and the add-on totals for stock.
export function buildGrabPayload(lines, menu, addons) {
  const addonTotals = {};
  const items = lines.filter(l => l.qty > 0).map(l => {
    const item = menu.find(m => sameId(m.id, l.itemId));
    const selectedAddons = [];
    Object.entries(l.addons).forEach(([addonId, count]) => {
      const a = addons.find(x => sameId(x.id, addonId));
      for (let i = 0; i < count; i++) selectedAddons.push({ id: addonId, name: a?.name || addonId, price: a?.price ?? 0 });
      addonTotals[addonId] = (addonTotals[addonId] || 0) + count * l.qty;
    });
    return { id: String(l.itemId), name: item?.name || String(l.itemId), quantity: l.qty, selectedAddons };
  });
  const addonItems = Object.entries(addonTotals).map(([id, quantity]) => ({
    id, name: addons.find(x => sameId(x.id, id))?.name || id, quantity,
  }));
  return { items, addonItems };
}

// Rough cost of the entry against the net payout. A missing cost price falls back to the
// same 40%-of-price estimate Analytics uses, and is flagged so the number is not trusted blindly.
export function costPreview(lines, menu, addons, netCents) {
  let cost = 0; const estimatedFor = new Set();
  lines.forEach(l => {
    const item = menu.find(m => sameId(m.id, l.itemId));
    if (!item) return;
    if (item.cost_price != null) cost += item.cost_price * l.qty;
    else { cost += (item.price || 0) * 0.4 * l.qty; estimatedFor.add(item.name); }
    Object.entries(l.addons).forEach(([addonId, count]) => {
      const a = addons.find(x => sameId(x.id, addonId));
      if (!a) return;
      if (a.cost_price != null) cost += a.cost_price * count * l.qty;
      else { cost += (a.price || 0) * 0.4 * count * l.qty; estimatedFor.add(a.name); }
    });
  });
  const costCents = Math.round(cost);
  const marginCents = netCents > 0 ? netCents - costCents : null;
  return { costCents, marginCents, marginPct: netCents > 0 ? (marginCents / netCents) * 100 : null, estimatedFor: [...estimatedFor] };
}

// Turn a saved entry back into lines, so it can be edited.
export function linesFromEntry(order, menu) {
  const lines = [];
  const loose = {};
  (order.items || []).forEach(e => {
    if (Array.isArray(e.selectedAddons)) {
      const counts = {};
      e.selectedAddons.forEach(a => { counts[a.id] = (counts[a.id] || 0) + 1; });
      lines.push({ id: newLineId(), itemId: String(e.id), qty: e.quantity || 1, addons: counts });
    } else if (menu.some(m => sameId(m.id, e.id) && m.name === e.name)) {
      lines.push({ id: newLineId(), itemId: String(e.id), qty: e.quantity || 1, addons: {} });
    } else {
      loose[e.id] = (loose[e.id] || 0) + (e.quantity || 1); // an older entry kept add-ons as separate lines
    }
  });
  if (lines.length > 0) {
    Object.entries(loose).forEach(([id, n]) => { lines[0].addons[id] = (lines[0].addons[id] || 0) + n; });
  }
  return lines;
}

// "BBQ Beef x2 (+ Cheese x2, Egg)" for the entries table.
export function describeEntryItems(items) {
  return (items || []).map(i => {
    const counts = {};
    (Array.isArray(i.selectedAddons) ? i.selectedAddons : []).forEach(a => { counts[a.name] = (counts[a.name] || 0) + 1; });
    const extra = Object.entries(counts).map(([n, c]) => (c > 1 ? `${n} ×${c}` : n)).join(', ');
    return `${i.name} ×${i.quantity}${extra ? ` (+ ${extra})` : ''}`;
  }).join(', ');
}
