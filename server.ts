import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import {
  handleTranslationBatch,
  handleTranslationStatus,
} from './server/translationHandler.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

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

  // Safe status endpoint (never exposes secrets, reads aggregate UTC quota from Supabase)
  app.get('/api/translations/status', async (req: Request, res: Response) => {
    await handleTranslationStatus(req, res);
  });

  // Secured batch translation endpoint (fail-closed auth, strict tenant isolation, MyMemory free anonymous only)
  app.post('/api/translations/batch', async (req: Request, res: Response) => {
    await handleTranslationBatch(req, res);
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
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          const normalized = filePath.replace(/\\/g, '/');
          if (
            normalized.endsWith('/index.html') ||
            normalized.endsWith('/sw.js') ||
            normalized.endsWith('/registerSW.js') ||
            normalized.endsWith('/manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (/\.(?:webp|png|jpg|jpeg|svg|ico|woff2?)$/i.test(normalized)) {
            res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
          }
        },
      })
    );
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[SMARTMENU QR] Server running on http://0.0.0.0:${PORT} (${isProduction ? 'prod' : 'dev'}) · Translation: MyMemory FREE anonymous ($0 mode, 4500 chars/day UTC) · AI models: DISABLED`
    );
  });
}

startServer().catch((err) => {
  console.error('[SMARTMENU QR] Failed to start server:', err);
  process.exit(1);
});
