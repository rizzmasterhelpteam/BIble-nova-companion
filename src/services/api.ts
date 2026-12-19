import { Capacitor } from '@capacitor/core';
import type {
  ConversationMessage,
  CustomStudyConfig,
  JournalEntry,
  MentorTurnResponse,
  PublicUser,
  ScriptureReference,
  SessionRecapResponse,
  StudyFeedbackResponse,
  StudyModeId,
  SubscriptionPlanId,
  SubscriptionStatus,
  TalkStarterPlan,
  UserPreferences,
} from '../../shared/types';
import { getSupabaseAccessToken } from './supabaseClient';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type LiveTokenResponse =
  | {
      mode: 'ephemeral';
      token: string;
      model: string;
      apiVersion: string;
      expiresAt: string;
      maxSessionSeconds: number;
      voiceName: string;
    }
  | {
      mode?: 'ws_proxy';
      token: string;
      expiresAt: string;
      maxSessionSeconds: number;
    };

export function resolveApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const configuredBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

  if (Capacitor.isNativePlatform()) {
    if (!configuredBase || configuredBase.includes('your-app.vercel.app')) {
      throw new ApiError(
        503,
        'API_BASE_URL_MISSING',
        'Set VITE_API_BASE_URL to your deployed Vercel HTTPS URL before building the Android app.'
      );
    }
    return `${configuredBase}${normalizedPath}`;
  }

  if (configuredBase && !configuredBase.includes('your-app.vercel.app')) {
    if (typeof window === 'undefined') {
      return `${configuredBase}${normalizedPath}`;
    }
    try {
      const targetOrigin = new URL(configuredBase).origin;
      if (targetOrigin === window.location.origin) {
        return normalizedPath;
      }
      // On localhost dev server, prefer relative same-origin API unless overridden
      if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        return normalizedPath;
      }
      return `${configuredBase}${normalizedPath}`;
    } catch {
      return normalizedPath;
    }
  }

  return normalizedPath;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  headers.set('X-Requested-With', 'BibleNovaVoice');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const bearerToken = await getSupabaseAccessToken();
  if (bearerToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${bearerToken}`);
  }

  const targetUrl = resolveApiUrl(path);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      ...init,
      headers,
      credentials: Capacitor.isNativePlatform() ? 'omit' : 'include',
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Unable to reach the server right now. Please check your internet connection and try again.'
    );
  }

  const text = await res.text();
  let json: Record<string, unknown> = {};
  let parsedOk = true;
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        json = parsed as Record<string, unknown>;
      } else {
        parsedOk = false;
      }
    } catch {
      parsedOk = false;
      json = { message: text };
    }
  }

  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(json.error || 'REQUEST_FAILED'),
      String(json.message || `Request failed (${res.status})`)
    );
  }

  if (text && !parsedOk) {
    throw new ApiError(
      res.status,
      'INVALID_JSON_RESPONSE',
      'Received an unexpected response from the server. Please try again.'
    );
  }

  return json as T;
}

export const api = {
  getSession: () =>
    request<{
      authenticated: boolean;
      user: PublicUser | null;
      authProvider?: 'supabase' | 'local';
      devFeaturesEnabled: boolean;
      testingAccessEnabled?: boolean;
    }>('/api/auth/session'),

  signUp: (body: { name: string; email: string; password: string; acceptedTerms: boolean }) =>
    request<{ user: PublicUser; devVerificationToken?: string }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  signIn: (body: { email: string; password: string }) =>
    request<{ user: PublicUser }>('/api/auth/signin', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  testerSignIn: () =>
    request<{ user: PublicUser }>('/api/auth/tester-signin', {
      method: 'POST',
    }),

  demoSignIn: (email: 'alex@example.com' | 'sam@example.com') =>
    request<{ user: PublicUser }>('/api/auth/demo-signin', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  signOut: () => request<{ ok: boolean }>('/api/auth/signout', { method: 'POST' }),

  forgotPassword: (email: string) =>
    request<{ ok: boolean; message: string; devResetToken?: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: (token: string, newPassword: string) =>
    request<{ ok: boolean; message: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    }),

  verifyEmail: (token: string) =>
    request<{ ok: boolean; user: PublicUser }>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  resendVerification: () =>
    request<{ ok: boolean; message: string; devVerificationToken?: string }>(
      '/api/auth/resend-verification',
      { method: 'POST' }
    ),

  updatePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean; message: string }>('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  saveOnboarding: (body: {
    starterPlan: TalkStarterPlan;
    goal?: string;
    friction?: string;
    guidanceStyle?: string;
    planReady?: boolean;
    completed?: boolean;
  }) =>
    request<{ user: PublicUser }>('/api/account/onboarding', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  updateProfile: (body: {
    name?: string;
    email?: string;
    goal?: string;
    friction?: string;
    tradition?: string;
  }) =>
    request<{ user: PublicUser }>('/api/account/profile', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  updatePreferences: (body: Partial<UserPreferences>) =>
    request<{ user: PublicUser }>('/api/account/preferences', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  exportAccount: () => request<Record<string, unknown>>('/api/account/export'),

  deleteAccount: (password: string, confirmOAuthDelete: boolean = false) =>
    request<{ ok: boolean }>('/api/account', {
      method: 'DELETE',
      body: JSON.stringify({ password, confirmOAuthDelete }),
    }),

  getBillingCatalog: () =>
    request<{
      products: Array<{
        productId: SubscriptionPlanId;
        basePlanId: string;
        preferredOfferId: string | null;
        title: string;
        billingPeriod: 'monthly' | 'yearly';
        recommended: boolean;
        localizedPrice: string | null;
        priceCurrencyCode: string | null;
        priceSource: 'google_play' | 'unavailable';
      }>;
      defaultProductId: SubscriptionPlanId;
      googlePlayConfigured: boolean;
      devSimulatorEnabled: boolean;
      testingAccessEnabled?: boolean;
    }>('/api/billing/catalog'),

  activateTestingPass: (planId: SubscriptionPlanId) =>
    request<{ user: PublicUser }>('/api/billing/activate-testing', {
      method: 'POST',
      body: JSON.stringify({ planId }),
    }),

  verifyGooglePlay: (productId: SubscriptionPlanId, purchaseToken: string) =>
    request<{ user: PublicUser }>('/api/billing/verify-google-play', {
      method: 'POST',
      body: JSON.stringify({ productId, purchaseToken }),
    }),

  restorePurchases: (body?: { productId?: SubscriptionPlanId; purchaseToken?: string }) =>
    request<{ restored: boolean; user: PublicUser; message?: string }>('/api/billing/restore', {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),

  simulateSubscription: (status: SubscriptionStatus, planId: SubscriptionPlanId) =>
    request<{ user: PublicUser }>('/api/billing/dev/simulate', {
      method: 'POST',
      body: JSON.stringify({ status, planId }),
    }),

  getTranslations: () =>
    request<{
      translations: Array<{ id: 'WEB'; name: string; abbreviation: string; license: string }>;
    }>('/api/scripture/translations'),

  getFeaturedScriptures: () =>
    request<{ passages: ScriptureReference[] }>('/api/scripture/featured'),

  lookupScripture: (q: string) =>
    request<{ passage: ScriptureReference }>(`/api/scripture/lookup?q=${encodeURIComponent(q)}`),

  searchScripture: (q: string, limit?: number) =>
    request<{ results: ScriptureReference[] }>(
      `/api/scripture/search?q=${encodeURIComponent(q)}${limit ? `&limit=${limit}` : ''}`
    ),

  listJournals: () => request<{ entries: JournalEntry[] }>('/api/journals'),

  saveJournal: (body: {
    title: string;
    sessionType: 'talk' | 'study';
    studyMode?: StudyModeId;
    guidanceStyle?: string;
    summary: string;
    scriptureReferences: ScriptureReference[];
    takeaway: string;
    reflectionPrompt?: string;
    userNotes?: string;
    messages: ConversationMessage[];
  }) =>
    request<{ entry: JournalEntry }>('/api/journals', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateJournal: (id: string, body: { title?: string; userNotes?: string }) =>
    request<{ entry: JournalEntry }>(`/api/journals/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteJournal: (id: string) =>
    request<{ ok: boolean }>(`/api/journals/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  deleteAllJournals: (password?: string) =>
    request<{ ok: boolean; deletedCount: number }>('/api/journals', {
      method: 'DELETE',
      body: JSON.stringify({ password }),
    }),

  submitReport: (body: {
    sessionType: 'talk' | 'study' | 'general';
    reason: string;
    excerpt?: string;
  }) =>
    request<{ ok: boolean; reportId: string }>('/api/reports', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  requestLiveToken: () =>
    request<LiveTokenResponse>('/api/live/token', {
      method: 'POST',
    }),

  mentorTurn: (body: {
    message: string;
    history: ConversationMessage[];
    includeAudio?: boolean;
  }) =>
    request<MentorTurnResponse>('/api/mentor/turn', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  studyTurn: (body: {
    message: string;
    studyMode: StudyModeId;
    history: ConversationMessage[];
    passage?: string;
    prayerTopic?: string;
    livingTopic?: string;
    roleplayEnabled?: boolean;
    customStudy?: CustomStudyConfig;
    includeAudio?: boolean;
  }) =>
    request<MentorTurnResponse>('/api/study/turn', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  studyFeedback: (body: {
    studyMode: StudyModeId;
    studyTitle: string;
    history: ConversationMessage[];
  }) =>
    request<StudyFeedbackResponse>('/api/study/feedback', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  sessionRecap: (history: ConversationMessage[]) =>
    request<SessionRecapResponse>('/api/sessions/recap', {
      method: 'POST',
      body: JSON.stringify({ history }),
    }),

  transcribeAudio: (audioBase64: string, mimeType: string) =>
    request<{ transcript: string }>('/api/audio/transcribe', {
      method: 'POST',
      body: JSON.stringify({ audioBase64, mimeType }),
    }),

  synthesizeTts: (text: string) =>
    request<{ audioBase64: string | null; mimeType: string | null; error: string | null }>(
      '/api/audio/tts',
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    ),
};
