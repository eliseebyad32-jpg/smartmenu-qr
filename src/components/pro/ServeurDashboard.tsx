import React from 'react';
import { BellRing, ConciergeBell, ExternalLink, X } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useRestaurantOrders } from '../../hooks/useRestaurantOrders';
import { Restaurant } from '../../types/menu';
import { isOrderMessagingEnabled, isTiptopLoungeTheme } from '../../utils/restaurantTheme';
import { RestaurateurMessagingBox } from './RestaurateurMessagingBox';

interface ServeurDashboardProps {
  restaurant: Restaurant;
  onOpenCustomerMenu: (restaurantId: string) => void;
}

/**
 * Isolated Waiter / Server ("serveur") workspace:
 * Grants access strictly to live order messaging & order status workflow
 * for the server's single assigned restaurant.
 * Deliberately omits sales analytics, revenues, menu/dish editing,
 * category/price management, QR configuration, and account administration.
 */
export const ServeurDashboard: React.FC<ServeurDashboardProps> = ({
  restaurant,
  onOpenCustomerMenu,
}) => {
  const { t, formatFC } = useLanguage();

  const messagingEnabled = isOrderMessagingEnabled(restaurant);
  const isTiptop = isTiptopLoungeTheme(restaurant);

  const ordersState = useRestaurantOrders({
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    enabled: messagingEnabled,
  });

  return (
    <div className="space-y-6">
      {/* Venue Header (read-only identity, zero sales/revenue/price stats) */}
      <div
        className={`rounded-2xl border p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
          isTiptop ? 'bg-[#121D19] border-[#71877D]/45' : 'bg-[#141418] border-zinc-800'
        }`}
      >
        <div className="flex items-center gap-4 min-w-0">
          {restaurant.logoUrl ? (
            <img
              src={restaurant.logoUrl}
              alt={restaurant.name}
              referrerPolicy="no-referrer"
              onError={(e) => {
                const img = e.currentTarget;
                if (restaurant.logoUrl?.startsWith('http') && !img.dataset.mirrorTried) {
                  img.dataset.mirrorTried = '1';
                  img.src = `/api/cached-image?url=${encodeURIComponent(restaurant.logoUrl)}`;
                  return;
                }
                img.style.display = 'none';
              }}
              className="w-14 h-14 rounded-xl object-cover border border-zinc-700 shrink-0"
            />
          ) : (
            <div
              style={{ backgroundColor: restaurant.primaryColor }}
              className="w-14 h-14 rounded-xl flex items-center justify-center font-display text-2xl font-bold text-white shrink-0"
            >
              {restaurant.name.charAt(0)}
            </div>
          )}

          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-400">
              <ConciergeBell className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.pro.serveurWorkspaceBadge}</span>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white truncate">
              {restaurant.name}
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400">{t.pro.serveurWorkspaceSubtitle}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenCustomerMenu(restaurant.id)}
          className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs sm:text-sm font-semibold text-white cursor-pointer shrink-0"
        >
          <span>{t.pro.viewCustomerMenu}</span>
          <ExternalLink className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Live Visual Incoming Order Alert Banner */}
      {messagingEnabled && ordersState.latestIncomingOrder && (
        <div
          role="status"
          className="rounded-2xl bg-red-600 text-white px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-red-400/50"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <BellRing className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold tracking-wide uppercase">
                {t.pro.messagingNewOrderBanner} · {t.pro.messagingOrderPrefix}{' '}
                {ordersState.latestIncomingOrder.tableNumber}
              </p>
              <p className="text-xs text-red-100 tabular-nums">
                {t.pro.messagingTotalLabel} : {formatFC(ordersState.latestIncomingOrder.totalFc)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                void ordersState.unlockAudioOnly();
                ordersState.dismissBanner();
                document
                  .getElementById('restaurateur-messaging-box')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="min-h-[36px] px-3.5 rounded-xl bg-white text-red-700 hover:bg-red-50 text-xs font-extrabold cursor-pointer"
            >
              {t.pro.messagingTitle}
            </button>
            <button
              type="button"
              onClick={ordersState.dismissBanner}
              aria-label={t.menu.close}
              className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Direct Order Messaging & Status Workflow (opened immediately for servers) */}
      {messagingEnabled ? (
        <RestaurateurMessagingBox
          restaurant={restaurant}
          orders={ordersState.orders}
          unreadCount={ordersState.unreadCount}
          loading={ordersState.loading}
          refreshing={ordersState.refreshing}
          error={ordersState.error}
          updatingOrderIds={ordersState.updatingOrderIds}
          markingAllRead={ordersState.markingAllRead}
          soundStatus={ordersState.soundStatus}
          notifStatus={ordersState.notifStatus}
          onRefresh={() => void ordersState.refreshOrders({ manual: true, notifyNew: true })}
          onEnableAlerts={() => void ordersState.enableAlerts()}
          onToggleOrderRead={(orderId, nextRead) =>
            void ordersState.toggleOrderRead(orderId, nextRead)
          }
          onUpdateOrderStatus={(orderId, nextStatus) =>
            void ordersState.updateOrderStatus(orderId, nextStatus)
          }
          onMarkAllRead={() => void ordersState.markAllOrdersRead()}
        />
      ) : (
        <div className="rounded-2xl bg-[#141418] border border-zinc-800 p-6 text-sm text-zinc-300">
          {t.pro.serveurMessagingUnavailable}
        </div>
      )}
    </div>
  );
};
