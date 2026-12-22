import { Language, LocalizedText, OrderStatus, RestaurantOrder } from '../types/menu';

export interface SalesSeriesPoint {
  key: string;
  label: string;
  ordersCount: number;
  revenueFc: number;
}

export interface TopDishStat {
  key: string;
  name: LocalizedText;
  quantity: number;
  revenueFc: number;
}

export interface RestaurantSalesAnalytics {
  totalOrdersReceived: number;
  validOrdersCount: number;
  todayOrdersCount: number;
  todayRevenueFc: number;
  inProgressCount: number;
  servedCount: number;
  cancelledCount: number;
  totalRevenueFc: number;
  topDishes: TopDishStat[];
  dailySeries: SalesSeriesPoint[];
  weeklySeries: SalesSeriesPoint[];
  monthlySeries: SalesSeriesPoint[];
}

const IN_PROGRESS_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'new',
  'accepted',
  'preparing',
  'ready',
]);

export function toLocalDateKey(dateInput: Date | string): string {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getMondayStart(date: Date): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function computeRestaurantSalesAnalytics(
  rawOrders: RestaurantOrder[],
  language: Language,
  now: Date = new Date()
): RestaurantSalesAnalytics {
  // Strictly deduplicate by order.id so no order can ever be counted twice
  const dedupedMap = new Map<string, RestaurantOrder>();
  for (const order of rawOrders) {
    if (order && order.id) {
      dedupedMap.set(order.id, order);
    }
  }
  const orders = Array.from(dedupedMap.values());

  const todayKey = toLocalDateKey(now);
  const locale = language === 'en' ? 'en-US' : 'fr-FR';

  let validOrdersCount = 0;
  let todayOrdersCount = 0;
  let todayRevenueFc = 0;
  let inProgressCount = 0;
  let servedCount = 0;
  let cancelledCount = 0;
  let totalRevenueFc = 0;

  const dishTotals = new Map<string, TopDishStat>();
  const dayTotals = new Map<string, { ordersCount: number; revenueFc: number }>();
  const weekTotals = new Map<string, { ordersCount: number; revenueFc: number }>();
  const monthTotals = new Map<string, { ordersCount: number; revenueFc: number }>();

  for (const order of orders) {
    if (order.status === 'cancelled') {
      cancelledCount += 1;
      continue;
    }

    validOrdersCount += 1;
    if (IN_PROGRESS_STATUSES.has(order.status)) {
      inProgressCount += 1;
    } else if (order.status === 'served') {
      servedCount += 1;
    }

    const orderAmount = Math.max(0, Number(order.totalFc) || 0);
    totalRevenueFc += orderAmount;

    const createdDate = new Date(order.createdAt);
    if (!Number.isNaN(createdDate.getTime())) {
      const dayKey = toLocalDateKey(createdDate);
      if (dayKey === todayKey) {
        todayOrdersCount += 1;
        todayRevenueFc += orderAmount;
      }

      const dayBucket = dayTotals.get(dayKey) || { ordersCount: 0, revenueFc: 0 };
      dayBucket.ordersCount += 1;
      dayBucket.revenueFc += orderAmount;
      dayTotals.set(dayKey, dayBucket);

      const weekKey = toLocalDateKey(getMondayStart(createdDate));
      const weekBucket = weekTotals.get(weekKey) || { ordersCount: 0, revenueFc: 0 };
      weekBucket.ordersCount += 1;
      weekBucket.revenueFc += orderAmount;
      weekTotals.set(weekKey, weekBucket);

      const monthKey = toMonthKey(createdDate);
      const monthBucket = monthTotals.get(monthKey) || { ordersCount: 0, revenueFc: 0 };
      monthBucket.ordersCount += 1;
      monthBucket.revenueFc += orderAmount;
      monthTotals.set(monthKey, monthBucket);
    }

    for (const line of order.items) {
      const qty = Math.max(0, Number(line.quantity) || 0);
      if (qty <= 0) continue;
      const lineRev = Math.max(0, Number(line.lineTotalFc) || 0);
      const dishKey =
        line.itemId?.trim() || `${line.name.fr.trim().toLowerCase()}::${line.name.en.trim().toLowerCase()}`;
      const existing = dishTotals.get(dishKey);
      if (existing) {
        existing.quantity += qty;
        existing.revenueFc += lineRev;
      } else {
        dishTotals.set(dishKey, {
          key: dishKey,
          name: line.name,
          quantity: qty,
          revenueFc: lineRev,
        });
      }
    }
  }

  const topDishes = Array.from(dishTotals.values())
    .sort((a, b) => b.quantity - a.quantity || b.revenueFc - a.revenueFc)
    .slice(0, 8);

  // Last 14 calendar days
  const dayFormatter = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit' });
  const dailySeries: SalesSeriesPoint[] = [];
  for (let offset = 13; offset >= 0; offset -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = toLocalDateKey(d);
    const bucket = dayTotals.get(key);
    dailySeries.push({
      key,
      label: dayFormatter.format(d),
      ordersCount: bucket?.ordersCount ?? 0,
      revenueFc: bucket?.revenueFc ?? 0,
    });
  }

  // Last 8 weeks (Monday-based)
  const currentWeekMonday = getMondayStart(now);
  const weeklySeries: SalesSeriesPoint[] = [];
  for (let offset = 7; offset >= 0; offset -= 1) {
    const monday = new Date(
      currentWeekMonday.getFullYear(),
      currentWeekMonday.getMonth(),
      currentWeekMonday.getDate() - offset * 7
    );
    const key = toLocalDateKey(monday);
    const bucket = weekTotals.get(key);
    weeklySeries.push({
      key,
      label: dayFormatter.format(monday),
      ordersCount: bucket?.ordersCount ?? 0,
      revenueFc: bucket?.revenueFc ?? 0,
    });
  }

  // Last 6 months
  const monthFormatter = new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit' });
  const monthlySeries: SalesSeriesPoint[] = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const m = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const key = toMonthKey(m);
    const bucket = monthTotals.get(key);
    monthlySeries.push({
      key,
      label: monthFormatter.format(m),
      ordersCount: bucket?.ordersCount ?? 0,
      revenueFc: bucket?.revenueFc ?? 0,
    });
  }

  return {
    totalOrdersReceived: orders.length,
    validOrdersCount,
    todayOrdersCount,
    todayRevenueFc,
    inProgressCount,
    servedCount,
    cancelledCount,
    totalRevenueFc,
    topDishes,
    dailySeries,
    weeklySeries,
    monthlySeries,
  };
}
