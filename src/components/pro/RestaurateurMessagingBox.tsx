import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  History,
  MessageSquare,
  RefreshCw,
  Search,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { OrderSoundStatus } from '../../hooks/useRestaurantOrders';
import { OrderStatus, Restaurant, RestaurantOrder } from '../../types/menu';
import { BrowserNotifStatus } from '../../utils/orderAlerts';
import { isTiptopLoungeTheme } from '../../utils/restaurantTheme';
import { toLocalDateKey } from '../../utils/salesAnalytics';

interface RestaurateurMessagingBoxProps {
  restaurant: Restaurant;
  orders: RestaurantOrder[];
  unreadCount: number;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  updatingOrderIds: Record<string, boolean>;
  markingAllRead: boolean;
  soundStatus: OrderSoundStatus;
  notifStatus: BrowserNotifStatus;
  onRefresh: () => void;
  onEnableAlerts: () => void;
  onToggleOrderRead: (orderId: string, nextRead: boolean) => void;
  onUpdateOrderStatus: (orderId: string, nextStatus: OrderStatus) => void;
  onMarkAllRead: () => void;
}

type InboxTab = 'active' | 'unread' | 'history';

const ALL_STATUSES: readonly OrderStatus[] = [
  'new',
  'accepted',
  'preparing',
  'ready',
  'served',
  'cancelled',
];

const ACTIVE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'new',
  'accepted',
  'preparing',
  'ready',
]);

export const RestaurateurMessagingBox: React.FC<RestaurateurMessagingBoxProps> = ({
  restaurant,
  orders,
  unreadCount,
  loading,
  refreshing,
  error,
  updatingOrderIds,
  markingAllRead,
  soundStatus,
  notifStatus,
  onRefresh,
  onEnableAlerts,
  onToggleOrderRead,
  onUpdateOrderStatus,
  onMarkAllRead,
}) => {
  const { language, t, pick, formatFC } = useLanguage();
  const [inboxTab, setInboxTab] = useState<InboxTab>('active');
  const [tableQuery, setTableQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');

  const isTiptop = isTiptopLoungeTheme(restaurant);

  const statusLabels: Record<OrderStatus, string> = useMemo(
    () => ({
      new: t.pro.orderStatusNew,
      accepted: t.pro.orderStatusAccepted,
      preparing: t.pro.orderStatusPreparing,
      ready: t.pro.orderStatusReady,
      served: t.pro.orderStatusServed,
      cancelled: t.pro.orderStatusCancelled,
    }),
    [
      t.pro.orderStatusAccepted,
      t.pro.orderStatusCancelled,
      t.pro.orderStatusNew,
      t.pro.orderStatusPreparing,
      t.pro.orderStatusReady,
      t.pro.orderStatusServed,
    ]
  );

  const activeCount = useMemo(
    () => orders.filter((o) => ACTIVE_STATUSES.has(o.status) || !o.isRead).length,
    [orders]
  );

  const filteredOrders = useMemo(() => {
    const cleanTable = tableQuery.trim().toLowerCase();
    return orders.filter((order) => {
      if (inboxTab === 'active' && !ACTIVE_STATUSES.has(order.status) && order.isRead) {
        return false;
      }
      if (inboxTab === 'unread' && order.isRead) {
        return false;
      }
      if (statusFilter !== 'all' && order.status !== statusFilter) {
        return false;
      }
      if (cleanTable && !order.tableNumber.toLowerCase().includes(cleanTable)) {
        return false;
      }
      if (dateFilter && toLocalDateKey(order.createdAt) !== dateFilter) {
        return false;
      }
      return true;
    });
  }, [dateFilter, inboxTab, orders, statusFilter, tableQuery]);

  const hasActiveSearchFilters =
    Boolean(tableQuery.trim()) || Boolean(dateFilter) || statusFilter !== 'all';

  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'fr-FR', {
        dateStyle: 'short',
        timeStyle: 'short',
      }),
    [language]
  );

  const alertsActive = soundStatus === 'ready' && notifStatus === 'granted';

  const getStatusBadgeClasses = (status: OrderStatus) => {
    switch (status) {
      case 'new':
        return 'bg-red-600/20 border-red-500/45 text-red-200';
      case 'accepted':
        return 'bg-sky-500/15 border-sky-500/40 text-sky-200';
      case 'preparing':
        return 'bg-amber-500/15 border-amber-500/40 text-amber-200';
      case 'ready':
        return 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200';
      case 'served':
        return isTiptop
          ? 'bg-[#263D35]/70 border-[#71877D]/50 text-[#F0E5D0]'
          : 'bg-zinc-800 border-zinc-700 text-zinc-200';
      case 'cancelled':
        return 'bg-rose-950/70 border-rose-700/50 text-rose-300';
    }
  };

  const activeSegClass = isTiptop
    ? 'bg-[#263D35] text-[#F0E5D0] border border-[#71877D]/60'
    : 'bg-red-600 text-white';

  return (
    <section
      id="restaurateur-messaging-box"
      aria-label={t.pro.messagingTitle}
      className={`rounded-2xl border overflow-hidden ${
        isTiptop
          ? 'bg-[#121D19] border-[#71877D]/45'
          : 'bg-[#101014] border-zinc-800'
      }`}
    >
      {/* Panel Header */}
      <div
        className={`px-5 py-4 border-b flex flex-wrap items-center justify-between gap-3 ${
          isTiptop ? 'border-[#71877D]/30 bg-[#172621]' : 'border-zinc-800 bg-[#141418]'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
              isTiptop
                ? 'bg-[#263D35] border-[#71877D]/60 text-[#F0E5D0]'
                : 'bg-zinc-900 border-zinc-700 text-red-400'
            }`}
          >
            <MessageSquare className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h3 className="font-display text-xl sm:text-2xl font-bold tracking-wide text-white">
                {t.pro.messagingTitle}
              </h3>
              {unreadCount > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-extrabold text-white tabular-nums">
                  <span>{unreadCount}</span>
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400 truncate">{t.pro.messagingSubtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onEnableAlerts}
            className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              alertsActive
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : soundStatus === 'blocked'
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25'
                  : 'bg-zinc-900 border-zinc-700 text-zinc-200 hover:bg-zinc-800'
            }`}
          >
            {alertsActive ? (
              <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Bell className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{alertsActive ? t.pro.messagingAlertsActive : t.pro.messagingEnableAlerts}</span>
          </button>

          {unreadCount > 0 && (
            <button
              type="button"
              disabled={markingAllRead}
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <CheckCheck className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>{t.pro.messagingMarkAllRead}</span>
            </button>
          )}

          <button
            type="button"
            disabled={refreshing}
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{t.pro.messagingRefreshBtn}</span>
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-4 sm:p-5 space-y-4">
        {/* Segmented Sub-Tabs: Live Tracking / Unread / Full Order History */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 bg-zinc-950/80 border border-zinc-800 rounded-xl p-1">
            <button
              type="button"
              onClick={() => setInboxTab('active')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                inboxTab === 'active' ? activeSegClass : 'text-zinc-400 hover:text-white'
              }`}
            >
              {t.pro.messagingTabActive} ({activeCount})
            </button>
            <button
              type="button"
              onClick={() => setInboxTab('unread')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                inboxTab === 'unread' ? activeSegClass : 'text-zinc-400 hover:text-white'
              }`}
            >
              {t.pro.messagingFilterUnread} ({unreadCount})
            </button>
            <button
              type="button"
              onClick={() => setInboxTab('history')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                inboxTab === 'history' ? activeSegClass : 'text-zinc-400 hover:text-white'
              }`}
            >
              <History className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {t.pro.messagingTabHistory} ({orders.length})
              </span>
            </button>
          </div>
        </div>

        {/* Search & Filter Controls (Table Number, Date, Final Status) */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-5 relative">
            <Search
              className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={tableQuery}
              onChange={(e) => setTableQuery(e.target.value)}
              placeholder={t.pro.messagingSearchTablePlaceholder}
              aria-label={t.pro.messagingSearchTablePlaceholder}
              className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
            />
          </div>

          <div className="sm:col-span-3">
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              aria-label={t.pro.messagingFilterDateLabel}
              className="w-full min-h-[40px] px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs sm:text-sm text-white focus:outline-none focus:border-zinc-600"
            />
          </div>

          <div className={hasActiveSearchFilters ? 'sm:col-span-2' : 'sm:col-span-4'}>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | OrderStatus)}
              aria-label={t.pro.messagingStatusLabel}
              className="w-full min-h-[40px] px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs sm:text-sm text-white focus:outline-none focus:border-zinc-600"
            >
              <option value="all">{t.pro.messagingFilterAllStatuses}</option>
              {ALL_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {statusLabels[status]}
                </option>
              ))}
            </select>
          </div>

          {hasActiveSearchFilters && (
            <div className="sm:col-span-2">
              <button
                type="button"
                onClick={() => {
                  setTableQuery('');
                  setDateFilter('');
                  setStatusFilter('all');
                }}
                className="w-full min-h-[40px] px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
              >
                {t.pro.messagingResetFilters}
              </button>
            </div>
          )}
        </div>

        {/* Sound / Browser Notification Fallback Notices */}
        {soundStatus === 'blocked' && (
          <button
            type="button"
            onClick={onEnableAlerts}
            className="w-full text-left rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-amber-200 hover:bg-amber-500/15 cursor-pointer"
          >
            <VolumeX className="w-4 h-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span>{t.pro.messagingSoundBlocked}</span>
          </button>
        )}

        {notifStatus === 'denied' && (
          <div className="rounded-xl bg-zinc-900 border border-zinc-800 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-zinc-400">
            <BellOff className="w-4 h-4 shrink-0 text-zinc-500" aria-hidden="true" />
            <span>{t.pro.messagingNotifDenied}</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-200">
            {error}
          </div>
        )}

        {loading && orders.length === 0 ? (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-6 text-center text-xs text-zinc-400">
            {t.menu.loadingMenu}
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-6 text-center text-sm text-zinc-400">
            {inboxTab === 'unread' ? t.pro.messagingEmptyUnread : t.pro.messagingEmpty}
          </div>
        ) : (
          <div className="space-y-3">
            {filteredOrders.map((order) => {
              const isUpdating = Boolean(updatingOrderIds[order.id]);
              const formattedTime = dateFormatter.format(new Date(order.createdAt));

              return (
                <article
                  key={order.id}
                  className={`rounded-xl border p-4 space-y-3.5 transition-colors ${
                    order.status === 'cancelled'
                      ? 'border-rose-900/50 bg-rose-950/10 opacity-85'
                      : !order.isRead
                        ? 'border-red-500/50 bg-red-950/15'
                        : isTiptop
                          ? 'border-[#71877D]/35 bg-[#16231E]'
                          : 'border-zinc-800 bg-zinc-900/60'
                  }`}
                >
                  {/* Card Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h4 className="font-display text-lg font-bold tracking-wide text-white">
                        {t.pro.messagingOrderPrefix} {order.tableNumber}
                      </h4>
                      <span
                        className={`rounded-md border px-2.5 py-0.5 text-[11px] font-bold ${getStatusBadgeClasses(order.status)}`}
                      >
                        {statusLabels[order.status]}
                      </span>
                      {!order.isRead && (
                        <span className="text-[11px] font-bold text-red-300">
                          · {t.pro.messagingUnreadStatus}
                        </span>
                      )}
                    </div>

                    <time
                      dateTime={order.createdAt}
                      className="text-xs text-zinc-400 tabular-nums"
                    >
                      {formattedTime}
                    </time>
                  </div>

                  {/* Dish Lines */}
                  <ul className="divide-y divide-zinc-800/80 border-y border-zinc-800/80">
                    {order.items.map((line, idx) => (
                      <li
                        key={`${order.id}-${line.itemId}-${idx}`}
                        className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-zinc-100">
                            <span className="font-bold text-white tabular-nums">
                              {line.quantity} ×
                            </span>{' '}
                            {pick(line.name)}
                          </p>
                          {line.note && (
                            <p className="text-xs text-amber-300/90 mt-0.5 italic">{line.note}</p>
                          )}
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-4 text-xs tabular-nums shrink-0">
                          <span className="text-zinc-400">
                            {t.pro.messagingUnitPrice} : {formatFC(line.unitPriceFc)}
                          </span>
                          <span className="font-semibold text-zinc-100">
                            {formatFC(line.lineTotalFc)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>

                  {/* Order Workflow Status Controls */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold text-zinc-400">
                      {t.pro.messagingStatusLabel}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {ALL_STATUSES.map((statusOption) => {
                        const active = order.status === statusOption;
                        const isCancel = statusOption === 'cancelled';
                        return (
                          <button
                            key={statusOption}
                            type="button"
                            disabled={isUpdating || active}
                            onClick={() => onUpdateOrderStatus(order.id, statusOption)}
                            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-default ${
                              active
                                ? isCancel
                                  ? 'bg-rose-700 text-white'
                                  : isTiptop
                                    ? 'bg-[#263D35] text-[#F0E5D0] border border-[#71877D]'
                                    : 'bg-red-600 text-white'
                                : isCancel
                                  ? 'bg-zinc-950/80 border border-rose-900/50 text-rose-300 hover:bg-rose-950/50 disabled:opacity-50'
                                  : 'bg-zinc-950/80 border border-zinc-800 text-zinc-300 hover:border-zinc-600 hover:text-white disabled:opacity-50'
                            }`}
                          >
                            {statusLabels[statusOption]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Footer Total + Read Toggle */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <p
                      className={`text-sm sm:text-base font-extrabold tabular-nums ${
                        order.status === 'cancelled'
                          ? 'text-zinc-500 line-through'
                          : 'text-white'
                      }`}
                    >
                      {t.pro.messagingTotalLabel} : {formatFC(order.totalFc)}
                    </p>

                    <button
                      type="button"
                      disabled={isUpdating}
                      onClick={() => onToggleOrderRead(order.id, !order.isRead)}
                      className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors ${
                        order.isRead
                          ? 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                          : 'bg-red-600 hover:bg-red-500 text-white'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {order.isRead ? t.pro.messagingMarkUnread : t.pro.messagingMarkRead}
                      </span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
