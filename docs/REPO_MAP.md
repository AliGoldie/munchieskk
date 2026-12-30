# Repo map: where everything lives

One page so anyone (Ali, a developer, an AI agent) can find things fast. Updated 21 Oct 2026.

## Top folder

| Path | What it is |
|---|---|
| `AGENTS.md` | Rules for any AI agent working here. Read first. (`GEMINI.md` just points to it.) |
| `README.md` | Short intro and how to run the site locally. |
| `src/` | The website's code (React). |
| `public/` | Files served as-is: web images, icons, `manifest.webmanifest`, `sw.js`. |
| `supabase/` | Database: migrations, tests, and Loyverse edge functions. |
| `docs/` | Rules, briefs and audits (see below). |
| `tests/e2e/` | Browser tests (Playwright), run in CI. |
| `scripts/` | Build helpers: SEO pre-render, image resizing. |
| `design-originals/` | Source artwork (mascot, game art, mock-ups). **Not used by the site.** |
| `vercel.json` | Hosting: redirects, security headers (CSP), caching. |
| `.github/workflows/ci.yml` | Checks run on every PR: lint, build, database tests, browser tests. |

## The website (`src/`)

| Path | What it is |
|---|---|
| `src/pages/` | One file per page: `Home`, `Menu`, `Cart`, `Payment`, `OrderStatus`, `Loyalty`, `Arcade`, `Leaderboard`, `Profile`, `Catering`, `Location`, `Privacy`, `Login`, `Signup`, `ResetPassword`. |
| `src/config/seoConfig.js`, `seoSchema.js`, `faq.js`, `scripts/prerender-seo.mjs`, `scripts/menu-html.mjs` | Search-engine setup. Titles, descriptions and sitemap dates per page; business and FAQ data for Google; at build time the live menu (names and prices) is written into the page source of `/` and `/menu`. |
| `src/pages/Admin.jsx` | The whole staff dashboard (very large; one section per sidebar tab). `AdminReports.jsx` is the PDF reports page. |
| `src/components/` | Shared pieces (`PromoBanner` is the one banner look used on Menu, Loyalty and Arcade; `InstallPrompt` is the "install the app" banner shown by the layout): `RankCard`, `CheckoutRewards`, game modals (`TrexRunnerModal`, `SpeedGrabModal`, `MunchManModal`; `GameTopScore` is the shared top-score line on their end screens), and admin panels (`Admin*.jsx`). |
| `src/contexts/StoreContext.jsx` | Loads the menu, add-ons, rewards, shop settings and orders from the database, and holds the cart. |
| `src/contexts/AuthContext.jsx` | Sign-in and the current user. |
| `src/utils/` | Small helpers (reward rules, time zone, points maths, images). |
| `src/config/` | Settings: Supabase client, SEO text, reward names ("Monsta Coins", "Burger XP"). |
| `src/hooks/` | `useInstallApp` (PWA install), `useCountUp`. |

## The database (`supabase/`)

| Path | What it is |
|---|---|
| `supabase/migrations/` | Every database change, applied in filename order. **Never edit or rename one**; add a new file with a later date. Ali runs them by hand in the Supabase SQL editor. |
| `supabase/tests/` | One test file per rule (`*.test.sql`). Run with `npm run test:db`. |
| `supabase/functions/` | Loyverse till integration (price sync, webhook, login). Webhook refunds and cancelled receipts mark the original order refunded (migration 20261229000000); they are never sales. Test: `npm run test:webhook`. |

Where key business data lives:
- **Menu and add-ons:** `menu_items`, `addons` (public, the menu has to be readable).
- **Cost prices:** `item_costs`, **admin-only**. Never put a cost back on a public table.
- **Recipes and ingredients:** `ingredients`, `recipe_items`, admin-only. Ingredient stock follows orders through triggers on `orders` (`20261228000000_ingredient_auto_stock.sql`): `order_ingredient_usage` records what each order took, `meat_stock_map` says which ingredient a chosen meat uses. Recipe contents stay in the database only, never in the repo.
- **Orders and points:** `orders` (points per order), `profiles` (balance), `engagement_points_log` (share, referral, game bonuses); rules in SECURITY DEFINER functions.
- **Rewards:** `loyalty_prizes` (Prize Vault items and rank perks).
- **Data guards:** the database refuses negative stock, prices, order totals and coin balances (`20261106000000_data_guards.sql`).
- **Meat swaps:** `meat_ladder` (beef 0, chicken +RM1, lamb +RM2) and `swap_slots` (each burger's slots; public). Priced on the server by `price_meat_choices()` inside `place_order()`; rules and screens are in `src/utils/meatSwaps.js` and `src/components/MeatChoices.jsx`. Recipes and per-meat stock are admin-only (never in the repo).

## Docs (`docs/`)

| File | Read it for |
|---|---|
| `POINTS_SYSTEM.md` | The loyalty rules. Source of truth. |
| `CONTENT_TEAM_SYNC.md` | What is live / undecided, for the content and marketing teams. Their agents read it every session. |
| `ARCADE_CONTEST_FOR_CONTENT_TEAM.md` | The monthly arcade contest, in plain words. |
| `FINANCE_BRIEF.md` | Numbers for the finance decisions (reward prices, costs). |
| `SEO_PLAYBOOK.md` | Technical SEO done in code, plus the non-code checklist. |
| `SECURITY_AUDIT_2026-10.md`, `POINTS_AUDIT_2026-10.md` | Past audits. |
| `DESIGN_CHECKLIST.md` | Short checklist for customer-facing screen changes (phone width, focus, states, motion). Not a rulebook. |
| `PAYMENTS_PLAN.md` | Online payment design, what is built, what is left, gateway notes. |
| `IDEAS_AUTOMATION.md` | Saved wish list of automations (daily summary, ready-for-pickup message, review prompts), rated for us. Nothing built. |
| `SOFT_LAUNCH_CHECKLIST.md` | Tick list for the friends-and-family test before opening to the public. |
| `REPO_MAP.md` | This page. |
| `marketing/README.md` | Pointer to the `content-team` repo, where campaigns live. |
| `archive/` | Old material kept for history. **Not current.** Includes a pre-launch data-wipe script marked DO NOT RUN. |

## Branches

`main` is the live site. Every change is made on its own branch and merged by PR when Ali says "open and merge". Automated cloud sessions get a random branch name such as `claude/blissful-ptolemy-jzt6g2`; the name means nothing, it is just that session's workspace.
