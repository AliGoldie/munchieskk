// Exported utility to format Order IDs cleanly across the app
export const formatOrderId = (id) => {
  if (!id) return '';
  if (id.startsWith('MP-')) return id;
  return id.includes('-') ? id.split('-')[0].toUpperCase() : id.toUpperCase().substring(0, 8);
};

import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { supabase } from '../config/supabase';
import { useAuth } from './AuthContext';
import { parseTimeToMinutes, getMalaysiaNow } from '../utils/timeUtils';
import { compressImage } from '../utils/compressImage';
import { withDuePrice } from '../utils/rewardSchedule';
import { ladderMap, totalSwapCharge, toServerChoices, cartLineId } from '../utils/meatSwaps';

const StoreContext = createContext();

export function StoreProvider({ children }) {
  const { user, setUser } = useAuth();

  const [menu, setMenu] = useState([]);
  const [addons, setAddons] = useState([]);
  const [itemAddons, setItemAddons] = useState({});
  const [syncWarnings, setSyncWarnings] = useState([]);
  const [orders, setOrders] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [loyaltyPrizes, setLoyaltyPrizes] = useState([]);
  const [rankPerkPrizes, setRankPerkPrizes] = useState([]);
  const [redemptions, setRedemptions] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  // Cost prices live in the admin-only item_costs table (never on the public
  // menu rows). { menu: { [id]: cents }, addon: { [id]: cents } } once loaded
  // for an admin; null for everyone else, or before that table exists.
  const [itemCosts, setItemCosts] = useState(null);
  // Meat swap rules (public): each burger's slots and the price ladder. Empty
  // until the swap SQL has been run, which simply hides the choices.
  const [swapSlots, setSwapSlots] = useState([]);
  const [meatLadder, setMeatLadder] = useState(ladderMap([]));
  const [isRealtimeConnected, setIsRealtimeConnected] = useState(false);
  // Lets Menu.jsx tell "still loading" apart from "failed to load" -- both
  // used to render the same infinite shimmer with no way for a customer to
  // know an actual fetch failure had happened, let alone recover from it.
  const [menuLoadError, setMenuLoadError] = useState(false);

  // Local-only state for Cart & Point History
  const loadState = (key, defaultVal) => {
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) : defaultVal;
  };
  const [cart, setCart] = useState(() => loadState('munchies_cart', []));
  const [pointHistory, setPointHistory] = useState(() => loadState('munchies_pointHistory', []));

  // Default weekly schedule
  const defaultWeeklySchedule = {
    Mon: { enabled: true, open: '17:00', close: '23:00' },
    Tue: { enabled: true, open: '17:00', close: '23:00' },
    Wed: { enabled: true, open: '17:00', close: '23:00' },
    Thu: { enabled: true, open: '17:00', close: '23:00' },
    Fri: { enabled: true, open: '17:00', close: '23:00' },
    Sat: { enabled: true, open: '17:00', close: '23:00' },
    Sun: { enabled: false, open: '17:00', close: '23:00' },
  };

  // Shop Settings State (Status: 'OPEN', 'PAUSED', 'CLOSED')
  const [shopSettings, setShopSettings] = useState(() => loadState('munchies_shop_settings', {
    status: 'OPEN',
    openingTime: '17:00',
    closingTime: '23:00',
    noticeMessage: '',
    weeklySchedule: defaultWeeklySchedule,
    specialClosures: [],
    arcade_enabled: false
  }));

  // Ref always holds the CURRENT value of shopSettings synchronously.
  // This prevents stale closures: reading shopSettingsRef.current is always up-to-date
  // even before React re-renders, unlike reading shopSettings from a closure.
  const shopSettingsRef = useRef(null);
  useEffect(() => { shopSettingsRef.current = shopSettings; }, [shopSettings]);
  // Also seed it immediately so it's valid before first render cycle
  if (shopSettingsRef.current === null) shopSettingsRef.current = loadState('munchies_shop_settings', {
    status: 'OPEN', openingTime: '17:00', closingTime: '23:00',
    noticeMessage: '', weeklySchedule: defaultWeeklySchedule, specialClosures: [], arcade_enabled: false, catering_enabled: true
  });

  useEffect(() => { localStorage.setItem('munchies_cart', JSON.stringify(cart)); }, [cart]);
  useEffect(() => { localStorage.setItem('munchies_pointHistory', JSON.stringify(pointHistory)); }, [pointHistory]);
  useEffect(() => { localStorage.setItem('munchies_shop_settings', JSON.stringify(shopSettings)); }, [shopSettings]);

  const updateShopSettings = async (newSettingsOrFn) => {
    // Read CURRENT state synchronously from ref (never stale, even if called rapidly)
    const current = shopSettingsRef.current;
    const newSettings = typeof newSettingsOrFn === 'function' ? newSettingsOrFn(current) : newSettingsOrFn;

    // Guard: if updater returned empty (e.g. duplicate-closure guard), skip
    if (!newSettings || Object.keys(newSettings).length === 0) return;

    // Compute fullUpdated synchronously BEFORE any async or setState call
    const fullUpdated = { ...current, ...newSettings };
    if (fullUpdated.weeklySchedule) {
      // Always ensure all 7 days present (fill missing from defaults)
      fullUpdated.weeklySchedule = { ...defaultWeeklySchedule, ...fullUpdated.weeklySchedule };
    }

    // Update ref immediately so rapid consecutive calls always see latest value
    shopSettingsRef.current = fullUpdated;

    // Update React state (triggers re-render)
    setShopSettings(fullUpdated);

    // Persist to localStorage synchronously
    try { localStorage.setItem('munchies_shop_settings', JSON.stringify(fullUpdated)); } catch (e) {}

    // Sync to Supabase (fullUpdated is always defined here — no async race)
    try {
      await supabase.from('store_settings').upsert({
        id: 'main_store',
        status: fullUpdated.status,
        opening_time: fullUpdated.openingTime,
        closing_time: fullUpdated.closingTime,
        notice_message: fullUpdated.noticeMessage,
        weekly_schedule: fullUpdated.weeklySchedule,
        special_closures: fullUpdated.specialClosures,
        updated_at: new Date().toISOString()
      });
    } catch (e) {
      console.warn('[StoreContext] Could not sync store_settings:', e);
    }
  };

  // Catering on/off (Admin › Catering). Saved straight to store_settings;
  // the realtime listener pushes it to every open page.
  const setCateringEnabled = async (enabled) => {
    const previous = shopSettingsRef.current;
    const next = { ...previous, catering_enabled: enabled };
    shopSettingsRef.current = next;
    setShopSettings(next);
    const { error } = await supabase.from('store_settings').update({ catering_enabled: enabled }).eq('id', 'main_store');
    if (error) {
      shopSettingsRef.current = previous;
      setShopSettings(previous);
    }
    return error;
  };

  const isShopOpenNow = () => {
    // ALWAYS read from ref to avoid stale closures in components that consume this function
    const settings = shopSettingsRef.current || shopSettings;

    // 1. Manual override always wins
    if (settings?.status === 'OPEN') return true;
    if (settings?.status === 'CLOSED' || settings?.status === 'PAUSED') return false;
    // 'SCHEDULE' or any other value → fall through to schedule logic

    // Sabah's wall clock, not the visitor's (or server's) local timezone --
    // see getMalaysiaNow for why that distinction matters here.
    const { dateStr: todayStr, dayKey: todayKey, hour, minute } = getMalaysiaNow();

    // 2. Check special closures (holidays/emergency)
    const specialClosures = settings?.specialClosures || [];
    if (specialClosures.some(c => c.date === todayStr)) return false;

    // 3. Check weekly schedule for today's day
    const weeklySchedule = settings?.weeklySchedule || {};
    const todaySchedule = weeklySchedule[todayKey];

    if (todaySchedule) {
      if (!todaySchedule.enabled) return false;
      const currentMins = hour * 60 + minute;
      const openMins = parseTimeToMinutes(todaySchedule.open, '17:00');
      const closeMins = parseTimeToMinutes(todaySchedule.close, '23:00');
      if (openMins <= closeMins) {
        return currentMins >= openMins && currentMins <= closeMins;
      } else {
        return currentMins >= openMins || currentMins <= closeMins;
      }
    }

    // 4. Fallback to global opening/closing time
    const currentMins = hour * 60 + minute;
    const openMins = parseTimeToMinutes(settings?.openingTime, '17:00');
    const closeMins = parseTimeToMinutes(settings?.closingTime, '23:00');
    if (openMins <= closeMins) {
      return currentMins >= openMins && currentMins <= closeMins;
    } else {
      return currentMins >= openMins || currentMins <= closeMins;
    }
  };

  const points = user?.points || 0;
  const tier = points >= 5000 ? 'Gold' : points >= 1000 ? 'Silver' : 'Bronze';

  // --- Supabase Real-time Sync ---
  useEffect(() => {
    const fetchInitialData = async () => {
      // All five reads go out at once; they used to wait for each other, so the
      // menu only started loading after prizes and shop settings came back.
      const settle = (q) => Promise.resolve(q).catch((e) => ({ data: null, error: e }));
      // Switch any reward price whose date has come (no-op most days).
      settle(supabase.rpc('apply_due_reward_prices'));
      const [prizesRes, settingsRes, menuRes, addonsRes, assignmentsRes, slotsRes, ladderRes] = await Promise.all([
        settle(supabase.from('loyalty_prizes').select('*').eq('is_active', true).order('points_cost', { ascending: true })),
        settle(supabase.from('store_settings').select('*').eq('id', 'main_store').maybeSingle()),
        settle(supabase.from('menu_items').select('*').order('sort_order', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true })),
        settle(supabase.from('addons').select('*').order('sort_order', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true })),
        settle(supabase.from('item_addons').select('*')),
        settle(supabase.from('swap_slots').select('*')),
        settle(supabase.from('meat_ladder').select('*')),
      ]);
      if (Array.isArray(slotsRes.data)) setSwapSlots(slotsRes.data);
      if (Array.isArray(ladderRes.data)) setMeatLadder(ladderMap(ladderRes.data));

      // 0a. Loyalty Prizes
      const prizesData = prizesRes.data?.map(withDuePrice);
      if (prizesData) {
        // Rank perks (free for a rank, no points) share the table but are not
        // Prize Vault items; they are offered at checkout and on the rank card.
        setLoyaltyPrizes(prizesData.filter(p => p.perk_rank_order == null));
        setRankPerkPrizes(prizesData.filter(p => p.perk_rank_order != null));
      } else if (prizesRes.error) console.warn('loyalty_prizes fetch failed:', prizesRes.error);

      // 0. Store Settings
      const { data: settingsData, error: settingsErr } = settingsRes;
      if (settingsErr) {
        console.warn('[StoreContext] Failed to fetch store_settings:', settingsErr.message);
      } else if (settingsData) {
        const loaded = {
          status: settingsData.status || 'OPEN',
          openingTime: settingsData.opening_time || '17:00',
          closingTime: settingsData.closing_time || '23:00',
          noticeMessage: settingsData.notice_message || '',
          weeklySchedule: { ...defaultWeeklySchedule, ...(settingsData.weekly_schedule || {}) },
          specialClosures: settingsData.special_closures || [],
          arcade_enabled: settingsData.arcade_enabled ?? false,
          catering_enabled: settingsData.catering_enabled ?? true
        };
        shopSettingsRef.current = loaded;
        setShopSettings(loaded);
      } else {
        console.warn('[StoreContext] No store_settings row found for main_store');
      }

      // 1. Menu
      const { data: menuData, error: menuErr } = menuRes;
      if (menuData) {
        setMenu(menuData.map(item => ({...item, inStock: item.in_stock, low_stock_threshold: item.low_stock_threshold ?? 10})));
        setMenuLoadError(false);
      } else {
        console.error('Menu fetch error:', menuErr?.message || 'Unknown error', menuErr);
        setMenuLoadError(true);
      }

      // 2. Addons
      const { data: addonsData, error: addonsErr } = addonsRes;
      if (addonsData) setAddons(addonsData);
      else if (addonsErr) console.error('Addons fetch error:', addonsErr.message, addonsErr);

      // 3. Item-Addon assignments
      const { data: assignmentsData, error: assignmentsErr } = assignmentsRes;
      if (!assignmentsData && assignmentsErr) console.error('Item-addons fetch error:', assignmentsErr.message, assignmentsErr);
      if (assignmentsData) {
        const mapping = {};
        assignmentsData.forEach(row => {
          if (!mapping[row.menu_item_id]) mapping[row.menu_item_id] = [];
          mapping[row.menu_item_id].push(row.addon_id);
        });
        setItemAddons(mapping);
      }
    };

    fetchInitialData();

    // Set up Realtime subscriptions for PUBLIC data only (with duplicate prevention
    // for optimistic updates). This channel is open to every visitor, logged in or
    // not, so it must never carry orders/profiles data — see the private channel
    // below for that, scoped per-role/per-user.
    const channel = supabase.channel('schema-db-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'store_settings' }, payload => {
        if (payload.new) {
          const updated = {
            status: payload.new.status || 'OPEN',
            openingTime: payload.new.opening_time || '17:00',
            closingTime: payload.new.closing_time || '23:00',
            noticeMessage: payload.new.notice_message || '',
            weeklySchedule: { ...defaultWeeklySchedule, ...(payload.new.weekly_schedule || {}) },
            specialClosures: payload.new.special_closures || [],
            arcade_enabled: payload.new.arcade_enabled ?? false,
            catering_enabled: payload.new.catering_enabled ?? true
          };
          try { localStorage.setItem('munchies_shop_settings', JSON.stringify(updated)); } catch (e) {}
          shopSettingsRef.current = updated;
          setShopSettings(updated);
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items' }, payload => {
        if (payload.eventType === 'INSERT') {
          setMenu(prev => prev.some(i => String(i.id) === String(payload.new.id)) ? prev : [...prev, { ...payload.new, inStock: payload.new.in_stock, low_stock_threshold: payload.new.low_stock_threshold ?? 10 }]);
        } else if (payload.eventType === 'UPDATE') {
          console.log('[REALTIME STOCK UPDATE]', payload.new.name, 'New Stock:', payload.new.stock_quantity);
          setMenu(prev => prev.map(item => String(item.id) === String(payload.new.id) ? { ...payload.new, inStock: payload.new.in_stock, low_stock_threshold: payload.new.low_stock_threshold ?? 10 } : item));
        } else if (payload.eventType === 'DELETE') {
          setMenu(prev => prev.filter(item => String(item.id) !== String(payload.old.id)));
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'addons' }, payload => {
        if (payload.eventType === 'INSERT') setAddons(prev => prev.some(a => a.id === payload.new.id) ? prev : [...prev, payload.new]);
        else if (payload.eventType === 'UPDATE') setAddons(prev => prev.map(a => a.id === payload.new.id ? payload.new : a));
        else if (payload.eventType === 'DELETE') setAddons(prev => prev.filter(a => a.id !== payload.old.id));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'item_addons' }, payload => {
        if (payload.eventType === 'INSERT') {
          setItemAddons(prev => {
            const list = prev[payload.new.menu_item_id] || [];
            if (list.includes(payload.new.addon_id)) return prev; // skip duplicate
            return { ...prev, [payload.new.menu_item_id]: [...list, payload.new.addon_id] };
          });
        } else if (payload.eventType === 'DELETE') {
          setItemAddons(prev => {
            const list = prev[payload.old.menu_item_id] || [];
            return { ...prev, [payload.old.menu_item_id]: list.filter(id => id !== payload.old.addon_id) };
          });
        }
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setIsRealtimeConnected(true);
        } else {
          setIsRealtimeConnected(false);
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // Admins only: cost prices from the private item_costs table. If the table
  // is not there yet, costs are still on the menu rows and nothing changes.
  useEffect(() => {
    if (user?.role !== 'admin') { setItemCosts(null); return undefined; }
    let active = true;
    supabase.from('item_costs').select('item_kind, item_id, cost_price')
      .then(({ data, error }) => {
        if (!active) return;
        if (error || !data) { setItemCosts(null); return; }
        const next = { menu: {}, addon: {} };
        data.forEach(r => { if (next[r.item_kind]) next[r.item_kind][r.item_id] = r.cost_price; });
        setItemCosts(next);
      });
    return () => { active = false; };
  }, [user?.role]);

  // Saves one cost price (cents or null) to item_costs. Until that table
  // exists it falls back to the old cost_price column on the row.
  const saveItemCost = async (kind, id, cents) => {
    const { error } = await supabase.from('item_costs')
      .upsert({ item_kind: kind, item_id: String(id), cost_price: cents, updated_at: new Date().toISOString() });
    if (!error) {
      setItemCosts(prev => ({
        menu: { ...(prev?.menu || {}) },
        addon: { ...(prev?.addon || {}) },
        [kind]: { ...(prev?.[kind] || {}), [String(id)]: cents }
      }));
      return true;
    }
    const { error: legacyErr } = await supabase.from(kind === 'menu' ? 'menu_items' : 'addons').update({ cost_price: cents }).eq('id', id);
    if (legacyErr) {
      console.error('Failed to save cost price:', error, legacyErr);
      alert('Failed to save cost price: ' + error.message);
      return false;
    }
    return true;
  };

  // Fetch user-scoped orders (or admin orders + profiles) whenever auth state resolves or user changes,
  // and open a PRIVATE realtime channel scoped to what this specific user is allowed to see:
  // admins get unfiltered orders+profiles, everyone else gets only their own orders.
  useEffect(() => {
    if (!user) {
      setOrders([]);
      setCustomers([]);
      return;
    }

    if (user.role === 'admin') {
      supabase.from('orders')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200)
        .then(({ data }) => {
          if (data) setOrders(data);
        });
      supabase.from('profiles')
        .select('*')
        .then(({ data }) => {
          if (data) setCustomers(data);
        });
    } else if (user.id) {
      supabase.from('orders')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50)
        .then(({ data }) => {
          if (data) setOrders(data);
        });
    }

    if (!user.id) return;

    // Points are paid by the database when staff mark an order collected, so the
    // customer's open page must pick up the new balance without a refresh.
    const applyPoints = (points) => {
      if (typeof points !== 'number') return;
      setUser(prev => (prev && prev.id === user.id && prev.points !== points ? { ...prev, points } : prev));
    };
    const refreshOwnPoints = () => {
      supabase.from('profiles').select('points').eq('id', user.id).maybeSingle()
        .then(({ data }) => { if (data) applyPoints(data.points); });
    };
    const onOwnOrderChange = (payload) => {
      if (payload.eventType === 'UPDATE' && payload.new?.user_id === user.id &&
          (payload.new.status === 'COLLECTED' || payload.new.status === 'CANCELLED')) {
        refreshOwnPoints();
      }
    };

    let privateChannel = supabase.channel('schema-db-changes-private-' + user.id);
    if (user.role === 'admin') {
      privateChannel = privateChannel
        .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, payload => {
          if (payload.eventType === 'INSERT') {
            setOrders(prev => prev.some(o => o.id === payload.new.id) ? prev : [payload.new, ...prev]);
          } else if (payload.eventType === 'UPDATE') {
            setOrders(prev => prev.map(o => o.id === payload.new.id ? payload.new : o));
          }
          onOwnOrderChange(payload);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, payload => {
          if (payload.eventType === 'INSERT') setCustomers(prev => [...prev, payload.new]);
          else if (payload.eventType === 'UPDATE') {
            setCustomers(prev => prev.map(c => c.id === payload.new.id ? payload.new : c));
            if (payload.new.id === user.id) applyPoints(payload.new.points);
          }
        });
    } else {
      privateChannel = privateChannel
        .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: 'user_id=eq.' + user.id }, payload => {
          if (payload.eventType === 'INSERT') {
            setOrders(prev => prev.some(o => o.id === payload.new.id) ? prev : [payload.new, ...prev]);
          } else if (payload.eventType === 'UPDATE') {
            setOrders(prev => prev.map(o => o.id === payload.new.id ? payload.new : o));
          }
          onOwnOrderChange(payload);
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: 'id=eq.' + user.id }, payload => {
          applyPoints(payload.new.points);
        });
    }
    privateChannel.subscribe();

    return () => {
      supabase.removeChannel(privateChannel);
    };
  }, [user?.id, user?.role]);

  // Lets the poll below read the latest orders without restarting its interval
  // every time the list changes.
  const ordersRef = useRef([]);
  useEffect(() => { ordersRef.current = orders; }, [orders]);

  // Polling fallback in case Supabase Realtime is disabled on the orders table.
  // A reconciliation safety net (15s) while Realtime is connected, and a
  // faster primary sync (5s) while it is disconnected. Kept fast because
  // Realtime has not proven reliable at delivering order changes to admins;
  // the payload is now tiny so the cadence is cheap. Skipped entirely while
  // the tab is hidden, and run once immediately when it becomes visible again.
  useEffect(() => {
    const pollInterval = isRealtimeConnected ? 15000 : 5000;
    const poll = async () => {
      if (document.hidden) return;
      // 0. Poll Store Settings — only needed as a fallback when Realtime is down.
      //    When Realtime is connected, store_settings changes already arrive via
      //    the public channel above, so polling here would just be redundant egress.
      if (!isRealtimeConnected) {
        try {
          const { data: settingsData } = await supabase.from('store_settings').select('*').eq('id', 'main_store').maybeSingle();
          if (settingsData) {
            const merged = {
              ...shopSettingsRef.current,
              status: settingsData.status || 'OPEN',
              openingTime: settingsData.opening_time || '10:00',
              closingTime: settingsData.closing_time || '22:00',
              noticeMessage: settingsData.notice_message || '',
              weeklySchedule: { ...defaultWeeklySchedule, ...(settingsData.weekly_schedule || {}) },
              specialClosures: settingsData.special_closures || [],
              arcade_enabled: settingsData.arcade_enabled ?? false,
              catering_enabled: settingsData.catering_enabled ?? true
            };
            shopSettingsRef.current = merged;
            setShopSettings(merged);
          }
        } catch (e) {}
      }

      // 1. Admin-only order reconciliation.
      //    Non-admin users do not run this fetch — they use fetchSingleOrder instead.
      //    A select('*') of the latest 100 orders is ~100KB+ (items/notes JSON) and used
      //    to run every few seconds on every open admin device, which dominated egress.
      //    Probe with just id+status (~5KB) and only pull full rows for orders that are
      //    new to this client or whose status advanced.
      if (user?.role === 'admin') {
        const { data: probe } = await supabase.from('orders')
          .select('id,status')
          .order('created_at', { ascending: false })
          .limit(100);
        if (!probe) return;

        const rank = { 'PENDING': 0, 'COOKING': 1, 'READY': 2, 'COLLECTED': 3, 'CANCELLED': 4 };
        const localStatus = new Map(ordersRef.current.map(o => [o.id, o.status]));
        const staleIds = probe.filter(p => {
          if (!localStatus.has(p.id)) return true;
          if (localStatus.get(p.id) === p.status) return false;
          return (rank[p.status] ?? 0) >= (rank[localStatus.get(p.id)] ?? 0);
        }).map(p => p.id);
        if (staleIds.length === 0) return;

        const { data: latestOrdersRaw } = await supabase.from('orders')
          .select('*')
          .in('id', staleIds);

        if (latestOrdersRaw) {
          const latestOrders = latestOrdersRaw;
          setOrders(prev => {
            let newOrders = [...prev];
            let changed = false;
            latestOrders.forEach(lo => {
              const index = newOrders.findIndex(po => po.id === lo.id);
              if (index === -1) {
                newOrders.push(lo);
                changed = true;
              } else if (newOrders[index].status !== lo.status) {
                const statusOrder = { 'PENDING': 0, 'COOKING': 1, 'READY': 2, 'COLLECTED': 3, 'CANCELLED': 4 };
                const oldRank = statusOrder[newOrders[index].status] ?? 0;
                const newRank = statusOrder[lo.status] ?? 0;
                
                if (newRank >= oldRank) {
                  newOrders[index] = lo;
                  changed = true;
                }
              }
            });
            if (changed) {
              return newOrders.sort((a,b) => new Date(b.created_at) - new Date(a.created_at));
            }
            return prev;
          });
        }
      }
    };

    const pollOrders = setInterval(poll, pollInterval);
    const onVisible = () => { if (!document.hidden) poll(); };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearInterval(pollOrders);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isRealtimeConnected, user?.id, user?.role]);

  // Lightweight single-order fetch for non-admin customer tracking.
  // OrderStatus.jsx and CookingPopup.jsx call this on their own interval
  // instead of searching the bulk orders array.
  const fetchSingleOrder = async (orderId) => {
    if (!orderId) return null;
    try {
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('id', orderId)
        .maybeSingle();
      if (error) {
        console.warn('[fetchSingleOrder] error:', error.message);
        return null;
      }
      // Fallback if realtime is down: once the order is finished, the points
      // were paid by the database, so refresh the balance shown on the page.
      if (data && user?.id && data.user_id === user.id && (data.status === 'COLLECTED' || data.status === 'CANCELLED')) {
        supabase.from('profiles').select('points').eq('id', user.id).maybeSingle().then(({ data: prof }) => {
          if (prof && typeof prof.points === 'number') {
            setUser(prev => (prev && prev.id === user.id && prev.points !== prof.points ? { ...prev, points: prof.points } : prev));
          }
        });
      }
      return data;
    } catch (e) {
      return null;
    }
  };

  // --- CRM & Admin Actions ---
  const toggleStock = async (id) => {
    const item = menu.find(i => i.id === id);
    if (!item) return;
    const newStatus = !item.inStock;

    let newQty = item.stock_quantity;

    // Auto-replenish stock to 99 if toggling ON while stock is 0
    if (newStatus && (newQty === undefined || newQty <= 0)) {
      newQty = 99;
    }

    const previousMenu = menu;
    // Optimistic UI update
    setMenu(menu.map(i => i.id === id ? { ...i, inStock: newStatus, stock_quantity: newQty } : i));

    // DB update
    const { error } = await supabase.from('menu_items').update({ in_stock: newStatus, stock_quantity: newQty }).eq('id', id);
    if (error) {
      console.error('Failed to toggle stock:', error);
      alert('Failed to update stock status: ' + error.message);
      setMenu(previousMenu);
    }
  };

  // Fire-and-forget price sync to Loyverse API
  const pushPriceToLoyverse = async (loyverseItemId, itemName, priceInCents, category) => {
    if (!loyverseItemId) return { success: false, error: 'No loyverse_item_id mapped' };
    const default_price = Number((priceInCents / 100).toFixed(2));

    try {
      const { data, error } = await supabase.functions.invoke('loyverse-price-sync', {
        body: {
          loyverse_item_id: loyverseItemId,
          item_name: itemName,
          price_in_cents: priceInCents,
          category: category
        }
      });

      if (error) {
        console.error('[LOYVERSE PRICE SYNC] Edge function invocation error for ' + itemName + ':', error.message || error);
        return { success: false, error: error.message || error };
      }

      if (data && data.success === false) {
        console.error('[LOYVERSE PRICE SYNC] Loyverse API returned error for ' + itemName + ':', data.error);
        return { success: false, error: data.error };
      }

      console.log('[LOYVERSE PRICE SYNC] Successfully synced ' + itemName + ' to Loyverse (RM ' + default_price.toFixed(2) + ')');
      return { success: true, data };
    } catch (err) {
      console.error('[LOYVERSE PRICE SYNC] Network/runtime error syncing ' + itemName + ':', err.message || err);
      return { success: false, error: err.message || err };
    }
  };

  const addSyncWarning = useCallback((warning) => {
    const id = Date.now() + '-' + Math.random().toString(36).substring(2, 7);
    setSyncWarnings(prev => [...prev, { ...warning, id }]);
  }, []);

  const removeSyncWarning = useCallback((id) => {
    setSyncWarnings(prev => prev.filter(w => w.id !== id));
  }, []);

  const updatePrice = async (id, newPriceFloat) => {
    const cents = Math.round(newPriceFloat * 100);
    const item = menu.find(i => i.id === id);
    const previousMenu = [...menu];
    
    // Optimistic UI update
    setMenu(menu.map(item => item.id === id ? { ...item, price: cents } : item));
    
    // 1. Strict DB update with .select() verification
    const { data, error } = await supabase
      .from('menu_items')
      .update({ price: cents })
      .eq('id', id)
      .select();

    // 2. Strict Error Handling: If DB write fails or 0 rows updated, REVERT & DO NOT SYNC
    if (error || !data || data.length === 0) {
      const errMsg = error ? error.message : 'Database returned 0 updated rows (blocked by RLS or invalid ID)';
      console.error('[PRICE UPDATE FAILED] Supabase write failed:', errMsg);
      alert('Error updating price in database: ' + errMsg);
      setMenu(previousMenu); // Revert optimistic UI
      return;
    }

    // 3. Only push to Loyverse if Supabase write ACTUALLY succeeded!
    const targetItem = data && data[0] ? data[0] : menu.find(i => String(i.id) === String(id));
    if (targetItem?.loyverse_item_id) {
      console.log('[LOYVERSE PRICE SYNC] Syncing item:', targetItem.name, 'Price:', cents);
      const syncResult = await pushPriceToLoyverse(targetItem.loyverse_item_id, targetItem.name, cents, targetItem.category);
      if (syncResult && syncResult.success === false) {
        addSyncWarning({
          itemName: targetItem.name,
          error: typeof syncResult.error === 'object' ? JSON.stringify(syncResult.error) : syncResult.error,
          time: new Date().toLocaleTimeString()
        });
      }
    } else {
      console.warn('[LOYVERSE PRICE SYNC] Item not mapped to Loyverse:', targetItem?.name || id);
    }
  };

  const updateLowStockThreshold = async (id, threshold) => {
    const val = Math.max(0, parseInt(threshold) || 0);
    const previousMenu = menu;

    // Optimistic UI update
    setMenu(menu.map(item => item.id === id ? { ...item, low_stock_threshold: val } : item));

    // DB update
    const { error } = await supabase.from('menu_items').update({ low_stock_threshold: val }).eq('id', id);
    if (error) {
      console.error('Failed to update low stock threshold:', error);
      alert('Failed to update low stock threshold: ' + error.message);
      setMenu(previousMenu);
    }
  };

  const addMenuItem = async (item) => {
    const categorySiblings = menu.filter(m => m.category === item.category);
    const nextSortOrder = categorySiblings.length > 0
      ? Math.max(...categorySiblings.map(m => m.sort_order ?? 0)) + 1
      : 1;
    const newItem = {
      id: crypto.randomUUID(),
      name: item.name,
      category: item.category,
      price: Math.round(item.price * 100),
      cost_price: item.cost_price != null && item.cost_price !== '' ? Math.round(item.cost_price * 100) : null,
      image: item.image || '/images/hero_burger.png',
      description: item.description || '',
      in_stock: true,
      stock_quantity: 99,
      sort_order: nextSortOrder
    };

    // Optimistic UI update (makes UI instant instead of waiting for realtime)
    setMenu(prev => [...prev, { ...newItem, inStock: newItem.in_stock }]);

    const { cost_price: newCost, ...newRow } = newItem;
    const { error } = await supabase.from('menu_items').insert([newRow]);
    if (error) {
      console.error('Failed to add menu item:', error);
      alert('Failed to add menu item: ' + error.message);
      setMenu(prev => prev.filter(i => i.id !== newItem.id));
      return;
    }
    if (newCost != null) await saveItemCost('menu', newItem.id, newCost);
  };

  const updateMenuItem = async (id, allFields) => {
    // The cost price goes to the private item_costs table, never the menu row.
    const { cost_price: costCents, ...fields } = allFields;
    if (Object.prototype.hasOwnProperty.call(allFields, 'cost_price')) {
      if (await saveItemCost('menu', id, costCents ?? null)) {
        setMenu(prev => prev.map(item => String(item.id) === String(id) ? { ...item, cost_price: costCents ?? null } : item));
      }
    }
    if (Object.keys(fields).length === 0) return;
    const dbPayload = { ...fields };
    if (fields.price !== undefined) {
      dbPayload.price = Math.round(Number(fields.price));
    }
    if (fields.inStock !== undefined) {
      dbPayload.in_stock = fields.inStock;
    }

    const previousMenu = [...menu];
    const priorItem = previousMenu.find(item => String(item.id) === String(id));
    // Edit Details always resends every field, price included, whether or
    // not the admin actually touched it -- only treat price as "modified"
    // if the value is actually different, so saving e.g. just a new photo
    // doesn't kick off a Loyverse sync (and a possible sync-failure toast)
    // for a price that never changed.
    const priceActuallyChanged = dbPayload.price !== undefined && dbPayload.price !== priorItem?.price;

    // Optimistic UI update
    setMenu(prev => prev.map(item => String(item.id) === String(id) ? { ...item, ...fields } : item));

    // DB update with verification
    const { data, error } = await supabase.from('menu_items').update(dbPayload).eq('id', id).select();
    if (error || !data || data.length === 0) {
      const errMsg = error ? error.message : 'Database returned 0 updated rows';
      console.error('[UPDATE ITEM FAILED]', errMsg);
      alert('Failed to update item in database: ' + errMsg);
      setMenu(previousMenu);
      return;
    }

    // Push price change to Loyverse if price was actually modified
    const targetItem = data[0];
    if (targetItem?.loyverse_item_id && priceActuallyChanged) {
      console.log('[LOYVERSE PRICE SYNC] updateMenuItem pushing to Loyverse:', targetItem.name, 'Price:', dbPayload.price);
      const syncResult = await pushPriceToLoyverse(targetItem.loyverse_item_id, targetItem.name, dbPayload.price, targetItem.category);
      if (syncResult && syncResult.success === false) {
        addSyncWarning({
          itemName: targetItem.name,
          error: typeof syncResult.error === 'object' ? JSON.stringify(syncResult.error) : syncResult.error,
          time: new Date().toLocaleTimeString()
        });
      }
    }
  };

  const updateStock = async (id, delta) => {
    const item = menu.find(i => i.id === id);
    if (!item) return;
    
    let currentQty = parseInt(item.stock_quantity, 10);
    if (isNaN(currentQty)) currentQty = 0;
    
    const newQty = Math.max(0, currentQty + delta);
    const newInStock = newQty > 0;

    // Optimistic UI update
    setMenu(prev => prev.map(i => i.id === id
      ? { ...i, stock_quantity: newQty, inStock: newInStock, in_stock: newInStock }
      : i
    ));

    // DB update
    await supabase.from('menu_items')
      .update({ stock_quantity: newQty, in_stock: newInStock, manual_override: true })
      .eq('id', id);
  };

  const setStockQuantity = async (id, qty) => {
    const newQty = Math.max(0, Math.floor(Number(qty) || 0));
    const newInStock = newQty > 0;

    // Optimistic UI update
    setMenu(prev => prev.map(i => i.id === id
      ? { ...i, stock_quantity: newQty, inStock: newInStock, in_stock: newInStock }
      : i
    ));

    // DB update
    await supabase.from('menu_items')
      .update({ stock_quantity: newQty, in_stock: newInStock, manual_override: true })
      .eq('id', id);
  };

  // Recent stock_quantity changes for one item, written automatically by a
  // DB trigger on every menu_items update (manual edits, sales, restores --
  // whatever the source) so this is always complete without needing to log
  // from every call site.
  const fetchStockHistory = async (itemId, limit = 20) => {
    const { data, error } = await supabase
      .from('stock_adjustments')
      .select('*')
      .eq('item_id', itemId)
      .order('changed_at', { ascending: false })
      .limit(limit);
    if (error) {
      console.error('Failed to fetch stock history:', error);
      return [];
    }
    return data || [];
  };

  // Real end-of-day stock take: reconciles stock_quantity to what an admin
  // physically counted, and keeps a permanent per-day snapshot (via the
  // record_closing_stock RPC) so past closing counts stay answerable later.
  const recordClosingStock = async (itemId, countedQuantity) => {
    const { data, error } = await supabase.rpc('record_closing_stock', {
      p_item_id: itemId,
      p_counted_quantity: countedQuantity
    });
    if (error) throw error;
    setMenu(prev => prev.map(i => i.id === itemId
      ? { ...i, stock_quantity: countedQuantity, inStock: countedQuantity > 0, in_stock: countedQuantity > 0 }
      : i
    ));
    return data;
  };

  const deleteMenuItem = async (id) => {
    const previousMenu = menu;
    // Optimistic UI update -- the realtime subscription's DELETE handler
    // would eventually catch this too, but don't make the admin wait on a
    // round-trip for something they just confirmed.
    setMenu(prev => prev.filter(item => item.id !== id));
    try {
      const { error } = await supabase.from('menu_items').delete().eq('id', id);
      if (error) {
        console.error('Failed to delete menu item:', error);
        alert('Error deleting item: ' + error.message);
        setMenu(previousMenu);
        return false;
      }
      return true;
    } catch (err) {
      console.error('Exception deleting menu item:', err);
      setMenu(previousMenu);
      return false;
    }
  };

  // Swaps sort_order with the adjacent item in the same category (moving
  // across categories via this control wouldn't map to anything the
  // customer-facing menu shows, since items are grouped by category there).
  const moveMenuItem = async (id, direction) => {
    const item = menu.find(m => m.id === id);
    if (!item) return;
    const siblings = menu
      .filter(m => m.category === item.category)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    const idx = siblings.findIndex(s => s.id === id);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= siblings.length) return;
    const other = siblings[swapIdx];
    const aOrder = item.sort_order ?? 0;
    const bOrder = other.sort_order ?? 0;

    setMenu(prev => prev.map(m => {
      if (m.id === item.id) return { ...m, sort_order: bOrder };
      if (m.id === other.id) return { ...m, sort_order: aOrder };
      return m;
    }));

    const [{ error: err1 }, { error: err2 }] = await Promise.all([
      supabase.from('menu_items').update({ sort_order: bOrder }).eq('id', item.id),
      supabase.from('menu_items').update({ sort_order: aOrder }).eq('id', other.id)
    ]);
    if (err1 || err2) {
      console.error('Failed to reorder menu item:', err1 || err2);
      setMenu(prev => prev.map(m => {
        if (m.id === item.id) return { ...m, sort_order: aOrder };
        if (m.id === other.id) return { ...m, sort_order: bOrder };
        return m;
      }));
    }
  };

const clearManualOverride = async (id) => {
    // Optimistic UI update
    setMenu(prev => prev.map(i => i.id === id ? { ...i, manual_override: false } : i));
    
    // DB update
    await supabase.from('menu_items')
      .update({ manual_override: false })
      .eq('id', id);
  };

  // Category CRM State
  const [categoriesList, setCategoriesList] = useState(() => {
    try {
      const saved = localStorage.getItem('munchies_categories_crm');
      return saved ? JSON.parse(saved) : [
        { id: 'cat-1', code: 'BBQ', label: 'BBQ Burgers', icon: '🔥', color: '#ef4444' },
        { id: 'cat-2', code: 'PREMIUM', label: 'Premium Combos', icon: '👑', color: '#8b5cf6' },
        { id: 'cat-3', code: 'PLATTERS', label: 'Platters', icon: '🍽️', color: '#f59e0b' },
        { id: 'cat-4', code: 'SIDES', label: 'Fries & Sides', icon: '🥗', color: '#10b981' },
        { id: 'cat-5', code: 'DRINKS', label: 'Drinks & Desserts', icon: '🥤', color: '#3b82f6' }
      ];
    } catch (e) {
      return [];
    }
  });

  const saveCategoriesList = (newList) => {
    setCategoriesList(newList);
    localStorage.setItem('munchies_categories_crm', JSON.stringify(newList));
  };

  const addCategory = (code, label, icon, color) => {
    const codeClean = (code || label).toUpperCase().replace(/\s+/g, '_');
    const newCat = {
      id: 'cat-' + Date.now(),
      code: codeClean,
      label: label || codeClean,
      icon: icon || '🍔',
      color: color || '#ef4444'
    };
    const newList = [...categoriesList, newCat];
    saveCategoriesList(newList);
    return newCat;
  };

  const updateCategory = (id, fields) => {
    const updated = categoriesList.map(c => c.id === id ? { ...c, ...fields } : c);
    saveCategoriesList(updated);
  };

  const deleteCategory = (id) => {
    const updated = categoriesList.filter(c => c.id !== id);
    saveCategoriesList(updated);
  };

  const isPromoActive = (item) => {
    if (!item.promo_price) return false;
    const now = new Date();
    const start = item.promo_start ? new Date(item.promo_start) : null;
    const end = item.promo_end ? new Date(item.promo_end) : null;
    if (start && now < start) return false;
    if (end && now > end) return false;
    return true;
  };

  const updatePromo = async (id, promoPriceCents, startDateIso, endDateIso) => {
    const promoData = {
      promo_price: promoPriceCents || null,
      promo_start: startDateIso || null,
      promo_end: endDateIso || null,
    };
    const previousMenu = menu;

    // Optimistic UI update
    setMenu(prev => prev.map(m => m.id === id ? { ...m, ...promoData } : m));

    // DB update
    const { error } = await supabase.from('menu_items').update(promoData).eq('id', id);
    if (error) {
      console.error('Failed to update promo:', error);
      alert('Failed to update promo: ' + error.message);
      setMenu(previousMenu);
    }
  };

  const updateOrderState = async (orderId, newState) => {
    // Save original state for potential rollback
    const originalOrders = [...orders];

    // Optimistic UI update
    setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: newState } : o));
    
    // DB update
    const { error } = await supabase.from('orders').update({ status: newState }).eq('id', orderId);
    if (error) {
      console.error("Failed to update order state:", error);
      alert("Failed to update order status: " + error.message);
      // Revert optimistic update
      setOrders(originalOrders);
    }
  };

  // Customer-facing "I collected my food" action. This can't reuse
  // updateOrderState: that does a raw client-side table UPDATE, which only
  // "Admins can update orders" (is_admin()) is allowed to perform -- a real
  // customer's own update matches 0 rows under RLS and silently no-ops. The
  // collect_order() RPC runs as SECURITY DEFINER and checks ownership +
  // that the order is actually READY before flipping it to COLLECTED.
  const collectOrder = async (orderId) => {
    const { data, error } = await supabase.rpc('collect_order', { p_order_id: orderId });
    if (error || !data) {
      console.error('Failed to collect order:', error);
      alert("We couldn't complete that right now. Please try again, or contact us via WhatsApp.");
      return false;
    }
    return true;
  };

  const cancelOrder = async (orderId, reason, wasteAction = 'restore', isAdmin = false, note = null) => {
    const order = orders.find(o => o.id === orderId);
    if (!order || order.status === 'COLLECTED' || order.status === 'CANCELLED') return false;

    // Optimistic update
    setOrders(orders.map(o => o.id === orderId ? { ...o, status: 'CANCELLED', cancellation_reason: reason, cancel_reason: reason, cancel_note: note } : o));

    // 1. Try atomic RPC first
    const { error: rpcError } = await supabase.rpc('cancel_order', {
      p_order_id: orderId,
      p_reason: reason,
      p_waste_action: wasteAction, // 'restore' or 'waste'
      p_note: note
    });

    // 2. Error handling: Admin sees technical detail, customers see calm masked message
    if (rpcError) {
      console.error('RPC cancel_order failed:', rpcError.message);
      if (isAdmin) {
        alert('Admin Error: cancel_order RPC failed - ' + rpcError.message);
      } else {
        alert("We couldn't complete that right now. Please try again, or contact us via WhatsApp.");
      }
      // Revert optimistic update
      setOrders(orders.map(o => o.id === orderId ? order : o));
      return false;
    }

    return true;
  };

  const uploadImage = async (originalFile) => {
    if (!originalFile) return null;
    const file = await compressImage(originalFile);
    // Small copy for thumbnails, saved as <name>-thumb.webp next to the
    // photo (see utils/imageVariants.js). Only when the photo itself became
    // WebP, so the two names always pair up.
    const isWebp = file.type === 'image/webp';
    const thumb = isWebp ? await compressImage(originalFile, { maxSide: 192, quality: 0.8 }) : null;
    // Card-size copy (<name>-md.webp) so cards don't download the full photo.
    const medium = isWebp ? await compressImage(originalFile, { maxSide: 800, quality: 0.78 }) : null;

    // Generate a unique filename
    const fileExt = file.name.split('.').pop();
    const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;
    
    const { data, error } = await supabase.storage
      .from('menu-images')
      .upload(fileName, file, { contentType: file.type || undefined, cacheControl: '31536000' });
      
    if (error) {
      console.error('Error uploading image:', error);
      throw error;
    }

    if (thumb && thumb.type === 'image/webp') {
      const thumbName = fileName.replace(/\.webp$/i, '-thumb.webp');
      const { error: thumbErr } = await supabase.storage
        .from('menu-images')
        .upload(thumbName, thumb, { contentType: 'image/webp', cacheControl: '31536000' });
      // Pages fall back to the full photo when a thumb is missing.
      if (thumbErr) console.warn('Thumbnail upload failed:', thumbErr.message);
    }
    if (medium && medium.type === 'image/webp') {
      const { error: mdErr } = await supabase.storage
        .from('menu-images')
        .upload(fileName.replace(/\.webp$/i, '-md.webp'), medium, { contentType: 'image/webp', cacheControl: '31536000' });
      if (mdErr) console.warn('Card-size upload failed:', mdErr.message);
    }
    
    // Get public URL
    const { data: publicUrlData } = supabase.storage
      .from('menu-images')
      .getPublicUrl(fileName);
      
    return publicUrlData.publicUrl;
  };
  
  const addAddon = async (name, priceFloat, image = null, costPriceFloat = '') => {
    const cents = priceFloat === '' ? null : Math.round(parseFloat(priceFloat) * 100);
    const costCents = costPriceFloat === '' || costPriceFloat == null ? null : Math.round(parseFloat(costPriceFloat) * 100);
    const nextSortOrder = addons.length > 0
      ? Math.max(...addons.map(a => a.sort_order ?? 0)) + 1
      : 1;
    const newAddon = {
      id: crypto.randomUUID(),
      name,
      price: cents,
      cost_price: costCents,
      image,
      sort_order: nextSortOrder
    };
    
    // Insert into DB FIRST, only update UI if successful
    const { cost_price: newCost, ...newRow } = newAddon;
    const { error } = await supabase.from('addons').insert([newRow]);
    if (error) {
      console.error('Failed to add addon:', error);
      alert('Failed to add addon: ' + error.message);
      throw error;
    }
    
    // Only add to UI after DB confirms success
    setAddons(prev => [...prev, newAddon]);
    if (newCost != null) await saveItemCost('addon', newAddon.id, newCost);
  };
  
  const deleteAddon = async (id) => {
    const previousAddons = addons;
    // Optimistic UI update
    setAddons(prev => prev.filter(a => a.id !== id));
    const { error } = await supabase.from('addons').delete().eq('id', id);
    if (error) {
      console.error('Failed to delete addon:', error);
      alert('Failed to delete addon: ' + error.message);
      setAddons(previousAddons);
    }
  };

  // Add-ons aren't grouped by anything customer-facing, so this just swaps
  // sort_order with the next/previous item in the flat list.
  const moveAddon = async (id, direction) => {
    const sorted = [...addons].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    const idx = sorted.findIndex(a => a.id === id);
    if (idx === -1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= sorted.length) return;
    const item = sorted[idx];
    const other = sorted[swapIdx];
    const aOrder = item.sort_order ?? 0;
    const bOrder = other.sort_order ?? 0;

    setAddons(prev => prev.map(a => {
      if (a.id === item.id) return { ...a, sort_order: bOrder };
      if (a.id === other.id) return { ...a, sort_order: aOrder };
      return a;
    }));

    const [{ error: err1 }, { error: err2 }] = await Promise.all([
      supabase.from('addons').update({ sort_order: bOrder }).eq('id', item.id),
      supabase.from('addons').update({ sort_order: aOrder }).eq('id', other.id)
    ]);
    if (err1 || err2) {
      console.error('Failed to reorder addon:', err1 || err2);
      setAddons(prev => prev.map(a => {
        if (a.id === item.id) return { ...a, sort_order: aOrder };
        if (a.id === other.id) return { ...a, sort_order: bOrder };
        return a;
      }));
    }
  };

  const updateAddonPrice = async (id, newPriceFloat) => {
    const cents = newPriceFloat === '' || isNaN(newPriceFloat) ? null : Math.round(newPriceFloat * 100);
    const previousAddons = addons;

    // Optimistic UI update
    setAddons(addons.map(a => a.id === id ? { ...a, price: cents } : a));

    // DB update
    const { error } = await supabase.from('addons').update({ price: cents }).eq('id', id);
    if (error) {
      console.error('Failed to update addon price:', error);
      alert('Failed to update addon price: ' + error.message);
      setAddons(previousAddons);
    }
  };
  
  // Generic addon field updater (name/image today) -- mirrors updateMenuItem.
  const updateAddon = async (id, allFields) => {
    // The cost price goes to the private item_costs table, never the add-on row.
    const { cost_price: costCents, ...fields } = allFields;
    if (Object.prototype.hasOwnProperty.call(allFields, 'cost_price')) {
      if (await saveItemCost('addon', id, costCents ?? null)) {
        setAddons(prev => prev.map(a => a.id === id ? { ...a, cost_price: costCents ?? null } : a));
      }
    }
    if (Object.keys(fields).length === 0) return;
    const previousAddons = addons;
    setAddons(prev => prev.map(a => a.id === id ? { ...a, ...fields } : a));
    const { error } = await supabase.from('addons').update(fields).eq('id', id);
    if (error) {
      console.error('Failed to update addon:', error);
      alert('Failed to update addon: ' + error.message);
      setAddons(previousAddons);
    }
  };

  const toggleItemAddon = async (itemId, addonId) => {
    const currentList = itemAddons[itemId] || [];
    const isLinked = currentList.includes(addonId);
    
    if (isLinked) {
      // Optimistic: remove from UI immediately
      setItemAddons(prev => ({
        ...prev,
        [itemId]: (prev[itemId] || []).filter(id => id !== addonId)
      }));
      // Unlink in DB
      const { error } = await supabase.from('item_addons').delete().match({ menu_item_id: itemId, addon_id: addonId });
      if (error) {
        console.error('Failed to unlink addon:', error);
        alert('Failed to unlink addon: ' + error.message);
        // Revert on failure
        setItemAddons(prev => ({
          ...prev,
          [itemId]: [...(prev[itemId] || []), addonId]
        }));
      }
    } else {
      // Optimistic: add to UI immediately
      setItemAddons(prev => ({
        ...prev,
        [itemId]: [...(prev[itemId] || []), addonId]
      }));
      // Link in DB
      const { error } = await supabase.from('item_addons').insert([{ menu_item_id: itemId, addon_id: addonId }]);
      if (error) {
        console.error('Failed to link addon:', error);
        alert('Failed to link addon: ' + error.message);
        // Revert on failure
        setItemAddons(prev => ({
          ...prev,
          [itemId]: (prev[itemId] || []).filter(id => id !== addonId)
        }));
      } else {
        console.log('Successfully linked addon', addonId, 'to item', itemId);
      }
    }
  };

  // --- Customer Actions ---
  const addToCart = (item, selectedAddons = [], choices = []) => {
    const cartItemId = cartLineId(item.id, selectedAddons, choices);
    const swapCharge = totalSwapCharge(item.id, choices, swapSlots, meatLadder);

    // ✅ Always look up the live menu item for stock — never trust the frozen prop snapshot
    // The 'item' passed in may be stale if the modal was opened before a realtime update arrived
    const liveItem = menu.find(m => m.id === item.id) || item;

    // ✅ Check stock OUTSIDE setCart using current cart state
    const totalInCart = cart
      .filter(i => i.id === item.id)
      .reduce((sum, i) => sum + i.quantity, 0);

    const stock = liveItem.stock_quantity ?? null;
    if (stock !== null && totalInCart >= stock) {
      alert(`Sorry! Only ${stock} left in stock for ${liveItem.name}.`);
      return; // abort — do NOT call setCart
    }

    setCart(prev => {
      const existing = prev.find(i => i.cartItemId === cartItemId);
      if (existing) {
        return prev.map(i => i.cartItemId === cartItemId ? { ...i, quantity: i.quantity + 1 } : i);
      }
      return [...prev, { ...item, cartItemId, selectedAddons, choices, swapCharge, quantity: 1 }];
    });
  };

  const removeFromCart = (cartItemId) => setCart(prev => prev.filter(i => i.cartItemId !== cartItemId));

  const updateQuantity = (cartItemId, quantity) => {
    if (quantity <= 0) return removeFromCart(cartItemId);

    // ✅ Check stock OUTSIDE setCart using current cart state
    const targetItem = cart.find(i => i.cartItemId === cartItemId);
    if (!targetItem) return;

    const otherQty = cart
      .filter(i => i.id === targetItem.id && i.cartItemId !== cartItemId)
      .reduce((sum, i) => sum + i.quantity, 0);

    const stock = targetItem.stock_quantity ?? null;
    if (stock !== null && (otherQty + quantity) > stock) {
      alert(`Sorry! Only ${stock} left in stock for ${targetItem.name}.`);
      return; // abort — do NOT call setCart
    }

    setCart(prev => prev.map(i => i.cartItemId === cartItemId ? { ...i, quantity } : i));
  };

  const updateCartItemAddons = (oldCartItemId, newSelectedAddons) => {
    setCart(prev => {
      const oldItem = prev.find(i => i.cartItemId === oldCartItemId);
      if (!oldItem) return prev;

      const newCartItemId = cartLineId(oldItem.id, newSelectedAddons, oldItem.choices);

      if (newCartItemId === oldCartItemId) return prev; // no change

      const existingItem = prev.find(i => i.cartItemId === newCartItemId);
      if (existingItem) {
        // Merge quantities if the new addon combo already exists
        return prev
          .map(i => i.cartItemId === newCartItemId ? { ...i, quantity: i.quantity + oldItem.quantity } : i)
          .filter(i => i.cartItemId !== oldCartItemId);
      } else {
        // Just update the item in place
        return prev.map(i => i.cartItemId === oldCartItemId ? { ...i, cartItemId: newCartItemId, selectedAddons: newSelectedAddons } : i);
      }
    });
  };

  const clearCart = () => setCart([]);


  const cartTotal = cart.reduce((total, cartItem) => {
    const menuItem = menu.find(m => m.id === cartItem.id);
    // menu hasn't finished loading yet (cart rehydrates from localStorage
    // instantly on page load, menu fetches async) or the item no longer
    // exists in the live menu -- fall back to the price captured on the
    // cart item itself rather than silently counting it as free.
    const priceToUse = menuItem
      ? (isPromoActive(menuItem) ? menuItem.promo_price : menuItem.price)
      : cartItem.price;
    const addonsTotal = (cartItem.selectedAddons || []).reduce((sum, a) => sum + (a.price || 0), 0);
    return total + ((priceToUse + addonsTotal + (cartItem.swapCharge || 0)) * cartItem.quantity);
  }, 0);


  const cartCount = cart.reduce((count, item) => count + item.quantity, 0);

  const placeOrder = async (paymentMethod = 'Cash', scheduledTime = null, appliedPromoCode = null, discountAmount = 0, freeItemId = null, freeItemName = null, specialInstructions = null, requestKey = null) => {
    const notes = specialInstructions && specialInstructions.trim() ? specialInstructions.trim().slice(0, 300) : null;

    if (cart.length === 0) return null;

    let finalCart = [...cart];
    if (freeItemId && freeItemName) {
      finalCart.push({
        id: freeItemId,
        cartItemId: crypto.randomUUID(),
        name: freeItemName + ' (FREE)',
        price: 0,
        quantity: 1,
        selectedAddons: []
      });
    }

    // Ground-Truth Database Status Verification (Direct DB Query before placing order)
    try {
      const { data: latestSettings } = await supabase
        .from('store_settings')
        .select('status, opening_time, closing_time')
        .eq('id', 'main_store')
        .maybeSingle();

      if (latestSettings) {
        setShopSettings(prev => ({
          ...prev,
          status: latestSettings.status || 'OPEN',
          openingTime: latestSettings.opening_time || '10:00',
          closingTime: latestSettings.closing_time || '22:00'
        }));

        if (latestSettings.status === 'PAUSED') {
          alert('The shop is currently PAUSED for orders. New orders cannot be accepted at this time.');
          return null;
        }

        if (latestSettings.status === 'CLOSED') {
          alert('The shop is currently CLOSED. New orders cannot be accepted at this time.');
          return null;
        }
      }
    } catch (e) {
      console.warn('Could not verify store_settings before order placement:', e);
    }

    // Fallback in-memory status check
    if (shopSettings?.status === 'PAUSED') {
      alert('The shop is currently PAUSED for orders. New orders cannot be accepted at this time.');
      return null;
    }
    if (shopSettings?.status === 'CLOSED') {
      alert('The shop is currently CLOSED. New orders cannot be accepted at this time.');
      return null;
    }

    // Validate items exist and calculate deductions
    const stockMap = {};
    const validCart = [];
    let hasDeadItems = false;

    finalCart.forEach(cartItem => {
      if (cartItem.price === 0 && cartItem.name.includes('(FREE)')) {
        validCart.push(cartItem);
        return;
      }
      const existsInMenu = menu.some(m => String(m.id) === String(cartItem.id));
      if (existsInMenu) {
        stockMap[cartItem.id] = (stockMap[cartItem.id] || 0) + cartItem.quantity;
        validCart.push(cartItem);
      } else {
        hasDeadItems = true;
      }
    });

    if (hasDeadItems) {
      alert("Some items in your cart are no longer available on our menu. We've removed them from your cart. Please review your order.");
      setCart(validCart.filter(item => !(item.price === 0 && item.name.includes('(FREE)'))));
      return null;
    }

    // Convert map to array of objects for the RPC function
    const deductions = Object.entries(stockMap).map(([item_id, quantity]) => ({
      item_id,
      quantity
    }));

    const finalTotal = Math.max(0, cartTotal - discountAmount);

    // Store only the fields an order actually needs on record — finalCart items are
    // full live menu_items rows (description, image, stock counters, Loyverse ids,
    // promo window, etc.) which are never read back off a saved order anywhere in
    // the app. Keeping them would bloat orders.items (and every future fetch of it)
    // with several hundred bytes of dead weight per line item for no benefit.
    const orderItems = finalCart.map(item => ({
      id: item.id,
      name: item.name,
      category: item.category,
      price: item.price,
      quantity: item.quantity,
      selectedAddons: (item.selectedAddons || []).map(a => ({ id: a.id, name: a.name, price: a.price })),
      // Only which meat; the server works out names and the charge itself.
      ...((item.choices || []).length ? { choices: toServerChoices(item.choices) } : {})
    }));

    // id is minted atomically by place_order() server-side — a client-side
    // guess here would race with other customers checking out concurrently
    // (see supabase/migrations/20260829000000_atomic_order_id_generation.sql).
    const newOrder = {
      items: orderItems,
      total: finalTotal,
      status: 'PENDING',
      payment_method: paymentMethod,
      customer_name: user ? user.name : 'Guest',
      customer_phone: user && user.phone ? user.phone : 'No Phone',
      user_id: user ? user.id : null,
      promo_code_used: appliedPromoCode,
      discount_amount: discountAmount,
      notes
    };

    // Calculate atomic add-on deductions (multiplied by cart item quantity)
    const addonStockMap = {};
    finalCart.forEach(cartItem => {
      const qty = cartItem.quantity || 1;
      (cartItem.selectedAddons || []).forEach(addon => {
        if (addon && addon.id) {
          addonStockMap[addon.id] = (addonStockMap[addon.id] || 0) + qty;
        }
      });
    });
    const addon_deductions = Object.entries(addonStockMap).map(([addon_id, quantity]) => ({
      addon_id,
      quantity
    }));

    // Use atomic RPC for race-condition-free stock deduction for BOTH menu items and add-ons
    // place_order_once() = place_order() that is safe to repeat: the same key returns the order that
    // already exists instead of making a second one, and a customer cannot flood the kitchen.
    // If the database does not have it yet, fall back to place_order() so checkout never breaks.
    const orderArgs = {
      deductions,
      payload: newOrder,
      p_promo_code: appliedPromoCode,
      p_user_id: user ? user.id : null,
      addon_deductions,
      p_notes: notes
    };
    let { data, error } = requestKey
      ? await supabase.rpc('place_order_once', { p_request_key: requestKey, ...orderArgs })
      : await supabase.rpc('place_order', orderArgs);
    if (error && requestKey && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''))) {
      ({ data, error } = await supabase.rpc('place_order', orderArgs));
    }

    if (error) {
      console.error('Failed to place order via RPC:', error);
      const limit = /^ORDER_LIMIT:\s*(.+)$/.exec(error.message || '');
      alert(limit ? limit[1] : "We couldn't complete that right now. Please try again, or contact us via WhatsApp.");
      return null;
    }

    let newOrderId = null;
    if (typeof data === 'string') newOrderId = data;
    else if (typeof data === 'object' && data?.id) newOrderId = data.id;
    else if (typeof data === 'number') newOrderId = String(data);

    if (!newOrderId) {
      console.error('place_order RPC returned no order id:', data);
      alert("We couldn't complete that right now. Please try again, or contact us via WhatsApp.");
      return null;
    }

    // Optimistically update stock in the UI
    deductions.forEach(({ item_id, quantity }) => {
      setMenu(prev => prev.map(i => {
        if (i.id === item_id) {
          const newQty = Math.max(0, (i.stock_quantity || 0) - quantity);
          const newInStock = newQty > 0;
          return { ...i, stock_quantity: newQty, inStock: newInStock, in_stock: newInStock };
        }
        return i;
      }));
    });

    // Optimistically add to local orders
    const completeNewOrder = { ...newOrder, id: newOrderId, created_at: new Date().toISOString() };
    setOrders(prev => [completeNewOrder, ...prev]);

    clearCart();
    return newOrderId;
  };

  // Admin accepts an incoming PENDING order → starts the timer
  const acceptOrder = async (orderId) => {
    const order = orders.find(o => o.id === orderId);
    if (!order) return;

    // Dynamic cook time: ≥ RM100 (10000 cents) → 20 min, else 15 min
    const cookSeconds = order.total >= 10000 ? 1200 : 900;
    const nowStr = new Date().toISOString();

    // Optimistic update (keeps local timer state intact)
    setOrders(prev => prev.map(o => o.id === orderId
      ? { ...o, status: 'COOKING', cooking_started_at: nowStr, cook_time_seconds: cookSeconds }
      : o
    ));

    let { error } = await supabase.from('orders')
      .update({ 
        status: 'COOKING',
        cooking_started_at: nowStr,
        cook_time_seconds: cookSeconds
      })
      .eq('id', orderId);

    // Fallback if the user's database has cooking_started_at as bigint (int8) instead of timestamptz
    if (error && error.message.includes("type bigint")) {
      const { error: retryError } = await supabase.from('orders')
        .update({ 
          status: 'COOKING',
          cooking_started_at: Date.now(),
          cook_time_seconds: cookSeconds
        })
        .eq('id', orderId);
      error = retryError;
    }

    if (error) {
       console.error("Failed to accept order:", error);
       alert("Failed to accept order: " + error.message + " (Did you run the SQL migration?)");
       // Revert optimistic update
       setOrders(prev => prev.map(o => o.id === orderId ? order : o));
       return;
    }
    
    console.log(`[REALTIME LAG TEST] DB Write Succeeded for ${orderId}: ${Date.now()}`);
  };

  const redeemPrize = async (prizeId) => {
    if (!user || !user.id) {
      alert('You must be logged in to redeem prizes.');
      return null;
    }
    const { data, error } = await supabase.rpc('redeem_prize', {
      p_user_id: user.id,
      p_prize_id: prizeId
    });
    if (error) {
      alert("We couldn't complete that right now. Please try again, or contact us via WhatsApp.");
      return null;
    }
    if (!data.success) {
      alert("We couldn't complete that right now. Please try again, or contact us via WhatsApp.");
      return null;
    }
    // Deduct points locally
    const spent = data.points_spent;
    setUser(prev => prev ? ({ ...prev, points: (prev.points || 0) - spent }) : prev);
    try { localStorage.setItem('munchies_pts_' + user.id, ((user.points || 0) - spent).toString()); } catch(e) {}
    return data;
  };

  // GrabFood has no live order integration (that's a bigger, separate build
  // -- see the app conversation this shipped from) -- staff read two numbers
  // off Grab's own merchant portal once a day (items sold, and the net
  // settled payout already correct after commission/SST/promo funding) and
  // this turns that into one orders row (channel='Grab') plus a real stock
  // deduction per item, via a single atomic RPC transaction so a partial
  // failure can't record the sale without its stock deduction.
  const logGrabfoodDailyEntry = async (entryDate, items, netTotalCents, addonItems = [], grabOrderRef = null) => {
    const { data, error } = await supabase.rpc('log_grabfood_daily_entry', {
      p_entry_date: entryDate,
      p_items: items,
      p_net_total_cents: netTotalCents,
      p_addon_items: addonItems,
      p_grab_order_ref: grabOrderRef
    });
    if (error) {
      return { success: false, error: error.message };
    }
    // Refresh local stock levels for whatever this deducted -- same
    // approach fulfillRedemption already uses after its own RPC call.
    // Addons stock changes don't reach other clients via realtime (that
    // channel only handles INSERT/DELETE, not UPDATE), so this refetch is
    // the only way this session's own addons list picks up the deduction.
    const { data: freshMenu } = await supabase.from('menu_items').select('*');
    if (freshMenu) setMenu(freshMenu.map(item => ({ ...item, inStock: item.in_stock, price: item.price })));
    if (addonItems.length > 0) {
      const { data: freshAddons } = await supabase.from('addons').select('*').order('sort_order', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true });
      if (freshAddons) setAddons(freshAddons);
    }
    return { success: true, ...data };
  };

  // Correct a GrabFood entry in one step: the old entry is undone (stock back) and the corrected one is
  // logged under the same Grab number, all inside one database call. If it is refused, nothing changes.
  const editGrabfoodEntry = async (orderId, entryDate, items, netTotalCents, addonItems = [], grabOrderRef = null) => {
    const { data, error } = await supabase.rpc('edit_grabfood_entry', {
      p_order_id: orderId,
      p_entry_date: entryDate,
      p_items: items,
      p_net_total_cents: netTotalCents,
      p_addon_items: addonItems,
      p_grab_order_ref: grabOrderRef
    });
    if (error) {
      return { success: false, error: error.message };
    }
    // The old entry is now voided (the new one arrives through the normal live update).
    setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: 'CANCELLED', cancel_reason: 'GrabFood entry corrected', cancel_note: 'Edited: replaced by a corrected entry' } : o));
    // Refresh local stock levels for whatever this deducted -- same
    // approach fulfillRedemption already uses after its own RPC call.
    // Addons stock changes don't reach other clients via realtime (that
    // channel only handles INSERT/DELETE, not UPDATE), so this refetch is
    // the only way this session's own addons list picks up the deduction.
    const { data: freshMenu } = await supabase.from('menu_items').select('*');
    if (freshMenu) setMenu(freshMenu.map(item => ({ ...item, inStock: item.in_stock, price: item.price })));
    {
      const { data: freshAddons } = await supabase.from('addons').select('*').order('sort_order', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true });
      if (freshAddons) setAddons(freshAddons);
    }
    return { success: true, ...data };
  };

  // Undo a mistaken GrabFood entry: reverses both item and add-on stock
  // (add-on reversal reads addon_deduction_log server-side, which is why
  // that log is written in the first place) and voids the order. Mirrors
  // cancelOrder's optimistic-update shape, but calls a dedicated RPC since
  // cancel_order() refuses any order already status='COLLECTED', which
  // every GrabFood entry is inserted as.
  const undoGrabfoodEntry = async (orderId, note = null) => {
    const order = orders.find(o => o.id === orderId);
    if (!order || order.status === 'CANCELLED') return { success: false, error: 'Already undone.' };

    setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: 'CANCELLED', cancel_reason: 'GrabFood entry corrected', cancel_note: note } : o));

    const { data, error } = await supabase.rpc('undo_grabfood_daily_entry', {
      p_order_id: orderId,
      p_note: note
    });
    if (error) {
      setOrders(prev => prev.map(o => o.id === orderId ? order : o));
      return { success: false, error: error.message };
    }

    const { data: freshMenu } = await supabase.from('menu_items').select('*');
    if (freshMenu) setMenu(freshMenu.map(item => ({ ...item, inStock: item.in_stock, price: item.price })));
    const { data: freshAddons } = await supabase.from('addons').select('*').order('sort_order', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true });
    if (freshAddons) setAddons(freshAddons);

    return { success: true, ...data };
  };

  const fetchAdminRedemptions = async () => {
    const { data, error } = await supabase.from('redemptions').select('*, profiles:user_id(name, phone)').order('redeemed_at', { ascending: false }).limit(100);
    if (!error && data) setRedemptions(data);
  };

  const fulfillRedemption = async (redemptionId, adminId) => {
    const { data, error } = await supabase.rpc('fulfill_redemption', {
      p_redemption_id: redemptionId,
      p_admin_id: adminId
    });
    if (error || !data?.success) {
      alert('Failed to fulfill: ' + (error?.message || data?.error));
      return false;
    }
    setRedemptions(prev => prev.map(r => r.id === redemptionId ? { ...r, status: 'FULFILLED', fulfilled_at: new Date().toISOString() } : r));
    // Refresh menu stock locally
    const { data: freshMenu } = await supabase.from('menu_items').select('*');
    if (freshMenu) setMenu(freshMenu.map(item => ({ ...item, inStock: item.in_stock, price: item.price })));
    return true;
  };

  // Spend points on a free item / add-on for an order that was just placed.
  // Everything is checked server-side (apply_order_reward); the order stands
  // either way, so a failure here only means no reward and no points taken.
  const applyOrderReward = async (orderId, prizeId) => {
    // Make sure a price drop that is due has been switched before coins are taken.
    await Promise.resolve(supabase.rpc('apply_due_reward_prices')).catch(() => {});
    const { data, error } = await supabase.rpc('apply_order_reward', { p_order_id: orderId, p_prize_id: prizeId });
    if (error) return { ok: false, message: error.message || 'The reward could not be added.' };
    const spent = Number(data?.points_spent) || 0;
    setUser(prev => prev ? ({ ...prev, points: Math.max(0, (prev.points || 0) - spent) }) : prev);
    return { ok: true, data };
  };

  // The free platter reward still pays for meat swaps: price the customer's
  // choices on the reward line and add the charge to the order.
  const applyRewardSwaps = async (orderId, choices) => {
    const { data, error } = await supabase.rpc('apply_reward_swaps', { p_order_id: orderId, p_choices: toServerChoices(choices) });
    if (error) return { ok: false, message: error.message || 'The meat choices could not be added.' };
    return { ok: true, charge: Number(data?.charge) || 0 };
  };

  const addLoyaltyPrize = async (prizeData) => {
    const { data, error } = await supabase.from('loyalty_prizes').insert([prizeData]).select().single();
    if (error) { alert('Failed to create prize: ' + error.message); return null; }
    setLoyaltyPrizes(prev => [...prev, data]);
    return data;
  };

  const updateLoyaltyPrize = async (id, fields) => {
    const { error } = await supabase.from('loyalty_prizes').update(fields).eq('id', id);
    if (error) { alert('Failed to update prize: ' + error.message); return false; }
    setLoyaltyPrizes(prev => prev.map(p => p.id === id ? { ...p, ...fields } : p));
    return true;
  };

  const deleteLoyaltyPrize = async (id) => {
    const { error } = await supabase.from('loyalty_prizes').update({ is_active: false }).eq('id', id);
    if (error) { alert('Failed to delete prize: ' + error.message); return false; }
    setLoyaltyPrizes(prev => prev.filter(p => p.id !== id));
    return true;
  };

  // Ingredient-level inventory (recipes / BOM), phase 1: ingredients + recipe
  // links only -- no auto-deduction on sale yet, that's a deliberate
  // follow-up. Admin-only (RLS), so fetched on demand from Admin.jsx rather
  // than baked into the public fetchInitialData load every visitor triggers.
  const fetchIngredients = async () => {
    const { data, error } = await supabase.from('ingredients').select('*').order('name', { ascending: true });
    if (!error && data) setIngredients(data);
  };

  const addIngredient = async (name, unit, costPerUnitFloat) => {
    const costCents = costPerUnitFloat !== '' && costPerUnitFloat != null ? Math.round(Number(costPerUnitFloat) * 100) : null;
    const { data, error } = await supabase.from('ingredients').insert([{ name, unit: unit || 'piece', cost_per_unit: costCents }]).select().single();
    if (error) { alert('Failed to add ingredient: ' + error.message); return null; }
    setIngredients(prev => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
    return data;
  };

  const updateIngredientStock = async (id, qty) => {
    const newQty = Math.max(0, Math.floor(Number(qty) || 0));
    setIngredients(prev => prev.map(i => i.id === id ? { ...i, stock_quantity: newQty } : i));
    const { error } = await supabase.from('ingredients').update({ stock_quantity: newQty }).eq('id', id);
    if (error) console.error('Failed to update ingredient stock:', error);
  };

  const updateIngredientCost = async (id, costFloat) => {
    const costCents = costFloat !== '' && costFloat != null ? Math.round(Number(costFloat) * 100) : null;
    setIngredients(prev => prev.map(i => i.id === id ? { ...i, cost_per_unit: costCents } : i));
    const { error } = await supabase.from('ingredients').update({ cost_per_unit: costCents }).eq('id', id);
    if (error) console.error('Failed to update ingredient cost:', error);
  };

  const updateIngredientName = async (id, name) => {
    const trimmed = (name || '').trim();
    if (!trimmed) return;
    setIngredients(prev => prev.map(i => i.id === id ? { ...i, name: trimmed } : i));
    const { error } = await supabase.from('ingredients').update({ name: trimmed }).eq('id', id);
    if (error) console.error('Failed to update ingredient name:', error);
  };

  const updateIngredientUnit = async (id, unit) => {
    const trimmed = (unit || '').trim();
    if (!trimmed) return;
    setIngredients(prev => prev.map(i => i.id === id ? { ...i, unit: trimmed } : i));
    const { error } = await supabase.from('ingredients').update({ unit: trimmed }).eq('id', id);
    if (error) console.error('Failed to update ingredient unit:', error);
  };

  const updateIngredientLowStockThreshold = async (id, threshold) => {
    const value = Math.max(0, Math.floor(Number(threshold) || 0));
    setIngredients(prev => prev.map(i => i.id === id ? { ...i, low_stock_threshold: value } : i));
    const { error } = await supabase.from('ingredients').update({ low_stock_threshold: value }).eq('id', id);
    if (error) console.error('Failed to update ingredient threshold:', error);
  };

  const deleteIngredient = async (id) => {
    const { error } = await supabase.from('ingredients').delete().eq('id', id);
    if (error) { alert('Failed to delete ingredient: ' + error.message); return false; }
    setIngredients(prev => prev.filter(i => i.id !== id));
    return true;
  };

  const fetchIngredientHistory = async (ingredientId, limit = 20) => {
    const { data, error } = await supabase
      .from('ingredient_adjustments')
      .select('*')
      .eq('ingredient_id', ingredientId)
      .order('changed_at', { ascending: false })
      .limit(limit);
    if (error) { console.error('Failed to fetch ingredient history:', error); return []; }
    return data || [];
  };

  // One item's recipe (menu item or add-on), joined with ingredient details
  // for display. Returns [] for anything with no recipe defined yet -- the
  // normal case for most items in the pilot rollout.
  const fetchRecipe = async (parentType, parentId) => {
    const { data, error } = await supabase
      .from('recipe_items')
      .select('*, ingredient:ingredient_id(id, name, unit, stock_quantity, cost_per_unit)')
      .eq('parent_type', parentType)
      .eq('parent_id', parentId);
    if (error) { console.error('Failed to fetch recipe:', error); return []; }
    return data || [];
  };

  const saveRecipeItem = async (parentType, parentId, ingredientId, quantityPerUnit) => {
    const { data, error } = await supabase
      .from('recipe_items')
      .upsert(
        [{ parent_type: parentType, parent_id: parentId, ingredient_id: ingredientId, quantity_per_unit: quantityPerUnit }],
        { onConflict: 'parent_type,parent_id,ingredient_id' }
      )
      .select('*, ingredient:ingredient_id(id, name, unit, stock_quantity, cost_per_unit)')
      .single();
    if (error) { alert('Failed to save recipe item: ' + error.message); return null; }
    return data;
  };

  const removeRecipeItem = async (id) => {
    const { error } = await supabase.from('recipe_items').delete().eq('id', id);
    if (error) { alert('Failed to remove recipe item: ' + error.message); return false; }
    return true;
  };

    const claimShareBonus = async (orderId, amount, description) => {
    if (!user || !user.id || !amount || !orderId) return;

    // Server enforces the actual limit (one claim per COLLECTED order the
    // caller owns) -- the old signature took a bare amount with no order
    // reference at all, so any authenticated user could call this RPC
    // directly for unlimited points. `amount` here is only for the
    // optimistic local UI update below; the server ignores it and always
    // awards its own fixed amount.
    const { error: rpcErr } = await supabase.rpc('claim_share_bonus', {
      p_order_id: orderId
    });

    if (rpcErr) {
      throw rpcErr; // Throw to be caught and alerted in the UI
    }

    // On success, update local state
    const currentPoints = user.points || 0;
    const newTotal = currentPoints + amount;

    setUser(prev => prev ? ({ ...prev, points: newTotal }) : prev);
    try {
      localStorage.setItem(`munchies_pts_${user.id}`, newTotal.toString());
    } catch (e) {}

    setPointHistory(prev => [{
      id: `TXN-${Math.floor(Math.random() * 10000)}`,
      date: new Date().toISOString().split('T')[0],
      type: 'Bonus',
      amount, description
    }, ...prev]);
  };


  const updateAddonStock = async (id, delta) => {
    const addon = addons.find(a => String(a.id) === String(id));
    if (!addon) return;

    let currentQty = parseInt(addon.stock_quantity, 10);
    if (isNaN(currentQty)) currentQty = 0;

    const newQty = Math.max(0, currentQty + delta);
    const newInStock = newQty > 0;
    const previousAddons = addons;

    // Optimistic UI update
    setAddons(prev => prev.map(a => String(a.id) === String(id) ? { ...a, stock_quantity: newQty, in_stock: newInStock } : a));

    // DB update
    const { error } = await supabase.from('addons').update({ stock_quantity: newQty, in_stock: newInStock }).eq('id', id);
    if (error) {
      console.error('Failed to update addon stock:', error);
      alert('Failed to update addon stock: ' + error.message);
      setAddons(previousAddons);
    }
  };

  const setAddonStockQuantity = async (id, qty) => {
    const newQty = Math.max(0, Math.floor(Number(qty) || 0));
    const newInStock = newQty > 0;
    const previousAddons = addons;

    // Optimistic UI update
    setAddons(prev => prev.map(a => String(a.id) === String(id) ? { ...a, stock_quantity: newQty, in_stock: newInStock } : a));

    // DB update
    const { error } = await supabase.from('addons').update({ stock_quantity: newQty, in_stock: newInStock }).eq('id', id);
    if (error) {
      console.error('Failed to set addon stock quantity:', error);
      alert('Failed to set addon stock quantity: ' + error.message);
      setAddons(previousAddons);
    }
  };

  const updateAddonLowStockThreshold = async (id, threshold) => {
    const val = Math.max(0, parseInt(threshold) || 0);
    const previousAddons = addons;

    // Optimistic UI update
    setAddons(prev => prev.map(a => String(a.id) === String(id) ? { ...a, low_stock_threshold: val } : a));

    // DB update
    const { error } = await supabase.from('addons').update({ low_stock_threshold: val }).eq('id', id);
    if (error) {
      console.error('Failed to update addon low stock threshold:', error);
      alert('Failed to update addon low stock threshold: ' + error.message);
      setAddons(previousAddons);
    }
  };

  // Admin screens read item.cost_price as before; it now comes from item_costs.
  const withCosts = (rows, costs) => (costs
    ? rows.map(r => (costs[String(r.id)] === undefined ? r : { ...r, cost_price: costs[String(r.id)] }))
    : rows);
  const menuView = useMemo(() => withCosts(menu, itemCosts?.menu), [menu, itemCosts]);
  const addonsView = useMemo(() => withCosts(addons, itemCosts?.addon), [addons, itemCosts]);

  return (
    <StoreContext.Provider value={{
      menu: menuView, menuLoadError, cart, cartTotal, cartCount,
      points, tier, pointHistory, orders, addons: addonsView, itemAddons, customers,
      syncWarnings, removeSyncWarning,
      toggleStock, updatePrice, updateLowStockThreshold, addMenuItem, updateMenuItem, deleteMenuItem, moveMenuItem, updateOrderState, collectOrder, acceptOrder, cancelOrder,
      updateStock, setStockQuantity, clearManualOverride, fetchStockHistory, recordClosingStock,
      isPromoActive, updatePromo,
      addAddon, deleteAddon, moveAddon, updateAddon, toggleItemAddon, uploadImage, updateAddonPrice, updateAddonStock, setAddonStockQuantity, updateAddonLowStockThreshold,
      addToCart, removeFromCart, updateQuantity, clearCart, updateCartItemAddons,
      placeOrder, claimShareBonus, fetchSingleOrder,
      loyaltyPrizes, rankPerkPrizes, redemptions, redeemPrize, applyOrderReward, applyRewardSwaps, swapSlots, meatLadder, fetchAdminRedemptions, fulfillRedemption,
      addLoyaltyPrize, updateLoyaltyPrize, deleteLoyaltyPrize, logGrabfoodDailyEntry, editGrabfoodEntry, undoGrabfoodEntry,
      ingredients, fetchIngredients, addIngredient, updateIngredientStock, updateIngredientCost,
      updateIngredientName, updateIngredientUnit,
      updateIngredientLowStockThreshold, deleteIngredient, fetchIngredientHistory,
      fetchRecipe, saveRecipeItem, removeRecipeItem,
      categoriesList, addCategory, updateCategory, deleteCategory,
      shopSettings, updateShopSettings, isShopOpenNow,
      arcade_enabled: shopSettings?.arcade_enabled ?? false,
      setCateringEnabled
    }}>
      {children}
    </StoreContext.Provider>
  );
}

export const useStore = () => useContext(StoreContext);
