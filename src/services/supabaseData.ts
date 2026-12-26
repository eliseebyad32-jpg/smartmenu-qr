import {
  Category,
  CustomerOrderTracking,
  MenuItem,
  OrderStatus,
  PlatformUser,
  Restaurant,
  RestaurantOrder,
  RestaurantOrderLine,
  UserRole,
} from '../types/menu';
import {
  clearRenewableRefreshToken,
  readRenewableRefreshToken,
  saveRenewableRefreshToken,
  withCrossTabSessionLock,
} from './secureSessionStore';
import {
  createEphemeralSupabaseClient,
  getSupabaseClient,
  getSupabasePublicConfig,
} from './supabaseClient';

export const RESTAURANT_ASSETS_BUCKET = 'restaurant-assets';

const REFRESH_LOCK_NAME = 'smartmenu_qr_refresh_rpc_v1';

// Custom PostgreSQL access token kept strictly in JS memory (never localStorage/sessionStorage)
let memorySupabaseSessionToken: string | null = null;
let lastValidatedSupabaseUser: PlatformUser | null = null;
let sessionEpoch = 0;
let inFlightSupabaseRestore: Promise<PlatformUser | null> | null = null;

function bumpSessionEpoch(): number {
  sessionEpoch += 1;
  inFlightSupabaseRestore = null;
  return sessionEpoch;
}

function isTransientAuthNetworkError(err: { message?: string; status?: number; name?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.name === 'AbortError') return true;
  if (err.status && (err.status === 0 || err.status >= 502)) return true;
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('abort') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504')
  );
}

export function getSupabaseAppSessionToken(): string | null {
  return memorySupabaseSessionToken;
}

export function clearSupabaseAppSessionToken(): void {
  bumpSessionEpoch();
  memorySupabaseSessionToken = null;
  lastValidatedSupabaseUser = null;
}

export async function hasSupabaseAuthSession(): Promise<boolean> {
  const supabase = getSupabaseClient();
  if (!supabase) return false;
  try {
    const { data } = await supabase.auth.getSession();
    return Boolean(data.session?.access_token);
  } catch {
    return false;
  }
}

function isRpcMissingError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = String(err.message || '');
  return err.code === 'PGRST202' || err.code === '42883' || msg.includes('Could not find the function');
}

function toSupabaseError(
  err:
    | { code?: string; message?: string; hint?: string; details?: string }
    | Error
    | null
    | undefined,
  fallbackMessage: string
): Error {
  if (err instanceof Error) return err;
  const message = String(err?.message || '').trim() || fallbackMessage;
  const wrapped = new Error(message) as Error & { code?: string };
  if (err?.code) wrapped.code = err.code;
  return wrapped;
}

interface DbRestaurantRow {
  id: string;
  slug: string;
  name: string;
  city: string;
  country_fr: string;
  country_en: string;
  address_fr: string;
  address_en: string;
  hours_fr: string;
  hours_en: string;
  phone: string;
  tagline_fr: string;
  tagline_en: string;
  description_fr: string;
  description_en: string;
  demo_disclaimer_fr: string;
  demo_disclaimer_en: string;
  hero_image: string;
  logo_url: string | null;
  primary_color: string;
  secondary_color: string;
  is_active: boolean;
  is_demo: boolean;
  owner_id: string | null;
  updated_at?: string;
}

interface DbProfileRow {
  id: string;
  username?: string | null;
  full_name: string;
  email: string;
  role: UserRole;
  restaurant_id: string | null;
  is_active: boolean;
}

interface DbCategoryRow {
  id: string;
  restaurant_id: string | null;
  name_fr: string;
  name_en: string;
  description_fr: string;
  description_en: string;
  sort_order: number;
}

interface DbMenuItemRow {
  id: string;
  restaurant_id: string;
  category_id: string;
  name_fr: string;
  name_en: string;
  description_fr: string;
  description_en: string;
  ingredients_fr: string;
  ingredients_en: string;
  price_fc: number | string;
  image_url: string;
  is_available: boolean;
  is_popular: boolean;
  is_specialty: boolean;
  spice_level: number;
  prep_minutes: number;
  updated_at?: string;
}

function mapRowToRestaurant(row: DbRestaurantRow): Restaurant {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    city: row.city,
    country: { fr: row.country_fr || 'RDC', en: row.country_en || 'DRC' },
    address: { fr: row.address_fr || '', en: row.address_en || '' },
    hours: { fr: row.hours_fr || '', en: row.hours_en || '' },
    phone: row.phone || '',
    tagline: { fr: row.tagline_fr || '', en: row.tagline_en || '' },
    description: { fr: row.description_fr || '', en: row.description_en || '' },
    demoDisclaimer: {
      fr: row.demo_disclaimer_fr || '',
      en: row.demo_disclaimer_en || '',
    },
    heroImage: row.hero_image || '',
    logoUrl: row.logo_url || '',
    primaryColor: row.primary_color || '#DC2626',
    secondaryColor: row.secondary_color || '#F97316',
    isActive: row.is_active,
    ownerId: row.owner_id || '',
    isDemo: row.is_demo,
    updatedAt: row.updated_at,
  };
}

function isUuid(val: string | undefined | null): boolean {
  if (!val) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(val);
}

function mapRestaurantToRow(
  rest: Restaurant
): Omit<DbRestaurantRow, 'owner_id'> & { owner_id?: string | null } {
  const row: Omit<DbRestaurantRow, 'owner_id'> & { owner_id?: string | null } = {
    id: rest.id,
    slug: rest.slug,
    name: rest.name,
    city: rest.city,
    country_fr: rest.country.fr,
    country_en: rest.country.en,
    address_fr: rest.address.fr,
    address_en: rest.address.en,
    hours_fr: rest.hours.fr,
    hours_en: rest.hours.en,
    phone: rest.phone,
    tagline_fr: rest.tagline.fr,
    tagline_en: rest.tagline.en,
    description_fr: rest.description.fr,
    description_en: rest.description.en,
    demo_disclaimer_fr: rest.demoDisclaimer.fr,
    demo_disclaimer_en: rest.demoDisclaimer.en,
    hero_image: rest.heroImage || '',
    logo_url: rest.logoUrl || '',
    primary_color: rest.primaryColor || '#DC2626',
    secondary_color: rest.secondaryColor || '#F97316',
    is_active: rest.isActive,
    is_demo: rest.isDemo,
  };
  if (isUuid(rest.ownerId)) {
    row.owner_id = rest.ownerId;
  }
  return row;
}

function mapRowToCategory(row: DbCategoryRow): Category {
  return {
    id: row.id,
    restaurantId: row.restaurant_id ?? undefined,
    name: { fr: row.name_fr, en: row.name_en },
    description: { fr: row.description_fr || '', en: row.description_en || '' },
    order: row.sort_order ?? 10,
  };
}

function mapRowToMenuItem(row: DbMenuItemRow): MenuItem {
  const spice = Math.min(3, Math.max(0, Number(row.spice_level) || 0)) as 0 | 1 | 2 | 3;
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    categoryId: row.category_id,
    name: { fr: row.name_fr, en: row.name_en },
    description: { fr: row.description_fr, en: row.description_en },
    ingredients: { fr: row.ingredients_fr || '', en: row.ingredients_en || '' },
    priceFC: Number(row.price_fc) || 0,
    image: row.image_url || '',
    isAvailable: row.is_available,
    isPopular: row.is_popular,
    isSpecialty: row.is_specialty,
    spiceLevel: spice,
    prepMinutes: Number(row.prep_minutes) || 12,
    updatedAt: row.updated_at,
  };
}

function mapProfileToPlatformUser(row: DbProfileRow): PlatformUser {
  const rawRole = String(row.role ?? '')
    .trim()
    .toLowerCase();
  const normalizedRole: UserRole =
    rawRole === 'super_admin'
      ? 'super_admin'
      : rawRole === 'serveur'
        ? 'serveur'
        : 'restaurateur';

  const isActive =
    typeof row.is_active === 'boolean'
      ? row.is_active
      : String(row.is_active).trim().toLowerCase() === 'true';

  const username = (row.username || row.email || '').trim();
  const email = (row.email || '').trim();

  return {
    id: row.id,
    username,
    name: (row.full_name || username || email).trim(),
    ...(email ? { email } : {}),
    role: normalizedRole,
    assignedRestaurantId: row.restaurant_id ?? null,
    isActive,
  };
}

export interface SupabaseCatalogResult {
  restaurants: Restaurant[];
  categories: Category[];
  menuItems: MenuItem[];
  users?: PlatformUser[];
}

const RESTAURANT_COLUMNS =
  'id,slug,name,city,country_fr,country_en,address_fr,address_en,hours_fr,hours_en,phone,tagline_fr,tagline_en,description_fr,description_en,demo_disclaimer_fr,demo_disclaimer_en,hero_image,logo_url,primary_color,secondary_color,is_active,is_demo,owner_id,updated_at';
const CATEGORY_COLUMNS =
  'id,restaurant_id,name_fr,name_en,description_fr,description_en,sort_order';
const MENU_ITEM_COLUMNS =
  'id,restaurant_id,category_id,name_fr,name_en,description_fr,description_en,ingredients_fr,ingredients_en,price_fc,image_url,is_available,is_popular,is_specialty,spice_level,prep_minutes,updated_at';

const CATALOG_CACHE_TTL_MS = 10_000;
let inFlightCatalogFetch: Promise<SupabaseCatalogResult> | null = null;
let lastCatalogCache: { result: SupabaseCatalogResult; timestamp: number } | null = null;

export function invalidateSupabaseCatalogCache(): void {
  lastCatalogCache = null;
}

export async function fetchSupabaseCatalog(force = false): Promise<SupabaseCatalogResult> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase client is not configured');
  }

  if (
    !force &&
    lastCatalogCache &&
    Date.now() - lastCatalogCache.timestamp < CATALOG_CACHE_TTL_MS
  ) {
    return lastCatalogCache.result;
  }

  if (!force && inFlightCatalogFetch) {
    return inFlightCatalogFetch;
  }

  inFlightCatalogFetch = (async () => {
    const [restRes, catRes, itemRes, sessionRes] = await Promise.all([
      supabase
        .from('restaurants')
        .select(RESTAURANT_COLUMNS)
        .order('created_at', { ascending: true }),
      supabase
        .from('categories')
        .select(CATEGORY_COLUMNS)
        .order('sort_order', { ascending: true })
        .limit(1000),
      supabase
        .from('menu_items')
        .select(MENU_ITEM_COLUMNS)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .limit(1000),
      supabase.auth.getSession(),
    ]);

    if (restRes.error) throw restRes.error;
    if (catRes.error) throw catRes.error;
    if (itemRes.error) throw itemRes.error;

    let users: PlatformUser[] | undefined;
    if (memorySupabaseSessionToken || sessionRes.data.session?.user) {
      const rpcRes = await supabase.rpc('admin_list_profiles', {
        p_session_token: memorySupabaseSessionToken,
      });
      if (!rpcRes.error && Array.isArray(rpcRes.data)) {
        users = (rpcRes.data as DbProfileRow[]).map(mapProfileToPlatformUser);
      } else if (isRpcMissingError(rpcRes.error) && sessionRes.data.session?.user) {
        const profRes = await supabase
          .from('profiles')
          .select('id,full_name,email,role,restaurant_id,is_active')
          .order('created_at', { ascending: true });
        if (!profRes.error && profRes.data) {
          users = (profRes.data as DbProfileRow[]).map(mapProfileToPlatformUser);
        }
      }
    }

    const result: SupabaseCatalogResult = {
      restaurants: ((restRes.data || []) as DbRestaurantRow[]).map(mapRowToRestaurant),
      categories: ((catRes.data || []) as DbCategoryRow[]).map(mapRowToCategory),
      menuItems: ((itemRes.data || []) as DbMenuItemRow[]).map(mapRowToMenuItem),
      users,
    };

    lastCatalogCache = { result, timestamp: Date.now() };
    return result;
  })().finally(() => {
    inFlightCatalogFetch = null;
  });

  return inFlightCatalogFetch;
}

export async function fetchSupabaseRestaurantCatalogBySlug(
  slug: string
): Promise<SupabaseCatalogResult | null> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase client is not configured');
  }

  const normalizedSlug = slug.trim();
  if (!normalizedSlug) return null;

  // Launch restaurant, categories, and menu_items queries in parallel when id === slug
  // (true for TIPTOP, RocoMamas, Urban Table, and newly created restaurants), eliminating a network RTT.
  const [restRes, optimisticCatRes, optimisticItemRes] = await Promise.all([
    supabase
      .from('restaurants')
      .select(RESTAURANT_COLUMNS)
      .eq('slug', normalizedSlug)
      .maybeSingle(),
    supabase
      .from('categories')
      .select(CATEGORY_COLUMNS)
      .or(`restaurant_id.is.null,restaurant_id.eq.${normalizedSlug}`)
      .order('sort_order', { ascending: true })
      .limit(1000),
    supabase
      .from('menu_items')
      .select(MENU_ITEM_COLUMNS)
      .eq('restaurant_id', normalizedSlug)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .limit(1000),
  ]);

  if (restRes.error) throw restRes.error;
  let restaurantRow = restRes.data as DbRestaurantRow | null;
  if (!restaurantRow && normalizedSlug.toLowerCase() !== normalizedSlug) {
    const escapedSlug = normalizedSlug.toLowerCase().replace(/[\\%_]/g, '\\$&');
    const ciRes = await supabase
      .from('restaurants')
      .select(RESTAURANT_COLUMNS)
      .ilike('slug', escapedSlug)
      .maybeSingle();
    if (ciRes.error) throw ciRes.error;
    restaurantRow = ciRes.data as DbRestaurantRow | null;
  }
  if (!restaurantRow) return null;

  const restaurant = mapRowToRestaurant(restaurantRow);
  let catRes = optimisticCatRes;
  let itemRes = optimisticItemRes;

  if (restaurant.id !== normalizedSlug) {
    [catRes, itemRes] = await Promise.all([
      supabase
        .from('categories')
        .select(CATEGORY_COLUMNS)
        .or(`restaurant_id.is.null,restaurant_id.eq.${restaurant.id}`)
        .order('sort_order', { ascending: true })
        .limit(1000),
      supabase
        .from('menu_items')
        .select(MENU_ITEM_COLUMNS)
        .eq('restaurant_id', restaurant.id)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .limit(1000),
    ]);
  }

  if (catRes.error) throw catRes.error;
  if (itemRes.error) throw itemRes.error;

  return {
    restaurants: [restaurant],
    categories: ((catRes.data || []) as DbCategoryRow[]).map(mapRowToCategory),
    menuItems: ((itemRes.data || []) as DbMenuItemRow[]).map(mapRowToMenuItem),
  };
}

export type AuthFailureReason =
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'profile_missing'
  | 'profile_error'
  | 'id_mismatch'
  | 'inactive'
  | 'locked'
  | 'auth_error';

export interface SupabaseAuthResult {
  user: PlatformUser | null;
  reason?: AuthFailureReason;
  errorDetail?: string;
  retryAfterSeconds?: number;
}

function formatSupabaseError(err: { code?: string; message?: string; hint?: string }): string {
  const parts = [err.code, err.message, err.hint].filter(Boolean);
  return parts.join(' — ');
}

export async function fetchSupabaseBootstrapStatus(): Promise<{
  hasSuperAdmin: boolean;
  rpcReady: boolean;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) return { hasSuperAdmin: false, rpcReady: false };

  const { data, error } = await supabase.rpc('get_auth_bootstrap_status');
  if (error) {
    // If schema.sql hasn't been re-run yet, default safely to login form
    return { hasSuperAdmin: true, rpcReady: false };
  }

  const parsed = data as { has_super_admin?: boolean } | null;
  return {
    hasSuperAdmin: Boolean(parsed?.has_super_admin),
    rpcReady: true,
  };
}

export async function setupSupabaseInitialSuperAdmin(payload: {
  username: string;
  name: string;
  password: string;
  email?: string;
}): Promise<{ ok: boolean; user?: PlatformUser; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured' };
  }

  const { data, error } = await supabase.rpc('setup_initial_super_admin', {
    p_username: payload.username.trim(),
    p_full_name: payload.name.trim(),
    p_password: payload.password,
    p_email: payload.email?.trim() || '',
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  const body = data as {
    ok?: boolean;
    token?: string;
    refresh_token?: string;
    refresh_expires_at?: string;
    user?: DbProfileRow;
  } | null;
  if (!body?.ok || !body.token || !body.user) {
    return { ok: false, error: 'Impossible de créer le compte Super Admin.' };
  }

  const mapped = mapProfileToPlatformUser(body.user);
  bumpSessionEpoch();
  memorySupabaseSessionToken = body.token;
  lastValidatedSupabaseUser = mapped;
  if (body.refresh_token) {
    await withCrossTabSessionLock(REFRESH_LOCK_NAME, () =>
      saveRenewableRefreshToken('supabase', body.refresh_token!, body.refresh_expires_at)
    );
  }
  return { ok: true, user: mapped };
}

async function resolveProfileForAuthUser(authUser: {
  id: string;
  email?: string | null;
}): Promise<SupabaseAuthResult> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { user: null, reason: 'invalid_credentials' };
  }

  const { data: byIdRows, error: byIdError } = await supabase
    .from('profiles')
    .select('id, username, full_name, email, role, restaurant_id, is_active')
    .eq('id', authUser.id)
    .limit(1);

  if (byIdError) {
    // Retry without username column if schema upgrade hasn't been applied yet
    const fallbackRes = await supabase
      .from('profiles')
      .select('id, full_name, email, role, restaurant_id, is_active')
      .eq('id', authUser.id)
      .limit(1);

    if (fallbackRes.error) {
      return {
        user: null,
        reason: 'profile_error',
        errorDetail: formatSupabaseError(fallbackRes.error),
      };
    }

    if (fallbackRes.data && fallbackRes.data.length > 0) {
      const mapped = mapProfileToPlatformUser(fallbackRes.data[0] as DbProfileRow);
      if (!mapped.isActive) return { user: null, reason: 'inactive' };
      return { user: mapped };
    }
  } else if (byIdRows && byIdRows.length > 0) {
    const mapped = mapProfileToPlatformUser(byIdRows[0] as DbProfileRow);
    if (!mapped.isActive) {
      return { user: null, reason: 'inactive' };
    }
    return { user: mapped };
  }

  const normalizedEmail = authUser.email?.trim().toLowerCase();
  if (normalizedEmail) {
    const { data: byEmailRows, error: byEmailError } = await supabase
      .from('profiles')
      .select('id, full_name, email, role, restaurant_id, is_active')
      .ilike('email', normalizedEmail)
      .limit(5);

    if (byEmailError) {
      return {
        user: null,
        reason: 'profile_error',
        errorDetail: formatSupabaseError(byEmailError),
      };
    }

    const emailMatch = (byEmailRows || []).find(
      (row) => String(row.email ?? '').trim().toLowerCase() === normalizedEmail
    ) as DbProfileRow | undefined;

    if (emailMatch) {
      return {
        user: null,
        reason: 'id_mismatch',
        errorDetail: `auth.users.id=${authUser.id} ≠ profiles.id=${emailMatch.id}`,
      };
    }
  }

  return { user: null, reason: 'profile_missing' };
}

export async function restoreSupabaseSession(): Promise<PlatformUser | null> {
  if (inFlightSupabaseRestore) {
    return inFlightSupabaseRestore;
  }

  const startEpoch = sessionEpoch;
  const currentPromise = (async () => {
    const supabase = getSupabaseClient();
    if (!supabase) return null;

    if (memorySupabaseSessionToken) {
      const tokenSnapshot = memorySupabaseSessionToken;
      const { data, error } = await supabase.rpc('get_session_user', {
        p_session_token: tokenSnapshot,
      });
      if (sessionEpoch !== startEpoch) {
        return lastValidatedSupabaseUser;
      }
      if (!error && data) {
        const mapped = mapProfileToPlatformUser(data as DbProfileRow);
        lastValidatedSupabaseUser = mapped;
        return mapped;
      }
      if (error) {
        // Transient network/timeout error: DO NOT fall through and rotate the single-use refresh token.
        return lastValidatedSupabaseUser;
      }
      if (!error && !data && memorySupabaseSessionToken === tokenSnapshot) {
        memorySupabaseSessionToken = null;
        lastValidatedSupabaseUser = null;
      }
    }

    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    if (sessionEpoch !== startEpoch) {
      return lastValidatedSupabaseUser;
    }
    if (!sessionErr && sessionData.session?.user) {
      const resolved = await resolveProfileForAuthUser(sessionData.session.user);
      if (sessionEpoch !== startEpoch) {
        return lastValidatedSupabaseUser;
      }
      if (resolved.user) {
        lastValidatedSupabaseUser = resolved.user;
        return resolved.user;
      }
      if (resolved.reason === 'profile_error') {
        // Transient profile fetch error: keep current state without burning the refresh token.
        return lastValidatedSupabaseUser;
      }
    }

    // Serialize refresh-token reads, RPC rotation, and writes across tabs so two tabs
    // never replay the same single-use refresh token and trigger family revocation.
    return withCrossTabSessionLock(REFRESH_LOCK_NAME, async () => {
      if (sessionEpoch !== startEpoch) {
        return lastValidatedSupabaseUser;
      }
      if (memorySupabaseSessionToken && lastValidatedSupabaseUser) {
        return lastValidatedSupabaseUser;
      }

      const storedRefresh = await readRenewableRefreshToken('supabase');
      if (!storedRefresh || sessionEpoch !== startEpoch) {
        return sessionEpoch !== startEpoch ? lastValidatedSupabaseUser : null;
      }

      try {
        const { data: refreshData, error: refreshError } = await supabase.rpc('refresh_app_session', {
          p_refresh_token: storedRefresh,
        });

        if (refreshError) {
          // Keep refresh token on transient offline/network errors; clear only if RPC explicitly missing.
          if (isRpcMissingError(refreshError) && sessionEpoch === startEpoch) {
            await clearRenewableRefreshToken('supabase');
          }
          return lastValidatedSupabaseUser;
        }

        const res = refreshData as {
          ok?: boolean;
          token?: string;
          refresh_token?: string;
          refresh_expires_at?: string;
          user?: DbProfileRow;
          reason?: string;
        } | null;

        if (res?.ok && res.token && res.user) {
          const mapped = mapProfileToPlatformUser(res.user);
          if (sessionEpoch !== startEpoch) {
            // A fresh login or logout happened while this RPC was in flight; never overwrite it.
            return lastValidatedSupabaseUser;
          }
          if (!mapped.isActive) {
            memorySupabaseSessionToken = null;
            lastValidatedSupabaseUser = null;
            await clearRenewableRefreshToken('supabase');
            return null;
          }
          // Persist rotated refresh token BEFORE releasing the cross-tab lock.
          if (res.refresh_token) {
            await saveRenewableRefreshToken('supabase', res.refresh_token, res.refresh_expires_at);
          }
          memorySupabaseSessionToken = res.token;
          lastValidatedSupabaseUser = mapped;
          return mapped;
        }

        if (
          sessionEpoch === startEpoch &&
          (res?.reason === 'invalid_refresh_token' ||
            res?.reason === 'revoked' ||
            res?.reason === 'expired' ||
            res?.reason === 'inactive')
        ) {
          lastValidatedSupabaseUser = null;
          await clearRenewableRefreshToken('supabase');
        }
        return null;
      } catch {
        // Preserve stored refresh token if device is temporarily offline
        return lastValidatedSupabaseUser;
      }
    });
  })().finally(() => {
    if (inFlightSupabaseRestore === currentPromise) {
      inFlightSupabaseRestore = null;
    }
  });

  inFlightSupabaseRestore = currentPromise;
  return currentPromise;
}

export async function fetchCurrentSupabaseUser(): Promise<PlatformUser | null> {
  return restoreSupabaseSession();
}

export async function signInWithSupabase(
  identifier: string,
  password: string
): Promise<SupabaseAuthResult> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { user: null, reason: 'auth_error', errorDetail: 'Supabase client is not configured' };
  }

  const trimmed = identifier.trim();
  if (!trimmed || !password) {
    return { user: null, reason: 'invalid_credentials' };
  }

  // 1. Primary authentication via Supabase Auth (email + password)
  if (trimmed.includes('@')) {
    let { data, error } = await supabase.auth.signInWithPassword({
      email: trimmed.toLowerCase(),
      password,
    });
    if (error && isTransientAuthNetworkError(error)) {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 250));
      const retryRes = await supabase.auth.signInWithPassword({
        email: trimmed.toLowerCase(),
        password,
      });
      data = retryRes.data;
      error = retryRes.error;
    }

    if (!error && data.user) {
      bumpSessionEpoch();
      memorySupabaseSessionToken = null;
      const resolved = await resolveProfileForAuthUser(data.user);
      if (!resolved.user) {
        await supabase.auth.signOut().catch(() => null);
        return resolved;
      }
      lastValidatedSupabaseUser = resolved.user;
      await withCrossTabSessionLock(REFRESH_LOCK_NAME, () =>
        clearRenewableRefreshToken('supabase')
      );

      if (password.length >= 6) {
        void supabase.rpc('sync_own_app_credential', { p_new_password: password }).then(
          () => null,
          () => null
        );
      }

      return resolved;
    }

    const msgLower = String(error?.message || '').toLowerCase();
    if (msgLower.includes('email not confirmed')) {
      return {
        user: null,
        reason: 'email_not_confirmed',
        errorDetail: error?.message,
      };
    }
    if (msgLower.includes('user is banned') || msgLower.includes('banned')) {
      return {
        user: null,
        reason: 'inactive',
        errorDetail: error?.message,
      };
    }
    if (
      msgLower.includes('too many requests') ||
      msgLower.includes('rate limit') ||
      error?.status === 429
    ) {
      return {
        user: null,
        reason: 'locked',
        errorDetail: error?.message,
      };
    }

    const isInvalidLoginCreds =
      msgLower.includes('invalid login credentials') || error?.status === 400;

    if (!isInvalidLoginCreds && error?.message) {
      return {
        user: null,
        reason: 'auth_error',
        errorDetail: error.message,
      };
    }

    // Legacy fallback: allow un-migrated accounts stored only in app_credentials
    const { data: legacyRpc, error: legacyErr } = await supabase.rpc('login_with_identifier', {
      p_identifier: trimmed,
      p_password: password,
    });

    if (!legacyErr && legacyRpc) {
      const res = legacyRpc as {
        ok?: boolean;
        token?: string;
        refresh_token?: string;
        refresh_expires_at?: string;
        user?: DbProfileRow;
        reason?: string;
        retry_after_seconds?: number;
      };

      if (res.ok && res.token && res.user) {
        const mapped = mapProfileToPlatformUser(res.user);
        if (!mapped.isActive) {
          return { user: null, reason: 'inactive' };
        }
        bumpSessionEpoch();
        memorySupabaseSessionToken = res.token;
        lastValidatedSupabaseUser = mapped;
        await supabase.auth.signOut().catch(() => null);
        if (res.refresh_token) {
          await withCrossTabSessionLock(REFRESH_LOCK_NAME, () =>
            saveRenewableRefreshToken('supabase', res.refresh_token!, res.refresh_expires_at)
          );
        }
        return { user: mapped };
      }

      if (res.reason === 'locked') {
        return {
          user: null,
          reason: 'locked',
          retryAfterSeconds: res.retry_after_seconds,
        };
      }

      if (res.reason === 'inactive') {
        return { user: null, reason: 'inactive' };
      }
    }

    return {
      user: null,
      reason: 'invalid_credentials',
      errorDetail: error?.message,
    };
  }

  // 2. Simple username login (e.g. Super Admin, Restaurateur username, or Serveur username without '@')
  let { data: rpcData, error: rpcError } = await supabase.rpc('login_with_identifier', {
    p_identifier: trimmed,
    p_password: password,
  });
  if (rpcError && isTransientAuthNetworkError(rpcError)) {
    await new Promise((resolve) => globalThis.setTimeout(resolve, 250));
    const retryRes = await supabase.rpc('login_with_identifier', {
      p_identifier: trimmed,
      p_password: password,
    });
    rpcData = retryRes.data;
    rpcError = retryRes.error;
  }

  if (rpcError) {
    return {
      user: null,
      reason: 'auth_error',
      errorDetail: rpcError.message,
    };
  }

  if (rpcData) {
    const res = rpcData as {
      ok?: boolean;
      token?: string;
      refresh_token?: string;
      refresh_expires_at?: string;
      user?: DbProfileRow;
      reason?: string;
      retry_after_seconds?: number;
    };

    if (res.ok && res.token && res.user) {
      const mapped = mapProfileToPlatformUser(res.user);
      if (!mapped.isActive) {
        return { user: null, reason: 'inactive' };
      }
      const loginEpoch = bumpSessionEpoch();
      memorySupabaseSessionToken = res.token;
      lastValidatedSupabaseUser = mapped;
      await supabase.auth.signOut().catch(() => null);
      if (res.refresh_token) {
        await withCrossTabSessionLock(REFRESH_LOCK_NAME, () =>
          saveRenewableRefreshToken('supabase', res.refresh_token!, res.refresh_expires_at)
        );
      }
      if (mapped.email && mapped.email.includes('@')) {
        try {
          const { data: jwtData, error: jwtErr } = await supabase.auth.signInWithPassword({
            email: mapped.email.trim().toLowerCase(),
            password,
          });
          if (sessionEpoch === loginEpoch && (jwtErr || jwtData.user?.id !== mapped.id)) {
            await supabase.auth.signOut().catch(() => null);
          }
        } catch {
          if (sessionEpoch === loginEpoch) {
            await supabase.auth.signOut().catch(() => null);
          }
        }
      }
      return { user: mapped };
    }

    if (res.reason === 'locked') {
      return {
        user: null,
        reason: 'locked',
        retryAfterSeconds: res.retry_after_seconds,
      };
    }

    if (res.reason === 'inactive') {
      return { user: null, reason: 'inactive' };
    }
  }

  return { user: null, reason: 'invalid_credentials' };
}

export async function signOutSupabase(): Promise<void> {
  const supabase = getSupabaseClient();
  const token = memorySupabaseSessionToken;
  bumpSessionEpoch();
  memorySupabaseSessionToken = null;
  lastValidatedSupabaseUser = null;
  const refreshToken = await withCrossTabSessionLock(REFRESH_LOCK_NAME, async () => {
    const existing = await readRenewableRefreshToken('supabase');
    await clearRenewableRefreshToken('supabase');
    return existing;
  });

  if (!supabase) return;
  if (token || refreshToken) {
    try {
      const { error } = await supabase.rpc('logout_session', {
        p_session_token: token ?? '',
        p_refresh_token: refreshToken ?? null,
      });
      if (error && isRpcMissingError(error) && token) {
        await supabase.rpc('logout_session', { p_session_token: token });
      }
    } catch {
      // Ignore logout RPC failure
    }
  }
  await supabase.auth.signOut().catch(() => null);
}

export async function requestSupabasePasswordReset(
  email: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured' };
  }

  const cleanEmail = email.trim();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { ok: false, error: 'Veuillez saisir une adresse e-mail valide.' };
  }

  const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
    redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
  });

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function completeSupabasePasswordRecovery(newPassword: string): Promise<{
  ok: boolean;
  user?: PlatformUser;
  error?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured' };
  }

  const { data, error } = await supabase.auth.updateUser({ password: newPassword });
  if (error || !data.user) {
    return {
      ok: false,
      error: error?.message || 'Impossible de mettre à jour le mot de passe.',
    };
  }

  const resolved = await resolveProfileForAuthUser(data.user);
  if (!resolved.user) {
    return {
      ok: false,
      error: resolved.errorDetail || 'Profil Super Admin introuvable après récupération.',
    };
  }

  try {
    const { error: syncErr } = await supabase.rpc('sync_own_app_credential', {
      p_new_password: newPassword,
    });
    if (syncErr && isRpcMissingError(syncErr) && resolved.user.role === 'super_admin') {
      await supabase.rpc('update_own_credentials', {
        p_username: resolved.user.username || data.user.email || 'admin',
        p_new_password: newPassword,
        p_full_name: resolved.user.name || null,
        p_email: resolved.user.email ? null : data.user.email || null,
        p_session_token: memorySupabaseSessionToken,
      });
    }
  } catch {
    // Auth password already succeeded; ignore optional app_credentials sync warning on legacy DB
  }

  bumpSessionEpoch();
  lastValidatedSupabaseUser = resolved.user;
  return { ok: true, user: resolved.user };
}

export async function updateOwnSupabaseCredentials(payload: {
  username: string;
  email?: string;
  password?: string;
  name?: string;
}): Promise<PlatformUser> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const { data, error } = await supabase.rpc('update_own_credentials', {
    p_username: payload.username.trim(),
    p_new_password: payload.password || null,
    p_full_name: payload.name?.trim() || null,
    p_email: payload.email !== undefined ? payload.email.trim() : null,
    p_session_token: memorySupabaseSessionToken,
  });

  if (error || !data) {
    throw toSupabaseError(error, 'Impossible de mettre à jour les identifiants');
  }

  // Keep linked Supabase Auth password in sync when logged in via Supabase Auth session
  try {
    const { data: sessionRes } = await supabase.auth.getSession();
    if (sessionRes.session?.user && payload.password && payload.password.length >= 6) {
      await supabase.auth.updateUser({ password: payload.password });
    }
  } catch {
    // Custom credentials hash was saved safely; ignore optional Auth sync warnings
  }

  return mapProfileToPlatformUser(data as DbProfileRow);
}

export async function changeOwnSupabasePassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const { data: sessionRes } = await supabase.auth.getSession();
  const authUserEmail = sessionRes.session?.user?.email?.trim();

  if (sessionRes.session?.user && authUserEmail) {
    if (newPassword.length < 6) {
      throw new Error('Le mot de passe doit contenir au moins 6 caractères.');
    }
    const ephemeral = createEphemeralSupabaseClient();
    if (ephemeral) {
      const { error: verifyErr } = await ephemeral.auth.signInWithPassword({
        email: authUserEmail,
        password: currentPassword,
      });
      if (verifyErr) {
        const msg = String(verifyErr.message || '').toLowerCase();
        if (msg.includes('invalid login credentials')) {
          throw new Error('Mot de passe actuel incorrect.');
        }
        throw toSupabaseError(verifyErr, 'Impossible de vérifier le mot de passe actuel');
      }
    }

    const { error: updateErr } = await supabase.auth.updateUser({ password: newPassword });
    if (updateErr) {
      throw toSupabaseError(updateErr, 'Impossible de modifier le mot de passe');
    }

    try {
      await supabase.rpc('sync_own_app_credential', { p_new_password: newPassword });
    } catch {
      // Primary Supabase Auth password already updated
    }
    return;
  }

  const { error } = await supabase.rpc('change_own_password', {
    p_current_password: currentPassword,
    p_new_password: newPassword,
    p_session_token: memorySupabaseSessionToken,
  });

  if (error) throw toSupabaseError(error, 'Impossible de modifier le mot de passe');
}

export async function upsertRestaurantInSupabase(
  restaurant: Restaurant,
  isNew: boolean
): Promise<Restaurant> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const row = mapRestaurantToRow(restaurant);
  const { data: rpcData, error: rpcError } = await supabase.rpc('admin_upsert_restaurant', {
    p_row: row,
    p_session_token: memorySupabaseSessionToken,
  });

  if (!rpcError && rpcData) {
    return mapRowToRestaurant(rpcData as DbRestaurantRow);
  }

  if (!isRpcMissingError(rpcError) || memorySupabaseSessionToken) {
    throw toSupabaseError(rpcError, 'Impossible de sauvegarder le restaurant');
  }

  if (isNew) {
    const { data, error } = await supabase
      .from('restaurants')
      .upsert(row, { onConflict: 'id' })
      .select()
      .single();
    if (error) throw toSupabaseError(error, 'Impossible de créer le restaurant');
    return mapRowToRestaurant(data as DbRestaurantRow);
  }

  const { data, error } = await supabase
    .from('restaurants')
    .update(row)
    .eq('id', restaurant.id)
    .select()
    .single();
  if (error) throw toSupabaseError(error, 'Impossible de mettre à jour le restaurant');
  return mapRowToRestaurant(data as DbRestaurantRow);
}

export async function toggleRestaurantStatusInSupabase(
  restaurantId: string,
  isActive: boolean
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const { error: rpcError } = await supabase.rpc('admin_toggle_restaurant_status', {
    p_restaurant_id: restaurantId,
    p_is_active: isActive,
    p_session_token: memorySupabaseSessionToken,
  });

  if (!rpcError) return;
  if (!isRpcMissingError(rpcError) || memorySupabaseSessionToken) {
    throw rpcError;
  }

  const { error } = await supabase
    .from('restaurants')
    .update({ is_active: isActive })
    .eq('id', restaurantId);
  if (error) throw error;
}

export interface EdgeFunctionError extends Error {
  status?: number;
  notDeployed?: boolean;
}

async function invokeManageRestaurateurEdgeFunction<T extends { ok?: boolean; error?: string }>(
  payload: Record<string, unknown>
): Promise<T> {
  const supabase = getSupabaseClient();
  const config = getSupabasePublicConfig();
  if (!supabase || !config) {
    throw new Error('Supabase not configured');
  }

  const getValidSupabaseAccessToken = async (forceRefresh = false): Promise<string | null> => {
    if (forceRefresh) {
      const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
      if (!refreshErr && refreshed.session?.access_token) {
        return refreshed.session.access_token;
      }
      return null;
    }

    const { data: sessionRes } = await supabase.auth.getSession();
    const session = sessionRes.session;
    if (!session?.access_token) return null;

    const nowSeconds = Math.floor(Date.now() / 1000);
    const expiresAt = session.expires_at ?? 0;
    if (expiresAt > 0 && expiresAt - nowSeconds < 60) {
      const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
      if (!refreshErr && refreshed.session?.access_token) {
        return refreshed.session.access_token;
      }
    }
    return session.access_token;
  };

  let accessToken = memorySupabaseSessionToken ? null : await getValidSupabaseAccessToken(false);
  if (!accessToken && !memorySupabaseSessionToken) {
    throw new Error('Session Super Admin expirée ou manquante. Reconnectez-vous.');
  }

  const callEdge = async (bearer: string): Promise<Response> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? globalThis.setTimeout(() => controller.abort(), 12_000) : null;
    try {
      return await fetch(`${config.url}/functions/v1/manage-restaurateur-auth`, {
        method: 'POST',
        headers: {
          apikey: config.anonKey,
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
          ...(memorySupabaseSessionToken ? { 'x-app-session-token': memorySupabaseSessionToken } : {}),
        },
        body: JSON.stringify(payload),
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch {
      const err = new Error(
        'Impossible de joindre l’Edge Function Supabase (manage-restaurateur-auth). Vérifiez votre connexion et le déploiement de la fonction.'
      ) as EdgeFunctionError;
      err.notDeployed = true;
      throw err;
    } finally {
      if (timer !== null) globalThis.clearTimeout(timer);
    }
  };

  let res = await callEdge(accessToken || config.anonKey);
  if (res.status === 401 && accessToken) {
    const refreshedToken = await getValidSupabaseAccessToken(true);
    if (refreshedToken) {
      accessToken = refreshedToken;
      res = await callEdge(refreshedToken);
    }
  }

  const parsed = (await res.json().catch(() => ({}))) as T & { message?: string; code?: string };
  if (!res.ok || parsed.ok === false) {
    const isMissing = res.status === 404;
    const isGatewayJwtRejection =
      res.status === 401 &&
      (parsed.code === 'UNAUTHORIZED_ASYMMETRIC_JWT' ||
        String(parsed.message || '').toLowerCase().includes('invalid jwt'));
    const message = isGatewayJwtRejection
      ? 'L’Edge Function manage-restaurateur-auth rejette le jeton JWT (Verify JWT activé dans Supabase). Ouvrez le Dashboard Supabase → Edge Functions → manage-restaurateur-auth → Settings/Details et désactivez « Verify JWT with legacy secret », puis réessayez.'
      : parsed.error ||
        parsed.message ||
        (isMissing
          ? 'L’Edge Function manage-restaurateur-auth n’est pas encore déployée sur votre projet Supabase.'
          : `Erreur Edge Function (HTTP ${res.status}).`);
    const err = new Error(message) as EdgeFunctionError;
    err.status = res.status;
    err.notDeployed = isMissing;
    throw err;
  }

  return parsed;
}

export async function createOwnerAccountInSupabase(payload: {
  name: string;
  username: string;
  password: string;
  restaurantId: string;
  email?: string;
  role?: 'restaurateur' | 'serveur';
}): Promise<PlatformUser> {
  const targetRole: 'restaurateur' | 'serveur' =
    payload.role === 'serveur' ? 'serveur' : 'restaurateur';
  const email = (payload.email || '').trim().toLowerCase();
  if (targetRole === 'restaurateur' && (!email || !email.includes('@'))) {
    throw new Error(
      'Une adresse e-mail valide est requise pour créer le compte dans Supabase Authentication.'
    );
  }
  if (email && !email.includes('@')) {
    throw new Error('Adresse e-mail invalide.');
  }
  if (payload.password.length < 6) {
    throw new Error('Le mot de passe doit contenir au moins 6 caractères pour Supabase Authentication.');
  }

  const data = await invokeManageRestaurateurEdgeFunction<{
    ok: boolean;
    user: DbProfileRow;
  }>({
    action: 'create_restaurateur',
    role: targetRole,
    email,
    password: payload.password,
    fullName: payload.name.trim(),
    username: payload.username.trim(),
    restaurantId: payload.restaurantId,
  });

  if (!data.user) {
    throw new Error('Réponse invalide de l’Edge Function lors de la création du compte.');
  }

  return mapProfileToPlatformUser(data.user);
}

export async function resetUserPasswordInSupabase(
  userId: string,
  newPassword: string
): Promise<{ userId?: string }> {
  if (newPassword.length < 6) {
    throw new Error('Le mot de passe doit contenir au moins 6 caractères.');
  }

  const res = await invokeManageRestaurateurEdgeFunction<{ ok: boolean; userId?: string }>({
    action: 'reset_password',
    userId,
    newPassword,
  });
  return { userId: res.userId };
}

export interface LegacyReconciliationSummary {
  totalRestaurateurs: number;
  alignedWithAuth: number;
  reconciledIds: number;
  confirmedEmails: number;
  missingEmailCount: number;
  missingAuthUsersCount: number;
  missingAuthEmails: string[];
}

export async function reconcileLegacyRestaurateursInSupabase(): Promise<LegacyReconciliationSummary> {
  const res = await invokeManageRestaurateurEdgeFunction<{
    ok: boolean;
    summary: LegacyReconciliationSummary;
  }>({
    action: 'reconcile_legacy',
  });
  return res.summary;
}

export async function deleteRestaurantInSupabase(restaurantId: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const { error: rpcErr } = await supabase.rpc('delete_restaurant_cascade', {
    target_restaurant_id: restaurantId,
    p_session_token: memorySupabaseSessionToken,
  });
  if (!rpcErr) return;

  if (!isRpcMissingError(rpcErr) || memorySupabaseSessionToken) {
    throw toSupabaseError(rpcErr, 'Impossible de supprimer cet établissement.');
  }

  // Fallback sequence if the older 1-arg RPC exists without session param
  const { error: legacyRpcErr } = await supabase.rpc('delete_restaurant_cascade', {
    target_restaurant_id: restaurantId,
  });
  if (!legacyRpcErr) return;

  const { error: itemsErr } = await supabase
    .from('menu_items')
    .delete()
    .eq('restaurant_id', restaurantId);
  if (itemsErr) throw toSupabaseError(itemsErr, 'Impossible de supprimer les plats associés.');

  const { error: catsErr } = await supabase
    .from('categories')
    .delete()
    .eq('restaurant_id', restaurantId);
  if (catsErr) throw toSupabaseError(catsErr, 'Impossible de supprimer les catégories associées.');

  const { error: profErr } = await supabase
    .from('profiles')
    .update({ restaurant_id: null })
    .eq('restaurant_id', restaurantId);
  if (profErr) throw toSupabaseError(profErr, 'Impossible de détacher les comptes associés.');

  const { error: restErr } = await supabase.from('restaurants').delete().eq('id', restaurantId);
  if (restErr) throw toSupabaseError(restErr, 'Impossible de supprimer cet établissement.');
}

export async function toggleUserProfileActiveInSupabase(
  userId: string,
  isActive: boolean
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  try {
    await invokeManageRestaurateurEdgeFunction({
      action: 'toggle_active',
      userId,
      isActive,
    });
    return;
  } catch (err) {
    const edgeErr = err as EdgeFunctionError;
    if (!edgeErr.notDeployed) {
      throw err;
    }
  }

  const { error: rpcErr } = await supabase.rpc('admin_toggle_user_active', {
    p_user_id: userId,
    p_is_active: isActive,
    p_session_token: memorySupabaseSessionToken,
  });

  if (!rpcErr) return;
  if (!isRpcMissingError(rpcErr) || memorySupabaseSessionToken) {
    throw rpcErr;
  }

  const { error } = await supabase
    .from('profiles')
    .update({ is_active: isActive })
    .eq('id', userId);
  if (error) throw error;
}

export async function reassignOwnerRestaurantInSupabase(
  userId: string,
  restaurantId: string | null
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  try {
    await invokeManageRestaurateurEdgeFunction({
      action: 'reassign_owner',
      userId,
      restaurantId,
    });
    return;
  } catch (err) {
    const edgeErr = err as EdgeFunctionError;
    if (!edgeErr.notDeployed) {
      throw err;
    }
  }

  const { error: rpcErr } = await supabase.rpc('admin_reassign_owner', {
    p_user_id: userId,
    p_restaurant_id: restaurantId,
    p_session_token: memorySupabaseSessionToken,
  });

  if (!rpcErr) return;
  if (!isRpcMissingError(rpcErr) || memorySupabaseSessionToken) {
    throw rpcErr;
  }

  const { error } = await supabase
    .from('profiles')
    .update({ restaurant_id: restaurantId })
    .eq('id', userId);
  if (error) throw error;
}

export async function updateOwnerProfileInSupabase(payload: {
  userId: string;
  username: string;
  name: string;
  email?: string;
  restaurantId: string | null;
}): Promise<PlatformUser> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  try {
    const edgeRes = await invokeManageRestaurateurEdgeFunction<{
      ok: boolean;
      user: DbProfileRow;
    }>({
      action: 'update_profile',
      userId: payload.userId,
      username: payload.username.trim(),
      fullName: payload.name.trim(),
      email: payload.email?.trim() || '',
      restaurantId: payload.restaurantId,
    });
    if (edgeRes.user) {
      return mapProfileToPlatformUser(edgeRes.user);
    }
  } catch (err) {
    const edgeErr = err as EdgeFunctionError;
    if (!edgeErr.notDeployed) {
      throw err;
    }
  }

  const { data, error } = await supabase.rpc('admin_update_profile', {
    p_user_id: payload.userId,
    p_username: payload.username.trim(),
    p_full_name: payload.name.trim(),
    p_email: payload.email?.trim() || '',
    p_restaurant_id: payload.restaurantId,
    p_session_token: memorySupabaseSessionToken,
  });

  if (error || !data) {
    throw toSupabaseError(error, 'Impossible de mettre à jour le profil.');
  }

  return mapProfileToPlatformUser(data as DbProfileRow);
}

export async function insertCategoryInSupabase(category: Category): Promise<Category> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const row = {
    id: category.id,
    restaurant_id: category.restaurantId ?? null,
    name_fr: category.name.fr,
    name_en: category.name.en,
    description_fr: category.description.fr || '',
    description_en: category.description.en || '',
    sort_order: category.order,
  };

  const { data: rpcData, error: rpcErr } = await supabase.rpc('manage_upsert_category', {
    p_row: row,
    p_session_token: memorySupabaseSessionToken,
  });

  if (!rpcErr && rpcData) {
    return mapRowToCategory(rpcData as DbCategoryRow);
  }

  if (!isRpcMissingError(rpcErr) || memorySupabaseSessionToken) {
    throw rpcErr;
  }

  const { data, error } = await supabase
    .from('categories')
    .upsert(row, { onConflict: 'id' })
    .select()
    .single();
  if (error) throw error;
  return mapRowToCategory(data as DbCategoryRow);
}

export async function updateCategoryInSupabase(category: Category): Promise<Category> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const row = {
    id: category.id,
    restaurant_id: category.restaurantId ?? null,
    name_fr: category.name.fr,
    name_en: category.name.en,
    description_fr: category.description.fr || '',
    description_en: category.description.en || '',
    sort_order: category.order,
  };

  const { data: rpcData, error: rpcErr } = await supabase.rpc('manage_upsert_category', {
    p_row: row,
    p_session_token: memorySupabaseSessionToken,
  });

  if (!rpcErr && rpcData) {
    return mapRowToCategory(rpcData as DbCategoryRow);
  }

  if (!isRpcMissingError(rpcErr) || memorySupabaseSessionToken) {
    throw rpcErr;
  }

  const { data, error } = await supabase
    .from('categories')
    .update({
      name_fr: category.name.fr,
      name_en: category.name.en,
      description_fr: category.description.fr || '',
      description_en: category.description.en || '',
      sort_order: category.order,
    })
    .eq('id', category.id)
    .select()
    .single();
  if (error) throw error;
  return mapRowToCategory(data as DbCategoryRow);
}

export async function deleteCategoryInSupabase(categoryId: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const { error: rpcErr } = await supabase.rpc('manage_delete_category', {
    p_category_id: categoryId,
    p_session_token: memorySupabaseSessionToken,
  });

  if (!rpcErr) return;
  if (!isRpcMissingError(rpcErr) || memorySupabaseSessionToken) {
    throw rpcErr;
  }

  const { error } = await supabase.from('categories').delete().eq('id', categoryId);
  if (error) throw error;
}

export async function upsertMenuItemInSupabase(
  item: MenuItem,
  _isNew: boolean
): Promise<MenuItem> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const row: DbMenuItemRow = {
    id: item.id,
    restaurant_id: item.restaurantId,
    category_id: item.categoryId,
    name_fr: item.name.fr,
    name_en: item.name.en,
    description_fr: item.description.fr,
    description_en: item.description.en,
    ingredients_fr: item.ingredients.fr || '',
    ingredients_en: item.ingredients.en || '',
    price_fc: item.priceFC,
    image_url: item.image || '',
    is_available: item.isAvailable,
    is_popular: Boolean(item.isPopular),
    is_specialty: Boolean(item.isSpecialty),
    spice_level: item.spiceLevel ?? 0,
    prep_minutes: item.prepMinutes ?? 12,
  };

  const { data: rpcData, error: rpcErr } = await supabase.rpc('manage_upsert_menu_item', {
    p_row: row,
    p_session_token: memorySupabaseSessionToken,
  });

  if (!rpcErr && rpcData) {
    return mapRowToMenuItem(rpcData as DbMenuItemRow);
  }

  if (!isRpcMissingError(rpcErr) || memorySupabaseSessionToken) {
    throw rpcErr;
  }

  const { data, error } = await supabase
    .from('menu_items')
    .upsert(row, { onConflict: 'id' })
    .select()
    .single();
  if (error) throw error;
  return mapRowToMenuItem(data as DbMenuItemRow);
}

export async function deleteMenuItemInSupabase(itemId: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const { error: rpcErr } = await supabase.rpc('manage_delete_menu_item', {
    p_item_id: itemId,
    p_session_token: memorySupabaseSessionToken,
  });

  if (!rpcErr) return;
  if (!isRpcMissingError(rpcErr) || memorySupabaseSessionToken) {
    throw rpcErr;
  }

  const { error } = await supabase.from('menu_items').delete().eq('id', itemId);
  if (error) throw error;
}

export async function toggleMenuItemAvailabilityInSupabase(
  itemId: string,
  isAvailable: boolean
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const { error: rpcErr } = await supabase.rpc('manage_toggle_item_availability', {
    p_item_id: itemId,
    p_is_available: isAvailable,
    p_session_token: memorySupabaseSessionToken,
  });

  if (!rpcErr) return;
  if (!isRpcMissingError(rpcErr) || memorySupabaseSessionToken) {
    throw rpcErr;
  }

  const { error } = await supabase
    .from('menu_items')
    .update({ is_available: isAvailable })
    .eq('id', itemId);
  if (error) throw error;
}

export async function uploadAssetToSupabaseStorage(
  restaurantId: string,
  folder: 'dishes' | 'logos',
  fileName: string,
  blob: Blob,
  contentType = 'image/jpeg'
): Promise<string> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const safeFile = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const objectPath = `${restaurantId}/${folder}/${Date.now()}-${safeFile}`;

  const { error } = await supabase.storage
    .from(RESTAURANT_ASSETS_BUCKET)
    .upload(objectPath, blob, {
      contentType,
      cacheControl: '3600',
      upsert: true,
    });

  if (error) throw error;

  const { data } = supabase.storage
    .from(RESTAURANT_ASSETS_BUCKET)
    .getPublicUrl(objectPath);

  return data.publicUrl;
}

interface DbRestaurantOrderLineRow {
  item_id?: string;
  itemId?: string;
  name_fr?: string;
  name_en?: string;
  quantity?: number | string;
  unit_price_fc?: number | string;
  line_total_fc?: number | string;
  note?: string;
}

const VALID_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'new',
  'accepted',
  'preparing',
  'ready',
  'served',
  'cancelled',
]);

function normalizeOrderStatus(raw: unknown, isRead: boolean): OrderStatus {
  const candidate = String(raw || '').trim().toLowerCase() as OrderStatus;
  if (VALID_ORDER_STATUSES.has(candidate)) {
    return candidate;
  }
  return isRead ? 'accepted' : 'new';
}

interface DbRestaurantOrderRow {
  id: string;
  restaurant_id: string;
  table_number: string;
  items: DbRestaurantOrderLineRow[] | null;
  total_fc: number | string;
  status?: string | null;
  status_updated_at?: string | null;
  tracking_token?: string | null;
  is_read: boolean;
  read_at?: string | null;
  created_at: string;
}

interface DbCustomerOrderTrackingRow {
  id: string;
  restaurant_id: string;
  restaurant_name?: string | null;
  restaurant_slug?: string | null;
  table_number: string;
  items: DbRestaurantOrderLineRow[] | null;
  total_fc: number | string;
  status?: string | null;
  status_updated_at?: string | null;
  created_at: string;
}

function mapRawOrderLines(raw: DbRestaurantOrderLineRow[] | null): RestaurantOrderLine[] {
  const rawLines = Array.isArray(raw) ? raw : [];
  return rawLines.map((line) => {
    const qty = Math.max(1, Number(line.quantity) || 1);
    const unitPrice = Math.max(0, Number(line.unit_price_fc) || 0);
    const lineTotal = Math.max(0, Number(line.line_total_fc) || unitPrice * qty);
    return {
      itemId: String(line.item_id || line.itemId || ''),
      name: {
        fr: String(line.name_fr || line.name_en || 'Plat'),
        en: String(line.name_en || line.name_fr || 'Dish'),
      },
      quantity: qty,
      unitPriceFc: unitPrice,
      lineTotalFc: lineTotal,
      ...(line.note ? { note: String(line.note) } : {}),
    };
  });
}

function mapRowToRestaurantOrder(row: DbRestaurantOrderRow): RestaurantOrder {
  const isRead = Boolean(row.is_read);
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    tableNumber: String(row.table_number || '').trim(),
    items: mapRawOrderLines(row.items),
    totalFc: Math.max(0, Number(row.total_fc) || 0),
    status: normalizeOrderStatus(row.status, isRead),
    statusUpdatedAt: row.status_updated_at ?? null,
    ...(row.tracking_token ? { trackingToken: String(row.tracking_token).trim() } : {}),
    isRead,
    readAt: row.read_at ?? null,
    createdAt: row.created_at,
  };
}

function isOrderSchemaMissingError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  const msg = String(err.message || '');
  return (
    isRpcMissingError(err) ||
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    msg.includes('restaurant_orders')
  );
}

export async function placeTableOrderInSupabase(payload: {
  restaurantId: string;
  tableNumber: string;
  items: Array<{ itemId: string; quantity: number; note?: string }>;
}): Promise<RestaurantOrder> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Connexion Supabase non configurée.');
  }

  const cleanTable = payload.tableNumber.trim();
  if (!cleanTable) {
    throw new Error('Veuillez saisir votre numéro de table.');
  }
  if (!payload.items.length) {
    throw new Error('Votre commande est vide.');
  }

  const { data, error } = await supabase.rpc('place_table_order', {
    p_restaurant_id: payload.restaurantId,
    p_table_number: cleanTable,
    p_items: payload.items.map((line) => ({
      itemId: line.itemId,
      quantity: Math.max(1, Math.min(99, Math.round(line.quantity))),
      note: (line.note || '').trim(),
    })),
  });

  if (error || !data) {
    if (isOrderSchemaMissingError(error)) {
      throw new Error(
        'Le module commandes (restaurant_orders) n’est pas encore activé dans Supabase SQL Editor.'
      );
    }
    throw toSupabaseError(error, 'Impossible d’enregistrer la commande.');
  }

  return mapRowToRestaurantOrder(data as DbRestaurantOrderRow);
}

export async function fetchRestaurantOrdersFromSupabase(
  restaurantId: string,
  limit = 500
): Promise<RestaurantOrder[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase.rpc('list_restaurant_orders', {
    p_restaurant_id: restaurantId,
    p_session_token: memorySupabaseSessionToken,
    p_limit: limit,
  });

  if (error) {
    if (isOrderSchemaMissingError(error)) {
      return [];
    }
    throw toSupabaseError(error, 'Impossible de charger les commandes.');
  }

  const rows = Array.isArray(data) ? (data as DbRestaurantOrderRow[]) : [];
  return rows.map(mapRowToRestaurantOrder);
}

export async function updateRestaurantOrderStatusInSupabase(
  orderId: string,
  status: OrderStatus
): Promise<RestaurantOrder> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase not configured');
  }

  const { data, error } = await supabase.rpc('update_restaurant_order_status', {
    p_order_id: orderId,
    p_status: status,
    p_session_token: memorySupabaseSessionToken,
  });

  if (error || !data) {
    if (isRpcMissingError(error)) {
      throw new Error(
        'Le suivi des statuts (update_restaurant_order_status) nécessite de réexécuter la migration SQL dans Supabase.'
      );
    }
    throw toSupabaseError(error, 'Impossible de mettre à jour le statut de la commande.');
  }

  const updated = mapRowToRestaurantOrder(data as DbRestaurantOrderRow);

  // Also broadcast directly via Supabase Realtime REST API on the order's secret token channel
  // so customers receive instant live updates even without direct table SELECT permissions.
  if (updated.trackingToken) {
    const broadcastChannel = supabase.channel(`order-tracking:${updated.trackingToken}`);
    void broadcastChannel
      .httpSend('order_status', {
        id: updated.id,
        status: updated.status,
        statusUpdatedAt: updated.statusUpdatedAt,
      })
      .catch(() => null)
      .finally(() => {
        void supabase.removeChannel(broadcastChannel);
      });
  }

  return updated;
}

export async function markRestaurantOrderReadInSupabase(
  orderId: string,
  isRead = true
): Promise<RestaurantOrder> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase not configured');
  }

  const { data, error } = await supabase.rpc('mark_restaurant_order_read', {
    p_order_id: orderId,
    p_is_read: isRead,
    p_session_token: memorySupabaseSessionToken,
  });

  if (error || !data) {
    throw toSupabaseError(error, 'Impossible de mettre à jour la commande.');
  }

  return mapRowToRestaurantOrder(data as DbRestaurantOrderRow);
}

export async function markAllRestaurantOrdersReadInSupabase(
  restaurantId: string
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase) return 0;

  const { data, error } = await supabase.rpc('mark_all_restaurant_orders_read', {
    p_restaurant_id: restaurantId,
    p_session_token: memorySupabaseSessionToken,
  });

  if (error) {
    throw toSupabaseError(error, 'Impossible de marquer les commandes comme lues.');
  }

  return typeof data === 'number' ? data : 0;
}

export function subscribeToRestaurantOrders(
  restaurantId: string,
  callbacks: {
    onInsert: (order: RestaurantOrder) => void;
    onUpdate: (order: RestaurantOrder) => void;
  }
): () => void {
  const supabase = getSupabaseClient();
  if (!supabase || !restaurantId) return () => undefined;

  const channel = supabase
    .channel(`restaurant-orders:${restaurantId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'restaurant_orders',
        filter: `restaurant_id=eq.${restaurantId}`,
      },
      (payload) => {
        if (payload.new) {
          callbacks.onInsert(mapRowToRestaurantOrder(payload.new as DbRestaurantOrderRow));
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'restaurant_orders',
        filter: `restaurant_id=eq.${restaurantId}`,
      },
      (payload) => {
        if (payload.new) {
          callbacks.onUpdate(mapRowToRestaurantOrder(payload.new as DbRestaurantOrderRow));
        }
      }
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}

export async function fetchCustomerOrderTrackingFromSupabase(
  orderId: string,
  trackingToken: string
): Promise<CustomerOrderTracking | null> {
  const supabase = getSupabaseClient();
  const cleanId = orderId.trim();
  const cleanToken = trackingToken.trim();
  if (!supabase || !cleanId || cleanToken.length < 16) {
    return null;
  }

  const { data, error } = await supabase.rpc('get_customer_order_tracking', {
    p_order_id: cleanId,
    p_tracking_token: cleanToken,
  });

  if (error) {
    if (isOrderSchemaMissingError(error)) {
      throw new Error(
        'Le suivi client (get_customer_order_tracking) nécessite d’exécuter la migration SQL mise à jour dans Supabase.'
      );
    }
    throw toSupabaseError(error, 'Impossible de charger le suivi de votre commande.');
  }

  if (!data || typeof data !== 'object') {
    return null;
  }

  const row = data as DbCustomerOrderTrackingRow;
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    restaurantName: String(row.restaurant_name || '').trim(),
    restaurantSlug: String(row.restaurant_slug || row.restaurant_id || '').trim(),
    tableNumber: String(row.table_number || '').trim(),
    items: mapRawOrderLines(row.items),
    totalFc: Math.max(0, Number(row.total_fc) || 0),
    status: normalizeOrderStatus(row.status, false),
    statusUpdatedAt: row.status_updated_at ?? null,
    createdAt: row.created_at,
  };
}

export function subscribeToCustomerOrderTracking(
  trackingToken: string,
  orderId: string,
  onUpdate: (update: { status: OrderStatus; statusUpdatedAt?: string | null }) => void
): () => void {
  const supabase = getSupabaseClient();
  const cleanToken = trackingToken.trim();
  const cleanId = orderId.trim();
  if (!supabase || !cleanToken || !cleanId) return () => undefined;

  const channel = supabase
    .channel(`order-tracking:${cleanToken}`)
    .on('broadcast', { event: 'order_status' }, (message) => {
      const payload = (message?.payload ?? {}) as {
        id?: string;
        status?: string;
        statusUpdatedAt?: string | null;
        status_updated_at?: string | null;
      };
      if (payload.id && payload.id !== cleanId) return;
      if (!payload.status) return;
      onUpdate({
        status: normalizeOrderStatus(payload.status, false),
        statusUpdatedAt: payload.statusUpdatedAt ?? payload.status_updated_at ?? null,
      });
    })
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}

