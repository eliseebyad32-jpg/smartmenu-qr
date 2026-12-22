import React from 'react';
import { Clock, MapPin, Phone, QrCode, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { SyncStatus } from '../services/syncService';
import { Restaurant } from '../types/menu';
import { isTiptopLoungeTheme } from '../utils/restaurantTheme';
import { PWAInstallButton } from './PWAInstallButton';

interface LocationSectionProps {
  restaurant: Restaurant;
  syncStatus: SyncStatus;
  onSyncNow: () => void;
  onOpenQr: () => void;
}

export const LocationSection: React.FC<LocationSectionProps> = ({
  restaurant,
  syncStatus,
  onSyncNow,
  onOpenQr,
}) => {
  const { t, pickField } = useLanguage();
  const loungeTheme = isTiptopLoungeTheme(restaurant);
  const isDemoVenue =
    restaurant.id === 'rocomamas-lubumbashi' ||
    (Boolean(restaurant.isDemo) && !loungeTheme);

  return (
    <section
      id="location"
      className={
        loungeTheme
          ? 'py-16 sm:py-20 bg-[#CEBC97] border-b border-[#71877D]/35 cv-auto'
          : 'py-16 sm:py-20 bg-[#09090B] border-b border-zinc-800/70 cv-auto'
      }
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Column: Location */}
          <div
            className={
              loungeTheme
                ? 'lg:col-span-7 rounded-2xl bg-[#F0E5D0] border border-[#71877D]/45 p-6 sm:p-8 flex flex-col justify-between shadow-sm'
                : 'lg:col-span-7 rounded-2xl bg-[#141418] border border-zinc-800 p-6 sm:p-8 flex flex-col justify-between'
            }
          >
            <div>
              <p
                className={`text-xs sm:text-sm font-semibold tracking-wide ${
                  loungeTheme ? 'text-[#263D35]' : 'text-orange-400'
                }`}
              >
                {isDemoVenue
                  ? t.location.eyebrow
                  : `${restaurant.city}, ${pickField('restaurant', restaurant.id, 'country', restaurant.country, restaurant.id)}`}
              </p>
              <h2
                style={{ textWrap: 'balance' }}
                className={`mt-1.5 font-display text-3xl sm:text-4xl font-bold tracking-tight ${
                  loungeTheme ? 'text-[#263D35]' : 'text-white'
                }`}
              >
                {restaurant.name}
              </h2>
              <p
                className={`mt-2.5 text-sm sm:text-base leading-relaxed ${
                  loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-400'
                }`}
              >
                {isDemoVenue
                  ? t.location.subtitle
                  : pickField('restaurant', restaurant.id, 'description', restaurant.description, restaurant.id)}
              </p>

              <div className="mt-8 space-y-5">
                <div className="flex items-start gap-3.5">
                  <MapPin
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      loungeTheme ? 'text-[#263D35]' : 'text-red-500'
                    }`}
                    aria-hidden="true"
                  />
                  <div>
                    <p
                      className={`text-xs font-medium ${
                        loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'
                      }`}
                    >
                      {isDemoVenue ? t.location.addressLabel : t.location.addressPlain}
                    </p>
                    <p
                      className={`mt-0.5 text-sm sm:text-base font-medium ${
                        loungeTheme ? 'text-[#263D35]' : 'text-zinc-100'
                      }`}
                    >
                      {pickField('restaurant', restaurant.id, 'address', restaurant.address, restaurant.id)}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3.5">
                  <Clock
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      loungeTheme ? 'text-[#263D35]' : 'text-orange-400'
                    }`}
                    aria-hidden="true"
                  />
                  <div>
                    <p
                      className={`text-xs font-medium ${
                        loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'
                      }`}
                    >
                      {t.location.hoursLabel}
                    </p>
                    <p
                      className={`mt-0.5 text-sm sm:text-base font-medium ${
                        loungeTheme ? 'text-[#263D35]' : 'text-zinc-100'
                      }`}
                    >
                      {pickField('restaurant', restaurant.id, 'hours', restaurant.hours, restaurant.id)}
                    </p>
                  </div>
                </div>

                {restaurant.phone && (
                  <div className="flex items-start gap-3.5">
                    <Phone
                      className={`w-5 h-5 shrink-0 mt-0.5 ${
                        loungeTheme ? 'text-[#263D35]' : 'text-zinc-400'
                      }`}
                      aria-hidden="true"
                    />
                    <div>
                      <p
                        className={`text-xs font-medium ${
                          loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'
                        }`}
                      >
                        {isDemoVenue ? t.location.phoneLabel : t.location.phonePlain}
                      </p>
                      <p
                        dir="ltr"
                        className={`mt-0.5 font-mono text-sm sm:text-base tabular-nums text-start ${
                          loungeTheme ? 'text-[#263D35]' : 'text-zinc-100'
                        }`}
                      >
                        {restaurant.phone}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div
              className={`mt-8 pt-6 border-t flex flex-wrap items-center gap-3 ${
                loungeTheme ? 'border-[#71877D]/35' : 'border-zinc-800/80'
              }`}
            >
              <button
                type="button"
                onClick={onOpenQr}
                className={
                  loungeTheme
                    ? 'inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-[#263D35] hover:bg-[#1D3029] text-sm font-semibold text-[#F0E5D0] transition-colors cursor-pointer'
                    : 'inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-semibold text-white transition-colors cursor-pointer'
                }
              >
                <QrCode className="w-4 h-4" aria-hidden="true" />
                <span>{t.hero.ctaQr}</span>
              </button>
              <PWAInstallButton loungeTheme={loungeTheme} />
            </div>
          </div>

          {/* Right Column: Online + Offline PWA & Sync Status Card */}
          <div
            className={
              loungeTheme
                ? 'lg:col-span-5 rounded-2xl bg-[#F0E5D0] border border-[#71877D]/45 p-6 sm:p-8 flex flex-col justify-between shadow-sm'
                : 'lg:col-span-5 rounded-2xl bg-[#141418] border border-zinc-800 p-6 sm:p-8 flex flex-col justify-between'
            }
          >
            <div>
              <div className="flex items-center justify-between gap-3">
                <div
                  className={
                    loungeTheme
                      ? 'w-11 h-11 rounded-xl bg-[#D6C5A2] border border-[#71877D]/45 flex items-center justify-center'
                      : 'w-11 h-11 rounded-xl bg-orange-500/10 border border-orange-500/30 flex items-center justify-center'
                  }
                >
                  {syncStatus === 'offline' ? (
                    <WifiOff
                      className={`w-5 h-5 ${loungeTheme ? 'text-[#7C2D12]' : 'text-orange-400'}`}
                      aria-hidden="true"
                    />
                  ) : syncStatus === 'syncing' ? (
                    <RefreshCw
                      className={`w-5 h-5 animate-spin ${
                        loungeTheme ? 'text-[#263D35]' : 'text-orange-400'
                      }`}
                      aria-hidden="true"
                    />
                  ) : (
                    <Wifi
                      className={`w-5 h-5 ${loungeTheme ? 'text-[#263D35]' : 'text-emerald-400'}`}
                      aria-hidden="true"
                    />
                  )}
                </div>

                <button
                  type="button"
                  onClick={onSyncNow}
                  className={
                    loungeTheme
                      ? 'inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-[#D6C5A2]/65 hover:bg-[#D6C5A2] border border-[#71877D]/50 text-xs font-medium text-[#263D35] cursor-pointer'
                      : 'inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 cursor-pointer'
                  }
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${loungeTheme ? 'text-[#263D35]' : 'text-orange-400'}`}
                    aria-hidden="true"
                  />
                  <span>{t.sync.syncNow}</span>
                </button>
              </div>

              <h3
                className={`mt-5 font-display text-2xl sm:text-3xl font-bold ${
                  loungeTheme ? 'text-[#263D35]' : 'text-white'
                }`}
              >
                {t.location.offlineTitle}
              </h3>

              <p
                className={`mt-2 text-xs font-medium ${
                  loungeTheme ? 'text-[#263D35]' : 'text-zinc-300'
                }`}
              >
                {syncStatus === 'offline'
                  ? t.sync.statusOffline
                  : syncStatus === 'syncing'
                  ? t.sync.statusSyncing
                  : syncStatus === 'error'
                  ? t.sync.statusError
                  : t.sync.statusOnline}
              </p>

              <p
                className={`mt-2.5 text-sm sm:text-base leading-relaxed ${
                  loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-300'
                }`}
              >
                {t.location.offlineBody}
              </p>
            </div>

            <div
              className={`mt-8 pt-6 border-t text-xs sm:text-sm leading-relaxed ${
                loungeTheme
                  ? 'border-[#71877D]/35 text-[#3E2A1E]'
                  : 'border-zinc-800/80 text-zinc-400'
              }`}
            >
              <p className={`font-semibold ${loungeTheme ? 'text-[#263D35]' : 'text-zinc-200'}`}>
                {restaurant.id === 'rocomamas-lubumbashi'
                  ? t.footer.disclaimerTitle
                  : t.footer.genericDisclaimerTitle}
              </p>
              <p className="mt-1">
                {restaurant.id === 'rocomamas-lubumbashi'
                  ? t.footer.disclaimerBody
                  : pickField('restaurant', restaurant.id, 'demo_disclaimer', restaurant.demoDisclaimer, restaurant.id) || t.footer.genericDisclaimerBody}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
