import { ComponentType, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock, Database, RefreshCw, ShieldAlert, ShoppingBag, Wifi } from 'lucide-react';
import { resolvePreferredImageUrl } from './components/CulinaryImage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { HeroSection } from './components/HeroSection';
import { LocationSection } from './components/LocationSection';
import { MenuCatalog } from './components/MenuCatalog';
import { Navbar } from './components/Navbar';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PopularSection } from './components/PopularSection';
import { SpecialtiesSection } from './components/SpecialtiesSection';
import { ToastContainer } from './components/ToastContainer';
import { CartProvider, useCart } from './context/CartContext';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { ToastProvider, useToast } from './context/ToastContext';
import {
  INITIAL_CATEGORIES,
  INITIAL_MENU_ITEMS,
  INITIAL_RESTAURANTS,
} from './data/seedData';
import {
  deleteRestaurantMediaCache,
  getLastConsultedRestaurant,
  removeConsultedRestaurant,
  resetMediaPrefetchState,
  scheduleRestaurantMediaCaching,
} from './services/offlineMediaCache';
import {
  clearOutbox,
  deleteVenueState,
  enqueueOutboxMutation,
  getLastSyncedAt,
  loadCachedSnapshotSync,
  loadOutbox,
  loadPlatformState,
  loadVenueSnapshotSync,
  loadVenueState,
  PlatformState,
  replaceOutbox,
  savePlatformState,
  saveVenueState,
  setLastSyncedAt,
  SyncEntityType,
  SyncOperation,
} from './services/offlineStore';
import {
  assertAuthorized,
  canCreateRestaurant,
  canDeleteRestaurant,
  canEditRestaurant,
  canManageAccounts,
  canManageCategory,
  canManageMenuForRestaurant,
  canPushServerSync,
  canToggleRestaurantStatus,
  PermissionError,
} from './services/permissions';
import {
  autoTranslateEntityOnSave,
  loadTranslationsForRestaurant,
  readCachedTranslationsMap,
  removeEntityTranslations,
} from './services/translationService';
import { TranslationEntryMap } from './types/menu';
import {
  buildNonConflictingServerMerge,
  canActorReplayMutation,
  changeOwnLocalPassword,
  createLocalServerOwner,
  fetchLocalServerInfo,
  getLocalAuthToken,
  listLocalServerUsers,
  LocalServerInfo,
  reassignLocalServerOwner,
  resetLocalServerUserPassword,
  restoreLocalServerSession,
  SyncConflictDetail,
  syncPendingOutboxWithSupabase,
  SyncStatus,
  syncWithServer,
  toggleLocalServerUserActive,
  updateLocalServerUser,
  updateOwnLocalCredentials,
} from './services/syncService';
import type { LegacyReconciliationSummary } from './services/supabaseData';
import {
  AppView,
  Category,
  CustomerOrderTracking,
  MenuItem,
  PlatformUser,
  Restaurant,
  RestaurantOrder,
} from './types/menu';
import {
  buildCustomerTrackingUrl,
  CustomerOrderReceipt,
  isValidTrackingParams,
  loadCustomerOrderReceipt,
} from './utils/customerOrderStorage';
import { getScopedCategoriesForRestaurant } from './utils/menuCategories';
import {
  getRestaurantMonogram,
  isLocalNetworkHost,
  shouldTryLocalImageMirror,
} from './utils/mobileCompat';
import {
  buildTiptopInitialShellRestaurant,
  isOrderMessagingEnabled,
  isTiptopLoungeTheme,
  TIPTOP_DEFAULT_HERO_IMAGE,
} from './utils/restaurantTheme';

function isSupabaseEnvConfigured(): boolean {
  const rawUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  const rawKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
  return Boolean(rawUrl && rawKey && rawUrl.startsWith('http') && rawKey.length > 20);
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  if (err && typeof err === 'object' && 'message' in err) {
    const raw = String((err as { message?: unknown }).message || '').trim();
    if (raw) return raw;
  }
  return fallback;
}

let supabaseDataModulePromise: Promise<typeof import('./services/supabaseData')> | null = null;
function loadSupabaseData() {
  if (!supabaseDataModulePromise) {
    supabaseDataModulePromise = import('./services/supabaseData');
  }
  return supabaseDataModulePromise;
}

function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch {
      await new Promise((resolve) => window.setTimeout(resolve, 350));
      return factory();
    }
  });
}

// Lazy-load secondary drawers and the Pro workspace so customer QR scans load minimally on slow networks
const ProWorkspace = lazyWithRetry(() =>
  import('./components/ProWorkspace').then((m) => ({ default: m.ProWorkspace }))
);
const CartDrawer = lazyWithRetry(() =>
  import('./components/CartDrawer').then((m) => ({ default: m.CartDrawer }))
);
const DishDetailModal = lazyWithRetry(() =>
  import('./components/DishDetailModal').then((m) => ({ default: m.DishDetailModal }))
);
const QRCodeModal = lazyWithRetry(() =>
  import('./components/QRCodeModal').then((m) => ({ default: m.QRCodeModal }))
);
const CustomerOrderTrackingPage = lazyWithRetry(() =>
  import('./components/CustomerOrderTrackingPage').then((m) => ({
    default: m.CustomerOrderTrackingPage,
  }))
);

const ACTIVE_VIEW_KEY = 'smartmenu_qr_active_view_v1';
const OPEN_QR_STATE_KEY = 'smartmenu_qr_open_qr_v1';

function isConnectWelcomeUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const pathname = window.location.pathname.replace(/\/+$/, '');
  const params = new URLSearchParams(window.location.search);
  return pathname === '/connect' || pathname === '/welcome' || params.get('mode') === 'connect';
}

function readInitialOrderTrackingParams(): { orderId: string; trackingToken: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const orderId = params.get('order');
    const trackingToken = params.get('token');
    if (isValidTrackingParams(orderId, trackingToken)) {
      return { orderId: orderId!.trim(), trackingToken: trackingToken!.trim() };
    }
    return null;
  } catch {
    return null;
  }
}

function readStoredActiveView(): AppView {
  if (typeof window === 'undefined') return 'customer';
  try {
    if (isConnectWelcomeUrl()) {
      return 'customer';
    }
    if (window.location.hash.includes('type=recovery')) {
      return 'pro';
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get('view') === 'pro') {
      return 'pro';
    }
    // Public QR scan or order tracking URLs always open customer view directly with zero login gate
    if (
      params.has('restaurant') ||
      params.has('table') ||
      (params.has('order') && params.has('token'))
    ) {
      return 'customer';
    }
    const raw = window.localStorage.getItem(ACTIVE_VIEW_KEY);
    return raw === 'pro' ? 'pro' : 'customer';
  } catch {
    return 'customer';
  }
}

function readStoredOpenQr(): Restaurant | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(OPEN_QR_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Restaurant | null;
    return parsed && parsed.id && parsed.slug ? parsed : null;
  } catch {
    return null;
  }
}

function getInitialRestaurantSlug(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('restaurant');
  return raw ? raw.trim() : null;
}

function shouldProbeLocalServer(): boolean {
  if (typeof window === 'undefined') return false;
  if (isConnectWelcomeUrl() || !isSupabaseEnvConfigured()) return true;
  return isLocalNetworkHost();
}

function SmartMenuShell() {
  const { language, t, formatFC, setDynamicTranslationsContext } = useLanguage();
  const { getCart, clearCart } = useCart();
  const { showToast } = useToast();

  const supabaseEnabled = isSupabaseEnvConfigured();
  const initialViewRef = useRef<AppView>(readStoredActiveView());
  const initialUrlSlugRef = useRef<string | null>(getInitialRestaurantSlug());
  const initialVenueSnapshot = useRef(
    initialViewRef.current === 'customer' && initialUrlSlugRef.current
      ? loadVenueSnapshotSync(initialUrlSlugRef.current)
      : null
  ).current;
  const initialCachedSnapshot = useRef<PlatformState | null>(
    initialViewRef.current === 'customer' && initialUrlSlugRef.current
      ? null
      : loadCachedSnapshotSync(false)
  ).current;

  const hasInitialScopedVenue = Boolean(initialVenueSnapshot?.restaurant);
  const hasInitialSnapshot =
    hasInitialScopedVenue ||
    Boolean(initialCachedSnapshot && initialCachedSnapshot.restaurants.length > 0);

  const [restaurants, setRestaurants] = useState<Restaurant[]>(() => {
    if (initialVenueSnapshot) return [initialVenueSnapshot.restaurant];
    if (initialViewRef.current === 'customer' && initialUrlSlugRef.current) return [];
    return supabaseEnabled ? initialCachedSnapshot?.restaurants ?? [] : INITIAL_RESTAURANTS;
  });
  const [categories, setCategories] = useState<Category[]>(() => {
    if (initialVenueSnapshot) return initialVenueSnapshot.categories;
    if (initialViewRef.current === 'customer' && initialUrlSlugRef.current) return [];
    return supabaseEnabled ? initialCachedSnapshot?.categories ?? [] : INITIAL_CATEGORIES;
  });
  const [menuItems, setMenuItems] = useState<MenuItem[]>(() => {
    if (initialVenueSnapshot) return initialVenueSnapshot.menuItems;
    if (initialViewRef.current === 'customer' && initialUrlSlugRef.current) return [];
    return supabaseEnabled ? initialCachedSnapshot?.menuItems ?? [] : INITIAL_MENU_ITEMS;
  });
  const [users, setUsers] = useState<PlatformUser[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string>(
    initialVenueSnapshot?.updatedAt ??
      initialCachedSnapshot?.updatedAt ??
      new Date().toISOString()
  );
  const [baseUpdatedAt, setBaseUpdatedAt] = useState<string>(
    initialVenueSnapshot?.baseUpdatedAt ??
      initialVenueSnapshot?.updatedAt ??
      initialCachedSnapshot?.baseUpdatedAt ??
      initialCachedSnapshot?.updatedAt ??
      new Date().toISOString()
  );
  const [isCloudBootstrapping, setIsCloudBootstrapping] = useState<boolean>(
    supabaseEnabled && !hasInitialSnapshot
  );
  const [cloudEmptyConfirmed, setCloudEmptyConfirmed] = useState<boolean>(false);
  const [showConnectPortal, setShowConnectPortal] = useState<boolean>(() => isConnectWelcomeUrl());
  const [connectBusy, setConnectBusy] = useState<boolean>(false);

  const [activeRestaurantId, setActiveRestaurantId] = useState<string>(() => {
    if (initialVenueSnapshot) {
      return initialVenueSnapshot.restaurant.id;
    }
    const urlSlug = initialUrlSlugRef.current;
    if (urlSlug) {
      return '';
    }
    const lastConsulted = getLastConsultedRestaurant();
    if (lastConsulted && initialCachedSnapshot) {
      const matched = initialCachedSnapshot.restaurants.find((r) => r.slug === lastConsulted.slug);
      if (matched) return matched.id;
    }
    return initialCachedSnapshot?.restaurants[0]?.id ?? 'rocomamas-lubumbashi';
  });
  const [activeView, setActiveView] = useState<AppView>(() => initialViewRef.current);
  const [passwordRecoveryPending, setPasswordRecoveryPending] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.location.hash.includes('type=recovery') : false
  );
  const [selectedDish, setSelectedDish] = useState<MenuItem | null>(null);
  const [openQrSnapshot, setOpenQrSnapshot] = useState<Restaurant | null>(() => readStoredOpenQr());
  const [cartOpen, setCartOpen] = useState(false);
  const [activeTrackingOrder, setActiveTrackingOrder] = useState<{
    orderId: string;
    trackingToken: string;
    initialOrder?: CustomerOrderTracking | null;
  } | null>(() => readInitialOrderTrackingParams());
  const [savedOrderReceipt, setSavedOrderReceipt] = useState<CustomerOrderReceipt | null>(null);

  const [syncStatus, setSyncStatus] = useState<SyncStatus>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online'
  );
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [localServerActive, setLocalServerActive] = useState<boolean>(false);
  const [localAuthRequired, setLocalAuthRequired] = useState<boolean>(false);
  const [currentProUser, setCurrentProUser] = useState<PlatformUser | null>(null);
  const [lastSyncedAt, setLastSyncedAtState] = useState<string | null>(() => getLastSyncedAt());
  const [conflictServerState, setConflictServerState] = useState<PlatformState | null>(null);
  const [conflictDetails, setConflictDetails] = useState<SyncConflictDetail[]>([]);
  const [autoRetryAt, setAutoRetryAt] = useState<string | null>(null);
  const [retryStoppedPermanent, setRetryStoppedPermanent] = useState<boolean>(false);
  const lastCloudSyncRef = useRef<number>(0);
  const lastForegroundProbeRef = useRef<number>(0);
  const inFlightCloudSyncRef = useRef<Promise<void> | null>(null);
  const queuedCloudResyncRef = useRef<{
    force: boolean;
    forceOverwrite: boolean;
    respectBackoff: boolean;
  } | null>(null);
  const inFlightLocalSyncRef = useRef<Promise<void> | null>(null);

  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const activeRestaurantIdRef = useRef(activeRestaurantId);
  activeRestaurantIdRef.current = activeRestaurantId;
  const restaurantsRef = useRef(restaurants);
  restaurantsRef.current = restaurants;
  const categoriesRef = useRef(categories);
  categoriesRef.current = categories;
  const menuItemsRef = useRef(menuItems);
  menuItemsRef.current = menuItems;
  const usersRef = useRef(users);
  usersRef.current = users;
  const localServerActiveRef = useRef(localServerActive);
  localServerActiveRef.current = localServerActive;
  const currentProUserRef = useRef<PlatformUser | null>(currentProUser);
  currentProUserRef.current = currentProUser;
  const updatedAtRef = useRef(updatedAt);
  updatedAtRef.current = updatedAt;
  const baseUpdatedAtRef = useRef(baseUpdatedAt);
  baseUpdatedAtRef.current = baseUpdatedAt;
  const syncStatusRef = useRef(syncStatus);
  syncStatusRef.current = syncStatus;
  const pendingCountRef = useRef(pendingCount);
  pendingCountRef.current = pendingCount;

  const applyAndCacheCloudState = useCallback(
    async (
      nextRestaurants: Restaurant[],
      nextCategories: Category[],
      nextItems: MenuItem[],
      nextUsers?: PlatformUser[],
      allowEmptyReplacement = false
    ) => {
      // Never delete previously cached valid menu data before a valid replacement arrives
      if (!allowEmptyReplacement && nextRestaurants.length === 0 && restaurantsRef.current.length > 0) {
        return;
      }

      const now = new Date().toISOString();
      setRestaurants(nextRestaurants);
      setCategories(nextCategories);
      setMenuItems(nextItems);
      if (nextUsers) {
        setUsers(nextUsers);
      }
      setUpdatedAt(now);
      setBaseUpdatedAt(now);
      baseUpdatedAtRef.current = now;
      setLastSyncedAt(now);
      setLastSyncedAtState(now);

      const urlSlug = getInitialRestaurantSlug();
      if (urlSlug) {
        const lowerSlug = urlSlug.toLowerCase();
        const matched = nextRestaurants.find((r) => r.slug.toLowerCase() === lowerSlug);
        if (matched) {
          setActiveRestaurantId(matched.id);
        }
      } else if (
        nextRestaurants.length > 0 &&
        !nextRestaurants.some((r) => r.id === activeRestaurantIdRef.current)
      ) {
        setActiveRestaurantId(nextRestaurants[0].id);
      }

      const saved = await savePlatformState({
        restaurants: nextRestaurants,
        categories: nextCategories,
        menuItems: nextItems,
        users: [],
        updatedAt: now,
        baseUpdatedAt: now,
      });

      // Mirror fresh cloud snapshot onto local PC LAN server only for authenticated Pro sessions
      if (
        localServerActiveRef.current &&
        nextRestaurants.length > 0 &&
        activeViewRef.current === 'pro' &&
        canPushServerSync(currentProUserRef.current) &&
        Boolean(getLocalAuthToken())
      ) {
        void syncWithServer(saved, true, {
          lastCloudSyncAt: now,
          pushOnlyToLocal: true,
          actor: currentProUserRef.current,
        });
      }
    },
    []
  );

  const refreshFromSupabase = useCallback(
    async (
      force = false,
      forceOverwriteConflicts = false,
      respectBackoff = false
    ): Promise<void> => {
      if (!isSupabaseEnvConfigured()) return;

      if (inFlightCloudSyncRef.current) {
        const prev = queuedCloudResyncRef.current;
        queuedCloudResyncRef.current = {
          force: Boolean(prev?.force || force),
          forceOverwrite: Boolean(prev?.forceOverwrite || forceOverwriteConflicts),
          respectBackoff: prev ? prev.respectBackoff && respectBackoff : respectBackoff,
        };
        return inFlightCloudSyncRef.current;
      }

      const executeRefresh = async () => {
        const outbox = await loadOutbox();
        setPendingCount(outbox.length);

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setSyncStatus('offline');
          // Even without Internet WAN, check if a local PC Wi-Fi server can serve catalog updates
          const localProbe = await syncWithServer(
            {
              restaurants: restaurantsRef.current,
              categories: categoriesRef.current,
              menuItems: menuItemsRef.current,
              users: usersRef.current,
              updatedAt: restaurantsRef.current.length > 0 ? updatedAtRef.current : '',
              baseUpdatedAt: baseUpdatedAtRef.current,
            },
            false,
            { pullOnly: true }
          );
          if (localProbe.localServerActive) {
            setLocalServerActive(true);
            localServerActiveRef.current = true;
            if (
              localProbe.mergedState &&
              localProbe.mergedState.restaurants.length > 0 &&
              outbox.length === 0
            ) {
              await applyAndCacheCloudState(
                localProbe.mergedState.restaurants,
                localProbe.mergedState.categories,
                localProbe.mergedState.menuItems,
                localProbe.mergedState.users
              );
            }
          }
          setIsCloudBootstrapping(false);
          return;
        }

        if (
          !force &&
          outbox.length === 0 &&
          lastCloudSyncRef.current > 0 &&
          Date.now() - lastCloudSyncRef.current < 15_000
        ) {
          return;
        }

        setSyncStatus('syncing');
        try {
          const sb = await loadSupabaseData();

          // Restore renewable session automatically before replaying queued offline mutations
          if (outbox.length > 0 && !currentProUserRef.current) {
            const restored = await sb.restoreSupabaseSession().catch(() => null);
            if (restored) {
              currentProUserRef.current = restored;
              setCurrentProUser(restored);
            }
          }

          // Replay queued offline mutations before pulling fresh cloud data so edits are never lost
          if (outbox.length > 0) {
            const replayResult = await syncPendingOutboxWithSupabase(
              {
                restaurants: restaurantsRef.current,
                categories: categoriesRef.current,
                menuItems: menuItemsRef.current,
                users: [],
                updatedAt: new Date().toISOString(),
                baseUpdatedAt: baseUpdatedAtRef.current,
              },
              forceOverwriteConflicts,
              currentProUserRef.current,
              { respectBackoff }
            );
            setPendingCount(replayResult.pendingCount);

            if (replayResult.status === 'conflict' && replayResult.serverConflictState) {
              setConflictServerState(replayResult.serverConflictState);
              setConflictDetails(replayResult.conflicts ?? []);
              setSyncStatus('conflict');
              setAutoRetryAt(null);
              setIsCloudBootstrapping(false);
              return;
            }

            if (replayResult.status === 'error') {
              setConflictDetails([]);
              setSyncStatus('error');
              if (replayResult.retryable === false) {
                setRetryStoppedPermanent(true);
                setAutoRetryAt(null);
              } else {
                setRetryStoppedPermanent(false);
                setAutoRetryAt(
                  replayResult.nextRetryAt ?? new Date(Date.now() + 10_000).toISOString()
                );
              }
              setIsCloudBootstrapping(false);
              return;
            }

            if (replayResult.mergedState) {
              setConflictDetails([]);
              await applyAndCacheCloudState(
                replayResult.mergedState.restaurants,
                replayResult.mergedState.categories,
                replayResult.mergedState.menuItems,
                replayResult.mergedState.users
              );
              lastCloudSyncRef.current = Date.now();
              setSyncStatus('online');
              setAutoRetryAt(null);
              setRetryStoppedPermanent(false);
              setPendingCount(replayResult.pendingCount);
              setIsCloudBootstrapping(false);
              return;
            }
          }

          const urlSlug = getInitialRestaurantSlug();

          // On QR-code customer scans (?restaurant=<slug>), fetch ONLY the target venue's menu
          // and isolate its state & offline cache without loading or mixing other restaurants.
          if (activeViewRef.current === 'customer' && urlSlug) {
            const scoped = await sb.fetchSupabaseRestaurantCatalogBySlug(urlSlug);
            if (scoped && scoped.restaurants.length > 0) {
              const targetRest = scoped.restaurants[0];
              const nowIso = new Date().toISOString();

              setRestaurants([targetRest]);
              setCategories(scoped.categories);
              setMenuItems(scoped.menuItems);
              setActiveRestaurantId(targetRest.id);
              setUpdatedAt(nowIso);
              setBaseUpdatedAt(nowIso);
              baseUpdatedAtRef.current = nowIso;
              setLastSyncedAt(nowIso);
              setLastSyncedAtState(nowIso);
              setCloudEmptyConfirmed(false);

              await saveVenueState({
                restaurant: targetRest,
                categories: scoped.categories,
                menuItems: scoped.menuItems,
                updatedAt: nowIso,
                baseUpdatedAt: nowIso,
              });

              // Non-destructively update this venue inside the full platform store if other venues exist
              void loadPlatformState(false)
                .then((existingFull) => {
                  const mergedRestaurants = existingFull.restaurants.some(
                    (r) => r.id === targetRest.id
                  )
                    ? existingFull.restaurants.map((r) =>
                        r.id === targetRest.id ? targetRest : r
                      )
                    : [...existingFull.restaurants, targetRest];
                  const otherCategories = existingFull.categories.filter(
                    (c) => c.restaurantId && c.restaurantId !== targetRest.id
                  );
                  const mergedCategories = [...scoped.categories, ...otherCategories];
                  const otherItems = existingFull.menuItems.filter(
                    (m) => m.restaurantId !== targetRest.id
                  );
                  const mergedItems = [...scoped.menuItems, ...otherItems];
                  return savePlatformState({
                    restaurants: mergedRestaurants,
                    categories: mergedCategories,
                    menuItems: mergedItems,
                    users: [],
                    updatedAt: nowIso,
                    baseUpdatedAt: nowIso,
                  });
                })
                .catch(() => null);

              lastCloudSyncRef.current = Date.now();
              setSyncStatus('online');
              setAutoRetryAt(null);
              setRetryStoppedPermanent(false);
              const latestOutbox = await loadOutbox();
              setPendingCount(latestOutbox.length);
              return;
            }
          }

          const cloud = await sb.fetchSupabaseCatalog(force);
          setCloudEmptyConfirmed(cloud.restaurants.length === 0);
          await applyAndCacheCloudState(
            cloud.restaurants,
            cloud.categories,
            cloud.menuItems,
            cloud.users
          );
          lastCloudSyncRef.current = Date.now();
          setSyncStatus('online');
          setAutoRetryAt(null);
          setRetryStoppedPermanent(false);
          const latestOutbox = await loadOutbox();
          setPendingCount(latestOutbox.length);
        } catch {
          // Hybrid fallback: on Wi-Fi LAN without WAN Internet, probe local PC server only when appropriate
          const localProbe = shouldProbeLocalServer()
            ? await syncWithServer(
                {
                  restaurants: restaurantsRef.current,
                  categories: categoriesRef.current,
                  menuItems: menuItemsRef.current,
                  users: usersRef.current,
                  updatedAt: restaurantsRef.current.length > 0 ? updatedAtRef.current : '',
                  baseUpdatedAt: baseUpdatedAtRef.current,
                },
                false,
                { pullOnly: true }
              ).catch(() => null)
            : null;

          if (localProbe?.localServerActive) {
            setLocalServerActive(true);
            localServerActiveRef.current = true;
            if (
              localProbe.mergedState &&
              localProbe.mergedState.restaurants.length > 0 &&
              outbox.length === 0
            ) {
              await applyAndCacheCloudState(
                localProbe.mergedState.restaurants,
                localProbe.mergedState.categories,
                localProbe.mergedState.menuItems,
                localProbe.mergedState.users
              );
            }
            setSyncStatus('offline');
            if (pendingCountRef.current > 0) {
              setRetryStoppedPermanent(false);
              setAutoRetryAt(new Date(Date.now() + 15_000).toISOString());
            }
          } else {
            const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
            const hasCustomerCache =
              activeViewRef.current === 'customer' && restaurantsRef.current.length > 0;
            // In public customer view when valid cached menu is already shown, show offline cache badge cleanly
            setSyncStatus(isOffline || hasCustomerCache ? 'offline' : 'error');
            if (!isOffline && pendingCountRef.current > 0) {
              setRetryStoppedPermanent(false);
              setAutoRetryAt(new Date(Date.now() + 10_000).toISOString());
            }
          }
        } finally {
          setIsCloudBootstrapping(false);
        }
      };

      const runPromise = executeRefresh().finally(() => {
        inFlightCloudSyncRef.current = null;
        const queued = queuedCloudResyncRef.current;
        queuedCloudResyncRef.current = null;
        if (queued) {
          void refreshFromSupabase(queued.force, queued.forceOverwrite, queued.respectBackoff);
        }
      });

      inFlightCloudSyncRef.current = runPromise;
      return runPromise;
    },
    [applyAndCacheCloudState]
  );

  const runSync = useCallback(
    async (stateSnapshot: PlatformState, forceOverwrite = false, respectBackoff = false) => {
      if (isSupabaseEnvConfigured()) {
        await refreshFromSupabase(true, forceOverwrite, respectBackoff);
        return;
      }

      if (inFlightLocalSyncRef.current) {
        return inFlightLocalSyncRef.current;
      }

      const executeLocalSync = async () => {
        const allowPush =
          activeViewRef.current === 'pro' && canPushServerSync(currentProUserRef.current);

        setSyncStatus('syncing');
        const result = await syncWithServer(stateSnapshot, forceOverwrite && allowPush, {
          pullOnly: !allowPush,
          actor: currentProUserRef.current,
        });
        if (result.localServerActive !== undefined) {
          setLocalServerActive(result.localServerActive);
        }
        if (result.localAuthRequired) {
          setLocalAuthRequired(true);
        } else if (result.status === 'online') {
          setLocalAuthRequired(false);
        }
        setPendingCount(result.pendingCount);
        setSyncStatus(result.status);
        if (result.status === 'online') {
          setAutoRetryAt(null);
          setRetryStoppedPermanent(false);
        } else if (result.status === 'error' && result.pendingCount > 0) {
          setRetryStoppedPermanent(Boolean(result.localAuthRequired));
          setAutoRetryAt(
            result.localAuthRequired ? null : new Date(Date.now() + 10_000).toISOString()
          );
        }
        if (result.lastSyncedAt) {
          setLastSyncedAtState(result.lastSyncedAt);
        }

        if (result.status === 'conflict' && result.serverConflictState) {
          setConflictServerState(result.serverConflictState);
          setAutoRetryAt(null);
        } else if (result.mergedState) {
          setRestaurants(result.mergedState.restaurants);
          setCategories(result.mergedState.categories);
          setMenuItems(result.mergedState.menuItems);
          setUpdatedAt(result.mergedState.updatedAt);
          setBaseUpdatedAt(result.mergedState.baseUpdatedAt || result.mergedState.updatedAt);
        }
      };

      const localPromise = executeLocalSync().finally(() => {
        inFlightLocalSyncRef.current = null;
      });
      inFlightLocalSyncRef.current = localPromise;
      return localPromise;
    },
    [refreshFromSupabase]
  );

  useEffect(() => {
    let mounted = true;

    const init = async () => {
      const urlSlug = getInitialRestaurantSlug();
      const cloudEnabled = isSupabaseEnvConfigured();
      const probeLocal = shouldProbeLocalServer();

      // Fast path for public QR scans (?restaurant=<slug>) when Supabase is active:
      // 1) Fire Supabase fetch IMMEDIATELY without waiting on /api/server-info or outbox.
      // 2) Simultaneously hydrate isolated IndexedDB venue snapshot if localStorage didn't have it.
      if (cloudEnabled && activeViewRef.current === 'customer' && urlSlug) {
        const venuePromise = !hasInitialScopedVenue
          ? loadVenueState(urlSlug).catch(() => null)
          : Promise.resolve(null);
        const outboxPromise = loadOutbox().catch(() => []);
        const cloudSyncPromise = refreshFromSupabase(true);

        const [venueSnap, outbox] = await Promise.all([venuePromise, outboxPromise]);
        if (!mounted) return;
        setPendingCount(outbox.length);

        if (venueSnap && restaurantsRef.current.length === 0) {
          setRestaurants([venueSnap.restaurant]);
          setCategories(venueSnap.categories);
          setMenuItems(venueSnap.menuItems);
          setUpdatedAt(venueSnap.updatedAt);
          updatedAtRef.current = venueSnap.updatedAt;
          setBaseUpdatedAt(venueSnap.baseUpdatedAt || venueSnap.updatedAt);
          baseUpdatedAtRef.current = venueSnap.baseUpdatedAt || venueSnap.updatedAt;
          setActiveRestaurantId(venueSnap.restaurant.id);
          setIsCloudBootstrapping(false);
        }

        if (probeLocal) {
          void fetchLocalServerInfo()
            .then((info) => {
              if (!mounted || !info.active) return;
              setLocalServerActive(true);
              localServerActiveRef.current = true;
            })
            .catch(() => null);
        }

        await cloudSyncPromise;
        return;
      }

      // 1. Hydrate from IndexedDB IMMEDIATELY in parallel with outbox & optional LAN probe
      const [outbox, cachedState, serverInfo] = await Promise.all([
        loadOutbox().catch(() => []),
        loadPlatformState(!cloudEnabled).catch(() => null),
        probeLocal
          ? fetchLocalServerInfo().catch((): LocalServerInfo => ({ active: false }))
          : Promise.resolve({ active: false } as LocalServerInfo),
      ]);
      if (!mounted) return;
      setPendingCount(outbox.length);
      setLocalServerActive(serverInfo.active);
      localServerActiveRef.current = serverInfo.active;

      if (cachedState && cachedState.restaurants.length > 0) {
        if (urlSlug) {
          const matched = cachedState.restaurants.find((r) => r.slug === urlSlug);
          if (matched) {
            setRestaurants([matched]);
            const scopedItems = cachedState.menuItems.filter((m) => m.restaurantId === matched.id);
            const catIds = new Set(scopedItems.map((m) => m.categoryId));
            setCategories(
              cachedState.categories.filter(
                (c) => c.restaurantId === matched.id || (!c.restaurantId && catIds.has(c.id))
              )
            );
            setMenuItems(scopedItems);
            setActiveRestaurantId(matched.id);
            setIsCloudBootstrapping(false);
          }
        } else {
          setRestaurants(cachedState.restaurants);
          setCategories(cachedState.categories);
          setMenuItems(cachedState.menuItems);
          const lastConsulted = getLastConsultedRestaurant();
          if (lastConsulted) {
            const matched = cachedState.restaurants.find((r) => r.slug === lastConsulted.slug);
            if (matched) setActiveRestaurantId(matched.id);
          } else if (serverInfo.active && serverInfo.restaurantSlug) {
            const matched = cachedState.restaurants.find(
              (r) => r.slug === serverInfo.restaurantSlug
            );
            if (matched) setActiveRestaurantId(matched.id);
          }
          setIsCloudBootstrapping(false);
        }
        setUpdatedAt(cachedState.updatedAt);
        updatedAtRef.current = cachedState.updatedAt;
        setBaseUpdatedAt(cachedState.baseUpdatedAt || cachedState.updatedAt);
        baseUpdatedAtRef.current = cachedState.baseUpdatedAt || cachedState.updatedAt;
      }

      if (cloudEnabled) {
        // Fast LAN path: if connected to local Windows server (e.g. phone on restaurant Wi-Fi without Internet),
        // pull local /api/catalog immediately so the menu displays without waiting for Supabase WAN timeout.
        if (serverInfo.active && outbox.length === 0) {
          const fastLocal = await syncWithServer(
            {
              restaurants: restaurantsRef.current,
              categories: categoriesRef.current,
              menuItems: menuItemsRef.current,
              users: usersRef.current,
              updatedAt: restaurantsRef.current.length > 0 ? updatedAtRef.current : '',
              baseUpdatedAt: baseUpdatedAtRef.current,
            },
            false,
            { pullOnly: true }
          ).catch(() => null);
          if (mounted && fastLocal?.mergedState && fastLocal.mergedState.restaurants.length > 0) {
            await applyAndCacheCloudState(
              fastLocal.mergedState.restaurants,
              fastLocal.mergedState.categories,
              fastLocal.mergedState.menuItems,
              fastLocal.mergedState.users
            );
            setIsCloudBootstrapping(false);
          }
        }

        try {
          const sb = await loadSupabaseData();
          if (activeViewRef.current === 'pro' || outbox.length > 0) {
            const restoredUser = await sb.restoreSupabaseSession();
            if (mounted && restoredUser) {
              currentProUserRef.current = restoredUser;
              setCurrentProUser(restoredUser);
            }
          } else {
            void sb
              .restoreSupabaseSession()
              .then((restoredUser) => {
                if (mounted && restoredUser) {
                  currentProUserRef.current = restoredUser;
                  setCurrentProUser(restoredUser);
                }
              })
              .catch(() => null);
          }
          if (serverInfo.active) {
            await restoreLocalServerSession().catch(() => null);
          }
        } catch {
          // Offline or no session; outbox stays safely in IndexedDB
        }
        await refreshFromSupabase(true);
        return;
      }

      const state = cachedState ?? (await loadPlatformState(true));
      if (!mounted) return;
      setRestaurants(state.restaurants);
      setCategories(state.categories);
      setMenuItems(state.menuItems);
      setUpdatedAt(state.updatedAt);
      updatedAtRef.current = state.updatedAt;
      setBaseUpdatedAt(state.baseUpdatedAt || state.updatedAt);
      baseUpdatedAtRef.current = state.baseUpdatedAt || state.updatedAt;

      if (urlSlug) {
        const matched = state.restaurants.find((r) => r.slug === urlSlug);
        if (matched) {
          setActiveRestaurantId(matched.id);
        }
      }

      if (serverInfo.active) {
        const restoredLocal = await restoreLocalServerSession().catch(() => ({ ok: false as const }));
        if (mounted && restoredLocal.ok && restoredLocal.user) {
          currentProUserRef.current = restoredLocal.user;
          setCurrentProUser(restoredLocal.user);
        }
      }

      runSync(state);
    };

    init();

    let recoverySub: { unsubscribe: () => void } | null = null;
    if (isSupabaseEnvConfigured()) {
      import('./services/supabaseClient').then(({ getSupabaseClient }) => {
        if (!mounted) return;
        const sb = getSupabaseClient();
        if (!sb) return;
        const { data } = sb.auth.onAuthStateChange((event) => {
          if (event === 'PASSWORD_RECOVERY') {
            setPasswordRecoveryPending(true);
            setActiveView('pro');
          }
        });
        recoverySub = data.subscription;
      });
    }

    const handleOnline = async () => {
      setRetryStoppedPermanent(false);
      setAutoRetryAt(null);
      resetMediaPrefetchState();
      if (isSupabaseEnvConfigured()) {
        if (!currentProUserRef.current && (activeViewRef.current === 'pro' || pendingCountRef.current > 0)) {
          try {
            const sb = await loadSupabaseData();
            const restored = await sb.restoreSupabaseSession();
            if (restored) {
              currentProUserRef.current = restored;
              setCurrentProUser(restored);
            }
          } catch {
            // Ignore transient error
          }
        }
        await refreshFromSupabase(true, false, false);
      } else {
        if (!currentProUserRef.current && localServerActiveRef.current) {
          const restored = await restoreLocalServerSession().catch(() => ({ ok: false as const }));
          if (restored.ok && restored.user) {
            currentProUserRef.current = restored.user;
            setCurrentProUser(restored.user);
          }
        }
        const latest = await loadPlatformState(true);
        await runSync(latest, false, false);
      }
      if (mounted) {
        const currentRest =
          restaurantsRef.current.find((r) => r.id === activeRestaurantIdRef.current) ??
          restaurantsRef.current[0];
        if (currentRest) {
          scheduleRestaurantMediaCaching(
            currentRest,
            menuItemsRef.current.filter((m) => m.restaurantId === currentRest.id)
          );
        }
      }
    };
    const handleOffline = () => {
      setSyncStatus('offline');
      setAutoRetryAt(null);
    };

    const handleForegroundResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (syncStatusRef.current === 'conflict' || syncStatusRef.current === 'syncing') return;

      const hasPendingOrError =
        pendingCountRef.current > 0 || syncStatusRef.current === 'error';
      const canReachNetwork =
        typeof navigator === 'undefined' || navigator.onLine || localServerActiveRef.current;
      if (!canReachNetwork) return;

      const now = Date.now();
      const throttleMs = hasPendingOrError ? 5_000 : 15_000;
      if (now - lastForegroundProbeRef.current < throttleMs) return;
      lastForegroundProbeRef.current = now;
      void handleOnline();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleForegroundResume);
    document.addEventListener('visibilitychange', handleForegroundResume);

    // Gentle multi-device background refresh (45s) while visible and idle
    const periodicSyncTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (syncStatusRef.current === 'conflict' || syncStatusRef.current === 'syncing') return;
      if (pendingCountRef.current > 0) return;

      if (isSupabaseEnvConfigured()) {
        if (typeof navigator !== 'undefined' && !navigator.onLine && !localServerActiveRef.current) {
          return;
        }
        void refreshFromSupabase(true, false, true);
      } else if (localServerActiveRef.current) {
        void loadPlatformState(true).then((latest) => runSync(latest, false, false));
      }
    }, 45_000);

    return () => {
      mounted = false;
      recoverySub?.unsubscribe();
      window.clearInterval(periodicSyncTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleForegroundResume);
      document.removeEventListener('visibilitychange', handleForegroundResume);
    };
  }, [applyAndCacheCloudState, hasInitialScopedVenue, refreshFromSupabase, runSync]);

  // Automatic exponential-backoff retry scheduler when pending mutations or transient errors exist
  useEffect(() => {
    if (syncStatus === 'conflict' || syncStatus === 'syncing' || retryStoppedPermanent) {
      return;
    }
    if (pendingCount === 0 && syncStatus !== 'error') {
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return;
    }

    const targetMs = autoRetryAt ? Date.parse(autoRetryAt) : Date.now() + 8_000;
    const rawDelay = Number.isFinite(targetMs) ? targetMs - Date.now() : 8_000;
    const jitterMs = Math.floor(Math.random() * 1_000);
    const delayMs = Math.min(300_000, Math.max(3_000, rawDelay)) + jitterMs;

    const timer = window.setTimeout(async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (isSupabaseEnvConfigured()) {
        await refreshFromSupabase(true, false, true);
      } else {
        const latest = await loadPlatformState(true);
        await runSync(latest, false, true);
      }
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [autoRetryAt, pendingCount, refreshFromSupabase, retryStoppedPermanent, runSync, syncStatus]);

  useEffect(() => {
    if (supabaseEnabled || !localServerActive || currentProUser?.role !== 'super_admin') {
      return;
    }
    let mounted = true;
    listLocalServerUsers().then((list) => {
      if (mounted) {
        setUsers(list);
      }
    });
    return () => {
      mounted = false;
    };
  }, [supabaseEnabled, localServerActive, currentProUser?.id, currentProUser?.role]);

  const handleAuthUserChange = useCallback((user: PlatformUser | null) => {
    currentProUserRef.current = user;
    setCurrentProUser((prev) => {
      if (
        prev?.id === user?.id &&
        prev?.role === user?.role &&
        prev?.username === user?.username &&
        prev?.name === user?.name &&
        prev?.assignedRestaurantId === user?.assignedRestaurantId &&
        prev?.isActive === user?.isActive
      ) {
        return prev;
      }
      return user;
    });
    if (!user) {
      setUsers((prev) => (prev.length === 0 ? prev : []));
    }
  }, []);

  const currentUrlSlug = getInitialRestaurantSlug();
  const activeRestaurant =
    activeView === 'customer' && currentUrlSlug
      ? restaurants.find((r) => r.slug.toLowerCase() === currentUrlSlug.toLowerCase()) ?? null
      : restaurants.find((r) => r.id === activeRestaurantId) ?? restaurants[0] ?? null;

  const isOnlineFirstVisitTiptopShell =
    activeView === 'customer' &&
    !activeRestaurant &&
    isCloudBootstrapping &&
    typeof navigator !== 'undefined' &&
    navigator.onLine !== false &&
    Boolean(currentUrlSlug && currentUrlSlug.toLowerCase().startsWith('tiptop-'));

  const displayedCustomerRestaurant = activeRestaurant
    ? activeRestaurant
    : isOnlineFirstVisitTiptopShell && currentUrlSlug
    ? buildTiptopInitialShellRestaurant(currentUrlSlug)
    : null;

  const qrRestaurant = openQrSnapshot
    ? restaurants.find((r) => r.id === openQrSnapshot.id) ?? openQrSnapshot
    : null;

  const handleOpenQr = useCallback((restaurant: Restaurant) => {
    setOpenQrSnapshot(restaurant);
    try {
      window.localStorage.setItem(OPEN_QR_STATE_KEY, JSON.stringify(restaurant));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleCloseQr = useCallback(() => {
    setOpenQrSnapshot(null);
    try {
      window.localStorage.removeItem(OPEN_QR_STATE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const restaurantDishes = activeRestaurant
    ? menuItems.filter((item) => item.restaurantId === activeRestaurant.id)
    : [];

  const restaurantCategories = activeRestaurant
    ? getScopedCategoriesForRestaurant(categories, activeRestaurant.id, restaurantDishes)
    : [];

  const translationScopeRestaurantId = displayedCustomerRestaurant?.id ?? activeRestaurant?.id ?? null;

  useEffect(() => {
    if (!translationScopeRestaurantId) {
      setDynamicTranslationsContext(null, {});
      return;
    }

    let cancelled = false;
    // Apply per-restaurant cached translations immediately for zero-flicker offline-first display
    const instantCache = readCachedTranslationsMap(translationScopeRestaurantId);
    setDynamicTranslationsContext(translationScopeRestaurantId, instantCache);

    void loadTranslationsForRestaurant(translationScopeRestaurantId).then((res) => {
      if (cancelled) return;
      setDynamicTranslationsContext(translationScopeRestaurantId, res.entries);
    });

    return () => {
      cancelled = true;
    };
  }, [translationScopeRestaurantId, setDynamicTranslationsContext]);

  const handleTranslationsUpdated = useCallback(
    (restaurantId: string | null, mergedMap: TranslationEntryMap) => {
      if (!restaurantId || restaurantId === translationScopeRestaurantId) {
        setDynamicTranslationsContext(translationScopeRestaurantId, mergedMap);
      }
    },
    [translationScopeRestaurantId, setDynamicTranslationsContext]
  );

  const scheduleEntityTranslation = useCallback(
    (params: { restaurant?: Restaurant; category?: Category; menuItem?: MenuItem; brandName?: string }) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void autoTranslateEntityOnSave({
        ...params,
        onUpdated: handleTranslationsUpdated,
      }).then((res) => {
        if (res.error && !res.skipped) {
          showToast(res.error, 'error');
        }
      });
    },
    [handleTranslationsUpdated, showToast]
  );

  const currentCart = displayedCustomerRestaurant
    ? getCart(displayedCustomerRestaurant.id)
    : { items: [], orderNotes: '' };
  const cartCount = currentCart.items.reduce((sum, c) => sum + c.quantity, 0);
  const cartTotalFC = currentCart.items.reduce(
    (sum, c) => sum + c.item.priceFC * c.quantity,
    0
  );

  const isCustomerLoungeTheme =
    activeView === 'customer' &&
    (isTiptopLoungeTheme(displayedCustomerRestaurant) ||
      Boolean(currentUrlSlug && currentUrlSlug.toLowerCase().startsWith('tiptop-')));

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (isCustomerLoungeTheme) {
      root.classList.remove('dark');
      root.classList.add('theme-tiptop-lounge');
      root.style.backgroundColor = '#D6C5A2';
      root.style.color = '#263D35';
      document.body.style.backgroundColor = '#D6C5A2';
      document.body.style.color = '#263D35';
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) themeMeta.setAttribute('content', '#263D35');
    } else {
      root.classList.add('dark');
      root.classList.remove('theme-tiptop-lounge');
      root.style.backgroundColor = '#09090B';
      root.style.color = '#f4f4f5';
      document.body.style.backgroundColor = '#09090B';
      document.body.style.color = '#f4f4f5';
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) themeMeta.setAttribute('content', '#09090B');
    }
  }, [isCustomerLoungeTheme]);

  useEffect(() => {
    const titleRestaurant = displayedCustomerRestaurant;
    if (!titleRestaurant) {
      document.title = 'SMARTMENU QR';
      return;
    }
    document.title = `SMARTMENU QR — ${titleRestaurant.name} (${t.nav.menu})`;

    const effectiveHeroImage =
      titleRestaurant.heroImage ||
      (isTiptopLoungeTheme(titleRestaurant) ? TIPTOP_DEFAULT_HERO_IMAGE : '');
    if (effectiveHeroImage && typeof document !== 'undefined') {
      const heroUrl = resolvePreferredImageUrl(effectiveHeroImage, 'hero');
      if (heroUrl) {
        let link = document.head.querySelector<HTMLLinkElement>('link[data-hero-preload="true"]');
        if (!link) {
          link = document.createElement('link');
          link.rel = 'preload';
          link.as = 'image';
          link.setAttribute('data-hero-preload', 'true');
          document.head.appendChild(link);
        }
        if (link.getAttribute('href') !== heroUrl) {
          link.href = heroUrl;
        }
      }
    }

    if (activeRestaurant) {
      // Download ONLY the active restaurant's menu visuals in background for offline QR rescans
      scheduleRestaurantMediaCaching(activeRestaurant, restaurantDishes);
    }
  }, [activeRestaurant, displayedCustomerRestaurant, language, restaurantDishes, t.nav.menu]);

  useEffect(() => {
    if (
      activeView === 'customer' &&
      displayedCustomerRestaurant &&
      isOrderMessagingEnabled(displayedCustomerRestaurant)
    ) {
      setSavedOrderReceipt(loadCustomerOrderReceipt(displayedCustomerRestaurant.id));
    } else {
      setSavedOrderReceipt(null);
    }
  }, [activeView, displayedCustomerRestaurant, activeTrackingOrder]);

  const persistLocal = async (
    actionLabel: string,
    nextRestaurants: Restaurant[],
    nextCategories: Category[],
    nextItems: MenuItem[],
    nextUsers: PlatformUser[],
    skipOutbox = false,
    outboxDetails?: {
      entityType: SyncEntityType;
      entityId: string;
      operation: SyncOperation;
      isNew?: boolean;
      payload?: unknown;
    },
    entityBaseUpdatedAt?: string
  ) => {
    const now = new Date().toISOString();
    setRestaurants(nextRestaurants);
    setCategories(nextCategories);
    setMenuItems(nextItems);
    setUsers(nextUsers);
    setUpdatedAt(now);
    const nextBase = skipOutbox ? now : baseUpdatedAtRef.current;
    if (skipOutbox) {
      setBaseUpdatedAt(now);
      baseUpdatedAtRef.current = now;
      setLastSyncedAt(now);
      setLastSyncedAtState(now);
    }

    const saved = await savePlatformState({
      restaurants: nextRestaurants,
      categories: nextCategories,
      menuItems: nextItems,
      users: [],
      updatedAt: now,
      baseUpdatedAt: nextBase,
    });

    const pushLocalMirrorIfReady = async (lastCloudIso?: string) => {
      if (
        !localServerActiveRef.current ||
        activeViewRef.current !== 'pro' ||
        !canPushServerSync(currentProUserRef.current)
      ) {
        return;
      }
      if (!getLocalAuthToken()) {
        await restoreLocalServerSession().catch(() => null);
      }
      if (!getLocalAuthToken()) {
        if (!lastCloudIso) {
          setLocalAuthRequired(true);
        }
        return;
      }
      const localRes = await syncWithServer(saved, true, {
        ...(lastCloudIso ? { lastCloudSyncAt: lastCloudIso } : {}),
        pushOnlyToLocal: true,
        actor: currentProUserRef.current,
      });
      if (localRes.localAuthRequired) {
        setLocalAuthRequired(true);
      }
    };

    if (!skipOutbox) {
      const actor = currentProUserRef.current;
      const outbox = await enqueueOutboxMutation(
        actionLabel,
        entityBaseUpdatedAt || baseUpdatedAtRef.current,
        outboxDetails,
        actor
          ? {
              userId: actor.id,
              role: actor.role,
              restaurantId: actor.assignedRestaurantId ?? null,
            }
          : null
      );
      setPendingCount(outbox.length);
      if (isSupabaseEnvConfigured()) {
        await pushLocalMirrorIfReady();
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setSyncStatus('offline');
          setAutoRetryAt(null);
        } else {
          setRetryStoppedPermanent(false);
          setAutoRetryAt(new Date(Date.now() + 8_000).toISOString());
        }
      } else {
        await runSync(saved);
      }
    } else if (isSupabaseEnvConfigured()) {
      await pushLocalMirrorIfReady(now);
    }
  };

  const handleResolveConflict = async (strategy: 'keep_local' | 'use_server') => {
    if (strategy === 'keep_local') {
      try {
        assertAuthorized(
          activeViewRef.current === 'pro' && canPushServerSync(currentProUserRef.current)
        );
      } catch (err) {
        if (err instanceof PermissionError) {
          showToast(t.toast.permissionDenied, 'error');
          return;
        }
        throw err;
      }

      const currentSnapshot: PlatformState = {
        restaurants,
        categories,
        menuItems,
        users,
        updatedAt,
        baseUpdatedAt,
      };
      setConflictServerState(null);
      setConflictDetails([]);
      setRetryStoppedPermanent(false);
      setAutoRetryAt(null);
      await runSync(currentSnapshot, true);
      showToast(t.sync.statusOnline);
    } else if (conflictServerState) {
      const existingOutbox = await loadOutbox();
      const conflictIds = new Set(conflictDetails.map((c) => c.mutationId));
      const remainingOutbox =
        conflictIds.size > 0
          ? existingOutbox.filter((m) => !conflictIds.has(m.id))
          : existingOutbox.filter(
              (m) => !canActorReplayMutation(currentProUserRef.current, m, conflictServerState)
            );
      const remainingAuthorized = remainingOutbox.filter((m) =>
        canActorReplayMutation(currentProUserRef.current, m, conflictServerState)
      );

      const mergedServerWithNonConflicting = buildNonConflictingServerMerge(
        conflictServerState,
        remainingAuthorized
      );

      const committed = await savePlatformState({
        ...mergedServerWithNonConflicting,
        users: [],
        baseUpdatedAt: conflictServerState.updatedAt,
      });

      if (remainingOutbox.length === 0) {
        await clearOutbox();
      } else {
        await replaceOutbox(remainingOutbox);
      }
      setRestaurants(committed.restaurants);
      setCategories(committed.categories);
      setMenuItems(committed.menuItems);
      setUsers(conflictServerState.users ?? []);
      setUpdatedAt(committed.updatedAt);
      setBaseUpdatedAt(committed.updatedAt);
      baseUpdatedAtRef.current = committed.updatedAt;
      setPendingCount(remainingOutbox.length);
      setConflictServerState(null);
      setConflictDetails([]);
      setRetryStoppedPermanent(false);
      setAutoRetryAt(null);

      if (remainingAuthorized.length > 0) {
        await runSync({
          ...committed,
          users: conflictServerState.users ?? [],
        });
      } else {
        setSyncStatus('online');
        showToast(t.sync.statusOnline);
      }
    }
  };

  const handleOpenOrderTracking = useCallback(
    (order: RestaurantOrder) => {
      if (!order.trackingToken || !displayedCustomerRestaurant) return;
      const initialOrder: CustomerOrderTracking = {
        id: order.id,
        restaurantId: order.restaurantId,
        restaurantName: displayedCustomerRestaurant.name,
        restaurantSlug: displayedCustomerRestaurant.slug || displayedCustomerRestaurant.id,
        tableNumber: order.tableNumber,
        items: order.items,
        totalFc: order.totalFc,
        status: order.status,
        statusUpdatedAt: order.statusUpdatedAt ?? order.createdAt,
        createdAt: order.createdAt,
      };
      if (typeof window !== 'undefined') {
        const nextUrl = buildCustomerTrackingUrl(
          displayedCustomerRestaurant.slug || displayedCustomerRestaurant.id,
          order.id,
          order.trackingToken
        );
        if (nextUrl) {
          window.history.replaceState({}, '', nextUrl);
        }
      }
      setCartOpen(false);
      setActiveTrackingOrder({
        orderId: order.id,
        trackingToken: order.trackingToken,
        initialOrder,
      });
      setSavedOrderReceipt(loadCustomerOrderReceipt(displayedCustomerRestaurant.id));
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [displayedCustomerRestaurant]
  );

  const handleBackFromTracking = useCallback(() => {
    setActiveTrackingOrder(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('order');
      url.searchParams.delete('token');
      window.history.replaceState({}, '', url.toString());
    }
    if (displayedCustomerRestaurant && isOrderMessagingEnabled(displayedCustomerRestaurant)) {
      setSavedOrderReceipt(loadCustomerOrderReceipt(displayedCustomerRestaurant.id));
    }
  }, [displayedCustomerRestaurant]);

  const handleNavigateView = (view: AppView, sectionId?: string) => {
    if (view === 'customer' && activeTrackingOrder) {
      handleBackFromTracking();
    }
    activeViewRef.current = view;
    setActiveView(view);
    try {
      window.localStorage.setItem(ACTIVE_VIEW_KEY, view);
    } catch {
      // Ignore storage errors
    }
    if (view === 'customer' && sectionId) {
      window.setTimeout(() => {
        if (sectionId === 'top') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
        }
      }, 40);
    } else if (view === 'pro') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (isSupabaseEnvConfigured()) {
        refreshFromSupabase(true);
      }
    }
  };

  const handleSelectRestaurant = (restaurantId: string) => {
    setActiveRestaurantId(restaurantId);
    const found = restaurants.find((r) => r.id === restaurantId);
    if (found) {
      const url = new URL(window.location.href);
      url.searchParams.set('restaurant', found.slug);
      window.history.replaceState({}, '', url.toString());
    }
  };

  const handleAddRestaurant = async (payload: {
    name: string;
    city: string;
    phone: string;
    addressFr: string;
    addressEn: string;
    ownerName: string;
    ownerEmail?: string;
    ownerUsername: string;
    ownerPassword: string;
  }): Promise<boolean | { ok: boolean; error?: string }> => {
    try {
      assertAuthorized(canCreateRestaurant(currentProUserRef.current));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return { ok: false, error: t.toast.permissionDenied };
      }
      throw err;
    }

    const slug = `${payload.name}-${payload.city}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const restId = `${slug}-${Date.now().toString(36)}`;

    const newRest: Restaurant = {
      id: restId,
      slug: restId,
      name: payload.name,
      city: payload.city,
      country: { fr: 'RDC', en: 'DRC' },
      address: { fr: payload.addressFr, en: payload.addressEn },
      hours: {
        fr: 'Lun – Dim : 11h00 – 23h00',
        en: 'Mon – Sun: 11:00 AM – 11:00 PM',
      },
      phone: payload.phone,
      tagline: {
        fr: `Carte numérique QR propulsée par SMARTMENU QR à ${payload.city}.`,
        en: `QR digital menu powered by SMARTMENU QR in ${payload.city}.`,
      },
      description: {
        fr: `Établissement ${payload.name} géré sur la plateforme multi-restaurants SMARTMENU QR.`,
        en: `${payload.name} venue managed on the SMARTMENU QR multi-restaurant platform.`,
      },
      demoDisclaimer: {
        fr: 'Établissement géré sur SMARTMENU QR',
        en: 'Managed venue on SMARTMENU QR',
      },
      heroImage: '',
      logoUrl: '',
      primaryColor: '#DC2626',
      secondaryColor: '#F97316',
      isActive: true,
      ownerId: '',
      isDemo: false,
    };

    if (isSupabaseEnvConfigured()) {
      const cleanOwnerEmail = (payload.ownerEmail || '').trim().toLowerCase();
      if (!cleanOwnerEmail || !cleanOwnerEmail.includes('@')) {
        showToast(t.pro.emailRequiredForAuth, 'error');
        return { ok: false, error: t.pro.emailRequiredForAuth };
      }
      if (payload.ownerPassword.length < 6) {
        showToast(t.auth.passwordTooShortAuth, 'error');
        return { ok: false, error: t.auth.passwordTooShortAuth };
      }
      try {
        const sb = await loadSupabaseData();
        const createdRest = await sb.upsertRestaurantInSupabase(newRest, true);
        let ownerError: string | undefined;
        try {
          const createdOwner = await sb.createOwnerAccountInSupabase({
            name: payload.ownerName,
            email: cleanOwnerEmail,
            username: payload.ownerUsername,
            password: payload.ownerPassword,
            restaurantId: createdRest.id,
          });
          await sb.upsertRestaurantInSupabase({ ...createdRest, ownerId: createdOwner.id }, false);
        } catch (err) {
          ownerError = extractErrorMessage(err, t.toast.supabaseError);
          showToast(ownerError, 'error');
        }
        sb.invalidateSupabaseCatalogCache();
        await refreshFromSupabase(true);
        setActiveRestaurantId(createdRest.id);
        scheduleEntityTranslation({ restaurant: createdRest });
        return ownerError ? { ok: false, error: ownerError } : { ok: true };
      } catch (err) {
        const message = extractErrorMessage(err, t.toast.supabaseError);
        showToast(message, 'error');
        return { ok: false, error: message };
      }
    }

    if (localServerActiveRef.current) {
      const ownerRes = await createLocalServerOwner({
        username: payload.ownerUsername,
        email: payload.ownerEmail,
        name: payload.ownerName,
        password: payload.ownerPassword,
        restaurantId: restId,
      });
      if (!ownerRes.ok || !ownerRes.user) {
        const message = ownerRes.error || t.toast.supabaseError;
        showToast(message, 'error');
        return { ok: false, error: message };
      }
      const nextRest: Restaurant = { ...newRest, ownerId: ownerRes.user.id };
      await persistLocal(
        'add_restaurant',
        [...restaurants, nextRest],
        categories,
        menuItems,
        [...users, ownerRes.user]
      );
      handleSelectRestaurant(restId);
      scheduleEntityTranslation({ restaurant: nextRest });
      return { ok: true };
    }

    showToast(t.auth.noBackendBody, 'error');
    return { ok: false, error: t.auth.noBackendBody };
  };

  const handleUpdateRestaurant = async (updated: Restaurant) => {
    try {
      assertAuthorized(canEditRestaurant(currentProUserRef.current));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return;
      }
      throw err;
    }

    const existingRest = restaurants.find((r) => r.id === updated.id);
    const next = restaurants.map((r) => (r.id === updated.id ? updated : r));
    if (isSupabaseEnvConfigured()) {
      const hasLocalAsset = Boolean(updated.logoUrl?.startsWith('/local-uploads/'));
      if ((typeof navigator === 'undefined' || navigator.onLine) && !hasLocalAsset) {
        try {
          const sb = await loadSupabaseData();
          const saved = await sb.upsertRestaurantInSupabase(updated, false);
          sb.invalidateSupabaseCatalogCache();
          const syncedNext = restaurants.map((r) => (r.id === saved.id ? saved : r));
          await persistLocal('update_restaurant', syncedNext, categories, menuItems, users, true);
          scheduleEntityTranslation({ restaurant: saved });
          return;
        } catch {
          // Fall back to local persistence + outbox queue so edits are never lost
        }
      }
      await persistLocal(
        'update_restaurant',
        next,
        categories,
        menuItems,
        users,
        false,
        {
          entityType: 'restaurant',
          entityId: updated.id,
          operation: 'upsert',
          isNew: false,
          payload: updated,
        },
        existingRest?.updatedAt ?? baseUpdatedAtRef.current
      );
      if (typeof navigator !== 'undefined' && navigator.onLine && hasLocalAsset) {
        await refreshFromSupabase(true);
      } else {
        showToast(t.toast.savedOfflinePending);
      }
      return;
    }

    await persistLocal('update_restaurant', next, categories, menuItems, users);
    scheduleEntityTranslation({ restaurant: updated });
  };

  const handleToggleRestaurantStatus = async (restaurantId: string) => {
    try {
      assertAuthorized(canToggleRestaurantStatus(currentProUserRef.current));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return;
      }
      throw err;
    }

    const target = restaurants.find((r) => r.id === restaurantId);
    if (!target) return;
    const nextStatus = !target.isActive;
    const next = restaurants.map((r) =>
      r.id === restaurantId ? { ...r, isActive: nextStatus } : r
    );

    if (isSupabaseEnvConfigured()) {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        try {
          const sb = await loadSupabaseData();
          await sb.toggleRestaurantStatusInSupabase(restaurantId, nextStatus);
          sb.invalidateSupabaseCatalogCache();
          await persistLocal('toggle_restaurant_status', next, categories, menuItems, users, true);
          return;
        } catch {
          // Queue offline toggle below instead of discarding change
        }
      }
      await persistLocal(
        'toggle_restaurant_status',
        next,
        categories,
        menuItems,
        users,
        false,
        {
          entityType: 'restaurant',
          entityId: restaurantId,
          operation: 'toggle_status',
          payload: { isActive: nextStatus },
        },
        target.updatedAt ?? baseUpdatedAtRef.current
      );
      showToast(t.toast.savedOfflinePending);
      return;
    }

    await persistLocal('toggle_restaurant_status', next, categories, menuItems, users);
  };

  const handleDeleteRestaurant = async (restaurantId: string): Promise<boolean> => {
    try {
      assertAuthorized(canDeleteRestaurant(currentProUserRef.current));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return false;
      }
      throw err;
    }

    const currentRestaurants = restaurantsRef.current;
    const currentCategories = categoriesRef.current;
    const currentMenuItems = menuItemsRef.current;
    const currentUsers = usersRef.current;

    const deletedRest = currentRestaurants.find((r) => r.id === restaurantId);
    const deletedCategoryIds = new Set(
      currentCategories.filter((c) => c.restaurantId === restaurantId).map((c) => c.id)
    );
    const deletedItemIds = new Set(
      currentMenuItems.filter((m) => m.restaurantId === restaurantId).map((m) => m.id)
    );

    const nextRestaurants = currentRestaurants.filter((r) => r.id !== restaurantId);
    const nextCategories = currentCategories.filter((c) => c.restaurantId !== restaurantId);
    const nextItems = currentMenuItems.filter((m) => m.restaurantId !== restaurantId);
    const nextUsers = currentUsers.map((u) =>
      u.assignedRestaurantId === restaurantId ? { ...u, assignedRestaurantId: null } : u
    );

    const finalizeLocalCleanup = () => {
      removeConsultedRestaurant(restaurantId);
      if (deletedRest?.slug) {
        void deleteVenueState(deletedRest.slug);
        void deleteRestaurantMediaCache(deletedRest.slug);
      }
      clearCart(restaurantId);
      if (openQrSnapshot?.id === restaurantId) {
        handleCloseQr();
      }
      if (activeRestaurantIdRef.current === restaurantId) {
        const fallback = nextRestaurants[0];
        if (fallback) {
          setActiveRestaurantId(fallback.id);
          if (typeof window !== 'undefined') {
            const url = new URL(window.location.href);
            url.searchParams.set('restaurant', fallback.slug);
            window.history.replaceState({}, '', url.toString());
          }
        } else {
          setActiveRestaurantId('');
          if (typeof window !== 'undefined') {
            const url = new URL(window.location.href);
            url.searchParams.delete('restaurant');
            window.history.replaceState({}, '', url.toString());
          }
        }
      }
    };

    const pruneDeletedRestaurantOutbox = async () => {
      const existingOutbox = await loadOutbox();
      if (existingOutbox.length === 0) return;
      const filteredOutbox = existingOutbox.filter((mut) => {
        if (mut.entityType === 'restaurant' && mut.entityId === restaurantId) return false;
        if (mut.entityType === 'category' && mut.entityId && deletedCategoryIds.has(mut.entityId)) {
          return false;
        }
        if (mut.entityType === 'menu_item' && mut.entityId && deletedItemIds.has(mut.entityId)) {
          return false;
        }
        const payloadObj =
          mut.payload && typeof mut.payload === 'object'
            ? (mut.payload as { restaurantId?: string })
            : null;
        if (payloadObj?.restaurantId === restaurantId) return false;
        return true;
      });
      if (filteredOutbox.length !== existingOutbox.length) {
        await replaceOutbox(filteredOutbox);
        setPendingCount(filteredOutbox.length);
      }
    };

    if (isSupabaseEnvConfigured()) {
      try {
        const sb = await loadSupabaseData();
        await sb.deleteRestaurantInSupabase(restaurantId);
        sb.invalidateSupabaseCatalogCache();
        await pruneDeletedRestaurantOutbox();
        await persistLocal(
          'delete_restaurant',
          nextRestaurants,
          nextCategories,
          nextItems,
          nextUsers,
          true
        );
        finalizeLocalCleanup();
        await refreshFromSupabase(true);
        return true;
      } catch (err) {
        showToast(extractErrorMessage(err, t.toast.supabaseError), 'error');
        return false;
      }
    }

    if (localServerActiveRef.current) {
      const affectedOwners = currentUsers.filter(
        (u) => u.role === 'restaurateur' && u.assignedRestaurantId === restaurantId
      );
      for (const owner of affectedOwners) {
        await reassignLocalServerOwner(owner.id, null).catch(() => null);
      }
    }

    await persistLocal(
      'delete_restaurant',
      nextRestaurants,
      nextCategories,
      nextItems,
      nextUsers
    );
    finalizeLocalCleanup();
    return true;
  };

  const handleCreateOwnerAccount = async (payload: {
    name: string;
    email?: string;
    username: string;
    password: string;
    restaurantId: string;
    role?: 'restaurateur' | 'serveur';
  }): Promise<boolean | { ok: boolean; error?: string }> => {
    try {
      assertAuthorized(canManageAccounts(currentProUserRef.current));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return { ok: false, error: t.toast.permissionDenied };
      }
      throw err;
    }

    if (isSupabaseEnvConfigured()) {
      try {
        const sb = await loadSupabaseData();
        const created = await sb.createOwnerAccountInSupabase(payload);
        sb.invalidateSupabaseCatalogCache();
        const currentUsers = usersRef.current;
        const nextRestaurants =
          created.role === 'restaurateur'
            ? restaurantsRef.current.map((r) => {
                if (r.id !== payload.restaurantId) return r;
                const activeOwnerExists = Boolean(
                  r.ownerId && currentUsers.some((u) => u.id === r.ownerId && u.isActive)
                );
                return !r.ownerId || !activeOwnerExists ? { ...r, ownerId: created.id } : r;
              })
            : restaurantsRef.current;
        const nextUsers = [...currentUsers.filter((u) => u.id !== created.id), created];
        await persistLocal(
          'create_owner',
          nextRestaurants,
          categoriesRef.current,
          menuItemsRef.current,
          nextUsers,
          true
        );
        await refreshFromSupabase(true).catch(() => null);
        return { ok: true };
      } catch (err) {
        const message = extractErrorMessage(err, t.toast.supabaseError);
        showToast(message, 'error');
        return { ok: false, error: message };
      }
    }

    if (localServerActiveRef.current) {
      const res = await createLocalServerOwner(payload);
      if (!res.ok || !res.user) {
        const message = res.error || t.toast.supabaseError;
        showToast(message, 'error');
        return { ok: false, error: message };
      }
      setUsers((prev) => [...prev, res.user!]);
      return { ok: true };
    }

    showToast(t.auth.noBackendBody, 'error');
    return { ok: false, error: t.auth.noBackendBody };
  };

  const handleUpdateOwnerProfile = async (payload: {
    userId: string;
    username: string;
    name: string;
    email?: string;
    restaurantId: string | null;
  }): Promise<PlatformUser | null> => {
    try {
      assertAuthorized(canManageAccounts(currentProUserRef.current));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return null;
      }
      throw err;
    }

    if (isSupabaseEnvConfigured()) {
      try {
        const sb = await loadSupabaseData();
        const updated = await sb.updateOwnerProfileInSupabase(payload);
        sb.invalidateSupabaseCatalogCache();
        const nextUsers = users.map((u) => (u.id === updated.id ? updated : u));
        await persistLocal('update_owner_profile', restaurants, categories, menuItems, nextUsers, true);
        return updated;
      } catch (err) {
        showToast(extractErrorMessage(err, t.toast.supabaseError), 'error');
        return null;
      }
    }

    if (localServerActiveRef.current) {
      const res = await updateLocalServerUser(payload);
      if (!res.ok || !res.user) {
        showToast(res.error || t.toast.supabaseError, 'error');
        return null;
      }
      setUsers((prev) => prev.map((u) => (u.id === res.user!.id ? res.user! : u)));
      return res.user;
    }

    showToast(t.auth.noBackendBody, 'error');
    return null;
  };

  const handleToggleUserActive = async (userId: string) => {
    try {
      assertAuthorized(canManageAccounts(currentProUserRef.current));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return;
      }
      throw err;
    }

    const target = users.find((u) => u.id === userId);
    if (!target) return;
    const nextActive = !target.isActive;

    if (isSupabaseEnvConfigured()) {
      try {
        const sb = await loadSupabaseData();
        await sb.toggleUserProfileActiveInSupabase(userId, nextActive);
        sb.invalidateSupabaseCatalogCache();
        const next = users.map((u) =>
          u.id === userId ? { ...u, isActive: nextActive } : u
        );
        await persistLocal('toggle_user', restaurants, categories, menuItems, next, true);
      } catch {
        showToast(t.toast.supabaseError, 'error');
      }
      return;
    }

    if (localServerActiveRef.current) {
      const res = await toggleLocalServerUserActive(userId, nextActive);
      if (!res.ok) {
        showToast(res.error || t.toast.supabaseError, 'error');
        return;
      }
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, isActive: nextActive } : u)));
    }
  };

  const handleReassignOwner = async (
    userId: string,
    restaurantId: string | null
  ): Promise<boolean> => {
    try {
      assertAuthorized(canManageAccounts(currentProUserRef.current));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return false;
      }
      throw err;
    }

    const nextUsers = users.map((u) =>
      u.id === userId ? { ...u, assignedRestaurantId: restaurantId } : u
    );

    if (isSupabaseEnvConfigured()) {
      try {
        const sb = await loadSupabaseData();
        await sb.reassignOwnerRestaurantInSupabase(userId, restaurantId);
        sb.invalidateSupabaseCatalogCache();
        await persistLocal('reassign_owner', restaurants, categories, menuItems, nextUsers, true);
        return true;
      } catch {
        showToast(t.toast.supabaseError, 'error');
        return false;
      }
    }

    if (localServerActiveRef.current) {
      const res = await reassignLocalServerOwner(userId, restaurantId);
      if (!res.ok) {
        showToast(res.error || t.toast.supabaseError, 'error');
        return false;
      }
      setUsers(nextUsers);
      return true;
    }

    return false;
  };

  const handleResetUserPassword = async (
    userId: string,
    newPassword: string
  ): Promise<boolean> => {
    try {
      assertAuthorized(canManageAccounts(currentProUserRef.current));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return false;
      }
      throw err;
    }

    const minLen = isSupabaseEnvConfigured() ? 6 : 4;
    if (newPassword.length < minLen) {
      showToast(
        isSupabaseEnvConfigured() ? t.auth.passwordTooShortAuth : t.auth.passwordTooShort,
        'error'
      );
      return false;
    }

    if (isSupabaseEnvConfigured()) {
      try {
        const sb = await loadSupabaseData();
        const res = await sb.resetUserPasswordInSupabase(userId, newPassword);
        if (res?.userId && res.userId !== userId) {
          sb.invalidateSupabaseCatalogCache();
          await refreshFromSupabase(true);
        }
        return true;
      } catch (err) {
        showToast(extractErrorMessage(err, t.toast.supabaseError), 'error');
        return false;
      }
    }

    if (localServerActiveRef.current) {
      const res = await resetLocalServerUserPassword(userId, newPassword);
      if (!res.ok) {
        showToast(res.error || t.toast.supabaseError, 'error');
        return false;
      }
      return true;
    }

    showToast(t.auth.noBackendBody, 'error');
    return false;
  };

  const handleUpdateOwnCredentials = async (payload: {
    username: string;
    email?: string;
    password?: string;
    name?: string;
  }): Promise<PlatformUser | null> => {
    try {
      assertAuthorized(canManageAccounts(currentProUserRef.current));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return null;
      }
      throw err;
    }

    if (isSupabaseEnvConfigured()) {
      try {
        const sb = await loadSupabaseData();
        const updated = await sb.updateOwnSupabaseCredentials(payload);
        sb.invalidateSupabaseCatalogCache();
        setCurrentProUser(updated);
        setUsers((prev) => {
          const exists = prev.some((u) => u.id === updated.id);
          return exists ? prev.map((u) => (u.id === updated.id ? updated : u)) : [updated, ...prev];
        });
        return updated;
      } catch (err) {
        showToast(extractErrorMessage(err, t.toast.supabaseError), 'error');
        return null;
      }
    }

    if (localServerActiveRef.current) {
      const res = await updateOwnLocalCredentials(payload);
      if (!res.ok || !res.user) {
        showToast(res.error || t.toast.supabaseError, 'error');
        return null;
      }
      setCurrentProUser(res.user);
      setUsers((prev) => prev.map((u) => (u.id === res.user!.id ? res.user! : u)));
      return res.user;
    }

    return null;
  };

  const handleChangeOwnPassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<boolean> => {
    try {
      assertAuthorized(Boolean(currentProUserRef.current?.isActive));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return false;
      }
      throw err;
    }

    const minLen = isSupabaseEnvConfigured() ? 6 : 4;
    if (newPassword.length < minLen) {
      showToast(
        isSupabaseEnvConfigured() ? t.auth.passwordTooShortAuth : t.auth.passwordTooShort,
        'error'
      );
      return false;
    }

    if (isSupabaseEnvConfigured()) {
      try {
        const sb = await loadSupabaseData();
        await sb.changeOwnSupabasePassword(currentPassword, newPassword);
        return true;
      } catch (err) {
        showToast(extractErrorMessage(err, t.toast.supabaseError), 'error');
        return false;
      }
    }

    if (localServerActiveRef.current) {
      const res = await changeOwnLocalPassword(currentPassword, newPassword);
      if (!res.ok) {
        showToast(res.error || t.toast.supabaseError, 'error');
        return false;
      }
      return true;
    }

    showToast(t.auth.noBackendBody, 'error');
    return false;
  };

  const handleReconcileLegacyAccounts = async (): Promise<LegacyReconciliationSummary | null> => {
    try {
      assertAuthorized(canManageAccounts(currentProUserRef.current));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return null;
      }
      throw err;
    }

    if (!isSupabaseEnvConfigured()) return null;
    try {
      const sb = await loadSupabaseData();
      const summary = await sb.reconcileLegacyRestaurateursInSupabase();
      sb.invalidateSupabaseCatalogCache();
      await refreshFromSupabase(true);
      showToast(t.pro.reconcileSuccess);
      return summary;
    } catch (err) {
      showToast(extractErrorMessage(err, t.toast.supabaseError), 'error');
      return null;
    }
  };

  const handleSaveMenuItem = async (item: MenuItem, isNew: boolean) => {
    try {
      assertAuthorized(canManageMenuForRestaurant(currentProUserRef.current, item.restaurantId));
      if (!isNew) {
        const existingItem = menuItems.find((m) => m.id === item.id);
        if (existingItem) {
          assertAuthorized(
            canManageMenuForRestaurant(currentProUserRef.current, existingItem.restaurantId)
          );
        }
      }
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return;
      }
      throw err;
    }

    const existingItem = !isNew ? menuItems.find((m) => m.id === item.id) : undefined;
    const nextItems = isNew
      ? [item, ...menuItems]
      : menuItems.map((m) => (m.id === item.id ? item : m));

    if (isSupabaseEnvConfigured()) {
      const hasInlineOrLocalAsset =
        item.image.startsWith('data:') || item.image.startsWith('/local-uploads/');
      if ((typeof navigator === 'undefined' || navigator.onLine) && !hasInlineOrLocalAsset) {
        try {
          const sb = await loadSupabaseData();
          const saved = await sb.upsertMenuItemInSupabase(item, isNew);
          sb.invalidateSupabaseCatalogCache();
          const syncedItems = isNew
            ? [saved, ...menuItems]
            : menuItems.map((m) => (m.id === saved.id ? saved : m));
          await persistLocal(
            isNew ? 'add_item' : 'update_item',
            restaurants,
            categories,
            syncedItems,
            users,
            true
          );
          const brandName = restaurants.find((r) => r.id === saved.restaurantId)?.name;
          scheduleEntityTranslation({ menuItem: saved, brandName });
          return;
        } catch {
          // Queue offline mutation below instead of discarding user edits
        }
      }

      await persistLocal(
        isNew ? 'add_item' : 'update_item',
        restaurants,
        categories,
        nextItems,
        users,
        false,
        {
          entityType: 'menu_item',
          entityId: item.id,
          operation: 'upsert',
          isNew,
          payload: item,
        },
        existingItem?.updatedAt ?? baseUpdatedAtRef.current
      );
      if (typeof navigator !== 'undefined' && navigator.onLine && hasInlineOrLocalAsset) {
        await refreshFromSupabase(true);
      } else {
        showToast(t.toast.savedOfflinePending);
      }
      return;
    }

    await persistLocal(isNew ? 'add_item' : 'update_item', restaurants, categories, nextItems, users);
    const brandName = restaurants.find((r) => r.id === item.restaurantId)?.name;
    scheduleEntityTranslation({ menuItem: item, brandName });
  };

  const handleDeleteMenuItem = async (itemId: string) => {
    const target = menuItems.find((m) => m.id === itemId);
    try {
      assertAuthorized(
        Boolean(target && canManageMenuForRestaurant(currentProUserRef.current, target.restaurantId))
      );
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return;
      }
      throw err;
    }

    const nextItems = menuItems.filter((m) => m.id !== itemId);
    if (isSupabaseEnvConfigured()) {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        try {
          const sb = await loadSupabaseData();
          await sb.deleteMenuItemInSupabase(itemId);
          sb.invalidateSupabaseCatalogCache();
          await persistLocal('delete_item', restaurants, categories, nextItems, users, true);
          if (target) {
            void removeEntityTranslations('menu_item', itemId, target.restaurantId);
          }
          return;
        } catch {
          // Queue offline delete below
        }
      }
      await persistLocal(
        'delete_item',
        restaurants,
        categories,
        nextItems,
        users,
        false,
        {
          entityType: 'menu_item',
          entityId: itemId,
          operation: 'delete',
        },
        target?.updatedAt ?? baseUpdatedAtRef.current
      );
      showToast(t.toast.savedOfflinePending);
      return;
    }

    await persistLocal('delete_item', restaurants, categories, nextItems, users);
    if (target) {
      void removeEntityTranslations('menu_item', itemId, target.restaurantId);
    }
  };

  const handleToggleAvailability = async (itemId: string) => {
    const target = menuItems.find((m) => m.id === itemId);
    if (!target) return;
    try {
      assertAuthorized(canManageMenuForRestaurant(currentProUserRef.current, target.restaurantId));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return;
      }
      throw err;
    }

    const nextAvail = !target.isAvailable;
    const nextItems = menuItems.map((m) =>
      m.id === itemId ? { ...m, isAvailable: nextAvail } : m
    );

    if (isSupabaseEnvConfigured()) {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        try {
          const sb = await loadSupabaseData();
          await sb.toggleMenuItemAvailabilityInSupabase(itemId, nextAvail);
          sb.invalidateSupabaseCatalogCache();
          await persistLocal('toggle_availability', restaurants, categories, nextItems, users, true);
          return;
        } catch {
          // Queue offline availability toggle below
        }
      }
      await persistLocal(
        'toggle_availability',
        restaurants,
        categories,
        nextItems,
        users,
        false,
        {
          entityType: 'menu_item',
          entityId: itemId,
          operation: 'toggle_availability',
          payload: { isAvailable: nextAvail },
        },
        target.updatedAt ?? baseUpdatedAtRef.current
      );
      showToast(t.toast.savedOfflinePending);
      return;
    }

    await persistLocal('toggle_availability', restaurants, categories, nextItems, users);
  };

  const handleAddCategory = async (category: Category) => {
    try {
      assertAuthorized(canManageCategory(currentProUserRef.current, category));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return;
      }
      throw err;
    }

    const nextCategories = [...categories, category];
    if (isSupabaseEnvConfigured()) {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        try {
          const sb = await loadSupabaseData();
          const saved = await sb.insertCategoryInSupabase(category);
          sb.invalidateSupabaseCatalogCache();
          await persistLocal('add_category', restaurants, [...categories, saved], menuItems, users, true);
          const brandName = saved.restaurantId
            ? restaurants.find((r) => r.id === saved.restaurantId)?.name
            : undefined;
          scheduleEntityTranslation({ category: saved, brandName });
          return;
        } catch {
          // Queue offline category insert below
        }
      }
      await persistLocal('add_category', restaurants, nextCategories, menuItems, users, false, {
        entityType: 'category',
        entityId: category.id,
        operation: 'upsert',
        isNew: true,
        payload: category,
      });
      showToast(t.toast.savedOfflinePending);
      return;
    }

    await persistLocal('add_category', restaurants, nextCategories, menuItems, users);
    const brandName = category.restaurantId
      ? restaurants.find((r) => r.id === category.restaurantId)?.name
      : undefined;
    scheduleEntityTranslation({ category, brandName });
  };

  const handleUpdateCategory = async (category: Category) => {
    const existing = categories.find((c) => c.id === category.id);
    try {
      assertAuthorized(
        Boolean(
          existing &&
            canManageCategory(currentProUserRef.current, existing) &&
            canManageCategory(currentProUserRef.current, category)
        )
      );
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return;
      }
      throw err;
    }

    const nextCategories = categories.map((c) => (c.id === category.id ? category : c));
    if (isSupabaseEnvConfigured()) {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        try {
          const sb = await loadSupabaseData();
          const saved = await sb.updateCategoryInSupabase(category);
          sb.invalidateSupabaseCatalogCache();
          await persistLocal(
            'update_category',
            restaurants,
            categories.map((c) => (c.id === saved.id ? saved : c)),
            menuItems,
            users,
            true
          );
          const brandName = saved.restaurantId
            ? restaurants.find((r) => r.id === saved.restaurantId)?.name
            : undefined;
          scheduleEntityTranslation({ category: saved, brandName });
          return;
        } catch {
          // Queue offline category update below
        }
      }
      await persistLocal('update_category', restaurants, nextCategories, menuItems, users, false, {
        entityType: 'category',
        entityId: category.id,
        operation: 'upsert',
        isNew: false,
        payload: category,
      });
      showToast(t.toast.savedOfflinePending);
      return;
    }

    await persistLocal('update_category', restaurants, nextCategories, menuItems, users);
    const brandName = category.restaurantId
      ? restaurants.find((r) => r.id === category.restaurantId)?.name
      : undefined;
    scheduleEntityTranslation({ category, brandName });
  };

  const handleDeleteCategory = async (categoryId: string) => {
    const existing = categories.find((c) => c.id === categoryId);
    try {
      assertAuthorized(Boolean(existing && canManageCategory(currentProUserRef.current, existing)));
    } catch (err) {
      if (err instanceof PermissionError) {
        showToast(t.toast.permissionDenied, 'error');
        return;
      }
      throw err;
    }

    if (menuItems.some((m) => m.categoryId === categoryId)) {
      showToast(t.pro.categoryHasDishes, 'error');
      return;
    }

    const nextCategories = categories.filter((c) => c.id !== categoryId);
    if (isSupabaseEnvConfigured()) {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        try {
          const sb = await loadSupabaseData();
          await sb.deleteCategoryInSupabase(categoryId);
          sb.invalidateSupabaseCatalogCache();
          await persistLocal('delete_category', restaurants, nextCategories, menuItems, users, true);
          if (existing) {
            void removeEntityTranslations('category', categoryId, existing.restaurantId ?? null);
          }
          return;
        } catch {
          // Queue offline category delete below
        }
      }
      await persistLocal('delete_category', restaurants, nextCategories, menuItems, users, false, {
        entityType: 'category',
        entityId: categoryId,
        operation: 'delete',
      });
      showToast(t.toast.savedOfflinePending);
      return;
    }

    await persistLocal('delete_category', restaurants, nextCategories, menuItems, users);
    if (existing) {
      void removeEntityTranslations('category', categoryId, existing.restaurantId ?? null);
    }
  };

  return (
    <div
      className={
        isCustomerLoungeTheme
          ? 'min-h-[100dvh] bg-[#D6C5A2] text-[#263D35] theme-tiptop-lounge flex flex-col'
          : 'min-h-[100dvh] bg-[#09090B] text-zinc-100 flex flex-col'
      }
    >
      <Navbar
        activeView={activeView}
        loungeTheme={isCustomerLoungeTheme}
        onNavigateView={(view, target) => {
          setShowConnectPortal(false);
          handleNavigateView(view, target);
        }}
      />

      {showConnectPortal ? (
        <main className="flex-1 flex items-center justify-center px-4 py-14 sm:py-20">
          <div className="max-w-lg w-full rounded-2xl bg-[#141418] border border-zinc-800 p-6 sm:p-8 text-center shadow-2xl space-y-6">
            <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-1 text-xs font-semibold text-emerald-300">
              <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.connect.badge}</span>
            </div>

            {activeRestaurant?.logoUrl && (
              <img
                src={activeRestaurant.logoUrl}
                alt={activeRestaurant.name}
                referrerPolicy={activeRestaurant.logoUrl.startsWith('http') ? 'no-referrer' : undefined}
                onError={(e) => {
                  const img = e.currentTarget;
                  const logoUrl = activeRestaurant.logoUrl;
                  if (logoUrl && shouldTryLocalImageMirror(logoUrl) && !img.dataset.mirrorTried) {
                    img.dataset.mirrorTried = '1';
                    img.src = `/api/cached-image?url=${encodeURIComponent(logoUrl)}`;
                    return;
                  }
                  img.style.display = 'none';
                }}
                className="w-16 h-16 rounded-2xl object-cover mx-auto border border-zinc-700"
              />
            )}

            <div className="space-y-2">
              <h1 className="font-display text-3xl sm:text-4xl font-bold text-white tracking-tight">
                {activeRestaurant?.name ?? t.connect.headingFallback}
              </h1>
              <p className="text-sm text-zinc-400 leading-relaxed">{t.connect.subtitle}</p>
            </div>

            <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4 text-left space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {localServerActive || activeRestaurant
                    ? t.connect.serverReady
                    : t.connect.serverChecking}
                </span>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">{t.connect.offlineCacheNote}</p>
            </div>

            <button
              type="button"
              disabled={connectBusy}
              onClick={async () => {
                setConnectBusy(true);
                try {
                  const probe = await syncWithServer(
                    {
                      restaurants: restaurantsRef.current,
                      categories: categoriesRef.current,
                      menuItems: menuItemsRef.current,
                      users: usersRef.current,
                      updatedAt: restaurantsRef.current.length > 0 ? updatedAtRef.current : '',
                      baseUpdatedAt: baseUpdatedAtRef.current,
                    },
                    false,
                    { pullOnly: true }
                  ).catch(() => null);
                  if (probe?.mergedState && probe.mergedState.restaurants.length > 0) {
                    await applyAndCacheCloudState(
                      probe.mergedState.restaurants,
                      probe.mergedState.categories,
                      probe.mergedState.menuItems,
                      probe.mergedState.users
                    );
                  }
                } finally {
                  setConnectBusy(false);
                  setShowConnectPortal(false);
                  const targetSlug = activeRestaurant?.slug || getInitialRestaurantSlug();
                  if (typeof window !== 'undefined') {
                    const nextParams = new URLSearchParams(window.location.search);
                    nextParams.delete('mode');
                    if (targetSlug) nextParams.set('restaurant', targetSlug);
                    const query = nextParams.toString();
                    window.history.replaceState({}, '', `/${query ? `?${query}` : ''}`);
                  }
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              }}
              style={{
                backgroundColor: activeRestaurant?.primaryColor || '#DC2626',
              }}
              className="w-full min-h-[52px] px-5 rounded-xl text-sm sm:text-base font-bold text-white shadow-xl hover:brightness-110 disabled:opacity-60 transition cursor-pointer"
            >
              {connectBusy ? t.connect.checkingServer : t.connect.ctaButton}
            </button>
          </div>
        </main>
      ) : activeView === 'customer' ? (
        activeTrackingOrder &&
        (!displayedCustomerRestaurant ||
          isOrderMessagingEnabled(displayedCustomerRestaurant)) ? (
          <Suspense
            fallback={
              <main className="flex-1 flex items-center justify-center px-4 py-16 text-sm opacity-75">
                {t.tracking.loadingTitle}
              </main>
            }
          >
            <CustomerOrderTrackingPage
              restaurant={displayedCustomerRestaurant}
              orderId={activeTrackingOrder.orderId}
              trackingToken={activeTrackingOrder.trackingToken}
              initialOrder={activeTrackingOrder.initialOrder}
              onBackToMenu={handleBackFromTracking}
            />
          </Suspense>
        ) : !displayedCustomerRestaurant ? (
          isCloudBootstrapping ? (
            (() => {
              const scopedBoot =
                currentUrlSlug &&
                initialVenueSnapshot?.restaurant &&
                initialVenueSnapshot.restaurant.slug.toLowerCase() ===
                  currentUrlSlug.toLowerCase()
                  ? initialVenueSnapshot.restaurant
                  : null;
              return (
                <main
                  className="flex-1 flex flex-col items-center justify-center px-6 py-20 text-center"
                  role="status"
                  aria-live="polite"
                  aria-busy="true"
                >
                  {scopedBoot?.logoUrl ? (
                    <img
                      src={scopedBoot.logoUrl}
                      alt={scopedBoot.name}
                      width={72}
                      height={72}
                      loading="eager"
                      decoding="async"
                      referrerPolicy={
                        scopedBoot.logoUrl.startsWith('http') ? 'no-referrer' : undefined
                      }
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      className={
                        isCustomerLoungeTheme
                          ? 'w-18 h-18 rounded-2xl object-cover border border-[#263D35]/30 bg-[#1C2E27] shadow-lg mb-4'
                          : 'w-18 h-18 rounded-2xl object-cover border border-zinc-700 bg-zinc-900 shadow-lg mb-4'
                      }
                    />
                  ) : scopedBoot?.name ? (
                    <div
                      aria-hidden="true"
                      className={
                        isCustomerLoungeTheme
                          ? 'w-16 h-16 rounded-2xl border border-[#263D35]/30 bg-[#1C2E27] text-[#D6C5A2] shadow-lg mb-4 flex items-center justify-center font-display text-2xl font-bold'
                          : 'w-16 h-16 rounded-2xl border border-zinc-700 bg-zinc-900 text-white shadow-lg mb-4 flex items-center justify-center font-display text-2xl font-bold'
                      }
                    >
                      {getRestaurantMonogram(scopedBoot.name)}
                    </div>
                  ) : null}

                  <p
                    className={`font-display text-xl sm:text-2xl font-bold tracking-tight ${
                      isCustomerLoungeTheme ? 'text-[#263D35]' : 'text-white'
                    }`}
                  >
                    {scopedBoot?.name || 'SMARTMENU QR'}
                  </p>

                  <div
                    className={`mt-4 inline-flex items-center gap-2 text-xs sm:text-sm font-medium ${
                      isCustomerLoungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-400'
                    }`}
                  >
                    <RefreshCw
                      className={`w-4 h-4 animate-spin shrink-0 ${
                        isCustomerLoungeTheme ? 'text-[#263D35]' : 'text-orange-400'
                      }`}
                      aria-hidden="true"
                    />
                    <span>{t.menu.loadingMenu}</span>
                  </div>
                </main>
              );
            })()
          ) : cloudEmptyConfirmed ? (
            <main className="flex-1 flex items-center justify-center px-4 py-24">
              <div className="max-w-lg w-full rounded-2xl bg-[#141418] border border-zinc-800 p-8 text-center space-y-4">
                <Database className="w-10 h-10 text-orange-400 mx-auto" aria-hidden="true" />
                <h1 className="font-display text-3xl font-bold text-white">
                  {t.pro.emptyCloudTitle}
                </h1>
                <p className="text-sm text-zinc-400 leading-relaxed">{t.pro.emptyCloudBody}</p>
                <button
                  type="button"
                  onClick={() => handleNavigateView('pro')}
                  className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-xl bg-red-600 hover:bg-red-500 text-sm font-semibold text-white cursor-pointer"
                >
                  {t.nav.pro}
                </button>
              </div>
            </main>
          ) : (
            <main className="flex-1 flex items-center justify-center px-4 py-24">
              <div
                className={
                  isCustomerLoungeTheme
                    ? 'max-w-lg w-full rounded-2xl bg-[#F0E5D0] border border-[#71877D]/55 p-8 text-center space-y-4 shadow-lg'
                    : 'max-w-lg w-full rounded-2xl bg-[#141418] border border-zinc-800 p-8 text-center space-y-4'
                }
              >
                <Wifi
                  className={`w-10 h-10 mx-auto ${
                    isCustomerLoungeTheme ? 'text-[#263D35]' : 'text-amber-400'
                  }`}
                  aria-hidden="true"
                />
                <h1
                  className={`font-display text-3xl font-bold ${
                    isCustomerLoungeTheme ? 'text-[#263D35]' : 'text-white'
                  }`}
                >
                  {t.offline.emptyTitle}
                </h1>
                <p
                  className={`text-sm leading-relaxed ${
                    isCustomerLoungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-400'
                  }`}
                >
                  {t.offline.emptyBody}
                </p>
                <p
                  className={`text-xs leading-relaxed ${
                    isCustomerLoungeTheme ? 'text-[#543D2E]' : 'text-zinc-500'
                  }`}
                >
                  {t.offline.emptyLocalHint}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsCloudBootstrapping(true);
                      void refreshFromSupabase(true);
                    }}
                    className={
                      isCustomerLoungeTheme
                        ? 'inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#263D35] hover:bg-[#1D3029] text-sm font-semibold text-[#F0E5D0] cursor-pointer'
                        : 'inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-red-600 hover:bg-red-500 text-sm font-semibold text-white cursor-pointer'
                    }
                  >
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                    <span>{t.offline.retryNow}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleNavigateView('pro')}
                    className={
                      isCustomerLoungeTheme
                        ? 'inline-flex items-center justify-center min-h-[44px] px-5 rounded-xl bg-[#D6C5A2] hover:bg-[#CEBC97] border border-[#71877D]/60 text-sm font-medium text-[#263D35] cursor-pointer'
                        : 'inline-flex items-center justify-center min-h-[44px] px-5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-sm font-medium text-white cursor-pointer'
                    }
                  >
                    {t.nav.pro}
                  </button>
                </div>
              </div>
            </main>
          )
        ) : displayedCustomerRestaurant.isActive ? (
          <main className="flex-1">
            {isOrderMessagingEnabled(displayedCustomerRestaurant) &&
              savedOrderReceipt &&
              savedOrderReceipt.lastKnownStatus !== 'served' &&
              savedOrderReceipt.lastKnownStatus !== 'cancelled' && (
                <div
                  className={
                    isCustomerLoungeTheme
                      ? 'bg-[#263D35] text-[#F0E5D0] border-b border-[#71877D]/45 px-4 sm:px-6 py-2.5'
                      : 'bg-[#141418] text-zinc-100 border-b border-zinc-800 px-4 sm:px-6 py-2.5'
                  }
                >
                  <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
                      <Clock
                        className={`w-4 h-4 shrink-0 ${
                          isCustomerLoungeTheme ? 'text-[#D6C5A2]' : 'text-emerald-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {t.tracking.resumeBannerTitle} · {t.tracking.tableBadgePrefix}{' '}
                        {savedOrderReceipt.tableNumber}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof window !== 'undefined') {
                          const nextUrl = buildCustomerTrackingUrl(
                            displayedCustomerRestaurant.slug || displayedCustomerRestaurant.id,
                            savedOrderReceipt.orderId,
                            savedOrderReceipt.trackingToken
                          );
                          if (nextUrl) {
                            window.history.replaceState({}, '', nextUrl);
                          }
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }
                        setActiveTrackingOrder({
                          orderId: savedOrderReceipt.orderId,
                          trackingToken: savedOrderReceipt.trackingToken,
                        });
                      }}
                      style={
                        isCustomerLoungeTheme
                          ? undefined
                          : { backgroundColor: displayedCustomerRestaurant.primaryColor || '#DC2626' }
                      }
                      className={
                        isCustomerLoungeTheme
                          ? 'inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-lg bg-[#F0E5D0] hover:bg-[#E6D7B8] text-xs font-bold text-[#263D35] cursor-pointer'
                          : 'inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-lg text-xs font-bold text-white hover:opacity-90 cursor-pointer'
                      }
                    >
                      {t.tracking.resumeBannerCta}
                    </button>
                  </div>
                </div>
              )}

            <HeroSection
              restaurant={displayedCustomerRestaurant}
              dishCount={restaurantDishes.length}
              categoryCount={restaurantCategories.length}
              isInitialLoading={isOnlineFirstVisitTiptopShell || isCloudBootstrapping}
              onExploreMenu={() =>
                document.getElementById('menu')?.scrollIntoView({ behavior: 'smooth' })
              }
              onOpenQr={() => handleOpenQr(displayedCustomerRestaurant)}
            />

            <SpecialtiesSection
              restaurant={displayedCustomerRestaurant}
              items={restaurantDishes}
              categories={restaurantCategories}
              onSelectDish={setSelectedDish}
            />

            <PopularSection
              restaurant={displayedCustomerRestaurant}
              items={restaurantDishes}
              categories={restaurantCategories}
              onSelectDish={setSelectedDish}
            />

            <MenuCatalog
              restaurant={displayedCustomerRestaurant}
              items={restaurantDishes}
              categories={restaurantCategories}
              isInitialLoading={isOnlineFirstVisitTiptopShell || isCloudBootstrapping}
              onSelectDish={setSelectedDish}
            />

            <LocationSection
              restaurant={displayedCustomerRestaurant}
              syncStatus={syncStatus}
              onSyncNow={() =>
                runSync({
                  restaurants,
                  categories,
                  menuItems,
                  users,
                  updatedAt,
                  baseUpdatedAt,
                })
              }
              onOpenQr={() => handleOpenQr(displayedCustomerRestaurant)}
            />
          </main>
        ) : (
          <main className="flex-1 flex items-center justify-center px-4 py-24">
            <div className="max-w-md w-full rounded-2xl bg-[#141418] border border-red-800/60 p-8 text-center space-y-4">
              <ShieldAlert className="w-10 h-10 text-red-400 mx-auto" aria-hidden="true" />
              <h1 className="font-display text-3xl font-bold text-white">
                {displayedCustomerRestaurant.name}
              </h1>
              <p className="text-sm font-semibold text-red-300">{t.menu.suspendedTitle}</p>
              <p className="text-sm text-zinc-400 leading-relaxed">{t.menu.suspendedBody}</p>
            </div>
          </main>
        )
      ) : (
        <Suspense
          fallback={
            <main className="min-h-[60vh] flex items-center justify-center text-sm text-zinc-400">
              Loading...
            </main>
          }
        >
          <ProWorkspace
            restaurants={restaurants}
            categories={categories}
            menuItems={menuItems}
            users={users}
            activeRestaurantId={activeRestaurant?.id ?? activeRestaurantId}
            initialRecoveryMode={passwordRecoveryPending}
            onRecoveryComplete={() => setPasswordRecoveryPending(false)}
            onSelectRestaurant={handleSelectRestaurant}
            onAddRestaurant={handleAddRestaurant}
            onUpdateRestaurant={handleUpdateRestaurant}
            onToggleRestaurantStatus={handleToggleRestaurantStatus}
            onDeleteRestaurant={handleDeleteRestaurant}
            onCreateOwnerAccount={handleCreateOwnerAccount}
            onUpdateOwnerProfile={handleUpdateOwnerProfile}
            onToggleUserActive={handleToggleUserActive}
            onReassignOwner={handleReassignOwner}
            onResetUserPassword={handleResetUserPassword}
            onUpdateOwnCredentials={handleUpdateOwnCredentials}
            onChangeOwnPassword={handleChangeOwnPassword}
            onReconcileLegacyAccounts={handleReconcileLegacyAccounts}
            onSaveMenuItem={handleSaveMenuItem}
            onDeleteMenuItem={handleDeleteMenuItem}
            onToggleAvailability={handleToggleAvailability}
            onAddCategory={handleAddCategory}
            onUpdateCategory={handleUpdateCategory}
            onDeleteCategory={handleDeleteCategory}
            onOpenQr={(r) => handleOpenQr(r)}
            onOpenCustomerMenu={(id) => {
              handleSelectRestaurant(id);
              handleNavigateView('customer', 'top');
              if (isSupabaseEnvConfigured()) {
                void refreshFromSupabase(true);
              }
            }}
            onRefreshCloud={() => refreshFromSupabase(true)}
            onAuthSessionChanged={async (user) => {
              currentProUserRef.current = user;
              setCurrentProUser(user);
              if (!user) {
                setUsers([]);
              }
              if (isSupabaseEnvConfigured()) {
                await refreshFromSupabase(true);
              } else if (localServerActiveRef.current) {
                if (user?.role === 'super_admin') {
                  const localUsers = await listLocalServerUsers();
                  setUsers(localUsers);
                } else {
                  setUsers([]);
                }
              }
            }}
            localServerActive={localServerActive}
            localAuthRequired={localAuthRequired}
            onAuthUserChange={handleAuthUserChange}
            onTranslationsUpdated={handleTranslationsUpdated}
            onLocalAuthSuccess={async () => {
              setLocalAuthRequired(false);
              const outbox = await loadOutbox();
              if (outbox.length > 0 || !isSupabaseEnvConfigured()) {
                await runSync({
                  restaurants: restaurantsRef.current,
                  categories: categoriesRef.current,
                  menuItems: menuItemsRef.current,
                  users: usersRef.current,
                  updatedAt,
                  baseUpdatedAt,
                });
              } else if (localServerActiveRef.current) {
                await syncWithServer(
                  {
                    restaurants: restaurantsRef.current,
                    categories: categoriesRef.current,
                    menuItems: menuItemsRef.current,
                    users: usersRef.current,
                    updatedAt,
                    baseUpdatedAt,
                  },
                  true,
                  { pushOnlyToLocal: true, actor: currentProUserRef.current }
                );
              }
            }}
          />
        </Suspense>
      )}

      <Footer
        loungeTheme={isCustomerLoungeTheme}
        restaurant={displayedCustomerRestaurant}
        onNavigateView={handleNavigateView}
      />

      {/* Compact Floating Cart Button on Customer View */}
      {activeView === 'customer' &&
        !activeTrackingOrder &&
        activeRestaurant &&
        activeRestaurant.isActive && (
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          style={
            isCustomerLoungeTheme
              ? undefined
              : { backgroundColor: activeRestaurant.primaryColor || '#DC2626' }
          }
          className={
            isCustomerLoungeTheme
              ? 'fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] end-4 z-40 inline-flex items-center gap-2.5 min-h-[48px] px-4 rounded-xl bg-[#263D35] hover:bg-[#1D3029] border border-[#71877D]/60 text-[#F0E5D0] shadow-2xl transition cursor-pointer print:hidden'
              : 'fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] end-4 z-40 inline-flex items-center gap-2.5 min-h-[48px] px-4 rounded-xl text-white shadow-2xl hover:brightness-110 transition cursor-pointer print:hidden'
          }
        >
          <ShoppingBag className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="text-sm font-semibold whitespace-nowrap">
            {t.cart.buttonLabel}
            {cartCount > 0 ? ` (${cartCount})` : ''}
          </span>
          {cartCount > 0 && (
            <span
              dir="ltr"
              className={`font-mono text-xs px-2 py-0.5 rounded-md tabular-nums ${
                isCustomerLoungeTheme ? 'bg-[#D6C5A2]/25 text-[#F0E5D0]' : 'bg-black/30'
              }`}
            >
              {formatFC(cartTotalFC)}
            </span>
          )}
        </button>
      )}

      <Suspense fallback={null}>
        {selectedDish && activeRestaurant && (
          <DishDetailModal
            dish={selectedDish}
            restaurant={activeRestaurant}
            categories={restaurantCategories}
            onClose={() => setSelectedDish(null)}
          />
        )}

        {cartOpen && activeRestaurant && (
          <CartDrawer
            restaurant={activeRestaurant}
            isOpen={cartOpen}
            onClose={() => setCartOpen(false)}
            onOrderPlaced={
              isOrderMessagingEnabled(activeRestaurant) ? handleOpenOrderTracking : undefined
            }
          />
        )}

        {qrRestaurant && (
          <QRCodeModal
            restaurant={qrRestaurant}
            canConfigure={activeView === 'pro' && Boolean(currentProUser)}
            onClose={handleCloseQr}
          />
        )}
      </Suspense>

      <OfflineIndicator
        syncStatus={syncStatus}
        pendingCount={pendingCount}
        localServerActive={localServerActive}
        allowLocalOverwrite={activeView === 'pro' && canPushServerSync(currentProUser)}
        autoRetrying={Boolean(autoRetryAt && !retryStoppedPermanent && syncStatus !== 'offline')}
        conflictItems={conflictDetails}
        lastSyncedAt={lastSyncedAt}
        loungeTheme={isCustomerLoungeTheme}
        onSyncNow={() => {
          setRetryStoppedPermanent(false);
          setAutoRetryAt(null);
          void runSync({
            restaurants,
            categories,
            menuItems,
            users,
            updatedAt,
            baseUpdatedAt,
          });
        }}
        onResolveConflict={handleResolveConflict}
      />
      <ToastContainer />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LanguageProvider>
        <ToastProvider>
          <CartProvider>
            <SmartMenuShell />
          </CartProvider>
        </ToastProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
