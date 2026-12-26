const TECHNICAL_ERROR_PATTERN =
  /\b(?:pgrst\d*|postgres(?:ql)?|postgrest|supabase|sqlstate|syntax error|permission denied|violates|relation\s+"|column\s+"|function\s+public\.|jwt|rls|row-level security|internal server|bad gateway|service unavailable|typeerror|referenceerror|unexpected token|failed to fetch|load failed|networkerror|aborted|timeout|err_)\b/i;

export function isLocalNetworkHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.startsWith('192.168.') ||
    host.startsWith('10.')
  ) {
    return true;
  }
  return /^172\.(?:1[6-9]|2\d|3[01])\./.test(host);
}

/**
 * Only attempt the local LAN `/api/cached-image` mirror when running against a local
 * server so public cloud/Vercel deployments never emit unnecessary 404 image requests.
 */
export function shouldTryLocalImageMirror(src: string | undefined | null): boolean {
  if (!src) return false;
  if (!isLocalNetworkHost()) return false;
  return src.startsWith('http://') || src.startsWith('https://') || src.startsWith('/local-uploads/');
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback for iOS Safari / restricted WebViews
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

export function sanitizeCustomerError(
  err: unknown,
  fallback: string,
  offlineFallback?: string
): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false && offlineFallback) {
    return offlineFallback;
  }
  const raw = err instanceof Error ? err.message.trim() : '';
  if (!raw) return fallback;
  if (TECHNICAL_ERROR_PATTERN.test(raw)) {
    if (
      offlineFallback &&
      /failed to fetch|load failed|networkerror|timeout|aborted/i.test(raw)
    ) {
      return offlineFallback;
    }
    return fallback;
  }
  return raw;
}

export function getRestaurantMonogram(name: string | undefined | null): string {
  const clean = (name || '').trim();
  if (!clean) return 'SM';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}
