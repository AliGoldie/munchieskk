// Runs after `vite build` (npm "postbuild"). Turns the single-page-app shell
// into one HTML file per public page, each with its own title, description,
// canonical link, social-share tags and structured data, plus a plain-text
// fallback for browsers/crawlers without JavaScript. Also writes sitemap.xml.
//
// Why: Facebook / WhatsApp / X link previews and some search crawlers do not
// run JavaScript, so without this every link would show the home page's
// details. (Google does run JavaScript; the running app keeps the same
// values up to date through RouteSeo.)
//
// dist/index.html  -> "/"           dist/menu.html -> "/menu"  (cleanUrls)
import fs from 'node:fs';
import path from 'node:path';
import { SITE, ROUTE_SEO } from '../src/config/seoConfig.js';
import { restaurantSchema, cateringSchema, faqSchema } from '../src/config/seoSchema.js';
import { HOME_FAQ } from '../src/config/faq.js';
import { fetchMenu, menuHtml, priceRange } from './menu-html.mjs';

const dist = path.resolve('dist');
const template = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const START = '<!--seo:start-->';
const END = '<!--seo:end-->';
if (!template.includes(START) || !template.includes(END)) {
  throw new Error('index.html is missing the <!--seo:start--> / <!--seo:end--> markers');
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const jsonLd = (id, data) =>
  `<script type="application/ld+json" id="${id}">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

function headFor(route, seo, menu) {
  const canonical = `${SITE.url}${route === '/' ? '/' : route}`;
  const image = `${SITE.url}${SITE.ogImage}`;
  const lines = [
    // Home only: start the hero photo download from the HTML itself instead of
    // waiting for the JS bundle and the menu data (it is the LCP element).
    ...(route === '/' ? ['<link rel="preload" as="image" href="/images/md/hero_burger.webp" fetchpriority="high" />'] : []),
    `<title>${esc(seo.title)}</title>`,
    `<meta name="description" content="${esc(seo.description)}" />`,
    `<meta name="robots" content="index, follow" />`,
    `<link rel="canonical" href="${canonical}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${esc(SITE.name)}" />`,
    `<meta property="og:locale" content="${SITE.locale}" />`,
    `<meta property="og:title" content="${esc(seo.title)}" />`,
    `<meta property="og:description" content="${esc(seo.description)}" />`,
    `<meta property="og:url" content="${canonical}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta property="og:image:width" content="${SITE.ogImageWidth}" />`,
    `<meta property="og:image:height" content="${SITE.ogImageHeight}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(seo.title)}" />`,
    `<meta name="twitter:description" content="${esc(seo.description)}" />`,
    `<meta name="twitter:image" content="${image}" />`,
  ];
  if (route === '/' || route === '/menu' || route === '/location') lines.push(jsonLd('ld-restaurant', restaurantSchema(priceRange(menu))));
  if (route === '/') lines.push(jsonLd('ld-faq', faqSchema(HOME_FAQ)));
  if (route === '/catering') lines.push(jsonLd('ld-catering', cateringSchema()));
  return lines.map((l) => `    ${l}`).join('\n');
}

function noscriptFor(route, seo) {
  const h1 = route === '/' ? 'Handcrafted Burgers in Penampang & Kota Kinabalu' : seo.title.split(' | ')[0].split(': ')[0];
  return `<noscript>
      <main style="font-family:sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem">
        <h1>${esc(h1)}</h1>
        <p>${esc(seo.description)}</p>
        <p><a href="/menu">Menu</a> · <a href="/catering">Catering</a> · <a href="https://wa.me/${SITE.phone.replace('+', '')}">WhatsApp ${esc(SITE.phone)}</a></p>
        <p>Please turn on JavaScript to order online.</p>
      </main>
    </noscript>`;
}

// Live menu for the page source (search engines read this before any JavaScript
// runs). Needs the same two variables the app is built with; if they are missing
// or the database is unreachable the build still succeeds, just without the list.
const menu = await fetchMenu(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_ANON_KEY);
console.log(menu ? `[seo] menu fetched: ${menu.length} items` : '[seo] menu not fetched (no keys or unreachable): pages built without the list');

const written = [];
for (const [route, seo] of Object.entries(ROUTE_SEO)) {
  let html = template.replace(
    new RegExp(`${START}[\\s\\S]*?${END}`),
    `${START}\n${headFor(route, seo, menu)}\n    ${END}`
  );
  // On / and /menu the real menu sits inside #root as visually hidden text; the
  // app replaces it the moment it starts, so visitors never see it twice.
  const fallback = (route === '/' || route === '/menu') ? menuHtml(menu) : '';
  html = html.replace('<div id="root"></div>',
    `<div id="root">${fallback ? `<div style="position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap">${fallback}</div>` : ''}</div>\n    ${noscriptFor(route, seo)}`);
  const file = route === '/' ? 'index.html' : `${route.slice(1)}.html`;
  fs.writeFileSync(path.join(dist, file), html);
  written.push(file);
}

// lastmod is the date the page's content really changed (set in seoConfig.js),
// not the build date. No changefreq / priority (Google ignores both).
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Object.entries(ROUTE_SEO).filter(([, seo]) => seo.sitemap !== false).map(([route, seo]) => `  <url>
    <loc>${SITE.url}${route === '/' ? '/' : route}</loc>
    <lastmod>${seo.lastmod}</lastmod>
  </url>`).join('\n')}
</urlset>
`;
fs.writeFileSync(path.join(dist, 'sitemap.xml'), sitemap);
console.log(`[seo] wrote ${written.join(', ')} and sitemap.xml`);
