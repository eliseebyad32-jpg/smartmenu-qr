import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import { getSupabaseAppSessionToken } from './supabaseData';
import {
  buildTranslationEntryMap,
  computeRestaurantTranslationCoverage,
  extractCategorySourceFields,
  extractMenuItemSourceFields,
  extractRestaurantSourceFields,
  findMissingTargetLanguages,
  isTargetTranslationLanguage,
  isValidTranslatedText,
  isValidTranslationEntityType,
  isValidTranslationFieldName,
  makeTranslationKey,
  TranslationSourceField,
} from './translationHelpers';
import {
  Category,
  ContentTranslationRecord,
  MenuItem,
  Restaurant,
  TargetTranslationLanguage,
  TranslationEntityType,
  TranslationEntryMap,
  TranslationFieldName,
} from '../types/menu';

const LS_TRANSLATION_PREFIX = 'smartmenu_qr_translations_v1:';
const GLOBAL_SCOPE = '__global__';
const CLOUD_UPSERT_CHUNK_SIZE = 200;
const BACKFILL_FIELDS_PER_REQUEST = 2;
const BACKFILL_BATCH_DELAY_MS = 600;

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

export interface TranslationEngineStatus {
  configured: boolean;
  enabled?: boolean;
  externalCallsDisabled?: boolean;
  provider: string;
  model: string;
  freeTierCompatible: boolean;
  anonymousMode?: boolean;
  aiModelsDisabled?: boolean;
  dailyLimit?: number;
  quotaSchemaMissing?: boolean;
  quota?: TranslationQuotaStatus | null;
  totalLanguages: number;
  maxFieldsPerRequest: number;
  supabaseAuthVerification: boolean;
  message?: string;
}

let cachedEngineStatus: { value: TranslationEngineStatus; expiresAt: number } | null = null;
const ENGINE_STATUS_TTL_MS = 30_000;

interface DbTranslationRow {
  restaurant_id: string | null;
  entity_type: string;
  entity_id: string;
  field_name: string;
  lang: string;
  translated_text: string;
  source_hash: string;
  updated_at?: string;
}

function scopeKey(restaurantId: string | null | undefined): string {
  const clean = restaurantId?.trim();
  return clean ? `${LS_TRANSLATION_PREFIX}${clean}` : `${LS_TRANSLATION_PREFIX}${GLOBAL_SCOPE}`;
}

function isRpcMissingError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = String(err.message || '');
  return (
    err.code === 'PGRST202' ||
    err.code === '42883' ||
    err.code === '42P01' ||
    msg.includes('Could not find the function') ||
    msg.includes('does not exist')
  );
}

export function readCachedTranslationsMap(restaurantId: string | null | undefined): TranslationEntryMap {
  if (typeof window === 'undefined') return {};
  const merged: TranslationEntryMap = {};

  const mergeFromKey = (storageKey: string) => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as TranslationEntryMap | null;
      if (!parsed || typeof parsed !== 'object') return;
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v === 'object' && isValidTranslatedText(v.text) && typeof v.sourceHash === 'string') {
          merged[k] = { text: v.text.trim(), sourceHash: v.sourceHash };
        }
      }
    } catch {
      // Ignore corrupt cache entries or storage errors
    }
  };

  // Global shared categories first, then restaurant-specific entries
  mergeFromKey(scopeKey(null));
  if (restaurantId && restaurantId.trim()) {
    mergeFromKey(scopeKey(restaurantId));
  }
  return merged;
}

function writeScopedCache(
  restaurantId: string | null | undefined,
  entries: TranslationEntryMap
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(scopeKey(restaurantId), JSON.stringify(entries));
  } catch {
    // Ignore quota / private browsing errors
  }
}

export function mergeRecordsIntoLocalCache(records: ContentTranslationRecord[]): void {
  if (typeof window === 'undefined' || records.length === 0) return;

  const grouped = new Map<string, ContentTranslationRecord[]>();
  for (const rec of records) {
    const scope = rec.restaurantId?.trim() || GLOBAL_SCOPE;
    const list = grouped.get(scope);
    if (list) {
      list.push(rec);
    } else {
      grouped.set(scope, [rec]);
    }
  }

  for (const [scope, groupRecords] of grouped.entries()) {
    const targetRestId = scope === GLOBAL_SCOPE ? null : scope;
    const current: TranslationEntryMap = {};
    try {
      const raw = window.localStorage.getItem(scopeKey(targetRestId));
      if (raw) {
        const parsed = JSON.parse(raw) as TranslationEntryMap | null;
        if (parsed && typeof parsed === 'object') {
          Object.assign(current, parsed);
        }
      }
    } catch {
      // Start fresh for this scope only
    }

    for (const rec of groupRecords) {
      if (!isValidTranslatedText(rec.translatedText)) continue;
      const key = makeTranslationKey(
        rec.restaurantId,
        rec.entityType,
        rec.entityId,
        rec.fieldName,
        rec.lang
      );
      current[key] = {
        text: rec.translatedText.trim(),
        sourceHash: rec.sourceHash,
      };
    }

    writeScopedCache(targetRestId, current);
  }
}

function mapDbRowsToRecords(rows: DbTranslationRow[]): ContentTranslationRecord[] {
  const out: ContentTranslationRecord[] = [];
  for (const row of rows) {
    if (!isValidTranslationEntityType(row.entity_type)) continue;
    if (!isValidTranslationFieldName(row.field_name)) continue;
    if (!isTargetTranslationLanguage(row.lang)) continue;
    if (!isValidTranslatedText(row.translated_text)) continue;

    out.push({
      restaurantId: row.restaurant_id ?? null,
      entityType: row.entity_type,
      entityId: row.entity_id,
      fieldName: row.field_name,
      lang: row.lang,
      translatedText: row.translated_text.trim(),
      sourceHash: row.source_hash,
      updatedAt: row.updated_at,
    });
  }
  return out;
}

export async function loadTranslationsForRestaurant(
  restaurantId: string
): Promise<{
  entries: TranslationEntryMap;
  cloudLoaded: boolean;
  schemaMissing: boolean;
}> {
  const cleanRestId = restaurantId.trim();
  const cached = readCachedTranslationsMap(cleanRestId);

  if (!cleanRestId || !isSupabaseConfigured()) {
    return { entries: cached, cloudLoaded: false, schemaMissing: false };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { entries: cached, cloudLoaded: false, schemaMissing: false };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return { entries: cached, cloudLoaded: false, schemaMissing: false };
  }

  try {
    const { data, error } = await supabase.rpc('list_restaurant_content_translations', {
      p_restaurant_id: cleanRestId,
      p_include_global: true,
    });

    if (error) {
      return {
        entries: cached,
        cloudLoaded: false,
        schemaMissing: isRpcMissingError(error),
      };
    }

    const rows = Array.isArray(data) ? (data as DbTranslationRow[]) : [];
    const records = mapDbRowsToRecords(rows);
    const cloudMap = buildTranslationEntryMap(records);

    const restScoped: TranslationEntryMap = {};
    const globalScoped: TranslationEntryMap = {};

    for (const rec of records) {
      const key = makeTranslationKey(
        rec.restaurantId,
        rec.entityType,
        rec.entityId,
        rec.fieldName,
        rec.lang
      );
      if (rec.restaurantId) {
        restScoped[key] = { text: rec.translatedText, sourceHash: rec.sourceHash };
      } else {
        globalScoped[key] = { text: rec.translatedText, sourceHash: rec.sourceHash };
      }
    }

    if (Object.keys(restScoped).length > 0) {
      writeScopedCache(cleanRestId, restScoped);
    }
    if (Object.keys(globalScoped).length > 0) {
      const prevGlobal = readCachedTranslationsMap(null);
      writeScopedCache(null, { ...prevGlobal, ...globalScoped });
    }

    return {
      entries: { ...cached, ...cloudMap },
      cloudLoaded: true,
      schemaMissing: false,
    };
  } catch {
    return { entries: cached, cloudLoaded: false, schemaMissing: false };
  }
}

export async function saveTranslationsRecords(records: ContentTranslationRecord[]): Promise<{
  localSaved: number;
  cloudSaved: number;
  schemaMissing: boolean;
  error?: string;
}> {
  if (records.length === 0) {
    return { localSaved: 0, cloudSaved: 0, schemaMissing: false };
  }

  mergeRecordsIntoLocalCache(records);

  if (!isSupabaseConfigured()) {
    return { localSaved: records.length, cloudSaved: 0, schemaMissing: false };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { localSaved: records.length, cloudSaved: 0, schemaMissing: false };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return { localSaved: records.length, cloudSaved: 0, schemaMissing: false };
  }

  const sessionToken = getSupabaseAppSessionToken();
  let cloudSaved = 0;

  for (let i = 0; i < records.length; i += CLOUD_UPSERT_CHUNK_SIZE) {
    const chunk = records.slice(i, i + CLOUD_UPSERT_CHUNK_SIZE).map((r) => ({
      restaurant_id: r.restaurantId,
      entity_type: r.entityType,
      entity_id: r.entityId,
      field_name: r.fieldName,
      lang: r.lang,
      translated_text: r.translatedText,
      source_hash: r.sourceHash,
      provider: r.provider || 'mymemory',
      model: r.model || 'mymemory-free-anon',
    }));

    const { data, error } = await supabase.rpc('upsert_content_translations', {
      p_rows: chunk,
      p_session_token: sessionToken,
    });

    if (error) {
      return {
        localSaved: records.length,
        cloudSaved,
        schemaMissing: isRpcMissingError(error),
        error: error.message,
      };
    }

    const parsed = data as { upserted?: number } | null;
    cloudSaved += typeof parsed?.upserted === 'number' ? parsed.upserted : chunk.length;
  }

  return { localSaved: records.length, cloudSaved, schemaMissing: false };
}

export async function removeEntityTranslations(
  entityType: TranslationEntityType,
  entityId: string,
  restaurantId: string | null | undefined
): Promise<void> {
  const cleanId = entityId.trim();
  const targetRest = restaurantId?.trim() || null;

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(scopeKey(targetRest));
      if (raw) {
        const parsed = JSON.parse(raw) as TranslationEntryMap | null;
        if (parsed && typeof parsed === 'object') {
          const prefix = `${targetRest ?? GLOBAL_SCOPE}::${entityType}::${cleanId}::`;
          let changed = false;
          for (const key of Object.keys(parsed)) {
            if (key.startsWith(prefix)) {
              delete parsed[key];
              changed = true;
            }
          }
          if (changed) {
            writeScopedCache(targetRest, parsed);
          }
        }
      }
    } catch {
      // Ignore storage cleanup errors
    }
  }

  if (!isSupabaseConfigured()) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;

  try {
    await supabase.rpc('delete_entity_content_translations', {
      p_entity_type: entityType,
      p_entity_id: cleanId,
      p_session_token: getSupabaseAppSessionToken(),
    });
  } catch {
    // Non-blocking cleanup
  }
}

export async function fetchTranslationEngineStatus(
  forceRefresh = false
): Promise<TranslationEngineStatus | null> {
  if (!forceRefresh && cachedEngineStatus && Date.now() < cachedEngineStatus.expiresAt) {
    return cachedEngineStatus.value;
  }
  try {
    const res = await fetch('/api/translations/status', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as TranslationEngineStatus;
    cachedEngineStatus = { value: data, expiresAt: Date.now() + ENGINE_STATUS_TTL_MS };
    return data;
  } catch {
    return null;
  }
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const appSessionToken = getSupabaseAppSessionToken();
  if (appSessionToken) {
    headers['x-app-session-token'] = appSessionToken;
  }

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data } = await supabase.auth.getSession();
        const accessToken = data.session?.access_token;
        if (accessToken) {
          headers.Authorization = `Bearer ${accessToken}`;
        }
      } catch {
        // Proceed with appSessionToken if present
      }
    }
  }

  return headers;
}

export interface ServerTranslationRequestField {
  restaurantId: string | null;
  entityType: TranslationEntityType;
  entityId: string;
  fieldName: TranslationFieldName;
  fr: string;
  en: string;
  brandName?: string;
  preserveAddress?: boolean;
  targetLanguages: TargetTranslationLanguage[];
}

export async function requestServerTranslations(
  fields: ServerTranslationRequestField[]
): Promise<{
  records: ContentTranslationRecord[];
  provider: string;
  model: string;
  callsMade: number;
  failedCount: number;
  skippedLocked: number;
  quotaExhausted: boolean;
  stoppedReason?: string;
  quota: TranslationQuotaStatus | null;
}> {
  if (fields.length === 0) {
    return {
      records: [],
      provider: 'mymemory',
      model: 'mymemory-free-anon',
      callsMade: 0,
      failedCount: 0,
      skippedLocked: 0,
      quotaExhausted: false,
      quota: null,
    };
  }

  const headers = await buildAuthHeaders();
  const res = await fetch('/api/translations/batch', {
    method: 'POST',
    headers,
    body: JSON.stringify({ fields }),
    cache: 'no-store',
  });

  const payload = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    code?: string;
    error?: string;
    records?: ContentTranslationRecord[];
    provider?: string;
    model?: string;
    callsMade?: number;
    failedFields?: unknown[];
    skippedLocked?: number;
    quotaExhausted?: boolean;
    stoppedReason?: string;
    quota?: TranslationQuotaStatus | null;
  };

  // Invalidate cached engine status so UI reflects the latest server-side quota immediately
  cachedEngineStatus = null;

  if (res.status === 429 && payload.code === 'QUOTA_LIMIT_REACHED') {
    return {
      records: [],
      provider: payload.provider || 'mymemory',
      model: payload.model || 'mymemory-free-anon',
      callsMade: typeof payload.callsMade === 'number' ? payload.callsMade : 0,
      failedCount: Array.isArray(payload.failedFields) ? payload.failedFields.length : 0,
      skippedLocked: typeof payload.skippedLocked === 'number' ? payload.skippedLocked : 0,
      quotaExhausted: true,
      stoppedReason:
        payload.error ||
        'Quota gratuit journalier MyMemory atteint (4 500 car./jour UTC). Reprise demain sans frais.',
      quota: payload.quota ?? null,
    };
  }

  if (!res.ok || payload.ok === false) {
    throw new Error(payload.error || `Erreur serveur de traduction (HTTP ${res.status}).`);
  }

  return {
    records: Array.isArray(payload.records) ? payload.records : [],
    provider: payload.provider || 'mymemory',
    model: payload.model || 'mymemory-free-anon',
    callsMade: typeof payload.callsMade === 'number' ? payload.callsMade : 0,
    failedCount: Array.isArray(payload.failedFields) ? payload.failedFields.length : 0,
    skippedLocked: typeof payload.skippedLocked === 'number' ? payload.skippedLocked : 0,
    quotaExhausted: Boolean(payload.quotaExhausted),
    ...(payload.stoppedReason ? { stoppedReason: payload.stoppedReason } : {}),
    quota: payload.quota ?? null,
  };
}

function buildPendingFields(
  sourceFields: TranslationSourceField[],
  existingMap: TranslationEntryMap
): ServerTranslationRequestField[] {
  const pending: ServerTranslationRequestField[] = [];
  for (const field of sourceFields) {
    const missingLangs = findMissingTargetLanguages(existingMap, field);
    if (missingLangs.length === 0) continue;
    pending.push({
      restaurantId: field.restaurantId,
      entityType: field.entityType,
      entityId: field.entityId,
      fieldName: field.fieldName,
      fr: field.fr,
      en: field.en,
      ...(field.brandName ? { brandName: field.brandName } : {}),
      ...(field.preserveAddress ? { preserveAddress: true } : {}),
      targetLanguages: missingLangs,
    });
  }
  return pending;
}

export async function autoTranslateEntityOnSave(params: {
  restaurant?: Restaurant;
  category?: Category;
  menuItem?: MenuItem;
  brandName?: string;
  onUpdated?: (restaurantId: string | null, mergedMap: TranslationEntryMap) => void;
}): Promise<{
  translatedRecords: number;
  cloudSaved: number;
  skipped: boolean;
  error?: string;
  schemaMissing?: boolean;
}> {
  const scopeRestId =
    params.restaurant?.id ??
    params.menuItem?.restaurantId ??
    params.category?.restaurantId ??
    null;

  const sourceFields: TranslationSourceField[] = params.restaurant
    ? extractRestaurantSourceFields(params.restaurant)
    : params.menuItem
    ? extractMenuItemSourceFields(params.menuItem, params.brandName)
    : params.category
    ? extractCategorySourceFields(params.category, params.brandName)
    : [];

  if (sourceFields.length === 0) {
    return { translatedRecords: 0, cloudSaved: 0, skipped: true };
  }

  const existingMap = readCachedTranslationsMap(scopeRestId);
  const pending = buildPendingFields(sourceFields, existingMap);

  if (pending.length === 0) {
    return { translatedRecords: 0, cloudSaved: 0, skipped: true };
  }

  // Skip outbound batch requests quietly when engine/schema is unavailable or daily quota is exhausted
  const engineStatus = await fetchTranslationEngineStatus();
  if (
    !engineStatus ||
    !engineStatus.configured ||
    engineStatus.externalCallsDisabled ||
    engineStatus.quotaSchemaMissing ||
    engineStatus.quota?.exhausted
  ) {
    return { translatedRecords: 0, cloudSaved: 0, skipped: true };
  }

  try {
    const serverResult = await requestServerTranslations(pending);
    if (serverResult.records.length === 0) {
      return {
        translatedRecords: 0,
        cloudSaved: 0,
        skipped: serverResult.quotaExhausted,
        ...(serverResult.stoppedReason ? { error: serverResult.stoppedReason } : {}),
      };
    }

    const saveRes = await saveTranslationsRecords(serverResult.records);
    const mergedMap = readCachedTranslationsMap(scopeRestId);
    params.onUpdated?.(scopeRestId, mergedMap);

    return {
      translatedRecords: serverResult.records.length,
      cloudSaved: saveRes.cloudSaved,
      skipped: false,
      schemaMissing: saveRes.schemaMissing,
      ...(saveRes.error
        ? { error: saveRes.error }
        : serverResult.stoppedReason
        ? { error: serverResult.stoppedReason }
        : {}),
    };
  } catch (err) {
    return {
      translatedRecords: 0,
      cloudSaved: 0,
      skipped: false,
      error: err instanceof Error ? err.message : 'Traduction automatique échouée.',
    };
  }
}

export interface BackfillProgress {
  restaurantId: string;
  restaurantName: string;
  totalFields: number;
  completedFields: number;
  translatedRecords: number;
  callsMade: number;
  failedFields: number;
  schemaMissing: boolean;
  quotaExhausted?: boolean;
  stoppedReason?: string;
  quota?: TranslationQuotaStatus | null;
  lastError?: string;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

export async function backfillRestaurantTranslations(params: {
  restaurant: Restaurant;
  categories: Category[];
  menuItems: MenuItem[];
  shouldStop?: () => boolean;
  onProgress?: (progress: BackfillProgress) => void;
  onUpdated?: (restaurantId: string, mergedMap: TranslationEntryMap) => void;
}): Promise<BackfillProgress> {
  const { restaurant, categories, menuItems, shouldStop, onProgress, onUpdated } = params;

  const loaded = await loadTranslationsForRestaurant(restaurant.id);
  let workingMap: TranslationEntryMap = { ...loaded.entries };
  let schemaMissing = loaded.schemaMissing;

  const coverage = computeRestaurantTranslationCoverage(
    restaurant,
    categories,
    menuItems,
    workingMap
  );
  const pending = buildPendingFields(coverage.missingFields, workingMap);

  const progress: BackfillProgress = {
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    totalFields: pending.length,
    completedFields: 0,
    translatedRecords: 0,
    callsMade: 0,
    failedFields: 0,
    schemaMissing,
  };

  onProgress?.({ ...progress });

  if (pending.length === 0) {
    return progress;
  }

  for (let i = 0; i < pending.length; i += BACKFILL_FIELDS_PER_REQUEST) {
    if (shouldStop?.()) {
      break;
    }

    const chunk = pending.slice(i, i + BACKFILL_FIELDS_PER_REQUEST);
    try {
      const serverRes = await requestServerTranslations(chunk);
      progress.callsMade += serverRes.callsMade;
      progress.failedFields += serverRes.failedCount;
      if (serverRes.quota) {
        progress.quota = serverRes.quota;
      }

      if (serverRes.records.length > 0) {
        const saveRes = await saveTranslationsRecords(serverRes.records);
        if (saveRes.schemaMissing) schemaMissing = true;
        progress.schemaMissing = schemaMissing;
        progress.translatedRecords += serverRes.records.length;

        if (saveRes.error && !saveRes.schemaMissing) {
          progress.lastError = saveRes.error;
        }

        const newlyMapped = buildTranslationEntryMap(serverRes.records);
        workingMap = { ...workingMap, ...newlyMapped };
        onUpdated?.(restaurant.id, workingMap);
      }

      if (serverRes.quotaExhausted) {
        progress.quotaExhausted = true;
        progress.stoppedReason = serverRes.stoppedReason;
        onProgress?.({ ...progress });
        break;
      }

      if (serverRes.stoppedReason) {
        progress.stoppedReason = serverRes.stoppedReason;
        progress.lastError = serverRes.stoppedReason;
        onProgress?.({ ...progress });
        break;
      }

      progress.completedFields += chunk.length;
      onProgress?.({ ...progress });
    } catch (err) {
      progress.lastError =
        err instanceof Error ? err.message : 'Erreur lors du lot de traduction.';
      onProgress?.({ ...progress });
      // Stop cleanly on fatal/quota errors so we never spam the free tier
      break;
    }

    if (i + BACKFILL_FIELDS_PER_REQUEST < pending.length) {
      await waitMs(BACKFILL_BATCH_DELAY_MS);
    }
  }

  return progress;
}
