import React, { useMemo, useState } from 'react';
import { BarChart3, RefreshCw, TrendingUp } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { Restaurant, RestaurantOrder } from '../../types/menu';
import { isTiptopLoungeTheme } from '../../utils/restaurantTheme';
import { computeRestaurantSalesAnalytics } from '../../utils/salesAnalytics';

interface RestaurateurSalesDashboardProps {
  restaurant: Restaurant;
  orders: RestaurantOrder[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  onRefresh: () => void;
}

type SalesPeriod = 'day' | 'week' | 'month';

export const RestaurateurSalesDashboard: React.FC<RestaurateurSalesDashboardProps> = ({
  restaurant,
  orders,
  loading,
  refreshing,
  error,
  onRefresh,
}) => {
  const { language, t, pick, formatFC } = useLanguage();
  const [period, setPeriod] = useState<SalesPeriod>('day');
  const [selectedPointKey, setSelectedPointKey] = useState<string | null>(null);

  const isTiptop = isTiptopLoungeTheme(restaurant);

  const analytics = useMemo(
    () => computeRestaurantSalesAnalytics(orders, language),
    [language, orders]
  );

  const activeSeries = useMemo(() => {
    if (period === 'week') return analytics.weeklySeries;
    if (period === 'month') return analytics.monthlySeries;
    return analytics.dailySeries;
  }, [analytics.dailySeries, analytics.monthlySeries, analytics.weeklySeries, period]);

  const maxSeriesRevenue = useMemo(
    () => Math.max(1, ...activeSeries.map((pt) => pt.revenueFc)),
    [activeSeries]
  );

  const seriesTotalRevenue = useMemo(
    () => activeSeries.reduce((sum, pt) => sum + pt.revenueFc, 0),
    [activeSeries]
  );

  const seriesTotalOrders = useMemo(
    () => activeSeries.reduce((sum, pt) => sum + pt.ordersCount, 0),
    [activeSeries]
  );

  const maxDishQty = useMemo(
    () => Math.max(1, ...analytics.topDishes.map((d) => d.quantity)),
    [analytics.topDishes]
  );

  const activePoint = useMemo(() => {
    if (selectedPointKey) {
      const found = activeSeries.find((pt) => pt.key === selectedPointKey);
      if (found) return found;
    }
    return activeSeries[activeSeries.length - 1] ?? null;
  }, [activeSeries, selectedPointKey]);

  const accentBarClass = isTiptop ? 'bg-[#71877D]' : 'bg-red-500';
  const accentBarHighlightClass = isTiptop ? 'bg-[#D6C5A2]' : 'bg-orange-400';
  const accentTextClass = isTiptop ? 'text-[#D6C5A2]' : 'text-orange-400';
  const activeTabClass = isTiptop
    ? 'bg-[#263D35] text-[#F0E5D0] border border-[#71877D]/60'
    : 'bg-red-600 text-white';

  return (
    <section
      id="restaurateur-sales-dashboard"
      aria-label={t.pro.salesDashboardTitle}
      className={`rounded-2xl border overflow-hidden ${
        isTiptop
          ? 'bg-[#121D19] border-[#71877D]/45'
          : 'bg-[#101014] border-zinc-800'
      }`}
    >
      {/* Header */}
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
                : 'bg-zinc-900 border-zinc-700 text-orange-400'
            }`}
          >
            <BarChart3 className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="font-display text-xl sm:text-2xl font-bold tracking-wide text-white">
              {t.pro.salesDashboardTitle}
            </h3>
            <p className="text-xs text-zinc-400 truncate">{t.pro.salesDashboardSubtitle}</p>
          </div>
        </div>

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

      <div className="p-4 sm:p-6 space-y-6">
        {error && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-200">
            {error}
          </div>
        )}

        {loading && orders.length === 0 ? (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 text-center text-xs text-zinc-400">
            {t.menu.loadingMenu}
          </div>
        ) : (
          <>
            {/* 4-Column Flat KPI Strip */}
            <div
              className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 rounded-xl border divide-y sm:divide-y-0 sm:divide-x ${
                isTiptop
                  ? 'border-[#71877D]/35 bg-[#16231E] divide-[#71877D]/25'
                  : 'border-zinc-800 bg-[#141418] divide-zinc-800'
              }`}
            >
              <div className="p-4 space-y-1">
                <p className="text-xs font-medium text-zinc-400">{t.pro.salesKpiReceived}</p>
                <p className="font-mono text-2xl sm:text-3xl font-bold text-white tabular-nums">
                  {analytics.totalOrdersReceived}
                </p>
                <p className="text-[11px] text-zinc-400 tabular-nums">
                  {analytics.cancelledCount > 0
                    ? `${analytics.cancelledCount} ${t.pro.salesKpiCancelledNote}`
                    : `${analytics.validOrdersCount} ${t.pro.salesOrdersLabel}`}
                </p>
              </div>

              <div className="p-4 space-y-1">
                <p className="text-xs font-medium text-zinc-400">{t.pro.salesKpiTodayRevenue}</p>
                <p className={`font-mono text-2xl sm:text-3xl font-bold tabular-nums ${accentTextClass}`}>
                  {formatFC(analytics.todayRevenueFc)}
                </p>
                <p className="text-[11px] text-zinc-400 tabular-nums">
                  {analytics.todayOrdersCount}{' '}
                  {analytics.todayOrdersCount === 1
                    ? t.pro.salesOrderSingle
                    : t.pro.salesOrdersLabel}{' '}
                  · {t.pro.salesTodayLabel}
                </p>
              </div>

              <div className="p-4 space-y-1">
                <p className="text-xs font-medium text-zinc-400">{t.pro.salesKpiInProgress}</p>
                <p className="font-mono text-2xl sm:text-3xl font-bold text-amber-300 tabular-nums">
                  {analytics.inProgressCount}
                </p>
                <p className="text-[11px] text-zinc-400">
                  {t.pro.orderStatusNew} · {t.pro.orderStatusPreparing} · {t.pro.orderStatusReady}
                </p>
              </div>

              <div className="p-4 space-y-1">
                <p className="text-xs font-medium text-zinc-400">{t.pro.salesKpiServed}</p>
                <p className="font-mono text-2xl sm:text-3xl font-bold text-emerald-400 tabular-nums">
                  {analytics.servedCount}
                </p>
                <p className="text-[11px] text-zinc-400 tabular-nums">
                  {t.pro.salesKpiTotalRevenue} : {formatFC(analytics.totalRevenueFc)}
                </p>
              </div>
            </div>

            {/* Main Analytics Grid: Sales Evolution + Top Dishes */}
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
              {/* Left 3 cols: Day / Week / Month Sales Evolution */}
              <div
                className={`lg:col-span-3 rounded-xl border p-4 sm:p-5 space-y-4 ${
                  isTiptop
                    ? 'border-[#71877D]/35 bg-[#16231E]'
                    : 'border-zinc-800 bg-[#141418]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <TrendingUp className={`w-4 h-4 ${accentTextClass}`} aria-hidden="true" />
                    <h4 className="text-sm sm:text-base font-bold text-white">
                      {t.pro.salesEvolutionTitle}
                    </h4>
                  </div>

                  <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-zinc-950/80 border border-zinc-800">
                    {(
                      [
                        { id: 'day', label: t.pro.salesPeriodDay },
                        { id: 'week', label: t.pro.salesPeriodWeek },
                        { id: 'month', label: t.pro.salesPeriodMonth },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setPeriod(item.id);
                          setSelectedPointKey(null);
                        }}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                          period === item.id
                            ? activeTabClass
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Selected Period Highlight Summary */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-800/80 text-xs">
                  <div className="text-zinc-300 tabular-nums">
                    {activePoint ? (
                      <>
                        <span className="font-semibold text-white">{activePoint.label}</span>
                        <span className="mx-1.5 text-zinc-600">·</span>
                        <span>
                          {activePoint.ordersCount}{' '}
                          {activePoint.ordersCount === 1
                            ? t.pro.salesOrderSingle
                            : t.pro.salesOrdersLabel}
                        </span>
                        <span className="mx-1.5 text-zinc-600">·</span>
                        <span className={`font-mono font-bold ${accentTextClass}`}>
                          {formatFC(activePoint.revenueFc)}
                        </span>
                      </>
                    ) : null}
                  </div>
                  <div className="text-zinc-400 font-mono tabular-nums">
                    {seriesTotalOrders}{' '}
                    {seriesTotalOrders === 1 ? t.pro.salesOrderSingle : t.pro.salesOrdersLabel} ·{' '}
                    {formatFC(seriesTotalRevenue)}
                  </div>
                </div>

                {/* Responsive Column Chart */}
                {seriesTotalRevenue === 0 ? (
                  <div className="py-10 text-center text-xs text-zinc-400">
                    {t.pro.salesNoSalesPeriod}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div
                      className="h-44 flex items-end gap-1.5 sm:gap-2 pt-4 pb-1 border-b border-zinc-800/80"
                      role="img"
                      aria-label={t.pro.salesEvolutionTitle}
                    >
                      {activeSeries.map((pt) => {
                        const pct =
                          pt.revenueFc > 0
                            ? Math.max(8, Math.round((pt.revenueFc / maxSeriesRevenue) * 100))
                            : 3;
                        const isSelected = activePoint?.key === pt.key;
                        return (
                          <button
                            key={pt.key}
                            type="button"
                            onClick={() => setSelectedPointKey(pt.key)}
                            title={`${pt.label} : ${formatFC(pt.revenueFc)} (${pt.ordersCount})`}
                            className="flex-1 min-w-0 h-full flex flex-col justify-end items-center gap-1.5 group cursor-pointer focus:outline-none"
                          >
                            <div className="w-full flex-1 flex items-end justify-center">
                              <div
                                style={{ height: `${pct}%` }}
                                className={`w-full max-w-[34px] rounded-t-md transition-opacity ${
                                  pt.revenueFc === 0
                                    ? 'bg-zinc-800/60'
                                    : isSelected
                                      ? accentBarHighlightClass
                                      : `${accentBarClass} opacity-85 group-hover:opacity-100`
                                }`}
                              />
                            </div>
                            <span
                              className={`text-[10px] font-mono tabular-nums truncate w-full text-center ${
                                isSelected ? 'text-white font-bold' : 'text-zinc-500'
                              }`}
                            >
                              {pt.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Compact Tabular Breakdown of Non-Zero Periods (newest first) */}
                    <div className="max-h-48 overflow-y-auto divide-y divide-zinc-800/70 text-xs">
                      {[...activeSeries]
                        .reverse()
                        .filter((pt) => pt.ordersCount > 0 || pt.revenueFc > 0)
                        .map((pt) => (
                          <div
                            key={`row-${pt.key}`}
                            className="py-2 flex items-center justify-between gap-3"
                          >
                            <span className="font-mono text-zinc-300 tabular-nums">{pt.label}</span>
                            <div className="flex items-center gap-4 tabular-nums">
                              <span className="text-zinc-400">
                                {pt.ordersCount}{' '}
                                {pt.ordersCount === 1
                                  ? t.pro.salesOrderSingle
                                  : t.pro.salesOrdersLabel}
                              </span>
                              <span className="font-mono font-semibold text-white min-w-[96px] text-right">
                                {formatFC(pt.revenueFc)}
                              </span>
                            </div>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Right 2 cols: Top Ordered Dishes */}
              <div
                className={`lg:col-span-2 rounded-xl border p-4 sm:p-5 space-y-4 ${
                  isTiptop
                    ? 'border-[#71877D]/35 bg-[#16231E]'
                    : 'border-zinc-800 bg-[#141418]'
                }`}
              >
                <h4 className="text-sm sm:text-base font-bold text-white">
                  {t.pro.salesTopDishesTitle}
                </h4>

                {analytics.topDishes.length === 0 ? (
                  <p className="py-8 text-center text-xs text-zinc-400">
                    {t.pro.salesTopDishesEmpty}
                  </p>
                ) : (
                  <ul className="divide-y divide-zinc-800/70">
                    {analytics.topDishes.map((dish, idx) => {
                      const widthPct = Math.max(
                        10,
                        Math.round((dish.quantity / maxDishQty) * 100)
                      );
                      return (
                        <li key={dish.key} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <p className="text-xs sm:text-sm font-medium text-zinc-100 truncate">
                              <span className="font-mono text-zinc-500 mr-1.5 tabular-nums">
                                {idx + 1}.
                              </span>
                              {pick(dish.name)}
                            </p>
                            <span className="text-xs font-mono font-bold text-white tabular-nums shrink-0">
                              {dish.quantity} {t.pro.salesQtyOrdered}
                            </span>
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="flex-1 h-1.5 rounded-full bg-zinc-900 overflow-hidden">
                              <div
                                style={{ width: `${widthPct}%` }}
                                className={`h-full rounded-full ${accentBarClass}`}
                              />
                            </div>
                            <span className="text-[11px] font-mono text-zinc-400 tabular-nums shrink-0">
                              {formatFC(dish.revenueFc)}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
};
