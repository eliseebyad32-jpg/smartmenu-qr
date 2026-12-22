import type { SupabaseClient } from '@supabase/supabase-js';
import {
  computeSourceHash,
  isTargetTranslationLanguage,
  isValidTranslatedText,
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

// Strict $0 configuration:
// - Gemini, gemini-helium, and ALL paid AI models remain completely disabled.
// - Only MyMemory Translated API in official FREE ANONYMOUS mode (no email, no key, no billing).
// - Hard daily ceiling of 4,500 chars/day UTC (safety margin below official 5,000/day anonymous limit).
// - Persistent atomic quota counter stored in Supabase PostgreSQL (never a local file).
export const TRANSLATION_PROVIDER = 'mymemory' as const;
export const TRANSLATION_MODEL = 'mymemory-free-anon' as const;
export const AI_MODELS_DISABLED = true;
export const MYMEMORY_ENDPOINT = 'https://api.mymemory.translated.net/get';
export const MYMEMORY_DAILY_CHAR_LIMIT = 4500;
export const MYMEMORY_MAX_QUERY_BYTES = 450;
export const MYMEMORY_TIMEOUT_MS = 8000;
export const MAX_FIELDS_PER_REQUEST = 12;
export const MAX_SOURCE_TEXT_LENGTH = 1500;

export const MYMEMORY_LANG_MAP: Record<TargetTranslationLanguage, string> = {
  pt: 'pt',
  zh: 'zh-CN', // MyMemory requires zh-CN for Simplified Mandarin Chinese
  it: 'it',
  es: 'es',
  de: 'de',
  hi: 'hi',
  ar: 'ar',
  nl: 'nl',
  sv: 'sv',
  ja: 'ja',
  tr: 'tr',
  ru: 'ru',
  sw: 'sw',
};

const OFFICIAL_BRAND_NAMES = [
  'TIPTOP Restaurant & Lounge',
  'SMARTMENU QR',
  'RocoMamas',
  'Urban Table',
];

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

export interface TranslationQuotaStatus {
  provider: string;
  quotaDate: string;
  dailyLimit: number;
  usedChars: number;
  remainingChars: number;
  requestCount: number;
  exhausted: boolean;
  exhaustedReason: string | null;
  updatedAt: string | null;
}

export interface TranslationBatchError {
  entityType: TranslationEntityType;
  entityId: string;
  fieldName: TranslationFieldName;
  lang?: TargetTranslationLanguage;
  message: string;
}

export interface TranslationBatchResult {
  records: ContentTranslationRecord[];
  model: string;
  provider: string;
  callsMade: number;
  failedFields: TranslationBatchError[];
  skippedLocked: number;
  quotaExhausted: boolean;
  stoppedReason?: string;
  quota: TranslationQuotaStatus | null;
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

export function getMyMemoryTargetCode(lang: TargetTranslationLanguage): string {
  return MYMEMORY_LANG_MAP[lang];
}

export function chooseSourceText(field: Pick<TranslationInputField, 'fr' | 'en'>): {
  sourceLang: 'en' | 'fr';
  text: string;
} | null {
  const en = field.en.trim();
  const fr = field.fr.trim();
  if (en) return { sourceLang: 'en', text: en };
  if (fr) return { sourceLang: 'fr', text: fr };
  return null;
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Splits text into segments strictly <= maxBytes UTF-8 bytes (MyMemory free tier max is 500 bytes per query).
 */
export function splitTextIntoUtf8Chunks(
  text: string,
  maxBytes = MYMEMORY_MAX_QUERY_BYTES
): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (utf8ByteLength(clean) <= maxBytes) return [clean];

  const chunks: string[] = [];
  // Prefer sentence boundaries first, then clauses/spaces
  const sentences = clean.split(/(?<=[.!?;:])\s+/);
  let current = '';

  const pushWordSplit = (segment: string) => {
    const words = segment.split(/\s+/).filter(Boolean);
    let buf = '';
    for (const word of words) {
      const candidate = buf ? `${buf} ${word}` : word;
      if (utf8ByteLength(candidate) <= maxBytes) {
        buf = candidate;
      } else {
        if (buf) chunks.push(buf);
        if (utf8ByteLength(word) <= maxBytes) {
          buf = word;
        } else {
          // Hard split very long single token by Unicode code points
          let slice = '';
          for (const ch of Array.from(word)) {
            if (utf8ByteLength(slice + ch) > maxBytes) {
              if (slice) chunks.push(slice);
              slice = ch;
            } else {
              slice += ch;
            }
          }
          buf = slice;
        }
      }
    }
    if (buf) chunks.push(buf);
  };

  for (const sentence of sentences) {
    const candidate = current ? `${current} ${sentence}` : sentence;
    if (utf8ByteLength(candidate) <= maxBytes) {
      current = candidate;
    } else {
      if (current) {
        chunks.push(current);
        current = '';
      }
      if (utf8ByteLength(sentence) <= maxBytes) {
        current = sentence;
      } else {
        pushWordSplit(sentence);
      }
    }
  }
  if (current) chunks.push(current);

  return chunks;
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    });
}

export function isMyMemoryQuotaWarning(text: string): boolean {
  const upper = text.toUpperCase();
  return (
    upper.includes('MYMEMORY WARNING') ||
    upper.includes('YOU USED ALL AVAILABLE FREE TRANSLATIONS') ||
    upper.includes('QUERY LENGTH LIMIT EXCEEDED') ||
    upper.includes('INVALID LANGUAGE PAIR')
  );
}

/**
 * Protects official restaurant/brand names and numeric measures/times during machine translation
 * using neutral numeric-bracket tokens that MyMemory leaves untouched.
 */
export function protectMenuEntities(
  text: string,
  options?: { brandName?: string; preserveAddress?: boolean }
): { protectedText: string; placeholders: Array<{ token: string; original: string }> } {
  const placeholders: Array<{ token: string; original: string }> = [];
  let protectedText = text;

  const mask = (original: string) => {
    const token = `[[SM${placeholders.length}]]`;
    placeholders.push({ token, original });
    return token;
  };

  // 1. Protect official brand names (longest first)
  const brands = Array.from(
    new Set(
      [...(options?.brandName ? [options.brandName.trim()] : []), ...OFFICIAL_BRAND_NAMES].filter(
        (b) => b.length >= 2
      )
    )
  ).sort((a, b) => b.length - a.length);

  for (const brand of brands) {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'gi');
    protectedText = protectedText.replace(re, (match) => mask(match));
  }

  // 2. Protect weights, volumes, multipliers, prices, and times (e.g. 600g, 33cl, 2x110g, 11:00)
  const measureRegex = /\b\d+(?:[.,x×]\d+)?\s?(?:kg|g|mg|cl|ml|dl|l|fc|cdf|usd|\$|€|%|h\d{2}|:\d{2})\b/gi;
  protectedText = protectedText.replace(measureRegex, (match) => mask(match));

  return { protectedText, placeholders };
}

export function restoreMenuEntities(
  translated: string,
  placeholders: Array<{ token: string; original: string }>
): string {
  let result = translated;
  for (const { token, original } of placeholders) {
    const idxMatch = token.match(/\d+/);
    const num = idxMatch ? idxMatch[0] : '';
    const tolerantRe = new RegExp(`\\[\\s*\\[\\s*SM\\s*${num}\\s*\\]\\s*\\]`, 'gi');
    if (tolerantRe.test(result)) {
      result = result.replace(tolerantRe, original);
    } else if (result.includes(token)) {
      result = result.split(token).join(original);
    }
  }
  return result.trim();
}

export function estimateFieldChars(field: TranslationInputField): number {
  const source = chooseSourceText(field);
  if (!source) return 0;
  const targets =
    field.targetLanguages && field.targetLanguages.length > 0
      ? Array.from(new Set(field.targetLanguages))
      : [...TARGET_TRANSLATION_LANGUAGES];
  const { protectedText } = protectMenuEntities(source.text, {
    brandName: field.brandName,
    preserveAddress: field.preserveAddress,
  });
  const chunks = splitTextIntoUtf8Chunks(protectedText, MYMEMORY_MAX_QUERY_BYTES);
  const perLangChars = chunks.reduce((sum, c) => sum + c.length, 0);
  return perLangChars * targets.length;
}

export function isQuotaSchemaMissingError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  const msg = String(err.message || '');
  return (
    err.code === 'PGRST202' ||
    err.code === 'PGRST205' ||
    err.code === '42883' ||
    err.code === '42P01' ||
    msg.includes('Could not find the function') ||
    msg.includes('Could not find the table') ||
    msg.includes('does not exist')
  );
}

export function parseQuotaStatus(raw: unknown): TranslationQuotaStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const dailyLimit = Number(row.daily_limit ?? MYMEMORY_DAILY_CHAR_LIMIT);
  const usedChars = Number(row.used_chars ?? 0);
  const exhausted = Boolean(row.exhausted) || usedChars >= dailyLimit;
  return {
    provider: String(row.provider || TRANSLATION_PROVIDER),
    quotaDate: String(row.quota_date || new Date().toISOString().slice(0, 10)),
    dailyLimit,
    usedChars,
    remainingChars: exhausted ? 0 : Math.max(0, Number(row.remaining_chars ?? dailyLimit - usedChars)),
    requestCount: Number(row.request_count ?? 0),
    exhausted,
    exhaustedReason: row.exhausted_reason ? String(row.exhausted_reason) : null,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
  };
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

async function fetchMyMemorySegment(
  query: string,
  sourceLang: 'en' | 'fr',
  targetCode: string
): Promise<{
  ok: boolean;
  translated?: string;
  quotaExhausted?: boolean;
  reason?: string;
}> {
  const url = new URL(MYMEMORY_ENDPOINT);
  url.searchParams.set('q', query);
  url.searchParams.set('langpair', `${sourceLang}|${targetCode}`);
  // Strictly anonymous mode: no email ("de"), no key, no billing, no fallback.

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MYMEMORY_TIMEOUT_MS);

  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (res.status === 429) {
      return {
        ok: false,
        quotaExhausted: true,
        reason: 'Quota gratuit MyMemory atteint (HTTP 429). Reprise demain (00:00 UTC).',
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        reason: `MyMemory indisponible (HTTP ${res.status}).`,
      };
    }

    const payload = (await res.json()) as {
      responseStatus?: number | string;
      responseDetails?: string;
      quotaFinished?: boolean;
      responseData?: { translatedText?: string };
    };

    const statusNum = Number(payload.responseStatus);
    const details = String(payload.responseDetails || '');
    const rawText = String(payload.responseData?.translatedText || '');

    if (
      payload.quotaFinished === true ||
      statusNum === 429 ||
      isMyMemoryQuotaWarning(rawText) ||
      isMyMemoryQuotaWarning(details)
    ) {
      return {
        ok: false,
        quotaExhausted: true,
        reason:
          'Quota gratuit journalier MyMemory épuisé. Les traductions reprendront demain (UTC) sans aucun frais.',
      };
    }

    if (!Number.isNaN(statusNum) && statusNum !== 200) {
      return {
        ok: false,
        reason: details || `Erreur MyMemory (code ${statusNum}).`,
      };
    }

    const decoded = decodeHtmlEntities(rawText).trim();
    if (!isValidTranslatedText(decoded)) {
      return {
        ok: false,
        reason: 'Réponse vide ou invalide retournée par MyMemory.',
      };
    }

    return { ok: true, translated: decoded };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      reason: isAbort
        ? 'Délai d’attente dépassé pour MyMemory (8 s).'
        : 'Impossible de joindre MyMemory.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function readQuotaStatusFromSupabase(supabase: SupabaseClient): Promise<{
  quota: TranslationQuotaStatus | null;
  schemaMissing: boolean;
}> {
  const { data, error } = await supabase.rpc('get_translation_quota_status', {
    p_provider: TRANSLATION_PROVIDER,
  });

  if (error) {
    return {
      quota: null,
      schemaMissing: isQuotaSchemaMissingError(error),
    };
  }

  return {
    quota: parseQuotaStatus(data),
    schemaMissing: false,
  };
}

export async function translateFieldsWithMyMemory(params: {
  fields: TranslationInputField[];
  supabase: SupabaseClient;
  sessionToken: string | null;
}): Promise<TranslationBatchResult> {
  const { fields, supabase, sessionToken } = params;

  const records: ContentTranslationRecord[] = [];
  const failedFields: TranslationBatchError[] = [];
  let callsMade = 0;
  let skippedLocked = 0;
  let quotaExhausted = false;
  let stoppedReason: string | undefined;
  let latestQuota: TranslationQuotaStatus | null = null;

  // Fail closed: require persistent Supabase quota table before ANY outbound MyMemory request
  const initialQuotaCheck = await readQuotaStatusFromSupabase(supabase);
  if (initialQuotaCheck.schemaMissing) {
    throw new TranslatorError(
      'Le compteur atomique Supabase (translation_daily_quota) n’est pas encore installé. Exécutez la migration supabase/migrations/20261222_content_translations.sql dans Supabase SQL Editor avant d’activer MyMemory.',
      503,
      'QUOTA_SCHEMA_MISSING'
    );
  }

  latestQuota = initialQuotaCheck.quota;
  if (latestQuota && latestQuota.exhausted) {
    return {
      records: [],
      model: TRANSLATION_MODEL,
      provider: TRANSLATION_PROVIDER,
      callsMade: 0,
      failedFields: [],
      skippedLocked: 0,
      quotaExhausted: true,
      stoppedReason:
        latestQuota.exhaustedReason ||
        'Quota gratuit journalier MyMemory atteint (4 500 car./jour UTC). Reprise demain sans frais.',
      quota: latestQuota,
    };
  }

  outer: for (const field of fields) {
    const source = chooseSourceText(field);
    if (!source) continue;

    const sourceHash = field.sourceHash || computeSourceHash({ fr: field.fr, en: field.en });
    const targetLanguages =
      field.targetLanguages && field.targetLanguages.length > 0
        ? Array.from(new Set(field.targetLanguages))
        : [...TARGET_TRANSLATION_LANGUAGES];

    // Cross-instance deduplication lock in Supabase
    const { data: lockAcquired, error: lockErr } = await supabase.rpc(
      'acquire_translation_field_lock',
      {
        p_restaurant_id: field.restaurantId,
        p_entity_type: field.entityType,
        p_entity_id: field.entityId,
        p_field_name: field.fieldName,
        p_source_hash: sourceHash,
        p_ttl_seconds: 90,
        p_session_token: sessionToken,
      }
    );

    if (lockErr) {
      if (isQuotaSchemaMissingError(lockErr)) {
        throw new TranslatorError(
          'Table translation_field_locks absente dans Supabase. Exécutez la migration SQL.',
          503,
          'QUOTA_SCHEMA_MISSING'
        );
      }
      throw new TranslatorError(
        lockErr.message || 'Permission refusée pour verrouiller le champ de traduction.',
        403,
        'FORBIDDEN'
      );
    }

    if (lockAcquired !== true) {
      skippedLocked += 1;
      continue;
    }

    try {
      // Preserve official address proper nouns by leaving address untouched if already identical in FR/EN
      // and masking official brands/measures in all translatable fields.
      const { protectedText, placeholders } = protectMenuEntities(source.text, {
        brandName: field.brandName,
        preserveAddress: field.preserveAddress,
      });
      const chunks = splitTextIntoUtf8Chunks(protectedText, MYMEMORY_MAX_QUERY_BYTES);
      if (chunks.length === 0) continue;

      for (const lang of targetLanguages) {
        const targetCode = getMyMemoryTargetCode(lang);
        const translatedChunks: string[] = [];

        for (const chunk of chunks) {
          const chunkChars = chunk.length;

          // Atomic reservation BEFORE making any outbound HTTP call
          const { data: reserveData, error: reserveErr } = await supabase.rpc(
            'reserve_translation_quota',
            {
              p_provider: TRANSLATION_PROVIDER,
              p_char_count: chunkChars,
              p_daily_limit: MYMEMORY_DAILY_CHAR_LIMIT,
              p_restaurant_id: field.restaurantId,
              p_session_token: sessionToken,
            }
          );

          if (reserveErr) {
            stoppedReason = reserveErr.message || 'Impossible de réserver le quota Supabase.';
            quotaExhausted = false;
            failedFields.push({
              entityType: field.entityType,
              entityId: field.entityId,
              fieldName: field.fieldName,
              lang,
              message: stoppedReason,
            });
            break outer;
          }

          const reserveRow = reserveData as Record<string, unknown> | null;
          latestQuota = parseQuotaStatus(reserveData);

          if (!reserveRow || reserveRow.allowed !== true) {
            quotaExhausted = true;
            stoppedReason =
              latestQuota?.exhaustedReason ||
              `Quota gratuit journalier MyMemory atteint (${latestQuota?.usedChars ?? MYMEMORY_DAILY_CHAR_LIMIT}/${MYMEMORY_DAILY_CHAR_LIMIT} car.). Reprise demain (UTC) sans aucun frais.`;
            break outer;
          }

          callsMade += 1;
          const res = await fetchMyMemorySegment(chunk, source.sourceLang, targetCode);

          if (!res.ok) {
            if (res.quotaExhausted) {
              quotaExhausted = true;
              stoppedReason = res.reason;
              const { data: markData } = await supabase.rpc('mark_translation_quota_exhausted', {
                p_provider: TRANSLATION_PROVIDER,
                p_reason: res.reason || 'Quota MyMemory épuisé',
                p_restaurant_id: field.restaurantId,
                p_session_token: sessionToken,
              });
              if (markData) {
                latestQuota = parseQuotaStatus(markData);
              }
            } else {
              stoppedReason = res.reason || 'Erreur MyMemory : arrêt immédiat.';
              failedFields.push({
                entityType: field.entityType,
                entityId: field.entityId,
                fieldName: field.fieldName,
                lang,
                message: stoppedReason,
              });
            }
            // Strict stop on any error or quota limit — NO retry loop, NO fallback provider!
            break outer;
          }

          translatedChunks.push(res.translated || '');
        }

        const joined = restoreMenuEntities(translatedChunks.join(' ').trim(), placeholders);
        if (!isValidTranslatedText(joined)) {
          failedFields.push({
            entityType: field.entityType,
            entityId: field.entityId,
            fieldName: field.fieldName,
            lang,
            message: 'Texte traduit vide ou invalide après restauration.',
          });
          continue;
        }

        records.push({
          restaurantId: field.restaurantId,
          entityType: field.entityType,
          entityId: field.entityId,
          fieldName: field.fieldName,
          lang,
          translatedText: joined,
          sourceHash,
          provider: TRANSLATION_PROVIDER,
          model: TRANSLATION_MODEL,
        });
      }
    } finally {
      await supabase
        .rpc('release_translation_field_lock', {
          p_restaurant_id: field.restaurantId,
          p_entity_type: field.entityType,
          p_entity_id: field.entityId,
          p_field_name: field.fieldName,
          p_source_hash: sourceHash,
          p_session_token: sessionToken,
        })
        .then(
          () => undefined,
          () => undefined
        );
    }
  }

  return {
    records,
    model: TRANSLATION_MODEL,
    provider: TRANSLATION_PROVIDER,
    callsMade,
    failedFields,
    skippedLocked,
    quotaExhausted,
    ...(stoppedReason ? { stoppedReason } : {}),
    quota: latestQuota,
  };
}
