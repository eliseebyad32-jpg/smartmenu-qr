import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createClient } from '@supabase/supabase-js';
import {
  EXTERNAL_TRANSLATION_ENABLED,
  GEMINI_TRANSLATION_MODEL,
  isExternalTranslationEnabled,
  MAX_FIELDS_PER_REQUEST,
  TRANSLATION_DISABLED_MESSAGE,
  TRANSLATION_PROVIDER,
} from './server/translator.ts';
import { TARGET_TRANSLATION_LANGUAGES } from './src/services/translationHelpers.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function getServerSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

interface VerifiedActor {
  id: string;
  role: 'super_admin' | 'restaurateur' | 'serveur';
  restaurantId: string | null;
  isActive: boolean;
}

async function verifyActorIfSupabaseConfigured(
  req: Request
): Promise<{ configured: boolean; actor: VerifiedActor | null }> {
  const config = getServerSupabaseConfig();
  if (!config) {
    return { configured: false, actor: null };
  }

  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const appSessionToken = String(req.headers['x-app-session-token'] || '').trim();

  if (!bearerToken && !appSessionToken) {
    return { configured: true, actor: null };
  }

  const supabase = createClient(config.url, config.anonKey, {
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

  // 1. Prefer custom app_sessions token if present
  if (appSessionToken) {
    const { data, error } = await supabase.rpc('get_session_user', {
      p_session_token: appSessionToken,
    });
    if (!error && data && typeof data === 'object') {
      const row = data as Record<string, unknown>;
      const role = String(row.role || '').trim().toLowerCase();
      if (role === 'super_admin' || role === 'restaurateur' || role === 'serveur') {
        return {
          configured: true,
          actor: {
            id: String(row.id || ''),
            role,
            restaurantId: row.restaurant_id ? String(row.restaurant_id) : null,
            isActive: Boolean(row.is_active),
          },
        };
      }
    }
  }

  // 2. Fallback to standard Supabase Auth JWT verification
  if (bearerToken) {
    const { data: userData, error: userErr } = await supabase.auth.getUser(bearerToken);
    if (!userErr && userData?.user) {
      const { data: profile, error: profErr } = await supabase
        .from('profiles')
        .select('id, role, restaurant_id, is_active')
        .eq('id', userData.user.id)
        .maybeSingle();

      if (!profErr && profile) {
        const role = String(profile.role || '').trim().toLowerCase();
        if (role === 'super_admin' || role === 'restaurateur' || role === 'serveur') {
          return {
            configured: true,
            actor: {
              id: String(profile.id),
              role,
              restaurantId: profile.restaurant_id ? String(profile.restaurant_id) : null,
              isActive: Boolean(profile.is_active),
            },
          };
        }
      }
    }
  }

  return { configured: true, actor: null };
}

function actorCanTranslateFields(
  actor: VerifiedActor,
  fields: Array<{ restaurantId: string | null; entityType: string }>
): boolean {
  if (!actor.isActive) return false;
  if (actor.role === 'super_admin') return true;
  if (actor.role !== 'restaurateur' || !actor.restaurantId) return false;

  return fields.every(
    (field) => field.restaurantId !== null && field.restaurantId === actor.restaurantId
  );
}

// Lightweight in-memory rate guard (per IP / actor) to protect free-tier quota
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 40;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= RATE_MAX_REQUESTS) {
    return false;
  }
  bucket.count += 1;
  return true;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Preserve export zip download route in both dev and production
  app.get('/export/smartmenu-qr-complet.zip', (_req: Request, res: Response, next) => {
    const zipPath = path.resolve(process.cwd(), 'exports/smartmenu-qr-complet.zip');
    if (!fs.existsSync(zipPath)) {
      next();
      return;
    }
    const stat = fs.statSync(zipPath);
    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="smartmenu-qr-complet.zip"');
    res.setHeader('Content-Length', String(stat.size));
    fs.createReadStream(zipPath).pipe(res);
  });

  // Safe status endpoint (never exposes API keys)
  app.get('/api/translations/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: false,
      enabled: EXTERNAL_TRANSLATION_ENABLED,
      externalCallsDisabled: true,
      provider: TRANSLATION_PROVIDER,
      model: GEMINI_TRANSLATION_MODEL,
      freeTierCompatible: true,
      targetLanguages: TARGET_TRANSLATION_LANGUAGES,
      totalLanguages: 15,
      maxFieldsPerRequest: MAX_FIELDS_PER_REQUEST,
      supabaseAuthVerification: Boolean(getServerSupabaseConfig()),
      message: TRANSLATION_DISABLED_MESSAGE,
    });
  });

  // Batch translation endpoint strictly locked off to guarantee $0 external API cost
  app.post('/api/translations/batch', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isExternalTranslationEnabled()) {
      res.status(503).json({
        ok: false,
        code: 'TRANSLATION_ENGINE_DISABLED',
        error: TRANSLATION_DISABLED_MESSAGE,
      });
      return;
    }
    res.status(503).json({
      ok: false,
      code: 'TRANSLATION_ENGINE_DISABLED',
      error: TRANSLATION_DISABLED_MESSAGE,
    });
  });

  // Unknown API routes return clean JSON 404 instead of SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ ok: false, error: 'API route not found' });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[SMARTMENU QR] Server running on http://0.0.0.0:${PORT} (${isProduction ? 'prod' : 'dev'}) · External AI translation: DISABLED ($0 mode)`
    );
  });
}

startServer().catch((err) => {
  console.error('[SMARTMENU QR] Failed to start server:', err);
  process.exit(1);
});
