import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { AuthService, extractSessionToken } from '../auth/authService.js';
import { resolveEntitlement, isProductionEnv } from '../billing/entitlement.js';
import type { StoreRepository, StoredUser } from '../storage/repository.js';

declare global {
  namespace Express {
    interface Request {
      currentUser?: StoredUser | null;
      sessionToken?: string | null;
    }
  }
}

export const CSRF_HEADER_NAME = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'BibleNovaVoice';

const CAPACITOR_ORIGINS = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'ionic://localhost',
]);

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return null;
  }
}

function getAllowedOriginsSet(req: Request): Set<string> {
  const allowed = new Set<string>(CAPACITOR_ORIGINS);

  // Only allow implicit host header origins in non-production (localhost dev & test suites).
  if (!isProductionEnv() || process.env.VERCEL_ENV !== 'production') {
    const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
    if (host) {
      const cleanHost = host.split(',')[0].trim().toLowerCase();
      allowed.add(`https://${cleanHost}`);
      allowed.add(`http://${cleanHost}`);
    }
  }

  const configuredUrls = [
    process.env.APP_URL,
    process.env.PUBLIC_APP_URL,
    process.env.VITE_API_BASE_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : []),
  ];

  for (const candidate of configuredUrls) {
    if (!candidate) continue;
    const norm = normalizeOrigin(candidate);
    if (norm) allowed.add(norm);
  }

  return allowed;
}

export function attachSessionMiddleware(authService: AuthService) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = extractSessionToken(req);
      req.sessionToken = token;
      req.currentUser = await authService.resolveSession(token);
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.currentUser) {
    res.status(401).json({
      error: 'AUTH_REQUIRED',
      message: 'Please sign in to continue.',
    });
    return;
  }
  next();
}

export function createSubscriptionGuard(repo: StoreRepository) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.currentUser;
    if (!user) {
      res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Please sign in to continue.' });
      return;
    }
    void resolveEntitlement(repo, user).then(({ active }) => {
      if (active) return next();
      res.status(402).json({
        error: 'SUBSCRIPTION_REQUIRED',
        message: 'An active Bible Voice subscription is required for live voice and AI guidance.',
        subscriptionStatus: user.subscription.status,
      });
    }).catch(next);
  };
}

export function apiCorsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    const normOrigin = normalizeOrigin(origin);
    const allowed = getAllowedOriginsSet(req);
    if (normOrigin && allowed.has(normOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With'
      );
      res.setHeader('Access-Control-Max-Age', '86400');
    }
  }

  if (req.method.toUpperCase() === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
}

export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const headerVal = req.headers[CSRF_HEADER_NAME];
  const hasValidHeader =
    typeof headerVal === 'string' && headerVal.trim() === CSRF_HEADER_VALUE;

  const origin = req.headers.origin;
  let originAllowed = true;

  if (typeof origin === 'string' && origin.length > 0) {
    const normOrigin = normalizeOrigin(origin);
    const allowed = getAllowedOriginsSet(req);
    originAllowed = Boolean(normOrigin && allowed.has(normOrigin));
  }

  if (!hasValidHeader || !originAllowed) {
    res.status(403).json({
      error: 'CSRF_FORBIDDEN',
      message: 'Request blocked by CSRF protection.',
    });
    return;
  }

  next();
}

function resolveClientIpKey(req: Request): string {
  const forwarded =
    typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.socket.remoteAddress || 'unknown';
  return crypto.createHash('sha256').update(forwarded).digest('hex').slice(0, 24);
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
  repo?: StoreRepository;
}) {
  const hits = new Map<string, number[]>();
  const windowSeconds = Math.max(1, Math.ceil(options.windowMs / 1000));
  const prefix = options.keyPrefix || 'api';

  return (req: Request, res: Response, next: NextFunction) => {
    void (async () => {
      const ipKey = resolveClientIpKey(req);

      if (options.repo?.checkRateLimits) {
        const buckets = [{ key: `${prefix}:ip:${ipKey}`, limit: options.maxRequests, windowSeconds }];
        if (req.currentUser?.id) {
          buckets.push({
            key: `${prefix}:user:${req.currentUser.id}`,
            limit: options.maxRequests,
            windowSeconds,
          });
        }
        const dbResult = await options.repo.checkRateLimits(buckets);
        if (dbResult) {
          if (!dbResult.allowed) {
            if (dbResult.retryAfterSeconds > 0) {
              res.setHeader('Retry-After', String(dbResult.retryAfterSeconds));
            }
            res.status(429).json({
              error: 'RATE_LIMITED',
              message: 'Too many attempts. Please wait a moment and try again.',
            });
            return;
          }
          next();
          return;
        }
      }

      const memKey = req.currentUser?.id ? `${ipKey}:${req.currentUser.id}` : ipKey;
      const now = Date.now();
      const cutoff = now - options.windowMs;
      const recent = (hits.get(memKey) || []).filter((ts) => ts > cutoff);

      if (recent.length >= options.maxRequests) {
        const oldest = recent[0] ?? now;
        const retryAfterSeconds = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
        res.setHeader('Retry-After', String(retryAfterSeconds));
        res.status(429).json({
          error: 'RATE_LIMITED',
          message: 'Too many attempts. Please wait a moment and try again.',
        });
        return;
      }

      recent.push(now);
      hits.set(memKey, recent);
      next();
    })().catch(next);
  };
}
