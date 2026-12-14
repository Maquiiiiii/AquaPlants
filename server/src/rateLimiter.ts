import type { NextFunction, Request, Response } from 'express';

export interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export interface RateLimitEvaluation {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  message?: string;
}

/**
 * Evalúa e incrementa de forma determinista el contador de solicitudes para una clave (IP).
 */
export function evaluateRateLimit(
  store: Map<string, RateLimitEntry>,
  key: string,
  nowMs: number,
  windowMs: number,
  maxRequests: number,
): RateLimitEvaluation {
  const existing = store.get(key);
  if (!existing || nowMs >= existing.resetAt) {
    store.set(key, { count: 1, resetAt: nowMs + windowMs });
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - 1),
      retryAfterSeconds: 0,
    };
  }

  existing.count += 1;
  if (existing.count > maxRequests) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.count),
    retryAfterSeconds: 0,
  };
}

/**
 * Middleware de rate limiting por IP con purga periódica de ventanas expiradas.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const store = new Map<string, RateLimitEntry>();
  const cleanupIntervalMs = Math.min(Math.max(options.windowMs, 10_000), 60_000);

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (now >= entry.resetAt) {
        store.delete(key);
      }
    }
  }, cleanupIntervalMs);
  timer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const result = evaluateRateLimit(
      store,
      clientIp,
      Date.now(),
      options.windowMs,
      options.maxRequests,
    );

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({
        error:
          options.message ??
          `Demasiadas solicitudes. Intenta nuevamente en ${result.retryAfterSeconds} segundos.`,
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return;
    }

    next();
  };
}
