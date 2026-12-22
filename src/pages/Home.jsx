import { HOME_FAQ } from '../config/faq';
import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight, Gamepad2, Star, Users } from 'lucide-react';
import { useStore } from '../contexts/StoreContext';
import { useAuth } from '../contexts/AuthContext';
import { getItemPoints } from '../utils/pointsCalculator';
import { ordersToGoText } from '../utils/ordersToReward';
import { formatTime12Hour, getMalaysiaNow } from '../utils/timeUtils';
import { loyaltyConfig } from '../config/loyaltyConfig';
import { siteConfig } from '../config/siteConfig';
import ItemModal from '../components/ItemModal';
import Modal from '../components/Modal';
import { BurgerIcon } from '../components/icons';
import PromoBanner from '../components/PromoBanner';
import { InstagramIcon, FacebookIcon, TiktokIcon } from '../components/SocialIcons';
import './Home.css';
import { thumbSrc, mediumSrc, cardSrc, loadFirst, onThumbError } from '../utils/imageVariants';

// Must match the <link rel="preload"> that scripts/prerender-seo.mjs writes.
const HERO_FALLBACK = '/images/md/hero_burger.webp';
const SOCIAL_ICONS = { instagram: InstagramIcon, facebook: FacebookIcon, tiktok: TiktokIcon };

// Category tag colors for the typographic menu -- text color on a dark
// pill, matching the actual 1b prototype (colored label text, not a
// colored pill fill). BBQ/PLATTERS/SIDES aren't specified in the
// prototype beyond PREMIUM/DRINKS, so they're picked from the same
// --munchies-* palette for a consistent family.
const CATEGORY_TAG_COLOR = {
  BBQ: 'var(--munchies-orange)',
  PREMIUM: 'var(--munchies-premium)',
  PLATTERS: 'var(--munchies-green-light)',
  SIDES: 'var(--munchies-yellow)',
  DRINKS: 'var(--munchies-blue)',
};
const CATEGORY_ORDER = ['BBQ', 'PREMIUM', 'PLATTERS', 'SIDES', 'DRINKS'];

// Real reviews from the Penampang Google Business listing (Munchies KK,
// 4.5 stars / 76 reviews), pulled 2026-09-18. Not live data -- update this
// list by hand if the business wants fresher quotes rotated in.
const GOOGLE_RATING = 4.5;
const GOOGLE_REVIEW_COUNT = 76;
const REVIEWS = [
  { quote: `About as close to burger heaven as you're going to get short of dying.`, author: 'Nor kron', dark: false },
  { quote: `It tasted absolutely delicious and the service was v good... Have ordered 4x from them and will definitely come back for more. Highly recommend the place.`, author: 'Mich. L.', dark: true },
  { quote: `5 star burger... the juiciness of the patty, the fresh vegetables, the cheese... you just can't stop eating after one bite.`, author: 'Queen Deziree', dark: false },
];

function findByName(menu, name) {
  const needle = name.toLowerCase();
  return menu.find(m => m.name?.toLowerCase() === needle);
}

function findByPattern(list, pattern) {
  return list.find(x => pattern.test(x.name || ''));
}

export default function Home() {
  const {
    menu, menuLoadError, addons, isPromoActive,
    points, orders, loyaltyPrizes, shopSettings, isShopOpenNow,
  } = useStore();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [selectedItem, setSelectedItem] = useState(null);
  const [dealCountdown, setDealCountdown] = useState('');

  // ---- Hero / sticky bar: one fixed signature item, not a rotation ----
  // Menu not here yet (and not failed): show placeholders, not nothing.
  const menuLoading = (menu?.length ?? 0) === 0 && !menuLoadError;
  const heroItem = useMemo(
    () => findByName(menu, 'Sumandak Burger') || menu[0],
    [menu]
  );

  // The hero starts on the local photo (preloaded in the page head, so it
  // paints straight away) and swaps to the menu's signature photo only once
  // that has finished downloading -- no blank hero while Supabase answers.
  const [heroBg, setHeroBg] = useState(HERO_FALLBACK);
  useEffect(() => {
    if (!heroItem?.image) return undefined;
    let cancelled = false;
    loadFirst([cardSrc(heroItem.image), mediumSrc(heroItem.image)]).then((url) => {
      if (!cancelled && url) setHeroBg(url);
    });
    return () => { cancelled = true; };
  }, [heroItem?.image]);

  // ---- Real open/closed status (no fake urgency) ----
  // Sabah's wall-clock day, not the visitor's local one -- see getMalaysiaNow.
  const todayKey = getMalaysiaNow().dayKey;
  const todaySchedule = shopSettings?.weeklySchedule?.[todayKey];
  const openStr = todaySchedule?.enabled === false ? null : (todaySchedule?.open || shopSettings?.openingTime);
  const closeStr = todaySchedule?.enabled === false ? null : (todaySchedule?.close || shopSettings?.closingTime);
  const shopOpen = isShopOpenNow();

  // ---- Real deal countdown: soonest-ending active promo, or nothing ----
  const soonestPromoEnd = useMemo(() => {
    const ends = menu
      .filter(isPromoActive)
      .map(m => m.promo_end && new Date(m.promo_end))
      .filter(Boolean);
    if (ends.length === 0) return null;
    return new Date(Math.min(...ends.map(d => d.getTime())));
  }, [menu, isPromoActive]);

  useEffect(() => {
    if (!soonestPromoEnd) { setDealCountdown(''); return; }
    const tick = () => {
      const diff = Math.max(0, soonestPromoEnd.getTime() - Date.now());
      const h = Math.floor(diff / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setDealCountdown(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [soonestPromoEnd]);

  // ---- Reviews: static stacked cards (no auto-scroll -- reverted per
  // owner feedback, this reads better than a scrolling rail). Clicking one
  // still opens the "leave us a review" popup. ----
  const [reviewCTAOpen, setReviewCTAOpen] = useState(false);

  // ---- Craving rail: real items, matched by name ----
  const cravingNames = ['Jucy Bae', 'Monsta Fries', 'Kawan Monsta', 'CZ Chix Burger', 'MONSTA Platter'];
  const cravingItems = cravingNames
    .map(n => findByName(menu, n))
    .filter(Boolean);

  // ---- "RM 6 turns any burger into a meal" -- live arithmetic, not literals ----
  const comboAddon = findByPattern(addons, /combo.*fries|fries.*combo/i) || findByPattern(addons, /combo/i);
  const regularFries = findByName(menu, 'Regular Fries');
  const pepsi = findByName(menu, 'Pepsi');
  const comboPrice = comboAddon?.price ?? null;
  const separatePrice = (regularFries?.price ?? 0) + (pepsi?.price ?? 0);
  const comboSavings = comboPrice != null ? separatePrice - comboPrice : null;

  const mealLadderNames = ['BBQ Eggy', 'BBQ Beef', 'Sumandak Burger', 'Jucy Bae'];
  const mealLadder = mealLadderNames
    .map(n => findByName(menu, n))
    .filter(Boolean)
    .map(item => ({ item, withSet: comboPrice != null ? item.price + comboPrice : null }));
  const cheapestMeal = mealLadder.reduce((min, cur) => (
    cur.withSet != null && (min == null || cur.withSet < min.withSet) ? cur : min
  ), null);

  const kawanMonsta = findByName(menu, 'Kawan Monsta');
  const kawanPerHead = kawanMonsta ? kawanMonsta.price / 3 : null; // feeds 2-3: the best-case (3 people) per-head price

  // ---- Arcade / loyalty vault -- real prize + real points ----
  const userPoints = points || 0;
  // Prizes arrive cheapest-first (active ones only), so [0] is the first reward within reach.
  const sortedPrizes = [...loyaltyPrizes].sort((a, b) => a.points_cost - b.points_cost);
  const firstPrize = sortedPrizes[0] || null;
  // The vault shows the NEXT reward the customer cannot afford yet (so the goal always feels close).
  // Once they can afford everything it shows the top reward as ready.
  const nextPrize = sortedPrizes.find(p => p.points_cost > userPoints) || null;
  const topPrize = sortedPrizes[sortedPrizes.length - 1] || null;
  const vaultPrize = nextPrize || topPrize;
  const vaultTarget = vaultPrize?.points_cost ?? null;
  const readyPrize = [...sortedPrizes].reverse().find(p => p.points_cost <= userPoints) || null;
  const pointsAway = nextPrize ? Math.max(0, nextPrize.points_cost - userPoints) : 0;
  const vaultProgress = vaultTarget ? Math.min(100, Math.round((userPoints / vaultTarget) * 100)) : 0;

  // ---- Full real menu, grouped for the typographic list ----
  const menuByCategory = useMemo(() => {
    const groups = {};
    for (const item of menu) {
      const cat = (item.category || '').toUpperCase();
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(item);
    }
    return groups;
  }, [menu]);
  const orderedCategories = [
    ...CATEGORY_ORDER.filter(c => menuByCategory[c]?.length),
    ...Object.keys(menuByCategory).filter(c => !CATEGORY_ORDER.includes(c)),
  ];

  const money = (cents) => (cents / 100).toFixed(2);
  const cookTimeMin = Math.round(loyaltyConfig.DEFAULT_COOK_TIME_SECONDS / 60);

  const openItem = (item) => setSelectedItem(item);

  return (
    <div className="craving-page">
      {/* ================= HERO ================= */}
      <section
        className="c-hero"
        style={{ backgroundImage: `url('${heroBg}')` }}
      >
        <div className="c-hero-scrim" />
        <img src="/images/Trex.png" alt="" className="c-hero-mascot" aria-hidden="true" width="180" height="121" />
        <div className="c-hero-content">
          <p className="c-eyebrow">MADE WITH LOVE TO SATISFY YOUR HUNGER</p>
          <h1 className="c-hero-h1">EAT LIKE<br /><span>A MONSTA.</span><span className="sr-only"> Handcrafted burgers in Penampang and Kota Kinabalu</span></h1>
          <p className="c-hero-body">
            Sabah's loudest burgers. Unique hand-pressed patties, loaded fries, platters that
            feed the whole kawan — stack extra patties, cheese or beef strips on anything.
          </p>
          <div className="c-hero-actions">
            <button className="btn c-hero-cta" onClick={() => navigate('/menu')}>
              START AN ORDER <ChevronRight size={18} />
            </button>
            {!user && (
              <Link to="/signup" state={{ from: '/' }} className="btn c-hero-join">JOIN FREE</Link>
            )}
          </div>
          <p className="c-hero-ready">Ready in ~{cookTimeMin} min</p>
          <div className="c-hero-status">
            <span className={`c-status-dot ${shopOpen ? 'is-open' : ''}`} />
            {shopOpen
              ? <span>KITCHEN OPEN{closeStr ? ` · CLOSES ${formatTime12Hour(closeStr)}` : ''}</span>
              : <span>CLOSED{openStr ? ` · OPENS ${formatTime12Hour(openStr)}` : ''}</span>}
            {dealCountdown && <span className="c-deal-timer"> · {dealCountdown} LEFT ON TONIGHT'S DEALS</span>}
          </div>
        </div>
      </section>

      {/* ================= STICKY BUY BAR ================= */}
      {/* While the menu loads, hold the bar's and the rail's space with
          placeholders so the page doesn't jump when they arrive (CLS). */}
      {!heroItem && menuLoading && (
        <div className="c-buybar c-buybar--skeleton" aria-hidden="true">
          <span className="c-buybar-thumb c-skel" />
          <div className="c-buybar-info">
            <span className="c-buybar-eyebrow">TONIGHT'S HERO</span>
            <span className="c-skel c-skel-line" />
          </div>
          <span className="btn c-buybar-add" style={{ visibility: 'hidden' }}>ADD TO CART</span>
        </div>
      )}
      {heroItem && (
        <div className="c-buybar">
          <img src={thumbSrc(heroItem.image)} onError={onThumbError(heroItem.image)} alt="" className="c-buybar-thumb" width="52" height="52" />
          <div className="c-buybar-info">
            <span className="c-buybar-eyebrow">TONIGHT'S HERO</span>
            <span className="c-buybar-name">
              {heroItem.name.toUpperCase()} · RM {money(isPromoActive(heroItem) ? heroItem.promo_price : heroItem.price)}
            </span>
          </div>
          <span className="c-buybar-pts">+{getItemPoints(heroItem)} Coins</span>
          <button className="btn c-buybar-add" onClick={() => openItem(heroItem)}>ADD TO CART</button>
        </div>
      )}

      {/* ================= CRAVING RAIL ================= */}
      {cravingItems.length === 0 && menuLoading && (
        <section className="c-section c-craving" aria-hidden="true">
          <div className="c-section-head">
            <h2>WHAT KK IS<br />ORDERING RIGHT NOW</h2>
          </div>
          <div className="c-craving-rail">
            {[0, 1, 2].map(i => <div key={i} className="c-craving-card c-skel" />)}
          </div>
        </section>
      )}
      {cravingItems.length > 0 && (
        <section className="c-section c-craving">
          <div className="c-section-head">
            <h2>WHAT KK IS<br />ORDERING RIGHT NOW</h2>
            <span className="c-swipe-hint">SWIPE <ChevronRight size={16} /></span>
          </div>
          <div className="c-craving-rail">
            {cravingItems.map((item, i) => (
              <button key={item.id} className="c-craving-card" onClick={() => openItem(item)}>
                <img src={cardSrc(item.image)} onError={onThumbError(item.image)} alt={`${item.name} from MunchiesKK`} className="c-craving-img" loading="lazy" decoding="async" />
                <div className="c-craving-scrim" />
                {i === 0 && <span className="c-craving-badge"><Star size={12} fill="currentColor" /> BEST SELLER</span>}
                {/^kawan monsta$/i.test(item.name) && <span className="c-craving-badge"><Users size={12} /> FEEDS 2–3</span>}
                {/^monsta platter$/i.test(item.name) && <span className="c-craving-badge"><Users size={12} /> SHARE THE LOT</span>}
                <div className="c-craving-info">
                  <h3>{item.name.toUpperCase()}</h3>
                  <span className="c-craving-price">RM {money(isPromoActive(item) ? item.promo_price : item.price)}</span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* ================= RM 6 MEAL DEAL BAND ================= */}
      <section className="c-section c-deals">
        <p className="c-eyebrow c-eyebrow-dark">THINK IT'S PRICEY? DO THE MATH.</p>
        <h2 className="c-deals-h2">RM {comboPrice != null ? money(comboPrice) : '6.00'} TURNS ANY<br />BURGER INTO A MEAL.</h2>
        <div className="c-deals-grid">
          <div className="c-deal-card">
            <h3>THE SET ADD-ON</h3>
            {regularFries && pepsi ? (
              <>
                <p className="c-deal-line">Fries {money(regularFries.price)} + Pepsi {money(pepsi.price)} = <s>RM {money(separatePrice)}</s></p>
                <p className="c-deal-big">RM {money(comboPrice)}</p>
                {comboSavings != null && <p className="c-deal-save">SAVE RM {money(comboSavings)}</p>}
              </>
            ) : <p className="c-deal-line">Combo pricing unavailable right now.</p>}
          </div>
          <div className="c-deal-card">
            <h3>FULL MEALS, SET PRICE</h3>
            {mealLadder.length > 0 ? (
              <>
                {cheapestMeal && <p className="c-deal-big">FROM RM {money(cheapestMeal.withSet)}</p>}
                <ul className="c-meal-ladder">
                  {mealLadder.map(({ item, withSet }) => (
                    <li key={item.id}>{item.name} <span>{withSet != null ? `RM ${money(withSet)}` : '—'}</span></li>
                  ))}
                </ul>
              </>
            ) : <p className="c-deal-line">Menu loading…</p>}
          </div>
          <div className="c-deal-card c-deal-card--highlight">
            <h3>KAWAN MONSTA</h3>
            {kawanMonsta ? (
              <>
                <p className="c-deal-line">Feeds 2–3 · from RM {money(kawanPerHead)}/head</p>
                <p className="c-deal-big">RM {money(kawanMonsta.price)}</p>
                <span className="c-best-value">BEST VALUE</span>
              </>
            ) : <p className="c-deal-line">Platter pricing unavailable right now.</p>}
          </div>
        </div>
      </section>

      {/* ================= PORTION EDITORIAL ================= */}
      <section className="c-section c-portion">
        <div className="c-portion-img" style={{ backgroundImage: "url('/images/monsta_fries.webp')" }}>
          <span className="c-portion-badge">+RM 4.50<small>FOR BEEF STRIPS</small></span>
        </div>
        <div className="c-portion-copy">
          <h2>THE REVIEWS ALL<br />SAY THE SAME THING</h2>
          <div className="c-review-rail">
            {REVIEWS.map(r => (
              <blockquote
                key={r.author}
                className={r.dark ? 'dark' : ''}
                role="button"
                tabIndex={0}
                onClick={() => setReviewCTAOpen(true)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setReviewCTAOpen(true); } }}
              >
                "{r.quote}"<cite>{r.author} · Google Review</cite>
              </blockquote>
            ))}
          </div>
          <p className="c-rating">
            <span className="c-star-row" role="img" aria-label={`${GOOGLE_RATING} out of 5 stars`}>
              {[0, 1, 2, 3, 4].map(i => (
                <Star key={i} size={18} fill={i < Math.floor(GOOGLE_RATING) ? 'var(--munchies-yellow)' : 'var(--munchies-muted-dark)'} stroke="none" />
              ))}
            </span>
            {GOOGLE_RATING} <span>from {GOOGLE_REVIEW_COUNT} Google reviews</span>
          </p>
        </div>
      </section>

      {/* ================= ARCADE / REWARD BAND ================= */}
      <section className="c-section c-arcade">
        <div className="c-arcade-copy">
          <p className="c-eyebrow">THE REWARD LAYER</p>
          <h2>ORDER. PLAY.<br /><span>EAT FREE.</span></h2>
          <p className="c-arcade-body">
            Earn Monsta Coins when you collect your order and spend them on free treats
            {firstPrize ? ` — ${firstPrize.name} from ${firstPrize.points_cost.toLocaleString()} coins.` : '.'}
            {' '}Play the games to build your Burger XP, earn weekly Monsta Coins, and compete for the monthly prizes.
          </p>
          <div className="c-arcade-games">
            <Link to="/arcade" className="c-game-thumb">
              <img src="/images/sm/munchman_game.webp" alt="" width="480" height="262" loading="lazy" decoding="async" />
              <span><Gamepad2 size={12} /> MUNCH-MAN</span>
            </Link>
            <Link to="/arcade" className="c-game-thumb">
              <img src="/images/sm/trex_runner_game.webp" alt="" width="480" height="268" loading="lazy" decoding="async" />
              <span><Gamepad2 size={12} /> T-REX RUNNER</span>
            </Link>
            <Link to="/arcade" className="c-game-thumb">
              <img src="/images/sm/fry_catch.webp" alt="" width="480" height="480" loading="lazy" decoding="async" />
              <span><Gamepad2 size={12} /> SPEED GRAB</span>
            </Link>
          </div>
          <Link to="/arcade" className="btn c-arcade-cta">PLAY NOW</Link>
        </div>
        {user ? (
        <div className="c-vault-card">
          <p className="c-vault-label">YOUR VAULT</p>
          <p className="c-vault-points">{userPoints.toLocaleString()} Coins</p>
          {vaultTarget != null && (
            <>
              <div className="c-vault-bar"><div className="c-vault-fill" style={{ width: `${vaultProgress}%` }} /></div>
              <p className="c-vault-sub">
                {nextPrize
                  ? `${pointsAway.toLocaleString()} coins away — ${nextPrize.name.toUpperCase()} at ${nextPrize.points_cost.toLocaleString()} · ${ordersToGoText(pointsAway, orders)}`
                  : `You have enough for ${topPrize?.name || 'a prize'} — choose it at checkout.`}
              </p>
              {nextPrize && readyPrize && (
                <p className="c-vault-sub">You can already claim {readyPrize.name} at checkout.</p>
              )}
            </>
          )}
        </div>
        ) : (
          <div className="c-vault-card c-vault-card--guest">
            <p className="c-vault-label">THE VAULT</p>
            <p className="c-vault-points">FREE FOOD, UNLOCKED BY COINS</p>
            <p className="c-vault-sub">
              Earn Monsta Coins on every order you collect.
              {firstPrize ? ` ${firstPrize.name} costs ${firstPrize.points_cost.toLocaleString()} coins.` : ''}
            </p>
          </div>
        )}
      </section>

      {/* ================= JOIN (guests only) ================= */}
      {!user && (
        <section className="c-section c-join" aria-label="Join the Monsta Gang">
          <PromoBanner
            variant="coins"
            kicker="MONSTA GANG"
            title="JOIN THE MONSTA GANG"
            text="Free to join. Earn Monsta Coins on every order you collect, play the arcade, and climb the burger ranks to free food."
            to="/signup"
            state={{ from: '/' }}
            cta="JOIN FREE"
            secondary={{ to: '/login', label: 'I already have an account' }}
          />
        </section>
      )}

      {/* ================= TYPOGRAPHIC MENU ================= */}
      <section className="c-section c-typemenu">
        <div className="c-section-head">
          <h2>THE WHOLE MENU</h2>
          <span className="c-menu-count">{menu.length} items · prices updated live</span>
        </div>
        {orderedCategories.map(cat => (
          <div key={cat} className="c-type-group">
            {menuByCategory[cat].map(item => (
              <button key={item.id} className="c-type-row" onClick={() => openItem(item)} disabled={!item.inStock}>
                <img src={thumbSrc(item.image)} onError={onThumbError(item.image)} alt="" className="c-type-thumb" width="56" height="56" loading="lazy" decoding="async" />
                <span className="c-type-name">{item.name.toUpperCase()}</span>
                <span className="c-type-tag" style={{ color: CATEGORY_TAG_COLOR[cat] || 'var(--munchies-muted-dark)' }}>{cat}</span>
                <span className="c-type-pts">+{getItemPoints(item)} coins</span>
                <span className="c-type-price">
                  {!item.inStock ? 'SOLD OUT' : `RM ${money(isPromoActive(item) ? item.promo_price : item.price)}`}
                </span>
              </button>
            ))}
          </div>
        ))}
      </section>

      {/* ================= ABOUT (plain-language text for visitors and search engines) ================= */}
      <section className="c-section c-about">
        <h2>HANDCRAFTED BURGERS IN PENAMPANG &amp; KOTA KINABALU</h2>
        <p>
          Looking for the best burger in Sabah or Kota Kinabalu? Come and judge ours.
          MunchiesKK is a Muslim-owned burger kitchen in Penampang, Kota Kinabalu, Sabah. We hand-press our patties, load our
          fries and build sharing platters for the whole kawan. Try the Sumandak burger with sambal
          tuhau, a Sabahan favourite, or Monsta Fries piled with smoky beefacon, melted cheddar and
          our CZ sauce.
        </p>
        <p>
          Order online for pickup, find us on GrabFood, or book <Link to="/catering">slider catering</Link> for
          your office, birthday or kenduri. Join free to earn Monsta Coins on every order and unlock free
          food in the <Link to="/loyalty">Prize Vault</Link>.
        </p>
        <p><Link to="/menu" className="c-about-link">See the full menu <ChevronRight size={16} /></Link></p>
      </section>

      {/* ================= FAQ (same text goes into the FAQPage data for Google) ================= */}
      <section className="c-section c-faq" aria-labelledby="home-faq-title">
        <h2 id="home-faq-title">QUESTIONS</h2>
        {HOME_FAQ.map(({ q, a }) => (
          <details key={q} className="c-faq-item">
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
        <p className="c-faq-more"><Link to="/location" className="c-about-link">Location &amp; hours <ChevronRight size={16} /></Link></p>
      </section>

      {/* ================= FOOTER ================= */}
      <footer className="c-footer">
        <div className="c-footer-brand">
          <img src="/images/logo-144.webp" alt="MunchiesKK" width="144" height="144" loading="lazy" decoding="async" />
          <div>
            <strong>MUNCHIESKK</strong>
            <p>Kota Kinabalu · {formatTime12Hour(shopSettings?.openingTime)}–{formatTime12Hour(shopSettings?.closingTime)} · WhatsApp {siteConfig.whatsappNumber}</p>
          </div>
        </div>
        <div className="c-footer-social">
          {Object.entries(siteConfig.social).map(([platform, url]) => {
            if (!url) return null;
            const Icon = SOCIAL_ICONS[platform];
            return (
              <a key={platform} href={url} target="_blank" rel="noopener noreferrer" className="c-footer-social-link" aria-label={platform}>
                <Icon size={18} />
              </a>
            );
          })}
        </div>
        <div className="c-footer-links">
          {user?.short_code && (
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/signup?ref=${user.short_code}`)}
              className="btn c-footer-pill"
            >
              REFER A MATE
            </button>
          )}
          <Link to="/catering" className="btn c-footer-pill">
            CATERING
          </Link>
          <a
            href={`https://wa.me/${siteConfig.whatsappNumber}?text=${encodeURIComponent(siteConfig.whatsappGreeting)}`}
            target="_blank" rel="noopener noreferrer"
            className="btn c-footer-pill"
          >
            CONTACT US
          </a>
        </div>
      </footer>

      {selectedItem && <ItemModal item={selectedItem} onClose={() => setSelectedItem(null)} />}
      {reviewCTAOpen && (
        <Modal onClose={() => setReviewCTAOpen(false)} className="c-review-cta-modal" ariaLabel="Leave us a review">
          <div className="c-review-cta">
            <BurgerIcon size={36} color="var(--munchies-orange)" />
            <h3>LOVED BY KK</h3>
            <p>Got a sec? Leave us a review on Google — it really helps a local kawan-run kitchen out.</p>
            <a
              href={siteConfig.googleReviewUrl}
              target="_blank" rel="noopener noreferrer"
              className="btn c-review-cta-btn"
              onClick={() => setReviewCTAOpen(false)}
            >
              WRITE A REVIEW
            </a>
            <div className="c-review-cta-stars" aria-hidden="true">
              {[0, 1, 2, 3, 4].map(i => (
                <Star key={i} size={22} fill="var(--munchies-yellow)" stroke="none" style={{ '--stagger-i': i }} />
              ))}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
