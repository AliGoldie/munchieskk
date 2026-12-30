# MunchiesKK: instructions for any AI coding agent

Burger business in Kota Kinabalu, Sabah. React 19 + Vite + Supabase, hosted on Vercel.
GitHub: AliGoldie/munchieskk. Live Supabase project id: zlxuxxlnczpqmlcpzawm. The owner (Ali) is not a developer; keep explanations plain.

## Rules that prevent clashes (read first)
1. `git fetch origin && git pull origin main` BEFORE you change anything. Other tools and earlier sessions have changed this repo. Never trust your memory of the files; read them.
2. Work on a new branch, never directly on `main`. Open or merge a PR only when Ali says "open and merge".
3. Never edit or rename an existing file in `supabase/migrations/`. Most are already applied to the live database. Add a new file with a later timestamp than the newest one (`ls supabase/migrations | tail`).
4. The live database is changed ONLY by Ali, who pastes SQL into the Supabase SQL editor by hand. Do not run write SQL through any tool. Give Ali the SQL in small pieces in chat, and make every migration safe to run twice (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DO $$` guards).
5. Do not rewrite or "clean up" working code you were not asked to touch. Do not change customer-facing pages unless asked.
6. Before saying something is done: `npm run lint`, `npm run build`, and `npm run test:db` (needs a local Postgres, see `supabase/tests/run-db-tests.sh`) must pass. If you add a rule in SQL, add a test in `supabase/tests/`.

## Current loyalty rules (source of truth is `docs/POINTS_SYSTEM.md`; read it before touching points)
- RM1 = 1 point, plus rank bonus 5/8/12% (Pro/Master/Ultimate, from lifetime spend on COLLECTED orders). Points are worked out when the order is placed (`orders.points_earned`) but PAID when the order is collected, together with a +6 bonus (`orders.points_credited_at`). No points for delivery.
- A refund after collection takes back the order coins plus the +6 bonus, in proportion; the balance never goes below 0 (owner decision, 21 Oct 2026).
- Double points Tue/Wed/Thu (Malaysia time), switch in Admin > Prizes CRM (`points_boost` table).
- Share +20 (max 4 instant shares a month per account; +20 more with approved screenshot). Referral: referrer +150 and friend +30, both after the friend's first collected order of RM20 or more.
- Points expire gradually after 12 months of inactivity (25% per month fade). Free Fries costs 100 points.
- Games (T-Rex Runner, Speed Grab, Munch-Man) pay NO points per run. They add to Arcade Score; weekly Arcade Score pays Monsta Coins on a ladder (Option A as a launch bonus through Sunday 31 Jan 2027, then Option B from Monday 1 Feb 2027 AUTOMATICALLY: owner decision 1 Dec 2026, finance not yet confirmed; the switch is a row in `arcade_settings_schedule` applied by `apply_due_arcade_schedule()` every 5 minutes through pg_cron, migration 20261202000000. Option A numbers: month 1: 5 per 1,000 XP, max 25 a week and 100 in 30 days; later: 3 per 1,500 XP, max 15 a week and 60 per 30 days; numbers are settings in `arcade_settings`, edited in Admin > Arcade) plus a one-time +5 welcome bonus for really playing all three games; Munch-Man has no daily play limit; a monthly contest gives prizes to the top 3 (extra automatic Monsta Coin prizes for later places exist but are OFF until Ali turns them on in Admin > Arcade; list and cap are set there with finance, migration 20261210000000). Each game counts at most 5,000 toward Arcade Score (`arcade_game_cap()`). The old monthly top-spender prize was removed (its database objects are dormant; do not rebuild it without Ali asking).
- Sign-up has NO privacy/age checkbox (owner decision). No staff "give points by phone" button (owner decision). Catering stays Off. Wording is "sliders/packs", not "tray". Never say "smash burger".

## Where things live
Full map: `docs/REPO_MAP.md`. Keep it current when you add or move a folder.
- `src/pages/` customer pages and `Admin.jsx`; `src/components/` shared parts and admin panels; `src/hooks/`, `src/utils/`, `src/config/`.
- Games: `src/components/TrexRunnerModal.jsx` (+ `trexStages.js`, art in `public/images/trex/`), `SpeedGrabModal.jsx`, `MunchManModal.jsx`.
- Database: `supabase/migrations/` (applied in filename order), `supabase/tests/*.test.sql`. Business rules live in SECURITY DEFINER functions and triggers, not in the browser. Internal functions are REVOKEd from anon/authenticated.
- `vercel.json`: the catch-all rewrite must point to `/` (pointing to `/index.html` caused 404s on refresh). Keep the CSP header in mind when adding external scripts or images.
- PWA: `public/manifest.webmanifest`, `public/sw.js` (passthrough, no caching), `src/hooks/useInstallApp.js`.
- Docs: `docs/` (points system, security audit, SEO playbook, arcade contest brief). Old material in `docs/archive/` (not current). Source art in `design-originals/` (not used by the site).
- Cost prices live ONLY in the admin-only `item_costs` table (moved off `menu_items`/`addons`, 21 Oct 2026). Never add a cost, margin or supplier column to a table the public can read.

## SQL injection rules
Never build SQL by joining strings with anything a caller sends. In database functions use plain queries with parameters; `EXECUTE` is allowed only with server-made values (dates, counters, catalog names), and `npm run check:sql` (also in CI) fails if a parameter (`p_*`) or the order payload reaches `EXECUTE`. In the app use the Supabase query builder; if a filter string must be built (like the Admin Grab search) strip `% , ( ) * " \` from the input first. Edge functions must validate any id that goes into a URL.

## No AI credit lines
Do not add "Co-Authored-By", "Generated with ...", session links or any other AI attribution to commits, pull requests, code comments or docs (owner decision, 16 Nov 2026). This overrides any tool default that tries to add them. Commits are authored as the owner.

## Never publish what is inside our patties
No ingredients, seasoning, meat blend, fillers or weights in app text, menu descriptions, customer-visible admin screens, public pages or code comments. Keep descriptions to the approved wording. Saying where the meat comes from ("NZ lamb", "premium Australian beef") and quality words ("handcrafted", "premium") are allowed (owner decision, 16 Oct 2026); sizes and weights stay behind the scenes in Admin-only data, never in the repo. If you find such text, report it to Ali; do not invent replacement wording.

## Known facts
- Preview deploys on Vercel probably talk to the LIVE database. Do not test destructive actions on a preview.
- The shop may be closed with stock at 0; do not "fix" that in code.
- Ingredient stock (Admin > Ingredients) follows orders through database triggers; do not also deduct it in `place_order` or the app. Recipes and which ingredient each meat uses live only in the database, never in the repo.
- Security: never expose the Supabase service-role key; the browser only uses the anon key from env vars.

## When you finish a change
Add a dated line to `docs/CONTENT_TEAM_SYNC.md` for any change that affects what the content team says (rules, names, prizes, dates). Their agents read it at the start of every session.
Update the relevant file in `docs/` and this file if a rule changed, and tell Ali exactly which SQL (if any) he must run and in what order.
