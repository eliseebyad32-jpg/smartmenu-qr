import {
  INITIAL_CATEGORIES,
  INITIAL_MENU_ITEMS,
  INITIAL_RESTAURANTS,
} from '../data/seedData';
import { Category, MenuItem, PlatformUser, Restaurant } from '../types/menu';

const DB_NAME = 'smartmenu_qr_offline_db';
const DB_VERSION = 4;
const STORE_NAME = 'platform_state';
const VENUE_STORE = 'venue_catalogs';
const OUTBOX_STORE = 'sync_outbox';
const RECORD_KEY = 'catalog_v2';
const LS_FALLBACK_KEY = 'smartmenu_qr_catalog_v2';
const LS_VENUE_PREFIX = 'smartmenu_qr_venue_v1:';
const LS_OUTBOX_KEY = 'smartmenu_qr_outbox_v1';
const LS_LAST_SYNC_KEY = 'smartmenu_qr_last_synced_at_v1';

export type SyncEntityType = 'restaurant' | 'category' | 'menu_item';
export type SyncOperation = 'upsert' | 'delete' | 'toggle_availability' | 'toggle_status';

export interface MutationAuthor {
  userId: string;
  role: 'super_admin' | 'restaurateur';
  restaurantId: string | null;
}

export interface PlatformState {
  restaurants: Restaurant[];
  categories: Category[];
  menuItems: MenuItem[];
  users: PlatformUser[];
  updatedAt: string;
  baseUpdatedAt?: string;
}

export interface VenueCatalogSnapshot {
  slug: string;
  restaurant: Restaurant;
  categories: Category[];
  menuItems: MenuItem[];
  updatedAt: string;
  baseUpdatedAt?: string;
}

export interface PendingSyncMutation {
  id: string;
  action: string;
  entityType?: SyncEntityType;
  entityId?: string;
  operation?: SyncOperation;
  isNew?: boolean;
  payload?: unknown;
  createdAt: string;
  baseUpdatedAt: string;
  authorUserId?: string;
  authorRole?: 'super_admin' | 'restaurateur';
  authorRestaurantId?: string | null;
  retryCount?: number;
  lastAttemptAt?: string;
  nextRetryAt?: string;
  lastError?: string;
}

const DEFAULT_STATE: PlatformState = {
  restaurants: INITIAL_RESTAURANTS,
  categories: INITIAL_CATEGORIES,
  menuItems: INITIAL_MENU_ITEMS,
  users: [],
  updatedAt: new Date().toISOString(),
  baseUpdatedAt: new Date().toISOString(),
};

function normalizeVenueSlug(slug: string): string {
  return slug.trim().toLowerCase();
}

export function getVenueLocalStorageKey(slug: string): string {
  return `${LS_VENUE_PREFIX}${normalizeVenueSlug(slug)}`;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(VENUE_STORE)) {
        db.createObjectStore(VENUE_STORE, { keyPath: 'slug' });
      }
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        db.createObjectStore(OUTBOX_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB error'));
  });
}

const LEGACY_SHARED_IMAGES = new Set([
  '/src/assets/images/hero_smash_burger_1794942899291.jpg',
  '/src/assets/images/cat_smash_burgers_1794942900172.jpg',
  '/src/assets/images/cat_chicken_burgers_1794942900217.jpg',
  '/src/assets/images/cat_pork_ribs_1794942900135.jpg',
  '/src/assets/images/cat_chicken_wings_1794942900800.jpg',
  '/src/assets/images/cat_sides_1794942900967.jpg',
  '/src/assets/images/cat_salads_1794942901254.jpg',
  '/src/assets/images/cat_desserts_1794942901404.jpg',
  '/src/assets/images/cat_milkshakes_1794942901787.jpg',
  '/src/assets/images/cat_drinks_1794942902601.jpg',
]);

const SEED_ITEM_IMAGE_BY_ID = new Map(INITIAL_MENU_ITEMS.map((item) => [item.id, item.image]));
const SEED_RESTAURANT_HERO_BY_ID = new Map(
  INITIAL_RESTAURANTS.map((rest) => [rest.id, rest.heroImage])
);

function hasLegacyCachedUsers(rawUsers: unknown): boolean {
  return Array.isArray(rawUsers) && rawUsers.length > 0;
}

function normalizeRestaurantRecord(r: Restaurant): Restaurant {
  const seedHero = SEED_RESTAURANT_HERO_BY_ID.get(r.id);
  const heroImage = seedHero && LEGACY_SHARED_IMAGES.has(r.heroImage) ? seedHero : r.heroImage;
  return {
    ...r,
    heroImage,
    primaryColor: r.primaryColor || '#DC2626',
    secondaryColor: r.secondaryColor || '#F97316',
  };
}

function normalizeMenuItemRecord(item: MenuItem): MenuItem {
  const seedImage = SEED_ITEM_IMAGE_BY_ID.get(item.id);
  if (seedImage && LEGACY_SHARED_IMAGES.has(item.image)) {
    return { ...item, image: seedImage };
  }
  return item;
}

function normalizeState(
  raw: Partial<PlatformState> | undefined
): PlatformState | null {
  if (!raw || !Array.isArray(raw.restaurants) || !Array.isArray(raw.menuItems)) {
    return null;
  }
  const now = new Date().toISOString();

  return {
    restaurants: raw.restaurants.map(normalizeRestaurantRecord),
    categories:
      Array.isArray(raw.categories) && raw.categories.length > 0
        ? raw.categories
        : INITIAL_CATEGORIES,
    menuItems: raw.menuItems.map(normalizeMenuItemRecord),
    // Never store or read user profiles from public browser caches
    users: [],
    updatedAt: raw.updatedAt || now,
    baseUpdatedAt: raw.baseUpdatedAt || raw.updatedAt || now,
  };
}

function buildVenueSnapshotFromCatalog(
  restaurant: Restaurant,
  categories: Category[],
  menuItems: MenuItem[],
  updatedAt: string,
  baseUpdatedAt?: string
): VenueCatalogSnapshot {
  const normalizedRest = normalizeRestaurantRecord(restaurant);
  const slug = normalizeVenueSlug(normalizedRest.slug || normalizedRest.id);
  const scopedItems = menuItems
    .filter((item) => item.restaurantId === normalizedRest.id)
    .map(normalizeMenuItemRecord);
  const scopedCatIds = new Set(scopedItems.map((i) => i.categoryId));
  const scopedCategories = categories.filter(
    (cat) =>
      cat.restaurantId === normalizedRest.id ||
      (!cat.restaurantId && scopedCatIds.has(cat.id))
  );
  return {
    slug,
    restaurant: normalizedRest,
    categories: scopedCategories,
    menuItems: scopedItems,
    updatedAt,
    baseUpdatedAt: baseUpdatedAt || updatedAt,
  };
}

function normalizeVenueSnapshot(
  raw: Partial<VenueCatalogSnapshot> | undefined
): VenueCatalogSnapshot | null {
  if (
    !raw ||
    !raw.restaurant ||
    !raw.restaurant.id ||
    !raw.restaurant.slug ||
    !Array.isArray(raw.categories) ||
    !Array.isArray(raw.menuItems)
  ) {
    return null;
  }
  const now = new Date().toISOString();
  return buildVenueSnapshotFromCatalog(
    raw.restaurant,
    raw.categories,
    raw.menuItems,
    raw.updatedAt || now,
    raw.baseUpdatedAt || raw.updatedAt || now
  );
}

export function getLastSyncedAt(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(LS_LAST_SYNC_KEY);
  } catch {
    return null;
  }
}

export function setLastSyncedAt(iso: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LS_LAST_SYNC_KEY, iso);
  } catch {
    // Ignore
  }
}

export function loadVenueSnapshotSync(slug: string): VenueCatalogSnapshot | null {
  if (typeof window === 'undefined' || !slug) return null;
  const cleanSlug = normalizeVenueSlug(slug);
  if (!cleanSlug) return null;
  try {
    const raw = window.localStorage.getItem(getVenueLocalStorageKey(cleanSlug));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VenueCatalogSnapshot>;
      const normalized = normalizeVenueSnapshot(parsed);
      if (normalized && normalizeVenueSlug(normalized.restaurant.slug) === cleanSlug) {
        return normalized;
      }
    }
  } catch {
    // Ignore storage read failure
  }

  // Safe migration bridge: check legacy catalog snapshot ONLY if it already contains this exact slug
  const legacy = loadCachedSnapshotSync(false);
  if (legacy) {
    const matched = legacy.restaurants.find((r) => normalizeVenueSlug(r.slug) === cleanSlug);
    if (matched) {
      return buildVenueSnapshotFromCatalog(
        matched,
        legacy.categories,
        legacy.menuItems,
        legacy.updatedAt,
        legacy.baseUpdatedAt
      );
    }
  }
  return null;
}

export async function loadVenueState(slug: string): Promise<VenueCatalogSnapshot | null> {
  const cleanSlug = normalizeVenueSlug(slug);
  if (!cleanSlug) return null;

  try {
    const db = await openDatabase();
    const record = await new Promise<Partial<VenueCatalogSnapshot> | undefined>((resolve, reject) => {
      const tx = db.transaction(VENUE_STORE, 'readonly');
      const store = tx.objectStore(VENUE_STORE);
      const req = store.get(cleanSlug);
      req.onsuccess = () => resolve(req.result as Partial<VenueCatalogSnapshot> | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const normalized = normalizeVenueSnapshot(record);
    if (normalized && normalizeVenueSlug(normalized.restaurant.slug) === cleanSlug) {
      try {
        window.localStorage.setItem(getVenueLocalStorageKey(cleanSlug), JSON.stringify(normalized));
      } catch {
        // Ignore storage quota error
      }
      return normalized;
    }
  } catch {
    // Fallback to localStorage below
  }

  const syncFallback = loadVenueSnapshotSync(cleanSlug);
  if (syncFallback) {
    return syncFallback;
  }

  // Last non-destructive bridge: check full IndexedDB platform_state ONLY for this exact slug
  try {
    const full = await loadPlatformState(false);
    const matched = full.restaurants.find((r) => normalizeVenueSlug(r.slug) === cleanSlug);
    if (matched) {
      const migrated = buildVenueSnapshotFromCatalog(
        matched,
        full.categories,
        full.menuItems,
        full.updatedAt,
        full.baseUpdatedAt
      );
      await saveVenueState(migrated);
      return migrated;
    }
  } catch {
    // Ignore
  }

  return null;
}

export async function saveVenueState(
  venue: Omit<VenueCatalogSnapshot, 'slug'> & { slug?: string }
): Promise<VenueCatalogSnapshot> {
  const now = venue.updatedAt || new Date().toISOString();
  const normalized = buildVenueSnapshotFromCatalog(
    venue.restaurant,
    venue.categories,
    venue.menuItems,
    now,
    venue.baseUpdatedAt || now
  );

  try {
    window.localStorage.setItem(getVenueLocalStorageKey(normalized.slug), JSON.stringify(normalized));
  } catch {
    // Ignore storage quota restrictions
  }

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(VENUE_STORE, 'readwrite');
      const store = tx.objectStore(VENUE_STORE);
      const req = store.put(normalized);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    db.close();
  } catch {
    // localStorage already persisted
  }

  return normalized;
}

export async function deleteVenueState(slug: string): Promise<void> {
  const cleanSlug = normalizeVenueSlug(slug);
  if (!cleanSlug) return;
  try {
    window.localStorage.removeItem(getVenueLocalStorageKey(cleanSlug));
  } catch {
    // Ignore
  }
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(VENUE_STORE, 'readwrite');
      const store = tx.objectStore(VENUE_STORE);
      const req = store.delete(cleanSlug);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

export function loadCachedSnapshotSync(_allowSeedUsers = false): PlatformState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlatformState>;
    const normalized = normalizeState(parsed);
    if (normalized && hasLegacyCachedUsers(parsed.users)) {
      window.localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(normalized));
    }
    return normalized;
  } catch {
    return null;
  }
}

export async function loadPlatformState(allowSeedFallback = true): Promise<PlatformState> {
  try {
    const db = await openDatabase();
    const record = await new Promise<Partial<PlatformState> | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(RECORD_KEY);
      req.onsuccess = () => resolve(req.result as Partial<PlatformState> | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const normalized = normalizeState(record);
    if (normalized) {
      if (hasLegacyCachedUsers(record?.users)) {
        await savePlatformState(normalized);
      } else {
        // Ensure public localStorage fallback never retains user profiles
        try {
          const lsRaw = window.localStorage.getItem(LS_FALLBACK_KEY);
          if (lsRaw) {
            const lsParsed = JSON.parse(lsRaw) as Partial<PlatformState>;
            if (hasLegacyCachedUsers(lsParsed.users)) {
              const lsNormalized = normalizeState(lsParsed);
              if (lsNormalized) {
                window.localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(lsNormalized));
              }
            }
          }
        } catch {
          // Ignore localStorage fallback read/parse error
        }
      }
      return normalized;
    }
  } catch {
    // Fallback to localStorage below
  }

  try {
    const raw = window.localStorage.getItem(LS_FALLBACK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PlatformState>;
      const normalized = normalizeState(parsed);
      if (normalized) {
        if (hasLegacyCachedUsers(parsed.users)) {
          await savePlatformState(normalized);
        }
        return normalized;
      }
    }
  } catch {
    // Use seed defaults
  }

  if (!allowSeedFallback) {
    return {
      restaurants: [],
      categories: [],
      menuItems: [],
      users: [],
      updatedAt: new Date().toISOString(),
      baseUpdatedAt: new Date().toISOString(),
    };
  }

  await savePlatformState(DEFAULT_STATE);
  return DEFAULT_STATE;
}

export async function savePlatformState(state: PlatformState): Promise<PlatformState> {
  const now = state.updatedAt || new Date().toISOString();
  const baseUpdatedAt = state.baseUpdatedAt || now;
  const payload: PlatformState = {
    restaurants: state.restaurants,
    categories: state.categories,
    menuItems: state.menuItems,
    // Never write user profiles to localStorage or IndexedDB public catalog cache
    users: [],
    updatedAt: now,
    baseUpdatedAt,
  };

  try {
    window.localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota issues on fallback
  }

  // Keep per-restaurant isolated snapshots synchronized so direct QR scans hydrate synchronously
  const venueSnapshots = payload.restaurants.map((rest) =>
    buildVenueSnapshotFromCatalog(rest, payload.categories, payload.menuItems, now, baseUpdatedAt)
  );
  for (const snap of venueSnapshots) {
    try {
      window.localStorage.setItem(getVenueLocalStorageKey(snap.slug), JSON.stringify(snap));
    } catch {
      // Ignore storage quota issues per-venue
    }
  }

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, VENUE_STORE], 'readwrite');
      tx.objectStore(STORE_NAME).put(payload, RECORD_KEY);
      const venueStore = tx.objectStore(VENUE_STORE);
      for (const snap of venueSnapshots) {
        venueStore.put(snap);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // localStorage already persisted
  }

  return payload;
}

async function persistOutboxList(next: PendingSyncMutation[]): Promise<void> {
  try {
    window.localStorage.setItem(LS_OUTBOX_KEY, JSON.stringify(next));
  } catch {
    // Ignore fallback error
  }

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readwrite');
      const store = tx.objectStore(OUTBOX_STORE);
      store.clear();
      for (const item of next) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Fallback saved
  }
}

export async function loadOutbox(): Promise<PendingSyncMutation[]> {
  try {
    const db = await openDatabase();
    const items = await new Promise<PendingSyncMutation[]>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readonly');
      const store = tx.objectStore(OUTBOX_STORE);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as PendingSyncMutation[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    try {
      const raw = window.localStorage.getItem(LS_OUTBOX_KEY);
      return raw ? (JSON.parse(raw) as PendingSyncMutation[]) : [];
    } catch {
      return [];
    }
  }
}

export function computeRetryDelayMs(retryCount: number): number {
  const cappedExponent = Math.min(Math.max(0, retryCount - 1), 4);
  const baseMs = 5_000 * Math.pow(3, cappedExponent); // 5s, 15s, 45s, 135s, 405s
  return Math.min(300_000, baseMs);
}

function getReplayPhaseOrder(mut: PendingSyncMutation): number {
  if (mut.operation === 'delete') {
    if (mut.entityType === 'menu_item') return 40;
    if (mut.entityType === 'category') return 50;
    if (mut.entityType === 'restaurant') return 60;
    return 70;
  }
  if (mut.entityType === 'restaurant') return 10;
  if (mut.entityType === 'category') return 20;
  if (mut.entityType === 'menu_item') return 30;
  return 35;
}

export function sortOutboxForReplay(mutations: PendingSyncMutation[]): PendingSyncMutation[] {
  return [...mutations].sort((a, b) => {
    const phaseDiff = getReplayPhaseOrder(a) - getReplayPhaseOrder(b);
    if (phaseDiff !== 0) return phaseDiff;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export async function enqueueOutboxMutation(
  action: string,
  baseUpdatedAt: string,
  details?: {
    entityType: SyncEntityType;
    entityId: string;
    operation: SyncOperation;
    isNew?: boolean;
    payload?: unknown;
  },
  author?: MutationAuthor | null
): Promise<PendingSyncMutation[]> {
  const current = await loadOutbox();
  const authorMeta = author
    ? {
        authorUserId: author.userId,
        authorRole: author.role,
        authorRestaurantId: author.restaurantId ?? null,
      }
    : {};

  if (details) {
    const existingIdx = current.findIndex(
      (m) =>
        m.entityType === details.entityType &&
        m.entityId === details.entityId &&
        (!m.authorUserId || !author?.userId || m.authorUserId === author.userId)
    );
    const existing = existingIdx >= 0 ? current[existingIdx] : undefined;

    // If created offline and then deleted before ever reaching cloud, cancel out completely
    if (existing?.isNew && details.operation === 'delete') {
      const pruned = current.filter((_, idx) => idx !== existingIdx);
      await persistOutboxList(pruned);
      return pruned;
    }

    const preserveUpsertOverToggle =
      existing?.operation === 'upsert' &&
      (details.operation === 'toggle_availability' || details.operation === 'toggle_status') &&
      Boolean(existing.payload);

    const mergedOperation: SyncOperation = preserveUpsertOverToggle
      ? 'upsert'
      : details.operation;

    const mergedPayload =
      preserveUpsertOverToggle && existing?.payload && details.payload
        ? {
            ...(existing.payload as Record<string, unknown>),
            ...(details.payload as Record<string, unknown>),
          }
        : details.payload;

    const authorSuffix = author?.userId ? `-${author.userId}` : '';
    const merged: PendingSyncMutation = {
      id: existing?.id ?? `mut-${details.entityType}-${details.entityId}${authorSuffix}`,
      action,
      entityType: details.entityType,
      entityId: details.entityId,
      operation: mergedOperation,
      isNew: Boolean(existing?.isNew || details.isNew),
      payload: mergedPayload,
      createdAt: new Date().toISOString(),
      baseUpdatedAt: existing?.baseUpdatedAt || baseUpdatedAt,
      ...authorMeta,
      retryCount: 0,
      lastAttemptAt: undefined,
      nextRetryAt: undefined,
      lastError: undefined,
    };

    const next =
      existingIdx >= 0
        ? current.map((item, idx) => (idx === existingIdx ? merged : item))
        : [...current, merged];
    await persistOutboxList(next);
    return next;
  }

  const mutation: PendingSyncMutation = {
    id: `mut-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    action,
    createdAt: new Date().toISOString(),
    baseUpdatedAt,
    ...authorMeta,
    retryCount: 0,
  };
  const next = [...current, mutation];
  await persistOutboxList(next);
  return next;
}

export async function recordOutboxMutationFailure(
  mutationId: string,
  errorMessage: string,
  retryable = true
): Promise<PendingSyncMutation[]> {
  const current = await loadOutbox();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const next = current.map((entry) => {
    if (entry.id !== mutationId) return entry;
    const nextCount = (entry.retryCount ?? 0) + 1;
    const delayMs = computeRetryDelayMs(nextCount);
    return {
      ...entry,
      retryCount: nextCount,
      lastAttemptAt: nowIso,
      nextRetryAt: retryable ? new Date(nowMs + delayMs).toISOString() : undefined,
      lastError: errorMessage,
    };
  });
  await persistOutboxList(next);
  return next;
}

export async function replaceOutbox(mutations: PendingSyncMutation[]): Promise<PendingSyncMutation[]> {
  await persistOutboxList(mutations);
  return mutations;
}

export async function clearOutbox(): Promise<void> {
  try {
    window.localStorage.removeItem(LS_OUTBOX_KEY);
  } catch {
    // Ignore
  }
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readwrite');
      const store = tx.objectStore(OUTBOX_STORE);
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

export async function resetPlatformState(): Promise<PlatformState> {
  const now = new Date().toISOString();
  const fresh: PlatformState = {
    restaurants: INITIAL_RESTAURANTS,
    categories: INITIAL_CATEGORIES,
    menuItems: INITIAL_MENU_ITEMS,
    users: [],
    updatedAt: now,
    baseUpdatedAt: now,
  };
  await clearOutbox();
  await savePlatformState(fresh);
  return fresh;
}
