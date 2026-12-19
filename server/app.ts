import crypto from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import {
  DEFAULT_USER_PREFERENCES,
  ENVIRONMENTS,
  normalizeGuidanceStyle,
  parseTalkStarterPlan,
  type ChristianTradition,
  type ConversationMessage,
  type CustomStudyConfig,
  type EnvironmentId,
  type JournalEntry,
  type StudyModeId,
  type SubscriptionPlanId,
  type SubscriptionStatus,
  type SupportedVoiceName,
} from '../shared/types.js';
import {
  AiServiceError,
  generateMentorTurn,
  generateSessionRecap,
  generateStudyFeedback,
  synthesizeMentorSpeech,
  transcribeTurnAudio,
} from './ai/geminiService.js';
import {
  AuthError,
  AuthService,
  clearSessionCookie,
  setSessionCookie,
  toPublicUser,
} from './auth/authService.js';
import {
  BillingError,
  createSimulatedSubscription,
  createTestingPassSubscription,
  getBillingCatalog,
  hasActiveEntitlement,
  hashPurchaseToken,
  isDevBillingSimulatorEnabled,
  isProductionEnv,
  verifyGooglePlayPurchaseDetailed,
} from './billing/entitlement.js';
import {
  createEphemeralLiveSessionToken,
  LiveSessionManager,
  LiveTokenService,
} from './live/liveBridge.js';
import {
  apiCorsMiddleware,
  attachSessionMiddleware,
  createRateLimiter,
  csrfProtection,
  createSubscriptionGuard,
  requireAuth,
} from './middleware/security.js';
import {
  getAvailableTranslations,
  listSamplePassages,
  lookupPassage,
  searchScripture,
  validateScriptureReferences,
} from './scripture/scriptureService.js';
import {
  hashPasswordWithScrypt,
  type StoredUser,
  type StoreRepository,
} from './storage/repository.js';
import { SupabaseStoreRepository } from './storage/supabaseRepository.js';

export interface AppContext {
  app: Express;
  repo: StoreRepository;
  authService: AuthService;
  liveTokenService: LiveTokenService;
  liveSessionManager: LiveSessionManager;
}

const VALID_TRADITIONS: ChristianTradition[] = [
  'non_denominational',
  'catholic',
  'protestant',
  'orthodox',
  'exploring',
  'unspecified',
];

const VALID_VOICES: SupportedVoiceName[] = ['Fenrir', 'Charon', 'Puck', 'Kore', 'Zephyr'];
const VALID_ENVS: EnvironmentId[] = ENVIRONMENTS.map((e) => e.id);
const VALID_PLANS: SubscriptionPlanId[] = ['biblenova', 'biblenovayearly'];
const VALID_SUB_STATUSES: SubscriptionStatus[] = [
  'none',
  'active',
  'pending',
  'canceled_active',
  'grace_period',
  'expired',
  'revoked',
  'refunded',
];

function parseAllowlist(raw: string | undefined): Set<string> {
  const set = new Set<string>();
  if (!raw) return set;
  for (const item of raw.split(',')) {
    const trimmed = item.trim().toLowerCase();
    if (trimmed) set.add(trimmed);
  }
  return set;
}

function isUserAllowlistedTester(user: StoredUser): boolean {
  const emailAllowlist = parseAllowlist(process.env.TESTER_EMAILS);
  const idAllowlist = parseAllowlist(process.env.TESTER_USER_IDS);
  return (
    emailAllowlist.has(user.email.trim().toLowerCase()) ||
    idAllowlist.has(user.id.trim().toLowerCase())
  );
}

function handleRouteError(res: Response, err: unknown): void {
  if (err instanceof AuthError) {
    res.status(err.statusCode).json({ error: 'AUTH_ERROR', message: err.message });
    return;
  }
  if (err instanceof AiServiceError) {
    res.status(err.statusCode).json({ error: err.code, message: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : 'An unexpected error occurred.';
  res.status(500).json({ error: 'INTERNAL_ERROR', message });
}

export function createApp(
  repo: StoreRepository,
  options?: {
    disableRateLimit?: boolean;
    testingPremiumUnlocked?: boolean;
    liveTokenMode?: 'ephemeral' | 'ws_proxy';
    liveTokenService?: LiveTokenService;
    liveSessionManager?: LiveSessionManager;
  }
): AppContext {
  const app = express();
  const authService = new AuthService(repo);
  const requireActiveSubscription = createSubscriptionGuard(repo);
  const liveTokenService = options?.liveTokenService ?? new LiveTokenService();
  const liveSessionManager = options?.liveSessionManager ?? new LiveSessionManager();
  const testingPremiumUnlocked = !isProductionEnv() && Boolean(options?.testingPremiumUnlocked);
  const useEphemeralLive =
    options?.liveTokenMode === 'ephemeral' ||
    (options?.liveTokenMode !== 'ws_proxy' &&
      (repo instanceof SupabaseStoreRepository || process.env.VERCEL === '1'));

  const ensureTestingAccess = async (user: StoredUser): Promise<StoredUser> => {
    if (isProductionEnv()) return user;
    if (!testingPremiumUnlocked && !isUserAllowlistedTester(user)) {
      return user;
    }
    if (hasActiveEntitlement(user.subscription)) return user;
    const upgraded = await repo.updateUser(user.id, (u) => ({
      ...u,
      subscription: createTestingPassSubscription('biblenova'),
    }));
    return upgraded ? { ...upgraded, hasPassword: user.hasPassword } : user;
  };

  const getOrCreateTesterUser = async (): Promise<StoredUser> => {
    let user = await repo.findUserByEmail('alex@example.com');
    if (!user) {
      const now = new Date().toISOString();
      const pwd = hashPasswordWithScrypt('Peace2026!');
      const testerId = 'demo_user_alex';
      user = await repo.createUser({
        id: testerId,
        name: 'Alex Morgan',
        email: 'alex@example.com',
        passwordHash: pwd.hash,
        passwordSalt: pwd.salt,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        onboarding: {
          completed: true,
          goal: 'Understand the Bible better',
          friction: 'Stress and uncertainty',
          guidanceStyle: 'teacher',
          planReady: true,
        },
        preferences: {
          ...DEFAULT_USER_PREFERENCES,
          guidanceStyle: 'teacher',
        },
        subscription: createTestingPassSubscription('biblenova'),
      });

      const phil4 = lookupPassage('Philippians 4:6-7');
      const psalm23 = lookupPassage('Psalm 23:1-3');
      const yesterday = new Date(Date.now() - 86400_000).toISOString();
      const twoDaysAgo = new Date(Date.now() - 2 * 86400_000).toISOString();
      await repo.saveJournal({
        id: 'journal_seed_alex_1',
        userId: testerId,
        title: 'Finding peace during uncertainty',
        sessionType: 'talk',
        guidanceStyle: 'teacher',
        createdAt: yesterday,
        updatedAt: yesterday,
        summary:
          'We reflected on how anxiety pulls our minds toward tomorrow and explored Paul’s invitation in Philippians 4 to bring honest requests to God with gratitude.',
        scriptureReferences: phil4 ? [phil4] : [],
        takeaway:
          'Name one specific worry in prayer tonight and pair it with one genuine reason for gratitude.',
        reflectionPrompt:
          'What burden are you carrying today that you can place in God’s hands before you rest?',
        userNotes: 'Helpful reminder to pause and breathe before reacting to work stress.',
        messages: [],
      });
      await repo.saveJournal({
        id: 'journal_seed_alex_2',
        userId: testerId,
        title: 'Understanding Psalm 23',
        sessionType: 'study',
        studyMode: 'understand_passage',
        guidanceStyle: 'teacher',
        createdAt: twoDaysAgo,
        updatedAt: twoDaysAgo,
        summary:
          'We walked through the opening imagery of Psalm 23, noticing how a shepherd’s care involves both quiet nourishment beside still waters and steady presence in dark valleys.',
        scriptureReferences: psalm23 ? [psalm23] : [],
        takeaway:
          'Spiritual rest is not the absence of valleys, but trusting the Shepherd’s guidance through them.',
        reflectionPrompt:
          'Where in your routine could you make ten quiet minutes to let your soul be restored?',
        userNotes: '',
        messages: [],
      });
    }
    return ensureTestingAccess(user);
  };

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '8mb' }));
  app.use('/api', apiCorsMiddleware);
  app.use(attachSessionMiddleware(authService));
  app.use((req, _res, next) => {
    void (async () => {
      if (req.currentUser && !hasActiveEntitlement(req.currentUser.subscription)) {
        req.currentUser = await ensureTestingAccess(req.currentUser);
      }
      next();
    })().catch(next);
  });

  // Protect all mutating API routes with CSRF header & allowed origin checks
  app.use('/api', csrfProtection);

  const authRateLimit = options?.disableRateLimit
    ? (_req: Request, _res: Response, next: () => void) => next()
    : createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 40, keyPrefix: 'auth', repo });

  const billingRateLimit = options?.disableRateLimit
    ? (_req: Request, _res: Response, next: () => void) => next()
    : createRateLimiter({ windowMs: 10 * 60 * 1000, maxRequests: 30, keyPrefix: 'billing', repo });

  const aiRateLimit = options?.disableRateLimit
    ? (_req: Request, _res: Response, next: () => void) => next()
    : createRateLimiter({ windowMs: 10 * 60 * 1000, maxRequests: 120, keyPrefix: 'ai', repo });

  /** Verifies a Play subscription purchase token, enforces single-account ownership, and persists entitlement. */
  const verifyAndLinkGooglePlaySubscription = async (params: {
    userId: string;
    productId: SubscriptionPlanId;
    purchaseToken: string;
  }) => {
    const verified = await verifyGooglePlayPurchaseDetailed({
      productId: params.productId,
      purchaseToken: params.purchaseToken,
    });
    const claimed = await repo.claimPurchaseTokenOwner({
      userId: params.userId,
      purchaseTokenHash: hashPurchaseToken(params.purchaseToken),
      rawPurchaseToken: params.purchaseToken,
      productId: verified.subscription.planId || params.productId,
      orderId: verified.orderId,
    });
    if (!claimed) {
      throw new BillingError(
        'PURCHASE_ALREADY_LINKED',
        'This Google Play subscription is already linked to another account.',
        409
      );
    }
    const updated = await repo.updateUser(params.userId, (u) => ({
      ...u,
      subscription: verified.subscription,
    }));
    return { verified: verified.subscription, updated };
  };

  // ==================== HEALTH ====================

  app.get('/api/health', (_req, res) => {
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    res.json({
      ok: true,
      application: 'Bible Voice',
      authProvider: authService.isSupabaseBacked() ? 'supabase' : 'local',
      liveMode: useEphemeralLive ? 'ephemeral' : 'ws_proxy',
      geminiConfigured: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
      googlePlayConfigured: Boolean(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim()),
      testingAccessEnabled: testingPremiumUnlocked,
    });
  });

  // ==================== AUTH ROUTES ====================

  app.get('/api/auth/session', async (req, res) => {
    try {
      const user = req.currentUser;
      res.json({
        authenticated: Boolean(user),
        user: user ? await toPublicUser(repo, user) : null,
        authProvider: authService.isSupabaseBacked() ? 'supabase' : 'local',
        devFeaturesEnabled: !isProductionEnv(),
        testingAccessEnabled: testingPremiumUnlocked,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/signup', authRateLimit, async (req, res) => {
    try {
      if (authService.isSupabaseBacked()) {
        res.status(400).json({
          error: 'USE_SUPABASE_AUTH',
          message: 'Please sign up through the Supabase client session.',
        });
        return;
      }
      const { name, email, password, acceptedTerms } = req.body || {};
      const { user: registeredUser, sessionToken, verificationToken } =
        await authService.registerUser({
          name: String(name || ''),
          email: String(email || ''),
          password: String(password || ''),
          acceptedTerms: Boolean(acceptedTerms),
        });
      const user = await ensureTestingAccess(registeredUser);
      setSessionCookie(req, res, sessionToken);
      res.status(201).json({
        user: await toPublicUser(repo, user),
        devVerificationToken: isProductionEnv() ? undefined : verificationToken,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/signin', authRateLimit, async (req, res) => {
    try {
      if (authService.isSupabaseBacked()) {
        res.status(400).json({
          error: 'USE_SUPABASE_AUTH',
          message: 'Please sign in through the Supabase client session.',
        });
        return;
      }
      const { email, password } = req.body || {};
      const emailStr = String(email || '').trim();
      const passwordStr = String(password || '');

      if (testingPremiumUnlocked) {
        try {
          if (emailStr && passwordStr) {
            const { user: loggedInUser, sessionToken } = await authService.loginUser({
              email: emailStr,
              password: passwordStr,
            });
            const user = await ensureTestingAccess(loggedInUser);
            setSessionCookie(req, res, sessionToken);
            res.json({ user: await toPublicUser(repo, user) });
            return;
          }
        } catch {
          // In testing mode, let any sign-in attempt pass straight through
        }

        const existingByEmail = emailStr
          ? await repo.findUserByEmail(emailStr.toLowerCase())
          : null;
        const passUser = existingByEmail
          ? await ensureTestingAccess(existingByEmail)
          : await getOrCreateTesterUser();
        const sessionToken = await authService.createSessionForUser(passUser.id);
        setSessionCookie(req, res, sessionToken);
        res.json({ user: await toPublicUser(repo, passUser) });
        return;
      }

      const { user: loggedInUser, sessionToken } = await authService.loginUser({
        email: emailStr,
        password: passwordStr,
      });
      const user = await ensureTestingAccess(loggedInUser);
      setSessionCookie(req, res, sessionToken);
      res.json({ user: await toPublicUser(repo, user) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/tester-signin', authRateLimit, async (_req, res) => {
    try {
      if (!testingPremiumUnlocked || authService.isSupabaseBacked()) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Testing access is not enabled.' });
        return;
      }

      const user = await getOrCreateTesterUser();
      const sessionToken = await authService.createSessionForUser(user.id);
      setSessionCookie(_req, res, sessionToken);
      res.json({ user: await toPublicUser(repo, user) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/demo-signin', authRateLimit, async (req, res) => {
    try {
      if (isProductionEnv() || authService.isSupabaseBacked()) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Demo authentication is disabled.' });
        return;
      }
      const { email } = req.body || {};
      const targetEmail = String(email || '').trim().toLowerCase();
      if (targetEmail !== 'alex@example.com' && targetEmail !== 'sam@example.com') {
        res.status(400).json({ error: 'INVALID_DEMO_ACCOUNT', message: 'Invalid demo account.' });
        return;
      }
      const foundUser = await repo.findUserByEmail(targetEmail);
      if (!foundUser) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Demo account unavailable.' });
        return;
      }
      const user = await ensureTestingAccess(foundUser);
      const sessionToken = await authService.createSessionForUser(user.id);
      setSessionCookie(req, res, sessionToken);
      res.json({ user: await toPublicUser(repo, user) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/signout', async (req, res) => {
    try {
      await authService.revokeSession(req.sessionToken ?? null);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/forgot-password', authRateLimit, async (req, res) => {
    try {
      const email = String(req.body?.email || '');
      const { resetToken } = await authService.requestPasswordReset(email);
      res.json({
        ok: true,
        message:
          'If an account exists for that email address, password reset instructions have been prepared.',
        devResetToken: isProductionEnv() ? undefined : resetToken,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/reset-password', authRateLimit, async (req, res) => {
    try {
      const token = String(req.body?.token || '');
      const newPassword = String(req.body?.newPassword || '');
      await authService.resetPasswordWithToken(token, newPassword);
      res.json({ ok: true, message: 'Your password has been updated. Please sign in.' });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/verify-email', authRateLimit, async (req, res) => {
    try {
      const token = String(req.body?.token || '');
      const user = await authService.verifyEmail(token);
      res.json({ ok: true, user: await toPublicUser(repo, user) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/resend-verification', requireAuth, authRateLimit, async (req, res) => {
    try {
      const user = req.currentUser!;
      const verificationToken = await authService.issueToken(
        user.id,
        'email_verify',
        24 * 60 * 60 * 1000
      );
      res.json({
        ok: true,
        message: 'Verification email instructions sent.',
        devVerificationToken: isProductionEnv() ? undefined : verificationToken,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/password', requireAuth, authRateLimit, async (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body || {};
      const newSessionToken = await authService.updatePassword(
        req.currentUser!.id,
        String(currentPassword || ''),
        String(newPassword || '')
      );
      if (newSessionToken) {
        setSessionCookie(req, res, newSessionToken);
      }
      res.json({ ok: true, message: 'Password updated successfully.' });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ==================== ACCOUNT & ONBOARDING ====================

  app.put('/api/account/onboarding', requireAuth, async (req, res) => {
    try {
      const body = req.body || {};
      const style = normalizeGuidanceStyle(body.guidanceStyle);
      const updated = await repo.updateUser(req.currentUser!.id, (u) => ({
        ...u,
        onboarding: {
          goal: typeof body.goal === 'string' ? body.goal.trim().slice(0, 140) : u.onboarding.goal,
          friction:
            typeof body.friction === 'string'
              ? body.friction.trim().slice(0, 140)
              : u.onboarding.friction,
          guidanceStyle: style,
          starterPlan: parseTalkStarterPlan(body.starterPlan) ?? u.onboarding.starterPlan,
          planReady: Boolean(body.planReady ?? u.onboarding.planReady),
          completed: Boolean(body.completed ?? u.onboarding.completed),
        },
        preferences: {
          ...u.preferences,
          guidanceStyle: style,
        },
      }));
      if (!updated) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Account not found.' });
        return;
      }
      res.json({ user: await toPublicUser(repo, await ensureTestingAccess(updated)) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.patch('/api/account/profile', requireAuth, async (req, res) => {
    try {
      const body = req.body || {};
      const name = typeof body.name === 'string' ? body.name.trim() : undefined;
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : undefined;

      if (name !== undefined && name.length < 2) {
        res.status(400).json({ error: 'INVALID_NAME', message: 'Name must be at least 2 characters.' });
        return;
      }
      if (email !== undefined) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          res.status(400).json({ error: 'INVALID_EMAIL', message: 'Please enter a valid email address.' });
          return;
        }
        const existing = await repo.findUserByEmail(email);
        if (existing && existing.id !== req.currentUser!.id) {
          res.status(409).json({ error: 'EMAIL_TAKEN', message: 'That email address is already in use.' });
          return;
        }
      }

      if (repo instanceof SupabaseStoreRepository && (name !== undefined || email !== undefined)) {
        const emailChanged = Boolean(email && email !== req.currentUser!.email);
        const { error: authUpdateErr } = await repo
          .getAdminClient()
          .auth.admin.updateUserById(req.currentUser!.id, {
            ...(emailChanged ? { email } : {}),
            ...(name !== undefined ? { user_metadata: { name } } : {}),
          });
        if (authUpdateErr) {
          res.status(400).json({ error: 'PROFILE_UPDATE_FAILED', message: authUpdateErr.message });
          return;
        }
      }

      const updated = await repo.updateUser(req.currentUser!.id, (u) => ({
        ...u,
        name: name ?? u.name,
        email: email ?? u.email,
        emailVerified: email && email !== u.email ? false : u.emailVerified,
        onboarding: {
          ...u.onboarding,
          goal: typeof body.goal === 'string' ? body.goal.trim().slice(0, 140) : u.onboarding.goal,
          friction:
            typeof body.friction === 'string'
              ? body.friction.trim().slice(0, 140)
              : u.onboarding.friction,
        },
        preferences: {
          ...u.preferences,
          tradition: VALID_TRADITIONS.includes(body.tradition)
            ? (body.tradition as ChristianTradition)
            : u.preferences.tradition,
        },
      }));

      if (!updated) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Account not found.' });
        return;
      }
      res.json({ user: await toPublicUser(repo, updated) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.patch('/api/account/preferences', requireAuth, async (req, res) => {
    try {
      const body = req.body || {};
      const updated = await repo.updateUser(req.currentUser!.id, (u) => {
        const nextPrefs = { ...DEFAULT_USER_PREFERENCES, ...u.preferences };
        if (body.guidanceStyle !== undefined) {
          nextPrefs.guidanceStyle = normalizeGuidanceStyle(body.guidanceStyle);
        }
        if (VALID_TRADITIONS.includes(body.tradition)) {
          nextPrefs.tradition = body.tradition;
        }
        if (typeof body.spokenReplies === 'boolean') nextPrefs.spokenReplies = body.spokenReplies;
        if (typeof body.liveCaptions === 'boolean') nextPrefs.liveCaptions = body.liveCaptions;
        if (typeof body.reducedMotion === 'boolean') nextPrefs.reducedMotion = body.reducedMotion;
        if (typeof body.environmentalAnimations === 'boolean') {
          nextPrefs.environmentalAnimations = body.environmentalAnimations;
        }
        if (typeof body.ambientSound === 'boolean') nextPrefs.ambientSound = body.ambientSound;
        if (VALID_VOICES.includes(body.voiceName)) nextPrefs.voiceName = body.voiceName;
        if (typeof body.playbackVolume === 'number' && Number.isFinite(body.playbackVolume)) {
          nextPrefs.playbackVolume = Math.max(0, Math.min(1, body.playbackVolume));
        }
        if (VALID_ENVS.includes(body.environmentId)) nextPrefs.environmentId = body.environmentId;
        if (typeof body.autoDayNight === 'boolean') nextPrefs.autoDayNight = body.autoDayNight;
        if (typeof body.saveTranscripts === 'boolean') nextPrefs.saveTranscripts = body.saveTranscripts;
        if (typeof body.saveSpiritualJournal === 'boolean') {
          nextPrefs.saveSpiritualJournal = body.saveSpiritualJournal;
        }
        return {
          ...u,
          onboarding: {
            ...u.onboarding,
            guidanceStyle: nextPrefs.guidanceStyle,
          },
          preferences: nextPrefs,
        };
      });
      if (!updated) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Account not found.' });
        return;
      }
      res.json({ user: await toPublicUser(repo, updated) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/account/export', requireAuth, async (req, res) => {
    try {
      const user = req.currentUser!;
      const journals = await repo.listJournals(user.id);
      res.json({
        exportedAt: new Date().toISOString(),
        application: 'Bible Voice',
        account: await toPublicUser(repo, user),
        journals,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/account', requireAuth, async (req, res) => {
    try {
      const current = req.currentUser!;
      const password = String(req.body?.password || '');
      const confirmOAuthDelete = req.body?.confirmOAuthDelete === true;
      const isPasswordlessOAuth = current.hasPassword === false;

      if (isPasswordlessOAuth) {
        if (!confirmOAuthDelete) {
          res.status(400).json({
            error: 'CONFIRMATION_REQUIRED',
            message: 'Please confirm permanent deletion of your Google-linked account.',
          });
          return;
        }
      } else {
        const valid = password
          ? await authService.verifyUserPassword(current.id, password)
          : false;
        if (!valid) {
          res.status(401).json({
            error: 'PASSWORD_REQUIRED',
            message: 'Please enter your current password to confirm permanent account deletion.',
          });
          return;
        }
      }
      await repo.deleteUser(current.id);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ==================== BILLING & ENTITLEMENTS ====================

  app.get('/api/billing/catalog', (req, res) => {
    const testerAllowlisted = !isProductionEnv() && req.currentUser ? isUserAllowlistedTester(req.currentUser) : false;
    res.json(getBillingCatalog(testingPremiumUnlocked || testerAllowlisted));
  });

  app.post('/api/billing/activate-testing', requireAuth, async (req, res) => {
    try {
      const user = req.currentUser!;
      if (isProductionEnv() || (!testingPremiumUnlocked && !isUserAllowlistedTester(user))) {
        res.status(403).json({
          error: 'TESTING_ACCESS_DISABLED',
          message: 'Testing pass activation is disabled in this environment.',
        });
        return;
      }
      const planId = (req.body?.planId || 'biblenova') as SubscriptionPlanId;
      if (!VALID_PLANS.includes(planId)) {
        res.status(400).json({ error: 'INVALID_PLAN', message: 'Invalid subscription plan.' });
        return;
      }
      const updated = await repo.updateUser(user.id, (u) => ({
        ...u,
        subscription: createTestingPassSubscription(planId),
      }));
      res.json({ user: updated ? await toPublicUser(repo, updated) : null });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/billing/verify-google-play', requireAuth, billingRateLimit, async (req, res) => {
    try {
      const productId = req.body?.productId as SubscriptionPlanId;
      const purchaseToken = String(req.body?.purchaseToken || '').trim();
      if (!VALID_PLANS.includes(productId) || !purchaseToken) {
        res.status(400).json({
          error: 'INVALID_PURCHASE',
          message: 'A valid subscription product and Google Play purchase token are required.',
        });
        return;
      }
      const { updated } = await verifyAndLinkGooglePlaySubscription({
        userId: req.currentUser!.id,
        productId,
        purchaseToken,
      });
      res.json({ user: updated ? await toPublicUser(repo, updated) : null });
    } catch (err) {
      if (err instanceof BillingError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message });
        return;
      }
      res.status(503).json({
        error: 'BILLING_VERIFICATION_UNAVAILABLE',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to verify Google Play purchase at this time.',
      });
    }
  });

  app.post('/api/billing/restore', requireAuth, billingRateLimit, async (req, res) => {
    try {
      const user = req.currentUser!;
      const account = await toPublicUser(repo, user);
      if (account.entitlement.source === 'permanent') {
        res.json({ restored: true, user: account, message: 'Permanent Premium is active.' });
        return;
      }
      const purchaseToken = String(
        req.body?.purchaseToken || user.subscription.purchaseToken || ''
      ).trim();
      const productId = (req.body?.productId ||
        user.subscription.planId ||
        'biblenova') as SubscriptionPlanId;

      if (purchaseToken && process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim()) {
        try {
          const { verified, updated } = await verifyAndLinkGooglePlaySubscription({
            userId: user.id,
            productId,
            purchaseToken,
          });
          res.json({
            restored:
              verified.status === 'active' ||
              verified.status === 'canceled_active' ||
              verified.status === 'grace_period',
            user: updated ? await toPublicUser(repo, updated) : await toPublicUser(repo, user),
          });
          return;
        } catch (err) {
          if (err instanceof BillingError) {
            res.status(err.statusCode).json({ error: err.code, message: err.message });
            return;
          }
          res.status(503).json({
            error: 'RESTORE_UNAVAILABLE',
            message: err instanceof Error ? err.message : 'Unable to reach Google Play Billing.',
          });
          return;
        }
      }

      res.json({
        restored: account.entitlement.active,
        user: account,
        message: account.entitlement.active
          ? 'Your active subscription entitlement is confirmed.'
          : 'No active Google Play subscription was found for this account.',
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/billing/dev/simulate', requireAuth, async (req, res) => {
    try {
      if (!isDevBillingSimulatorEnabled()) {
        res.status(403).json({
          error: 'DEV_SIMULATOR_DISABLED',
          message: 'Developer billing simulation is strictly disabled in production.',
        });
        return;
      }

      const status = req.body?.status as SubscriptionStatus;
      const planId = (req.body?.planId || 'biblenova') as SubscriptionPlanId;
      if (!VALID_SUB_STATUSES.includes(status) || !VALID_PLANS.includes(planId)) {
        res
          .status(400)
          .json({ error: 'INVALID_SIMULATION', message: 'Invalid subscription state or plan.' });
        return;
      }

      const simulated = createSimulatedSubscription(status, planId);
      const updated = await repo.updateUser(req.currentUser!.id, (u) => ({
        ...u,
        subscription: simulated,
      }));
      res.json({ user: updated ? await toPublicUser(repo, updated) : null });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ==================== SCRIPTURE LOOKUP (PUBLIC / VALIDATED WEB) ====================

  app.get('/api/scripture/translations', (_req, res) => {
    res.json({ translations: getAvailableTranslations() });
  });

  app.get('/api/scripture/featured', (_req, res) => {
    res.json({ passages: listSamplePassages() });
  });

  app.get('/api/scripture/lookup', (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) {
      res.status(400).json({ error: 'MISSING_QUERY', message: 'Please provide a Scripture reference.' });
      return;
    }
    const passage = lookupPassage(q);
    if (!passage) {
      res.status(404).json({
        error: 'PASSAGE_NOT_FOUND',
        message: 'Passage was not found in the bundled World English Bible text.',
      });
      return;
    }
    res.json({ passage });
  });

  app.get('/api/scripture/search', (req, res) => {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(20, Math.max(1, Number.parseInt(String(req.query.limit || '8'), 10) || 8));
    res.json({ results: searchScripture(q, limit) });
  });

  // ==================== SPIRITUAL JOURNAL (AVAILABLE EVEN WHEN UNSUBSCRIBED) ====================

  app.get('/api/journals', requireAuth, async (req, res) => {
    try {
      res.json({ entries: await repo.listJournals(req.currentUser!.id) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/journals/:id', requireAuth, async (req, res) => {
    try {
      const entry = await repo.findJournal(req.currentUser!.id, String(req.params.id));
      if (!entry) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Journal entry not found.' });
        return;
      }
      res.json({ entry });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/journals', requireAuth, async (req, res) => {
    try {
      const user = req.currentUser!;
      const body = req.body || {};
      const now = new Date().toISOString();

      // Respect user's saveTranscripts privacy setting — never silently store transcripts if disabled
      const includeMessages = user.preferences.saveTranscripts && Array.isArray(body.messages);
      const sanitizedMessages: ConversationMessage[] = includeMessages
        ? (body.messages as ConversationMessage[]).slice(-100).map((m, idx) => ({
            id: typeof m.id === 'string' && m.id ? m.id : `msg_${idx}`,
            role: m.role === 'user' ? 'user' : 'mentor',
            text: String(m.text || '').slice(0, 4000),
            timestamp: typeof m.timestamp === 'string' ? m.timestamp : now,
            scriptureReferences: Array.isArray(m.scriptureReferences)
              ? validateScriptureReferences(m.scriptureReferences)
              : undefined,
          }))
        : [];

      const refs = Array.isArray(body.scriptureReferences)
        ? validateScriptureReferences(body.scriptureReferences)
        : [];

      const entry: JournalEntry = {
        id: `jrn_${crypto.randomBytes(10).toString('hex')}`,
        userId: user.id,
        title: String(body.title || 'Spiritual Reflection').trim().slice(0, 140),
        sessionType: body.sessionType === 'study' ? 'study' : 'talk',
        studyMode: body.studyMode,
        guidanceStyle: normalizeGuidanceStyle(body.guidanceStyle || user.preferences.guidanceStyle),
        createdAt: now,
        updatedAt: now,
        summary: String(body.summary || '').trim().slice(0, 2000),
        scriptureReferences: refs,
        takeaway: String(body.takeaway || '').trim().slice(0, 1000),
        reflectionPrompt:
          typeof body.reflectionPrompt === 'string' ? body.reflectionPrompt.trim().slice(0, 600) : '',
        userNotes: typeof body.userNotes === 'string' ? body.userNotes.trim().slice(0, 4000) : '',
        messages: sanitizedMessages,
      };

      const saved = await repo.saveJournal(entry);
      res.status(201).json({ entry: saved });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.patch('/api/journals/:id', requireAuth, async (req, res) => {
    try {
      const body = req.body || {};
      const updated = await repo.updateJournal(
        req.currentUser!.id,
        String(req.params.id),
        (entry) => ({
          ...entry,
          title:
            typeof body.title === 'string' && body.title.trim()
              ? body.title.trim().slice(0, 140)
              : entry.title,
          userNotes:
            typeof body.userNotes === 'string'
              ? body.userNotes.trim().slice(0, 4000)
              : entry.userNotes,
        })
      );
      if (!updated) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Journal entry not found.' });
        return;
      }
      res.json({ entry: updated });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/journals/:id', requireAuth, async (req, res) => {
    try {
      const deleted = await repo.deleteJournal(req.currentUser!.id, String(req.params.id));
      if (!deleted) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Journal entry not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/journals', requireAuth, async (req, res) => {
    try {
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (password && !(await authService.verifyUserPassword(req.currentUser!.id, password))) {
        res.status(401).json({ error: 'INVALID_PASSWORD', message: 'Incorrect password.' });
        return;
      }
      const deletedCount = await repo.deleteAllJournals(req.currentUser!.id);
      res.json({ ok: true, deletedCount });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ==================== SAFETY REPORTS ====================

  app.post('/api/reports', requireAuth, async (req, res) => {
    try {
      const reason = String(req.body?.reason || '').trim();
      if (!reason) {
        res.status(400).json({ error: 'REASON_REQUIRED', message: 'Please describe your concern.' });
        return;
      }
      const report = await repo.createReport({
        id: `rep_${crypto.randomBytes(8).toString('hex')}`,
        userId: req.currentUser!.id,
        sessionType:
          req.body?.sessionType === 'talk' || req.body?.sessionType === 'study'
            ? req.body.sessionType
            : 'general',
        reason: reason.slice(0, 1500),
        excerpt: typeof req.body?.excerpt === 'string' ? req.body.excerpt.slice(0, 1000) : undefined,
        createdAt: new Date().toISOString(),
      });
      res.status(201).json({ ok: true, reportId: report.id });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ==================== SUBSCRIBER-ONLY AI & LIVE ROUTES (402 HARD PAYWALL) ====================

  app.post('/api/live/token', requireAuth, requireActiveSubscription, aiRateLimit, async (req, res) => {
    try {
      const user = req.currentUser!;
      if (!useEphemeralLive) {
        if (liveSessionManager.hasActiveConnection(user.id)) {
          res.status(409).json({
            error: 'CONCURRENT_LIVE_SESSION',
            message: 'A live conversation is already active for this account.',
          });
          return;
        }
        const issued = liveTokenService.issueToken(user.id);
        res.json({ mode: 'ws_proxy', ...issued });
        return;
      }

      const firstName = user.name.trim().split(/\s+/)[0] || 'friend';
      const ephemeral = await createEphemeralLiveSessionToken({
        firstName,
        goal: user.onboarding.goal,
        friction: user.onboarding.friction,
        guidanceStyle: user.preferences.guidanceStyle,
        tradition: user.preferences.tradition,
        voiceName: user.preferences.voiceName,
      });
      res.json(ephemeral);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/mentor/turn', requireAuth, requireActiveSubscription, aiRateLimit, async (req, res) => {
    try {
      const user = req.currentUser!;
      const message = String(req.body?.message || '').trim();
      if (!message) {
        res.status(400).json({ error: 'MESSAGE_REQUIRED', message: 'Please enter or speak a message.' });
        return;
      }
      const history = Array.isArray(req.body?.history)
        ? (req.body.history as ConversationMessage[])
        : [];
      const firstName = user.name.trim().split(/\s+/)[0] || 'friend';
      const turn = await generateMentorTurn({
        firstName,
        goal: user.onboarding.goal,
        friction: user.onboarding.friction,
        guidanceStyle: user.preferences.guidanceStyle,
        tradition: user.preferences.tradition,
        history,
        userMessage: message,
      });

      const includeAudio = req.body?.includeAudio !== false && user.preferences.spokenReplies;
      if (includeAudio) {
        const tts = await synthesizeMentorSpeech({
          text: turn.spokenReply,
          voiceName: user.preferences.voiceName,
        });
        turn.audioBase64 = tts.audioBase64;
        turn.audioMimeType = tts.mimeType;
        turn.ttsError = tts.error;
      }

      res.json(turn);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/study/turn', requireAuth, requireActiveSubscription, aiRateLimit, async (req, res) => {
    try {
      const user = req.currentUser!;
      const message = String(req.body?.message || '').trim();
      const mode = (req.body?.studyMode || 'understand_passage') as StudyModeId;
      if (!message) {
        res.status(400).json({ error: 'MESSAGE_REQUIRED', message: 'Please share a message or question.' });
        return;
      }
      const history = Array.isArray(req.body?.history)
        ? (req.body.history as ConversationMessage[])
        : [];
      const firstName = user.name.trim().split(/\s+/)[0] || 'friend';

      const turn = await generateMentorTurn({
        firstName,
        goal: user.onboarding.goal,
        friction: user.onboarding.friction,
        guidanceStyle: user.preferences.guidanceStyle,
        tradition: user.preferences.tradition,
        history,
        userMessage: message,
        studyMode: mode,
        passage: typeof req.body?.passage === 'string' ? req.body.passage : undefined,
        prayerTopic: typeof req.body?.prayerTopic === 'string' ? req.body.prayerTopic : undefined,
        livingTopic: typeof req.body?.livingTopic === 'string' ? req.body.livingTopic : undefined,
        roleplayEnabled: Boolean(req.body?.roleplayEnabled),
        customStudy: req.body?.customStudy as CustomStudyConfig | undefined,
      });

      const includeAudio = req.body?.includeAudio !== false && user.preferences.spokenReplies;
      if (includeAudio) {
        const tts = await synthesizeMentorSpeech({
          text: turn.spokenReply,
          voiceName: user.preferences.voiceName,
        });
        turn.audioBase64 = tts.audioBase64;
        turn.audioMimeType = tts.mimeType;
        turn.ttsError = tts.error;
      }

      res.json(turn);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/study/feedback', requireAuth, requireActiveSubscription, aiRateLimit, async (req, res) => {
    try {
      const user = req.currentUser!;
      const history = Array.isArray(req.body?.history)
        ? (req.body.history as ConversationMessage[])
        : [];
      const studyMode = (req.body?.studyMode || 'understand_passage') as StudyModeId;
      const studyTitle = String(req.body?.studyTitle || 'Guided Bible Study').trim();
      const firstName = user.name.trim().split(/\s+/)[0] || 'friend';

      const feedback = await generateStudyFeedback({
        firstName,
        guidanceStyle: user.preferences.guidanceStyle,
        tradition: user.preferences.tradition,
        studyMode,
        studyTitle,
        history,
      });

      res.json(feedback);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/sessions/recap', requireAuth, requireActiveSubscription, aiRateLimit, async (req, res) => {
    try {
      const user = req.currentUser!;
      const history = Array.isArray(req.body?.history)
        ? (req.body.history as ConversationMessage[])
        : [];
      const firstName = user.name.trim().split(/\s+/)[0] || 'friend';
      const recap = await generateSessionRecap({
        firstName,
        guidanceStyle: user.preferences.guidanceStyle,
        tradition: user.preferences.tradition,
        history,
      });
      res.json(recap);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/audio/transcribe', requireAuth, requireActiveSubscription, async (req, res) => {
    try {
      const audioBase64 = String(req.body?.audioBase64 || '').trim();
      const mimeType = String(req.body?.mimeType || 'audio/webm');
      if (!audioBase64) {
        res.status(400).json({ error: 'AUDIO_REQUIRED', message: 'No audio clip provided.' });
        return;
      }
      const transcript = await transcribeTurnAudio({ audioBase64, mimeType });
      res.json({ transcript });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/audio/tts', requireAuth, requireActiveSubscription, async (req, res) => {
    try {
      const user = req.currentUser!;
      const text = String(req.body?.text || '').trim();
      if (!text) {
        res.status(400).json({ error: 'TEXT_REQUIRED', message: 'Text is required for speech playback.' });
        return;
      }
      const tts = await synthesizeMentorSpeech({
        text,
        voiceName: user.preferences.voiceName,
      });
      res.json(tts);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  return { app, repo, authService, liveTokenService, liveSessionManager };
}
