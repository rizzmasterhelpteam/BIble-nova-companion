import { createClient, type SupabaseClient, type User as SupabaseAuthUser } from '@supabase/supabase-js';
import {
  DEFAULT_USER_PREFERENCES,
  normalizeGuidanceStyle,
  parseTalkStarterPlan,
  type JournalEntry,
  type OnboardingState,
  type SubscriptionRecord,
  type UserPreferences,
} from '../../shared/types.js';
import type {
  PurchaseTokenClaimParams,
  RateLimitBucketSpec,
  RateLimitResult,
  StoredReport,
  StoredSession,
  StoredToken,
  StoredUser,
  StoreRepository,
} from './repository.js';

interface ProfileRow {
  id: string;
  name: string;
  email: string;
  email_verified: boolean;
  onboarding: OnboardingState | null;
  preferences: UserPreferences | null;
  subscription: SubscriptionRecord | null;
  created_at: string;
  updated_at: string;
}

interface JournalRow {
  id: string;
  user_id: string;
  title: string;
  session_type: 'talk' | 'study';
  study_mode: JournalEntry['studyMode'] | null;
  guidance_style: string;
  summary: string;
  scripture_references: JournalEntry['scriptureReferences'] | null;
  takeaway: string;
  reflection_prompt: string | null;
  user_notes: string;
  messages: JournalEntry['messages'] | null;
  created_at: string;
  updated_at: string;
}

function defaultSubscription(nowIso: string): SubscriptionRecord {
  return {
    status: 'none',
    planId: null,
    purchaseToken: null,
    startedAt: null,
    expiresAt: null,
    graceEndsAt: null,
    updatedAt: nowIso,
    source: 'none',
  };
}

function rowToStoredUser(row: ProfileRow, hasPassword?: boolean): StoredUser {
  const nowIso = row.updated_at || new Date().toISOString();
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: '',
    passwordSalt: '',
    emailVerified: Boolean(row.email_verified),
    hasPassword,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    onboarding: {
      completed: Boolean(row.onboarding?.completed),
      goal: row.onboarding?.goal || '',
      friction: row.onboarding?.friction || '',
      guidanceStyle: normalizeGuidanceStyle(row.onboarding?.guidanceStyle),
      starterPlan: parseTalkStarterPlan(row.onboarding?.starterPlan),
      planReady: Boolean(row.onboarding?.planReady),
    },
    preferences: {
      ...DEFAULT_USER_PREFERENCES,
      ...(row.preferences || {}),
      guidanceStyle: normalizeGuidanceStyle(row.preferences?.guidanceStyle),
    },
    subscription: row.subscription ? { ...defaultSubscription(nowIso), ...row.subscription } : defaultSubscription(nowIso),
  };
}

function rowToJournalEntry(row: JournalRow): JournalEntry {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    sessionType: row.session_type,
    studyMode: row.study_mode || undefined,
    guidanceStyle: normalizeGuidanceStyle(row.guidance_style),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    summary: row.summary || '',
    scriptureReferences: Array.isArray(row.scripture_references) ? row.scripture_references : [],
    takeaway: row.takeaway || '',
    reflectionPrompt: row.reflection_prompt || '',
    userNotes: row.user_notes || '',
    messages: Array.isArray(row.messages) ? row.messages : [],
  };
}

export function getSupabaseServerConfig(): {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
} | null {
  // Never fall back to client VITE_* variables for server auth/service-role clients
  const url = (process.env.SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceRoleKey) return null;
  return { url, anonKey, serviceRoleKey };
}

export function createSupabaseAdminClient(): SupabaseClient {
  const cfg = getSupabaseServerConfig();
  if (!cfg) {
    throw new Error('Supabase server credentials (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY) are not configured.');
  }
  return createClient(cfg.url, cfg.serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function createSupabaseAnonClient(): SupabaseClient | null {
  const cfg = getSupabaseServerConfig();
  if (!cfg || !cfg.anonKey) return null;
  return createClient(cfg.url, cfg.anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export class SupabaseStoreRepository implements StoreRepository {
  private readonly admin: SupabaseClient;

  constructor(adminClient?: SupabaseClient) {
    this.admin = adminClient ?? createSupabaseAdminClient();
  }

  getAdminClient(): SupabaseClient {
    return this.admin;
  }

  async ensureProfileForAuthUser(authUser: SupabaseAuthUser): Promise<StoredUser> {
    const providers = Array.isArray(authUser.app_metadata?.providers)
      ? authUser.app_metadata.providers
      : [];
    const hasPassword =
      providers.length > 0
        ? providers.includes('email')
        : authUser.app_metadata?.provider === 'email' || Boolean(authUser.email && authUser.app_metadata?.provider !== 'google');

    const existing = await this.findUserById(authUser.id);
    const verified = Boolean(authUser.email_confirmed_at);
    const email = (authUser.email || '').trim().toLowerCase();
    const metaFullName =
      typeof authUser.user_metadata?.full_name === 'string'
        ? authUser.user_metadata.full_name.trim()
        : '';
    const metaName =
      typeof authUser.user_metadata?.name === 'string' ? authUser.user_metadata.name.trim() : '';
    const resolvedMetaName = metaFullName || metaName;

    if (existing) {
      if ((verified && !existing.emailVerified) || (email && email !== existing.email)) {
        const synced = await this.updateUser(existing.id, (u) => ({
          ...u,
          email: email || u.email,
          emailVerified: verified || u.emailVerified,
        }));
        if (synced) return { ...synced, hasPassword };
      }
      return { ...existing, hasPassword };
    }

    const now = new Date().toISOString();
    const fallbackName = email ? email.split('@')[0] : 'Friend';

    const newUser: StoredUser = {
      id: authUser.id,
      name: resolvedMetaName || fallbackName || 'Friend',
      email,
      passwordHash: '',
      passwordSalt: '',
      emailVerified: verified,
      hasPassword,
      createdAt: authUser.created_at || now,
      updatedAt: now,
      onboarding: {
        completed: false,
        goal: '',
        friction: '',
        guidanceStyle: 'teacher',
        planReady: false,
      },
      preferences: { ...DEFAULT_USER_PREFERENCES },
      subscription: defaultSubscription(now),
    };

    return this.createUser(newUser);
  }

  async findUserById(id: string): Promise<StoredUser | null> {
    const { data, error } = await this.admin
      .from('profiles')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to load profile: ${error.message}`);
    }
    return data ? rowToStoredUser(data as ProfileRow) : null;
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const normalized = email.trim().toLowerCase();
    const { data, error } = await this.admin
      .from('profiles')
      .select('*')
      .ilike('email', normalized)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to query profile by email: ${error.message}`);
    }
    return data ? rowToStoredUser(data as ProfileRow) : null;
  }

  async createUser(user: StoredUser): Promise<StoredUser> {
    const { data, error } = await this.admin
      .from('profiles')
      .upsert(
        {
          id: user.id,
          name: user.name,
          email: user.email.trim().toLowerCase(),
          email_verified: user.emailVerified,
          onboarding: user.onboarding,
          preferences: user.preferences,
          subscription: user.subscription,
          created_at: user.createdAt,
          updated_at: user.updatedAt,
        },
        { onConflict: 'id' }
      )
      .select('*')
      .single();

    if (error) {
      throw new Error(`Failed to save profile: ${error.message}`);
    }
    return rowToStoredUser(data as ProfileRow);
  }

  async updateUser(id: string, updater: (user: StoredUser) => StoredUser): Promise<StoredUser | null> {
    const current = await this.findUserById(id);
    if (!current) return null;

    const updated = updater(structuredClone(current));
    const nowIso = new Date().toISOString();
    updated.updatedAt = nowIso;

    const { data, error } = await this.admin
      .from('profiles')
      .update({
        name: updated.name,
        email: updated.email.trim().toLowerCase(),
        email_verified: updated.emailVerified,
        onboarding: updated.onboarding,
        preferences: updated.preferences,
        subscription: updated.subscription,
        updated_at: nowIso,
      })
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to update profile: ${error.message}`);
    }
    return data ? rowToStoredUser(data as ProfileRow) : null;
  }

  async isPremiumTestAccount(userId: string): Promise<boolean> {
    const { data, error } = await this.admin
      .from('premium_test_accounts')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      return false;
    }
    return Boolean(data?.user_id);
  }

  async deleteUser(id: string): Promise<boolean> {
    const { error: cleanupErr } = await this.admin.rpc('delete_account_data', {
      p_user_id: id,
    });
    if (cleanupErr && !/delete_account_data/i.test(cleanupErr.message || '')) {
      throw new Error(`Failed to purge account data: ${cleanupErr.message}`);
    }

    const { error: delAuthErr } = await this.admin.auth.admin.deleteUser(id);
    if (delAuthErr) {
      // Fall back to direct profile deletion if user was already removed from auth.users
      const { error: delProfErr } = await this.admin.from('profiles').delete().eq('id', id);
      if (delProfErr) {
        throw new Error(`Failed to delete user account: ${delAuthErr.message}`);
      }
    }
    return true;
  }

  async claimPurchaseTokenOwner(params: PurchaseTokenClaimParams): Promise<boolean> {
    const { data, error } = await this.admin.rpc('claim_purchase_token_owner', {
      p_user_id: params.userId,
      p_purchase_token_hash: params.purchaseTokenHash,
      p_product_id: params.productId,
      p_order_id: params.orderId || '',
    });

    if (!error) {
      return Boolean(data);
    }

    // Graceful fallback before 002_security_hardening.sql is applied
    if (/claim_purchase_token_owner|does not exist|PGRST202/i.test(error.message || '')) {
      if (params.rawPurchaseToken) {
        const { data: conflicts, error: queryErr } = await this.admin
          .from('profiles')
          .select('id')
          .neq('id', params.userId)
          .eq('subscription->>purchaseToken', params.rawPurchaseToken)
          .limit(1);
        if (queryErr) {
          throw new Error(`Unable to verify purchase ownership: ${queryErr.message}`);
        }
        return !conflicts || conflicts.length === 0;
      }
      return true;
    }

    throw new Error(`Unable to claim Play subscription ownership: ${error.message}`);
  }

  async checkRateLimits(buckets: RateLimitBucketSpec[]): Promise<RateLimitResult | null> {
    const payload = buckets.map((bucket) => ({
      key: bucket.key,
      limit: bucket.limit,
      window_seconds: bucket.windowSeconds,
    }));
    const { data, error } = await this.admin.rpc('check_rate_limits', {
      p_buckets: payload,
    });

    if (error) {
      // Allow seamless fallback to in-memory limiter if migration 002 is not yet applied
      if (/check_rate_limits|does not exist|PGRST202/i.test(error.message || '')) {
        return null;
      }
      console.warn('Database rate-limit RPC error; falling back to local limiter:', error.message);
      return null;
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.allowed !== 'boolean') {
      return null;
    }
    return {
      allowed: row.allowed,
      retryAfterSeconds: Number(row.retry_after_seconds || 0),
    };
  }

  // Sessions & tokens are managed natively by Supabase Auth
  createSession(_session: StoredSession): void {}
  findSession(_tokenHash: string): StoredSession | null {
    return null;
  }
  deleteSession(_tokenHash: string): void {}
  deleteSessionsForUser(_userId: string): void {}
  createToken(_token: StoredToken): void {}
  findToken(_tokenHash: string, _purpose: StoredToken['purpose']): StoredToken | null {
    return null;
  }
  markTokenUsed(_tokenHash: string): void {}

  async listJournals(userId: string): Promise<JournalEntry[]> {
    const { data, error } = await this.admin
      .from('journals')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to list journals: ${error.message}`);
    }
    return ((data || []) as JournalRow[]).map(rowToJournalEntry);
  }

  async findJournal(userId: string, entryId: string): Promise<JournalEntry | null> {
    const { data, error } = await this.admin
      .from('journals')
      .select('*')
      .eq('user_id', userId)
      .eq('id', entryId)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to load journal entry: ${error.message}`);
    }
    return data ? rowToJournalEntry(data as JournalRow) : null;
  }

  async saveJournal(entry: JournalEntry): Promise<JournalEntry> {
    const { data, error } = await this.admin
      .from('journals')
      .upsert(
        {
          id: entry.id,
          user_id: entry.userId,
          title: entry.title,
          session_type: entry.sessionType,
          study_mode: entry.studyMode ?? null,
          guidance_style: entry.guidanceStyle,
          summary: entry.summary,
          scripture_references: entry.scriptureReferences,
          takeaway: entry.takeaway,
          reflection_prompt: entry.reflectionPrompt ?? '',
          user_notes: entry.userNotes,
          messages: entry.messages,
          created_at: entry.createdAt,
          updated_at: entry.updatedAt,
        },
        { onConflict: 'id' }
      )
      .select('*')
      .single();

    if (error) {
      throw new Error(`Failed to save journal entry: ${error.message}`);
    }
    return rowToJournalEntry(data as JournalRow);
  }

  async updateJournal(
    userId: string,
    entryId: string,
    updater: (entry: JournalEntry) => JournalEntry
  ): Promise<JournalEntry | null> {
    const current = await this.findJournal(userId, entryId);
    if (!current) return null;

    const updated = updater(structuredClone(current));
    const nowIso = new Date().toISOString();
    updated.updatedAt = nowIso;

    const { data, error } = await this.admin
      .from('journals')
      .update({
        title: updated.title,
        user_notes: updated.userNotes,
        updated_at: nowIso,
      })
      .eq('user_id', userId)
      .eq('id', entryId)
      .select('*')
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to update journal entry: ${error.message}`);
    }
    return data ? rowToJournalEntry(data as JournalRow) : null;
  }

  async deleteJournal(userId: string, entryId: string): Promise<boolean> {
    const { data, error } = await this.admin
      .from('journals')
      .delete()
      .eq('user_id', userId)
      .eq('id', entryId)
      .select('id');

    if (error) {
      throw new Error(`Failed to delete journal entry: ${error.message}`);
    }
    return Array.isArray(data) && data.length > 0;
  }

  async deleteAllJournals(userId: string): Promise<number> {
    const { data, error } = await this.admin
      .from('journals')
      .delete()
      .eq('user_id', userId)
      .select('id');

    if (error) {
      throw new Error(`Failed to delete journals: ${error.message}`);
    }
    return Array.isArray(data) ? data.length : 0;
  }

  async createReport(report: StoredReport): Promise<StoredReport> {
    const { error } = await this.admin.from('safety_reports').insert({
      id: report.id,
      user_id: report.userId,
      session_type: report.sessionType,
      reason: report.reason,
      excerpt: report.excerpt ?? null,
      created_at: report.createdAt,
    });

    if (error) {
      throw new Error(`Failed to save safety report: ${error.message}`);
    }
    return report;
  }
}
