// Single source of truth for how each page appears in Google and when a link
// is shared (WhatsApp, Facebook...). Used by the running app (RouteSeo), and
// by scripts/prerender-seo.mjs at build time so the same text is baked into
// each page's HTML for crawlers and link previews that don't run JavaScript.
//
// Plain JS (no JSX, no imports) so Node can load it too.

import { SLIDER_TRAYS, SLIDERS_PER_TRAY } from './cateringConfig.js';

export const SITE = {
  url: 'https://www.munchieskk.my',
  name: 'MunchiesKK',
  locale: 'en_MY',
  phone: '+60103818100',
  locality: 'Kota Kinabalu',
  region: 'Sabah',
  country: 'MY',
  // Add when known so Google can show the exact pin: street, postcode, coords.
  streetAddress: 'Lorong Goldie, Jalan Nosoob Hungab, Penampang',
  postalCode: '89500',
  latitude: 5.9128492,
  longitude: 116.091871,
  mapUrl: 'https://www.google.com/maps/place/Munchies+KK/@5.9128713,116.0917543,21z/data=!4m6!3m5!1s0x323b6cecb1b91c95:0x9befe61b2d869a33!8m2!3d5.9128492!4d116.091871!16s%2Fg%2F11c1p62711',
  ogImage: '/og-image.jpg',
  ogImageWidth: 1200,
  ogImageHeight: 630,
  sameAs: [
    'https://www.instagram.com/munchieskk.burger/',
    'https://www.facebook.com/munchieskk.burger',
    'https://www.tiktok.com/@munchieskk',
    'https://www.threads.com/@munchieskk.burger',
  ],
};

const cheapestPack = Math.min(...SLIDER_TRAYS.map(t => t.price)) / 100;

// `lastmod` is the date the page's content really changed (update it when you
// change a page's content; it is NOT the build date). `sitemap: false` keeps a
// page out of sitemap.xml while it keeps its own title and description.
export const ROUTE_SEO = {
  '/': {
    title: 'MunchiesKK | Handcrafted Burgers & Sliders in Penampang & Kota Kinabalu',
    description: "MunchiesKK: burgers, loaded fries and platters with local Sabahan flavours and homemade sauces. Try SUMANDAK, our Sabahan-style burger with sambal tuhau.",
    lastmod: '2026-12-18',
  },
  '/menu': {
    title: 'Menu & Prices | Burgers, Sliders & Loaded Fries in KK | MunchiesKK',
    description: 'View the full MunchiesKK menu with live prices in Penampang & Kota Kinabalu: burgers, Sabah-style Sumandak, loaded Monsta Fries, slider packs and drinks.',
    lastmod: '2026-12-18',
  },
  '/catering': {
    title: 'Slider Catering in Kota Kinabalu | MunchiesKK',
    description: `Slider catering packs in Kota Kinabalu: ${SLIDERS_PER_TRAY} sliders per pack from RM${cheapestPack}. Book 5 days ahead for office lunches, birthdays and kenduri.`,
    lastmod: '2026-12-10',
  },
  '/loyalty': {
    title: 'Monsta Coins & Arcade Rewards | MunchiesKK',
    description: 'Join MunchiesKK free: earn Monsta Coins on every order and unlock free burgers, fries and drinks from the Prize Vault.',
    lastmod: '2026-12-02',
  },
  '/location': {
    title: 'Location, Hours & Contact | MunchiesKK Penampang, Sabah',
    description: 'Find MunchiesKK in Penampang, Kota Kinabalu. See our address, opening hours, Google Maps directions and WhatsApp link.',
    lastmod: '2026-12-18',
  },
  '/privacy': {
    title: 'Privacy Policy | MunchiesKK',
    description: 'How MunchiesKK collects, uses and protects your information when you order, earn Monsta Coins and play the arcade.',
    lastmod: '2026-11-19',
    sitemap: false,
  },
};

// Pages that should never be indexed (private, per-user or transactional).
export const NOINDEX_PREFIXES = [
  '/admin', '/cart', '/payment', '/profile', '/order', '/login', '/signup',
  '/reset-password', '/arcade', '/leaderboard',
];

export function normalizePath(pathname) {
  const p = (pathname || '/').split('?')[0].split('#')[0];
  return p.length > 1 ? p.replace(/\/+$/, '') : '/';
}

// What the <head> should say for a path.
export function seoForPath(pathname) {
  const path = normalizePath(pathname);
  const known = ROUTE_SEO[path];
  if (known) {
    return { ...known, path, canonical: `${SITE.url}${path === '/' ? '/' : path}`, robots: 'index, follow', known: true };
  }
  const isPrivate = NOINDEX_PREFIXES.some(p => path === p || path.startsWith(`${p}/`));
  return {
    title: isPrivate ? `${SITE.name}` : `Page not found | ${SITE.name}`,
    description: ROUTE_SEO['/'].description,
    path,
    canonical: null,
    robots: 'noindex, nofollow',
    known: false,
  };
}
