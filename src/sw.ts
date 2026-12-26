import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst, NetworkOnly, StaleWhileRevalidate } from 'workbox-strategies';

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface SwFetchEvent extends Event {
  readonly request: Request;
  readonly clientId?: string;
}

interface SwClientLike {
  url: string;
}

interface SwGlobalScope {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
  skipWaiting(): Promise<void>;
  clients: {
    claim(): Promise<void>;
    get(id: string): Promise<SwClientLike | undefined>;
  };
  addEventListener(type: 'activate', listener: (event: SwExtendableEvent) => void): void;
  caches: CacheStorage;
}

const swSelf = self as unknown as SwGlobalScope;

const LEGACY_SHARED_CACHES = new Set([
  'smartmenu-local-images-v1',
  'smartmenu-local-uploads-v1',
  'smartmenu-supabase-images-v1',
  'smartmenu-supabase-api-v1',
]);

function getRestaurantMediaCacheName(slug: string): string {
  const safe = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `smartmenu-media-${safe || 'default'}-v1`;
}

function extractRestaurantSlugFromUrlString(rawUrl: string | undefined | null): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    const slug = parsed.searchParams.get('restaurant');
    return slug ? slug.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

async function resolveMediaCacheName(event: SwFetchEvent): Promise<string> {
  if (event.clientId && swSelf.clients?.get) {
    try {
      const client = await swSelf.clients.get(event.clientId);
      const clientSlug = extractRestaurantSlugFromUrlString(client?.url);
      if (clientSlug) {
        return getRestaurantMediaCacheName(clientSlug);
      }
    } catch {
      // Fall back to referrer below
    }
  }

  const referrerSlug = extractRestaurantSlugFromUrlString(event.request.referrer);
  if (referrerSlug) {
    return getRestaurantMediaCacheName(referrerSlug);
  }

  return getRestaurantMediaCacheName('default');
}

cleanupOutdatedCaches();
void swSelf.skipWaiting();
clientsClaim();

swSelf.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await swSelf.caches.keys();
        await Promise.all(
          keys
            .filter((name) => LEGACY_SHARED_CACHES.has(name))
            .map((name) => swSelf.caches.delete(name))
        );
      } catch {
        // Ignore cache cleanup failures
      }
    })()
  );
});

precacheAndRoute((self as unknown as SwGlobalScope).__WB_MANIFEST, {
  ignoreURLParametersMatching: [/.*/],
});

// App shell navigation fallback for SPA & QR URLs (/?restaurant=...)
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('index.html'), {
    denylist: [
      /^\/api\//,
      /^\/local-uploads\//,
      /^\/local-cache\//,
      /^\/assets\//,
      /\/[^/?]+\.[a-zA-Z0-9]{1,8}$/,
    ],
  })
);

// Security rule: NEVER cache private/auth/functions/RPC/REST API or local server API calls in SW
registerRoute(
  ({ url }) =>
    /^https:\/\/.*\.supabase\.co$/i.test(url.origin) &&
    /^\/(?:rest|auth|functions|realtime)\/v1\//i.test(url.pathname),
  new NetworkOnly()
);

registerRoute(({ url }) => url.pathname.startsWith('/api/'), new NetworkOnly());

// In Vite dev mode only, allow NetworkFirst caching of dev module transforms
if (import.meta.env.DEV) {
  registerRoute(
    ({ url }) =>
      /^\/(?:src|@vite|@react-refresh|node_modules)\//i.test(url.pathname) &&
      !url.pathname.startsWith('/src/assets/images/'),
    new NetworkFirst({
      cacheName: 'smartmenu-vite-dev-modules-v1',
      networkTimeoutSeconds: 3,
      plugins: [
        new CacheableResponsePlugin({ statuses: [0, 200] }),
        new ExpirationPlugin({ maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 }),
      ],
    })
  );
}

// Per-restaurant isolated image cache for local dish/hero images, local server uploads, & Supabase Storage public media
registerRoute(
  ({ request, url }) => {
    if (request.method !== 'GET') return false;
    if (/^\/src\/assets\/images\/.*\.(?:webp|jpg|jpeg|avif|png)$/i.test(url.pathname)) {
      return true;
    }
    if (/^\/(?:local-uploads|local-cache)\//i.test(url.pathname)) {
      return true;
    }
    if (
      /^https:\/\/.*\.supabase\.co$/i.test(url.origin) &&
      /^\/storage\/v1\/object\/public\//i.test(url.pathname)
    ) {
      return true;
    }
    return false;
  },
  async (options) => {
    const fetchEvent = options.event as unknown as SwFetchEvent;
    const request = options.request;
    const cacheName = await resolveMediaCacheName({
      ...fetchEvent,
      request,
      clientId: fetchEvent?.clientId,
    } as SwFetchEvent);
    try {
      const cache = await swSelf.caches.open(cacheName);
      const cached = await cache.match(request);
      if (cached) {
        return cached;
      }

      const networkResponse = await fetch(request);
      if (networkResponse.ok || networkResponse.type === 'opaque') {
        try {
          await cache.put(request, networkResponse.clone());
        } catch {
          // Ignore Safari iOS quota/private-mode cache write errors
        }
      }
      return networkResponse;
    } catch {
      return fetch(request);
    }
  }
);

// Google Fonts CSS & WOFF2 font binaries
registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com',
  new StaleWhileRevalidate({
    cacheName: 'google-fonts-cache',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
    ],
  })
);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 }),
    ],
  })
);
