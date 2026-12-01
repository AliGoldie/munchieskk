// Staff can type just the digits of a Grab order number ("2484"); the entry is
// always stored as "GF-2484" so searching by number keeps working.
export function normalizeGrabRef(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (/^\d+$/.test(s)) return `GF-${s}`;
  const m = s.match(/^GF-?(\d+)$/);
  if (m) return `GF-${m[1]}`;
  return s;
}
