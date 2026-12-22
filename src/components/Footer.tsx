import React from 'react';
import { useLanguage } from '../context/LanguageContext';
import { AppView, Restaurant } from '../types/menu';

interface FooterProps {
  onNavigateView: (view: AppView, sectionId?: string) => void;
  loungeTheme?: boolean;
  restaurant?: Restaurant | null;
}

export const Footer: React.FC<FooterProps> = ({
  onNavigateView,
  loungeTheme = false,
  restaurant = null,
}) => {
  const { t, pickField } = useLanguage();
  const isRocoMamas = !restaurant || restaurant.id === 'rocomamas-lubumbashi';
  const venueNotice = isRocoMamas
    ? t.footer.disclaimerBody
    : pickField(
        'restaurant',
        restaurant.id,
        'demo_disclaimer',
        restaurant.demoDisclaimer,
        restaurant.id
      ) || t.footer.genericDisclaimerBody;
  const venueNoticeTitle = isRocoMamas ? t.footer.disclaimerTitle : t.footer.genericDisclaimerTitle;

  return (
    <footer
      className={
        loungeTheme
          ? 'bg-[#263D35] border-t border-[#71877D]/45 py-12'
          : 'bg-[#070709] border-t border-zinc-800/80 py-12'
      }
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div
          className={`grid grid-cols-1 md:grid-cols-12 gap-8 pb-10 border-b ${
            loungeTheme ? 'border-[#71877D]/35' : 'border-zinc-800/80'
          }`}
        >
          <div className="md:col-span-5">
            <span
              className={`font-display text-2xl font-bold tracking-wider ${
                loungeTheme ? 'text-[#F0E5D0]' : 'text-white'
              }`}
            >
              SMARTMENU{' '}
              <span className={loungeTheme ? 'text-[#D6C5A2]' : 'text-orange-500'}>QR</span>
            </span>
            <p
              className={`mt-3 text-sm leading-relaxed max-w-sm ${
                loungeTheme ? 'text-[#F0E5D0]/85' : 'text-zinc-400'
              }`}
            >
              {t.footer.tagline}
            </p>
          </div>

          <div className="md:col-span-3">
            <p
              className={`text-xs font-semibold tracking-wide mb-3 ${
                loungeTheme ? 'text-[#D6C5A2]' : 'text-zinc-300'
              }`}
            >
              {t.footer.navigationTitle}
            </p>
            <ul
              className={`space-y-2 text-sm ${
                loungeTheme ? 'text-[#F0E5D0]/85' : 'text-zinc-400'
              }`}
            >
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateView('customer', 'top')}
                  className={`${
                    loungeTheme ? 'hover:text-[#D6C5A2]' : 'hover:text-white'
                  } transition-colors cursor-pointer`}
                >
                  {t.nav.home}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateView('customer', 'specialties')}
                  className={`${
                    loungeTheme ? 'hover:text-[#D6C5A2]' : 'hover:text-white'
                  } transition-colors cursor-pointer`}
                >
                  {t.nav.specialties}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateView('customer', 'menu')}
                  className={`${
                    loungeTheme ? 'hover:text-[#D6C5A2]' : 'hover:text-white'
                  } transition-colors cursor-pointer`}
                >
                  {t.nav.menu}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateView('pro')}
                  className={`${
                    loungeTheme ? 'hover:text-[#D6C5A2]' : 'hover:text-orange-400'
                  } transition-colors cursor-pointer`}
                >
                  {t.nav.pro}
                </button>
              </li>
            </ul>
          </div>

          <div className="md:col-span-4">
            <p
              className={`text-xs font-semibold tracking-wide mb-3 ${
                loungeTheme ? 'text-[#D6C5A2]' : 'text-zinc-300'
              }`}
            >
              {venueNoticeTitle}
            </p>
            <p
              className={`text-xs leading-relaxed ${
                loungeTheme ? 'text-[#F0E5D0]/80' : 'text-zinc-400'
              }`}
            >
              {venueNotice}
            </p>
          </div>
        </div>

        <div
          className={`pt-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs ${
            loungeTheme ? 'text-[#F0E5D0]/70' : 'text-zinc-500'
          }`}
        >
          <p>{t.footer.rights}</p>
          <p>© {new Date().getFullYear()} SMARTMENU QR</p>
        </div>
      </div>
    </footer>
  );
};
