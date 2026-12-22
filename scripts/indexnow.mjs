// Tells Bing and other IndexNow search engines that our pages changed.
// Run AFTER a deploy is live:  node scripts/indexnow.mjs
// It reads the live sitemap, so it always sends the real list of pages.
const HOST = 'www.munchieskk.my';
const KEY = 'e51c9284220e80cdcd1c6110c767f682';

const sitemap = await (await fetch(`https://${HOST}/sitemap.xml`)).text();
const urlList = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (!urlList.length) throw new Error('No URLs found in the live sitemap; nothing sent.');

const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList }),
});
console.log(`IndexNow: sent ${urlList.length} URLs, answer HTTP ${res.status} (200 or 202 = accepted)`);
process.exit(res.ok ? 0 : 1);
