import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { SocialLogin } from '@capgo/capacitor-social-login';
import { getAuthRedirectUrl, supabase } from './supabaseClient';

const DEFAULT_GOOGLE_WEB_CLIENT_ID =
  '703657955310-qp8chkn81ln736tqo9lev0mj7vo69ui7.apps.googleusercontent.com';

const getGoogleWebClientId = () =>
  (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID || '').trim() || DEFAULT_GOOGLE_WEB_CLIENT_ID;

/**
 * Native Android Credential Manager requires an Android OAuth 2.0 client in Google Cloud
 * matching BOTH the app package name (`com.biblenovacompanion.app`) AND the APK signing SHA-1
 * (debug keystore and Play App Signing key). Until those SHA-1 fingerprints are registered in
 * Google Cloud project `bible-nova-companion`, Play Services fails with
 * `UNREGISTERED_ON_API_CONSOLE` -> `[16] Account reauth failed` -> `RESULT_CANCELED`.
 *
 * By default on Android we use Supabase Google OAuth in Chrome Custom Tabs
 * (`@capacitor/browser` + PKCE deep-link `com.biblenovacompanion.app://auth/callback`), which
 * uses the already-configured Web OAuth client and works reliably across debug, release, and
 * Play Store builds. Set `VITE_GOOGLE_ANDROID_NATIVE_LOGIN="true"` to opt into native
 * Credential Manager once all signing SHA-1s are registered in Google Cloud Console.
 */
const isNativeAndroidCredentialLoginEnabled = () =>
  (import.meta.env.VITE_GOOGLE_ANDROID_NATIVE_LOGIN || '').trim().toLowerCase() === 'true';

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const createNoncePair = async () => {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.getRandomValues || !cryptoApi?.subtle) {
    throw new Error('Secure sign-in verification is unavailable on this device.');
  }
  const bytes = new Uint8Array(32);
  cryptoApi.getRandomValues(bytes);
  const rawNonce = hex(bytes);
  const digest = await cryptoApi.subtle.digest('SHA-256', new TextEncoder().encode(rawNonce));
  return { rawNonce, nonceDigest: hex(new Uint8Array(digest)) };
};

const decodeJwtPayload = (jwt: string): Record<string, unknown> => {
  const parts = jwt.split('.');
  if (parts.length < 2) {
    throw new Error('Google returned an invalid ID token.');
  }
  const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + (normalized.length % 4 ? '='.repeat(4 - (normalized.length % 4)) : '');
  const decoded = atob(padded);
  const bytes = Uint8Array.from(decoded, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
};

let socialLoginInitialized = false;
let initPromise: Promise<void> | null = null;

async function ensureNativeSocialLogin(): Promise<void> {
  if (!Capacitor.isNativePlatform() || socialLoginInitialized) return;
  if (initPromise) return initPromise;

  initPromise = SocialLogin.initialize({
    google: {
      webClientId: getGoogleWebClientId(),
      mode: 'online',
      skipAuthOnlyAuthorizationAfterSignIn: true,
    },
  })
    .then(() => {
      socialLoginInitialized = true;
    })
    .finally(() => {
      initPromise = null;
    });

  return initPromise;
}

function isCancelledError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return code === 'USER_CANCELLED' || msg.includes('cancel') || msg.includes('dismissed');
}

function shouldFallbackToBrowserOAuth(err: unknown): boolean {
  if (isCancelledError(err)) return false;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('developer_error') ||
    msg.includes('unregistered_on_api_console') ||
    msg.includes('google cloud oauth') ||
    msg.includes('account reauth failed') ||
    /\b(?:28404|28444)\b/.test(msg) ||
    /\b(?:status|error|code)\s*[:#-]?\s*10\b/.test(msg) ||
    msg.includes('no credential') ||
    msg.includes('no credentials') ||
    msg.includes('credential manager') ||
    msg.includes('play services') ||
    msg.includes('not implemented') ||
    msg.includes('16:') ||
    msg.includes('[16]')
  );
}

async function signInWithOAuthBrowser(): Promise<void> {
  if (!supabase) {
    throw new Error('Authentication is not configured in this build.');
  }

  const redirectTo = Capacitor.isNativePlatform()
    ? getAuthRedirectUrl('/callback')
    : window.location.origin;

  if (!Capacitor.isNativePlatform()) {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        queryParams: { prompt: 'select_account' },
      },
    });
    if (error) throw error;
    return;
  }

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error || !data?.url) {
    throw error || new Error('Could not start Google sign-in.');
  }
  await Browser.open({ url: data.url, toolbarColor: '#171C17' });
}

export async function signInWithGoogle(): Promise<{ status: 'signed_in' | 'redirecting' }> {
  if (!supabase) {
    throw new Error('Google sign-in requires Supabase configuration.');
  }

  if (!Capacitor.isNativePlatform()) {
    await signInWithOAuthBrowser();
    return { status: 'redirecting' };
  }

  if (Capacitor.getPlatform() === 'android' && !isNativeAndroidCredentialLoginEnabled()) {
    await signInWithOAuthBrowser();
    return { status: 'redirecting' };
  }

  try {
    await ensureNativeSocialLogin();
    if (Capacitor.getPlatform() === 'android') {
      // Clear cached Credential Manager selection so users can pick any Google account on the device
      await SocialLogin.logout({ provider: 'google' }).catch(() => undefined);
    }

    const { rawNonce, nonceDigest } = await createNoncePair();
    const res = await SocialLogin.login({
      provider: 'google',
      options: {
        nonce: nonceDigest,
        style: 'standard',
      },
    });

    if (res.result.responseType !== 'online' || !res.result.idToken) {
      throw new Error('Google sign-in did not return an ID token.');
    }

    const payload = decodeJwtPayload(res.result.idToken);
    const expectedAud = getGoogleWebClientId();
    if (typeof payload.aud !== 'string' || payload.aud !== expectedAud) {
      throw new Error('Google returned a token for an unexpected client ID.');
    }
    if (typeof payload.nonce === 'string' && payload.nonce !== nonceDigest) {
      throw new Error('Google returned a stale token. Please try again.');
    }

    const { error } = await supabase.auth.signInWithIdToken({
      provider: 'google',
      token: res.result.idToken,
      nonce: rawNonce,
    });
    if (error) throw error;

    return { status: 'signed_in' };
  } catch (err) {
    if (isCancelledError(err)) {
      throw new Error('Google sign-in was cancelled.');
    }
    if (shouldFallbackToBrowserOAuth(err)) {
      await signInWithOAuthBrowser();
      return { status: 'redirecting' };
    }
    throw err instanceof Error ? err : new Error('Google sign-in failed. Please try again.');
  }
}

export async function signOutGoogleNative(): Promise<void> {
  if (!Capacitor.isNativePlatform() || !socialLoginInitialized) return;
  await SocialLogin.logout({ provider: 'google' }).catch(() => undefined);
}
