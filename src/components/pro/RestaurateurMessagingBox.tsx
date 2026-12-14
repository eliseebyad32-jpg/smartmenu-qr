import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  RefreshCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { OrderSoundStatus } from '../../hooks/useRestaurantOrders';
import { RestaurantOrder } from '../../types/menu';
import { BrowserNotifStatus } from '../../utils/orderAlerts';

interface RestaurateurMessagingBoxProps {
  orders: RestaurantOrder[];
  unreadCount: number;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  updatingOrderIds: Record<string, boolean>;
  markingAllRead: boolean;
  soundStatus: OrderSoundStatus;
  notifStatus: BrowserNotifStatus;
  isOpen: boolean;
  onToggleOpen: () => void;
  onRefresh: () => void;
  onEnableAlerts: () => void;
  onToggleOrderRead: (orderId: string, nextRead: boolean) => void;
  onMarkAllRead: () => void;
}

export const RestaurateurMessagingBox: React.FC<RestaurateurMessagingBoxProps> = ({
  orders,
  unreadCount,
  loading,
  refreshing,
  error,
  updatingOrderIds,
  markingAllRead,
  soundStatus,
  notifStatus,
  isOpen,
  onToggleOpen,
  onRefresh,
  onEnableAlerts,
  onToggleOrderRead,
  onMarkAllRead,
}) => {
  const { language, t, pick, formatFC } = useLanguage();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const filteredOrders = useMemo(() => {
    if (filter === 'unread') {
      return orders.filter((order) => !order.isRead);
    }
    return orders;
  }, [filter, orders]);

  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'fr-FR', {
        dateStyle: 'short',
        timeStyle: 'short',
      }),
    [language]
  );

  const alertsActive = soundStatus === 'ready' && notifStatus === 'granted';

  return (
    <section
      id="restaurateur-messaging-box"
      aria-label={t.pro.messagingTitle}
      className="rounded-2xl bg-[#141418] border border-zinc-800 overflow-hidden"
    >
      {/* Prominent Bottom Launcher Row */}
      <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={isOpen}
          className="flex items-center gap-3.5 text-left cursor-pointer group flex-1 min-w-0"
        >
          <div className="w-11 h-11 rounded-xl bg-zinc-900 border border-zinc-700 flex items-center justify-center shrink-0 group-hover:border-red-500/60 transition-colors">
            <MessageSquare className="w-5 h-5 text-red-400" aria-hidden="true" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-display text-xl sm:text-2xl font-bold tracking-wide text-white">
                {t.pro.messagingTitle}
              </span>

              {unreadCount > 0 ? (
                <span
                  aria-label={`${unreadCount} ${t.pro.messagingUnreadSuffix}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-extrabold text-white tabular-nums"
                >
                  <span className="w-2 h-2 rounded-full bg-white" aria-hidden="true" />
                  <span>{unreadCount}</span>
                </span>
              ) : (
                <span className="inline-flex items-center rounded-full bg-zinc-900 border border-zinc-700 px-2.5 py-0.5 text-xs font-semibold text-zinc-400 tabular-nums">
                  0
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-zinc-400 mt-0.5 truncate">
              {t.pro.messagingSubtitle}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onEnableAlerts}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border text-xs font-medium cursor-pointer transition-colors ${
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
            <span>
              {alertsActive ? t.pro.messagingAlertsActive : t.pro.messagingEnableAlerts}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleOpen}
            aria-expanded={isOpen}
            aria-label={isOpen ? t.menu.close : t.pro.messagingTitle}
            className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 cursor-pointer"
          >
            {isOpen ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Expandable Order Inbox */}
      {isOpen && (
        <div className="border-t border-zinc-800 p-4 sm:p-5 space-y-4 bg-[#101014]">
          {/* Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1.5 bg-zinc-900 border border-zinc-800 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors tabular-nums ${
                  filter === 'all'
                    ? 'bg-red-600 text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {t.pro.messagingFilterAll} ({orders.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('unread')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors tabular-nums ${
                  filter === 'unread'
                    ? 'bg-red-600 text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {t.pro.messagingFilterUnread} ({unreadCount})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {unreadCount > 0 && (
                <button
                  type="button"
                  disabled={markingAllRead}
                  onClick={onMarkAllRead}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 disabled:opacity-50 cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  <span>{t.pro.messagingMarkAllRead}</span>
                </button>
              )}

              <button
                type="button"
                disabled={refreshing}
                onClick={onRefresh}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{t.pro.messagingRefreshBtn}</span>
              </button>
            </div>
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
              {filter === 'unread' ? t.pro.messagingEmptyUnread : t.pro.messagingEmpty}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredOrders.map((order) => {
                const isUpdating = Boolean(updatingOrderIds[order.id]);
                const formattedTime = dateFormatter.format(new Date(order.createdAt));

                return (
                  <article
                    key={order.id}
                    className={`rounded-xl border p-4 space-y-3 transition-colors ${
                      order.isRead
                        ? 'border-zinc-800 bg-zinc-900/60'
                        : 'border-red-500/50 bg-red-950/15'
                    }`}
                  >
                    {/* Card Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        {!order.isRead && (
                          <span
                            className="w-2.5 h-2.5 rounded-full bg-red-500 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <h4 className="font-display text-lg font-bold tracking-wide text-white">
                          {t.pro.messagingOrderPrefix} {order.tableNumber}
                        </h4>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                            order.isRead
                              ? 'bg-zinc-800 text-zinc-400'
                              : 'bg-red-600/25 border border-red-500/40 text-red-300'
                          }`}
                        >
                          {order.isRead
                            ? t.pro.messagingReadStatus
                            : t.pro.messagingUnreadStatus}
                        </span>
                      </div>

                      <time
                        dateTime={order.createdAt}
                        className="text-xs text-zinc-400 tabular-nums"
                      >
                        {formattedTime}
                      </time>
                    </div>

                    {/* Dish Lines */}
                    <ul className="divide-y divide-zinc-800/80 rounded-lg bg-zinc-950/70 border border-zinc-800/80 px-3.5">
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
                              <p className="text-xs text-amber-300/90 mt-0.5 italic">
                                {line.note}
                              </p>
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

                    {/* Footer Total + Mark Read Action */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <p className="text-sm sm:text-base font-extrabold text-white tabular-nums">
                        {t.pro.messagingTotalLabel} : {formatFC(order.totalFc)}
                      </p>

                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => onToggleOrderRead(order.id, !order.isRead)}
                        className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors ${
                          order.isRead
                            ? 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                            : 'bg-red-600 hover:bg-red-500 text-white'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {order.isRead
                            ? t.pro.messagingMarkUnread
                            : t.pro.messagingMarkRead}
                        </span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
