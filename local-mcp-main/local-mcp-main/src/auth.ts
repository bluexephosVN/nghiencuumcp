import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/**
 * Express middleware. Accepts either:
 *  - `Authorization: Bearer <apiKey>` (Claude Code and other header-capable clients), or
 *  - `?key=<urlKey>` in the query string (for clients such as Gemini web that only take a URL).
 * If neither key is configured, all requests are allowed (open mode).
 */
export function createAuthMiddleware(apiKey: string | undefined, urlKey?: string): RequestHandler {
  const expected = apiKey ? digest(apiKey) : undefined;
  const expectedUrl = urlKey ? digest(urlKey) : undefined;

  return (req: Request, res: Response, next: NextFunction): void => {
    // If no API key configured, skip auth (open mode)
    if (!expected && !expectedUrl) {
      next();
      return;
    }

    const authHeader = req.headers.authorization;
    const queryKey = req.query.key;

    let headerOk = false;
    if (authHeader && expected) {
      const [scheme, token] = authHeader.split(' ');
      headerOk = scheme === 'Bearer' && !!token && timingSafeEqual(digest(token), expected);
    }

    const queryOk =
      !!expectedUrl && typeof queryKey === 'string' && timingSafeEqual(digest(queryKey), expectedUrl);

    if (headerOk || queryOk) {
      next();
      return;
    }

    if (authHeader || queryKey !== undefined) {
      res.status(403).json({ error: 'Invalid API key' });
      return;
    }

    res.status(401).json({ error: 'Missing Authorization header or key parameter' });
  };
}