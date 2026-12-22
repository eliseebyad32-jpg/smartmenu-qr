import {
  computeSourceHash,
  isTargetTranslationLanguage,
  isValidTranslationEntityType,
  isValidTranslationFieldName,
  TARGET_TRANSLATION_LANGUAGES,
} from '../src/services/translationHelpers.ts';
import type {
  ContentTranslationRecord,
  TargetTranslationLanguage,
  TranslationEntityType,
  TranslationFieldName,
} from '../src/types/menu.ts';

// All outbound calls to Gemini / paid AI models are strictly disabled to guarantee $0 cost.
export const EXTERNAL_TRANSLATION_ENABLED = false;
export const TRANSLATION_PROVIDER = 'disabled' as const;
export const GEMINI_TRANSLATION_MODEL = 'none';
export const MAX_FIELDS_PER_REQUEST = 24;
export const MAX_SOURCE_TEXT_LENGTH = 2000;

export const TRANSLATION_DISABLED_MESSAGE =
  'Traduction externe désactivée (aucun appel à Gemini ni à un modèle payant — 0 $ de frais). Les traductions déjà enregistrées dans Supabase restent affichées ; sinon le français ou l’anglais est utilisé en secours.';

export interface TranslationInputField {
  restaurantId: string | null;
  entityType: TranslationEntityType;
  entityId: string;
  fieldName: TranslationFieldName;
  fr: string;
  en: string;
  sourceHash?: string;
  brandName?: string;
  preserveAddress?: boolean;
  targetLanguages?: TargetTranslationLanguage[];
}

export interface TranslationBatchError {
  entityType: TranslationEntityType;
  entityId: string;
  fieldName: TranslationFieldName;
  message: string;
}

export interface TranslationBatchResult {
  records: ContentTranslationRecord[];
  model: string;
  provider: string;
  callsMade: number;
  failedFields: TranslationBatchError[];
}

export class TranslatorError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 500, code = 'TRANSLATOR_ERROR') {
    super(message);
    this.name = 'TranslatorError';
    this.status = status;
    this.code = code;
  }
}

export function isGeminiConfigured(): boolean {
  return false;
}

export function isExternalTranslationEnabled(): boolean {
  return EXTERNAL_TRANSLATION_ENABLED;
}

export function validateTranslationInputFields(rawFields: unknown): TranslationInputField[] {
  if (!Array.isArray(rawFields) || rawFields.length === 0) {
    throw new TranslatorError('fields must be a non-empty array.', 400, 'INVALID_PAYLOAD');
  }
  if (rawFields.length > MAX_FIELDS_PER_REQUEST) {
    throw new TranslatorError(
      `Too many fields in one request (max ${MAX_FIELDS_PER_REQUEST}).`,
      400,
      'BATCH_TOO_LARGE'
    );
  }

  const normalized: TranslationInputField[] = [];
  for (let i = 0; i < rawFields.length; i++) {
    const raw = rawFields[i] as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') {
      throw new TranslatorError(`Invalid field entry at index ${i}.`, 400, 'INVALID_FIELD');
    }

    const entityTypeRaw = typeof raw.entityType === 'string' ? raw.entityType.trim().toLowerCase() : '';
    const fieldNameRaw = typeof raw.fieldName === 'string' ? raw.fieldName.trim().toLowerCase() : '';
    const entityId = typeof raw.entityId === 'string' ? raw.entityId.trim() : '';
    const restIdRaw =
      raw.restaurantId === null || raw.restaurantId === undefined
        ? null
        : typeof raw.restaurantId === 'string'
        ? raw.restaurantId.trim() || null
        : null;

    if (!isValidTranslationEntityType(entityTypeRaw)) {
      throw new TranslatorError(`Invalid entityType at index ${i}.`, 400, 'INVALID_ENTITY_TYPE');
    }
    if (!isValidTranslationFieldName(fieldNameRaw)) {
      throw new TranslatorError(`Invalid fieldName at index ${i}.`, 400, 'INVALID_FIELD_NAME');
    }
    if (!entityId || entityId.length > 160) {
      throw new TranslatorError(`Invalid entityId at index ${i}.`, 400, 'INVALID_ENTITY_ID');
    }
    if (entityTypeRaw !== 'category' && !restIdRaw) {
      throw new TranslatorError(
        `restaurantId is required for ${entityTypeRaw} translations.`,
        400,
        'RESTAURANT_ID_REQUIRED'
      );
    }

    const fr = typeof raw.fr === 'string' ? raw.fr.trim() : '';
    const en = typeof raw.en === 'string' ? raw.en.trim() : '';
    if (!fr && !en) {
      continue;
    }
    if (fr.length > MAX_SOURCE_TEXT_LENGTH || en.length > MAX_SOURCE_TEXT_LENGTH) {
      throw new TranslatorError(
        `Text too long for ${entityTypeRaw}:${entityId}:${fieldNameRaw} (max ${MAX_SOURCE_TEXT_LENGTH} chars).`,
        400,
        'TEXT_TOO_LONG'
      );
    }

    let targetLanguages: TargetTranslationLanguage[] = [...TARGET_TRANSLATION_LANGUAGES];
    if (Array.isArray(raw.targetLanguages) && raw.targetLanguages.length > 0) {
      const filtered = raw.targetLanguages
        .filter((lang): lang is string => typeof lang === 'string')
        .map((lang) => lang.trim().toLowerCase())
        .filter(isTargetTranslationLanguage);
      targetLanguages = Array.from(new Set(filtered));
      if (targetLanguages.length === 0) {
        continue;
      }
    }

    const brandName =
      typeof raw.brandName === 'string' ? raw.brandName.trim().slice(0, 120) : undefined;
    const preserveAddress = Boolean(raw.preserveAddress || fieldNameRaw === 'address');

    normalized.push({
      restaurantId: restIdRaw,
      entityType: entityTypeRaw,
      entityId,
      fieldName: fieldNameRaw,
      fr,
      en,
      sourceHash: computeSourceHash({ fr, en }),
      ...(brandName ? { brandName } : {}),
      ...(preserveAddress ? { preserveAddress: true } : {}),
      targetLanguages,
    });
  }

  return normalized;
}

export async function translateFieldsBatch(
  _fields: TranslationInputField[]
): Promise<TranslationBatchResult> {
  // Hard stop: never perform outbound Gemini or paid model calls.
  throw new TranslatorError(TRANSLATION_DISABLED_MESSAGE, 503, 'TRANSLATION_ENGINE_DISABLED');
}
