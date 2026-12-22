import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import {
  fetchRestaurantOrdersFromSupabase,
  markAllRestaurantOrdersReadInSupabase,
  markRestaurantOrderReadInSupabase,
  subscribeToRestaurantOrders,
  updateRestaurantOrderStatusInSupabase,
} from '../services/supabaseData';
import { OrderStatus, RestaurantOrder } from '../types/menu';
import {
  BrowserNotifStatus,
  getBrowserNotificationPermission,
  playNewOrderChime,
  requestBrowserNotificationPermission,
  showBrowserOrderNotification,
  unlockOrderAudio,
} from '../utils/orderAlerts';

export type OrderSoundStatus = 'unknown' | 'ready' | 'blocked' | 'unsupported';

interface UseRestaurantOrdersOptions {
  restaurantId: string;
  restaurantName: string;
  enabled: boolean;
}

const POLL_INTERVAL_MS = 8_000;

function deduplicateAndSortOrders(list: RestaurantOrder[]): RestaurantOrder[] {
  const map = new Map<string, RestaurantOrder>();
  for (const order of list) {
    if (order && order.id) {
      map.set(order.id, order);
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export function useRestaurantOrders({
  restaurantId,
  restaurantName,
  enabled,
}: UseRestaurantOrdersOptions) {
  const { language, t, formatFC } = useLanguage();
  const { showToast } = useToast();

  const [orders, setOrders] = useState<RestaurantOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatingOrderIds, setUpdatingOrderIds] = useState<Record<string, boolean>>({});
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [latestIncomingOrder, setLatestIncomingOrder] = useState<RestaurantOrder | null>(null);
  const [soundStatus, setSoundStatus] = useState<OrderSoundStatus>('unknown');
  const [notifStatus, setNotifStatus] = useState<BrowserNotifStatus>(() =>
    getBrowserNotificationPermission()
  );

  const knownOrderIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);
  const activeRestaurantRef = useRef(restaurantId);
  const baseTitleRef = useRef<string | null>(null);

  useEffect(() => {
    activeRestaurantRef.current = restaurantId;
    knownOrderIdsRef.current = new Set();
    initializedRef.current = false;
    setOrders([]);
    setLatestIncomingOrder(null);
    setError(null);
  }, [restaurantId, enabled]);

  const notifyForIncomingOrder = useCallback(
    async (incoming: RestaurantOrder) => {
      setLatestIncomingOrder(incoming);
      showToast(
        `${t.pro.messagingNewOrderBanner} — TABLE ${incoming.tableNumber} (${formatFC(incoming.totalFc)})`,
        'info'
      );

      const chimeResult = await playNewOrderChime();
      setSoundStatus(chimeResult === 'played' ? 'ready' : chimeResult);

      showBrowserOrderNotification(
        restaurantName,
        incoming,
        formatFC(incoming.totalFc),
        language === 'fr' ? 'fr' : 'en'
      );
      setNotifStatus(getBrowserNotificationPermission());
    },
    [formatFC, language, restaurantName, showToast, t.pro.messagingNewOrderBanner]
  );

  const mergeFetchedOrders = useCallback(
    (fetched: RestaurantOrder[], notifyNew: boolean) => {
      if (activeRestaurantRef.current !== restaurantId) return;

      const uniqueFetched = deduplicateAndSortOrders(fetched);
      const newlyArrived: RestaurantOrder[] = [];
      for (const order of uniqueFetched) {
        if (!knownOrderIdsRef.current.has(order.id)) {
          knownOrderIdsRef.current.add(order.id);
          if (notifyNew && initializedRef.current && !order.isRead) {
            newlyArrived.push(order);
          }
        }
      }

      initializedRef.current = true;
      setOrders(uniqueFetched);

      if (newlyArrived.length > 0) {
        const newest = deduplicateAndSortOrders(newlyArrived)[0];
        void notifyForIncomingOrder(newest);
      }
    },
    [notifyForIncomingOrder, restaurantId]
  );

  const refreshOrders = useCallback(
    async (options?: { manual?: boolean; notifyNew?: boolean }) => {
      if (!enabled || !restaurantId) return;
      const isManual = Boolean(options?.manual);
      const notifyNew = options?.notifyNew !== false;

      if (isManual) setRefreshing(true);
      try {
        const list = await fetchRestaurantOrdersFromSupabase(restaurantId);
        setError(null);
        mergeFetchedOrders(list, notifyNew);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.toast.supabaseError);
      } finally {
        setLoading(false);
        if (isManual) setRefreshing(false);
      }
    },
    [enabled, mergeFetchedOrders, restaurantId, t.toast.supabaseError]
  );

  useEffect(() => {
    if (!enabled || !restaurantId) return;

    setLoading(true);
    void refreshOrders({ notifyNew: false });

    const unsubscribe = subscribeToRestaurantOrders(restaurantId, {
      onInsert: (order) => {
        if (activeRestaurantRef.current !== restaurantId) return;
        const isFirstSeen = !knownOrderIdsRef.current.has(order.id);
        knownOrderIdsRef.current.add(order.id);

        setOrders((prev) => deduplicateAndSortOrders([order, ...prev]));

        if (isFirstSeen && !order.isRead) {
          void notifyForIncomingOrder(order);
        }
      },
      onUpdate: (order) => {
        if (activeRestaurantRef.current !== restaurantId) return;
        knownOrderIdsRef.current.add(order.id);
        setOrders((prev) =>
          deduplicateAndSortOrders(prev.map((item) => (item.id === order.id ? order : item)))
        );
      },
    });

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshOrders({ notifyNew: true });
      }
    }, POLL_INTERVAL_MS);

    const handleVisibilityOrOnline = () => {
      if (document.visibilityState === 'visible') {
        void refreshOrders({ notifyNew: true });
      }
    };

    window.addEventListener('online', handleVisibilityOrOnline);
    document.addEventListener('visibilitychange', handleVisibilityOrOnline);

    return () => {
      unsubscribe();
      window.clearInterval(intervalId);
      window.removeEventListener('online', handleVisibilityOrOnline);
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
    };
  }, [enabled, notifyForIncomingOrder, refreshOrders, restaurantId]);

  const unreadCount = useMemo(
    () => orders.reduce((count, order) => count + (order.isRead ? 0 : 1), 0),
    [orders]
  );

  useEffect(() => {
    if (typeof document === 'undefined' || !enabled) return;
    if (baseTitleRef.current === null) {
      baseTitleRef.current = document.title.replace(/^\(\d+\)\s+/, '');
    }
    const baseTitle = baseTitleRef.current;
    document.title = unreadCount > 0 ? `(${unreadCount}) ${baseTitle}` : baseTitle;

    return () => {
      if (baseTitleRef.current !== null) {
        document.title = baseTitleRef.current;
      }
    };
  }, [enabled, unreadCount]);

  const enableAlerts = useCallback(async () => {
    const audioResult = await unlockOrderAudio();
    setSoundStatus(audioResult);

    if (audioResult === 'ready') {
      await playNewOrderChime();
    }

    const perm = await requestBrowserNotificationPermission();
    setNotifStatus(perm);
  }, []);

  const unlockAudioOnly = useCallback(async () => {
    const audioResult = await unlockOrderAudio();
    setSoundStatus((prev) => (audioResult === 'ready' || prev === 'unknown' ? audioResult : prev));
  }, []);

  const toggleOrderRead = useCallback(
    async (orderId: string, nextRead: boolean) => {
      const previous = orders;
      setUpdatingOrderIds((prev) => ({ ...prev, [orderId]: true }));
      setOrders((prev) =>
        prev.map((order) =>
          order.id === orderId
            ? { ...order, isRead: nextRead, readAt: nextRead ? new Date().toISOString() : null }
            : order
        )
      );

      if (nextRead && latestIncomingOrder?.id === orderId) {
        setLatestIncomingOrder(null);
      }

      try {
        const updated = await markRestaurantOrderReadInSupabase(orderId, nextRead);
        setOrders((prev) =>
          deduplicateAndSortOrders(prev.map((order) => (order.id === orderId ? updated : order)))
        );
      } catch (err) {
        setOrders(previous);
        showToast(err instanceof Error ? err.message : t.toast.supabaseError, 'error');
      } finally {
        setUpdatingOrderIds((prev) => {
          const copy = { ...prev };
          delete copy[orderId];
          return copy;
        });
      }
    },
    [latestIncomingOrder?.id, orders, showToast, t.toast.supabaseError]
  );

  const updateOrderStatus = useCallback(
    async (orderId: string, nextStatus: OrderStatus) => {
      const previous = orders;
      const nowIso = new Date().toISOString();
      setUpdatingOrderIds((prev) => ({ ...prev, [orderId]: true }));
      setOrders((prev) =>
        prev.map((order) =>
          order.id === orderId
            ? {
                ...order,
                status: nextStatus,
                statusUpdatedAt: nowIso,
                isRead: nextStatus !== 'new' ? true : order.isRead,
                readAt: nextStatus !== 'new' ? order.readAt || nowIso : order.readAt,
              }
            : order
        )
      );

      if (nextStatus !== 'new' && latestIncomingOrder?.id === orderId) {
        setLatestIncomingOrder(null);
      }

      try {
        const updated = await updateRestaurantOrderStatusInSupabase(orderId, nextStatus);
        setOrders((prev) =>
          deduplicateAndSortOrders(prev.map((order) => (order.id === orderId ? updated : order)))
        );
      } catch (err) {
        setOrders(previous);
        showToast(err instanceof Error ? err.message : t.toast.supabaseError, 'error');
      } finally {
        setUpdatingOrderIds((prev) => {
          const copy = { ...prev };
          delete copy[orderId];
          return copy;
        });
      }
    },
    [latestIncomingOrder?.id, orders, showToast, t.toast.supabaseError]
  );

  const markAllOrdersRead = useCallback(async () => {
    if (!restaurantId || unreadCount === 0) return;
    const previous = orders;
    const nowIso = new Date().toISOString();
    setMarkingAllRead(true);
    setOrders((prev) =>
      prev.map((order) => (order.isRead ? order : { ...order, isRead: true, readAt: nowIso }))
    );
    setLatestIncomingOrder(null);

    try {
      await markAllRestaurantOrdersReadInSupabase(restaurantId);
    } catch (err) {
      setOrders(previous);
      showToast(err instanceof Error ? err.message : t.toast.supabaseError, 'error');
    } finally {
      setMarkingAllRead(false);
    }
  }, [orders, restaurantId, showToast, t.toast.supabaseError, unreadCount]);

  const dismissBanner = useCallback(() => {
    setLatestIncomingOrder(null);
  }, []);

  return {
    orders,
    unreadCount,
    loading,
    refreshing,
    error,
    updatingOrderIds,
    markingAllRead,
    latestIncomingOrder,
    soundStatus,
    notifStatus,
    refreshOrders,
    enableAlerts,
    unlockAudioOnly,
    toggleOrderRead,
    updateOrderStatus,
    markAllOrdersRead,
    dismissBanner,
  };
}
