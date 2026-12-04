import { resolvePreferredImageUrl } from '../components/CulinaryImage';
import { MenuItem, Restaurant } from '../types/menu';
import { isTiptopLoungeTheme, TIPTOP_DEFAULT_HERO_IMAGE } from '../utils/restaurantTheme';

const CONSULTED_SLUGS_KEY = 'smartmenu_qr_consulted_slugs_v1';
const GOOGLE_FONTS_CSS_CACHE = 'google-fonts-cache';
const GSTATIC_FONTS_CACHE = 'gstatic-fonts-cache';

interface ConsultedMenuMeta {
  slug: string;
  restaurantId: string;
  cachedAt: string;
}

export function getRestaurantMediaCacheName(slug: string): string {
  const safe = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `smartmenu-media-${safe || 'default'}-v1`;
}

function isSaveDataEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(conn?.saveData);
}

export function recordConsultedRestaurant(restaurant: Restaurant): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(CONSULTED_SLUGS_KEY);
    const list: ConsultedMenuMeta[] = raw ? (JSON.parse(raw) as ConsultedMenuMeta[]) : [];
    const filtered = list.filter((entry) => entry.slug !== restaurant.slug);
    const next: ConsultedMenuMeta[] = [
      {
        slug: restaurant.slug,
        restaurantId: restaurant.id,
        cachedAt: new Date().toISOString(),
      },
      ...filtered,
    ].slice(0, 20);
    window.localStorage.setItem(CONSULTED_SLUGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota restrictions
  }
}

export function getLastConsultedRestaurant(): ConsultedMenuMeta | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CONSULTED_SLUGS_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw) as ConsultedMenuMeta[];
    return Array.isArray(list) && list.length > 0 ? list[0] : null;
  } catch {
    return null;
  }
}

export function removeConsultedRestaurant(restaurantId: string): void {
  if (typeof window === 'undefined' || !restaurantId) return;
  try {
    const raw = window.localStorage.getItem(CONSULTED_SLUGS_KEY);
    if (!raw) return;
    const list = JSON.parse(raw) as ConsultedMenuMeta[];
    if (!Array.isArray(list)) return;
    const filtered = list.filter((entry) => entry.restaurantId !== restaurantId);
    window.localStorage.setItem(CONSULTED_SLUGS_KEY, JSON.stringify(filtered));
  } catch {
    // Ignore storage errors
  }
}

export async function deleteRestaurantMediaCache(slug: string): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window) || !slug) return;
  try {
    await window.caches.delete(getRestaurantMediaCacheName(slug));
  } catch {
    // Ignore cache cleanup errors
  }
}

async function cacheImageUrlIfMissing(url: string, cacheName: string): Promise<boolean> {
  if (!url || url.startsWith('data:') || typeof window === 'undefined' || !('caches' in window)) {
    return true;
  }

  try {
    const cache = await window.caches.open(cacheName);
    const existing = await cache.match(url, { ignoreSearch: false });
    if (existing) return true;

    const isCrossOrigin = url.startsWith('http') && !url.startsWith(window.location.origin);
    try {
      const response = await fetch(url, {
        mode: isCrossOrigin ? 'cors' : 'same-origin',
        credentials: 'omit',
      });
      if (response.ok || response.type === 'opaque') {
        await cache.put(url, response.clone());
        return true;
      }
      return false;
    } catch {
      if (!isCrossOrigin) return false;
      // Retry cross-origin images without CORS so <img> still works offline via opaque cache
      const opaqueResponse = await fetch(url, {
        mode: 'no-cors',
        credentials: 'omit',
      });
      if (opaqueResponse.type === 'opaque' || opaqueResponse.ok) {
        await cache.put(url, opaqueResponse.clone());
        return true;
      }
      return false;
    }
  } catch {
    // Never interrupt rendering on optional offline media prefetch failure
    return false;
  }
}

let fontsPrefetchAttempted = false;

async function warmGoogleFontsCache(): Promise<void> {
  if (
    fontsPrefetchAttempted ||
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !navigator.onLine ||
    !('caches' in window)
  ) {
    return;
  }
  fontsPrefetchAttempted = true;
  try {
    const fontLinks = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[href*="fonts.googleapis.com"]')
    ).map((l) => l.href);
    if (fontLinks.length === 0) return;

    const cssCache = await window.caches.open(GOOGLE_FONTS_CSS_CACHE);
    const woffCache = await window.caches.open(GSTATIC_FONTS_CACHE);
    const fontUrls = new Set<string>();

    for (const cssUrl of fontLinks) {
      let cssResponse = await cssCache.match(cssUrl);
      if (!cssResponse) {
        const fetched = await fetch(cssUrl, { mode: 'cors', credentials: 'omit' }).catch(
          () => null
        );
        if (fetched && fetched.ok) {
          await cssCache.put(cssUrl, fetched.clone());
          cssResponse = fetched;
        }
      }
      if (cssResponse && cssResponse.ok) {
        const cssText = await cssResponse.clone().text().catch(() => '');
        const matches = cssText.match(/https:\/\/fonts\.gstatic\.com\/[^)"'\s]+/g);
        if (matches) {
          for (const u of matches) fontUrls.add(u);
        }
      }
    }

    for (const fontUrl of fontUrls) {
      const existing = await woffCache.match(fontUrl);
      if (existing) continue;
      const fetched = await fetch(fontUrl, { mode: 'cors', credentials: 'omit' }).catch(
        () => null
      );
      if (fetched && (fetched.ok || fetched.type === 'opaque')) {
        await woffCache.put(fontUrl, fetched.clone());
      }
    }
  } catch {
    // Optional font cache warmup failure should never block menu UX
  }
}

const activePrefetches = new Set<string>();

export function resetMediaPrefetchState(): void {
  activePrefetches.clear();
  fontsPrefetchAttempted = false;
}

/**
 * Downloads and stores ONLY the active restaurant's menu photos (hero, logo, and dish WebPs
 * or Supabase/local assets) into an isolated per-restaurant Cache Storage bucket so offline QR
 * rescans never mix data or visuals across restaurants.
 */
export function scheduleRestaurantMediaCaching(
  restaurant: Restaurant,
  items: MenuItem[]
): void {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !navigator.onLine ||
    !('caches' in window)
  ) {
    return;
  }

  recordConsultedRestaurant(restaurant);

  if (isSaveDataEnabled()) return;

  const targetCacheName = getRestaurantMediaCacheName(restaurant.slug || restaurant.id);
  const scopedItems = items.filter((item) => item.restaurantId === restaurant.id);
  const imageDigest = scopedItems.map((item) => `${item.id}:${item.image}`).join('|');
  const effectiveHeroImage =
    restaurant.heroImage || (isTiptopLoungeTheme(restaurant) ? TIPTOP_DEFAULT_HERO_IMAGE : '');
  const signature = `${targetCacheName}:${restaurant.updatedAt ?? ''}:${effectiveHeroImage}:${restaurant.logoUrl ?? ''}:${imageDigest}`;
  if (activePrefetches.has(signature)) return;
  activePrefetches.add(signature);

  const priorityUrls = new Set<string>();
  const secondaryUrls = new Set<string>();

  if (effectiveHeroImage) {
    priorityUrls.add(resolvePreferredImageUrl(effectiveHeroImage, 'hero'));
    priorityUrls.add(resolvePreferredImageUrl(effectiveHeroImage, 'thumb'));
    priorityUrls.add(effectiveHeroImage);
  }
  if (restaurant.logoUrl) {
    priorityUrls.add(restaurant.logoUrl);
  }

  for (const item of scopedItems) {
    if (!item.image) continue;
    priorityUrls.add(resolvePreferredImageUrl(item.image, 'thumb'));
    secondaryUrls.add(resolvePreferredImageUrl(item.image, 'medium'));
    if (item.image.startsWith('http') || item.image.startsWith('/local-uploads/')) {
      priorityUrls.add(item.image);
    }
  }

  const queue = [...priorityUrls, ...secondaryUrls];
  const runQueue = async () => {
    void warmGoogleFontsCache();
    let hasFailure = false;
    const concurrency = 4;
    const workers = Array.from({ length: concurrency }, async () => {
      while (queue.length > 0 && navigator.onLine) {
        const nextUrl = queue.shift();
        if (nextUrl) {
          const ok = await cacheImageUrlIfMissing(nextUrl, targetCacheName);
          if (!ok) hasFailure = true;
        }
      }
    });
    await Promise.all(workers);
    if (hasFailure || queue.length > 0) {
      activePrefetches.delete(signature);
    }
  };

  window.setTimeout(() => {
    void runQueue();
  }, 150);
}
