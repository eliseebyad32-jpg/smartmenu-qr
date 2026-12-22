import { Language } from '../types/menu';

export interface LanguageMeta {
  code: Language;
  nativeName: string;
  labelFr: string;
  dir: 'ltr' | 'rtl';
  locale: string;
}

export const SUPPORTED_LANGUAGES: ReadonlyArray<LanguageMeta> = [
  { code: 'fr', nativeName: 'Français', labelFr: 'Français', dir: 'ltr', locale: 'fr-FR' },
  { code: 'en', nativeName: 'English', labelFr: 'Anglais', dir: 'ltr', locale: 'en-US' },
  { code: 'pt', nativeName: 'Português', labelFr: 'Portugais', dir: 'ltr', locale: 'pt-PT' },
  { code: 'zh', nativeName: '简体中文', labelFr: 'Chinois mandarin simplifié', dir: 'ltr', locale: 'zh-CN' },
  { code: 'it', nativeName: 'Italiano', labelFr: 'Italien', dir: 'ltr', locale: 'it-IT' },
  { code: 'es', nativeName: 'Español', labelFr: 'Espagnol', dir: 'ltr', locale: 'es-ES' },
  { code: 'de', nativeName: 'Deutsch', labelFr: 'Allemand', dir: 'ltr', locale: 'de-DE' },
  { code: 'hi', nativeName: 'हिन्दी', labelFr: 'Hindi', dir: 'ltr', locale: 'hi-IN' },
  { code: 'ar', nativeName: 'العربية', labelFr: 'Arabe', dir: 'rtl', locale: 'ar' },
  { code: 'nl', nativeName: 'Nederlands', labelFr: 'Néerlandais', dir: 'ltr', locale: 'nl-NL' },
  { code: 'sv', nativeName: 'Svenska', labelFr: 'Suédois', dir: 'ltr', locale: 'sv-SE' },
  { code: 'ja', nativeName: '日本語', labelFr: 'Japonais', dir: 'ltr', locale: 'ja-JP' },
  { code: 'tr', nativeName: 'Türkçe', labelFr: 'Turc', dir: 'ltr', locale: 'tr-TR' },
  { code: 'ru', nativeName: 'Русский', labelFr: 'Russe', dir: 'ltr', locale: 'ru-RU' },
  { code: 'sw', nativeName: 'Kiswahili', labelFr: 'Swahili', dir: 'ltr', locale: 'sw-KE' },
];

const LANGUAGE_MAP: Record<Language, LanguageMeta> = SUPPORTED_LANGUAGES.reduce(
  (acc, meta) => {
    acc[meta.code] = meta;
    return acc;
  },
  {} as Record<Language, LanguageMeta>
);

export function isSupportedLanguage(value: string | null | undefined): value is Language {
  if (!value) return false;
  return Object.prototype.hasOwnProperty.call(LANGUAGE_MAP, value);
}

export function getLanguageMeta(language: Language): LanguageMeta {
  return LANGUAGE_MAP[language] ?? LANGUAGE_MAP.fr;
}

export function getLanguageDir(language: Language): 'ltr' | 'rtl' {
  return getLanguageMeta(language).dir;
}

export function getLanguageLocale(language: Language): string {
  return getLanguageMeta(language).locale;
}
