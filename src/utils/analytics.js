// Google Analytics 4: counts visits. Runs only on the live site, never on the
// admin pages, and only ever sends a cleaned page address: no order numbers,
// no query text (except campaign tags) and nothing after "#", so login and
// password-reset links are never sent to Google.
import { OUR_VIEW_MARK, cleanPageUrl, isCollectUrl, scrubRequest } from './analyticsScrub';

const GA_ID = 'G-30LC1VVW0S';
const LIVE_HOSTS = ['www.munchieskk.my', 'munchieskk.my'];

let started = false;

function gtag() {
  // gtag.js expects the "arguments" object itself, not an array.
  window.dataLayer.push(arguments);
}

// Puts analyticsScrub.js between Google's tag and the network. Must run before
// the tag loads. Anything that cannot be checked is not sent.
function guardOutgoing() {
  const check = (input, body) => {
    let url;
    try { url = new URL(input, window.location.href); } catch { return { pass: true }; }
    if (!isCollectUrl(url)) return { pass: true };
    try { return { pass: false, clean: scrubRequest(url.href, body) }; } catch { return { pass: false, clean: null }; }
  };

  const beacon = navigator.sendBeacon?.bind(navigator);
  if (beacon) {
    navigator.sendBeacon = (input, body) => {
      const { pass, clean } = check(input, body);
      if (pass) return beacon(input, body);
      return clean ? beacon(clean.url, clean.body) : true;
    };
  }

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const isRequest = typeof Request !== 'undefined' && input instanceof Request;
    const { pass, clean } = check(isRequest ? input.url : input, init?.body);
    if (pass) return nativeFetch(input, init);
    if (!clean || isRequest) return Promise.resolve(new Response(null, { status: 204 }));
    return nativeFetch(clean.url, { ...init, body: clean.body ?? undefined });
  };
}

export function trackPageView() {
  if (!LIVE_HOSTS.includes(window.location.hostname)) return;
  const isAdmin = window.location.pathname.startsWith('/admin');
  window[`ga-disable-${GA_ID}`] = isAdmin;
  if (isAdmin) return;

  const page = { page_location: cleanPageUrl(window.location), page_title: document.title };
  if (!started) {
    started = true;
    guardOutgoing();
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
  gtag('event', 'page_view', { ...page, [OUR_VIEW_MARK]: 1 });
}
