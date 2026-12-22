// Last line of defence for Google Analytics. Google's tag can collect extra
// things on its own (settings in the Google Analytics website decide that), so
// every request it makes is rewritten here before it leaves the browser:
//   - only our own page views and Google's "time on page" ping get through;
//   - page addresses are cleaned (no order numbers, query text or "#" part);
//   - custom fields (clicked links, form details) and user data are removed.

const CAMPAIGN_TAGS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid'];
export const OUR_VIEW_MARK = 'app_view';

export function cleanPageUrl({ origin, pathname, search }) {
  const path = pathname.replace(/^\/order\/[^/]+/, '/order/:id');
  const incoming = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const tag of CAMPAIGN_TAGS) {
    if (incoming.has(tag)) kept.set(tag, incoming.get(tag));
  }
  const query = kept.toString();
  return `${origin}${path}${query ? `?${query}` : ''}`;
}

export function isCollectUrl(url) {
  return /(^|\.)(google-analytics\.com|analytics\.google\.com|google\.com|googletagmanager\.com)$/.test(url.hostname)
    && url.pathname.includes('collect');
}

// Cleans one set of fields. Returns false when it belongs to an admin page.
function cleanFields(params) {
  for (const key of [...params.keys()]) {
    const isMark = key === `ep.${OUR_VIEW_MARK}` || key === `epn.${OUR_VIEW_MARK}`;
    if ((/^(epn?|upn?)\./.test(key) && !isMark) || /^(em|uid|ud(\..*)?|_em)$/.test(key)) params.delete(key);
  }
  for (const key of ['dl', 'dr']) {
    const value = params.get(key);
    if (!value) continue;
    let url;
    try { url = new URL(value); } catch { params.delete(key); continue; }
    if (url.pathname.startsWith('/admin')) return false;
    params.set(key, cleanPageUrl(url));
  }
  return true;
}

function allowedEvent(name, params) {
  if (name === 'user_engagement') return true;
  return name === 'page_view' && (params.has(`ep.${OUR_VIEW_MARK}`) || params.has(`epn.${OUR_VIEW_MARK}`));
}

// Returns { url, body } to send, or null to send nothing.
export function scrubRequest(rawUrl, body) {
  const url = new URL(rawUrl);
  if (body != null && typeof body !== 'string') return null; // cannot be checked
  if (!cleanFields(url.searchParams)) return null;

  if (!body) {
    return allowedEvent(url.searchParams.get('en'), url.searchParams) ? { url: url.toString(), body } : null;
  }
  const lines = [];
  for (const line of body.split(/\r?\n/)) {
    if (!line) continue;
    const params = new URLSearchParams(line);
    if (!cleanFields(params)) continue;
    const merged = new URLSearchParams([...url.searchParams, ...params]);
    if (allowedEvent(params.get('en') || url.searchParams.get('en'), merged)) lines.push(params.toString());
  }
  return lines.length ? { url: url.toString(), body: lines.join('\r\n') } : null;
}
