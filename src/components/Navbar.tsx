import React, { useEffect, useRef, useState } from 'react';
import { Check, Globe, Menu, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { SUPPORTED_LANGUAGES } from '../i18n/languages';
import { AppView, Language } from '../types/menu';

interface NavbarProps {
  activeView: AppView;
  onNavigateView: (view: AppView, sectionId?: string) => void;
  loungeTheme?: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeView,
  onNavigateView,
  loungeTheme = false,
}) => {
  const { language, setLanguage, t } = useLanguage();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langDropdownRef = useRef<HTMLDivElement | null>(null);

  const isOtherLanguageActive = language !== 'fr' && language !== 'en';

  useEffect(() => {
    if (!langMenuOpen) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (
        langDropdownRef.current &&
        !langDropdownRef.current.contains(event.target as Node)
      ) {
        setLangMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLangMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [langMenuOpen]);

  const handleLinkClick = (view: AppView, sectionId?: string) => {
    setMobileMenuOpen(false);
    setLangMenuOpen(false);
    onNavigateView(view, sectionId);
  };

  const handleSelectLanguage = (code: Language) => {
    setLanguage(code);
    setLangMenuOpen(false);
  };

  return (
    <header
      className={
        loungeTheme
          ? 'sticky top-0 z-40 pt-[env(safe-area-inset-top)] border-b border-[#71877D]/45 bg-[#263D35]/95 backdrop-blur-md'
          : 'sticky top-0 z-40 pt-[env(safe-area-inset-top)] border-b border-zinc-800/80 bg-[#09090B]/90 backdrop-blur-md'
      }
    >
      <div className="mx-auto flex h-14 sm:h-16 max-w-7xl items-center justify-between gap-2 sm:gap-6 px-3 sm:px-6 lg:px-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => handleLinkClick('customer', 'top')}
          className={`font-display text-lg sm:text-2xl font-bold tracking-wider whitespace-nowrap shrink-0 cursor-pointer rounded ${
            loungeTheme
              ? 'text-[#F0E5D0] focus-visible:outline-2 focus-visible:outline-[#D6C5A2]'
              : 'text-white focus-visible:outline-2 focus-visible:outline-orange-500'
          }`}
        >
          SMARTMENU <span className={loungeTheme ? 'text-[#D6C5A2]' : 'text-orange-500'}>QR</span>
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        <nav
          aria-label={t.nav.mainNavAria}
          className={`hidden md:flex items-center gap-7 text-sm font-medium ${
            loungeTheme ? 'text-[#F0E5D0]/85' : 'text-zinc-300'
          }`}
        >
          <button
            type="button"
            onClick={() => handleLinkClick('customer', 'top')}
            className={`${
              loungeTheme ? 'hover:text-[#D6C5A2]' : 'hover:text-white'
            } transition-colors underline-offset-4 hover:underline whitespace-nowrap shrink-0 cursor-pointer py-2`}
          >
            {t.nav.home}
          </button>
          <button
            type="button"
            onClick={() => handleLinkClick('customer', 'specialties')}
            className={`${
              loungeTheme ? 'hover:text-[#D6C5A2]' : 'hover:text-white'
            } transition-colors underline-offset-4 hover:underline whitespace-nowrap shrink-0 cursor-pointer py-2`}
          >
            {t.nav.specialties}
          </button>
          <button
            type="button"
            onClick={() => handleLinkClick('customer', 'menu')}
            className={`${
              loungeTheme ? 'hover:text-[#D6C5A2]' : 'hover:text-white'
            } transition-colors underline-offset-4 hover:underline whitespace-nowrap shrink-0 cursor-pointer py-2`}
          >
            {t.nav.menu}
          </button>
          <button
            type="button"
            onClick={() => handleLinkClick('customer', 'location')}
            className={`${
              loungeTheme ? 'hover:text-[#D6C5A2]' : 'hover:text-white'
            } transition-colors underline-offset-4 hover:underline whitespace-nowrap shrink-0 cursor-pointer py-2`}
          >
            {t.nav.location}
          </button>
          <button
            type="button"
            onClick={() => handleLinkClick('pro')}
            className={`transition-colors underline-offset-4 hover:underline whitespace-nowrap shrink-0 cursor-pointer py-2 ${
              activeView === 'pro'
                ? loungeTheme
                  ? 'text-[#D6C5A2] font-semibold'
                  : 'text-orange-400 font-semibold'
                : loungeTheme
                ? 'hover:text-[#D6C5A2]'
                : 'hover:text-white'
            }`}
          >
            {t.nav.pro}
          </button>
        </nav>

        {/* Zone 3: Visible FR / EN Switcher + Globe 15-Language Dropdown + Mobile Drawer Trigger */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div ref={langDropdownRef} className="relative flex items-center gap-1.5">
            <div
              role="group"
              aria-label={t.languageSelector.buttonLabel}
              className={`inline-flex items-center rounded-lg p-0.5 border ${
                loungeTheme
                  ? 'bg-[#1C2E27] border-[#71877D]/45'
                  : 'bg-zinc-900 border-zinc-800'
              }`}
            >
              <button
                type="button"
                onClick={() => handleSelectLanguage('fr')}
                aria-pressed={language === 'fr'}
                className={`min-h-[34px] sm:min-h-[36px] px-2 sm:px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  language === 'fr'
                    ? loungeTheme
                      ? 'bg-[#D6C5A2] text-[#263D35] shadow-sm'
                      : 'bg-red-600 text-white shadow-sm'
                    : loungeTheme
                    ? 'text-[#F0E5D0]/80 hover:text-white'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                🇫🇷 FR
              </button>
              <button
                type="button"
                onClick={() => handleSelectLanguage('en')}
                aria-pressed={language === 'en'}
                className={`min-h-[34px] sm:min-h-[36px] px-2 sm:px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  language === 'en'
                    ? loungeTheme
                      ? 'bg-[#D6C5A2] text-[#263D35] shadow-sm'
                      : 'bg-red-600 text-white shadow-sm'
                    : loungeTheme
                    ? 'text-[#F0E5D0]/80 hover:text-white'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                🇬🇧 EN
              </button>
            </div>

            <button
              type="button"
              onClick={() => setLangMenuOpen((prev) => !prev)}
              aria-haspopup="listbox"
              aria-expanded={langMenuOpen}
              aria-label={t.languageSelector.buttonLabel}
              title={t.languageSelector.buttonLabel}
              className={`min-h-[36px] min-w-[36px] sm:min-h-[38px] sm:min-w-[38px] px-2 inline-flex items-center justify-center gap-1 rounded-lg border transition-colors shrink-0 cursor-pointer ${
                isOtherLanguageActive || langMenuOpen
                  ? loungeTheme
                    ? 'bg-[#D6C5A2] border-[#D6C5A2] text-[#263D35] shadow-sm'
                    : 'bg-red-600 border-red-500 text-white shadow-sm'
                  : loungeTheme
                  ? 'bg-[#1C2E27] border-[#71877D]/45 text-[#F0E5D0]/90 hover:text-white hover:border-[#D6C5A2]/70'
                  : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:text-white hover:border-zinc-700'
              }`}
            >
              <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />
              {isOtherLanguageActive && (
                <span className="hidden sm:inline text-[11px] font-bold uppercase leading-none">
                  {language}
                </span>
              )}
            </button>

            {langMenuOpen && (
              <div
                role="listbox"
                aria-label={t.languageSelector.title}
                className={`absolute top-full end-0 mt-2 w-60 max-w-[calc(100vw-1.5rem)] rounded-xl border shadow-2xl overflow-hidden z-50 ${
                  loungeTheme
                    ? 'bg-[#F0E5D0] border-[#71877D]/60 text-[#263D35]'
                    : 'bg-[#141418] border-zinc-800 text-zinc-100'
                }`}
              >
                <div
                  className={`px-3.5 py-2.5 border-b text-xs font-semibold flex items-center gap-2 ${
                    loungeTheme
                      ? 'border-[#71877D]/35 bg-[#E6D7B8] text-[#263D35]'
                      : 'border-zinc-800 bg-zinc-900/90 text-zinc-300'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{t.languageSelector.title}</span>
                </div>
                <div className="max-h-[65dvh] sm:max-h-80 overflow-y-auto sm-scroll-touch py-1">
                  {SUPPORTED_LANGUAGES.map((lang) => {
                    const isSelected = lang.code === language;
                    return (
                      <button
                        key={lang.code}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => handleSelectLanguage(lang.code)}
                        dir={lang.dir}
                        className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-sm text-start transition-colors cursor-pointer ${
                          isSelected
                            ? loungeTheme
                              ? 'bg-[#263D35] text-[#F0E5D0] font-semibold'
                              : 'bg-red-600/20 text-orange-300 font-semibold'
                            : loungeTheme
                            ? 'text-[#263D35] hover:bg-[#D6C5A2]/60'
                            : 'text-zinc-200 hover:bg-zinc-800/80'
                        }`}
                      >
                        <span className="truncate">{lang.nativeName}</span>
                        <span className="flex items-center gap-2 shrink-0" dir="ltr">
                          <span
                            className={`text-[10px] font-mono uppercase ${
                              isSelected
                                ? loungeTheme
                                  ? 'text-[#D6C5A2]'
                                  : 'text-orange-400'
                                : loungeTheme
                                ? 'text-[#543D2E]'
                                : 'text-zinc-500'
                            }`}
                          >
                            {lang.code}
                          </span>
                          {isSelected && (
                            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setLangMenuOpen(false);
              setMobileMenuOpen((prev) => !prev);
            }}
            aria-expanded={mobileMenuOpen}
            aria-label={mobileMenuOpen ? t.menu.close : t.nav.menuToggleAria}
            className={`md:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
              loungeTheme
                ? 'text-[#F0E5D0] hover:text-white hover:bg-[#1C2E27]'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
            }`}
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          className={`md:hidden border-t px-4 py-3 space-y-1 ${
            loungeTheme
              ? 'border-[#71877D]/40 bg-[#1C2E27]'
              : 'border-zinc-800 bg-[#0D0D10]'
          }`}
        >
          <button
            type="button"
            onClick={() => handleLinkClick('customer', 'top')}
            className={`w-full min-h-[44px] px-3 flex items-center text-start text-sm font-medium rounded-lg cursor-pointer ${
              loungeTheme
                ? 'text-[#F0E5D0] hover:bg-[#263D35]'
                : 'text-zinc-200 hover:bg-zinc-900'
            }`}
          >
            {t.nav.home}
          </button>
          <button
            type="button"
            onClick={() => handleLinkClick('customer', 'specialties')}
            className={`w-full min-h-[44px] px-3 flex items-center text-start text-sm font-medium rounded-lg cursor-pointer ${
              loungeTheme
                ? 'text-[#F0E5D0] hover:bg-[#263D35]'
                : 'text-zinc-200 hover:bg-zinc-900'
            }`}
          >
            {t.nav.specialties}
          </button>
          <button
            type="button"
            onClick={() => handleLinkClick('customer', 'menu')}
            className={`w-full min-h-[44px] px-3 flex items-center text-start text-sm font-medium rounded-lg cursor-pointer ${
              loungeTheme
                ? 'text-[#F0E5D0] hover:bg-[#263D35]'
                : 'text-zinc-200 hover:bg-zinc-900'
            }`}
          >
            {t.nav.menu}
          </button>
          <button
            type="button"
            onClick={() => handleLinkClick('customer', 'location')}
            className={`w-full min-h-[44px] px-3 flex items-center text-start text-sm font-medium rounded-lg cursor-pointer ${
              loungeTheme
                ? 'text-[#F0E5D0] hover:bg-[#263D35]'
                : 'text-zinc-200 hover:bg-zinc-900'
            }`}
          >
            {t.nav.location}
          </button>
          <button
            type="button"
            onClick={() => handleLinkClick('pro')}
            className={`w-full min-h-[44px] px-3 flex items-center text-start text-sm font-semibold rounded-lg cursor-pointer ${
              loungeTheme
                ? 'text-[#D6C5A2] hover:bg-[#263D35]'
                : 'text-orange-400 hover:bg-zinc-900'
            }`}
          >
            {t.nav.pro}
          </button>
        </div>
      )}
    </header>
  );
};
