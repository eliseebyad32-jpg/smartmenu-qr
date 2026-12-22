import type { IncomingMessage, ServerResponse } from 'http';
import {
  handleTranslationStatus,
  type MinimalResponse,
} from '../../server/translationHandler.ts';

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

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleTranslationStatus(req, wrapResponse(res));
}
