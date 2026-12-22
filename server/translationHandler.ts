import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AI_MODELS_DISABLED,
  MAX_FIELDS_PER_REQUEST,
  MYMEMORY_DAILY_CHAR_LIMIT,
  readQuotaStatusFromSupabase,
  translateFieldsWithMyMemory,
  TRANSLATION_MODEL,
  TRANSLATION_PROVIDER,
  TranslatorError,
  validateTranslationInputFields,
} from './translator.ts';
import { TARGET_TRANSLATION_LANGUAGES } from '../src/services/translationHelpers.ts';

export interface MinimalRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string | undefined };
}

export interface MinimalResponse {
  status(code: number): MinimalResponse;
  setHeader(name: string, value: string): unknown;
  json(payload: unknown): unknown;
}

interface ServerSupabaseConfig {
  url: string;
  anonKey: string;
}

interface VerifiedActor {
  id: string;
  role: 'super_admin' | 'restaurateur' | 'serveur';
  restaurantId: string | null;
  isActive: boolean;
  authMode: 'app_session' | 'supabase_jwt';
  sessionToken: string | null;
  bearerToken: string | null;
}

// Lightweight per-instance burst guard (complements the persistent atomic Supabase daily quota counter).
const BURST_WINDOW_MS = 60_000;
const BURST_MAX_REQUESTS = 20;
const burstBuckets = new Map<string, { count: number; resetAt: number }>();

function getHeader(
  headers: MinimalRequest['headers'],
  name: string
): string {
  const lower = name.toLowerCase();
  const value = headers[lower] ?? headers[name];
  if (Array.isArray(value)) {
    return String(value[0] || '').trim();
  }
  return typeof value === 'string' ? value.trim() : '';
}

function getServerSupabaseConfig(): ServerSupabaseConfig | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

function createScopedSupabaseClient(
  config: ServerSupabaseConfig,
  bearerToken: string | null
): SupabaseClient {
  return createClient(config.url, config.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    ...(bearerToken
      ? {
          global: {
            headers: {
              Authorization: `Bearer ${bearerToken}`,
            },
          },
        }
      : {}),
  });
}

function isOriginAllowed(headers: MinimalRequest['headers']): boolean {
  const origin = getHeader(headers, 'origin');
  if (!origin) return true;

  const forwardedHost = getHeader(headers, 'x-forwarded-host').split(',')[0]?.trim().toLowerCase();
  const host = (forwardedHost || getHeader(headers, 'host')).toLowerCase();
  if (!host) return false;

  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

function checkBurstLimit(key: string): boolean {
  const now = Date.now();
  if (burstBuckets.size > 500) {
    for (const [bucketKey, bucket] of burstBuckets.entries()) {
      if (now > bucket.resetAt) burstBuckets.delete(bucketKey);
    }
  }
  const existing = burstBuckets.get(key);
  if (!existing || now > existing.resetAt) {
    burstBuckets.set(key, { count: 1, resetAt: now + BURST_WINDOW_MS });
    return true;
  }
  if (existing.count >= BURST_MAX_REQUESTS) {
    return false;
  }
  existing.count += 1;
  return true;
}

async function verifyActor(
  req: MinimalRequest,
  config: ServerSupabaseConfig
): Promise<VerifiedActor | null> {
  const authHeader = getHeader(req.headers, 'authorization');
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const appSessionToken = getHeader(req.headers, 'x-app-session-token');

  if (!bearerToken && !appSessionToken) {
    return null;
  }

  // 1. Custom app_sessions token verification (verified server-side in PostgreSQL)
  if (appSessionToken) {
    const anonClient = createScopedSupabaseClient(config, null);
    const { data, error } = await anonClient.rpc('get_session_user', {
      p_session_token: appSessionToken,
    });
    if (!error && data && typeof data === 'object') {
      const row = data as Record<string, unknown>;
      const role = String(row.role || '').trim().toLowerCase();
      if (role === 'super_admin' || role === 'restaurateur' || role === 'serveur') {
        return {
          id: String(row.id || ''),
          role,
          restaurantId: row.restaurant_id ? String(row.restaurant_id) : null,
          isActive: Boolean(row.is_active),
          authMode: 'app_session',
          sessionToken: appSessionToken,
          bearerToken: null,
        };
      }
    }
  }

  // 2. Standard Supabase Auth JWT verification
  if (bearerToken) {
    const jwtClient = createScopedSupabaseClient(config, bearerToken);
    const { data: userData, error: userErr } = await jwtClient.auth.getUser(bearerToken);
    if (!userErr && userData?.user) {
      const { data: profile, error: profErr } = await jwtClient
        .from('profiles')
        .select('id, role, restaurant_id, is_active')
        .eq('id', userData.user.id)
        .maybeSingle();

      if (!profErr && profile) {
        const role = String(profile.role || '').trim().toLowerCase();
        if (role === 'super_admin' || role === 'restaurateur' || role === 'serveur') {
          return {
            id: String(profile.id),
            role,
            restaurantId: profile.restaurant_id ? String(profile.restaurant_id) : null,
            isActive: Boolean(profile.is_active),
            authMode: 'supabase_jwt',
            sessionToken: null,
            bearerToken,
          };
        }
      }
    }
  }

  return null;
}

function actorCanTranslateFields(
  actor: VerifiedActor,
  fields: Array<{ restaurantId: string | null }>
): boolean {
  if (!actor.isActive) return false;
  if (actor.role === 'super_admin') return true;
  // Waiters (serveur) are strictly forbidden from modifying catalog/translations.
  if (actor.role !== 'restaurateur' || !actor.restaurantId) return false;

  // Managers (restaurateur) can ONLY translate their own restaurant's entities (never global or cross-tenant).
  return fields.every(
    (field) => field.restaurantId !== null && field.restaurantId === actor.restaurantId
  );
}

export async function handleTranslationStatus(
  req: MinimalRequest,
  res: MinimalResponse
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const method = String(req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    res.status(405).json({ ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Méthode non autorisée.' });
    return;
  }

  const config = getServerSupabaseConfig();
  if (!config) {
    res.status(200).json({
      configured: false,
      enabled: true,
      externalCallsDisabled: false,
      provider: TRANSLATION_PROVIDER,
      model: TRANSLATION_MODEL,
      freeTierCompatible: true,
      anonymousMode: true,
      aiModelsDisabled: AI_MODELS_DISABLED,
      dailyLimit: MYMEMORY_DAILY_CHAR_LIMIT,
      quotaSchemaMissing: true,
      quota: null,
      targetLanguages: TARGET_TRANSLATION_LANGUAGES,
      totalLanguages: 15,
      maxFieldsPerRequest: MAX_FIELDS_PER_REQUEST,
      supabaseAuthVerification: false,
      message:
        'Configuration Supabase serveur manquante (SUPABASE_URL / SUPABASE_ANON_KEY). Traduction bloquée par sécurité.',
    });
    return;
  }

  const anonClient = createScopedSupabaseClient(config, null);
  const { quota, schemaMissing } = await readQuotaStatusFromSupabase(anonClient);

  const message = schemaMissing
    ? 'Table de quota Supabase absente : exécutez supabase/migrations/20261222_content_translations.sql dans SQL Editor.'
    : quota?.exhausted
    ? quota.exhaustedReason ||
      `Quota gratuit journalier MyMemory atteint (${quota.usedChars}/${quota.dailyLimit} car. UTC). Reprise demain sans frais.`
    : 'MyMemory gratuit actif (mode anonyme, 0 $ garanti, plafond atomique 4 500 car./jour UTC).';

  res.status(200).json({
    configured: !schemaMissing,
    enabled: true,
    externalCallsDisabled: false,
    provider: TRANSLATION_PROVIDER,
    model: TRANSLATION_MODEL,
    freeTierCompatible: true,
    anonymousMode: true,
    aiModelsDisabled: AI_MODELS_DISABLED,
    dailyLimit: MYMEMORY_DAILY_CHAR_LIMIT,
    quotaSchemaMissing: schemaMissing,
    quota,
    targetLanguages: TARGET_TRANSLATION_LANGUAGES,
    totalLanguages: 15,
    maxFieldsPerRequest: MAX_FIELDS_PER_REQUEST,
    supabaseAuthVerification: true,
    message,
  });
}

export async function handleTranslationBatch(
  req: MinimalRequest,
  res: MinimalResponse
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const method = String(req.method || '').toUpperCase();
  if (method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Méthode POST requise.' });
    return;
  }

  if (!isOriginAllowed(req.headers)) {
    res.status(403).json({
      ok: false,
      code: 'ORIGIN_MISMATCH',
      error: 'Requête cross-origin refusée.',
    });
    return;
  }

  // Fail closed: NEVER allow outbound translation calls if Supabase auth/quota verification is unavailable.
  const config = getServerSupabaseConfig();
  if (!config) {
    res.status(503).json({
      ok: false,
      code: 'SUPABASE_AUTH_UNAVAILABLE',
      error:
        'Vérification serveur Supabase non configurée. Aucun appel externe n’a été déclenché.',
    });
    return;
  }

  const actor = await verifyActor(req, config);
  if (!actor) {
    res.status(401).json({
      ok: false,
      code: 'UNAUTHORIZED',
      error: 'Authentification requise pour traduire les contenus.',
    });
    return;
  }

  if (!actor.isActive) {
    res.status(403).json({
      ok: false,
      code: 'ACCOUNT_INACTIVE',
      error: 'Compte désactivé.',
    });
    return;
  }

  if (actor.role !== 'super_admin' && actor.role !== 'restaurateur') {
    res.status(403).json({
      ok: false,
      code: 'FORBIDDEN_ROLE',
      error: 'Seuls les administrateurs et gérants peuvent traduire les menus.',
    });
    return;
  }

  const rateKey = `actor:${actor.id}`;
  if (!checkBurstLimit(rateKey)) {
    res.status(429).json({
      ok: false,
      code: 'RATE_LIMIT_EXCEEDED',
      error: 'Trop de requêtes de traduction simultanées. Patientez une minute.',
    });
    return;
  }

  const body =
    req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
  if (!body) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_BODY',
      error: 'Corps JSON invalide.',
    });
    return;
  }

  let fields;
  try {
    fields = validateTranslationInputFields(body.fields);
  } catch (err) {
    if (err instanceof TranslatorError) {
      res.status(err.status).json({
        ok: false,
        code: err.code,
        error: err.message,
      });
      return;
    }
    res.status(400).json({
      ok: false,
      code: 'INVALID_PAYLOAD',
      error: 'Charge utile de traduction invalide.',
    });
    return;
  }

  if (fields.length === 0) {
    res.status(200).json({
      ok: true,
      records: [],
      provider: TRANSLATION_PROVIDER,
      model: TRANSLATION_MODEL,
      callsMade: 0,
      failedFields: [],
      skippedLocked: 0,
      quotaExhausted: false,
      quota: null,
    });
    return;
  }

  if (!actorCanTranslateFields(actor, fields)) {
    res.status(403).json({
      ok: false,
      code: 'FORBIDDEN_TENANT',
      error: 'Accès refusé : vous ne pouvez traduire que les données de votre restaurant.',
    });
    return;
  }

  const callerSupabase = createScopedSupabaseClient(config, actor.bearerToken);

  try {
    const result = await translateFieldsWithMyMemory({
      fields,
      supabase: callerSupabase,
      sessionToken: actor.sessionToken,
    });

    if (result.records.length === 0 && result.quotaExhausted) {
      res.status(429).json({
        ok: false,
        code: 'QUOTA_LIMIT_REACHED',
        error:
          result.stoppedReason ||
          'Quota gratuit journalier MyMemory atteint (4 500 car./jour UTC). Reprise demain sans frais.',
        records: [],
        provider: result.provider,
        model: result.model,
        callsMade: result.callsMade,
        failedFields: result.failedFields,
        skippedLocked: result.skippedLocked,
        quotaExhausted: true,
        quota: result.quota,
      });
      return;
    }

    res.status(200).json({
      ok: true,
      ...result,
    });
  } catch (err) {
    if (err instanceof TranslatorError) {
      res.status(err.status).json({
        ok: false,
        code: err.code,
        error: err.message,
      });
      return;
    }
    res.status(500).json({
      ok: false,
      code: 'TRANSLATION_FAILED',
      error: 'Erreur interne lors de la traduction.',
    });
  }
}
