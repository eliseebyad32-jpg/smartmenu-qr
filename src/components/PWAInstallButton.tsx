import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  loungeTheme?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ loungeTheme = false }) => {
  const { t } = useLanguage();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={
          loungeTheme
            ? 'inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-[#D6C5A2]/50 border border-[#71877D]/60 hover:border-[#263D35] text-sm font-medium text-[#263D35] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#263D35]'
            : 'inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-zinc-900 border border-zinc-700 hover:border-orange-500 text-sm font-medium text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-orange-500'
        }
      >
        <Download
          className={`w-4 h-4 ${loungeTheme ? 'text-[#263D35]' : 'text-orange-500'}`}
          aria-hidden="true"
        />
        {t.location.installApp}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            loungeTheme
              ? 'inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-[#D6C5A2]/50 border border-[#71877D]/60 hover:border-[#263D35] text-sm font-medium text-[#263D35] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#263D35]'
              : 'inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-zinc-900 border border-zinc-700 hover:border-orange-500 text-sm font-medium text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-orange-500'
          }
        >
          <Share
            className={`w-4 h-4 ${loungeTheme ? 'text-[#263D35]' : 'text-orange-500'}`}
            aria-hidden="true"
          />
          {t.location.installApp}
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
          >
            <div
              className={
                loungeTheme
                  ? 'w-full max-w-sm rounded-2xl bg-[#F0E5D0] border border-[#71877D]/55 p-6 shadow-2xl'
                  : 'w-full max-w-sm rounded-2xl bg-[#141418] border border-zinc-800 p-6 shadow-2xl'
              }
            >
              <div className="flex items-start justify-between gap-4">
                <h3
                  id="ios-install-title"
                  className={`text-xl font-bold tracking-wide ${
                    loungeTheme ? 'text-[#263D35]' : 'text-white'
                  }`}
                >
                  {t.location.installIosTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label={t.menu.close}
                  className={`min-h-[44px] min-w-[44px] -mt-2 -mr-2 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    loungeTheme
                      ? 'text-[#543D2E] hover:text-[#263D35] hover:bg-[#D6C5A2]/50'
                      : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
                  }`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p
                className={`mt-3 text-sm leading-relaxed whitespace-pre-line ${
                  loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-300'
                }`}
              >
                {t.location.installIosSteps}
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className={
                  loungeTheme
                    ? 'mt-6 w-full min-h-[44px] rounded-lg bg-[#263D35] hover:bg-[#1D3029] text-sm font-semibold text-[#F0E5D0] transition-colors cursor-pointer'
                    : 'mt-6 w-full min-h-[44px] rounded-lg bg-red-600 hover:bg-red-500 text-sm font-semibold text-white transition-colors cursor-pointer'
                }
              >
                {t.menu.close}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
