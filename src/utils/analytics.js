// Google Analytics 4: counts visits. Runs only on the live site, never on the
// admin pages, and only ever sends a cleaned page address: no order numbers,
// no query text (except campaign tags) and nothing after "#", so login and
// password-reset links are never sent to Google.
const GA_ID = 'G-30LC1VVW0S';
const LIVE_HOSTS = ['www.munchieskk.my', 'munchieskk.my'];
const CAMPAIGN_TAGS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid'];

let started = false;

function gtag() {
  // gtag.js expects the "arguments" object itself, not an array.
  window.dataLayer.push(arguments);
}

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

export function trackPageView() {
  if (!LIVE_HOSTS.includes(window.location.hostname)) return;
  const isAdmin = window.location.pathname.startsWith('/admin');
  window[`ga-disable-${GA_ID}`] = isAdmin;
  if (isAdmin) return;

  const page = { page_location: cleanPageUrl(window.location), page_title: document.title };
  if (!started) {
    started = true;
    window.dataLayer = window.dataLayer || [];
    gtag('js', new Date());
    gtag('set', page);
    gtag('config', GA_ID, {
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
    document.head.appendChild(script);
  }
  gtag('set', page);
  gtag('event', 'page_view', page);
}
