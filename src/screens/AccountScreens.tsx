import { useScreenState } from '../hooks/useScreenState';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { useCallback, useEffect, useLayoutEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronRight,
  Crown,
  Download,
  Flag,
  GraduationCap,
  HelpCircle,
  LogOut,
  MailCheck,
  Mic,
  RefreshCw,
  Search,
  Shield,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  buildOnboardingPreview,
  ENVIRONMENTS,
  getGuidanceStyleLabel,
  getPlanDisplayLabel,
  type ChristianTradition,
  type EnvironmentId,
  type GuidanceStyle,
  type MentorAction,
  type PublicUser,
  type SubscriptionPlanId,
  type SubscriptionStatus,
  type SupportedVoiceName,
} from '../../shared/types';
import type { LegalDocType } from '../components/LegalModal';
import { MentorCaptions } from '../components/MentorCaptions';
import { MentorAvatar } from '../components/MentorAvatar';
import {
  GoldFlourish,
  OliveSprig,
  ParchmentSheet,
  StorybookIcon,
} from '../components/SanctuaryThemeKit';
import { MENTOR_SPRITE_PATHS } from '../hooks/useRiggedStage';
import { sampleDemoSpeechRms } from '../utils/mentorRigMath';
import { api, ApiError } from '../services/api';
import { BillingService, type BillingCatalogState } from '../services/BillingService';
import {
  getAuthRedirectUrl,
  isSupabaseClientConfigured,
  supabase,
} from '../services/supabaseClient';

export type AccountSection =
  | 'menu'
  | 'profile'
  | 'guidance'
  | 'voice'
  | 'environment'
  | 'scripture'
  | 'privacy'
  | 'subscription'
  | 'help';

const TRADITIONS: Array<{ id: ChristianTradition; label: string }> = [
  { id: 'non_denominational', label: 'Non-denominational' },
  { id: 'catholic', label: 'Catholic' },
  { id: 'protestant', label: 'Protestant' },
  { id: 'orthodox', label: 'Orthodox' },
  { id: 'exploring', label: 'Exploring Christianity' },
  { id: 'unspecified', label: 'Prefer not to specify' },
];

const VOICES: Array<{ id: SupportedVoiceName; description: string }> = [
  { id: 'Fenrir', description: 'Warm, grounded baritone (default)' },
  { id: 'Charon', description: 'Calm, unhurried and steady' },
  { id: 'Puck', description: 'Clear, bright conversational tone' },
  { id: 'Kore', description: 'Gentle, reassuring warmth' },
  { id: 'Zephyr', description: 'Light, peaceful cadence' },
];

const MENTOR_ACTION_CATALOG: Array<{
  num: number;
  id: MentorAction;
  label: string;
  usage: string;
}> = [
  { num: 1, id: 'hero', label: 'Hero (Idle)', usage: 'Study Hub & Active Talk idle' },
  { num: 2, id: 'speaking_base', label: 'Speaking Base', usage: 'Lip-sync & blinking while talking' },
  { num: 3, id: 'teach', label: 'Teach (Bible)', usage: 'Welcome, Talk Home & teaching turns' },
  { num: 4, id: 'open_hand', label: 'Open Hands', usage: 'Sign up & warm greeting reactions' },
  { num: 5, id: 'lean_in', label: 'Listen (Lean In)', usage: 'Listening while mic is active' },
  { num: 6, id: 'approve', label: 'Approve (Thumbs Up)', usage: 'Sign in & encouragement turns' },
  { num: 7, id: 'pray', label: 'Pray', usage: 'Prayer responses & moments' },
  { num: 8, id: 'rejoice', label: 'Rejoice', usage: 'Joyful gratitude & praise' },
  { num: 9, id: 'thoughtful', label: 'Thoughtful', usage: 'Reflecting / thinking state' },
  { num: 10, id: 'compassionate', label: 'Compassionate', usage: 'Empathetic & comfort replies' },
];

const FAQ_ITEMS = [
  {
    q: 'How long can each voice conversation last?',
    a: 'Subscribers enjoy unlimited Talk sessions, and each individual voice session lasts up to 5 minutes so conversations stay focused, peaceful, and responsive.',
  },
  {
    q: 'Which Bible translation does Bible Voice use?',
    a: 'Bible Voice uses the World English Bible (WEB), a clear, modern public-domain translation. Exact quotations are verified against the local WEB dataset.',
  },
  {
    q: 'Can I still view my Spiritual Journal if my subscription ends?',
    a: 'Yes. Your saved Spiritual Journal entries, account settings, data export, and account deletion tools remain accessible even without an active subscription.',
  },
  {
    q: 'How do I cancel or manage my Google Play subscription?',
    a: 'Subscriptions are managed directly through Google Play under Payments & subscriptions. Deleting your app account does not automatically cancel a Google Play subscription.',
  },
  {
    q: 'Is my microphone active outside of voice sessions?',
    a: 'No. Your microphone is only used during an active voice session after you consent, and stops immediately when you mute, switch to keyboard, background the app, or end the session.',
  },
  {
    q: 'Is Bible Voice a church or licensed counselor?',
    a: 'No. Bible Voice is an AI Bible companion for Scripture study, prayer, and encouragement. It does not replace a local church, pastor, or licensed mental health professional.',
  },
];

const DEV_STATES: SubscriptionStatus[] = [
  'active',
  'canceled_active',
  'grace_period',
  'pending',
  'expired',
  'revoked',
  'refunded',
];

export function AccountScreens({
  user,
  initialSection = 'menu',
  devVerifyToken,
  onUserUpdated,
  onSignedOut,
  onOpenPaywall,
  onOpenLegal,
  onSelectEnvironment,
  onJournalCleared,
  onViewSavedJournal,
}: {
  user: PublicUser;
  initialSection?: AccountSection;
  devVerifyToken?: string | null;
  onUserUpdated: (user: PublicUser) => void;
  onSignedOut: () => void;
  onOpenPaywall: () => void;
  onOpenLegal: (doc: LegalDocType) => void;
  onSelectEnvironment: (envId: EnvironmentId, autoDayNight: boolean) => void;
  onJournalCleared: () => void;
  onViewSavedJournal?: () => void;
}) {
  const [section, setSection] = useScreenState<AccountSection>(initialSection);
  useScreenScroll(section);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Profile fields
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [goal, setGoal] = useState(user.onboarding.goal || '');
  const [friction, setFriction] = useState(user.onboarding.friction || '');
  const [tradition, setTradition] = useState<ChristianTradition>(user.preferences.tradition);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Email verification
  const [verifyCode, setVerifyCode] = useState(devVerifyToken || '');

  // Translations & Billing catalog
  const [translations, setTranslations] = useState<
    Array<{ id: 'WEB'; name: string; abbreviation: string; license: string }>
  >([]);
  const [catalog, setCatalog] = useState<BillingCatalogState | null>(null);

  // Privacy / Delete account
  const [confirmClearJournals, setConfirmClearJournals] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [confirmOAuthDelete, setConfirmOAuthDelete] = useState(false);
  const [showDeleteBox, setShowDeleteBox] = useState(false);

  // Help / Report
  const [faqQuery, setFaqQuery] = useState('');
  const [reportReason, setReportReason] = useState('');
  const [reportExcerpt, setReportExcerpt] = useState('');
  const [reportSent, setReportSent] = useState(false);
  const [previewAction, setPreviewAction] = useState<MentorAction>('teach');
  const [previewSpeaking, setPreviewSpeaking] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const getPreviewSpeechRms = useCallback(() => sampleDemoSpeechRms(performance.now()), []);

  useEffect(() => {
    setName(user.name);
    setEmail(user.email);
    setGoal(user.onboarding.goal || '');
    setFriction(user.onboarding.friction || '');
    setTradition(user.preferences.tradition);
  }, [user]);

  useLayoutEffect(() => {
    if (initialSection === 'privacy' && onViewSavedJournal) return;
    void api
      .getTranslations()
      .then((res) => setTranslations(res.translations))
      .catch(() => {});
    void BillingService.loadCatalog()
      .then((c) => setCatalog(c))
      .catch(() => {});
  }, [initialSection, Boolean(onViewSavedJournal)]);

  const clearFeedback = () => {
    setNotice(null);
    setError(null);
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await api.updateProfile({ name, email, goal, friction, tradition });
      onUserUpdated(res.user);
      setNotice('Profile saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdatePassword = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.updatePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update password.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEmail = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await api.verifyEmail(verifyCode);
      onUserUpdated(res.user);
      setNotice('Email address verified.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Invalid verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    clearFeedback();
    setBusy(true);
    try {
      if (isSupabaseClientConfigured() && supabase) {
        const { error: resendErr } = await supabase.auth.resend({
          type: 'signup',
          email: user.email,
          options: { emailRedirectTo: getAuthRedirectUrl('/') },
        });
        if (resendErr) {
          setError(resendErr.message);
        } else {
          setNotice(`Verification email sent to ${user.email}.`);
        }
        return;
      }
      const res = await api.resendVerification();
      setNotice(res.message);
      if (res.devVerificationToken) {
        setVerifyCode(res.devVerificationToken);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to resend verification.');
    } finally {
      setBusy(false);
    }
  };

  const updatePref = async (patch: Parameters<typeof api.updatePreferences>[0]) => {
    clearFeedback();
    try {
      const res = await api.updatePreferences(patch);
      onUserUpdated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update preference.');
    }
  };

  const handleExportAccount = async () => {
    clearFeedback();
    setBusy(true);
    try {
      const data = await api.exportAccount();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bible-voice-account-export.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Your account export has been downloaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAllSessions = async () => {
    clearFeedback();
    setBusy(true);
    try {
      const res = await api.deleteAllJournals();
      setConfirmClearJournals(false);
      onJournalCleared();
      setNotice(`Removed ${res.deletedCount} saved journal ${res.deletedCount === 1 ? 'entry' : 'entries'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clear saved sessions.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccount = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      await api.deleteAccount(deletePassword, user.hasPassword === false && confirmOAuthDelete);
      if (supabase) {
        await supabase.auth.signOut().catch(() => {});
      }
      onSignedOut();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to delete account.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    clearFeedback();
    setBusy(true);
    try {
      const res = await BillingService.restorePurchases();
      onUserUpdated(res.user);
      setNotice(
        res.message ||
          (res.restored ? 'Subscription restored.' : 'No active subscription found to restore.')
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore purchases.');
    } finally {
      setBusy(false);
    }
  };

  const handleSimulate = async (status: SubscriptionStatus, planId: SubscriptionPlanId) => {
    clearFeedback();
    setBusy(true);
    try {
      const updated = await BillingService.simulateLifecycle(status, planId);
      onUserUpdated(updated);
      setNotice(`Development subscription state set to: ${status.replace('_', ' ')}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!reportReason.trim()) return;
    clearFeedback();
    setBusy(true);
    try {
      await api.submitReport({
        sessionType: 'general',
        reason: reportReason,
        excerpt: reportExcerpt || undefined,
      });
      setReportSent(true);
      setReportReason('');
      setReportExcerpt('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    try {
      if (supabase) {
        await supabase.auth.signOut().catch(() => {});
      }
      await api.signOut();
    } finally {
      onSignedOut();
    }
  };

  const firstName = user.name.trim().split(/\s+/)[0] || 'friend';
  const filteredFaq = FAQ_ITEMS.filter(
    (item) =>
      !faqQuery.trim() ||
      item.q.toLowerCase().includes(faqQuery.toLowerCase()) ||
      item.a.toLowerCase().includes(faqQuery.toLowerCase())
  );

  const permanentPremium = user.entitlement.active && user.entitlement.source === 'permanent';
  const subscriptionShort = permanentPremium ? 'Permanent Premium' : user.entitlement.active
    ? `${getPlanDisplayLabel(user.entitlement.planId)} · Active`
    : user.entitlement.status === 'none'
      ? 'Not subscribed'
      : user.entitlement.status.replace('_', ' ');

  const stackedRows: Array<{
    id: Exclude<AccountSection, 'menu' | 'profile'>;
    title: string;
    rightValue?: string;
    isSubscription?: boolean;
    icon: typeof GraduationCap;
  }> = [
    {
      id: 'guidance',
      title: 'Guidance style',
      rightValue: getGuidanceStyleLabel(user.preferences.guidanceStyle),
      icon: GraduationCap,
    },
    {
      id: 'voice',
      title: 'Voice & animation',
      icon: Mic,
    },
    {
      id: 'environment',
      title: 'Environment settings',
      icon: Sun,
    },
    {
      id: 'scripture',
      title: 'Scripture preferences',
      icon: BookOpen,
    },
    {
      id: 'privacy',
      title: 'Privacy & data',
      icon: Shield,
    },
    {
      id: 'subscription',
      title: 'Your subscription',
      rightValue: subscriptionShort,
      isSubscription: true,
      icon: Crown,
    },
    {
      id: 'help',
      title: 'Help & legal',
      icon: HelpCircle,
    },
  ];

  // ==================== MAIN YOU MENU (Matches 1227fd81 Mockup 1:1) ====================
  if (section === 'menu') {
    return (
      <div className="mx-auto flex w-full max-w-[490px] flex-col pt-4 sm:pt-8 lg:max-w-[560px] lg:pb-6">
        <div className="parchment-sheet relative rounded-[30px] px-3 pt-3 pb-3 sm:px-6 sm:pt-5">
          {/* Botanical olive sprigs */}
          <OliveSprig side="left" className="absolute -left-0.5 top-16 h-13 w-9 opacity-85" />
          <OliveSprig side="right" className="absolute -right-0.5 top-12 h-14 w-10 opacity-85" />

          {/* Header row: Circular golden-rimmed mentor portrait overlapping top-left + "You" title */}
          <div className="relative z-20 flex items-end gap-3.5 px-1">
            <div className="-mt-14 h-24 w-24 shrink-0 overflow-hidden rounded-full border-[3px] border-[#D99216] bg-gradient-to-b from-[#FFF3C9] to-[#F7D786] shadow-[0_10px_24px_rgba(32,22,8,0.28)] sm:h-28 sm:w-28">
              <img
                src="/assets/mentor/hero.webp"
                alt="Bible Voice portrait"
                className="h-full w-full scale-110 object-cover object-top"
              />
            </div>

            <div className="min-w-0 flex-1 pb-0.5">
              <h1 className="font-serif text-[34px] font-bold leading-none text-[#1D1810] sm:text-4xl">
                You
              </h1>
              <p className="mt-1 text-xs font-medium text-[#3E3628] sm:text-sm">
                Manage your faith journey
              </p>
              <GoldFlourish className="mx-0 mt-1.5 w-32" />
            </div>
          </div>

          {notice && (
            <div className="relative z-10 mt-3 rounded-2xl border border-[#7E9648] bg-[#EEF5DE] px-4 py-2 text-xs font-semibold text-[#2B4016]">
              {notice}
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="relative z-10 mt-3 rounded-2xl border border-[#D9822B] bg-[#FFF2DF] px-4 py-2 text-xs font-semibold text-[#7A3B08]"
            >
              {error}
            </div>
          )}

          {/* Highlighted Sunlit-Gold Spiritual Goal Banner Row */}
          <button
            type="button"
            onClick={() => {
              clearFeedback();
              setSection('profile');
            }}
            className="parchment-tile-selected relative z-10 mt-2.5 flex min-h-[58px] w-full items-center gap-2 rounded-[20px] px-3 py-1.5 text-left"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FAD97A]/70">
              <StorybookIcon name="target" className="h-7 w-7" />
            </span>
            <span aria-hidden="true" className="h-8 w-px bg-[#D99216]/45" />
            <div className="min-w-0 flex-1">
              <p className="font-serif text-[15px] font-bold text-[#1D1810]">Spiritual goal</p>
              <p className="truncate text-xs font-medium text-[#3E3628] sm:text-sm">
                {user.onboarding.goal || 'Grow closer to God'}
              </p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-[#4B3814]" />
          </button>

          {/* Email verification notice if unverified */}
          {!user.emailVerified && (
            isSupabaseClientConfigured() ? (
              <div className="relative z-10 mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#D99216]/60 bg-[#FFF8E4] p-3.5">
                <div className="flex items-start gap-2.5">
                  <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#A4680A]" />
                  <div>
                    <p className="text-xs font-bold text-[#1D1810]">Confirm your email address</p>
                    <p className="text-[11px] text-[#5C4E38]">
                      Open the confirmation link sent to {user.email}.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleResendVerification()}
                  className="btn-cream-outline h-9 rounded-full px-3.5 text-xs font-bold"
                >
                  Resend email
                </button>
              </div>
            ) : (
              <form
                onSubmit={handleVerifyEmail}
                className="relative z-10 mt-3 space-y-2.5 rounded-2xl border border-[#D99216]/60 bg-[#FFF8E4] p-3.5"
              >
                <div className="flex items-start gap-2.5">
                  <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#A4680A]" />
                  <div>
                    <p className="text-xs font-bold text-[#1D1810]">Verify your email address</p>
                    <p className="text-[11px] text-[#5C4E38]">
                      Enter your verification code below to confirm {user.email}.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value)}
                    placeholder="Paste verification code"
                    aria-label="Email verification code"
                    className="parchment-input h-10 min-w-[160px] flex-1 rounded-full px-3.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={!verifyCode.trim() || busy}
                    className="btn-gold-gloss h-10 rounded-full px-4 text-xs font-bold disabled:opacity-50"
                  >
                    Verify
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleResendVerification()}
                    className="btn-cream-outline h-10 rounded-full px-3.5 text-xs font-bold"
                  >
                    Resend
                  </button>
                </div>
              </form>
            )
          )}

          {/* Stacked Cream Settings Rows — single-line crisp alignment */}
          <nav aria-label="Account settings" className="relative z-10 mt-2 space-y-1.5">
            {stackedRows.map((row) => {
              const Icon = row.icon;
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setSection(row.id);
                  }}
                  className="parchment-tile flex min-h-12 w-full items-center gap-2 rounded-2xl px-2.5 py-1 text-left sm:gap-3 sm:px-3.5"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FCE6AE] text-[#7A4B0C]">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 text-sm leading-tight font-bold text-[#1D1810] sm:text-[15px]">
                    {row.title}
                  </span>

                  {row.rightValue && (
                    <>
                      <span aria-hidden="true" className="h-5 w-px shrink-0 bg-[#D7C7A0]" />
                      <span
                        className={`flex max-w-[40%] items-center gap-1 text-right text-xs font-bold sm:text-xs ${
                          row.isSubscription && user.entitlement.active
                            ? 'text-[#216D32]'
                            : 'text-[#3E3628]'
                        }`}
                      >
                        {row.isSubscription && user.entitlement.active && (
                          <span className="h-2 w-2 rounded-full bg-[#216D32]" aria-hidden="true" />
                        )}
                        <span>{row.rightValue}</span>
                      </span>
                    </>
                  )}

                  <ChevronRight className="h-4 w-4 shrink-0 text-[#4B4132]" />
                </button>
              );
            })}
          </nav>

          {/* Compact account footer + Sign out */}
          <div className="relative z-10 mt-2 flex items-center justify-between gap-2 border-t border-[#D7C7A0] px-1 pt-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-[#1D1810]">{user.name}</p>
              <p className="truncate text-[11px] text-[#5C4E38]">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="btn-cream-outline inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-bold"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== SUB-SECTIONS ====================
  return (
    <div className="mx-auto flex w-full max-w-[620px] flex-col gap-2 sm:gap-4 lg:pb-8">
      <button
        type="button"
        onClick={() => {
          clearFeedback();
          if (onViewSavedJournal) onOpenPaywall();
          else setSection('menu');
        }}
        className="inline-flex h-10 w-fit items-center gap-1.5 rounded-full border border-[#F8E2A8]/50 bg-[#2A331C]/75 px-4 text-xs font-bold text-[#FFFDF7] shadow-md backdrop-blur-md hover:bg-[#2A331C]/95"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>{onViewSavedJournal ? 'Back to plans' : 'Back to You'}</span>
      </button>

      {notice && (
        <div className="rounded-2xl border border-[#7E9648] bg-[#EEF5DE] px-4 py-3 text-sm font-semibold text-[#2B4016] shadow-md">
          {notice}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-[#D9822B] bg-[#FFF2DF] px-4 py-3 text-sm font-semibold text-[#7A3B08] shadow-md"
        >
          {error}
        </div>
      )}

      {/* PROFILE */}
      {section === 'profile' && (
        <div className="space-y-4">
          <ParchmentSheet>
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="text-center">
                <h1 className="font-serif text-2xl font-bold text-[#1D1810]">
                  Profile &amp; Spiritual Goal
                </h1>
                <GoldFlourish className="mt-1.5 w-36" />
              </div>

              <div>
                <label htmlFor="prof-name" className="mb-1 block text-xs font-bold text-[#5C4E38]">
                  Full name
                </label>
                <input
                  id="prof-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="parchment-input h-12 w-full rounded-full px-4 text-sm font-medium"
                />
              </div>

              <div>
                <label htmlFor="prof-email" className="mb-1 block text-xs font-bold text-[#5C4E38]">
                  Email address
                </label>
                <input
                  id="prof-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="parchment-input h-12 w-full rounded-full px-4 text-sm font-medium"
                />
              </div>

              <div>
                <label htmlFor="prof-goal" className="mb-1 block text-xs font-bold text-[#5C4E38]">
                  Spiritual goal
                </label>
                <input
                  id="prof-goal"
                  type="text"
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  className="parchment-input h-12 w-full rounded-full px-4 text-sm font-medium"
                />
              </div>

              <div>
                <label htmlFor="prof-friction" className="mb-1 block text-xs font-bold text-[#5C4E38]">
                  Current focus or area of interest
                </label>
                <input
                  id="prof-friction"
                  type="text"
                  value={friction}
                  onChange={(e) => setFriction(e.target.value)}
                  className="parchment-input h-12 w-full rounded-full px-4 text-sm font-medium"
                />
              </div>

              <div>
                <label htmlFor="prof-tradition" className="mb-1 block text-xs font-bold text-[#5C4E38]">
                  Christian tradition (optional)
                </label>
                <select
                  id="prof-tradition"
                  value={tradition}
                  onChange={(e) => setTradition(e.target.value as ChristianTradition)}
                  className="parchment-input h-12 w-full rounded-full px-4 text-sm font-medium"
                >
                  {TRADITIONS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="btn-gold-gloss h-12 w-full rounded-full text-sm font-bold disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save profile'}
              </button>
            </form>
          </ParchmentSheet>

          <ParchmentSheet showSprigs={false}>
            {user.hasPassword === false ? (
              <div className="space-y-2">
                <h2 className="font-serif text-xl font-bold text-[#1D1810]">Google sign-in active</h2>
                <p className="text-xs leading-relaxed text-[#5C4E38]">
                  This account signs in through Google. Password and security settings are managed directly in your Google Account.
                </p>
              </div>
            ) : (
              <form onSubmit={handleUpdatePassword} className="space-y-4">
                <h2 className="font-serif text-xl font-bold text-[#1D1810]">Update password</h2>
                <div>
                  <label htmlFor="cur-pwd" className="mb-1 block text-xs font-bold text-[#5C4E38]">
                    Current password
                  </label>
                  <input
                    id="cur-pwd"
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="parchment-input h-12 w-full rounded-full px-4 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="new-pwd" className="mb-1 block text-xs font-bold text-[#5C4E38]">
                    New password (at least 8 characters)
                  </label>
                  <input
                    id="new-pwd"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="parchment-input h-12 w-full rounded-full px-4 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-cream-outline h-12 w-full rounded-full text-sm font-bold disabled:opacity-50"
                >
                  Update password
                </button>
              </form>
            )}
          </ParchmentSheet>
        </div>
      )}

      {/* GUIDANCE STYLE */}
      {section === 'guidance' && (
        <ParchmentSheet>
          <div className="space-y-4">
            <div className="text-center">
              <h1 className="font-serif text-2xl font-bold text-[#1D1810]">Guidance Style</h1>
              <GoldFlourish className="mt-1.5 w-32" />
              <p className="mt-2 text-sm text-[#3E3628]">
                Choose how your Bible mentor speaks with you across Talk and Bible Study.
              </p>
            </div>

            <div className="space-y-2.5" role="radiogroup" aria-label="Guidance style">
              {(
                [
                  {
                    id: 'gentle',
                    title: 'Gentle Companion',
                    subtitle: 'Warm, compassionate and reassuring',
                  },
                  {
                    id: 'teacher',
                    title: 'Biblical Teacher',
                    subtitle: 'Clear, knowledgeable and practical',
                  },
                  {
                    id: 'direct',
                    title: 'Direct Wisdom',
                    subtitle: 'Thoughtful, honest and growth-focused',
                  },
                ] as Array<{ id: GuidanceStyle; title: string; subtitle: string }>
              ).map((opt) => {
                const selected = user.preferences.guidanceStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => void updatePref({ guidanceStyle: opt.id })}
                    className={`flex min-h-[68px] w-full items-center justify-between rounded-2xl px-4 py-3 text-left transition-all ${
                      selected ? 'parchment-tile-selected' : 'parchment-tile'
                    }`}
                  >
                    <div>
                      <p className="font-serif text-base font-bold text-[#1D1810]">{opt.title}</p>
                      <p className="text-xs text-[#4B4132]">{opt.subtitle}</p>
                    </div>
                    {selected && (
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#D99216] text-white">
                        <Check className="h-3.5 w-3.5 stroke-[3]" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="rounded-2xl border border-[#C6D5E3] bg-[#EFF7FD] p-4">
              <p className="text-xs font-bold uppercase tracking-wide text-[#4D6429]">Preview</p>
              <p className="mt-1.5 font-serif text-sm italic leading-relaxed text-[#1D1810]">
                “
                {buildOnboardingPreview({
                  firstName,
                  goal: user.onboarding.goal,
                  guidanceStyle: user.preferences.guidanceStyle,
                })}
                ”
              </p>
            </div>
          </div>
        </ParchmentSheet>
      )}

      {/* VOICE & ANIMATION */}
      {section === 'voice' && (
        <ParchmentSheet>
          <div className="space-y-5">
            <div className="text-center">
              <h1 className="font-serif text-2xl font-bold text-[#1D1810]">
                Voice &amp; Animation
              </h1>
              <GoldFlourish className="mt-1.5 w-36" />
            </div>

            <div className="space-y-2.5">
              {(
                [
                  {
                    key: 'spokenReplies',
                    title: 'Spoken mentor replies',
                    desc: 'Hear natural spoken replies during Talk and Guided Bible Studies.',
                  },
                  {
                    key: 'liveCaptions',
                    title: 'Live captions',
                    desc: 'Show clear subtitles alongside spoken audio.',
                  },
                  {
                    key: 'reducedMotion',
                    title: 'Reduced motion',
                    desc: 'Minimize character breathing, parallax, and ambient environmental animations.',
                  },
                  {
                    key: 'environmentalAnimations',
                    title: 'Environmental animations',
                    desc: 'Subtle sunlight rays, candle flicker, olive leaves, and night starlight.',
                  },
                  {
                    key: 'ambientSound',
                    title: 'Ambient sanctuary sound',
                    desc: 'Soft optional background ambience during Talk sessions (off by default; automatically ducks during speech).',
                  },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="parchment-tile flex min-h-[60px] cursor-pointer items-center justify-between gap-3 rounded-2xl px-3 py-2 sm:px-4 sm:py-3"
                >
                  <div>
                    <p className="text-sm font-bold text-[#1D1810]">{item.title}</p>
                    <p className="text-xs text-[#5C4E38]">{item.desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={user.preferences[item.key]}
                    onChange={(e) => void updatePref({ [item.key]: e.target.checked })}
                    className="h-5 w-5 shrink-0 accent-[#D99216]"
                  />
                </label>
              ))}
            </div>

            <div className="space-y-2.5">
              <p className="text-sm font-bold text-[#1D1810]">Mentor voice</p>
              <div className="grid grid-cols-2 gap-2">
                {VOICES.map((v) => {
                  const selected = user.preferences.voiceName === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => void updatePref({ voiceName: v.id })}
                      className={`flex min-h-[58px] items-center justify-between rounded-2xl px-2.5 py-2 sm:px-4 text-left ${
                        selected ? 'parchment-tile-selected' : 'parchment-tile'
                      }`}
                    >
                      <div>
                        <p className="text-sm font-bold text-[#1D1810]">{v.id}</p>
                        <p className="text-xs text-[#5C4E38]">{v.description}</p>
                      </div>
                      {selected && <Check className="h-4 w-4 text-[#A4680A]" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="playback-vol" className="font-bold text-[#1D1810]">
                  Playback volume
                </label>
                <span className="font-mono text-xs font-bold text-[#8C570A] tabular-nums">
                  {Math.round(user.preferences.playbackVolume * 100)}%
                </span>
              </div>
              <input
                id="playback-vol"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={user.preferences.playbackVolume}
                onChange={(e) => void updatePref({ playbackVolume: Number(e.target.value) })}
                className="mt-2 w-full accent-[#D99216]"
              />
            </div>

            {/* Interactive Mentor Action Sheet Viewer */}
            <details
              className="space-y-3 border-t border-[#DECFA8]"
              onToggle={event => {
                setPreviewOpen(event.currentTarget.open);
                if (!event.currentTarget.open) setPreviewSpeaking(false);
              }}
            >
              <summary className="cursor-pointer py-3 font-serif text-lg font-bold">
                Preview mentor animations
              </summary>

              <div className="flex flex-col items-center rounded-2xl border border-[#DFC996] bg-[#FAF0D8]/90 px-4 py-4">
                {previewOpen && (
                  <MentorAvatar
                    action={previewAction}
                    isSpeakingAudio={previewSpeaking}
                    getAudioRms={previewSpeaking ? getPreviewSpeechRms : undefined}
                    reducedMotion={user.preferences.reducedMotion}
                    size="medium"
                    className="preview-mentor"
                  />
                )}
                <p className="mt-2 text-xs font-bold text-[#1D1810]">
                  {previewSpeaking
                    ? 'Speaking preview'
                    : `${MENTOR_ACTION_CATALOG.find((a) => a.id === previewAction)?.num}. ${
                        MENTOR_ACTION_CATALOG.find((a) => a.id === previewAction)?.label
                      }`}
                </p>
                <p className="text-[11px] text-[#5C4E38]">
                  {previewSpeaking
                    ? 'Silent preview of expressions and captions.'
                    : MENTOR_ACTION_CATALOG.find((a) => a.id === previewAction)?.usage}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewSpeaking((prev) => {
                      const next = !prev;
                      if (next) setPreviewAction('speaking_base');
                      return next;
                    });
                  }}
                  className={`mt-3 inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-sm font-bold ${
                    previewSpeaking ? 'btn-cream-outline' : 'btn-gold-gloss'
                  }`}
                >
                  <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{previewSpeaking ? 'Stop preview' : 'Preview speech & captions'}</span>
                </button>
                {previewSpeaking && (
                  <div className="mt-3 w-full rounded-2xl bg-[#FFFDF7] px-3 pb-3">
                    <MentorCaptions
                      text="Peace be with you. What would you like to explore together today?"
                      speaker="mentor"
                      streaming={false}
                      reducedMotion={user.preferences.reducedMotion}
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {MENTOR_ACTION_CATALOG.map((item) => {
                  const selected = !previewSpeaking && previewAction === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setPreviewSpeaking(false);
                        setPreviewAction(item.id);
                      }}
                      className={`flex flex-col items-center rounded-2xl p-2 text-center transition-all ${
                        selected ? 'parchment-tile-selected' : 'parchment-tile'
                      }`}
                    >
                      <img
                        src={MENTOR_SPRITE_PATHS[item.id]}
                        alt={item.label}
                        loading="lazy"
                        className="h-20 w-20 object-contain"
                      />
                      <span className="mt-1 text-xs font-bold text-[#1D1810]">
                        {item.num}. {item.label}
                      </span>
                      <span className="mt-0.5 text-[10.5px] leading-tight text-[#5C4E38]">
                        {item.usage}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1.5 pt-1">
                <p className="text-xs font-bold text-[#5C4E38]">
                  Full Reference Model Sheet
                </p>
                <div className="overflow-hidden rounded-2xl border border-[#D8C59A] bg-white shadow-sm">
                  <img
                    src="/assets/mentor/action_sheet.jpg"
                    alt="Bible Mentor reference action sheet"
                    loading="lazy"
                    className="w-full object-contain"
                  />
                </div>
              </div>
            </details>
          </div>
        </ParchmentSheet>
      )}

      {/* ENVIRONMENT SETTINGS */}
      {section === 'environment' && (
        <ParchmentSheet>
          <div className="space-y-4">
            <div className="text-center">
              <h1 className="font-serif text-2xl font-bold text-[#1D1810]">
                Biblical Environments
              </h1>
              <GoldFlourish className="mt-1.5 w-36" />
              <p className="mt-2 text-sm text-[#3E3628]">
                Choose a peaceful setting for your Talk and Bible Study backdrop.
              </p>
            </div>

            <label className="parchment-tile flex min-h-[60px] cursor-pointer items-center justify-between gap-3 rounded-2xl px-3 py-2 sm:px-4 sm:py-3">
              <div>
                <p className="text-sm font-bold text-[#1D1810]">Automatic day &amp; night sync</p>
                <p className="text-xs text-[#5C4E38]">
                  Change the scenery with the time of day.
                </p>
              </div>
              <input
                type="checkbox"
                checked={user.preferences.autoDayNight}
                onChange={(e) =>
                  onSelectEnvironment(user.preferences.environmentId, e.target.checked)
                }
                className="h-5 w-5 shrink-0 accent-[#D99216]"
              />
            </label>

            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              {ENVIRONMENTS.map((env) => {
                const selected =
                  !user.preferences.autoDayNight && user.preferences.environmentId === env.id;
                return (
                  <button
                    key={env.id}
                    type="button"
                    onClick={() => onSelectEnvironment(env.id, false)}
                    className={`group overflow-hidden rounded-2xl text-left transition-all ${
                      selected ? 'parchment-tile-selected' : 'parchment-tile'
                    }`}
                  >
                    <div className="relative h-16 w-full overflow-hidden sm:h-28">
                      <img
                        src={env.imagePath}
                        alt={env.name}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      {selected && (
                        <span className="absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#D99216] text-white shadow">
                          <Check className="h-3.5 w-3.5 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <div className="p-2 sm:p-3">
                      <p className="font-serif text-sm font-bold text-[#1D1810] sm:text-base">{env.name}</p>
                      <p className="mt-0.5 text-xs text-[#5C4E38]">{env.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </ParchmentSheet>
      )}

      {/* SCRIPTURE PREFERENCES */}
      {section === 'scripture' && (
        <ParchmentSheet>
          <div className="space-y-4">
            <div className="text-center">
              <h1 className="font-serif text-2xl font-bold text-[#1D1810]">
                Scripture Preferences
              </h1>
              <GoldFlourish className="mt-1.5 w-36" />
              <p className="mt-2 text-sm text-[#3E3628]">
                Bible Voice only lists translations bundled with verified, legally clear public-domain text.
              </p>
            </div>

            <div className="space-y-3">
              {(translations.length > 0
                ? translations
                : [
                    {
                      id: 'WEB' as const,
                      name: 'World English Bible',
                      abbreviation: 'WEB',
                      license: 'Public Domain',
                    },
                  ]
              ).map((t) => (
                <div
                  key={t.id}
                  className="parchment-tile-selected flex items-center justify-between rounded-2xl p-4"
                >
                  <div>
                    <p className="font-serif text-base font-bold text-[#1D1810]">
                      {t.name} ({t.abbreviation})
                    </p>
                    <p className="text-xs font-medium text-[#4B4132]">
                      {t.license} · Verified local Scripture dataset
                    </p>
                  </div>
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#D99216] text-white">
                    <Check className="h-3.5 w-3.5 stroke-[3]" />
                  </span>
                </div>
              ))}
            </div>

            <p className="text-xs leading-relaxed text-[#5C4E38]">
              Exact Scripture quotations are verified against our bundled World English Bible dataset so passages are never invented. If a passage is not bundled, your mentor paraphrases honestly and labels it clearly.
            </p>
          </div>
        </ParchmentSheet>
      )}

      {/* PRIVACY & DATA */}
      {section === 'privacy' && (
        <ParchmentSheet>
          <div className="space-y-5">
            <div className="text-center">
              <h1 className="font-serif text-2xl font-bold text-[#1D1810]">Privacy &amp; Data</h1>
              <GoldFlourish className="mt-1.5 w-32" />
              <p className="mt-2 text-sm text-[#3E3628]">
                Control what is stored in your account and export or delete your data at any time.
              </p>
            </div>

            {onViewSavedJournal && (
              <div className="space-y-2 text-center">
                <p className="text-sm font-semibold">{user.email}</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button className="btn-cream-outline h-11 rounded-full px-4 text-sm font-bold" onClick={onViewSavedJournal}>
                    Saved journal
                  </button>
                  <button className="btn-cream-outline h-11 rounded-full px-4 text-sm font-bold" onClick={handleSignOut}>
                    Sign out
                  </button>
                </div>
              </div>
            )}
            <div className="space-y-2.5">
              <label className="parchment-tile flex min-h-[60px] cursor-pointer items-center justify-between gap-3 rounded-2xl px-3 py-2 sm:px-4 sm:py-3">
                <div>
                  <p className="text-sm font-bold text-[#1D1810]">Save conversation transcripts</p>
                  <p className="text-xs text-[#5C4E38]">
                    When turned off, saved journal summaries will omit full message transcripts.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={user.preferences.saveTranscripts}
                  onChange={(e) => void updatePref({ saveTranscripts: e.target.checked })}
                  className="h-5 w-5 shrink-0 accent-[#D99216]"
                />
              </label>

              <label className="parchment-tile flex min-h-[60px] cursor-pointer items-center justify-between gap-3 rounded-2xl px-3 py-2 sm:px-4 sm:py-3">
                <div>
                  <p className="text-sm font-bold text-[#1D1810]">Save Spiritual Journal</p>
                  <p className="text-xs text-[#5C4E38]">
                    Allow saving recaps, Scripture cards, and personal reflection notes.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={user.preferences.saveSpiritualJournal}
                  onChange={(e) => void updatePref({ saveSpiritualJournal: e.target.checked })}
                  className="h-5 w-5 shrink-0 accent-[#D99216]"
                />
              </label>
            </div>

            <div className="rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] p-4 text-xs leading-relaxed text-[#4B4132]">
              <p className="font-bold text-[#1D1810]">How voice and prayer data are handled</p>
              <p className="mt-1">
                Voice audio is transmitted securely during active sessions to generate responses and is not kept as raw audio recordings by default. Conversations are never used for advertising.
              </p>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleExportAccount()}
                className="btn-cream-outline inline-flex h-11 items-center gap-2 rounded-full px-5 text-xs font-bold"
              >
                <Download className="h-4 w-4 text-[#8C5B14]" />
                <span>Export account data (JSON)</span>
              </button>

              {!confirmClearJournals ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearJournals(true)}
                  className="inline-flex h-11 items-center gap-2 rounded-full border border-[#C6B892] bg-[#FFFDF7] px-5 text-xs font-bold text-[#8E3B36] hover:border-[#A83C34]"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Delete all saved sessions</span>
                </button>
              ) : (
                <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#D9822B] bg-[#FFF2DF] p-3.5">
                  <span className="text-xs font-semibold text-[#7A3B08]">
                    Remove all saved Spiritual Journal entries?
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmClearJournals(false)}
                      className="btn-cream-outline h-9 rounded-full px-3.5 text-xs font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteAllSessions()}
                      className="h-9 rounded-full bg-[#A83C34] px-4 text-xs font-bold text-white"
                    >
                      Delete all
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-[#D7C7A0] pt-4">
              <h2 className="font-serif text-lg font-bold text-[#8E3B36]">
                Permanently delete account
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#4B4132]">
                This permanently removes your profile, preferences, sessions, and Spiritual Journal entries.
              </p>
              <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-[#D9822B] bg-[#FFF2DF] p-3.5 text-xs text-[#7A3B08]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B85C0B]" />
                <span>
                  <strong>Google Play subscription reminder:</strong> Deleting your Bible Voice account does not automatically cancel an active Google Play subscription. Please cancel your subscription in the Google Play Store to prevent future renewals.
                </span>
              </div>

              {!showDeleteBox ? (
                <button
                  type="button"
                  onClick={() => setShowDeleteBox(true)}
                  className="mt-3.5 h-10 rounded-full border border-[#A83C34] px-4 text-xs font-bold text-[#8E3B36] hover:bg-[#A83C34]/10"
                >
                  Delete my account...
                </button>
              ) : (
                <form onSubmit={handleDeleteAccount} className="mt-3.5 space-y-3">
                  {user.hasPassword === false ? (
                    <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#5C4E38]">
                      <input
                        type="checkbox"
                        checked={confirmOAuthDelete}
                        onChange={(e) => setConfirmOAuthDelete(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[#A83C34]"
                      />
                      <span>
                        I confirm that I want to permanently delete my Google-linked Bible Voice account and all saved data.
                      </span>
                    </label>
                  ) : (
                    <div>
                      <label htmlFor="del-pwd" className="mb-1 block text-xs font-bold text-[#5C4E38]">
                        Confirm your password to permanently delete your account
                      </label>
                      <input
                        id="del-pwd"
                        type="password"
                        required
                        value={deletePassword}
                        onChange={(e) => setDeletePassword(e.target.value)}
                        placeholder="Enter your current password"
                        className="parchment-input h-12 w-full rounded-full px-4 text-sm"
                      />
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowDeleteBox(false);
                        setDeletePassword('');
                        setConfirmOAuthDelete(false);
                      }}
                      className="btn-cream-outline h-10 rounded-full px-4 text-xs font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={
                        busy ||
                        (user.hasPassword === false ? !confirmOAuthDelete : !deletePassword)
                      }
                      className="h-10 rounded-full bg-[#A83C34] px-5 text-xs font-bold text-white hover:bg-[#BF483F] disabled:opacity-50"
                    >
                      {busy ? 'Deleting...' : 'Permanently delete account'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </ParchmentSheet>
      )}

      {/* SUBSCRIPTION */}
      {section === 'subscription' && (
        <ParchmentSheet>
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h1 className="font-serif text-2xl font-bold text-[#1D1810]">Your Subscription</h1>
                <p className="mt-1 text-sm font-bold text-[#216D32]">{subscriptionShort}</p>
              </div>
              {!permanentPremium && <button
                type="button"
                onClick={onOpenPaywall}
                className="btn-gold-gloss h-11 rounded-full px-5 text-sm font-bold"
              >
                {user.entitlement.active ? 'View plans' : 'Subscribe'}
              </button>}
            </div>

            <dl className="grid grid-cols-1 gap-3 rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-bold text-[#8C5B14]">Access level</dt>
                <dd className="mt-0.5 font-semibold text-[#1D1810]">
                  {user.entitlement.active
                    ? 'Unlimited Talk (5 min each) & Bible Studies'
                    : 'Journal & Account access only'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-bold text-[#8C5B14]">Renewal / Expiry</dt>
                <dd className="mt-0.5 font-semibold text-[#1D1810]">
                  {permanentPremium ? 'Never expires' : user.entitlement.expiresAt
                    ? new Date(user.entitlement.expiresAt).toLocaleDateString()
                    : 'No active renewal'}
                </dd>
              </div>
            </dl>

            {!permanentPremium && <>
            <p className="text-xs leading-relaxed text-[#5C4E38]">
              Billing and cancellations are managed securely through Google Play under Payments &amp; subscriptions.
            </p>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRestore()}
                className="btn-cream-outline inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-bold"
              >
                <RefreshCw className="h-4 w-4 text-[#8C5B14]" />
                <span>Restore purchases</span>
              </button>

              {catalog?.nativeBridgeAvailable && (
                <button
                  type="button"
                  onClick={() => void BillingService.openManageSubscriptions()}
                  className="btn-cream-outline inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-bold"
                >
                  <span>Manage in Google Play</span>
                </button>
              )}
            </div>
            </>}

            {catalog?.devSimulatorEnabled && (
              <div className="border-t border-[#D7C7A0] pt-4">
                <p className="text-xs font-bold text-[#8C570A]">
                  Development lifecycle tester (disabled in production)
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {DEV_STATES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleSimulate(
                          st,
                          user.entitlement.planId || 'biblenova'
                        )
                      }
                      className="parchment-tile min-h-[36px] rounded-full px-3 text-xs font-bold text-[#1D1810]"
                    >
                      {st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </ParchmentSheet>
      )}

      {/* HELP & LEGAL */}
      {section === 'help' && (
        <div className="space-y-4">
          <ParchmentSheet>
            <div className="space-y-4">
              <div className="text-center">
                <h1 className="font-serif text-2xl font-bold text-[#1D1810]">Help &amp; FAQ</h1>
                <GoldFlourish className="mt-1.5 w-28" />
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B5D45]" />
                <input
                  type="search"
                  value={faqQuery}
                  onChange={(e) => setFaqQuery(e.target.value)}
                  placeholder="Search common questions..."
                  aria-label="Search FAQ"
                  className="parchment-input h-11 w-full rounded-full pl-10 pr-4 text-sm"
                />
              </div>

              <div className="space-y-2.5">
                {filteredFaq.map((item) => (
                  <details
                    key={item.q}
                    className="rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] px-3"
                  >
                    <summary className="min-h-11 cursor-pointer py-3 text-sm font-bold">{item.q}</summary>
                    <p className="pb-3 text-sm leading-relaxed text-[#4B4132]">{item.a}</p>
                  </details>
                ))}
              </div>
            </div>
          </ParchmentSheet>

          <ParchmentSheet showSprigs={false}>
            <form onSubmit={handleReportSubmit} className="space-y-3">
              <div className="flex items-center gap-2">
                <Flag className="h-4 w-4 text-[#A4680A]" />
                <h2 className="font-serif text-lg font-bold text-[#1D1810]">
                  Report an AI response or contact support
                </h2>
              </div>
              <p className="text-xs text-[#4B4132]">
                Support email:{' '}
                <span className="font-bold text-[#8C570A]">support@biblenovavoice.app</span>
              </p>
              {reportSent && (
                <div className="rounded-2xl border border-[#7E9648] bg-[#EEF5DE] px-4 py-2.5 text-xs font-semibold text-[#2B4016]">
                  Thank you. Your report has been recorded for review.
                </div>
              )}
              <textarea
                rows={3}
                required
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                placeholder="Describe what happened or what response felt unhelpful or inaccurate..."
                className="parchment-input w-full rounded-2xl p-3 text-sm"
              />
              <input
                type="text"
                value={reportExcerpt}
                onChange={(e) => setReportExcerpt(e.target.value)}
                placeholder="Optional excerpt or Scripture reference"
                className="parchment-input h-11 w-full rounded-full px-4 text-sm"
              />
              <button
                type="submit"
                disabled={busy || !reportReason.trim()}
                className="btn-gold-gloss h-11 rounded-full px-6 text-xs font-bold disabled:opacity-50"
              >
                Submit report
              </button>
            </form>
          </ParchmentSheet>

          <ParchmentSheet showSprigs={false}>
            <div className="space-y-3 text-xs leading-relaxed text-[#4B4132]">
              <h2 className="font-serif text-lg font-bold text-[#1D1810]">
                About Bible Voice
              </h2>
              <p>
                Bible Voice is a real-time AI Bible companion designed to help you explore Scripture, pray, and reflect thoughtfully. It is an AI tool—not a pastor, local church, medical provider, or licensed counselor.
              </p>
              <div className="flex flex-wrap gap-4 pt-1 font-bold">
                <button
                  type="button"
                  onClick={() => onOpenLegal('terms')}
                  className="min-h-[40px] text-[#8C570A] underline underline-offset-4"
                >
                  Terms of Use
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLegal('privacy')}
                  className="min-h-[40px] text-[#8C570A] underline underline-offset-4"
                >
                  Privacy Policy
                </button>
              </div>
            </div>
          </ParchmentSheet>
        </div>
      )}
    </div>
  );
}
