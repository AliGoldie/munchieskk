# MunchiesKK points system: brief for the content team

Updated 14 Oct 2026 from the live app and database; Quick reference added 24 Nov 2026. Numbers can change: check
with the owner before printing anything permanent. Items marked
**(confirm live)** need the owner's OK before you announce them.

## Quick reference (24 Nov 2026, worked out from the live code; this file is the one source of truth)

- **Points maths, in this order:** the order total in whole RM (rounded to the nearest RM) x the double-day multiplier (x2 on Tue/Wed/Thu, Malaysia time) x (1 + rank bonus %), then rounded to the nearest whole point (half rounds up). Example: Ultimate (+12%) on a Tuesday earns **2 x 1.12 = 2.24x**, not 2.12x.
- **The +6 collection bonus is flat.** It is never doubled and never gets the rank bonus. It is paid when the order is collected.
- **One reward OR one perk per order, never both.** A rank perk counts as the one reward on that order. A second reward on the same order is refused by the database.
- **The minimum order to use a reward is set per reward** (table below: RM12, RM15, RM20 or RM30; finance reply, Dec 2026). It is checked against the order total: items and add-ons, after any promo discount. No SST or packaging line exists in the order today. If one is ever added, the rule needs a new decision first.
- **Arcade Score and Burger XP use the same numbers.** XP is what one run scores. Arcade Score is the sum of your best score in each game (each game counts at most 5,000). The weekly coin ladder uses that week's best scores the same way. For finance, the ladder maximums are the cost cap: 25 a week and 100 in the first 30 days, then 15 a week and 60 in any 30 days.
- **"Really playing" (the one-time +5 welcome bonus)** means each of the three games has one run of at least **15 seconds** (timed by the server) with a minimum score: T-Rex 300, Speed Grab 200, Munch-Man 300. These are settings in Admin > Arcade.
- **Prize prices:** the point prices in the tables below are the standard values. The "Plan v2" values (Ice BB 250, Mushy2 500, platter 2,000) are a switch that is OFF. Check Admin > Prizes for what is live.
- **Not decided:** the finance confirmation of the weekly coin ladder (Option A until 31 Jan 2027, then Option B), Mushy2 and platter point prices, the rank-perk minimum orders (still RM20 / RM30, finance did not list them), online payments (built, switched off).
- Outside chats that cannot read this repo get a dated copy of this block. That copy is a snapshot, never a maintained file.

## The one-line version

**Earn points on every order you collect, plus bonus points for sharing and inviting
friends. Spend them on free food. Rank up the more you order. Play the arcade to win
monthly prizes.**

## Step by step: what happens to one customer

1. **Sign up** (free). Nothing is paid yet. If a friend invited them, the link or code is saved.
2. **Place an order in the app.** The payment page shows the points they will earn
   (1 point per RM1, **double on Tuesday to Thursday**, plus a rank bonus once they are Pro or higher).
   No points are paid at this step.
3. **Collect the order.** Only now the points are added: the order points **plus 6 bonus points**.
   If the order is cancelled before collection, no points were ever added, so nothing is lost.
4. **Share the meal** (optional): **+20** after sharing (at most 4 of these a month per account), **+20 more** if a screenshot of the public post is approved.
5. **Invite a friend** (optional): when the friend's **first collected order is RM20 or more**,
   the inviter gets **+150** and the friend gets **+30**.
6. **Spend points** at checkout on the Prize Vault (Free Cheese 50, Free Egg 60, **Free Fries 100**, and more).
7. **Play the arcade** (optional): games give **no points per run**. They build an **Arcade Score**.
   Burger XP earned in a week pays **Monsta Coins on a ladder** (see below), plus a one-time **+5 welcome bonus** for really playing all three games. The **top 3 in the month win free food**.
8. **Rank up**: lifetime spend on collected orders decides the rank (Rookie to Ultimate), which adds bonus points.
9. **Stay active**: points fade only after 12 months with no activity, 25% a month. Any order stops it.

## How customers EARN points

| How | Points | Rules to mention |
|---|---|---|
| **Order in the app** | **1 point per RM1 spent** | Food total actually paid. Orders must be placed in the app (munchieskk.my). Counter sales rung up in Loyverse do not earn app points. **The points are added when the order is collected**, not when it is placed. A cancelled order earns nothing. |
| **Optional limit per order** | **Off** | A setting (`points_boost.max_coins_per_order`) can limit the Monsta Coins one order earns, as a safety net. It is switched on only by the owner. When on, the +6 collection bonus is still added on top. Do not mention it in posts unless Ali turns it on. |
| **Double points days** | **2x order points on Tuesday, Wednesday and Thursday** | Based on the day the order is placed (Malaysia time). The owner can change the days or switch it off, so confirm before posting. Rank bonus is added on top. |
| **Collect your order** | **+6** | Once per order, paid together with the order points when the order is collected. |
| **Share your food** | **+20** | Tap Instagram / Facebook / TikTok after collecting. Once per order, and at most 4 a month per account (Malaysia time). The tap cannot check that a post was made, so the cap limits it; the screenshot bonus is checked by staff. |
| **Share + screenshot** | **40 in total** (+20 more) | Upload a screenshot of the public post (tag @munchieskk). Points are added after we approve it. Send it within 14 days of the order. |
| **Invite a friend** | **+150 for you, +30 for them** | Friend signs up with your link or code. The 150 is paid when their **first collected order of RM20 or more** is done. Max 5 friends per person. **The friend's 30 points are paid at the same moment**, after their first collected order of RM20 or more (not at sign-up). |
| **Rank bonus** | **+5% / +8% / +12%** extra points on every order | Pro / Master / Ultimate ranks only (see Burger Ranks). |
| **Play the arcade (T-Rex Runner, Speed Grab, Munch-Man)** | **No loyalty points per run or win.** Your runs build your **Arcade Score** (see below). | Weekly Monsta Coins ladder and a one-time welcome bonus; top scores win free food. |

**Arcade bonus rules (say this clearly):**
- The only loyalty points from games are the **weekly Monsta Coins ladder** and the **one-time +5 welcome bonus**. All numbers are settings in Admin > Arcade (table `arcade_settings`); the defaults are below.
- **Month 1 = the first 30 days of an account** (no order needed). **After that** the ladder needs a collected order in the last 30 days.
- Munch-Man can be played **as often as you like** (3 lives per run). Extra plays only help if they beat your best score. The daily streak is just a badge.

## How customers SPEND points

Rewards in the Prize Vault (confirm the current list in Admin > Prizes before
announcing; rewards show "Out of stock" until the item is back in stock):

| Reward | Points | Minimum order |
|---|---|---|
| Free Cheese (add-on) | **50** | RM12 |
| Free Egg (add-on) | **60** | RM12 |
| FREE FRIES | **100** | RM12 |
| Ice BB | **350** | RM15 |
| Free Mushy2 | **800** | RM20 |
| Free Kawan MONSTA platter | **3,000** | RM30 (stays RM30 after 31 Dec 2026) |

**Reward price changes** (owner decision, 21 Oct 2026). A reward's Monsta Coin
price **never goes up**. It can be **lowered on a set date**: staff set the new price
and the date in Admin > Prizes CRM ("Schedule price drop"). The date must be at
least **30 days ahead**, and customers see a "Lower prices coming" notice on the
Loyalty page and at checkout until then. On the date (Malaysia time) the new
price takes over by itself. The database refuses a scheduled price that is not
lower, or a date with less than 30 days' notice.

**Claim at checkout.** On the payment page, tick "Use your points" and pick one
reward. It is added to the order at **RM0.00** (or as a free add-on on a
burger). Points are taken when the order is placed and **given back if the
order is cancelled**. **One reward per order**, and only when the order is placed.

**There are no counter codes for rewards any more** (owner decision, 20 Oct 2026).
Rewards are claimed in the app at checkout only, so every reward comes with a real
paid order (RM20 minimum, RM30 for the platter), shows as a RM0 line, takes stock,
and the kitchen is notified like any order. In the Prize Vault the button now says
"Use at checkout". (Arcade contest prizes are different: winners still show their
claim code at the counter.)

## Arcade Score, weekly coin ladder and the monthly arcade contest

**Arcade Score is not points.** It cannot be spent. It only decides the contest ranking and the weekly coin ladder.
Say it that way: *points buy food, Arcade Score wins prizes.* It applies to all three arcade games
(T-Rex Runner, Speed Grab and Munch-Man).

- **What counts:** your **best score in each of the three games, added together**. Each game counts **at most 5,000** (so 15,000 is the top Arcade Score). Playing more only helps if you beat your best.
- **T-Rex Runner bonus:** running through a landmark gate (a glowing arch at the start of each landmark) adds **+50 Burger XP**. Burgers collected add a little XP too. From the second landmark, jumping on a little pickle walker squashes it for **+10 Burger XP** and a bounce; spring pads throw you high toward a few burgers.
- **Leaderboard:** a public board (also on the Arcade page, top three) ranks players by Burger XP, for **each game and overall**, for **this week, this month and all time**. Players can pick a **nickname** in their Profile (3 to 14 characters, rude words blocked); without one their **first name** is shown. A player can **hide** themselves. Staff accounts never appear. It is a bragging board: the only prizes are still the contest's.
- **Three lives** in every game: a crash costs a life, and the run carries on.
- **Weekly Monsta Coins ladder** (Monday to Sunday, Malaysia time; the week's XP is the sum of each game's best score that week). Defaults (all settings):
  - **Month 1:** 5 coins for every 1,000 XP, at most **25 a week**, at most **100 in the first 30 days**.
  - **Month 2 onward** (needs a collected order in the last 30 days): 3 coins for every 1,500 XP, at most **15 a week**, at most **60 in any 30 days**.
  - These are **Option A**, a launch bonus for **December 2026 and January 2027**. From **Monday 1 February 2027** the system switches **automatically** to **Option B** (owner decision, 1 Dec 2026): month 1 pays 3 coins per 1,000 XP (at most 15 a week, 60 in the first 30 days); later it pays 2 coins per 1,500 XP (at most 10 a week, 40 in any 30 days). Finance has not confirmed either option yet.
  - Limits are enforced by the database, not the browser. Coins are paid as the rungs are reached during the week.
- **Welcome bonus:** **+5 Monsta Coins once per account** after a real run in each of the three games (at least **15 seconds** each, and at least 300 / 200 / 300 Burger XP in T-Rex Runner / Speed Grab / Munch-Man). The run time is measured by the server.
- **Speed Grab:** starts at 45 seconds, **+3 seconds for every 10 correct taps in a row**, never more than 90 seconds, 3-2-1 countdown, gentle start. Stops counting at 5,000.
- **Monthly arcade contest:** one contest a month, running the whole calendar month. The **top 3** win free food
  (the plan: 1st a burger, 2nd fries, 3rd a drink; the owner can change the prizes for each contest).
  - Ties go to whoever reached their score first. **One account per phone number.** A minimum score applies (300 by default).
  - Winners are picked automatically when the contest ends. Only **first names** are shown. Winners show a claim code at the counter
    (claimed **with any order of RM10 or more**; the claim window is set per contest: **90 days** for the first contest).
  - Scores are checked: impossible scores are not counted, and staff check the top players in person.
  - **Extra coin prizes (places 4 onward, migration 20261210000000):** OFF until the owner switches it on in Admin > Arcade. When a contest ends, the next
    qualifying players are paid Monsta Coins automatically, by position, from a list the owner edits (coins for place 4, 5, 6 and so on) with a hard cap on the
    total per contest (paying stops before the cap is crossed; a list over the cap cannot be saved). To qualify: the contest's minimum score, a COLLECTED order placed
    during the contest, a normal (non-staff) account, one account per phone number. Nobody hands anything over. Each payment is recorded once in
    `arcade_contest_coin_awards`. The starting list and cap were set with finance; the values live in `arcade_settings` and Admin, not in this file.
- **Munch-Man matches the other two games:** no points for a win or a streak (the streak is only a badge). Its score counts toward Arcade Score.
- **Do not say** that T-Rex Runner or Speed Grab give loyalty points for every personal best. They no longer do.

For the full plain-language explanation, see `docs/ARCADE_CONTEST_FOR_CONTENT_TEAM.md`.

## Burger Ranks

A customer's rank comes from their **lifetime spend on collected orders**
(refunds subtracted). **Games, shares and referrals never change a rank.**

| Rank | Lifetime spend | Rewards per month | Bonus points on orders |
|---|---|---|---|
| Rookie | RM0 | 1 | none |
| Regular | RM100 | 2 | none |
| Pro | RM300 | 3 | +5% |
| Master | RM600 | 4 | +8% |
| Ultimate | RM1,200 | 5 | +12% |

(These thresholds were approved on 16 Oct 2026 and go live when the owner runs the rank SQL; the older ladder was RM200 / 850 / 1,500 / 3,000.)

**Refunds after collection.** A refund takes back the same share of the order's Monsta Coins **plus the +6 collection bonus**: a full refund returns everything, a half refund returns half, and undoing a refund gives back exactly what was taken. If the customer has already spent the coins, the balance **stops at 0** (no negative balance; the shop absorbs that loss). A refund does not lower a rank.

**Ranks never go down.** The app remembers the highest rank a customer reached. A refund, or a later change to the thresholds, never takes a rank away.

**Rank perks.** Claimed on a paid order at checkout, as the one reward for that order (order RM20 or more, RM30 for the platter). A perk costs no points and does **not** use up the monthly rewards. A higher rank keeps the lower perks. Cancelling the order gives the perk back.

| Rank | Perk | How often |
|---|---|---|
| Regular | Free Cheese add-on | once |
| Pro | Birthday Ice BB | once a year, in the birthday month (month and day only, optional, saved once) |
| Master | Free Egg add-on | every month |
| Ultimate | Free Kawan MONSTA platter | once a year |

- Rewards per month counts claims in a calendar month (Malaysia time). A cancelled claim gives its slot back.
- Cancelling an order takes back exactly the points it earned, bonus included.
- The app shows each customer their own rank, progress to the next one and the full ladder in a pop-up. (Do not post the thresholds as a public leaderboard.)

## Points expiry (new)

- Points **expire only if the account is inactive for 12 months**. An order, a game score or claiming a reward each restart the clock.
- It is **gradual, not a sudden wipe**: after 12 months of no activity, the balance drops by **25% a month** until it is gone (4 months). **Any order stops it straight away.**
- We remind customers: a banner in the app from month 11, and a personal WhatsApp message from us for customers who left a phone number.
- **Rank never expires** (it is based on spend). Only the points balance fades.

Safe wording: "Points expire after 12 months of no activity. Order once a year and you never lose a point."

## Handy examples (all real, safe to use)

- "Spend RM25, earn **25 points**. Collect it for **6 more**. That is 31 points from one burger meal. On a **Tuesday to Thursday** it is **56**."
- "Share your meal for **20 points**, send us the screenshot and make it **40**."
- "Bring a friend: you get **150**, they get **30** to start."
- "**Free fries** from just **100 points**. **Free egg** from 60."
- "Ice BB for **350 points**. The big one: a **Kawan MONSTA platter** for **3,000**."
- "New here? Play the arcade free and earn weekly Monsta Coins while you wait."

## Install the app (new)

On the order page and the Profile page there is an **Install app** button. One tap puts the MunchiesKK icon on the phone's home screen.
On iPhone the app shows a short hint (Share, then Add to Home Screen). Nothing is downloaded from an app store.

## Do NOT promise or mention

- **Bronze / Silver / Gold** or any perks not listed above. The ranks are Rookie, Regular, Pro, Master, Ultimate.
- **A free burger.** No plain burger reward exists. Only the items in the table above.
- **Points for counter (Loyverse) purchases.** Only app orders earn points for now.
- **"Points never expire."** They fade after 12 months of no activity (above).
- **Points for every game win, or a streak bonus.** Games only pay through the weekly coin ladder and the one-time welcome bonus.
- **Any reward, price or discount not in this document.** No "RM5 off" or percent-off codes for points.
- **A rank leaderboard or other customers' spend.** Monthly winners are first name only.
- **A "top spender" monthly prize.** It has been removed. The only monthly prize is the arcade contest.

## Best days to push

Weekdays are the quietest, so **Tuesday to Thursday double points** is the natural promotion.
It is on now, but the owner can switch it off or change the days in Admin, so confirm before posting.

## Before you post

Ask the owner to confirm the latest update is live (points at collection, double
points days, ranks, 12-month expiry, fries at 100, the first arcade contest, planned for December) and that stock is back on, because rewards show
"Out of stock" while the shop is closed or an item is at 0.
