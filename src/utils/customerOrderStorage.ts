import { OrderStatus } from '../types/menu';

export interface CustomerOrderReceipt {
  orderId: string;
  trackingToken: string;
  restaurantId: string;
  restaurantSlug: string;
  tableNumber: string;
  totalFc: number;
  lastKnownStatus: OrderStatus;
  createdAt: string;
}

const STORAGE_PREFIX = 'smartmenu_qr_customer_order_v1_';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getKey(restaurantId: string): string {
  return `${STORAGE_PREFIX}${restaurantId.trim().toLowerCase()}`;
}

export function isValidTrackingParams(
  orderId: string | null | undefined,
  trackingToken: string | null | undefined
): boolean {
  const cleanId = (orderId || '').trim();
  const cleanToken = (trackingToken || '').trim();
  return UUID_REGEX.test(cleanId) && cleanToken.length >= 16 && /^[a-z0-9]+$/i.test(cleanToken);
}

export function saveCustomerOrderReceipt(receipt: CustomerOrderReceipt): void {
  if (typeof window === 'undefined') return;
  if (!receipt.restaurantId || !isValidTrackingParams(receipt.orderId, receipt.trackingToken)) {
    return;
  }
  try {
    window.localStorage.setItem(getKey(receipt.restaurantId), JSON.stringify(receipt));
  } catch {
    // Ignore private mode / quota errors
  }
}

export function loadCustomerOrderReceipt(restaurantId: string): CustomerOrderReceipt | null {
  if (typeof window === 'undefined' || !restaurantId) return null;
  try {
    const raw = window.localStorage.getItem(getKey(restaurantId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomerOrderReceipt> | null;
    if (
      !parsed ||
      !isValidTrackingParams(parsed.orderId, parsed.trackingToken) ||
      !parsed.restaurantId
    ) {
      return null;
    }
    return {
      orderId: parsed.orderId!,
      trackingToken: parsed.trackingToken!,
      restaurantId: parsed.restaurantId,
      restaurantSlug: parsed.restaurantSlug || restaurantId,
      tableNumber: parsed.tableNumber || '',
      totalFc: Number(parsed.totalFc) || 0,
      lastKnownStatus: (parsed.lastKnownStatus as OrderStatus) || 'new',
      createdAt: parsed.createdAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function updateCustomerOrderReceiptStatus(
  restaurantId: string,
  orderId: string,
  status: OrderStatus
): void {
  const existing = loadCustomerOrderReceipt(restaurantId);
  if (!existing || existing.orderId !== orderId) return;
  saveCustomerOrderReceipt({
    ...existing,
    lastKnownStatus: status,
  });
}

export function clearCustomerOrderReceipt(restaurantId: string): void {
  if (typeof window === 'undefined' || !restaurantId) return;
  try {
    window.localStorage.removeItem(getKey(restaurantId));
  } catch {
    // Ignore storage errors
  }
}

export function buildCustomerTrackingUrl(
  restaurantSlug: string,
  orderId: string,
  trackingToken: string
): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.origin + window.location.pathname);
  if (restaurantSlug) {
    url.searchParams.set('restaurant', restaurantSlug);
  }
  url.searchParams.set('order', orderId);
  url.searchParams.set('token', trackingToken);
  return url.toString();
}
