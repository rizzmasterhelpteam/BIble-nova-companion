import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import {
  buildOnboardingPreview,
  getEnvironmentForHour,
  normalizeGuidanceStyle,
  selectMentorActionForTurn,
  smoothAudioLevel,
  type AudioSmootherState,
  type PublicUser,
  type SubscriptionRecord,
} from '../../shared/types.js';
import { validateMentorTurnOutput } from '../ai/geminiService.js';
import { createApp } from '../app.js';
import {
  BillingError,
  createSimulatedSubscription,
  getBillingCatalog,
  getEntitlementSummary,
  hasActiveEntitlement,
  hashPurchaseToken,
  isDevBillingSimulatorEnabled,
  LIVE_SESSION_MAX_SECONDS,
  selectAllowedGooglePlayLineItem,
} from '../billing/entitlement.js';
import {
  attachLiveWebSocketServer,
  buildLiveTuningConfig,
  LiveSessionManager,
  LiveTokenService,
  WS_CLOSE_CONCURRENT_SESSION,
  WS_CLOSE_ENTITLEMENT_LOST,
  WS_CLOSE_UNAUTHORIZED,
} from '../live/liveBridge.js';
import {
  getAvailableTranslations,
  lookupPassage,
  searchScripture,
  validateScriptureReferences,
} from '../scripture/scriptureService.js';
import {
  hashPasswordWithScrypt,
  InMemoryStoreRepository,
  verifyPasswordWithScrypt,
} from '../storage/repository.js';
import { getSupabaseServerConfig } from '../storage/supabaseRepository.js';

async function startTestServer(repo: InMemoryStoreRepository) {
  const ctx = createApp(repo, { disableRateLimit: true });
  const server = http.createServer(ctx.app);
  attachLiveWebSocketServer({
    httpServer: server,
    repo,
    tokenService: ctx.liveTokenService,
    sessionManager: ctx.liveSessionManager,
    entitlementCheckIntervalMs: 80,
    maxSessionMs: 5000,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBaseUrl = `ws://127.0.0.1:${port}`;

  return {
    ...ctx,
    server,
    baseUrl,
    wsBaseUrl,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0] || '';
}

async function apiFetch(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    includeCsrf?: boolean;
  } = {}
) {
  const headers: Record<string, string> = {};
  if (options.includeCsrf !== false) {
    headers['X-Requested-With'] = 'BibleNovaVoice';
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.cookie) {
    headers['Cookie'] = options.cookie;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { res, status: res.status, json, cookie: extractCookie(res) };
}

describe('1. Pure Domain Logic: Guidance, Onboarding, Environments, Audio & Mentor Rig', () => {
  it('normalizes legacy and canonical guidance styles', () => {
    assert.equal(normalizeGuidanceStyle('supportive'), 'gentle');
    assert.equal(normalizeGuidanceStyle('straight_talk'), 'teacher');
    assert.equal(normalizeGuidanceStyle('brutally_honest'), 'direct');
    assert.equal(normalizeGuidanceStyle('gentle'), 'gentle');
    assert.equal(normalizeGuidanceStyle('teacher'), 'teacher');
    assert.equal(normalizeGuidanceStyle('direct'), 'direct');
    assert.equal(normalizeGuidanceStyle('unknown_value'), 'teacher');
  });

  it('builds personalized onboarding preview incorporating name, goal, and style', () => {
    const gentle = buildOnboardingPreview({
      firstName: 'Hannah',
      goal: 'Find peace and encouragement',
      guidanceStyle: 'gentle',
    });
    assert.match(gentle, /Hannah/);
    assert.match(gentle, /find peace and encouragement/i);
    assert.match(gentle, /peaceful pace/i);

    const direct = buildOnboardingPreview({
      firstName: 'David',
      goal: 'Understand the Bible better',
      guidanceStyle: 'direct',
    });
    assert.match(direct, /David/);
    assert.match(direct, /clear, honest/i);
  });

  it('maps hours of the day to peaceful biblical environments', () => {
    assert.equal(getEnvironmentForHour(7), 'garden_of_peace');
    assert.equal(getEnvironmentForHour(13), 'shepherds_hills');
    assert.equal(getEnvironmentForHour(18), 'ancient_jerusalem');
    assert.equal(getEnvironmentForHour(21), 'candlelit_sanctuary');
    assert.equal(getEnvironmentForHour(2), 'under_the_stars');
  });

  it('keeps lip-sync strictly zero during silence and responds to real audio energy', () => {
    let state: AudioSmootherState = { smoothed: 0, speaking: false, silentFrames: 0 };
    // Below noise floor stays strictly zero
    for (let i = 0; i < 10; i++) {
      state = smoothAudioLevel(0.005, state);
      assert.equal(state.smoothed, 0);
      assert.equal(state.speaking, false);
    }

    // Active speech ramps up smoothly
    state = smoothAudioLevel(0.18, state);
    assert.ok(state.smoothed > 0.2);
    assert.equal(state.speaking, true);

    // Silence hysteresis decays cleanly back to zero
    for (let i = 0; i < 12; i++) {
      state = smoothAudioLevel(0, state);
    }
    assert.equal(state.smoothed, 0);
    assert.equal(state.speaking, false);
  });

  it('enforces honest mentor action choreography (never lean_in without active mic)', () => {
    assert.equal(
      selectMentorActionForTurn({ isListening: true, micActive: false, text: 'Psalm 23' }),
      'teach'
    );
    assert.equal(
      selectMentorActionForTurn({ isListening: true, micActive: true, text: 'Psalm 23' }),
      'lean_in'
    );
    assert.equal(
      selectMentorActionForTurn({ explicitAction: 'lean_in', micActive: false, text: 'Let us pray together.' }),
      'pray'
    );
    assert.equal(
      selectMentorActionForTurn({ text: 'I am grieving a heavy loss right now.' }),
      'compassionate'
    );
    assert.equal(
      selectMentorActionForTurn({ text: 'I am so grateful and filled with joy today!' }),
      'rejoice'
    );
  });
});

describe('2. Bundled World English Bible (WEB) Scripture Verification', () => {
  it('lists only verified public-domain WEB translation', () => {
    const list = getAvailableTranslations();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'WEB');
    assert.match(list[0].license, /Public Domain/i);
  });

  it('looks up single verses, verse ranges, aliases, and surrounding context', () => {
    const single = lookupPassage('Psalm 119:105');
    assert.ok(single);
    assert.equal(single.isExactQuote, true);
    assert.equal(single.validated, true);
    assert.match(single.text, /lamp to my feet/i);

    const range = lookupPassage('Psalms 23:1-3');
    assert.ok(range);
    assert.equal(range.reference, 'Psalms 23:1-3');
    assert.match(range.text, /Yahweh is my shepherd/i);
    assert.ok(Array.isArray(range.context) && range.context.length >= 3);
  });

  it('searches Scripture by keyword and validates quote vs paraphrase honestly', () => {
    const hits = searchScripture('shepherd green pastures', 5);
    assert.ok(hits.length > 0);
    assert.equal(hits[0].book, 'Psalms');

    const validated = validateScriptureReferences([
      { reference: 'Philippians 4:6-7', text: 'fake model quote', isExactQuote: true },
      { reference: 'Psalm 99:99', text: 'This verse does not exist in WEB bundle', isExactQuote: true },
    ]);

    assert.equal(validated.length, 2);
    // Canonical WEB text replaces any inaccurate model quote
    assert.equal(validated[0].isExactQuote, true);
    assert.equal(validated[0].validated, true);
    assert.match(validated[0].text, /In nothing be anxious/i);

    // Unbundled reference is NEVER marked as an exact verified quote
    assert.equal(validated[1].isExactQuote, false);
    assert.equal(validated[1].validated, false);
    assert.match(validated[1].translation, /Paraphrase/i);
  });

  it('validates structured AI mentor turn output and scrubs unverified Scripture quotes', () => {
    const output = validateMentorTurnOutput(
      {
        spokenReply: 'Peace be with you. Let us look at Psalm 23:1.',
        caption: 'Peace be with you.',
        scriptureReferences: [
          { reference: 'Psalm 23:1', text: 'hallucinated text', isExactQuote: true },
        ],
        reflectionQuestion: 'Where do you need stillness today?',
        practicalApplication: 'Take three calm breaths and read Psalm 23 slowly.',
        mentorAction: 'lean_in', // Not allowed without active mic
        sessionTopic: 'Rest in God',
      },
      'I feel tired today'
    );

    assert.equal(output.scriptureReferences[0].validated, true);
    assert.match(output.scriptureReferences[0].text, /shepherd/i);
    assert.notEqual(output.mentorAction, 'lean_in');
  });
});

describe('3. Entitlement Lifecycle & Billing Security Rules', () => {
  it('evaluates hasActiveEntitlement accurately across all 8 lifecycle states', () => {
    const now = Date.now();
    const future = new Date(now + 86400_000).toISOString();
    const past = new Date(now - 86400_000).toISOString();

    const makeSub = (
      status: SubscriptionRecord['status'],
      expiresAt: string | null = future,
      graceEndsAt: string | null = null
    ): SubscriptionRecord => ({
      status,
      planId: 'biblenova',
      expiresAt,
      graceEndsAt,
      updatedAt: new Date(now).toISOString(),
      source: 'google_play',
    });

    assert.equal(hasActiveEntitlement(makeSub('active', future), now), true);
    assert.equal(hasActiveEntitlement(makeSub('active', past), now), false);
    assert.equal(hasActiveEntitlement(makeSub('canceled_active', future), now), true);
    assert.equal(hasActiveEntitlement(makeSub('canceled_active', past), now), false);
    assert.equal(hasActiveEntitlement(makeSub('grace_period', past, future), now), true);
    assert.equal(hasActiveEntitlement(makeSub('grace_period', past, past), now), false);
    assert.equal(hasActiveEntitlement(makeSub('pending', future), now), false);
    assert.equal(hasActiveEntitlement(makeSub('expired', past), now), false);
    assert.equal(hasActiveEntitlement(makeSub('revoked', future), now), false);
    assert.equal(hasActiveEntitlement(makeSub('refunded', future), now), false);
    assert.equal(hasActiveEntitlement(makeSub('none', null), now), false);
  });

  it('grants unlimited sessions (dailyLimit: 0, maxSessionSeconds: 300) for active subscribers and never invents store prices', () => {
    const active = createSimulatedSubscription('active', 'biblenova');
    const summary = getEntitlementSummary(active);
    assert.equal(summary.active, true);
    assert.equal(summary.unlimited, true);
    assert.equal(summary.dailyLimit, 0);
    assert.equal(summary.maxSessionSeconds, LIVE_SESSION_MAX_SECONDS);
    assert.equal(summary.maxSessionSeconds, 300);

    const catalog = getBillingCatalog();
    assert.equal(catalog.defaultProductId, 'biblenova');
    assert.equal(catalog.products[0].productId, 'biblenova');
    assert.equal(catalog.products[0].basePlanId, 'monthly');
    assert.equal(catalog.products[0].preferredOfferId, 'trial');
    assert.equal(catalog.products[1].productId, 'biblenovayearly');
    assert.equal(catalog.products[1].basePlanId, 'yearlyoffer');
    for (const p of catalog.products) {
      assert.equal(p.localizedPrice, null);
      assert.equal(p.priceSource, 'unavailable');
    }
  });

  it('strictly disables dev billing simulator when NODE_ENV=production', () => {
    const prev = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      assert.equal(isDevBillingSimulatorEnabled(), false);
      assert.equal(getBillingCatalog().devSimulatorEnabled, false);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});

describe('4. Full-Stack Auth, CSRF, Paywall 402, Journals & Account Lifecycle', () => {
  let srv: Awaited<ReturnType<typeof startTestServer>>;
  let repo: InMemoryStoreRepository;

  before(async () => {
    repo = new InMemoryStoreRepository();
    srv = await startTestServer(repo);
  });

  after(async () => {
    await srv.close();
  });

  it('hashes passwords securely with scrypt and rejects invalid passwords', () => {
    const { hash, salt } = hashPasswordWithScrypt('GraceAndPeace2026!');
    assert.equal(verifyPasswordWithScrypt('GraceAndPeace2026!', hash, salt), true);
    assert.equal(verifyPasswordWithScrypt('WrongPassword!', hash, salt), false);
  });

  it('blocks mutating requests missing CSRF X-Requested-With header and restricts CORS origins', async () => {
    const blocked = await apiFetch(srv.baseUrl, '/api/auth/signin', {
      method: 'POST',
      body: { email: 'test@example.com', password: 'Password123!' },
      includeCsrf: false,
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.error, 'CSRF_FORBIDDEN');

    const evilOriginRes = await fetch(`${srv.baseUrl}/api/auth/signin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'BibleNovaVoice',
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ email: 'test@example.com', password: 'Password123!' }),
    });
    assert.equal(evilOriginRes.status, 403);

    const capPreflight = await fetch(`${srv.baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://localhost',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(capPreflight.status, 204);
    assert.equal(capPreflight.headers.get('access-control-allow-origin'), 'https://localhost');
  });

  it('keeps the onboarding prompt across logins and older clients without granting Premium', async () => {
    const credentials = { email: 'onboarding@example.com', password: 'Onboarding2026!' };
    const signup = await apiFetch(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { ...credentials, name: 'Sam', acceptedTerms: true },
    });
    assert.equal(signup.status, 201);
    const starterPlan = { activity: 'verse', time: 'night' };
    const answers = { guidanceStyle: 'gentle', completed: true, planReady: true };
    for (const body of [{ ...answers, starterPlan }, answers]) {
      const saved = await apiFetch(srv.baseUrl, '/api/account/onboarding', {
        method: 'PUT', cookie: signup.cookie, body,
      });
      assert.equal(saved.status, 200);
      assert.deepEqual((saved.json.user as PublicUser).onboarding.starterPlan, starterPlan);
    }
    await apiFetch(srv.baseUrl, '/api/auth/signout', { method: 'POST', cookie: signup.cookie });
    const login = await apiFetch(srv.baseUrl, '/api/auth/signin', {
      method: 'POST', body: credentials,
    });
    assert.equal(login.status, 200);
    const session = await apiFetch(srv.baseUrl, '/api/auth/session', { cookie: login.cookie });
    const user = session.json.user as PublicUser;
    assert.deepEqual(user.onboarding.starterPlan, starterPlan);
    assert.equal(user.entitlement.active, false);
  });

  it('supports signup, email verification, non-enumerating password reset, session cookie persistence, and signout revocation', async () => {
    // Sign up
    const signup = await apiFetch(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Miriam Hope',
        email: 'miriam@example.com',
        password: 'PeacefulUser2026!',
        acceptedTerms: true,
      },
    });
    assert.equal(signup.status, 201);
    assert.ok(signup.cookie.startsWith('bnv_session='));
    const cookie = signup.cookie;
    const verifyTok = String(signup.json.devVerificationToken || '');
    assert.ok(verifyTok.length > 10);

    // Verify session persists across calls
    const sess = await apiFetch(srv.baseUrl, '/api/auth/session', { cookie });
    assert.equal(sess.status, 200);
    assert.equal(sess.json.authenticated, true);

    // Verify email
    const verify = await apiFetch(srv.baseUrl, '/api/auth/verify-email', {
      method: 'POST',
      body: { token: verifyTok },
      cookie,
    });
    assert.equal(verify.status, 200);
    assert.equal((verify.json.user as { emailVerified: boolean }).emailVerified, true);

    // Non-enumerating forgot password returns identical 200 message for existing & non-existing emails
    const fpExisting = await apiFetch(srv.baseUrl, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'miriam@example.com' },
    });
    const fpMissing = await apiFetch(srv.baseUrl, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'nobody-at-all@example.com' },
    });
    assert.equal(fpExisting.status, 200);
    assert.equal(fpMissing.status, 200);
    assert.equal(fpExisting.json.message, fpMissing.json.message);

    // Sign out revokes session token server-side
    const signout = await apiFetch(srv.baseUrl, '/api/auth/signout', { method: 'POST', cookie });
    assert.equal(signout.status, 200);
    const afterSignout = await apiFetch(srv.baseUrl, '/api/auth/session', { cookie });
    assert.equal(afterSignout.json.authenticated, false);

    // Complete password reset and sign in with new password
    const resetTok = String(fpExisting.json.devResetToken || '');
    const reset = await apiFetch(srv.baseUrl, '/api/auth/reset-password', {
      method: 'POST',
      body: { token: resetTok, newPassword: 'NewPeacePassword2026!' },
    });
    assert.equal(reset.status, 200);

    const loginNew = await apiFetch(srv.baseUrl, '/api/auth/signin', {
      method: 'POST',
      body: { email: 'miriam@example.com', password: 'NewPeacePassword2026!' },
    });
    assert.equal(loginNew.status, 200);
  });

  it('enforces 402 SUBSCRIPTION_REQUIRED on all AI/live routes for unsubscribed users while keeping Journal/Account/Export open', async () => {
    const signup = await apiFetch(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Luke Unsub',
        email: 'luke@example.com',
        password: 'Password2026!',
        acceptedTerms: true,
      },
    });
    const cookie = signup.cookie;

    // All AI/live routes must fail closed with 402
    const protectedCalls = [
      apiFetch(srv.baseUrl, '/api/live/token', { method: 'POST', cookie }),
      apiFetch(srv.baseUrl, '/api/mentor/turn', {
        method: 'POST',
        body: { message: 'Hello', history: [] },
        cookie,
      }),
      apiFetch(srv.baseUrl, '/api/study/turn', {
        method: 'POST',
        body: { message: 'Study Psalm 23', studyMode: 'understand_passage', history: [] },
        cookie,
      }),
      apiFetch(srv.baseUrl, '/api/study/feedback', {
        method: 'POST',
        body: { studyMode: 'understand_passage', studyTitle: 'Psalm 23', history: [] },
        cookie,
      }),
      apiFetch(srv.baseUrl, '/api/sessions/recap', {
        method: 'POST',
        body: { history: [] },
        cookie,
      }),
      apiFetch(srv.baseUrl, '/api/audio/transcribe', {
        method: 'POST',
        body: { audioBase64: 'AAAA', mimeType: 'audio/webm' },
        cookie,
      }),
      apiFetch(srv.baseUrl, '/api/audio/tts', {
        method: 'POST',
        body: { text: 'Peace be with you.' },
        cookie,
      }),
    ];

    const responses = await Promise.all(protectedCalls);
    for (const r of responses) {
      assert.equal(r.status, 402);
      assert.equal(r.json.error, 'SUBSCRIPTION_REQUIRED');
    }

    // Unsubscribed user STILL accesses Journal CRUD & Account Export
    // Also test saveTranscripts: false privacy enforcement
    await apiFetch(srv.baseUrl, '/api/account/preferences', {
      method: 'PATCH',
      body: { saveTranscripts: false },
      cookie,
    });

    const created = await apiFetch(srv.baseUrl, '/api/journals', {
      method: 'POST',
      body: {
        title: 'Still Waters Study',
        sessionType: 'study',
        summary: 'Explored Psalm 23.',
        scriptureReferences: [{ reference: 'Psalm 23:1-3', text: 'anything' }],
        takeaway: 'Rest in the Shepherd.',
        messages: [{ id: '1', role: 'user', text: 'Private message', timestamp: new Date().toISOString() }],
      },
      cookie,
    });
    assert.equal(created.status, 201);
    const savedEntry = created.json.entry as { id: string; messages: unknown[] };
    // Privacy check: saveTranscripts: false must store empty messages array
    assert.equal(savedEntry.messages.length, 0);

    // Edit & Export work while unsubscribed
    const patched = await apiFetch(srv.baseUrl, `/api/journals/${savedEntry.id}`, {
      method: 'PATCH',
      body: { userNotes: 'Carrying this verse into Monday.' },
      cookie,
    });
    assert.equal(patched.status, 200);

    const exported = await apiFetch(srv.baseUrl, '/api/account/export', { cookie });
    assert.equal(exported.status, 200);
    assert.equal((exported.json.journals as unknown[]).length, 1);

    // Permanent account deletion requires valid password
    const badDel = await apiFetch(srv.baseUrl, '/api/account', {
      method: 'DELETE',
      body: { password: 'wrong' },
      cookie,
    });
    assert.equal(badDel.status, 401);

    const goodDel = await apiFetch(srv.baseUrl, '/api/account', {
      method: 'DELETE',
      body: { password: 'Password2026!' },
      cookie,
    });
    assert.equal(goodDel.status, 200);

    const afterDel = await apiFetch(srv.baseUrl, '/api/auth/session', { cookie });
    assert.equal(afterDel.json.authenticated, false);
  });

  it('blocks dev billing simulator and demo login when NODE_ENV=production', async () => {
    const signup = await apiFetch(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Prod Check',
        email: 'prodcheck@example.com',
        password: 'Password2026!',
        acceptedTerms: true,
      },
    });
    const prev = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const sim = await apiFetch(srv.baseUrl, '/api/billing/dev/simulate', {
        method: 'POST',
        body: { status: 'active', planId: 'biblenova' },
        cookie: signup.cookie,
      });
      assert.equal(sim.status, 403);
      assert.equal(sim.json.error, 'DEV_SIMULATOR_DISABLED');

      const demo = await apiFetch(srv.baseUrl, '/api/auth/demo-signin', {
        method: 'POST',
        body: { email: 'alex@example.com' },
      });
      assert.equal(demo.status, 404);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});

describe('5. Live Voice Tokens, Replay Protection & WebSocket Guardrails', () => {
  it('enforces <=300s TTL, HMAC signature, and single-use replay prevention on LiveTokenService', () => {
    const tokens = new LiveTokenService('test-secret-key');
    const issued = tokens.issueToken('usr_123', 999); // Clamped to <= 300s
    assert.equal(issued.maxSessionSeconds, 300);

    const first = tokens.verifyAndConsumeToken(issued.token);
    assert.ok(first);
    assert.equal(first.userId, 'usr_123');
    assert.ok(first.exp - first.iat <= 300);

    // Second use of the same token MUST be rejected (replay protection)
    const replay = tokens.verifyAndConsumeToken(issued.token);
    assert.equal(replay, null);

    // Tampered token rejected
    assert.equal(tokens.verifyAndConsumeToken(`${issued.token}tamper`), null);
  });

  it('rejects duplicate concurrent live connections for the same account', () => {
    const mgr = new LiveSessionManager();
    const fakeWs1 = { readyState: WebSocket.OPEN } as unknown as WebSocket;
    const fakeWs2 = { readyState: WebSocket.OPEN } as unknown as WebSocket;

    assert.equal(mgr.register('usr_dup', fakeWs1), true);
    assert.equal(mgr.hasActiveConnection('usr_dup'), true);
    assert.equal(mgr.register('usr_dup', fakeWs2), false);

    mgr.unregister('usr_dup', fakeWs1);
    assert.equal(mgr.hasActiveConnection('usr_dup'), false);
    assert.equal(mgr.register('usr_dup', fakeWs2), true);
  });

  it('closes WebSocket with 4401 on invalid token, 4402 when unsubscribed, and 4409 on duplicate connection', async () => {
    const repo = new InMemoryStoreRepository();
    const srv = await startTestServer(repo);
    try {
      // 1. Invalid token -> 4401
      const badCode = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`${srv.wsBaseUrl}/ws/live?token=invalid.token`);
        ws.on('close', (code) => resolve(code));
      });
      assert.equal(badCode, WS_CLOSE_UNAUTHORIZED);

      // 2. Unsubscribed user token -> 4402
      const signup = await apiFetch(srv.baseUrl, '/api/auth/signup', {
        method: 'POST',
        body: {
          name: 'WS User',
          email: 'wsuser@example.com',
          password: 'Password2026!',
          acceptedTerms: true,
        },
      });
      const userId = (signup.json.user as { id: string }).id;
      const unsubTok = srv.liveTokenService.issueToken(userId).token;
      const unsubCode = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`${srv.wsBaseUrl}/ws/live?token=${encodeURIComponent(unsubTok)}`);
        ws.on('close', (code) => resolve(code));
      });
      assert.equal(unsubCode, WS_CLOSE_ENTITLEMENT_LOST);

      // 3. Duplicate concurrent connection -> 4409
      repo.updateUser(userId, (u) => ({
        ...u,
        subscription: createSimulatedSubscription('active', 'biblenova'),
      }));
      const fakeOpen = { readyState: WebSocket.OPEN } as unknown as WebSocket;
      srv.liveSessionManager.register(userId, fakeOpen);
      const dupTok = srv.liveTokenService.issueToken(userId).token;
      const dupCode = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`${srv.wsBaseUrl}/ws/live?token=${encodeURIComponent(dupTok)}`);
        ws.on('close', (code) => resolve(code));
      });
      assert.equal(dupCode, WS_CLOSE_CONCURRENT_SESSION);
      srv.liveSessionManager.unregister(userId, fakeOpen);
    } finally {
      await srv.close();
    }
  });
});

describe('6. Testing Access Mode (All Premium Unlocked for QA)', () => {
  it('allows explicit development testing access for signups and plan activation', async () => {
    const repo = new InMemoryStoreRepository({
      users: [],
      sessions: [],
      tokens: [],
      journals: [],
      reports: [],
    });
    const ctx = createApp(repo, { disableRateLimit: true, testingPremiumUnlocked: true });
    const server = http.createServer(ctx.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. New signup immediately receives active Monthly premium access & live token succeeds (200)
      const signup = await apiFetch(baseUrl, '/api/auth/signup', {
        method: 'POST',
        body: {
          name: 'Esther Tester',
          email: 'esther@example.com',
          password: 'Password2026!',
          acceptedTerms: true,
        },
      });
      assert.equal(signup.status, 201);
      const userObj = signup.json.user as { entitlement: { active: boolean; planId: string } };
      assert.equal(userObj.entitlement.active, true);
      assert.equal(userObj.entitlement.planId, 'biblenova');

      const liveTok = await apiFetch(baseUrl, '/api/live/token', {
        method: 'POST',
        cookie: signup.cookie,
      });
      assert.equal(liveTok.status, 200);
      assert.ok(typeof liveTok.json.token === 'string' && liveTok.json.token.length > 10);

      // 2. Plan activation switches to yearly cleanly
      const switchPlan = await apiFetch(baseUrl, '/api/billing/activate-testing', {
        method: 'POST',
        body: { planId: 'biblenovayearly' },
        cookie: signup.cookie,
      });
      assert.equal(switchPlan.status, 200);
      assert.equal(
        (switchPlan.json.user as { entitlement: { planId: string } }).entitlement.planId,
        'biblenovayearly'
      );

      const tester = await apiFetch(baseUrl, '/api/auth/tester-signin', { method: 'POST' });
      assert.equal(tester.status, 200);
      assert.equal(
        (tester.json.user as { entitlement: { active: boolean } }).entitlement.active,
        true
      );

      const journals = await apiFetch(baseUrl, '/api/journals', { cookie: tester.cookie });
      assert.equal(journals.status, 200);
      assert.ok((journals.json.entries as unknown[]).length >= 2);

      // 4. Sign-in with blank or arbitrary credentials passes straight through in testing mode
      const blankSignIn = await apiFetch(baseUrl, '/api/auth/signin', {
        method: 'POST',
        body: { email: '', password: '' },
      });
      assert.equal(blankSignIn.status, 200);
      assert.equal(
        (blankSignIn.json.user as { entitlement: { active: boolean } }).entitlement.active,
        true
      );

      const anySignIn = await apiFetch(baseUrl, '/api/auth/signin', {
        method: 'POST',
        body: { email: 'anyone@test.local', password: 'wrong' },
      });
      assert.equal(anySignIn.status, 200);
      assert.equal(
        (anySignIn.json.user as { entitlement: { active: boolean } }).entitlement.active,
        true
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('honors only DB-granted permanent Premium in production and rechecks it on each request', async () => {
    const previous = { env: process.env.NODE_ENV, testers: process.env.TESTER_EMAILS };
    process.env.NODE_ENV = 'production';
    process.env.TESTER_EMAILS = 'locked@example.com';
    const grants = new Set<string>();
    class GrantRepo extends InMemoryStoreRepository {
      isPremiumTestAccount(id: string) { return grants.has(id); }
    }
    const repo = new GrantRepo();
    const ctx = createApp(repo, {
      disableRateLimit: true, testingPremiumUnlocked: true, liveTokenMode: 'ws_proxy',
    });
    const server = http.createServer(ctx.app);
    try {
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const url = 'http://127.0.0.1:' + address.port;
      const tester = await apiFetch(url, '/api/auth/tester-signin', { method: 'POST' });
      assert.equal(tester.status, 404);
      const signup = await apiFetch(url, '/api/auth/signup', {
        method: 'POST',
        body: { name: 'Locked', email: 'locked@example.com', password: 'Password2026!', acceptedTerms: true },
      });
      assert.equal(signup.status, 201);
      assert.equal((signup.json.user as { entitlement: { active: boolean } }).entitlement.active, false);
      const blocked = await apiFetch(url, '/api/billing/activate-testing', {
        method: 'POST', cookie: signup.cookie, body: { planId: 'biblenova' },
      });
      assert.equal(blocked.status, 403);
      assert.equal(getBillingCatalog(true).testingAccessEnabled, false);
      const simulated = createSimulatedSubscription('active');
      assert.equal(hasActiveEntitlement(simulated), false);
      assert.equal(hasActiveEntitlement({ ...simulated, source: 'google_play' }), true);

      const id = (signup.json.user as { id: string }).id;
      await repo.updateUser(id, user => ({ ...user, subscription: simulated }));
      const cookie = signup.cookie;
      const session = () => apiFetch(url, '/api/auth/session', { cookie });
      const voice = () => apiFetch(url, '/api/live/token', { method: 'POST', cookie });
      assert.equal((await voice()).status, 402);
      grants.add(id);
      const signin = await apiFetch(url, '/api/auth/signin', {
        method: 'POST', body: { email: 'locked@example.com', password: 'Password2026!' },
      });
      const restore = await apiFetch(url, '/api/billing/restore', { method: 'POST', cookie });
      for (const response of [signin, await session(), restore]) {
        assert.equal(response.status, 200);
        const { entitlement } = response.json.user as { entitlement: Record<string, unknown> };
        assert.equal(entitlement.active, true);
        assert.equal(entitlement.source, 'permanent');
        assert.equal(entitlement.planId, null);
        assert.equal(entitlement.expiresAt, null);
      }
      assert.equal((await voice()).status, 200);
      assert.deepEqual((await repo.findUserById(id))?.subscription, simulated);
      grants.delete(id);
      assert.equal(((await session()).json.user as { entitlement: { active: boolean } }).entitlement.active, false);
      assert.equal((await voice()).status, 402);
    } finally {
      if (previous.env === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous.env;
      if (previous.testers === undefined) delete process.env.TESTER_EMAILS;
      else process.env.TESTER_EMAILS = previous.testers;
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('enforces Play plan allowlists and single-account purchase token ownership', () => {
    const monthlyTrial = selectAllowedGooglePlayLineItem([
      {
        productId: 'biblenova',
        offerDetails: { basePlanId: 'monthly', offerId: 'trial' },
        expiryTime: '2027-01-01T00:00:00Z',
      },
    ]);
    assert.equal(monthlyTrial.productId, 'biblenova');

    const yearly = selectAllowedGooglePlayLineItem([
      {
        productId: 'biblenovayearly',
        offerDetails: { basePlanId: 'yearlyoffer' },
        expiryTime: '2028-01-01T00:00:00Z',
      },
    ]);
    assert.equal(yearly.productId, 'biblenovayearly');

    assert.throws(
      () =>
        selectAllowedGooglePlayLineItem([
          {
            productId: 'biblenova',
            offerDetails: { basePlanId: 'unauthorized_plan', offerId: 'promo' },
          },
        ]),
      (err: unknown) => err instanceof BillingError && err.statusCode === 400
    );

    const repo = new InMemoryStoreRepository();
    const alex = repo.findUserByEmail('alex@example.com');
    const sam = repo.findUserByEmail('sam@example.com');
    assert.ok(alex && sam && alex.subscription.purchaseToken);

    const alexTokenHash = hashPurchaseToken(alex.subscription.purchaseToken);
    assert.equal(
      repo.claimPurchaseTokenOwner({
        userId: alex.id,
        purchaseTokenHash: alexTokenHash,
        productId: 'biblenova',
      }),
      true
    );
    assert.equal(
      repo.claimPurchaseTokenOwner({
        userId: sam.id,
        purchaseTokenHash: alexTokenHash,
        productId: 'biblenova',
      }),
      false
    );
  });

  it('keeps server Supabase config isolated from VITE_* client env vars and tunes Live config', () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevViteUrl = process.env.VITE_SUPABASE_URL;
    try {
      delete process.env.SUPABASE_URL;
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv-test-key';
      process.env.VITE_SUPABASE_URL = 'https://client-only.supabase.co';
      assert.equal(getSupabaseServerConfig(), null);

      process.env.SUPABASE_URL = 'https://server-only.supabase.co';
      const cfg = getSupabaseServerConfig();
      assert.equal(cfg?.url, 'https://server-only.supabase.co');
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      if (prevViteUrl === undefined) delete process.env.VITE_SUPABASE_URL;
      else process.env.VITE_SUPABASE_URL = prevViteUrl;
    }

    const defaultLive = buildLiveTuningConfig('gemini-3.8-live');
    assert.ok(defaultLive.contextWindowCompression);
    assert.ok(defaultLive.sessionResumption);
    assert.ok(defaultLive.realtimeInputConfig?.automaticActivityDetection);
    assert.equal(defaultLive.thinkingConfig, undefined);

    const live31 = buildLiveTuningConfig('gemini-3.1-flash-live-preview');
    assert.equal(live31.thinkingConfig?.thinkingLevel, 'MINIMAL');
  });

  it('supports passwordless OAuth account deletion confirmation and permanent tester entitlements', async () => {
    let premiumDbUserId = '';
    class TesterRepo extends InMemoryStoreRepository {
      isPremiumTestAccount(userId: string): boolean {
        return Boolean(premiumDbUserId && userId === premiumDbUserId);
      }
    }

    const repo = new TesterRepo({
      users: [],
      sessions: [],
      tokens: [],
      journals: [],
      reports: [],
    });
    const srv = await startTestServer(repo);
    const prevTesterIds = process.env.TESTER_USER_IDS;

    try {
      const oauthSignup = await apiFetch(srv.baseUrl, '/api/auth/signup', {
        method: 'POST',
        body: {
          name: 'Google User',
          email: 'google.oauth@example.com',
          password: 'Password2026!',
          acceptedTerms: true,
        },
      });
      assert.equal(oauthSignup.status, 201);
      const oauthUserId = (oauthSignup.json.user as { id: string }).id;

      // Mark user as passwordless OAuth account and permanently DB-listed tester
      await repo.updateUser(oauthUserId, (u) => ({
        ...u,
        hasPassword: false,
      }));
      premiumDbUserId = oauthUserId;

      const dbTesterSession = await apiFetch(srv.baseUrl, '/api/auth/session', {
        cookie: oauthSignup.cookie,
      });
      assert.equal(dbTesterSession.status, 200);
      assert.equal(
        (dbTesterSession.json.user as { hasPassword?: boolean; entitlement: { active: boolean } })
          .hasPassword,
        false
      );
      assert.equal(
        (dbTesterSession.json.user as { entitlement: { active: boolean } }).entitlement.active,
        true
      );

      // TESTER_USER_IDS env allowlist also unlocks permanent premium access
      const envTesterSignup = await apiFetch(srv.baseUrl, '/api/auth/signup', {
        method: 'POST',
        body: {
          name: 'Env Tester',
          email: 'env.tester@example.com',
          password: 'Password2026!',
          acceptedTerms: true,
        },
      });
      assert.equal(envTesterSignup.status, 201);
      const envTesterId = (envTesterSignup.json.user as { id: string }).id;
      assert.equal(
        (envTesterSignup.json.user as { entitlement: { active: boolean } }).entitlement.active,
        false
      );

      process.env.TESTER_USER_IDS = envTesterId;
      const envTesterSession = await apiFetch(srv.baseUrl, '/api/auth/session', {
        cookie: envTesterSignup.cookie,
      });
      assert.equal(envTesterSession.status, 200);
      assert.equal(
        (envTesterSession.json.user as { entitlement: { active: boolean } }).entitlement.active,
        true
      );

      // Passwordless OAuth account requires confirmOAuthDelete=true instead of password
      const missingConfirm = await apiFetch(srv.baseUrl, '/api/account', {
        method: 'DELETE',
        body: { password: '' },
        cookie: oauthSignup.cookie,
      });
      assert.equal(missingConfirm.status, 400);
      assert.equal(missingConfirm.json.error, 'CONFIRMATION_REQUIRED');

      const confirmedDelete = await apiFetch(srv.baseUrl, '/api/account', {
        method: 'DELETE',
        body: { confirmOAuthDelete: true },
        cookie: oauthSignup.cookie,
      });
      assert.equal(confirmedDelete.status, 200);

      const postDeleteSession = await apiFetch(srv.baseUrl, '/api/auth/session', {
        cookie: oauthSignup.cookie,
      });
      assert.equal(postDeleteSession.json.authenticated, false);
    } finally {
      if (prevTesterIds === undefined) delete process.env.TESTER_USER_IDS;
      else process.env.TESTER_USER_IDS = prevTesterIds;
      await srv.close();
    }
  });
});
