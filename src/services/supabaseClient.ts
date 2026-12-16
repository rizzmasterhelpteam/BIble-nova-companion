import { Capacitor } from '@capacitor/core';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const rawAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

const isPlaceholder =
  !rawUrl ||
  !rawAnonKey ||
  rawUrl.includes('YOUR_PROJECT') ||
  rawAnonKey.includes('YOUR_SUPABASE');

export const supabase: SupabaseClient | null = !isPlaceholder
  ? createClient(rawUrl, rawAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
    })
  : null;

export function isSupabaseClientConfigured(): boolean {
  return Boolean(supabase);
}

export async function getSupabaseAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

export function getAuthRedirectUrl(path: string = '/'): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (Capacitor.isNativePlatform()) {
    return `com.biblenovacompanion.app://auth${normalizedPath === '/' ? '/callback' : normalizedPath}`;
  }
  if (typeof window !== 'undefined') {
    return `${window.location.origin}${normalizedPath}`;
  }
  const apiBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  return apiBase ? `${apiBase}${normalizedPath}` : normalizedPath;
}
