import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { getLanguageDir, isSupportedLanguage } from '../i18n/languages';
import { getTranslations, TranslationSchema } from '../i18n/translations';
import {
  isTargetTranslationLanguage,
  lookupFieldTranslation,
} from '../services/translationHelpers';
import {
  Language,
  LocalizedText,
  TranslationEntityType,
  TranslationEntryMap,
  TranslationFieldName,
} from '../types/menu';

const STORAGE_KEY = 'smartmenu_qr_language';

interface LanguageContextValue {
  language: Language;
  setLanguage: (lang: Language) => void;
  dir: 'ltr' | 'rtl';
  isRtl: boolean;
  t: TranslationSchema;
  pick: (text?: LocalizedText | string | null) => string;
  pickField: (
    entityType: TranslationEntityType,
    entityId: string,
    fieldName: TranslationFieldName,
    fallback: LocalizedText | string | null | undefined,
    restaurantId?: string | null
  ) => string;
  activeTranslationRestaurantId: string | null;
  dynamicTranslations: TranslationEntryMap;
  setDynamicTranslationsContext: (restaurantId: string | null, entries: TranslationEntryMap) => void;
  formatFC: (price: number) => string;
}

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

function getInitialLanguage(): Language {
  if (typeof window === 'undefined') return 'fr';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isSupportedLanguage(saved)) return saved;
  } catch {
    // Ignore storage access errors in private browsing
  }
  return 'fr';
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(getInitialLanguage);
  const [activeTranslationRestaurantId, setActiveTranslationRestaurantId] = useState<string | null>(
    null
  );
  const [dynamicTranslations, setDynamicTranslations] = useState<TranslationEntryMap>({});

  const dir = getLanguageDir(language);
  const isRtl = dir === 'rtl';

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    try {
      window.localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const setDynamicTranslationsContext = useCallback(
    (restaurantId: string | null, entries: TranslationEntryMap) => {
      setActiveTranslationRestaurantId(restaurantId);
      setDynamicTranslations(entries);
    },
    []
  );

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language;
      document.documentElement.dir = dir;
    }
  }, [language, dir]);

  const t = useMemo(() => getTranslations(language), [language]);

  const pick = useCallback(
    (text?: LocalizedText | string | null): string => {
      if (!text) return '';
      if (typeof text === 'string') return text;
      if (language === 'fr') return text.fr || text.en || '';
      return text.en || text.fr || '';
    },
    [language]
  );

  const pickField = useCallback(
    (
      entityType: TranslationEntityType,
      entityId: string,
      fieldName: TranslationFieldName,
      fallback: LocalizedText | string | null | undefined,
      restaurantId?: string | null
    ): string => {
      if (!fallback) return '';
      if (typeof fallback === 'string') return fallback;

      if (language === 'fr') {
        return fallback.fr || fallback.en || '';
      }
      if (language === 'en') {
        return fallback.en || fallback.fr || '';
      }

      if (isTargetTranslationLanguage(language) && entityId) {
        const scopedRestId =
          restaurantId !== undefined ? restaurantId : activeTranslationRestaurantId;
        const translated = lookupFieldTranslation(dynamicTranslations, {
          restaurantId: scopedRestId,
          entityType,
          entityId,
          fieldName,
          lang: language,
          fallback,
        });
        if (translated) {
          return translated;
        }
      }

      // Safe fallback to English then French (never dashes, keys, or empty strings)
      return fallback.en || fallback.fr || '';
    },
    [language, activeTranslationRestaurantId, dynamicTranslations]
  );

  const formatFC = useCallback((price: number): string => {
    const safe = Number.isFinite(price) ? Math.round(price) : 0;
    return `${new Intl.NumberFormat('fr-FR').format(safe)} FC`;
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      setLanguage,
      dir,
      isRtl,
      t,
      pick,
      pickField,
      activeTranslationRestaurantId,
      dynamicTranslations,
      setDynamicTranslationsContext,
      formatFC,
    }),
    [
      language,
      setLanguage,
      dir,
      isRtl,
      t,
      pick,
      pickField,
      activeTranslationRestaurantId,
      dynamicTranslations,
      setDynamicTranslationsContext,
      formatFC,
    ]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return ctx;
}
