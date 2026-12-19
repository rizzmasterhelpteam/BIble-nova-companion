import { Component, ViewTransition, useCallback, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { BookOpen, Crown, MessageCircle, NotebookPen, User as UserIcon } from 'lucide-react';
import {
  DEFAULT_USER_PREFERENCES,
  getPlanDisplayLabel,
  type EnvironmentId,
  type PublicUser,
} from '../shared/types';
import { BiblicalEnvironment } from './components/BiblicalEnvironment';
import { BrandMark } from './components/BrandMark';
import { LegalModal, type LegalDocType } from './components/LegalModal';
import { TopBrandBar } from './components/SanctuaryThemeKit';
import {
  loadLocalEnvironmentPref,
  saveLocalEnvironmentPref,
  useEnvironment,
} from './hooks/useEnvironment';
import { AccountScreens, type AccountSection } from './screens/AccountScreens';
import { JournalScreens } from './screens/JournalScreens';
import { MentorScreens } from './screens/MentorScreens';
import { AuthFlowScreen, OnboardingScreens } from './screens/OnboardingScreens';
import { STARTER_CACHE_KEY } from './utils/talkStarters';
import { PaywallScreen } from './screens/PaywallScreen';
import {
  PublicDeleteAccountPage,
  PublicLegalPage,
  ResetPasswordPage,
} from './screens/PublicPages';
import { StudyScreens } from './screens/StudyScreens';
import { preloadMentorSprites } from './hooks/useRiggedStage';
import { useScreenScroll } from './hooks/useScreenScroll';
import { changeScreen, useScreenState } from './hooks/useScreenState';
import { api } from './services/api';
import { signOutGoogleNative } from './services/googleAuth';
import { supabase } from './services/supabaseClient';
import { entryScreen } from './utils/entryScreen';

class SanctuaryErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error handled by fallback UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-[#2A331C] px-6 text-[#1D1810]">
          <div className="parchment-sheet max-w-sm rounded-[28px] p-6 text-center shadow-2xl">
            <h1 className="font-serif text-2xl font-bold">Peace be with you</h1>
            <p className="mt-2 text-sm text-[#4B4132]">
              A quick refresh is needed to reconnect your sanctuary view.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-gold-gloss mt-5 inline-flex h-11 w-full items-center justify-center rounded-full text-sm font-bold"
            >
              Refresh app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

type MainTab = 'talk' | 'study' | 'journal' | 'you';

const UI_TAB_KEY = 'bnv_last_tab';
const UI_PREFS_KEY = 'bnv_ui_prefs';

function loadSavedTab(): MainTab {
  try {
    const val = localStorage.getItem(UI_TAB_KEY);
    if (val === 'talk' || val === 'study' || val === 'journal' || val === 'you') return val;
  } catch {
    // ignore
  }
  return 'talk';
}

function clearAccountLocalCache(): void {
  try {
    localStorage.removeItem(UI_TAB_KEY);
    localStorage.removeItem(UI_PREFS_KEY);
    localStorage.removeItem(STARTER_CACHE_KEY);
  } catch {
    // ignore
  }
}

export default function App() {
  return (
    <SanctuaryErrorBoundary>
      <ViewTransition name="screen">
        <AppContent />
      </ViewTransition>
    </SanctuaryErrorBoundary>
  );
}

type PublicRoute = 'app' | 'privacy' | 'terms' | 'delete-account' | 'reset-password';

function detectPublicRoute(): PublicRoute {
  if (typeof window === 'undefined') return 'app';
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  const hash = window.location.hash.toLowerCase();
  if (path === '/auth/reset-password' || hash.includes('type=recovery')) {
    return 'reset-password';
  }
  if (path === '/privacy') return 'privacy';
  if (path === '/terms') return 'terms';
  if (path === '/delete-account') return 'delete-account';
  return 'app';
}

function AppContent() {
  const [booting, setBooting] = useState(true);
  const [publicRoute, setPublicRoute] = useScreenState<PublicRoute>(detectPublicRoute);
  const [devFeaturesEnabled, setDevFeaturesEnabled] = useState(false);
  const [testingAccessEnabled, setTestingAccessEnabled] = useState(false);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [freshLogin, setFreshLogin] = useState(false);
  const [dataPage, setDataPage] = useScreenState<'privacy' | 'journal' | null>(null);
  const entry = entryScreen(user, freshLogin, devFeaturesEnabled);
  const [authError, setAuthError] = useState<string | null>(null);
  const [devVerifyToken, setDevVerifyToken] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useScreenState<MainTab>(loadSavedTab);
  const [accountInitialSection, setAccountInitialSection] = useScreenState<AccountSection>('menu');
  const [paywallOpen, setPaywallVisible] = useState(false);
  const setPaywallOpen = useCallback((open: boolean) => {
    changeScreen(() => setPaywallVisible(open));
  }, []);
  const [paywallReason, setPaywallReason] = useState<string | null>(null);
  const [legalDoc, setLegalDoc] = useScreenState<LegalDocType | null>(null);
  const [journalRefreshNonce, setJournalRefreshNonce] = useState(0);
  const [immersiveOverlay, setImmersiveOverlay] = useState(false);

  const localEnvPref = loadLocalEnvironmentPref();
  const resolvedEnvironment = useEnvironment(
    user?.preferences.environmentId || localEnvPref.environmentId,
    user ? user.preferences.autoDayNight : localEnvPref.autoDayNight
  );

  useScreenScroll(publicRoute);
  useEffect(preloadMentorSprites, []);

  // A subscription can expire while the app is open or in the background.
  const accountId = user?.id;
  const validUntil = user?.entitlement.status === 'grace_period'
    ? user.entitlement.graceEndsAt : user?.entitlement.expiresAt;
  useEffect(() => {
    if (entry !== 'main' || !accountId) return;
    let cancelled = false;
    let timer: number | undefined;
    const expires = Date.parse(validUntil || '');
    const refresh = async () => {
      try {
        const session = await api.getSession();
        if (cancelled) return;
        const current = session.user;
        if (!session.authenticated || !current) {
          changeScreen(() => setUser(null));
        } else if (current.id === accountId) {
          changeScreen(() => setUser(prev => prev?.id === accountId
            ? { ...prev, entitlement: current.entitlement } : prev));
        }
      } catch {
        if (!cancelled && Date.now() >= expires) {
          changeScreen(() => setUser(prev => prev?.id === accountId
            ? { ...prev, entitlement: { ...prev.entitlement, active: false } } : prev));
        }
      }
    };
    const schedule = () => {
      const remaining = expires - Date.now();
      if (remaining <= 0) void refresh();
      else if (Number.isFinite(remaining)) {
        timer = window.setTimeout(schedule, Math.min(remaining, 2_147_483_647));
      }
    };
    const onResume = () => { if (!document.hidden) void refresh(); };
    schedule();
    document.addEventListener('visibilitychange', onResume);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [entry, accountId, validUntil]);

  // Configure Capacitor native status bar, splash hide, deep-link URLs, and hardware back button
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const applyStatusBar = () => {
      void StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
      void StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
    };
    applyStatusBar();

    const appStatePromise = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        applyStatusBar();
      }
    });

    const urlSubPromise = CapacitorApp.addListener('appUrlOpen', ({ url }) => {
      void (async () => {
        try {
          void Browser.close().catch(() => {});
          const parsed = new URL(url);
          const hashParams = new URLSearchParams(
            parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash
          );
          const oauthError =
            parsed.searchParams.get('error_description') ||
            hashParams.get('error_description') ||
            parsed.searchParams.get('error') ||
            hashParams.get('error');
          if (oauthError) {
            setAuthError(oauthError.replace(/\+/g, ' '));
            return;
          }

          const code = parsed.searchParams.get('code');
          const accessToken = hashParams.get('access_token');
          const refreshToken = hashParams.get('refresh_token');

          if (supabase) {
            if (code) {
              const { error: exchangeErr } = await supabase.auth.exchangeCodeForSession(code);
              if (exchangeErr) {
                setAuthError(exchangeErr.message || 'Unable to complete Google sign-in.');
                return;
              }
            } else if (accessToken && refreshToken) {
              const { error: setSessionErr } = await supabase.auth.setSession({
                access_token: accessToken,
                refresh_token: refreshToken,
              });
              if (setSessionErr) {
                setAuthError(setSessionErr.message || 'Unable to restore Google sign-in session.');
                return;
              }
            }
          }

          const lower = url.toLowerCase();
          if (lower.includes('reset-password') || lower.includes('type=recovery')) {
            setPublicRoute('reset-password');
          } else if (supabase) {
            const session = await api.getSession();
            if (session.authenticated && session.user) {
              setAuthError(null);
              changeScreen(() => setUser(session.user));
            } else if (code || accessToken) {
              setAuthError('Signed in with Google, but your profile could not be loaded.');
            }
          }
        } catch (err) {
          setAuthError(
            err instanceof Error ? err.message : 'Unable to complete sign-in redirect.'
          );
        }
      })();
    });

    return () => {
      void appStatePromise.then((handle) => handle.remove());
      void urlSubPromise.then((handle) => handle.remove());
    };
  }, []);

  useEffect(() => {
    if (booting || !Capacitor.isNativePlatform()) return;
    // Cold launch has no outgoing screen. Keep the native splash over the first
    // paint until the visible artwork is decoded, with a bound for failed loads.
    let cancelled = false;
    const show = () => {
      if (cancelled) return;
      cancelled = true;
      void SplashScreen.hide().catch(() => {});
    };
    const timeout = window.setTimeout(show, 650);
    const images = Array.from(document.images).filter((img) => img.loading !== 'lazy' && img.offsetWidth);
    void Promise.allSettled(images.map((img) => img.decode?.())).then(() => {
      if (!cancelled) requestAnimationFrame(() => requestAnimationFrame(show));
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [booting]);

  useEffect(() => {
    if (!supabase) return;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setPublicRoute('reset-password');
      } else if (event === 'SIGNED_OUT') {
        changeScreen(() => {
          setUser(null);
          setFreshLogin(true);
          setDataPage(null);
          setPaywallVisible(false);
          setPaywallReason(null);
        });
      } else if (event === 'SIGNED_IN') {
        void api
          .getSession()
          .then((session) => {
            if (session.authenticated && session.user) {
              changeScreen(() => setUser(session.user));
            }
          })
          .catch(() => {});
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, []);

  // Verify real session truth on mount & handle preview URL parameters safely
  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      let loginRedirect = false;
      try {
        if (supabase) {
          const params = new URLSearchParams(window.location.search);
          const hashParams = new URLSearchParams(
            window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash
          );
          const oauthError =
            params.get('error_description') ||
            hashParams.get('error_description') ||
            params.get('error') ||
            hashParams.get('error');
          const code = params.get('code');
          loginRedirect = Boolean(code || hashParams.has('access_token'));
          if (oauthError && active) {
            setAuthError(oauthError.replace(/\+/g, ' '));
          } else if (code) {
            // `detectSessionInUrl: true` starts PKCE exchange on client init; avoid racing it.
            const { data: existingData } = await supabase.auth.getSession();
            if (!existingData.session) {
              const { error: exchangeErr } = await supabase.auth.exchangeCodeForSession(code);
              if (exchangeErr && active) {
                setAuthError(exchangeErr.message || 'Unable to complete Google sign-in.');
              }
            }
          }
          if (code || oauthError || params.has('state')) {
            const cleaned = new URL(window.location.href);
            cleaned.searchParams.delete('code');
            cleaned.searchParams.delete('state');
            cleaned.searchParams.delete('error');
            cleaned.searchParams.delete('error_description');
            window.history.replaceState({}, '', `${cleaned.pathname}${cleaned.search}`);
          }
        }

        const session = await api.getSession();
        if (!active) return;
        setDevFeaturesEnabled(session.devFeaturesEnabled);
        setTestingAccessEnabled(Boolean(session.testingAccessEnabled));

        const params = new URLSearchParams(window.location.search);
        const autostart = params.get('autostart');
        setFreshLogin(loginRedirect || !session.authenticated);

        if (session.authenticated && session.user) {
          setUser(session.user);
          if (autostart === 'paywall') {
            setPaywallVisible(true);
          }
        } else if (autostart === '1' && session.devFeaturesEnabled) {
          try {
            const res = await api.demoSignIn('alex@example.com');
            if (active) setUser(res.user);
          } catch {
            // Fall back to Welcome screen cleanly
          }
        } else if (session.devFeaturesEnabled && autostart === 'paywall') {
          try {
            const demo = await api.demoSignIn('sam@example.com');
            if (active) {
              setUser(demo.user);
              setPaywallVisible(true);
            }
          } catch {
            // Fall back to Welcome screen cleanly
          }
        }
      } catch {
        // Keep unauthenticated state if network fails
      } finally {
        if (active) {
          if (Capacitor.isNativePlatform()) setBooting(false);
          else changeScreen(() => setBooting(false));
        }
      }
    };
    void bootstrap();
    return () => {
      active = false;
    };
  }, []);

  // Persist non-sensitive UI preferences locally
  useEffect(() => {
    if (!user) return;
    try {
      localStorage.setItem(UI_TAB_KEY, activeTab);
      localStorage.setItem(
        UI_PREFS_KEY,
        JSON.stringify({
          guidanceStyle: user.preferences.guidanceStyle,
          liveCaptions: user.preferences.liveCaptions,
          reducedMotion: user.preferences.reducedMotion,
          ambientSound: user.preferences.ambientSound,
        })
      );
      saveLocalEnvironmentPref({
        environmentId: user.preferences.environmentId,
        autoDayNight: user.preferences.autoDayNight,
      });
    } catch {
      // ignore storage failures
    }
  }, [activeTab, user]);

  // Android hardware back button & browser history support
  const navigateTab = useCallback((nextTab: MainTab) => {
    setActiveTab(nextTab);
    if (nextTab === activeTab) {
      document.querySelector('.app-content')?.scrollTo(0, 0);
      return;
    }
    setAccountInitialSection('menu');
    setPaywallOpen(false);
    try {
      window.history.pushState({ tab: nextTab }, '');
    } catch {
      // ignore sandboxed history errors
    }
  }, [activeTab]);

  useEffect(() => {
    const onPopState = (ev: PopStateEvent) => {
      if (legalDoc) {
        setLegalDoc(null);
        return;
      }
      if (entry !== 'main') {
        setDataPage(dataPage === 'journal' ? 'privacy' : null);
        return;
      }
      if (paywallOpen) {
        setPaywallOpen(false);
        return;
      }
      const stateTab = (ev.state as { tab?: MainTab } | null)?.tab;
      if (stateTab && ['talk', 'study', 'journal', 'you'].includes(stateTab)) {
        setActiveTab(stateTab);
      } else if (activeTab !== 'talk') {
        setActiveTab('talk');
      }
    };
    window.addEventListener('popstate', onPopState);

    let backSubPromise: Promise<{ remove: () => Promise<void> }> | null = null;
    if (Capacitor.isNativePlatform()) {
      backSubPromise = CapacitorApp.addListener('backButton', ({ canGoBack }) => {
        if (publicRoute !== 'app') {
          setPublicRoute('app');
          window.history.replaceState({}, '', '/');
          return;
        }
        if (legalDoc) {
          setLegalDoc(null);
          return;
        }
        if (entry !== 'main') {
          if (dataPage) setDataPage(dataPage === 'journal' ? 'privacy' : null);
          else void CapacitorApp.minimizeApp();
          return;
        }
        if (paywallOpen) {
          setPaywallOpen(false);
          return;
        }
        if (activeTab !== 'talk') {
          setActiveTab('talk');
          setAccountInitialSection('menu');
          return;
        }
        if (canGoBack) {
          window.history.back();
          return;
        }
        void CapacitorApp.exitApp();
      });
    }

    return () => {
      window.removeEventListener('popstate', onPopState);
      if (backSubPromise) {
        void backSubPromise.then((handle) => handle.remove());
      }
    };
  }, [activeTab, legalDoc, paywallOpen, publicRoute, entry, dataPage]);

  const handleSelectEnvironment = useCallback(
    async (envId: EnvironmentId, autoDayNight: boolean) => {
      saveLocalEnvironmentPref({ environmentId: envId, autoDayNight });
      if (!user) return;
      changeScreen(() => {
        setUser((prev) =>
          prev
            ? {
                ...prev,
                preferences: { ...prev.preferences, environmentId: envId, autoDayNight },
              }
            : prev
        );
      });
      try {
        const res = await api.updatePreferences({ environmentId: envId, autoDayNight });
        setUser(res.user);
      } catch {
        // Keep optimistic UI pref on transient error
      }
    },
    [user]
  );

  const handleRequireSubscription = useCallback(
    (reason?: string) => {
      // A subscription denial from Talk/Study overrides any stale session.
      changeScreen(() => {
        setUser(prev => prev && { ...prev, entitlement: { ...prev.entitlement, active: false } });
        setFreshLogin(false);
        setPaywallReason(reason || null);
        setPaywallVisible(false);
        setImmersiveOverlay(false);
      });
    },
    []
  );

  const handleSignedOut = useCallback(() => {
    clearAccountLocalCache();
    setAuthError(null);
    void signOutGoogleNative();
    changeScreen(() => {
      setUser(null);
      setFreshLogin(true);
      setDataPage(null);
      setPaywallReason(null);
      setDevVerifyToken(null);
    });
    setPaywallOpen(false);
    setImmersiveOverlay(false);
    setActiveTab('talk');
  }, []);

  const reducedMotionClass = (user?.preferences.reducedMotion ?? DEFAULT_USER_PREFERENCES.reducedMotion)
    ? 'reduced-motion'
    : '';

  // ==================== BOOT LOADING SKELETON ====================
  if (booting) {
    return (
      <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-6 text-[#FFFDF7]">
        <BiblicalEnvironment
          environment={resolvedEnvironment}
          animationsEnabled={false}
          reducedMotion={true}
          fixedBackdrop={true}
        />
        <div className="parchment-sheet relative z-10 flex flex-col items-center gap-3 rounded-[28px] px-8 py-6 text-[#1D1810]">
          <BrandMark size={56} />
          <p className="font-serif text-xl font-bold">Bible Voice</p>
          <p className="text-xs font-medium text-[#5C4E38]">Preparing your sanctuary...</p>
        </div>
      </div>
    );
  }

  // ==================== PUBLIC WEB & RECOVERY ROUTES ====================
  const returnToAppRoot = () => {
    setPublicRoute('app');
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/');
    }
  };

  if (publicRoute === 'reset-password') {
    return (
      <div className={reducedMotionClass}>
        <ResetPasswordPage onDone={returnToAppRoot} />
      </div>
    );
  }

  if (publicRoute === 'privacy' || publicRoute === 'terms') {
    return (
      <div className={reducedMotionClass}>
        <PublicLegalPage kind={publicRoute} onBackToApp={returnToAppRoot} />
      </div>
    );
  }

  if (publicRoute === 'delete-account') {
    return (
      <div className={reducedMotionClass}>
        <PublicDeleteAccountPage
          user={user}
          onAccountDeleted={handleSignedOut}
          onBackToApp={returnToAppRoot}
        />
      </div>
    );
  }

  // ==================== UNAUTHENTICATED FLOW ====================
  if (!user) {
    return (
      <div className={reducedMotionClass}>
        <AuthFlowScreen
          devFeaturesEnabled={devFeaturesEnabled}
          testingAccessEnabled={testingAccessEnabled}
          externalError={authError}
          onClearExternalError={() => setAuthError(null)}
          onAuthenticated={(authedUser, verifyTok) => {
            setAuthError(null);
            changeScreen(() => {
              setFreshLogin(true);
              setUser(authedUser);
            });
            if (verifyTok) setDevVerifyToken(verifyTok);
          }}
          onOpenLegal={setLegalDoc}
        />
        <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
      </div>
    );
  }

  // ==================== ONBOARDING ====================
  if (entry === 'onboarding') {
    return (
      <div className={reducedMotionClass}>
        <OnboardingScreens
          user={user}
          onCompleted={(updatedUser) => {
            changeScreen(() => {
              setFreshLogin(false);
              setUser(updatedUser);
            });
          }}
        />
        <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
      </div>
    );
  }

  // ==================== PAYWALL SCREEN ====================
  if (entry === 'paywall' && dataPage) {
    // Keep previously saved data and deletion controls available without the app shell.
    return (
      <div className={`${reducedMotionClass} safe-sides min-h-dvh bg-[#2A331C]`}>
        <main className="pt-safe pb-safe px-3">
          {dataPage === 'privacy' ? (
            <AccountScreens
              user={user}
              initialSection="privacy"
              onUserUpdated={setUser}
              onSignedOut={handleSignedOut}
              onOpenPaywall={() => setDataPage(null)}
              onOpenLegal={setLegalDoc}
              onSelectEnvironment={handleSelectEnvironment}
              onJournalCleared={() => setJournalRefreshNonce(n => n + 1)}
              onViewSavedJournal={() => setDataPage('journal')}
            />
          ) : (
            <>
              <button className="h-11 px-2 text-sm font-bold text-white" onClick={() => setDataPage('privacy')}>
                ← Account &amp; data
              </button>
              <JournalScreens refreshNonce={journalRefreshNonce} />
            </>
          )}
        </main>
      </div>
    );
  }

  const permanentPremium = user.entitlement.active && user.entitlement.source === 'permanent';
  if (entry === 'paywall' || (paywallOpen && !permanentPremium)) {
    return (
      <div className={reducedMotionClass}>
        <PaywallScreen
          user={user}
          key={user.id}
          onUserUpdated={(updated) => changeScreen(() => {
            setUser(prev => prev?.id === updated.id ? updated : prev);
            if (entryScreen(updated, false, devFeaturesEnabled) === 'main') {
              if (entry === 'paywall') setActiveTab('talk');
              setPaywallVisible(false);
              setPaywallReason(null);
            }
          })}
          onCloseToApp={entry === 'main' ? () => setPaywallOpen(false) : undefined}
          onAccountData={() => setDataPage('privacy')}
          onOpenLegal={setLegalDoc}
          reasonMessage={paywallReason}
        />
        <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
      </div>
    );
  }

  const navItems: Array<{
    id: MainTab;
    mobileLabel: string;
    desktopLabel: string;
    icon: typeof MessageCircle;
  }> = [
    { id: 'talk', mobileLabel: 'Talk', desktopLabel: 'Talk', icon: MessageCircle },
    { id: 'study', mobileLabel: 'Study', desktopLabel: 'Bible Study', icon: BookOpen },
    { id: 'journal', mobileLabel: 'Journal', desktopLabel: 'Spiritual Journal', icon: NotebookPen },
    { id: 'you', mobileLabel: 'You', desktopLabel: 'You', icon: UserIcon },
  ];

  // ==================== MAIN AUTHENTICATED APP SHELL ====================
  return (
    <div className={`relative min-h-dvh w-full overflow-x-clip text-[#1D1810] ${reducedMotionClass}`}>
      {/* Persistent Full-Bleed Sunlit Biblical Landscape */}
      <BiblicalEnvironment
        environment={resolvedEnvironment}
        animationsEnabled={user.preferences.environmentalAnimations && !immersiveOverlay}
        reducedMotion={user.preferences.reducedMotion}
        fixedBackdrop={true}
      />

      <div className="app-shell relative z-10 flex h-dvh flex-col lg:h-auto lg:min-h-screen lg:flex-row">
        {/* Desktop Translucent Olive-Forest Glass Left Sidebar (lg+) */}
        <aside className="nav-olive-glass hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:justify-between lg:border-r lg:p-5">
          <div>
            <div className="flex items-center gap-2.5 px-2 py-1">
              <BrandMark size={30} />
              <span aria-hidden="true" className="h-5 w-px bg-[#F6EFDF]/45" />
              <span className="font-sans text-base font-bold tracking-tight text-white">
                Bible Voice
              </span>
            </div>

            <nav aria-label="Primary navigation" className="mt-7 space-y-2">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTab(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex h-12 w-full items-center gap-3 rounded-2xl px-3.5 text-sm ${
                      active
                        ? 'nav-gold-active font-bold text-[#1D1810]'
                        : 'font-medium text-[#F6EFDF]/90 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Icon className="h-5 w-5 shrink-0" />
                    <span>{item.desktopLabel}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Compact Subscription Summary in Warm Parchment */}
          <div className="rounded-2xl border border-[#F5D687]/40 bg-[#FFF8E6]/94 p-4 text-[#1D1810] shadow-lg">
            <div className="flex items-center gap-2 text-xs font-bold text-[#8C570A]">
              <Crown className="h-4 w-4 text-[#D99216]" />
              <span>
                {permanentPremium ? 'Permanent Premium' : user.entitlement.active
                  ? `${getPlanDisplayLabel(user.entitlement.planId)} · Active`
                  : 'Not subscribed'}
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#4B4132]">
              {user.entitlement.active
                ? 'Unlimited 5-min Talk sessions and Guided Bible Studies.'
                : 'Subscribe to unlock live voice conversations and guided studies.'}
            </p>
            {!permanentPremium && <button
              type="button"
              onClick={() => {
                setPaywallReason(null);
                setPaywallOpen(true);
              }}
              className="btn-gold-gloss mt-3 flex h-10 w-full items-center justify-center rounded-full text-xs font-bold"
            >
              {user.entitlement.active ? 'Manage plan' : 'Subscribe'}
            </button>}
          </div>
        </aside>

        {/* Mobile Transparent Top Olive-Canopy Brand Bar (< lg; matches mockups 1:1) */}
        {!immersiveOverlay && (
          <header className="pt-safe relative z-30 shrink-0 px-2 pb-1 lg:hidden">
            <TopBrandBar
              rightSlot={
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('you');
                    setAccountInitialSection('menu');
                  }}
                  aria-label="Open You & account settings"
                  className="relative inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-[#FFF8E2] bg-[#FAF0D8] text-[#1D1810] shadow-md transition-transform active:scale-95"
                >
                  <UserIcon className="h-5 w-5" />
                  {user.entitlement.active && (
                    <span
                      aria-hidden="true"
                      className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border border-white bg-[#EAA424]"
                    />
                  )}
                </button>
              }
            />
          </header>
        )}

        {/* Main Content Area */}
        <main
          className={`app-content min-h-0 min-w-0 flex-1 px-3 max-lg:overflow-y-auto max-lg:overscroll-contain sm:px-6 lg:px-8 ${immersiveOverlay ? '' : 'py-2 lg:py-6'}`}
        >
          {activeTab === 'talk' && (
            <MentorScreens
              user={user}
              environment={resolvedEnvironment}
              onSelectEnvironment={(envId, auto) => void handleSelectEnvironment(envId, auto)}
              onOpenStudy={() => navigateTab('study')}
              onOpenGuidanceSettings={() => {
                setActiveTab('you');
                setAccountInitialSection('guidance');
              }}
              onRequireSubscription={handleRequireSubscription}
              onJournalSaved={() => setJournalRefreshNonce((n) => n + 1)}
              onActiveOverlayChange={setImmersiveOverlay}
            />
          )}

          {activeTab === 'study' && (
            <StudyScreens
              user={user}
              environment={resolvedEnvironment}
              onRequireSubscription={handleRequireSubscription}
              onJournalSaved={() => setJournalRefreshNonce((n) => n + 1)}
            />
          )}

          {activeTab === 'journal' && (
            <JournalScreens
              refreshNonce={journalRefreshNonce}
              onStartTalk={() => navigateTab('talk')}
              onStartStudy={() => navigateTab('study')}
            />
          )}

          {activeTab === 'you' && (
            <AccountScreens
              key={accountInitialSection}
              user={user}
              initialSection={accountInitialSection}
              devVerifyToken={devVerifyToken}
              onUserUpdated={setUser}
              onSignedOut={handleSignedOut}
              onOpenPaywall={() => {
                setPaywallReason(null);
                setPaywallOpen(true);
              }}
              onOpenLegal={setLegalDoc}
              onSelectEnvironment={(envId, auto) => void handleSelectEnvironment(envId, auto)}
              onJournalCleared={() => setJournalRefreshNonce((n) => n + 1)}
            />
          )}
        </main>

        {/* Keep the tab bar in flow so it reserves its actual height, including the system inset. */}
        {!immersiveOverlay && (
          <nav
            aria-label="Mobile navigation"
            className="nav-olive-glass relative z-30 shrink-0 rounded-t-[22px] pb-[var(--safe-bottom)] border-t lg:hidden"
          >
            <div className="mx-auto grid max-w-md grid-cols-4 items-center px-2 py-1">
              {navItems.map((item, idx) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <div key={item.id} className="relative flex items-center justify-center">
                    {idx > 0 && !active && activeTab !== navItems[idx - 1].id && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1/2 h-6 w-px -translate-y-1/2 bg-[#F6EFDF]/25"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => navigateTab(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`flex min-h-[52px] w-full max-w-[94px] flex-col items-center justify-center gap-0.5 rounded-[18px] px-2 text-xs ${
                        active
                          ? 'nav-gold-active font-bold text-[#1D1810]'
                          : 'font-medium text-[#F6EFDF]/90 hover:text-white'
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                      <span>{item.mobileLabel}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </nav>
        )}
      </div>

      <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
    </div>
  );
}
