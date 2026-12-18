import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  DEFAULT_USER_PREFERENCES,
  normalizeGuidanceStyle,
  type PublicUser,
} from '../../shared/types.js';
import { getEntitlementSummary } from '../billing/entitlement.js';
import {
  hashPasswordWithScrypt,
  verifyPasswordWithScrypt,
  type StoredUser,
  type StoreRepository,
} from '../storage/repository.js';
import {
  createSupabaseAnonClient,
  SupabaseStoreRepository,
} from '../storage/supabaseRepository.js';

export const SESSION_COOKIE_NAME = 'bnv_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const EMAIL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function toPublicUser(user: StoredUser, nowMs: number = Date.now()): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    hasPassword: user.hasPassword ?? Boolean(user.passwordHash),
    createdAt: user.createdAt,
    onboarding: {
      ...user.onboarding,
      guidanceStyle: normalizeGuidanceStyle(user.onboarding.guidanceStyle),
    },
    preferences: {
      ...DEFAULT_USER_PREFERENCES,
      ...user.preferences,
      guidanceStyle: normalizeGuidanceStyle(user.preferences.guidanceStyle),
    },
    entitlement: getEntitlementSummary(user.subscription, nowMs),
  };
}

export function isSecureRequest(req: Request): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return Boolean(req.secure);
}

export function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const secure = isSecureRequest(req) || process.env.NODE_ENV === 'production';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    // Allow local http://localhost cookie persistence while preserving HttpOnly
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isSecureRequest(req) || process.env.NODE_ENV === 'production';
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'Max-Age=0', 'HttpOnly'];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

export function extractSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] || null;
}

export class AuthService {
  constructor(private readonly repo: StoreRepository) {}

  isSupabaseBacked(): boolean {
    return this.repo instanceof SupabaseStoreRepository;
  }

  async registerUser(params: {
    name: string;
    email: string;
    password: string;
    acceptedTerms: boolean;
  }): Promise<{ user: StoredUser; sessionToken: string; verificationToken: string }> {
    const name = params.name.trim();
    const email = params.email.trim().toLowerCase();
    const password = params.password;

    if (!name || name.length < 2) {
      throw new AuthError('Please enter your name (at least 2 characters).', 400);
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new AuthError('Please enter a valid email address.', 400);
    }
    if (!password || password.length < 8) {
      throw new AuthError('Password must be at least 8 characters long.', 400);
    }
    if (!params.acceptedTerms) {
      throw new AuthError('Please agree to the Terms of Use and Privacy Policy to continue.', 400);
    }
    if (await this.repo.findUserByEmail(email)) {
      throw new AuthError('An account with this email already exists. Please sign in instead.', 409);
    }

    const now = new Date().toISOString();
    const { hash, salt } = hashPasswordWithScrypt(password);
    const user: StoredUser = {
      id: `usr_${crypto.randomBytes(12).toString('hex')}`,
      name,
      email,
      passwordHash: hash,
      passwordSalt: salt,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
      onboarding: {
        completed: false,
        goal: '',
        friction: '',
        guidanceStyle: 'teacher',
        planReady: false,
      },
      preferences: { ...DEFAULT_USER_PREFERENCES },
      subscription: {
        status: 'none',
        planId: null,
        purchaseToken: null,
        startedAt: null,
        expiresAt: null,
        graceEndsAt: null,
        updatedAt: now,
        source: 'none',
      },
    };

    await this.repo.createUser(user);
    const sessionToken = await this.createSessionForUser(user.id);
    const verificationToken = await this.issueToken(user.id, 'email_verify', EMAIL_TOKEN_TTL_MS);

    return { user, sessionToken, verificationToken };
  }

  async loginUser(params: {
    email: string;
    password: string;
  }): Promise<{ user: StoredUser; sessionToken: string }> {
    const email = params.email.trim().toLowerCase();
    const password = params.password || '';
    const user = await this.repo.findUserByEmail(email);

    if (!user || !verifyPasswordWithScrypt(password, user.passwordHash, user.passwordSalt)) {
      throw new AuthError('Invalid email or password.', 401);
    }

    const sessionToken = await this.createSessionForUser(user.id);
    return { user, sessionToken };
  }

  async createSessionForUser(userId: string): Promise<string> {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    await this.repo.createSession({
      tokenHash: hashToken(rawToken),
      userId,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
    });
    return rawToken;
  }

  async resolveSession(rawToken: string | null): Promise<StoredUser | null> {
    if (!rawToken) return null;

    if (this.repo instanceof SupabaseStoreRepository) {
      const anon = createSupabaseAnonClient();
      if (anon) {
        try {
          const { data: claimsData, error: claimsError } = await anon.auth.getClaims(rawToken);
          const sub =
            !claimsError && typeof claimsData?.claims?.sub === 'string'
              ? claimsData.claims.sub
              : null;
          if (sub) {
            const existing = await this.repo.findUserById(sub);
            if (existing && existing.emailVerified) {
              const claimsMeta = claimsData?.claims?.app_metadata as
                | { provider?: string; providers?: string[] }
                | undefined;
              const providers = Array.isArray(claimsMeta?.providers) ? claimsMeta.providers : [];
              const hasPassword =
                providers.length > 0
                  ? providers.includes('email')
                  : claimsMeta?.provider !== 'google';
              return { ...existing, hasPassword };
            }
          }
        } catch {
          // Fall through to authoritative getUser verification
        }
      }

      const admin = this.repo.getAdminClient();
      const { data, error } = await admin.auth.getUser(rawToken);
      if (error || !data?.user) return null;
      return this.repo.ensureProfileForAuthUser(data.user);
    }

    const session = await this.repo.findSession(hashToken(rawToken));
    if (!session) return null;
    return this.repo.findUserById(session.userId);
  }

  async revokeSession(rawToken: string | null): Promise<void> {
    if (!rawToken) return;
    if (this.repo instanceof SupabaseStoreRepository) {
      // Client signs out via supabase.auth.signOut(); server revokes via admin if desired
      return;
    }
    await this.repo.deleteSession(hashToken(rawToken));
  }

  async issueToken(
    userId: string,
    purpose: 'email_verify' | 'password_reset',
    ttlMs: number
  ): Promise<string> {
    const rawToken = crypto.randomBytes(24).toString('base64url');
    await this.repo.createToken({
      tokenHash: hashToken(rawToken),
      userId,
      purpose,
      expiresAt: new Date(Date.now() + ttlMs).toISOString(),
      used: false,
    });
    return rawToken;
  }

  async verifyEmail(rawToken: string): Promise<StoredUser> {
    const tokenHash = hashToken(rawToken.trim());
    const found = await this.repo.findToken(tokenHash, 'email_verify');
    if (!found) {
      throw new AuthError('This verification link is invalid or has expired.', 400);
    }
    await this.repo.markTokenUsed(tokenHash);
    const updated = await this.repo.updateUser(found.userId, (u) => ({
      ...u,
      emailVerified: true,
    }));
    if (!updated) {
      throw new AuthError('Account not found.', 404);
    }
    return updated;
  }

  async requestPasswordReset(email: string): Promise<{ resetToken?: string }> {
    const normalized = email.trim().toLowerCase();
    const user = await this.repo.findUserByEmail(normalized);
    if (!user) {
      // Never reveal whether the email exists
      return {};
    }
    const resetToken = await this.issueToken(user.id, 'password_reset', RESET_TOKEN_TTL_MS);
    return { resetToken };
  }

  async resetPasswordWithToken(rawToken: string, newPassword: string): Promise<void> {
    if (!newPassword || newPassword.length < 8) {
      throw new AuthError('New password must be at least 8 characters long.', 400);
    }
    const tokenHash = hashToken(rawToken.trim());
    const found = await this.repo.findToken(tokenHash, 'password_reset');
    if (!found) {
      throw new AuthError('This reset code is invalid or has expired.', 400);
    }
    const { hash, salt } = hashPasswordWithScrypt(newPassword);
    await this.repo.markTokenUsed(tokenHash);
    await this.repo.updateUser(found.userId, (u) => ({
      ...u,
      passwordHash: hash,
      passwordSalt: salt,
    }));
    // Revoke existing sessions on password reset
    await this.repo.deleteSessionsForUser(found.userId);
  }

  async updatePassword(
    userId: string,
    currentPassword: string,
    newPassword: string
  ): Promise<string> {
    if (!newPassword || newPassword.length < 8) {
      throw new AuthError('New password must be at least 8 characters long.', 400);
    }
    const user = await this.repo.findUserById(userId);
    if (!user) {
      throw new AuthError('Account not found.', 404);
    }

    if (this.repo instanceof SupabaseStoreRepository) {
      const ok = await this.verifyUserPassword(userId, currentPassword);
      if (!ok) {
        throw new AuthError('Current password is incorrect.', 401);
      }
      const { error } = await this.repo.getAdminClient().auth.admin.updateUserById(userId, {
        password: newPassword,
      });
      if (error) {
        throw new AuthError(error.message || 'Unable to update password.', 400);
      }
      return '';
    }

    if (!verifyPasswordWithScrypt(currentPassword, user.passwordHash, user.passwordSalt)) {
      throw new AuthError('Current password is incorrect.', 401);
    }
    const { hash, salt } = hashPasswordWithScrypt(newPassword);
    await this.repo.updateUser(userId, (u) => ({
      ...u,
      passwordHash: hash,
      passwordSalt: salt,
    }));
    await this.repo.deleteSessionsForUser(userId);
    return this.createSessionForUser(userId);
  }

  async verifyUserPassword(userId: string, password: string): Promise<boolean> {
    const user = await this.repo.findUserById(userId);
    if (!user) return false;

    if (this.repo instanceof SupabaseStoreRepository) {
      const anon = createSupabaseAnonClient();
      if (!anon) {
        throw new AuthError('Supabase anon key is missing on the server to verify password.', 503);
      }
      const { error } = await anon.auth.signInWithPassword({
        email: user.email,
        password,
      });
      return !error;
    }

    return verifyPasswordWithScrypt(password, user.passwordHash, user.passwordSalt);
  }
}

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 400
  ) {
    super(message);
    this.name = 'AuthError';
  }
}
