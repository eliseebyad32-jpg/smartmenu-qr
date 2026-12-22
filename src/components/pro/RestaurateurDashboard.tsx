import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BellRing,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Info,
  MessageSquare,
  Printer,
  QrCode,
  Save,
  Wifi,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { useRestaurantOrders } from '../../hooks/useRestaurantOrders';
import {
  fetchLocalServerInfo,
  fetchLocalWifiConfig,
  saveLocalWifiConfig,
} from '../../services/syncService';
import { Category, MenuItem, Restaurant } from '../../types/menu';
import {
  buildLocalConnectUrl,
  buildOnlineMenuUrl,
  buildWifiQrPayload,
  DualQrSettings,
  isRunningOnLocalOrigin,
  persistStoredDualQrSettings,
  readStoredDualQrSettings,
  WifiSecurityMode,
} from '../../utils/dualQr';
import { isOrderMessagingEnabled, isTiptopLoungeTheme } from '../../utils/restaurantTheme';
import { computeRestaurantSalesAnalytics } from '../../utils/salesAnalytics';
import { ProductManager } from './ProductManager';
import { RestaurateurMessagingBox } from './RestaurateurMessagingBox';
import { RestaurateurSalesDashboard } from './RestaurateurSalesDashboard';

interface RestaurateurDashboardProps {
  restaurant: Restaurant;
  categories: Category[];
  menuItems: MenuItem[];
  onSaveItem: (item: MenuItem, isNew: boolean) => void;
  onDeleteItem: (itemId: string) => void;
  onToggleAvailability: (itemId: string) => void;
  onAddCategory: (category: Category) => void;
  onUpdateCategory: (category: Category) => void;
  onDeleteCategory: (categoryId: string) => void;
  onOpenQr: (restaurant: Restaurant) => void;
  onOpenCustomerMenu: (restaurantId: string) => void;
}

const RESTAURATEUR_TAB_KEY = 'smartmenu_qr_restaurateur_tab_v1';

function readStoredDashboardTab(): 'products' | 'qr' {
  if (typeof window === 'undefined') return 'products';
  try {
    const raw = window.localStorage.getItem(RESTAURATEUR_TAB_KEY);
    return raw === 'qr' ? 'qr' : 'products';
  } catch {
    return 'products';
  }
}

export const RestaurateurDashboard: React.FC<RestaurateurDashboardProps> = ({
  restaurant,
  categories,
  menuItems,
  onSaveItem,
  onDeleteItem,
  onToggleAvailability,
  onAddCategory,
  onUpdateCategory,
  onDeleteCategory,
  onOpenQr,
  onOpenCustomerMenu,
}) => {
  const { language, t, formatFC } = useLanguage();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'products' | 'qr'>(() => readStoredDashboardTab());
  const [qrOnlinePreview, setQrOnlinePreview] = useState('');
  const [qrWifiPreview, setQrWifiPreview] = useState('');
  const [qrPortalPreview, setQrPortalPreview] = useState('');
  const [copiedKey, setCopiedKey] = useState<'online' | 'portal' | null>(null);
  const [lanBaseUrl, setLanBaseUrl] = useState<string | null>(null);
  const [localServerActive, setLocalServerActive] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [activeBottomPanel, setActiveBottomPanel] = useState<'messaging' | 'sales' | null>(null);

  const messagingEnabled = isOrderMessagingEnabled(restaurant);
  const isTiptop = isTiptopLoungeTheme(restaurant);
  const ordersState = useRestaurantOrders({
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    enabled: messagingEnabled,
  });

  const quickSalesSummary = useMemo(
    () =>
      messagingEnabled
        ? computeRestaurantSalesAnalytics(ordersState.orders, language)
        : null,
    [language, messagingEnabled, ordersState.orders]
  );

  const [settings, setSettings] = useState<DualQrSettings>(() =>
    readStoredDualQrSettings(restaurant.id)
  );

  useEffect(() => {
    setSettings(readStoredDualQrSettings(restaurant.id));
    setActiveBottomPanel(null);
  }, [restaurant.id]);

  useEffect(() => {
    try {
      window.localStorage.setItem(RESTAURATEUR_TAB_KEY, tab);
    } catch {
      // Ignore storage errors
    }
  }, [tab]);

  useEffect(() => {
    let active = true;
    fetchLocalServerInfo().then(async (info) => {
      if (!active || !info.active) return;
      setLocalServerActive(true);
      if (info.primaryLanUrl) {
        setLanBaseUrl(info.primaryLanUrl);
      }
      const serverCfg = await fetchLocalWifiConfig();
      if (!active) return;
      if (serverCfg) {
        setSettings((prev) => ({
          onlineBaseUrl: serverCfg.onlineBaseUrl || prev.onlineBaseUrl,
          wifiSsid: serverCfg.wifiSsid || prev.wifiSsid,
          wifiPassword: serverCfg.wifiPassword || prev.wifiPassword,
          wifiSecurity: serverCfg.wifiSecurity || prev.wifiSecurity,
          captivePortalEnabled: serverCfg.captivePortalEnabled,
        }));
      } else {
        setSettings((prev) => ({
          ...prev,
          onlineBaseUrl: prev.onlineBaseUrl || info.onlineBaseUrl || '',
          wifiSsid: prev.wifiSsid || info.wifiSsid || '',
          wifiSecurity: info.wifiSecurity || prev.wifiSecurity,
          captivePortalEnabled: info.captivePortalEnabled ?? prev.captivePortalEnabled,
        }));
      }
    });
    return () => {
      active = false;
    };
  }, [restaurant.id]);

  const onlineMenuUrl = buildOnlineMenuUrl(restaurant.slug, settings.onlineBaseUrl);
  const localPortalUrl = buildLocalConnectUrl(restaurant.slug, lanBaseUrl);
  const wifiPayload = buildWifiQrPayload(
    settings.wifiSsid,
    settings.wifiPassword,
    settings.wifiSecurity
  );

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(onlineMenuUrl, {
      width: 320,
      margin: 2,
      color: { dark: '#09090B', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrOnlinePreview(url);
      })
      .catch(() => {
        // Keep previously generated QR image intact
      });
    return () => {
      active = false;
    };
  }, [onlineMenuUrl]);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(localPortalUrl, {
      width: 320,
      margin: 2,
      color: { dark: '#09090B', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrPortalPreview(url);
      })
      .catch(() => {
        // Keep previously generated QR image intact
      });
    return () => {
      active = false;
    };
  }, [localPortalUrl]);

  useEffect(() => {
    if (!wifiPayload) {
      setQrWifiPreview('');
      return;
    }
    let active = true;
    QRCode.toDataURL(wifiPayload, {
      width: 320,
      margin: 2,
      color: { dark: '#09090B', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrWifiPreview(url);
      })
      .catch(() => {
        if (active) setQrWifiPreview('');
      });
    return () => {
      active = false;
    };
  }, [wifiPayload]);

  const scopedItems = menuItems.filter((m) => m.restaurantId === restaurant.id);
  const availableCount = scopedItems.filter((m) => m.isAvailable).length;
  const avgFC =
    scopedItems.length > 0
      ? Math.round(scopedItems.reduce((s, i) => s + i.priceFC, 0) / scopedItems.length)
      : 0;

  const handleDownloadPng = (dataUrl: string, filename: string) => {
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename;
    link.click();
    showToast(t.qr.downloadPng);
  };

  const handleCopy = async (value: string, key: 'online' | 'portal') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      showToast(t.qr.copied);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleSaveDualQrConfig = async () => {
    persistStoredDualQrSettings(restaurant.id, settings);
    if (!localServerActive) {
      showToast(t.qr.configSavedLocalOnly);
      return;
    }
    setSavingConfig(true);
    try {
      const res = await saveLocalWifiConfig({
        wifiSsid: settings.wifiSsid.trim(),
        wifiPassword: settings.wifiPassword,
        wifiSecurity: settings.wifiSecurity,
        onlineBaseUrl: settings.onlineBaseUrl.trim(),
        captivePortalEnabled: settings.captivePortalEnabled,
      });
      if (res.ok) {
        showToast(t.qr.configSavedServer);
      } else {
        showToast(t.qr.configSavedLocalOnly);
      }
    } finally {
      setSavingConfig(false);
    }
  };

  const localWithoutOnlineUrl = isRunningOnLocalOrigin() && !settings.onlineBaseUrl.trim();

  return (
    <div className="space-y-6">
      {/* Venue Summary Strip (read-only restaurant identity controlled by Super Admin) */}
      <div className="rounded-2xl bg-[#141418] border border-zinc-800 p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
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
              className="w-14 h-14 rounded-xl object-cover border border-zinc-700"
            />
          ) : (
            <div
              style={{ backgroundColor: restaurant.primaryColor }}
              className="w-14 h-14 rounded-xl flex items-center justify-center font-display text-2xl font-bold text-white"
            >
              {restaurant.name.charAt(0)}
            </div>
          )}
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
              {restaurant.name}
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400 tabular-nums">
              {scopedItems.length} {t.hero.statDishes} · {availableCount} {t.menu.available} ·{' '}
              {formatFC(avgFC)} ({t.pro.statsAvgPrice})
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenCustomerMenu(restaurant.id)}
          className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl bg-red-600 hover:bg-red-500 text-xs sm:text-sm font-semibold text-white cursor-pointer shrink-0"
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
                {t.pro.messagingTotalLabel} :{' '}
                {formatFC(ordersState.latestIncomingOrder.totalFc)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                void ordersState.unlockAudioOnly();
                setTab('products');
                setActiveBottomPanel('messaging');
                ordersState.dismissBanner();
                window.setTimeout(() => {
                  document
                    .getElementById('restaurateur-bottom-cards')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 60);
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

      {/* Sub-navigation Tabs (Products & Categories + Dual QR Codes) */}
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 pb-4">
        <button
          type="button"
          onClick={() => setTab('products')}
          className={`min-h-[42px] px-4 rounded-xl text-sm font-medium cursor-pointer ${
            tab === 'products'
              ? 'bg-red-600 text-white'
              : 'bg-[#141418] border border-zinc-800 text-zinc-300 hover:text-white'
          }`}
        >
          {t.pro.tabProducts}
        </button>

        <button
          type="button"
          onClick={() => setTab('qr')}
          className={`inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl text-sm font-medium cursor-pointer ${
            tab === 'qr'
              ? 'bg-red-600 text-white'
              : 'bg-[#141418] border border-zinc-800 text-zinc-300 hover:text-white'
          }`}
        >
          <QrCode className="w-4 h-4" aria-hidden="true" />
          <span>{t.pro.tabQr}</span>
        </button>
      </div>

      {tab === 'products' && (
        <div className="space-y-6">
          <ProductManager
            restaurant={restaurant}
            categories={categories}
            items={menuItems}
            onSaveItem={onSaveItem}
            onDeleteItem={onDeleteItem}
            onToggleAvailability={onToggleAvailability}
            onAddCategory={onAddCategory}
            onUpdateCategory={onUpdateCategory}
            onDeleteCategory={onDeleteCategory}
          />

          {messagingEnabled && (
            <div id="restaurateur-bottom-cards" className="space-y-4 pt-2">
              {/* Two Side-by-Side Large Cards: MESSAGERIE (left) & TABLEAU DE BORD DES VENTES (right) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
                {/* Left Card: MESSAGERIE */}
                <button
                  type="button"
                  aria-expanded={activeBottomPanel === 'messaging'}
                  onClick={() => {
                    void ordersState.unlockAudioOnly();
                    setActiveBottomPanel((prev) =>
                      prev === 'messaging' ? null : 'messaging'
                    );
                  }}
                  className={`rounded-2xl border p-5 sm:p-6 flex items-center gap-4 text-left cursor-pointer transition-colors ${
                    activeBottomPanel === 'messaging'
                      ? isTiptop
                        ? 'bg-[#1B2D26] border-[#D6C5A2]/70'
                        : 'bg-[#1B1618] border-red-500/70'
                      : isTiptop
                        ? 'bg-[#141F1B] border-[#71877D]/45 hover:border-[#D6C5A2]/60'
                        : 'bg-[#141418] border-zinc-800 hover:border-red-500/50'
                  }`}
                >
                  <div
                    className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border ${
                      isTiptop
                        ? 'bg-[#263D35] border-[#71877D]/60 text-[#F0E5D0]'
                        : 'bg-zinc-900 border-zinc-700 text-red-400'
                    }`}
                  >
                    <MessageSquare className="w-6 h-6" aria-hidden="true" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-display text-xl sm:text-2xl font-bold tracking-wide text-white">
                        {t.pro.messagingTitle}
                      </span>

                      {ordersState.unreadCount > 0 ? (
                        <span
                          aria-label={`${ordersState.unreadCount} ${t.pro.messagingUnreadSuffix}`}
                          className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-extrabold text-white tabular-nums"
                        >
                          <span className="w-2 h-2 rounded-full bg-white" aria-hidden="true" />
                          <span>{ordersState.unreadCount}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-zinc-900 border border-zinc-700 px-2.5 py-0.5 text-xs font-semibold text-zinc-400 tabular-nums">
                          0
                        </span>
                      )}
                    </div>
                    <p className="text-xs sm:text-sm text-zinc-400 mt-1 truncate">
                      {t.pro.messagingSubtitle}
                    </p>
                  </div>
                </button>

                {/* Right Card: TABLEAU DE BORD DES VENTES */}
                <button
                  type="button"
                  aria-expanded={activeBottomPanel === 'sales'}
                  onClick={() =>
                    setActiveBottomPanel((prev) => (prev === 'sales' ? null : 'sales'))
                  }
                  className={`rounded-2xl border p-5 sm:p-6 flex items-center gap-4 text-left cursor-pointer transition-colors ${
                    activeBottomPanel === 'sales'
                      ? isTiptop
                        ? 'bg-[#1B2D26] border-[#D6C5A2]/70'
                        : 'bg-[#1A1614] border-orange-500/70'
                      : isTiptop
                        ? 'bg-[#141F1B] border-[#71877D]/45 hover:border-[#D6C5A2]/60'
                        : 'bg-[#141418] border-zinc-800 hover:border-orange-500/50'
                  }`}
                >
                  <div
                    className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border ${
                      isTiptop
                        ? 'bg-[#263D35] border-[#71877D]/60 text-[#D6C5A2]'
                        : 'bg-zinc-900 border-zinc-700 text-orange-400'
                    }`}
                  >
                    <BarChart3 className="w-6 h-6" aria-hidden="true" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-display text-xl sm:text-2xl font-bold tracking-wide text-white">
                        {t.pro.salesDashboardTitle}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-zinc-400 mt-1 tabular-nums truncate">
                      {quickSalesSummary
                        ? `${t.pro.salesKpiTodayRevenue} : ${formatFC(quickSalesSummary.todayRevenueFc)} · ${quickSalesSummary.inProgressCount} ${t.pro.salesKpiInProgress.toLowerCase()}`
                        : t.pro.salesDashboardSubtitle}
                    </p>
                  </div>
                </button>
              </div>

              {activeBottomPanel === 'messaging' && (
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
                  onRefresh={() =>
                    void ordersState.refreshOrders({ manual: true, notifyNew: true })
                  }
                  onEnableAlerts={() => void ordersState.enableAlerts()}
                  onToggleOrderRead={(orderId, nextRead) =>
                    void ordersState.toggleOrderRead(orderId, nextRead)
                  }
                  onUpdateOrderStatus={(orderId, nextStatus) =>
                    void ordersState.updateOrderStatus(orderId, nextStatus)
                  }
                  onMarkAllRead={() => void ordersState.markAllOrdersRead()}
                />
              )}

              {activeBottomPanel === 'sales' && (
                <RestaurateurSalesDashboard
                  restaurant={restaurant}
                  orders={ordersState.orders}
                  loading={ordersState.loading}
                  refreshing={ordersState.refreshing}
                  error={ordersState.error}
                  onRefresh={() =>
                    void ordersState.refreshOrders({ manual: true, notifyNew: true })
                  }
                />
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'qr' && (
        <div className="space-y-6">
          <div className="rounded-2xl bg-[#141418] border border-zinc-800 p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-2xl sm:text-3xl font-bold text-white">
                  {t.qr.title}
                </h3>
                <p className="mt-1 text-sm text-zinc-400 leading-relaxed">{t.qr.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => onOpenQr(restaurant)}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-sm font-medium text-white cursor-pointer shrink-0"
              >
                <Printer className="w-4 h-4 text-orange-400" aria-hidden="true" />
                <span>{t.qr.printCard}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* QR 1 — Online Menu */}
              <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800 p-5 flex flex-col justify-between gap-4">
                <div className="flex flex-col sm:flex-row gap-5 items-center sm:items-start">
                  <div className="rounded-2xl bg-white p-3.5 text-center text-zinc-950 shadow-xl shrink-0">
                    {qrOnlinePreview ? (
                      <img
                        src={qrOnlinePreview}
                        alt={`QR 1 ${restaurant.name}`}
                        className="w-40 h-40 block"
                      />
                    ) : (
                      <div className="w-40 h-40 bg-zinc-200 animate-pulse" />
                    )}
                  </div>
                  <div className="space-y-2 text-center sm:text-left">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 border border-red-500/30 px-3 py-0.5 text-[11px] font-bold text-red-300">
                      <Globe className="w-3 h-3" aria-hidden="true" />
                      <span>{t.qr.qr1Badge}</span>
                    </span>
                    <h4 className="font-display text-xl font-bold text-white">{t.qr.qr1Title}</h4>
                    <p className="text-xs text-zinc-400 leading-relaxed">{t.qr.qr1Subtitle}</p>
                  </div>
                </div>

                <div className="rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 font-mono text-xs text-zinc-300 break-all">
                  {onlineMenuUrl}
                </div>

                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleCopy(onlineMenuUrl, 'online')}
                    className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl bg-zinc-950 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-white cursor-pointer"
                  >
                    {copiedKey === 'online' ? (
                      <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Copy className="w-4 h-4 text-zinc-300" aria-hidden="true" />
                    )}
                    <span>{copiedKey === 'online' ? t.qr.copied : t.qr.copyLink}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadPng(qrOnlinePreview, `smartmenu-qr1-online-${restaurant.slug}.png`)
                    }
                    className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" />
                    <span>{t.qr.downloadPng} (QR 1)</span>
                  </button>
                </div>
              </div>

              {/* QR 2 — Wi-Fi + Local Welcome Portal (/connect) */}
              <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800 p-5 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-0.5 text-[11px] font-bold text-emerald-300">
                      <Wifi className="w-3 h-3" aria-hidden="true" />
                      <span>{t.qr.qr2Badge}</span>
                    </span>
                    {settings.wifiSsid.trim() && (
                      <span className="text-xs font-mono text-emerald-300">
                        SSID: {settings.wifiSsid.trim()}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-2xl bg-white p-3 text-center text-zinc-950 shadow">
                      <p className="text-[11px] font-bold text-zinc-700 mb-1.5">
                        {t.qr.wifiJoinTab}
                      </p>
                      {qrWifiPreview ? (
                        <img
                          src={qrWifiPreview}
                          alt={`QR Wi-Fi ${settings.wifiSsid}`}
                          className="w-32 h-32 mx-auto block"
                        />
                      ) : (
                        <div className="w-32 h-32 mx-auto flex items-center justify-center rounded-lg border border-dashed border-zinc-300 text-[11px] text-zinc-500 p-2">
                          {t.qr.wifiMissingSsid}
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl bg-white p-3 text-center text-zinc-950 shadow">
                      <p className="text-[11px] font-bold text-zinc-700 mb-1.5">
                        {t.qr.wifiPortalTab}
                      </p>
                      {qrPortalPreview ? (
                        <img
                          src={qrPortalPreview}
                          alt={`QR Portail ${restaurant.name}`}
                          className="w-32 h-32 mx-auto block"
                        />
                      ) : (
                        <div className="w-32 h-32 mx-auto bg-zinc-200 animate-pulse" />
                      )}
                    </div>
                  </div>
                </div>

                <div className="rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 font-mono text-xs text-zinc-300 break-all">
                  {localPortalUrl}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(localPortalUrl, 'portal')}
                    className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-white cursor-pointer"
                  >
                    {copiedKey === 'portal' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-zinc-300" aria-hidden="true" />
                    )}
                    <span>{copiedKey === 'portal' ? t.qr.copied : t.qr.copyLink}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!qrWifiPreview}
                    onClick={() =>
                      handleDownloadPng(qrWifiPreview, `smartmenu-qr2-wifi-${restaurant.slug}.png`)
                    }
                    className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>PNG Wi-Fi</span>
                  </button>
                  <button
                    type="button"
                    disabled={!qrPortalPreview}
                    onClick={() =>
                      handleDownloadPng(
                        qrPortalPreview,
                        `smartmenu-qr2-portal-${restaurant.slug}.png`
                      )
                    }
                    className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>PNG Portail</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Dual QR & Local Wi-Fi Configuration Form */}
            <div className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-5 space-y-4">
              {localWithoutOnlineUrl && (
                <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
                  {t.qr.qr1LocalWarning}
                </p>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    {t.qr.qr1UrlLabel}
                  </label>
                  <input
                    type="url"
                    value={settings.onlineBaseUrl}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, onlineBaseUrl: e.target.value }))
                    }
                    placeholder={t.qr.qr1UrlPlaceholder}
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    {t.qr.wifiSsidLabel}
                  </label>
                  <input
                    type="text"
                    value={settings.wifiSsid}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, wifiSsid: e.target.value }))
                    }
                    placeholder={t.qr.wifiSsidPlaceholder}
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    {t.qr.wifiSecurityLabel}
                  </label>
                  <select
                    value={settings.wifiSecurity}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        wifiSecurity: e.target.value as WifiSecurityMode,
                      }))
                    }
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-orange-500"
                  >
                    <option value="WPA">{t.qr.wifiSecurityWpa}</option>
                    <option value="WEP">{t.qr.wifiSecurityWep}</option>
                    <option value="nopass">{t.qr.wifiSecurityOpen}</option>
                  </select>
                </div>

                {settings.wifiSecurity !== 'nopass' && (
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      {t.qr.wifiPasswordLabel}
                    </label>
                    <input
                      type="text"
                      value={settings.wifiPassword}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, wifiPassword: e.target.value }))
                      }
                      placeholder={t.qr.wifiPasswordPlaceholder}
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-orange-500"
                    />
                  </div>
                )}

                <div className="flex items-center gap-2 pt-4">
                  <input
                    id="dash-captive-toggle"
                    type="checkbox"
                    checked={settings.captivePortalEnabled}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        captivePortalEnabled: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 accent-orange-500"
                  />
                  <label htmlFor="dash-captive-toggle" className="text-xs text-zinc-300">
                    {t.qr.captiveRedirectLabel}
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <a
                  href={localPortalUrl}
                  target="_self"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-orange-400 hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{localPortalUrl}</span>
                </a>

                <button
                  type="button"
                  disabled={savingConfig}
                  onClick={handleSaveDualQrConfig}
                  className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs sm:text-sm font-semibold text-white cursor-pointer"
                >
                  <Save className="w-4 h-4" aria-hidden="true" />
                  <span>{savingConfig ? t.qr.savingConfig : t.qr.saveDualQrConfig}</span>
                </button>
              </div>
            </div>

            {/* Honest Windows 11 Captive Portal Explanation */}
            <div className="rounded-xl bg-zinc-900/50 border border-zinc-800 p-4 flex items-start gap-3">
              <Info className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-xs font-semibold text-zinc-200">{t.qr.captiveNoteTitle}</p>
                <p className="text-xs text-zinc-400 leading-relaxed">{t.qr.captiveNoteBody}</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
