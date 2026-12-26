import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BellRing,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Copy,
  RefreshCw,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { getLanguageLocale } from '../i18n/languages';
import {
  fetchCustomerOrderTrackingFromSupabase,
  subscribeToCustomerOrderTracking,
} from '../services/supabaseData';
import { CustomerOrderTracking, OrderStatus, Restaurant } from '../types/menu';
import {
  buildCustomerTrackingUrl,
  updateCustomerOrderReceiptStatus,
} from '../utils/customerOrderStorage';
import { copyTextToClipboard, sanitizeCustomerError } from '../utils/mobileCompat';
import { isTiptopLoungeTheme } from '../utils/restaurantTheme';

interface CustomerOrderTrackingPageProps {
  restaurant: Restaurant | null;
  orderId: string;
  trackingToken: string;
  initialOrder?: CustomerOrderTracking | null;
  onBackToMenu: () => void;
}

const PROGRESS_STEPS: ReadonlyArray<{
  status: Exclude<OrderStatus, 'cancelled'>;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { status: 'new', Icon: Clock },
  { status: 'accepted', Icon: CheckCircle2 },
  { status: 'preparing', Icon: ChefHat },
  { status: 'ready', Icon: BellRing },
  { status: 'served', Icon: UtensilsCrossed },
];

export const CustomerOrderTrackingPage: React.FC<CustomerOrderTrackingPageProps> = ({
  restaurant,
  orderId,
  trackingToken,
  initialOrder = null,
  onBackToMenu,
}) => {
  const { language, t, pickField, formatFC } = useLanguage();
  const { showToast } = useToast();

  const [order, setOrder] = useState<CustomerOrderTracking | null>(initialOrder);
  const [loading, setLoading] = useState<boolean>(!initialOrder);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [notFound, setNotFound] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  const mountedRef = useRef<boolean>(true);
  const orderRef = useRef<CustomerOrderTracking | null>(initialOrder);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (initialOrder && initialOrder.id === orderId) {
      setOrder(initialOrder);
      orderRef.current = initialOrder;
      setLoading(false);
      setNotFound(false);
    }
  }, [initialOrder, orderId]);

  const loungeTheme = isTiptopLoungeTheme(restaurant);

  const syncOrder = useCallback(
    async (silent = false) => {
      if (!orderId || !trackingToken) return;
      if (!silent) {
        setRefreshing(true);
      }
      try {
        const fetched = await fetchCustomerOrderTrackingFromSupabase(orderId, trackingToken);
        if (!mountedRef.current) return;
        if (!fetched) {
          if (!orderRef.current) {
            setNotFound(true);
          }
          setErrorMsg(null);
          return;
        }
        setNotFound(false);
        setErrorMsg(null);
        setOrder(fetched);
        orderRef.current = fetched;
        updateCustomerOrderReceiptStatus(fetched.restaurantId, fetched.id, fetched.status);
      } catch (err) {
        if (!mountedRef.current) return;
        if (!silent || !orderRef.current) {
          setErrorMsg(
            sanitizeCustomerError(err, t.toast.supabaseError, t.sync.statusOffline)
          );
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [orderId, trackingToken, t.toast.supabaseError, t.sync.statusOffline]
  );

  // Initial fetch + Supabase Realtime Broadcast subscription + resilient fallback polling
  useEffect(() => {
    void syncOrder(Boolean(orderRef.current));

    const unsubscribe = subscribeToCustomerOrderTracking(
      trackingToken,
      orderId,
      (liveUpdate) => {
        if (!mountedRef.current) return;
        setOrder((prev) => {
          if (!prev) return prev;
          const next: CustomerOrderTracking = {
            ...prev,
            status: liveUpdate.status,
            statusUpdatedAt: liveUpdate.statusUpdatedAt ?? new Date().toISOString(),
          };
          orderRef.current = next;
          updateCustomerOrderReceiptStatus(next.restaurantId, next.id, next.status);
          return next;
        });
        // Confirm full row state asynchronously in case other fields updated
        void syncOrder(true);
      }
    );

    const handleResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void syncOrder(true);
    };

    window.addEventListener('online', handleResume);
    window.addEventListener('focus', handleResume);
    document.addEventListener('visibilitychange', handleResume);

    const pollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const currentStatus = orderRef.current?.status;
      if (currentStatus === 'served' || currentStatus === 'cancelled') return;
      void syncOrder(true);
    }, 6_000);

    return () => {
      unsubscribe();
      window.clearInterval(pollTimer);
      window.removeEventListener('online', handleResume);
      window.removeEventListener('focus', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, [orderId, trackingToken, syncOrder]);

  const statusMeta = useMemo(() => {
    const status = order?.status ?? 'new';
    switch (status) {
      case 'accepted':
        return {
          label: t.pro.orderStatusAccepted,
          message: t.tracking.statusAcceptedMsg,
          stepIndex: 1,
          isCancelled: false,
        };
      case 'preparing':
        return {
          label: t.pro.orderStatusPreparing,
          message: t.tracking.statusPreparingMsg,
          stepIndex: 2,
          isCancelled: false,
        };
      case 'ready':
        return {
          label: t.pro.orderStatusReady,
          message: t.tracking.statusReadyMsg,
          stepIndex: 3,
          isCancelled: false,
        };
      case 'served':
        return {
          label: t.pro.orderStatusServed,
          message: t.tracking.statusServedMsg,
          stepIndex: 4,
          isCancelled: false,
        };
      case 'cancelled':
        return {
          label: t.pro.orderStatusCancelled,
          message: t.tracking.statusCancelledMsg,
          stepIndex: -1,
          isCancelled: true,
        };
      case 'new':
      default:
        return {
          label: t.pro.orderStatusNew,
          message: t.tracking.statusNewMsg,
          stepIndex: 0,
          isCancelled: false,
        };
    }
  }, [order?.status, t]);

  const stepLabel = (status: Exclude<OrderStatus, 'cancelled'>): string => {
    switch (status) {
      case 'new':
        return t.tracking.stepNew;
      case 'accepted':
        return t.tracking.stepAccepted;
      case 'preparing':
        return t.tracking.stepPreparing;
      case 'ready':
        return t.tracking.stepReady;
      case 'served':
        return t.tracking.stepServed;
    }
  };

  const formatTime = (iso?: string | null): string => {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat(getLanguageLocale(language), {
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  };

  const handleCopyTrackingLink = async () => {
    const slug = order?.restaurantSlug || restaurant?.slug || '';
    const link = buildCustomerTrackingUrl(slug, orderId, trackingToken);
    if (!link) return;
    const ok = await copyTextToClipboard(link);
    if (ok) {
      setCopiedLink(true);
      showToast(t.tracking.linkCopied, 'info');
      window.setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  const cardClass = loungeTheme
    ? 'rounded-2xl bg-[#F0E5D0] border border-[#71877D]/55 shadow-lg'
    : 'rounded-2xl bg-[#141418] border border-zinc-800 shadow-2xl';

  const nestedCardClass = loungeTheme
    ? 'rounded-xl bg-[#E6D7B8] border border-[#71877D]/45'
    : 'rounded-xl bg-[#18181D] border border-zinc-800/90';

  if (loading) {
    return (
      <main className="flex-1 mx-auto w-full max-w-2xl px-4 sm:px-6 py-10 sm:py-14">
        <div className={`${cardClass} p-8 text-center space-y-4`} aria-busy="true">
          <RefreshCw
            className={`w-8 h-8 mx-auto animate-spin ${
              loungeTheme ? 'text-[#263D35]' : 'text-orange-400'
            }`}
            aria-hidden="true"
          />
          <p
            className={`text-sm font-semibold ${
              loungeTheme ? 'text-[#263D35]' : 'text-zinc-200'
            }`}
          >
            {t.tracking.loadingTitle}
          </p>
        </div>
      </main>
    );
  }

  if (notFound || !order) {
    return (
      <main className="flex-1 mx-auto w-full max-w-xl px-4 sm:px-6 py-12 sm:py-16">
        <div className={`${cardClass} p-8 text-center space-y-5`}>
          <XCircle
            className={`w-11 h-11 mx-auto ${
              loungeTheme ? 'text-[#7C2D12]' : 'text-red-400'
            }`}
            aria-hidden="true"
          />
          <div className="space-y-2">
            <h1
              className={`font-display text-2xl sm:text-3xl font-bold ${
                loungeTheme ? 'text-[#263D35]' : 'text-white'
              }`}
            >
              {t.tracking.notFoundTitle}
            </h1>
            <p
              className={`text-sm leading-relaxed ${
                loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-400'
              }`}
            >
              {errorMsg || t.tracking.notFoundBody}
            </p>
          </div>
          <button
            type="button"
            onClick={onBackToMenu}
            style={
              loungeTheme
                ? undefined
                : { backgroundColor: restaurant?.primaryColor || '#DC2626' }
            }
            className={
              loungeTheme
                ? 'inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#263D35] hover:bg-[#1D3029] text-sm font-semibold text-[#F0E5D0] cursor-pointer'
                : 'inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white hover:opacity-90 cursor-pointer'
            }
          >
            <ArrowLeft className="w-4 h-4 rtl:rotate-180" aria-hidden="true" />
            <span>{t.tracking.backToMenuBtn}</span>
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 mx-auto w-full max-w-2xl px-4 sm:px-6 py-6 sm:py-10 space-y-5">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToMenu}
          className={
            loungeTheme
              ? 'inline-flex items-center gap-2 min-h-[42px] px-3.5 rounded-xl bg-[#F0E5D0] hover:bg-[#E6D7B8] border border-[#71877D]/55 text-xs sm:text-sm font-semibold text-[#263D35] cursor-pointer'
              : 'inline-flex items-center gap-2 min-h-[42px] px-3.5 rounded-xl bg-[#141418] hover:bg-zinc-800 border border-zinc-800 text-xs sm:text-sm font-semibold text-zinc-200 cursor-pointer'
          }
        >
          <ArrowLeft className="w-4 h-4 rtl:rotate-180" aria-hidden="true" />
          <span>{t.tracking.backToMenuBtn}</span>
        </button>

        <div className="flex items-center gap-2">
          <span
            className={
              loungeTheme
                ? 'inline-flex items-center gap-1.5 rounded-lg bg-[#263D35]/10 border border-[#71877D]/50 px-2.5 py-1.5 text-[11px] font-semibold text-[#263D35]'
                : 'inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300'
            }
          >
            <span
              className={`w-2 h-2 rounded-full ${
                order.status === 'served' || order.status === 'cancelled'
                  ? loungeTheme
                    ? 'bg-[#71877D]'
                    : 'bg-zinc-500'
                  : 'bg-emerald-500 animate-pulse'
              }`}
              aria-hidden="true"
            />
            <span>{t.tracking.liveBadge}</span>
          </span>

          <button
            type="button"
            onClick={() => void syncOrder(false)}
            disabled={refreshing}
            aria-label={t.tracking.refreshBtn}
            className={
              loungeTheme
                ? 'inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg bg-[#F0E5D0] hover:bg-[#E6D7B8] border border-[#71877D]/55 text-xs font-semibold text-[#263D35] disabled:opacity-60 cursor-pointer'
                : 'inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 disabled:opacity-60 cursor-pointer'
            }
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">{t.tracking.refreshBtn}</span>
          </button>
        </div>
      </div>

      {/* Main Status & Progress Card */}
      <section className={`${cardClass} p-5 sm:p-7 space-y-6`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p
              className={`text-[11px] font-bold uppercase tracking-[0.18em] ${
                loungeTheme ? 'text-[#543D2E]' : 'text-orange-400'
              }`}
            >
              {order.restaurantName || restaurant?.name} · {t.tracking.eyebrow}
            </p>
            <h1
              className={`font-display text-2xl sm:text-3xl font-bold ${
                loungeTheme ? 'text-[#263D35]' : 'text-white'
              }`}
            >
              {t.tracking.tableBadgePrefix} {order.tableNumber}
            </h1>
          </div>

          <div
            className={
              statusMeta.isCancelled
                ? loungeTheme
                  ? 'rounded-xl bg-[#7C2D12] px-3.5 py-2 text-xs font-bold text-[#F0E5D0]'
                  : 'rounded-xl bg-red-600/20 border border-red-500/40 px-3.5 py-2 text-xs font-bold text-red-300'
                : loungeTheme
                ? 'rounded-xl bg-[#263D35] px-3.5 py-2 text-xs font-bold text-[#F0E5D0]'
                : 'rounded-xl bg-emerald-500/15 border border-emerald-500/40 px-3.5 py-2 text-xs font-bold text-emerald-300'
            }
          >
            {statusMeta.label}
          </div>
        </div>

        {/* Exact Customer Status Message Banner */}
        <div
          role="status"
          aria-live="polite"
          className={
            statusMeta.isCancelled
              ? loungeTheme
                ? 'rounded-xl bg-[#7C2D12]/10 border border-[#7C2D12]/35 p-4 flex items-center gap-3'
                : 'rounded-xl bg-red-950/50 border border-red-700/50 p-4 flex items-center gap-3'
              : loungeTheme
              ? 'rounded-xl bg-[#E6D7B8] border border-[#263D35]/30 p-4 flex items-center gap-3'
              : 'rounded-xl bg-[#18181D] border border-zinc-800 p-4 flex items-center gap-3'
          }
        >
          {statusMeta.isCancelled ? (
            <XCircle
              className={`w-6 h-6 shrink-0 ${
                loungeTheme ? 'text-[#7C2D12]' : 'text-red-400'
              }`}
              aria-hidden="true"
            />
          ) : order.status === 'ready' ? (
            <BellRing
              className={`w-6 h-6 shrink-0 animate-bounce ${
                loungeTheme ? 'text-[#263D35]' : 'text-emerald-400'
              }`}
              aria-hidden="true"
            />
          ) : order.status === 'preparing' ? (
            <ChefHat
              className={`w-6 h-6 shrink-0 ${
                loungeTheme ? 'text-[#263D35]' : 'text-orange-400'
              }`}
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2
              className={`w-6 h-6 shrink-0 ${
                loungeTheme ? 'text-[#263D35]' : 'text-emerald-400'
              }`}
              aria-hidden="true"
            />
          )}

          <div className="min-w-0 flex-1">
            <p
              className={`text-base sm:text-lg font-bold leading-snug ${
                statusMeta.isCancelled
                  ? loungeTheme
                    ? 'text-[#7C2D12]'
                    : 'text-red-200'
                  : loungeTheme
                  ? 'text-[#263D35]'
                  : 'text-white'
              }`}
            >
              {statusMeta.message}
            </p>
            <p
              className={`mt-1 text-xs ${
                loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'
              }`}
            >
              {t.tracking.orderedAtLabel} {formatTime(order.createdAt)} ·{' '}
              {t.tracking.updatedAtLabel} {formatTime(order.statusUpdatedAt || order.createdAt)}
            </p>
          </div>
        </div>

        {/* Visual Step-by-Step Progress Bar */}
        {!statusMeta.isCancelled && (
          <div className="space-y-3">
            {/* Progress Track Bar */}
            <div
              className={`h-2 w-full rounded-full overflow-hidden ${
                loungeTheme ? 'bg-[#D6C5A2]' : 'bg-zinc-800'
              }`}
              aria-hidden="true"
            >
              <div
                style={{
                  width: `${Math.round(((statusMeta.stepIndex + 1) / PROGRESS_STEPS.length) * 100)}%`,
                  backgroundColor: loungeTheme
                    ? '#263D35'
                    : restaurant?.primaryColor || '#EA580C',
                }}
                className="h-full rounded-full transition-all duration-500 ease-out"
              />
            </div>

            {/* 5 Stage Nodes */}
            <ol className="grid grid-cols-5 gap-1.5 sm:gap-2">
              {PROGRESS_STEPS.map(({ status, Icon }, idx) => {
                const completed = idx <= statusMeta.stepIndex;
                const current = idx === statusMeta.stepIndex;
                return (
                  <li key={status} className="flex flex-col items-center text-center gap-1.5">
                    <div
                      className={
                        completed
                          ? loungeTheme
                            ? `w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#263D35] text-[#F0E5D0] flex items-center justify-center transition ${
                                current ? 'ring-2 ring-[#263D35]/40 ring-offset-2 ring-offset-[#F0E5D0]' : ''
                              }`
                            : `w-9 h-9 sm:w-10 sm:h-10 rounded-xl text-white flex items-center justify-center transition ${
                                current ? 'ring-2 ring-orange-400/50 ring-offset-2 ring-offset-[#141418]' : ''
                              }`
                          : loungeTheme
                          ? 'w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#E6D7B8] border border-[#71877D]/45 text-[#71877D] flex items-center justify-center'
                          : 'w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-600 flex items-center justify-center'
                      }
                      style={
                        completed && !loungeTheme
                          ? { backgroundColor: restaurant?.primaryColor || '#EA580C' }
                          : undefined
                      }
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <span
                      className={`text-[10px] sm:text-xs font-semibold leading-tight ${
                        current
                          ? loungeTheme
                            ? 'text-[#263D35]'
                            : 'text-white'
                          : completed
                          ? loungeTheme
                            ? 'text-[#3E2A1E]'
                            : 'text-zinc-300'
                          : loungeTheme
                          ? 'text-[#543D2E]/65'
                          : 'text-zinc-500'
                      }`}
                    >
                      {stepLabel(status)}
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        {/* Ordered Dishes & Total */}
        <div className={`${nestedCardClass} p-4 sm:p-5 space-y-3`}>
          <div className="flex items-center justify-between gap-2">
            <h2
              className={`text-xs font-bold uppercase tracking-wider ${
                loungeTheme ? 'text-[#263D35]' : 'text-zinc-300'
              }`}
            >
              {t.tracking.itemsTitle}
            </h2>
            <span
              className={`text-xs font-mono ${
                loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'
              }`}
            >
              {order.items.reduce((sum, l) => sum + l.quantity, 0)}
            </span>
          </div>

          <ul
            className={`divide-y ${
              loungeTheme ? 'divide-[#71877D]/30' : 'divide-zinc-800'
            }`}
          >
            {order.items.map((line, idx) => (
              <li key={`${line.itemId}-${idx}`} className="py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p
                    className={`text-sm font-semibold ${
                      loungeTheme ? 'text-[#263D35]' : 'text-white'
                    }`}
                  >
                    <span className="font-mono me-1.5">{line.quantity}×</span>
                    <span>{pickField('menu_item', line.itemId, 'name', line.name, order.restaurantId)}</span>
                  </p>
                  {line.note && (
                    <p
                      className={`mt-0.5 text-xs italic ${
                        loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'
                      }`}
                    >
                      {line.note}
                    </p>
                  )}
                </div>
                <span
                  dir="ltr"
                  className={`font-mono text-xs sm:text-sm font-semibold tabular-nums shrink-0 ${
                    loungeTheme ? 'text-[#263D35]' : 'text-orange-400'
                  }`}
                >
                  {formatFC(line.lineTotalFc)}
                </span>
              </li>
            ))}
          </ul>

          <div
            className={`pt-3 border-t flex items-center justify-between ${
              loungeTheme ? 'border-[#71877D]/45' : 'border-zinc-800'
            }`}
          >
            <span
              className={`text-sm font-bold ${
                loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-300'
              }`}
            >
              {t.tracking.totalLabel}
            </span>
            <span
              dir="ltr"
              className={`font-mono text-xl font-bold tabular-nums ${
                loungeTheme ? 'text-[#263D35]' : 'text-white'
              }`}
            >
              {formatFC(order.totalFc)}
            </span>
          </div>
        </div>

        {/* Secure Tracking Link Backup */}
        <div
          className={`pt-2 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            loungeTheme ? 'border-[#71877D]/35' : 'border-zinc-800/80'
          }`}
        >
          <p
            className={`text-xs leading-relaxed ${
              loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'
            }`}
          >
            {t.tracking.linkHint}
          </p>
          <button
            type="button"
            onClick={handleCopyTrackingLink}
            className={
              loungeTheme
                ? 'inline-flex items-center justify-center gap-2 min-h-[40px] px-4 rounded-xl bg-[#263D35] hover:bg-[#1D3029] text-xs font-semibold text-[#F0E5D0] shrink-0 cursor-pointer'
                : 'inline-flex items-center justify-center gap-2 min-h-[40px] px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white shrink-0 cursor-pointer'
            }
          >
            {copiedLink ? (
              <>
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t.tracking.linkCopied}</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t.tracking.copyLinkBtn}</span>
              </>
            )}
          </button>
        </div>
      </section>
    </main>
  );
};
