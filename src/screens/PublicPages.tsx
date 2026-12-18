import { useScreenState } from '../hooks/useScreenState';
import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowLeft, Check, Lock, Mail } from 'lucide-react';
import { ENVIRONMENTS, type PublicUser } from '../../shared/types';
import { BiblicalEnvironment } from '../components/BiblicalEnvironment';
import {
  GoldFlourish,
  ParchmentSheet,
  TopBrandBar,
} from '../components/SanctuaryThemeKit';
import { api, ApiError } from '../services/api';
import { isSupabaseClientConfigured, supabase } from '../services/supabaseClient';

export function ResetPasswordPage({ onDone }: { onDone: () => void }) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useScreenState(false);

  const env = ENVIRONMENTS[0];

  useEffect(() => {
    let active = true;
    const verifyRecoverySession = async () => {
      if (!supabase) {
        setError('Supabase Auth is not configured for password recovery.');
        return;
      }

      const params = new URLSearchParams(window.location.search);
      const code = params.get('code');
      if (code) {
        const { error: exchangeErr } = await supabase.auth.exchangeCodeForSession(code);
        if (exchangeErr && active) {
          setError(exchangeErr.message);
          return;
        }
      }

      const { data } = await supabase.auth.getSession();
      if (active) {
        if (data.session) {
          setReady(true);
        } else {
          setError(
            'Your password reset link is invalid or has expired. Please request a new reset email.'
          );
        }
      }
    };

    void verifyRecoverySession();
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!supabase) return;

    setBusy(true);
    try {
      const { error: updateErr } = await supabase.auth.updateUser({ password: newPassword });
      if (updateErr) {
        setError(updateErr.message);
        return;
      }
      setSuccess(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="safe-sides relative min-h-dvh w-full overflow-x-clip">
      <BiblicalEnvironment
        environment={env}
        animationsEnabled={false}
        reducedMotion={true}
        fixedBackdrop={true}
      />
      <div className="pt-safe pb-safe relative z-10 mx-auto flex min-h-dvh w-full max-w-[480px] flex-col justify-center px-4 py-6">
        <div className="mb-4">
          <TopBrandBar
            leftSlot={
              <button
                type="button"
                onClick={onDone}
                aria-label="Back to app"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#1E2618]/70 text-white"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            }
          />
        </div>

        <ParchmentSheet>
          <div className="space-y-4">
            <div className="text-center">
              <h1 className="font-serif text-2xl font-bold text-[#1D1810]">Set new password</h1>
              <GoldFlourish className="mt-1.5 w-32" />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-2xl border border-amber-700/35 bg-amber-100/90 px-4 py-2.5 text-xs font-medium text-amber-950"
              >
                {error}
              </div>
            )}

            {success ? (
              <div className="space-y-4 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#E4F0D1] text-[#2B4016]">
                  <Check className="h-6 w-6" />
                </div>
                <p className="text-sm font-medium text-[#2B4016]">
                  Your password has been updated.
                </p>
                <button
                  type="button"
                  onClick={onDone}
                  className="btn-gold-gloss h-12 w-full rounded-full text-sm font-bold"
                >
                  Continue to Bible Nova Voice
                </button>
              </div>
            ) : ready ? (
              <form onSubmit={handleSubmit} className="space-y-3">
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6349]" />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New password (min. 8 characters)"
                    aria-label="New password"
                    className="parchment-input h-12 w-full rounded-full pl-11 pr-4 text-sm"
                  />
                </div>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6349]" />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm new password"
                    aria-label="Confirm new password"
                    className="parchment-input h-12 w-full rounded-full pl-11 pr-4 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-gold-gloss h-12 w-full rounded-full text-sm font-bold disabled:opacity-60"
                >
                  {busy ? 'Updating...' : 'Update password'}
                </button>
              </form>
            ) : (
              <div className="space-y-3 text-center">
                <p className="text-xs text-[#5C4E38]">Verifying recovery link...</p>
                <button
                  type="button"
                  onClick={onDone}
                  className="btn-cream-outline h-11 w-full rounded-full text-xs font-bold"
                >
                  Return to sign in
                </button>
              </div>
            )}
          </div>
        </ParchmentSheet>
      </div>
    </div>
  );
}

export function PublicLegalPage({
  kind,
  onBackToApp,
}: {
  kind: 'privacy' | 'terms';
  onBackToApp: () => void;
}) {
  const env = ENVIRONMENTS[0];
  return (
    <div className="safe-sides relative min-h-dvh w-full overflow-x-clip">
      <BiblicalEnvironment
        environment={env}
        animationsEnabled={false}
        reducedMotion={true}
        fixedBackdrop={true}
      />
      <div className="pt-safe pb-safe relative z-10 mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-4 py-6">
        <div className="mb-4">
          <TopBrandBar
            leftSlot={
              <button
                type="button"
                onClick={onBackToApp}
                aria-label="Back to app"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#1E2618]/70 text-white"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            }
          />
        </div>

        <ParchmentSheet>
          <div className="space-y-4 text-sm leading-relaxed text-[#3E3628]">
            <div>
              <h1 className="font-serif text-2xl font-bold text-[#1D1810]">
                {kind === 'privacy' ? 'Privacy Policy — Bible Nova Voice' : 'Terms of Use — Bible Nova Voice'}
              </h1>
              <GoldFlourish className="mx-0 mt-1.5 w-32" />
            </div>

            {kind === 'privacy' ? (
              <>
                <p>
                  Bible Nova Voice respects your privacy. We collect only the account information
                  you provide (name, email address, spiritual reflection preferences, and saved
                  Spiritual Journal entries when enabled) to deliver your personal AI Bible study
                  and voice reflection experience.
                </p>
                <p>
                  <strong className="text-[#1D1810]">Voice &amp; Audio Data:</strong> Microphone
                  audio is streamed or transcribed strictly during active voice sessions to respond
                  to your conversation and is not retained as stored audio files by default.
                </p>
                <p>
                  <strong className="text-[#1D1810]">Your Controls &amp; Deletion:</strong> You can
                  disable transcript saving anytime in Privacy &amp; Data settings, export your
                  account data as JSON, or permanently delete your account inside the app or at{' '}
                  <span className="font-semibold text-[#8C570A]">/delete-account</span>. Support
                  inquiries can be sent to{' '}
                  <span className="font-semibold text-[#8C570A]">support@biblenovavoice.app</span>.
                </p>
              </>
            ) : (
              <>
                <p>
                  Welcome to <strong className="text-[#1D1810]">Bible Nova Voice</strong>. By
                  creating an account or using the service, you agree to use this AI Bible
                  companion respectfully for personal Scripture study, reflection, and prayer.
                </p>
                <p>
                  <strong className="text-[#1D1810]">AI Companion Nature:</strong> Bible Nova Voice
                  is an artificial intelligence software tool—not God, a priest, pastor, local
                  church, licensed counselor, or medical provider. If you are in crisis, please
                  contact local emergency services immediately.
                </p>
                <p>
                  <strong className="text-[#1D1810]">Subscriptions:</strong> Paid subscriptions on
                  Android are billed and managed through Google Play under Payments &amp;
                  subscriptions. Deleting your Bible Nova Voice account removes your app profile and
                  journals, and you should cancel active recurring billing directly in Google Play.
                </p>
              </>
            )}

            <button
              type="button"
              onClick={onBackToApp}
              className="btn-gold-gloss h-11 rounded-full px-6 text-xs font-bold"
            >
              Open Bible Nova Voice
            </button>
          </div>
        </ParchmentSheet>
      </div>
    </div>
  );
}

export function PublicDeleteAccountPage({
  user,
  onAccountDeleted,
  onBackToApp,
}: {
  user: PublicUser | null;
  onAccountDeleted: () => void;
  onBackToApp: () => void;
}) {
  const [email, setEmail] = useState(user?.email || '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useScreenState(false);

  const env = ENVIRONMENTS[0];
  const usingSupabase = isSupabaseClientConfigured();

  const handleDelete = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (!user) {
        if (usingSupabase && supabase) {
          const { error: signInErr } = await supabase.auth.signInWithPassword({
            email: email.trim(),
            password,
          });
          if (signInErr) {
            setError(signInErr.message);
            return;
          }
        } else {
          await api.signIn({ email: email.trim(), password });
        }
      }

      await api.deleteAccount(password);
      if (supabase) {
        await supabase.auth.signOut().catch(() => {});
      }
      setDeleted(true);
      onAccountDeleted();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to delete account.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="safe-sides relative min-h-dvh w-full overflow-x-clip">
      <BiblicalEnvironment
        environment={env}
        animationsEnabled={false}
        reducedMotion={true}
        fixedBackdrop={true}
      />
      <div className="pt-safe pb-safe relative z-10 mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center px-4 py-6">
        <div className="mb-4">
          <TopBrandBar
            leftSlot={
              <button
                type="button"
                onClick={onBackToApp}
                aria-label="Back to app"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#1E2618]/70 text-white"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            }
          />
        </div>

        <ParchmentSheet>
          <div className="space-y-4">
            <div className="text-center">
              <h1 className="font-serif text-2xl font-bold text-[#8E3B36]">
                Delete Bible Nova Voice Account
              </h1>
              <GoldFlourish className="mt-1.5 w-32" />
            </div>

            <p className="text-xs leading-relaxed text-[#3E3628]">
              Deleting your account permanently removes your profile, onboarding goals,
              preferences, Spiritual Journal entries, and safety reports from our servers.
            </p>

            <div className="flex items-start gap-2.5 rounded-2xl border border-[#D9822B] bg-[#FFF2DF] p-3.5 text-xs text-[#7A3B08]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B85C0B]" />
              <span>
                <strong>Google Play subscriptions:</strong> Account deletion does not cancel an
                active Google Play subscription. Cancel recurring billing in Google Play &gt;
                Payments &amp; subscriptions.
              </span>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-2xl border border-[#D9822B] bg-[#FFF2DF] px-4 py-2.5 text-xs font-semibold text-[#7A3B08]"
              >
                {error}
              </div>
            )}

            {deleted ? (
              <div className="space-y-3 text-center">
                <p className="text-sm font-bold text-[#2B4016]">
                  Your Bible Nova Voice account and saved data have been permanently deleted.
                </p>
                <button
                  type="button"
                  onClick={onBackToApp}
                  className="btn-gold-gloss h-11 rounded-full px-6 text-xs font-bold"
                >
                  Return to home
                </button>
              </div>
            ) : (
              <form onSubmit={handleDelete} className="space-y-3">
                {!user && (
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6349]" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Account email address"
                      aria-label="Account email address"
                      className="parchment-input h-12 w-full rounded-full pl-11 pr-4 text-sm"
                    />
                  </div>
                )}
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6349]" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Confirm password to permanently delete"
                    aria-label="Confirm password"
                    className="parchment-input h-12 w-full rounded-full pl-11 pr-4 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy || !password}
                  className="h-12 w-full rounded-full bg-[#A83C34] text-sm font-bold text-white hover:bg-[#BF483F] disabled:opacity-50"
                >
                  {busy ? 'Deleting account...' : 'Permanently delete account'}
                </button>
              </form>
            )}
          </div>
        </ParchmentSheet>
      </div>
    </div>
  );
}
