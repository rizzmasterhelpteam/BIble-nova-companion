import { useScreenState } from '../hooks/useScreenState';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Sparkles,
  User,
} from 'lucide-react';
import {
  buildOnboardingPreview,
  ENVIRONMENTS,
  getGuidanceStyleLabel,
  type GuidanceStyle,
  type MentorAction,
  type PublicUser,
  type TalkStarterPlan,
} from '../../shared/types';
import { BiblicalEnvironment } from '../components/BiblicalEnvironment';
import type { LegalDocType } from '../components/LegalModal';
import { MentorAvatar } from '../components/MentorAvatar';
import {
  GoldFlourish,
  ParchmentSheet,
  StorybookIcon,
  StorybookSpeechBubble,
  TopBrandBar,
  type StorybookIconName,
} from '../components/SanctuaryThemeKit';
import { cacheStarterPlan, readStarterPlan, talkStarters } from '../utils/talkStarters';
import { api, ApiError } from '../services/api';
import { signInWithGoogle } from '../services/googleAuth';
import {
  getAuthRedirectUrl,
  isSupabaseClientConfigured,
  supabase,
} from '../services/supabaseClient';

type AuthView = 'welcome' | 'signin' | 'signup' | 'forgot' | 'verify';

const GOAL_OPTIONS: Array<{
  value: string;
  label: string;
  icon: StorybookIconName;
  reaction: string;
}> = [
  {
    value: 'Understand the Bible better',
    label: 'Understand the Bible better',
    icon: 'bible_glow',
    reaction: "That's a meaningful place to begin.",
  },
  {
    value: 'Grow closer to God',
    label: 'Grow closer to God',
    icon: 'sprout',
    reaction: "I'm honored to walk alongside you.",
  },
  {
    value: 'Find peace and encouragement',
    label: 'Find peace and encouragement',
    icon: 'dove',
    reaction: "You're in a calm, unhurried place.",
  },
  {
    value: 'Strengthen my prayer life',
    label: 'Strengthen my prayer life',
    icon: 'praying_hands',
    reaction: 'We can practice simple, honest prayer together.',
  },
  {
    value: 'Find biblical wisdom for everyday decisions',
    label: 'Find biblical wisdom',
    icon: 'crown',
    reaction: 'Scripture brings timeless clarity to daily life.',
  },
  {
    value: 'Explore Christianity and faith',
    label: 'Explore Christianity',
    icon: 'sunrise_cross',
    reaction: 'Every honest question is welcome here.',
  },
];

const FRICTION_OPTIONS: Array<{
  value: string;
  icon: StorybookIconName;
}> = [
  { value: 'Stress and uncertainty', icon: 'cairn_stones' },
  { value: 'Fear and overthinking', icon: 'storm_cloud' },
  { value: 'Forgiveness and relationships', icon: 'olive_branch' },
  { value: 'Finding purpose and direction', icon: 'signpost' },
  { value: 'Doubts and questions about faith', icon: 'question_bible' },
  { value: 'Staying consistent with prayer and Scripture', icon: 'praying_hands' },
];

const STYLE_OPTIONS: Array<{
  id: GuidanceStyle;
  title: string;
  subtitle: string;
  icon: StorybookIconName;
}> = [
  {
    id: 'gentle',
    title: 'Gentle Companion',
    subtitle: 'Warm, compassionate and reassuring',
    icon: 'heart',
  },
  {
    id: 'teacher',
    title: 'Biblical Teacher',
    subtitle: 'Clear, knowledgeable and practical',
    icon: 'bible_glow',
  },
  {
    id: 'direct',
    title: 'Direct Wisdom',
    subtitle: 'Thoughtful, honest and growth-focused',
    icon: 'compass',
  },
];

export function AuthFlowScreen({
  devFeaturesEnabled,
  testingAccessEnabled = false,
  externalError = null,
  onClearExternalError,
  onAuthenticated,
  onOpenLegal,
}: {
  devFeaturesEnabled: boolean;
  testingAccessEnabled?: boolean;
  externalError?: string | null;
  onClearExternalError?: () => void;
  onAuthenticated: (user: PublicUser, devVerifyToken?: string) => void;
  onOpenLegal: (doc: LegalDocType) => void;
}) {
  const [view, setView] = useScreenState<AuthView>('signin');
  useScreenScroll(view);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetRequested, setResetRequested] = useState(false);
  const [verifyToken, setVerifyToken] = useState('');
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);

  const usingSupabase = isSupabaseClientConfigured();
  const gardenEnv = ENVIRONMENTS[0];

  const authDisabled = busy || googleBusy || !acceptedTerms;
  const termsAgreement = (
    <div className="flex min-h-11 items-center justify-center rounded-2xl border border-[#D8C9A4] bg-[#FFFDF7]/80 px-2 py-1 text-left text-[13px] leading-snug text-[#2B2418]">
      <input
        id="auth-terms"
        type="checkbox"
        required
        autoComplete="off"
        aria-labelledby="auth-terms-text"
        checked={acceptedTerms}
        disabled={busy || googleBusy}
        onChange={(e) => setAcceptedTerms(e.target.checked)}
        className="ml-1 h-5 w-5 shrink-0 cursor-pointer accent-[#425631]"
      />
      <span id="auth-terms-text" className="pl-2.5">
        <label htmlFor="auth-terms" className="cursor-pointer py-2">I agree to the </label>
        <button type="button" onClick={() => onOpenLegal('terms')} className="font-bold underline underline-offset-2">
          Terms of Use
        </button>{' '}and{' '}
        <button type="button" onClick={() => onOpenLegal('privacy')} className="font-bold underline underline-offset-2">
          Privacy Policy
        </button>
      </span>
    </div>
  );

  const handleGoogleSignIn = async () => {
    if (authDisabled) return;
    setError(null);
    onClearExternalError?.();
    setInfo(null);
    setGoogleBusy(true);
    try {
      const result = await signInWithGoogle();
      if (result.status === 'signed_in') {
        const sessionRes = await api.getSession();
        if (!sessionRes.authenticated || !sessionRes.user) {
          setError('Signed in with Google, but your profile could not be loaded. Please try again.');
          return;
        }
        onAuthenticated(sessionRes.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed. Please try again.');
    } finally {
      setGoogleBusy(false);
    }
  };

  const renderGoogleButton = (label: string = 'Continue with Google') => {
    if (!usingSupabase) return null;
    return (
      <button
        type="button"
        disabled={authDisabled}
        onClick={() => void handleGoogleSignIn()}
        className="flex h-12 w-full items-center justify-center gap-3 rounded-full border border-[#C8BC9B] bg-[#FFFDF7] px-5 text-sm font-bold text-[#1D1810] shadow-[0_2px_10px_rgba(48,39,19,0.08)] transition-all hover:border-[#D89A2B] hover:bg-[#FFF9EB] active:scale-[0.99] disabled:opacity-60"
      >
        <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            fill="#4285F4"
          />
          <path
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            fill="#34A853"
          />
          <path
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            fill="#FBBC05"
          />
          <path
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            fill="#EA4335"
          />
        </svg>
        <span>{googleBusy ? 'Connecting to Google...' : label}</span>
      </button>
    );
  };

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    if (authDisabled) return;
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (usingSupabase && supabase) {
        const { error: authErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (authErr) {
          setError(authErr.message);
          return;
        }
        const sessionRes = await api.getSession();
        if (!sessionRes.authenticated || !sessionRes.user) {
          setError('Unable to load your profile session. Please try again.');
          return;
        }
        onAuthenticated(sessionRes.user);
        return;
      }

      const res = await api.signIn({ email, password });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in right now.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignUp = async (e: FormEvent) => {
    e.preventDefault();
    if (authDisabled) return;
    setError(null);
    setInfo(null);

    if (name.trim().length < 2) {
      setError('Please enter your name (at least 2 characters).');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      if (usingSupabase && supabase) {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { name: name.trim() },
            emailRedirectTo: getAuthRedirectUrl('/'),
          },
        });
        if (signUpErr) {
          setError(signUpErr.message);
          return;
        }
        if (data.session) {
          const sessionRes = await api.getSession();
          if (sessionRes.authenticated && sessionRes.user) {
            onAuthenticated(sessionRes.user);
            return;
          }
        }
        setPendingConfirmEmail(email.trim());
        setInfo(
          'We sent a confirmation link to your email. Please confirm your address, then sign in.'
        );
        setView('verify');
        return;
      }

      const res = await api.signUp({ name, email, password, acceptedTerms });
      onAuthenticated(res.user, res.devVerificationToken);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create your account.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendConfirmation = async () => {
    if (!usingSupabase || !supabase) return;
    const targetEmail = (pendingConfirmEmail || email).trim();
    if (!targetEmail) {
      setError('Enter your email address first.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const { error: resendErr } = await supabase.auth.resend({
        type: 'signup',
        email: targetEmail,
        options: { emailRedirectTo: getAuthRedirectUrl('/') },
      });
      if (resendErr) {
        setError(resendErr.message);
      } else {
        setInfo(`Confirmation email resent to ${targetEmail}.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTesterEntry = async () => {
    if (authDisabled) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.testerSignIn();
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to open testing preview right now.');
    } finally {
      setBusy(false);
    }
  };

  const handleDemoLogin = async (demoEmail: 'alex@example.com' | 'sam@example.com') => {
    if (authDisabled) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.demoSignIn(demoEmail);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to open demo account.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (usingSupabase && supabase) {
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: getAuthRedirectUrl('/auth/reset-password'),
        });
        if (resetErr) {
          setError(resetErr.message);
          return;
        }
        setResetRequested(true);
        setInfo(
          'If an account exists for that email address, password reset instructions have been sent.'
        );
        return;
      }

      const res = await api.forgotPassword(email);
      setResetRequested(true);
      setInfo(res.message);
      if (res.devResetToken) setResetToken(res.devResetToken);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to process request.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.resetPassword(resetToken, newPassword);
      setInfo(res.message);
      setView('signin');
      setPassword('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to reset password.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (authDisabled) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.verifyEmail(verifyToken);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to verify email.');
    } finally {
      setBusy(false);
    }
  };

  const mentorAction: MentorAction =
    view === 'welcome' ? 'teach' : view === 'signin' ? 'approve' : 'open_hand';

  return (
    <div className="safe-sides relative min-h-dvh w-full overflow-x-clip">
      <BiblicalEnvironment
        environment={gardenEnv}
        animationsEnabled={true}
        reducedMotion={false}
        fixedBackdrop={true}
      />

      <div className="pt-safe pb-safe relative z-10 mx-auto flex min-h-dvh w-full max-w-[460px] flex-col justify-between px-4 py-4 sm:max-w-[500px] sm:py-6">
        <TopBrandBar
          leftSlot={
            view !== 'welcome' && (view !== 'signin' || testingAccessEnabled || devFeaturesEnabled) ? (
              <button
                type="button"
                onClick={() => {
                  setView(view === 'signin' ? 'welcome' : 'signin');
                  setError(null);
                  setInfo(null);
                }}
                aria-label={view === 'signin' ? 'Back to welcome' : 'Back to sign in'}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#1E2618]/65 text-white backdrop-blur-sm hover:bg-[#1E2618]/85"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            ) : undefined
          }
        />

        {/* Mentor rising seamlessly out of the top edge of the cream parchment sheet */}
        <div className="mt-auto flex flex-col items-center">
          <div className="relative z-10 -mb-6 flex justify-center sm:-mb-7">
            <MentorAvatar
              key={view}
              action={mentorAction}
              reducedMotion={false}
              size="stage"
              className={view === 'welcome' ? 'welcome-mentor' : 'auth-mentor'}
            />
          </div>

          <ParchmentSheet className="z-20 w-full">
            {view === 'welcome' && (
              <div className="space-y-3 text-center">
                <div className="px-1">
                  <h1 className="font-serif text-[32px] font-bold leading-[1.12] tracking-tight text-[#1D1810] sm:text-4xl">
                    Find peace.
                    <br />
                    Grow in faith.
                  </h1>
                  <GoldFlourish className="mt-2.5 w-36" />
                  <p className="mt-2 text-[15px] leading-snug text-[#3A3224]">
                    Explore Scripture, prayer, and guided reflection with your personal AI Bible companion.
                  </p>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      setView('signup');
                      setError(null);
                    }}
                    className="btn-gold-gloss flex h-13 w-full items-center justify-center gap-2 rounded-full px-6 text-base font-bold transition-all"
                  >
                    <span>Get started</span>
                    <ArrowRight className="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setView('signin');
                      setError(null);
                    }}
                    className="btn-cream-outline flex h-13 w-full items-center justify-center rounded-full px-6 text-base font-semibold transition-all"
                  >
                    I have an account
                  </button>

                  {termsAgreement}
                  {usingSupabase && (
                    <div className="space-y-2.5 pt-0.5">
                      <div className="flex items-center gap-3 px-2">
                        <span className="h-px flex-1 bg-[#DECFA8]" />
                        <span className="text-[11px] font-medium uppercase tracking-wider text-[#6B5D45]">
                          or
                        </span>
                        <span className="h-px flex-1 bg-[#DECFA8]" />
                      </div>
                      {renderGoogleButton('Continue with Google')}
                    </div>
                  )}
                </div>

                {(error || externalError) && (
                  <div
                    role="alert"
                    className="rounded-2xl border border-amber-700/35 bg-amber-100/90 px-4 py-2.5 text-xs font-medium text-amber-950"
                  >
                    {error || externalError}
                  </div>
                )}

                {testingAccessEnabled && (
                  <div className="border-t border-[#D8C9A4] pt-3.5">
                    <button
                      type="button"
                      disabled={authDisabled}
                      onClick={handleTesterEntry}
                      className="parchment-tile flex min-h-[48px] w-full items-center justify-between gap-3 rounded-2xl px-4 py-2 text-left disabled:opacity-60"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FCE5A6] text-[#8C570A]">
                          <Sparkles className="h-4 w-4" />
                        </span>
                        <div>
                          <p className="text-xs font-bold text-[#1D1810]">
                            {busy ? 'Opening sanctuary...' : 'Instant preview · All premium unlocked'}
                          </p>
                          <p className="text-[11px] text-[#5C4E38]">
                            Try live voice, guided Bible studies &amp; journal right away
                          </p>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-[#8C570A]" />
                    </button>
                  </div>
                )}

                {!testingAccessEnabled && devFeaturesEnabled && (
                  <div className="border-t border-[#D8C9A4] pt-4 text-left">
                    <p className="text-center text-[11px] font-medium text-[#6A6048]">
                      Development preview accounts
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={authDisabled}
                        onClick={() => handleDemoLogin('alex@example.com')}
                        className="parchment-tile flex min-h-[46px] flex-col justify-center rounded-2xl px-3 py-1.5 text-left"
                      >
                        <span className="text-xs font-bold text-[#1D1810]">Alex (Subscribed)</span>
                        <span className="text-[11px] text-[#665E4B]">alex@example.com</span>
                      </button>
                      <button
                        type="button"
                        disabled={authDisabled}
                        onClick={() => handleDemoLogin('sam@example.com')}
                        className="parchment-tile flex min-h-[46px] flex-col justify-center rounded-2xl px-3 py-1.5 text-left"
                      >
                        <span className="text-xs font-bold text-[#1D1810]">Sam (Unsubscribed)</span>
                        <span className="text-[11px] text-[#665E4B]">sam@example.com</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {view === 'signin' && (
              <form onSubmit={handleSignIn} className="space-y-2.5 sm:space-y-4">
                <div className="px-2 text-center sm:px-4">
                  <h1 className="font-serif text-3xl font-bold text-[#1D1810]">Welcome</h1>
                  <GoldFlourish className="mt-1.5 w-32" />
                  <p className="mt-2 text-sm text-[#3E3628]">
                    Sign in or create an account to get started.
                  </p>
                </div>

                {(error || externalError) && (
                  <div
                    role="alert"
                    className="rounded-2xl border border-amber-700/35 bg-amber-100/90 px-4 py-2.5 text-xs font-medium text-amber-950"
                  >
                    {error || externalError}
                  </div>
                )}
                {info && (
                  <div className="rounded-2xl border border-[#7A8F58]/50 bg-[#EEF4E1] px-4 py-2.5 text-xs font-medium text-[#2A3A1B]">
                    {info}
                  </div>
                )}

                {termsAgreement}
                {usingSupabase && (
                  <div className="space-y-3">
                    {renderGoogleButton('Continue with Google')}
                    <div className="flex items-center gap-3 px-1">
                      <span className="h-px flex-1 bg-[#DECFA8]" />
                      <span className="text-[11px] font-medium uppercase tracking-wider text-[#6B5D45]">
                        or sign in with email
                      </span>
                      <span className="h-px flex-1 bg-[#DECFA8]" />
                    </div>
                  </div>
                )}

                <div className="space-y-3">
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6349]" />
                    <input
                      id="signin-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email address"
                      aria-label="Email address"
                      className="parchment-input h-12 w-full rounded-full pl-11 pr-4 text-sm"
                    />
                  </div>

                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6349]" />
                    <input
                      id="signin-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      aria-label="Password"
                      className="parchment-input h-12 w-full rounded-full pl-11 pr-12 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-[#6B6349] hover:text-[#1D1810]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>

                  <div className="flex items-center justify-between px-1 text-xs">
                    {!usingSupabase ? (
                      <button
                        type="button"
                        onClick={() => {
                          setView('verify');
                          setError(null);
                        }}
                        className="min-h-[36px] text-[#5B543E] underline underline-offset-2 hover:text-[#1D1810]"
                      >
                        Verify email code
                      </button>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setView('forgot');
                        setResetRequested(false);
                        setError(null);
                        setInfo(null);
                      }}
                      className="min-h-[36px] font-medium text-[#1D1810] underline underline-offset-2"
                    >
                      Forgot password?
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={authDisabled}
                  className="btn-gold-gloss flex h-13 w-full items-center justify-center gap-2 rounded-full text-base font-bold disabled:opacity-60"
                >
                  <span>{busy ? 'Signing in...' : 'Sign in'}</span>
                  <ArrowRight className="h-5 w-5" />
                </button>

                <p className="border-t border-[#DECFA8] pt-3 text-center text-sm text-[#3E3628]">
                  Don&apos;t have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setView('signup');
                      setError(null);
                    }}
                    className="font-bold text-[#1D1810] underline underline-offset-2"
                  >
                    Sign up
                  </button>
                </p>
              </form>
            )}

            {view === 'signup' && (
              <form onSubmit={handleSignUp} className="space-y-2 sm:space-y-3.5">
                <div className="px-2 text-center sm:px-4">
                  <h1 className="font-serif text-[28px] font-bold leading-tight text-[#1D1810] sm:text-3xl">
                    Create your account
                  </h1>
                  <GoldFlourish className="mt-1.5 w-36" />
                </div>

                {(error || externalError) && (
                  <div
                    role="alert"
                    className="rounded-2xl border border-amber-700/35 bg-amber-100/90 px-4 py-2.5 text-xs font-medium text-amber-950"
                  >
                    {error || externalError}
                  </div>
                )}

                {termsAgreement}
                {usingSupabase && (
                  <div className="space-y-2.5">
                    {renderGoogleButton('Continue with Google')}
                    <div className="flex items-center gap-3 px-1">
                      <span className="h-px flex-1 bg-[#DECFA8]" />
                      <span className="text-[11px] font-medium uppercase tracking-wider text-[#6B5D45]">
                        or create with email
                      </span>
                      <span className="h-px flex-1 bg-[#DECFA8]" />
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  <div className="relative">
                    <User className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6349]" />
                    <input
                      id="signup-name"
                      type="text"
                      required
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Full name"
                      aria-label="Full name"
                      className="parchment-input h-12 w-full rounded-full pl-11 pr-4 text-sm"
                    />
                  </div>

                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6349]" />
                    <input
                      id="signup-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email"
                      aria-label="Email"
                      className="parchment-input h-12 w-full rounded-full pl-11 pr-4 text-sm"
                    />
                  </div>

                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6349]" />
                    <input
                      id="signup-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password (min. 8 characters)"
                      aria-label="Password"
                      className="parchment-input h-12 w-full rounded-full pl-11 pr-12 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-[#6B6349]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>

                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6349]" />
                    <input
                      id="signup-confirm"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Confirm password"
                      aria-label="Confirm password"
                      className="parchment-input h-12 w-full rounded-full pl-11 pr-4 text-sm"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={authDisabled}
                  className="btn-gold-gloss flex h-13 w-full items-center justify-center gap-2 rounded-full text-base font-bold disabled:opacity-60"
                >
                  <span>{busy ? 'Creating account...' : 'Create account'}</span>
                  <ArrowRight className="h-5 w-5" />
                </button>

                <p className="pt-1 text-center text-sm text-[#3E3628]">
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setView('signin');
                      setError(null);
                    }}
                    className="font-bold text-[#1D1810] underline underline-offset-2"
                  >
                    Sign in
                  </button>
                </p>
              </form>
            )}

            {view === 'forgot' && (
              <div className="space-y-4">
                <div className="px-2 text-center sm:px-4">
                  <h1 className="font-serif text-2xl font-bold text-[#1D1810]">Reset password</h1>
                  <GoldFlourish className="mt-1.5 w-28" />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-2xl border border-amber-700/35 bg-amber-100/90 px-4 py-2.5 text-xs text-amber-950"
                  >
                    {error}
                  </div>
                )}
                {info && (
                  <div className="rounded-2xl border border-[#7A8F58]/50 bg-[#EEF4E1] px-4 py-2.5 text-xs text-[#2A3A1B]">
                    {info}
                  </div>
                )}

                {!resetRequested ? (
                  <form onSubmit={handleForgotSubmit} className="space-y-3">
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email address"
                      aria-label="Email address"
                      className="parchment-input h-12 w-full rounded-full px-4 text-sm"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="btn-gold-gloss h-12 w-full rounded-full text-sm font-bold disabled:opacity-60"
                    >
                      {busy ? 'Sending...' : 'Request reset instructions'}
                    </button>
                  </form>
                ) : usingSupabase ? (
                  <div className="space-y-3 text-center text-xs text-[#3E3628]">
                    <p>
                      Open the reset link sent to your email to choose a new password.
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setResetRequested(false)}
                      className="btn-cream-outline h-11 w-full rounded-full text-xs font-bold"
                    >
                      Send to a different email
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleResetSubmit} className="space-y-3">
                    <input
                      type="text"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      placeholder="Reset code"
                      aria-label="Reset code"
                      className="parchment-input h-12 w-full rounded-full px-4 text-sm"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="New password (min. 8 characters)"
                      aria-label="New password"
                      className="parchment-input h-12 w-full rounded-full px-4 text-sm"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="btn-gold-gloss h-12 w-full rounded-full text-sm font-bold disabled:opacity-60"
                    >
                      {busy ? 'Updating...' : 'Update password'}
                    </button>
                  </form>
                )}

                <button
                  type="button"
                  onClick={() => setView('signin')}
                  className="w-full text-center text-sm font-medium text-[#3E3628] underline underline-offset-2"
                >
                  Return to sign in
                </button>
              </div>
            )}

            {view === 'verify' && (
              usingSupabase ? (
                <div className="space-y-4">
                  <div className="px-2 text-center sm:px-4">
                    <h1 className="font-serif text-2xl font-bold text-[#1D1810]">Check your email</h1>
                    <GoldFlourish className="mt-1.5 w-28" />
                  </div>
                  {error && (
                    <div
                      role="alert"
                      className="rounded-2xl border border-amber-700/35 bg-amber-100/90 px-4 py-2.5 text-xs text-amber-950"
                    >
                      {error}
                    </div>
                  )}
                  {info && (
                    <div className="rounded-2xl border border-[#7A8F58]/50 bg-[#EEF4E1] px-4 py-2.5 text-xs text-[#2A3A1B]">
                      {info}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleResendConfirmation()}
                    className="btn-cream-outline h-11 w-full rounded-full text-xs font-bold disabled:opacity-60"
                  >
                    {busy ? 'Sending...' : 'Resend confirmation email'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setView('signin');
                      setError(null);
                    }}
                    className="btn-gold-gloss h-12 w-full rounded-full text-sm font-bold"
                  >
                    Continue to sign in
                  </button>
                </div>
              ) : (
                <form onSubmit={handleVerifySubmit} className="space-y-4">
                  <div className="px-2 text-center sm:px-4">
                    <h1 className="font-serif text-2xl font-bold text-[#1D1810]">Verify email</h1>
                    <GoldFlourish className="mt-1.5 w-28" />
                  </div>
                  {error && (
                    <div
                      role="alert"
                      className="rounded-2xl border border-amber-700/35 bg-amber-100/90 px-4 py-2.5 text-xs text-amber-950"
                    >
                      {error}
                    </div>
                  )}
                  {termsAgreement}
                  <input
                    type="text"
                    required
                    value={verifyToken}
                    onChange={(e) => setVerifyToken(e.target.value)}
                    placeholder="Paste verification code"
                    aria-label="Verification code"
                    className="parchment-input h-12 w-full rounded-full px-4 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={authDisabled}
                    className="btn-gold-gloss h-12 w-full rounded-full text-sm font-bold"
                  >
                    {busy ? 'Verifying...' : 'Verify email'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('signin')}
                    className="w-full text-center text-sm font-medium text-[#3E3628] underline underline-offset-2"
                  >
                    Back to sign in
                  </button>
                </form>
              )
            )}
          </ParchmentSheet>

          {/* Recovery screens have no agreement checkbox. */}
          <div hidden={view !== 'forgot' && !(view === 'verify' && usingSupabase)} className="mt-2 flex items-center justify-center gap-3 rounded-full bg-[#171C17]/80 px-3 text-xs font-medium text-white">
            <button
              type="button"
              onClick={() => onOpenLegal('terms')}
              className="min-h-[36px] px-2 underline underline-offset-4 hover:text-white"
            >
              Terms
            </button>
            <span aria-hidden="true" className="opacity-65">
              |
            </span>
            <button
              type="button"
              onClick={() => onOpenLegal('privacy')}
              className="min-h-[36px] px-2 underline underline-offset-4 hover:text-white"
            >
              Privacy
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const ACTIVITIES = [
  { id: 'prayer', title: 'Pray together', icon: 'praying_hands' },
  { id: 'verse', title: 'Explore a Bible verse', icon: 'bible_glow' },
  { id: 'reflection', title: 'Reflect on my day', icon: 'heart' },
] as const;

const TIMES = [
  { id: 'morning', title: 'First thing in the morning', icon: 'sunrise_cross' },
  { id: 'day', title: 'During a midday break', icon: 'mountains_sun' },
  { id: 'night', title: 'Before bed', icon: 'cairn_stones' },
  { id: 'anytime', title: 'Whenever I have time', icon: 'dove' },
] as const;

function AnswerGrid({ options, value, onChoose }: {
  options: Array<{ value: string; label?: string; icon: StorybookIconName }>;
  value: string;
  onChoose: (value: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
      {options.map((opt) => {
        const selected = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChoose(opt.value)}
            aria-pressed={selected}
            className={`flex min-h-20 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl px-1.5 py-1.5 text-center ${selected ? 'parchment-tile-selected' : 'parchment-tile'}`}
          >
            <span className="grid w-full grid-cols-[20px_1fr_20px] items-center justify-items-center" aria-hidden="true">
              <StorybookIcon name={opt.icon} className="col-start-2 h-7 w-7" />
              {selected && (
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#80500B] text-white">
                  <Check className="h-3.5 w-3.5 stroke-[3]" />
                </span>
              )}
            </span>
            <span className="max-w-full text-[13px] font-bold leading-tight text-balance text-[#1D1810] [overflow-wrap:anywhere]">
              {opt.label ?? opt.value}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function StarterQuestion<T extends string>({ title, subtitle, options, value, onChoose, onNext }: {
  title: string;
  subtitle: string;
  options: ReadonlyArray<{ id: T; title: string; icon: StorybookIconName }>;
  value: T | undefined;
  onChoose: (answer: T) => void;
  onNext: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="px-2 text-center">
        <h1 className="font-serif text-[28px] font-bold leading-[1.14] text-[#1D1810]">{title}</h1>
        <GoldFlourish className="mt-2 w-36" />
        <p className="mt-2 text-sm text-[#3E3628]">{subtitle}</p>
      </div>
      <div className="space-y-2">
        {options.map((opt) => {
          const selected = opt.id === value;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChoose(opt.id)}
              aria-pressed={selected}
              className={`flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left text-sm font-bold ${selected ? 'parchment-tile-selected' : 'parchment-tile'}`}
            >
              <StorybookIcon name={opt.icon} className="h-8 w-8 shrink-0" />
              <span className="flex-1">{opt.title}</span>
              <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${selected ? 'border-[#80500B] bg-[#80500B] text-white' : 'border-[#8C8365]'}`}>
                {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
              </span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        disabled={!value}
        onClick={onNext}
        className="btn-gold-gloss flex h-13 w-full items-center justify-center gap-2 rounded-full text-base font-bold disabled:opacity-50"
      >
        Continue <ArrowRight className="h-5 w-5" />
      </button>
    </div>
  );
}

const SUMMARY_STEP = 6;

export function OnboardingScreens({
  user,
  onCompleted,
}: {
  user: PublicUser;
  onCompleted: (updatedUser: PublicUser) => void;
}) {
  const [step, setStep] = useScreenState(1);
  useScreenScroll(step);
  const [goal, setGoal] = useState(user.onboarding.goal || 'Understand the Bible better');
  const [friction, setFriction] = useState(user.onboarding.friction || 'Stress and uncertainty');
  const [guidanceStyle, setGuidanceStyle] = useState<GuidanceStyle>(
    user.onboarding.guidanceStyle || 'teacher'
  );
  const [savedPlan] = useState(() => readStarterPlan(user));
  const [activity, setActivity] = useState(savedPlan?.activity);
  const [time, setTime] = useState(savedPlan?.time);
  const starterPlan: TalkStarterPlan | undefined = activity && time ? { activity, time } : undefined;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const firstName = user.name.trim().split(/\s+/)[0] || 'friend';
  const gardenEnv = ENVIRONMENTS[0];
  const selectedGoalObj = GOAL_OPTIONS.find((g) => g.value === goal);

  const mentorAction: MentorAction =
    step === 1
      ? 'thoughtful'
      : step === 2
        ? 'lean_in'
        : step === 3
          ? 'teach'
          : 'open_hand';

  const speechBubble =
    step === 1
      ? selectedGoalObj?.reaction || "That's a meaningful place to begin."
      : step === 2
        ? "You don't need to have everything figured out."
        : step === 4
          ? "We can start with something simple."
          : step === 5
            ? "Even a few quiet minutes count."
            : step === SUMMARY_STEP
              ? "Your first conversation is ready when you are."
              : null;

  const handleComplete = async () => {
    if (!starterPlan || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.saveOnboarding({
        goal: goal || 'Understand the Bible better',
        friction: friction || 'Stress and uncertainty',
        guidanceStyle,
        starterPlan,
        planReady: true,
        completed: true,
      });
      cacheStarterPlan(res.user, starterPlan);
      onCompleted(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save your preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="safe-sides relative min-h-dvh w-full overflow-x-clip">
      <BiblicalEnvironment
        environment={gardenEnv}
        animationsEnabled={!user.preferences.reducedMotion}
        reducedMotion={user.preferences.reducedMotion}
        fixedBackdrop={true}
      />

      <div className="pt-safe pb-safe relative z-10 mx-auto flex min-h-dvh w-full max-w-[480px] flex-col justify-between px-4 py-4 sm:max-w-[520px] sm:py-6">
        <div className="space-y-2">
          <TopBrandBar
            leftSlot={
              step > 1 ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setError(null);
                    setStep(step - 1);
                  }}
                  aria-label="Previous step"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#1E2618]/65 text-white backdrop-blur-sm hover:bg-[#1E2618]/85"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
              ) : undefined
            }
          />

          <div className="flex items-center justify-center gap-2">
            <span className="inline-flex items-center rounded-full bg-[#FCF4E1]/95 px-4 py-1 text-xs font-bold text-[#1D1810] shadow-sm">
              Step {step} of {SUMMARY_STEP}
            </span>
            <div className="flex items-center gap-2" aria-hidden="true">
              {Array.from({ length: SUMMARY_STEP }, (_, i) => i + 1).map((n) => (
                <span
                  key={n}
                  className={`h-2.5 w-2.5 rounded-full transition-all ${
                    n === step
                      ? 'scale-110 bg-[#F5BA36] ring-2 ring-[#FFF8E2]'
                      : n < step
                        ? 'bg-[#D9B664]'
                        : 'bg-[#FFF8E2]/65'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Mentor + Storybook speech bubble anchored right into top of parchment sheet */}
        <div className="mt-auto flex flex-col items-center pt-1">
          <div className="relative z-10 -mb-6 flex w-full items-center justify-center gap-1 sm:-mb-7" hidden={step === 3}>
            <MentorAvatar
              key={step}
              action={mentorAction}
              reducedMotion={user.preferences.reducedMotion}
              size="stage"
              className="step-mentor"
            />
            {speechBubble && (
              <div className="mb-6 min-w-0 max-w-[48%] sm:max-w-[205px]">
                <StorybookSpeechBubble text={speechBubble} tailDirection="left" />
              </div>
            )}
          </div>

          <ParchmentSheet className="z-20 w-full">
            {error && (
              <div
                role="alert"
                className="mb-3 rounded-2xl border border-amber-700/35 bg-amber-100/90 px-4 py-2.5 text-xs font-medium text-amber-950"
              >
                {error}
              </div>
            )}

            {/* STEP 1: Spiritual Goal */}
            {step === 1 && (
              <div className="space-y-4">
                <div className="px-2 text-center sm:px-4">
                  <h1 className="font-serif text-[28px] font-bold leading-[1.14] text-[#1D1810] sm:text-3xl">
                    What brings you here today?
                  </h1>
                  <GoldFlourish className="mt-2 w-36" />
                  <p className="mt-2 text-sm text-[#3E3628]">Choose your main spiritual goal.</p>
                </div>

                <AnswerGrid options={GOAL_OPTIONS} value={goal} onChoose={setGoal} />

                <button
                  type="button"
                  disabled={!goal}
                  onClick={() => setStep(2)}
                  className="btn-gold-gloss flex h-13 w-full items-center justify-center gap-2 rounded-full text-base font-bold disabled:opacity-50"
                >
                  <span>Continue</span>
                  <ArrowRight className="h-5 w-5" />
                </button>
              </div>
            )}

            {/* STEP 2: What is on your heart? */}
            {step === 2 && (
              <div className="space-y-4">
                <div className="px-2 text-center sm:px-4">
                  <h1 className="font-serif text-[28px] font-bold leading-[1.14] text-[#1D1810] sm:text-3xl">
                    What is on your heart?
                  </h1>
                  <GoldFlourish className="mt-2 w-36" />
                  <p className="mt-2 text-sm text-[#3E3628]">
                    We can guide you with what matters most today.
                  </p>
                </div>

                <AnswerGrid options={FRICTION_OPTIONS} value={friction} onChoose={setFriction} />

                <button
                  type="button"
                  disabled={!friction}
                  onClick={() => setStep(3)}
                  className="btn-gold-gloss flex h-13 w-full items-center justify-center gap-2 rounded-full text-base font-bold disabled:opacity-50"
                >
                  <span>Continue</span>
                  <ArrowRight className="h-5 w-5" />
                </button>
              </div>
            )}

            {/* STEP 3: Guidance Style */}
            {step === 3 && (
              <div className="space-y-4">
                <div className="px-2 text-center sm:px-4">
                  <h1 className="font-serif text-[28px] font-bold leading-[1.14] text-[#1D1810] sm:text-3xl">
                    Choose your guidance style
                  </h1>
                  <GoldFlourish className="mt-2 w-36" />
                  <p className="mt-2 text-sm text-[#3E3628]">
                    How would you like me to talk with you?
                  </p>
                </div>

                <div className="space-y-2" role="radiogroup" aria-label="Guidance style">
                  {STYLE_OPTIONS.map((opt) => {
                    const selected = guidanceStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setGuidanceStyle(opt.id)}
                        className={`flex min-h-16 w-full items-center justify-between gap-2 rounded-2xl px-3 py-2 text-left transition-all ${
                          selected ? 'parchment-tile-selected' : 'parchment-tile'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FBE7B5]">
                            <StorybookIcon name={opt.icon} className="h-7 w-7" />
                          </div>
                          <div>
                            <p className="font-serif text-base font-bold text-[#1D1810]">
                              {opt.title}
                            </p>
                            <p className="text-xs text-[#4C4332]">{opt.subtitle}</p>
                          </div>
                        </div>
                        <span
                          aria-hidden="true"
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${
                            selected ? 'border-[#C98212] bg-white' : 'border-[#8C8365]'
                          }`}
                        >
                          {selected && <span className="h-3 w-3 rounded-full bg-[#D99216]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Mini circular mentor avatar + personalized sky-cream speech bubble */}
                <div className="flex items-center gap-3 pt-1">
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-full border-2 border-[#D99216] bg-[#FCE7B1]">
                    <img
                      src="/assets/mentor/hero.webp"
                      alt=""
                      className="h-full w-full object-cover object-top"
                    />
                  </div>
                  <div className="relative flex-1 rounded-2xl bg-[#DCE8F6] px-3.5 py-2.5 text-xs italic leading-relaxed text-[#1D2430]">
                    {buildOnboardingPreview({ firstName, goal, guidanceStyle })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="btn-gold-gloss flex h-13 w-full items-center justify-center gap-2 rounded-full text-base font-bold"
                >
                  <span>Continue</span>
                  <ArrowRight className="h-5 w-5" />
                </button>
              </div>
            )}

            {step === 4 && (
              <StarterQuestion
                title="What would you like to try first?"
                subtitle="Choose how to start your first conversation."
                options={ACTIVITIES}
                value={activity}
                onChoose={setActivity}
                onNext={() => setStep(5)}
              />
            )}

            {step === 5 && (
              <StarterQuestion
                title="When is your quiet time?"
                subtitle="We'll suggest a prompt that fits your day."
                options={TIMES}
                value={time}
                onChoose={setTime}
                onNext={() => setStep(SUMMARY_STEP)}
              />
            )}

            {step === SUMMARY_STEP && starterPlan && (
              <div className="space-y-3">
                <div className="px-2 text-center sm:px-4">
                  <h1 className="font-serif text-[30px] font-bold leading-tight text-[#1D1810]">
                    Your personal plan
                  </h1>
                  <GoldFlourish className="mt-2 w-36" />
                  <p className="mt-2 text-sm text-[#3E3628]">Here’s how we’ll begin.</p>
                </div>

                <div className="overflow-hidden rounded-2xl border border-[#8E8765] bg-[#FFFDF7]">
                  <div className="divide-y divide-[#E4D8BA] text-sm">
                    <div className="flex items-center gap-3 px-3 py-2">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FBE7B5]">
                        <StorybookIcon name="target" className="h-6 w-6" />
                      </div>
                      <span className="h-5 w-px bg-[#D8C9A4]" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <span className="font-bold text-[#1D1810]">Goal: </span>
                        <span className="text-[#3E3628]">{goal}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 px-3 py-2">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FBE7B5]">
                        <Sparkles className="h-5 w-5 text-[#8C5B14]" />
                      </div>
                      <span className="h-5 w-px bg-[#D8C9A4]" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <span className="font-bold text-[#1D1810]">Focus: </span>
                        <span className="text-[#3E3628]">{friction}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 px-3 py-2">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FBE7B5]">
                        <StorybookIcon name="graduation" className="h-6 w-6" />
                      </div>
                      <span className="h-5 w-px bg-[#D8C9A4]" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <span className="font-bold text-[#1D1810]">Guidance style: </span>
                        <span className="text-[#3E3628]">{getGuidanceStyleLabel(guidanceStyle)}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-[#C6AB68] bg-[#FFF5D6] px-4 py-3 text-center">
                  <p className="text-xs font-bold text-[#684712]">
                    {ACTIVITIES.find((item) => item.id === activity)?.title} · {TIMES.find((item) => item.id === time)?.title}
                  </p>
                  <p className="mt-1 font-serif text-[17px] font-bold text-[#302616]">
                    “{talkStarters(starterPlan)[0]}”
                  </p>
                  <p className="mt-1 text-xs text-[#554930]">Your first suggested prompt in Talk</p>
                </div>

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleComplete()}
                  className="btn-gold-gloss flex h-13 w-full items-center justify-center gap-2 rounded-full text-base font-bold disabled:opacity-60"
                >
                  <span>{saving ? 'Saving your answers…' : user.entitlement.active ? 'Begin my journey' : 'See subscription plans'}</span>
                  <ArrowRight className="h-5 w-5" />
                </button>
              </div>
            )}
          </ParchmentSheet>
        </div>
      </div>
    </div>
  );
}
