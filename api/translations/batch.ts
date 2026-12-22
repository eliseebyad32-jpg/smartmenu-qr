import type { IncomingMessage, ServerResponse } from 'http';
import {
  handleTranslationBatch,
  type MinimalResponse,
} from '../../server/translationHandler.ts';

const MAX_BODY_BYTES = 1_048_576; // 1 MB hard limit

interface ParsedIncomingMessage extends IncomingMessage {
  body?: unknown;
}

function wrapResponse(res: ServerResponse): MinimalResponse {
  const wrapped: MinimalResponse = {
    status(code: number) {
      res.statusCode = code;
      return wrapped;
    },
    setHeader(name: string, value: string) {
      res.setHeader(name, value);
    },
    json(payload: unknown) {
      if (!res.getHeader('Content-Type')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify(payload));
    },
  };
  return wrapped;
}

async function readJsonBody(req: ParsedIncomingMessage): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
        return { ok: false, status: 413, error: 'Corps de requête trop volumineux.' };
      }
      try {
        return { ok: true, body: JSON.parse(req.body) };
      } catch {
        return { ok: false, status: 400, error: 'JSON invalide.' };
      }
    }
    return { ok: true, body: req.body };
  }

  return await new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (result: { ok: true; body: unknown } | { ok: false; status: number; error: string }) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        finish({ ok: false, status: 413, error: 'Corps de requête trop volumineux.' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        finish({ ok: true, body: null });
        return;
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        finish({ ok: true, body: JSON.parse(text) });
      } catch {
        finish({ ok: false, status: 400, error: 'JSON invalide.' });
      }
    });

    req.on('error', () => {
      finish({ ok: false, status: 400, error: 'Lecture de la requête impossible.' });
    });
  });
}

export default async function handler(
  req: ParsedIncomingMessage,
  res: ServerResponse
): Promise<void> {
  const wrappedRes = wrapResponse(res);
  const parsed = await readJsonBody(req);
  if (!parsed.ok) {
    wrappedRes.setHeader('Cache-Control', 'no-store');
    wrappedRes.status(parsed.status).json({
      ok: false,
      code: parsed.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON',
      error: parsed.error,
    });
    return;
  }

  await handleTranslationBatch(
    {
      method: req.method,
      headers: req.headers,
      body: parsed.body,
      socket: req.socket,
    },
    wrappedRes
  );
}
