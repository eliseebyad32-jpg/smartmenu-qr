import type {
  Category,
  ContentTranslationRecord,
  LocalizedText,
  MenuItem,
  Restaurant,
  TargetTranslationLanguage,
  TranslationEntityType,
  TranslationEntryMap,
  TranslationFieldName,
} from '../types/menu';

export const TARGET_TRANSLATION_LANGUAGES: ReadonlyArray<TargetTranslationLanguage> = [
  'pt',
  'zh',
  'it',
  'es',
  'de',
  'hi',
  'ar',
  'nl',
  'sv',
  'ja',
  'tr',
  'ru',
  'sw',
];

export const TARGET_LANGUAGE_NAMES: Record<TargetTranslationLanguage, string> = {
  pt: 'Portuguese (Português)',
  zh: 'Simplified Mandarin Chinese (简体中文)',
  it: 'Italian (Italiano)',
  es: 'Spanish (Español)',
  de: 'German (Deutsch)',
  hi: 'Hindi (हिन्दी)',
  ar: 'Arabic (العربية)',
  nl: 'Dutch (Nederlands)',
  sv: 'Swedish (Svenska)',
  ja: 'Japanese (日本語)',
  tr: 'Turkish (Türkçe)',
  ru: 'Russian (Русский)',
  sw: 'Swahili (Kiswahili)',
};

const TARGET_LANG_SET = new Set<string>(TARGET_TRANSLATION_LANGUAGES);

const ENTITY_TYPE_SET = new Set<string>(['restaurant', 'category', 'menu_item']);

const FIELD_NAME_SET = new Set<string>([
  'name',
  'description',
  'ingredients',
  'country',
  'address',
  'hours',
  'tagline',
  'demo_disclaimer',
]);

const INVALID_PLACEHOLDERS = new Set([
  '-',
  '--',
  '—',
  '–',
  '...',
  '…',
  'n/a',
  'na',
  'null',
  'undefined',
  'none',
]);

export function isTargetTranslationLanguage(value: string | null | undefined): value is TargetTranslationLanguage {
  if (!value) return false;
  return TARGET_LANG_SET.has(value.trim().toLowerCase());
}

export function isValidTranslationEntityType(value: string | null | undefined): value is TranslationEntityType {
  if (!value) return false;
  return ENTITY_TYPE_SET.has(value.trim().toLowerCase());
}

export function isValidTranslationFieldName(value: string | null | undefined): value is TranslationFieldName {
  if (!value) return false;
  return FIELD_NAME_SET.has(value.trim().toLowerCase());
}

export function isValidTranslatedText(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 4000) return false;
  if (INVALID_PLACEHOLDERS.has(trimmed.toLowerCase())) return false;
  return true;
}

export function makeTranslationKey(
  restaurantId: string | null | undefined,
  entityType: TranslationEntityType,
  entityId: string,
  fieldName: TranslationFieldName,
  lang: TargetTranslationLanguage
): string {
  const scope = restaurantId && restaurantId.trim() ? restaurantId.trim() : '__global__';
  return `${scope}::${entityType}::${entityId.trim()}::${fieldName}::${lang}`;
}

export function normalizeSourceText(source: LocalizedText | undefined | null): { fr: string; en: string } {
  return {
    fr: typeof source?.fr === 'string' ? source.fr.trim() : '',
    en: typeof source?.en === 'string' ? source.en.trim() : '',
  };
}

/**
 * Deterministic pure-TS FNV-1a dual-64 hash (hex, 16 chars) compatible with both
 * browser (including non-HTTPS local LAN IPs where crypto.subtle may be absent)
 * and Node.js server runtimes.
 */
export function computeSourceHash(source: LocalizedText | undefined | null): string {
  const norm = normalizeSourceText(source);
  const input = `v1\nFR:${norm.fr}\nEN:${norm.en}`;

  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  );
}

export interface TranslationSourceField {
  key: string;
  restaurantId: string | null;
  entityType: TranslationEntityType;
  entityId: string;
  fieldName: TranslationFieldName;
  fr: string;
  en: string;
  sourceHash: string;
  brandName?: string;
  preserveAddress?: boolean;
}

function pushFieldIfNonEmpty(
  out: TranslationSourceField[],
  params: {
    restaurantId: string | null;
    entityType: TranslationEntityType;
    entityId: string;
    fieldName: TranslationFieldName;
    value: LocalizedText | undefined | null;
    brandName?: string;
    preserveAddress?: boolean;
  }
): void {
  const norm = normalizeSourceText(params.value);
  if (!norm.fr && !norm.en) return;
  const sourceHash = computeSourceHash(norm);
  out.push({
    key: `${params.restaurantId ?? '__global__'}::${params.entityType}::${params.entityId}::${params.fieldName}`,
    restaurantId: params.restaurantId,
    entityType: params.entityType,
    entityId: params.entityId,
    fieldName: params.fieldName,
    fr: norm.fr,
    en: norm.en,
    sourceHash,
    ...(params.brandName ? { brandName: params.brandName } : {}),
    ...(params.preserveAddress ? { preserveAddress: true } : {}),
  });
}

export function extractRestaurantSourceFields(restaurant: Restaurant): TranslationSourceField[] {
  const fields: TranslationSourceField[] = [];
  const restId = restaurant.id;
  pushFieldIfNonEmpty(fields, {
    restaurantId: restId,
    entityType: 'restaurant',
    entityId: restId,
    fieldName: 'country',
    value: restaurant.country,
    brandName: restaurant.name,
  });
  pushFieldIfNonEmpty(fields, {
    restaurantId: restId,
    entityType: 'restaurant',
    entityId: restId,
    fieldName: 'address',
    value: restaurant.address,
    brandName: restaurant.name,
    preserveAddress: true,
  });
  pushFieldIfNonEmpty(fields, {
    restaurantId: restId,
    entityType: 'restaurant',
    entityId: restId,
    fieldName: 'hours',
    value: restaurant.hours,
    brandName: restaurant.name,
  });
  pushFieldIfNonEmpty(fields, {
    restaurantId: restId,
    entityType: 'restaurant',
    entityId: restId,
    fieldName: 'tagline',
    value: restaurant.tagline,
    brandName: restaurant.name,
  });
  pushFieldIfNonEmpty(fields, {
    restaurantId: restId,
    entityType: 'restaurant',
    entityId: restId,
    fieldName: 'description',
    value: restaurant.description,
    brandName: restaurant.name,
  });
  pushFieldIfNonEmpty(fields, {
    restaurantId: restId,
    entityType: 'restaurant',
    entityId: restId,
    fieldName: 'demo_disclaimer',
    value: restaurant.demoDisclaimer,
    brandName: restaurant.name,
  });
  return fields;
}

export function extractCategorySourceFields(
  category: Category,
  brandName?: string
): TranslationSourceField[] {
  const fields: TranslationSourceField[] = [];
  const restId = category.restaurantId?.trim() || null;
  pushFieldIfNonEmpty(fields, {
    restaurantId: restId,
    entityType: 'category',
    entityId: category.id,
    fieldName: 'name',
    value: category.name,
    brandName,
  });
  pushFieldIfNonEmpty(fields, {
    restaurantId: restId,
    entityType: 'category',
    entityId: category.id,
    fieldName: 'description',
    value: category.description,
    brandName,
  });
  return fields;
}

export function extractMenuItemSourceFields(
  item: MenuItem,
  brandName?: string
): TranslationSourceField[] {
  const fields: TranslationSourceField[] = [];
  pushFieldIfNonEmpty(fields, {
    restaurantId: item.restaurantId,
    entityType: 'menu_item',
    entityId: item.id,
    fieldName: 'name',
    value: item.name,
    brandName,
  });
  pushFieldIfNonEmpty(fields, {
    restaurantId: item.restaurantId,
    entityType: 'menu_item',
    entityId: item.id,
    fieldName: 'description',
    value: item.description,
    brandName,
  });
  pushFieldIfNonEmpty(fields, {
    restaurantId: item.restaurantId,
    entityType: 'menu_item',
    entityId: item.id,
    fieldName: 'ingredients',
    value: item.ingredients,
    brandName,
  });
  return fields;
}

export function buildTranslationEntryMap(
  records: ContentTranslationRecord[]
): TranslationEntryMap {
  const map: TranslationEntryMap = {};
  for (const rec of records) {
    if (!isValidTranslatedText(rec.translatedText)) continue;
    const key = makeTranslationKey(
      rec.restaurantId,
      rec.entityType,
      rec.entityId,
      rec.fieldName,
      rec.lang
    );
    map[key] = {
      text: rec.translatedText.trim(),
      sourceHash: rec.sourceHash,
    };
  }
  return map;
}

export function findMissingTargetLanguages(
  existingMap: TranslationEntryMap,
  field: TranslationSourceField
): TargetTranslationLanguage[] {
  const missing: TargetTranslationLanguage[] = [];
  for (const lang of TARGET_TRANSLATION_LANGUAGES) {
    const key = makeTranslationKey(
      field.restaurantId,
      field.entityType,
      field.entityId,
      field.fieldName,
      lang
    );
    const entry = existingMap[key];
    if (!entry || entry.sourceHash !== field.sourceHash || !isValidTranslatedText(entry.text)) {
      missing.push(lang);
    }
  }
  return missing;
}

export function lookupFieldTranslation(
  map: TranslationEntryMap,
  params: {
    restaurantId: string | null | undefined;
    entityType: TranslationEntityType;
    entityId: string;
    fieldName: TranslationFieldName;
    lang: TargetTranslationLanguage;
    fallback?: LocalizedText | string | null;
  }
): string | null {
  const exactKey = makeTranslationKey(
    params.restaurantId,
    params.entityType,
    params.entityId,
    params.fieldName,
    params.lang
  );
  const direct = map[exactKey];
  if (direct && isValidTranslatedText(direct.text)) {
    return direct.text.trim();
  }

  // Only categories may fall back to the shared __global__ scope
  if (params.entityType === 'category' && params.restaurantId) {
    const globalKey = makeTranslationKey(
      null,
      'category',
      params.entityId,
      params.fieldName,
      params.lang
    );
    const globalEntry = map[globalKey];
    if (globalEntry && isValidTranslatedText(globalEntry.text)) {
      return globalEntry.text.trim();
    }
  }

  return null;
}

export function computeRestaurantTranslationCoverage(
  restaurant: Restaurant,
  categories: Category[],
  menuItems: MenuItem[],
  existingMap: TranslationEntryMap
): {
  totalPairs: number;
  translatedPairs: number;
  missingFields: TranslationSourceField[];
  allFields: TranslationSourceField[];
  percent: number;
} {
  const scopedItems = menuItems.filter((item) => item.restaurantId === restaurant.id);
  const scopedCatIds = new Set(scopedItems.map((item) => item.categoryId));
  const scopedCategories = categories.filter(
    (cat) => cat.restaurantId === restaurant.id || (!cat.restaurantId && scopedCatIds.has(cat.id))
  );

  const allFields: TranslationSourceField[] = [
    ...extractRestaurantSourceFields(restaurant),
    ...scopedCategories.flatMap((cat) => extractCategorySourceFields(cat, restaurant.name)),
    ...scopedItems.flatMap((item) => extractMenuItemSourceFields(item, restaurant.name)),
  ];

  const missingFields: TranslationSourceField[] = [];
  let translatedPairs = 0;
  const totalPairs = allFields.length * TARGET_TRANSLATION_LANGUAGES.length;

  for (const field of allFields) {
    const missing = findMissingTargetLanguages(existingMap, field);
    translatedPairs += TARGET_TRANSLATION_LANGUAGES.length - missing.length;
    if (missing.length > 0) {
      missingFields.push(field);
    }
  }

  const percent = totalPairs === 0 ? 100 : Math.round((translatedPairs / totalPairs) * 100);
  return {
    totalPairs,
    translatedPairs,
    missingFields,
    allFields,
    percent,
  };
}
