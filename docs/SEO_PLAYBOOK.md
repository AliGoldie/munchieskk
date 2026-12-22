# SEO playbook: MunchiesKK

Goal: show up when people in Sabah search for burgers and local food.
Honest expectation: nobody can guarantee a #1 spot. Google ranks local food
searches mostly on the **Google Business Profile** (the map pack), reviews and
local links, and only then on the website. The website work below makes sure the
site is never the thing holding you back; the checklist further down is where
most of the ranking is won.

## Done in code (this branch)

- Each public page (`/`, `/menu`, `/catering`, `/loyalty`) has its own title,
  description, canonical link, WhatsApp/Facebook link preview and structured
  data, baked into the static HTML so crawlers and link previews that do not run
  JavaScript still see them. Source of truth: `src/config/seoConfig.js`.
- Structured data (schema.org): Restaurant with **live opening hours** and
  price range, the full **Menu** with live prices and stock, and the catering
  **packs with prices**. Built in `src/config/seoSchema.js`.
- `sitemap.xml` (regenerated on every build) and `robots.txt` pointing to it;
  private pages (admin, cart, profile, login...) and unknown URLs are `noindex`.
- A real "Page not found" page instead of showing the home page for any URL.
- Share image (`/og-image.jpg`, 1200x630), `lang="en-MY"`, theme colour.
- Plain-language "Burgers made in Kota Kinabalu" section on the home page with
  links to the menu, catering and rewards.
- Speed work (images, fonts, layout shift) also counts: speed is a ranking input.

## Search angle and wording (Ali, 16 Oct 2026)

- Angle: **local Sabahan flavours and homemade sauces**, with **SUMANDAK** (Sabahan-style burger with sambal tuhau) as the hero.
- Approved search description: "MunchiesKK: burgers, loaded fries and platters with local Sabahan flavours and homemade sauces. Try SUMANDAK, our Sabahan-style burger with sambal tuhau."
- Public text never says what is inside the patties (no meat types in generic lines, no ingredients, weights, suppliers or origin). Menu item names and toppings/sauces are fine. "Handcrafted patties" is allowed; buns are not handcrafted.
- The developers apply the wording in `src/config/seoConfig.js` and `src/config/seoSchema.js` (tracked in the GitHub issue comment). This playbook only records the decision.
- Applied 18 Dec 2026: home page description, structured data and `index.html` now use the approved description. The menu page description lost its meat types (words removed, nothing new invented).
- Location words (area, landmark, parking) stay out of public text until Ali announces the opening.

## Needed from you (the site cannot know these)

1. **Shop address: do NOT put it in this repo.** This repo is public and the
   shop location is deliberately undisclosed (owner decision, 12 Oct 2026). If
   Ali later decides to publish an address, that is a separate decision; it
   would go through Google Business Profile first, and only then be discussed
   for `SITE` in `src/config/seoConfig.js`.
2. **Confirm the Threads address** `threads.com/@munchieskk.burger`.

## Do these this week (biggest impact first)

1. **Google Business Profile** (business.google.com). Claim it, set category
   "Hamburger restaurant" (plus "Fast food restaurant"), exact address and pin,
   the same opening hours as the site, phone 010-381 8100, website
   `https://www.munchieskk.my/`, menu link `/menu`, order link `/menu`. Add 20+
   real photos (food, kitchen, team, exterior), post an update weekly.
2. **Reviews.** Ask every happy customer for a Google review (you already have the
   direct link in `siteConfig.googleReviewUrl`; put it on the receipt, WhatsApp
   order confirmation and a counter QR code). Reply to every review. Review
   count, rating and freshness are the strongest local signal.
3. **Google Search Console** (search.google.com/search-console): add
   `https://www.munchieskk.my/`, verify (DNS record at Exabytes), submit
   `sitemap.xml`, then use URL Inspection > Request indexing on `/`, `/menu`,
   `/catering`. Do the same in **Bing Webmaster Tools** (it also feeds
   ChatGPT/Copilot search).
4. **Same name, address, phone everywhere.** "MunchiesKK", the same address and
   010-381 8100 on Facebook, Instagram, TikTok, Threads, Tripadvisor, GrabFood,
   Foodpanda, Apple Maps (Apple Business Connect) and Bing Places.
5. **Local links.** Ask Sabah food bloggers, KK food Facebook groups and
   Instagram foodies, event organisers, office parks and schools you cater for to
   link to `munchieskk.my`. A handful of real local links beats hundreds of
   directories.

## Keep doing

- Post on Instagram/TikTok/Threads and tag the location as Sabah; link the
  site in every bio.
- Check Search Console monthly: which searches show you, which pages are indexed,
  any errors. Look for "burger kota kinabalu", "burger near me", "makanan sabah".
- When the menu or hours change, nothing to do on the site: schema and menu read
  live data. Update the Google Business Profile hours too.
- After each deploy, spot-check a link preview (paste `/menu` into WhatsApp) and
  the Rich Results Test (search.google.com/test/rich-results) on the home page.

## Not worth doing

- Keyword stuffing, hidden text, buying links, fake reviews (all can get the
  business profile suspended).
- A blog for its own sake. If you add content, make it genuinely useful, such as
  "Sabahan burger flavours explained" or catering guides.

## Hyper-local upgrade (18 Dec 2026)

Done in our own stack (React + Vite), not Next.js:
- **Menu in the page source.** At build time `scripts/prerender-seo.mjs` reads the live menu (item names and prices only, with the public key the app already uses) and writes it into `/` and `/menu` as visually hidden text that the app replaces when it starts. It updates on each deploy, not live. If the keys are missing the build still works, without the list. To keep it fresh without code changes, redeploy on a schedule (Vercel deploy hook) or after big menu edits.
- **Titles and descriptions** per page in `seoConfig.js`. Home keeps the approved description. Public text never says meat types, "smash", or what is in the patties.
- **/location page** (address, live opening hours, Google Maps button, WhatsApp). No embedded map: the security policy blocks frames on purpose.
- **Home FAQ** (4 questions) with matching FAQPage data. Text lives in `src/config/faq.js`.
- **Sitemap**: `/`, `/menu`, `/catering`, `/loyalty`, `/location`; no `/privacy`; no changefreq or priority; `lastmod` is the date set per page in `seoConfig.js` (edit it when a page's content changes).
- **Not added on purpose:** a hard-coded star rating in the structured data (Google ignores or penalises self-written ratings and it would go stale; the real rating shows from Google Business Profile); a catering FAQ and catering title change while catering is Off; a "halal" claim until it is confirmed true.

## IndexNow (Bing and others), added 22 Dec 2026
- Key file: `public/<32-character key>.txt` (the key is public by design; it only proves we own the site).
- After each deploy that changes pages: `node scripts/indexnow.mjs` (or `scripts/indexnow.ps1` on Windows). It reads the live sitemap and pings api.indexnow.org. HTTP 200/202 = accepted.
- Google Analytics 4 (added 22 Dec 2026): `src/utils/analytics.js` + `analyticsScrub.js`. Live site only, not admin. Every request from the Google tag is filtered before it leaves the browser (only our page views and time-on-page, cleaned addresses), so the GA settings cannot leak data. To record a new event later, allow it in `analyticsScrub.js`. Keep Enhanced measurement OFF anyway.
- Not added: Microsoft Clarity (records screens; needs masking and CSP rules first).

## "Best burger Sabah" targeting, 22 Dec 2026
- Home title, description, About text and one FAQ use the phrase as a question, not a claim. No "best" claim in structured data. "Smash burger" stays banned.
- What moves "best burger" searches is Google Business Profile: real reviews, photos, hours.
