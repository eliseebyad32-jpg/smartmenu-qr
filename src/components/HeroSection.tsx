import React, { useEffect, useState } from 'react';
import { ArrowDown, QrCode, RefreshCw } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { Restaurant } from '../types/menu';
import { getRestaurantMonogram, shouldTryLocalImageMirror } from '../utils/mobileCompat';
import { isTiptopLoungeTheme, TIPTOP_DEFAULT_HERO_IMAGE } from '../utils/restaurantTheme';
import { CulinaryImage } from './CulinaryImage';

interface HeroSectionProps {
  restaurant: Restaurant;
  dishCount: number;
  categoryCount: number;
  isInitialLoading?: boolean;
  onExploreMenu: () => void;
  onOpenQr: () => void;
}

export const HeroSection: React.FC<HeroSectionProps> = ({
  restaurant,
  dishCount,
  categoryCount,
  isInitialLoading = false,
  onExploreMenu,
  onOpenQr,
}) => {
  const { t, pickField } = useLanguage();
  const [logoFailed, setLogoFailed] = useState(false);
  const loungeTheme = isTiptopLoungeTheme(restaurant);
  const primary = restaurant.primaryColor || '#DC2626';
  const secondary = restaurant.secondaryColor || '#F97316';
  const heroSrc = restaurant.heroImage || (loungeTheme ? TIPTOP_DEFAULT_HERO_IMAGE : '');
  const logoUrl = restaurant.logoUrl || '';
  const showLogoImage = Boolean(logoUrl && !logoFailed);

  useEffect(() => {
    setLogoFailed(false);
  }, [restaurant.id, restaurant.logoUrl]);

  return (
    <section
      id="top"
      className={
        loungeTheme
          ? 'relative overflow-hidden border-b border-[#71877D]/45 bg-[#263D35]'
          : 'relative overflow-hidden border-b border-zinc-800/80 bg-[#09090B]'
      }
    >
      <div className="relative min-h-[540px] lg:min-h-[640px] flex items-center">
        <div className="absolute inset-0">
          <CulinaryImage
            src={heroSrc}
            alt={restaurant.name}
            variant="hero"
            priority
            loungeTheme={loungeTheme}
            className="w-full h-full object-cover object-center"
          />
          <div
            aria-hidden="true"
            className={
              loungeTheme
                ? 'absolute inset-0 bg-gradient-to-r rtl:bg-gradient-to-l from-[#172621]/92 via-[#263D35]/62 to-[#172621]/20 pointer-events-none'
                : 'absolute inset-0 bg-gradient-to-r rtl:bg-gradient-to-l from-[#09090B]/90 via-[#09090B]/50 to-[#09090B]/15 pointer-events-none'
            }
          />
          <div
            aria-hidden="true"
            className={
              loungeTheme
                ? 'absolute inset-0 bg-gradient-to-t from-[#172621]/80 via-transparent to-[#172621]/25 pointer-events-none'
                : 'absolute inset-0 bg-gradient-to-t from-[#09090B]/75 via-transparent to-[#09090B]/20 pointer-events-none'
            }
          />
        </div>

        <div className="relative z-10 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-16 sm:py-24">
          <div className="max-w-2xl">
            <div className="mb-5 flex items-center gap-3">
              {showLogoImage ? (
                <img
                  src={logoUrl}
                  alt={restaurant.name}
                  width={64}
                  height={64}
                  loading="eager"
                  decoding="async"
                  fetchPriority="high"
                  referrerPolicy={logoUrl.startsWith('http') ? 'no-referrer' : undefined}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (
                      shouldTryLocalImageMirror(logoUrl) &&
                      !img.dataset.mirrorTried
                    ) {
                      img.dataset.mirrorTried = '1';
                      img.src = `/api/cached-image?url=${encodeURIComponent(logoUrl)}`;
                      return;
                    }
                    setLogoFailed(true);
                  }}
                  className={
                    loungeTheme
                      ? 'h-14 w-14 sm:h-16 sm:w-16 rounded-xl object-cover border border-[#D6C5A2]/50 bg-[#1C2E27] shadow-lg shrink-0'
                      : 'h-14 w-14 sm:h-16 sm:w-16 rounded-xl object-cover border border-zinc-700 bg-zinc-900 shadow-lg shrink-0'
                  }
                />
              ) : (
                <div
                  aria-hidden="true"
                  style={loungeTheme ? undefined : { borderColor: `${primary}66` }}
                  className={
                    loungeTheme
                      ? 'h-14 w-14 sm:h-16 sm:w-16 rounded-xl border border-[#D6C5A2]/50 bg-[#1C2E27] text-[#D6C5A2] shadow-lg shrink-0 flex items-center justify-center font-display text-xl font-bold tracking-wide'
                      : 'h-14 w-14 sm:h-16 sm:w-16 rounded-xl border bg-zinc-900/90 text-white shadow-lg shrink-0 flex items-center justify-center font-display text-xl font-bold tracking-wide'
                  }
                >
                  {getRestaurantMonogram(restaurant.name)}
                </div>
              )}

              {isInitialLoading && dishCount === 0 && (
                <span
                  role="status"
                  aria-live="polite"
                  className={
                    loungeTheme
                      ? 'inline-flex items-center gap-1.5 rounded-lg bg-[#1C2E27]/85 border border-[#D6C5A2]/35 px-2.5 py-1 text-xs font-medium text-[#F0E5D0]'
                      : 'inline-flex items-center gap-1.5 rounded-lg bg-zinc-900/85 border border-zinc-700/80 px-2.5 py-1 text-xs font-medium text-zinc-200'
                  }
                >
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                  <span>{t.menu.loadingMenu}</span>
                </span>
              )}
            </div>

            <p
              style={loungeTheme ? undefined : { color: secondary }}
              className={`text-xs sm:text-sm font-medium tracking-wide mb-3 ${
                loungeTheme ? 'text-[#D6C5A2]' : ''
              }`}
            >
              {pickField('restaurant', restaurant.id, 'demo_disclaimer', restaurant.demoDisclaimer, restaurant.id)}
            </p>

            <h1
              style={{ textWrap: 'balance' }}
              className={`font-display text-5xl sm:text-6xl lg:text-7xl font-bold tracking-tight leading-[0.98] ${
                loungeTheme ? 'text-[#F0E5D0] drop-shadow-sm' : 'text-white'
              }`}
            >
              {restaurant.name}
            </h1>

            <p
              style={{ textWrap: 'balance' }}
              className={`mt-4 text-lg sm:text-xl font-medium leading-snug ${
                loungeTheme ? 'text-[#D6C5A2]' : 'text-zinc-100'
              }`}
            >
              {pickField('restaurant', restaurant.id, 'tagline', restaurant.tagline, restaurant.id)}
            </p>

            <p
              className={`mt-4 text-sm sm:text-base leading-relaxed max-w-xl ${
                loungeTheme ? 'text-[#F0E5D0]/95' : 'text-zinc-300'
              }`}
            >
              {pickField('restaurant', restaurant.id, 'description', restaurant.description, restaurant.id)}
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <button
                type="button"
                onClick={onExploreMenu}
                style={
                  loungeTheme
                    ? undefined
                    : {
                        backgroundImage: `linear-gradient(to right, ${primary}, ${secondary})`,
                      }
                }
                className={
                  loungeTheme
                    ? 'inline-flex items-center justify-center gap-2.5 min-h-[48px] px-7 py-3 rounded-lg bg-[#D6C5A2] hover:bg-[#F0E5D0] text-sm sm:text-base font-semibold text-[#263D35] shadow-lg transition-all active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#F0E5D0]'
                    : 'inline-flex items-center justify-center gap-2.5 min-h-[48px] px-7 py-3 rounded-lg text-sm sm:text-base font-semibold text-white shadow-lg transition-transform active:scale-[0.98] hover:brightness-110 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-orange-400'
                }
              >
                <span>{t.hero.ctaMenu}</span>
                <ArrowDown className="w-4 h-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onOpenQr}
                className={
                  loungeTheme
                    ? 'inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-lg bg-[#263D35]/90 hover:bg-[#1D3029] border border-[#71877D]/70 text-sm sm:text-base font-medium text-[#F0E5D0] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#D6C5A2]'
                    : 'inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 text-sm sm:text-base font-medium text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-orange-400'
                }
              >
                <QrCode
                  className={`w-4 h-4 ${loungeTheme ? 'text-[#D6C5A2]' : ''}`}
                  style={loungeTheme ? undefined : { color: secondary }}
                  aria-hidden="true"
                />
                <span>{t.hero.ctaQr}</span>
              </button>
            </div>

            <div
              className={`mt-8 pt-6 border-t flex flex-wrap items-center gap-x-4 gap-y-2 text-xs sm:text-sm tabular-nums ${
                loungeTheme
                  ? 'border-[#71877D]/45 text-[#D6C5A2]/95'
                  : 'border-zinc-800/80 text-zinc-400'
              }`}
            >
              {isInitialLoading && dishCount === 0 ? (
                <span>{t.menu.loadingMenu}</span>
              ) : (
                <>
                  <span>
                    {categoryCount} {t.hero.statCategories}
                  </span>
                  <span aria-hidden="true" className={loungeTheme ? 'text-[#71877D]' : 'text-zinc-600'}>
                    ·
                  </span>
                  <span>
                    {dishCount} {t.hero.statDishes}
                  </span>
                </>
              )}
              <span aria-hidden="true" className={loungeTheme ? 'text-[#71877D]' : 'text-zinc-600'}>
                ·
              </span>
              <span>{t.hero.statOffline}</span>
              <span aria-hidden="true" className={loungeTheme ? 'text-[#71877D]' : 'text-zinc-600'}>
                ·
              </span>
              <span>
                {restaurant.city}, {pickField('restaurant', restaurant.id, 'country', restaurant.country, restaurant.id)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
