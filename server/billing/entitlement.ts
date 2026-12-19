import crypto from 'node:crypto';
import type { StoredUser, StoreRepository } from '../storage/repository.js';
import type {
  EntitlementSummary,
  SubscriptionPlanId,
  SubscriptionRecord,
  SubscriptionStatus,
} from '../../shared/types.js';

export const LIVE_SESSION_MAX_SECONDS = 300;

export class BillingError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number = 503
  ) {
    super(message);
    this.name = 'BillingError';
  }
}

/** Deterministic SHA-256 hash used to lock a Google Play purchase token to one account without exposing raw tokens. */
export function hashPurchaseToken(purchaseToken: string): string {
  return crypto.createHash('sha256').update(purchaseToken.trim()).digest('hex');
}

export interface GooglePlayLineItem {
  productId?: string;
  expiryTime?: string;
  latestSuccessfulOrderId?: string;
  offerDetails?: {
    basePlanId?: string;
    offerId?: string;
  };
}

interface AllowedPlanSpec {
  productId: SubscriptionPlanId;
  basePlanId: string;
  offerIds: Set<string>;
}

const NO_OFFER_SENTINEL = '__NONE__';

function parseConfiguredOffers(value: string | undefined, fallback: string): Set<string> {
  return new Set(
    (value?.trim() || fallback)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

/** Enforces the Play Console subscription product, base plan, and offer allowlist for Bible Voice. */
export function getGooglePlaySubscriptionAllowlist(): AllowedPlanSpec[] {
  return [
    {
      productId: (process.env.GOOGLE_PLAY_MONTHLY_PRODUCT_ID?.trim() || 'biblenova') as SubscriptionPlanId,
      basePlanId: process.env.GOOGLE_PLAY_MONTHLY_BASE_PLAN_ID?.trim() || 'monthly',
      offerIds: parseConfiguredOffers(
        process.env.GOOGLE_PLAY_MONTHLY_ALLOWED_OFFER_IDS,
        `trial,${NO_OFFER_SENTINEL}`
      ),
    },
    {
      productId: (process.env.GOOGLE_PLAY_YEARLY_PRODUCT_ID?.trim() ||
        'biblenovayearly') as SubscriptionPlanId,
      basePlanId: process.env.GOOGLE_PLAY_YEARLY_BASE_PLAN_ID?.trim() || 'yearlyoffer',
      offerIds: parseConfiguredOffers(
        process.env.GOOGLE_PLAY_YEARLY_ALLOWED_OFFER_IDS,
        NO_OFFER_SENTINEL
      ),
    },
  ];
}

/** Selects the single valid Bible Voice line item returned by Play Subscriptions v2. */
export function selectAllowedGooglePlayLineItem(
  lineItems: GooglePlayLineItem[]
): GooglePlayLineItem {
  const allowlist = getGooglePlaySubscriptionAllowlist();
  const matches = lineItems.filter((item) => {
    const plan = allowlist.find(
      (candidate) =>
        candidate.productId === item.productId &&
        (!item.offerDetails?.basePlanId || candidate.basePlanId === item.offerDetails.basePlanId)
    );
    if (!plan) return false;
    const offerId = item.offerDetails?.offerId?.trim() || NO_OFFER_SENTINEL;
    return plan.offerIds.has(offerId);
  });

  if (matches.length !== 1) {
    throw new BillingError(
      'INVALID_SUBSCRIPTION_PLAN',
      matches.length > 1
        ? 'Google Play returned an ambiguous subscription payload.'
        : 'This Google Play purchase does not match an allowed Bible Voice plan.',
      400
    );
  }
  return matches[0];
}

export interface BillingProduct {
  productId: SubscriptionPlanId;
  basePlanId: string;
  preferredOfferId: string | null;
  title: string;
  billingPeriod: 'monthly' | 'yearly';
  recommended: boolean;
  localizedPrice: string | null;
  priceCurrencyCode: string | null;
  priceSource: 'google_play' | 'unavailable';
}

export function isProductionEnv(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function isDevBillingSimulatorEnabled(): boolean {
  // Always disabled in production regardless of whether billing credentials exist
  return !isProductionEnv();
}

export function hasActiveEntitlement(
  subscription: SubscriptionRecord | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!subscription) return false;
  // A stored testing pass must never authorize production access.
  if (isProductionEnv()) {
    if (subscription.source !== 'google_play') return false;
    const end = subscription.status === 'grace_period' ? subscription.graceEndsAt : subscription.expiresAt;
    if (!end || !Number.isFinite(Date.parse(end))) return false;
  }

  switch (subscription.status) {
    case 'active': {
      if (!subscription.expiresAt) return true;
      const exp = Date.parse(subscription.expiresAt);
      return Number.isFinite(exp) ? exp > nowMs : true;
    }
    case 'canceled_active': {
      if (!subscription.expiresAt) return false;
      const exp = Date.parse(subscription.expiresAt);
      return Number.isFinite(exp) && exp > nowMs;
    }
    case 'grace_period': {
      if (!subscription.graceEndsAt) return false;
      const graceEnd = Date.parse(subscription.graceEndsAt);
      return Number.isFinite(graceEnd) && graceEnd > nowMs;
    }
    case 'none':
    case 'pending':
    case 'expired':
    case 'revoked':
    case 'refunded':
    default:
      return false;
  }
}

export function getEntitlementSummary(
  subscription: SubscriptionRecord | null | undefined,
  nowMs: number = Date.now()
): EntitlementSummary {
  const active = hasActiveEntitlement(subscription, nowMs);
  return {
    active,
    unlimited: active,
    dailyLimit: 0,
    maxSessionSeconds: LIVE_SESSION_MAX_SECONDS,
    status: subscription?.status ?? 'none',
    planId: subscription?.planId ?? null,
    expiresAt: subscription?.expiresAt ?? null,
    graceEndsAt: subscription?.graceEndsAt ?? null,
    source: subscription?.source ?? 'none',
  };
}

// Resolve the administrator grant separately so it never becomes a stored
// subscription, masks an active Play renewal, or survives removal from the list.
export async function resolveEntitlement(
  repo: StoreRepository, user: StoredUser, nowMs: number = Date.now()
): Promise<EntitlementSummary> {
  const summary = getEntitlementSummary(user.subscription, nowMs);
  if (summary.active && summary.source === 'google_play') return summary;
  if (!(await repo.isPremiumTestAccount?.(user.id))) return summary;
  return {
    ...summary, active: true, unlimited: true, status: 'active', source: 'permanent',
    planId: null, expiresAt: null, graceEndsAt: null,
  };
}

export function getBillingCatalog(testingAccessEnabled: boolean = false): {
  products: BillingProduct[];
  defaultProductId: SubscriptionPlanId;
  googlePlayConfigured: boolean;
  devSimulatorEnabled: boolean;
  testingAccessEnabled: boolean;
} {
  // Never invent fake prices when real localized Google Play store pricing is unavailable
  const googlePlayConfigured = Boolean(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim());
  return {
    defaultProductId: 'biblenova',
    googlePlayConfigured,
    devSimulatorEnabled: isDevBillingSimulatorEnabled(),
    testingAccessEnabled: !isProductionEnv() && testingAccessEnabled,
    products: [
      {
        productId: 'biblenova',
        basePlanId: 'monthly',
        preferredOfferId: 'trial',
        title: 'Monthly Companion',
        billingPeriod: 'monthly',
        recommended: true,
        localizedPrice: null,
        priceCurrencyCode: null,
        priceSource: 'unavailable',
      },
      {
        productId: 'biblenovayearly',
        basePlanId: 'yearlyoffer',
        preferredOfferId: null,
        title: 'Yearly Companion',
        billingPeriod: 'yearly',
        recommended: false,
        localizedPrice: null,
        priceCurrencyCode: null,
        priceSource: 'unavailable',
      },
    ],
  };
}

export function createTestingPassSubscription(
  planId: SubscriptionPlanId = 'biblenova',
  nowMs: number = Date.now()
): SubscriptionRecord {
  return createSimulatedSubscription('active', planId, nowMs);
}

export function createSimulatedSubscription(
  status: SubscriptionStatus,
  planId: SubscriptionPlanId = 'biblenova',
  nowMs: number = Date.now()
): SubscriptionRecord {
  const nowIso = new Date(nowMs).toISOString();
  const periodMs = planId === 'biblenovayearly' ? 365 * 86400_000 : 30 * 86400_000;
  const futureExpiry = new Date(nowMs + periodMs).toISOString();
  const pastExpiry = new Date(nowMs - 86400_000).toISOString();
  const graceEnd = new Date(nowMs + 3 * 86400_000).toISOString();

  switch (status) {
    case 'active':
      return {
        status: 'active',
        planId,
        purchaseToken: `dev_sim_${crypto.randomBytes(8).toString('hex')}`,
        startedAt: nowIso,
        expiresAt: futureExpiry,
        graceEndsAt: null,
        updatedAt: nowIso,
        source: 'dev_simulator',
      };
    case 'canceled_active':
      return {
        status: 'canceled_active',
        planId,
        purchaseToken: `dev_sim_${crypto.randomBytes(8).toString('hex')}`,
        startedAt: nowIso,
        expiresAt: futureExpiry,
        graceEndsAt: null,
        updatedAt: nowIso,
        source: 'dev_simulator',
      };
    case 'grace_period':
      return {
        status: 'grace_period',
        planId,
        purchaseToken: `dev_sim_${crypto.randomBytes(8).toString('hex')}`,
        startedAt: nowIso,
        expiresAt: pastExpiry,
        graceEndsAt: graceEnd,
        updatedAt: nowIso,
        source: 'dev_simulator',
      };
    case 'pending':
      return {
        status: 'pending',
        planId,
        purchaseToken: `dev_sim_pending_${crypto.randomBytes(6).toString('hex')}`,
        startedAt: null,
        expiresAt: null,
        graceEndsAt: null,
        updatedAt: nowIso,
        source: 'dev_simulator',
      };
    case 'expired':
    case 'revoked':
    case 'refunded':
      return {
        status,
        planId,
        purchaseToken: null,
        startedAt: pastExpiry,
        expiresAt: pastExpiry,
        graceEndsAt: null,
        updatedAt: nowIso,
        source: 'dev_simulator',
      };
    case 'none':
    default:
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
}

interface GoogleServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

async function fetchGooglePlayAccessToken(sa: GoogleServiceAccount): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  ).toString('base64url');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const signature = signer.sign(sa.private_key, 'base64url');
  const assertion = `${header}.${claim}.${signature}`;

  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!res.ok) {
    throw new Error(`Google OAuth token exchange failed (${res.status})`);
  }
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) {
    throw new Error('Google OAuth response missing access_token');
  }
  return json.access_token;
}

export interface VerifiedPlayPurchaseResult {
  subscription: SubscriptionRecord;
  orderId: string | null;
}

export async function verifyGooglePlayPurchaseToken(params: {
  productId: SubscriptionPlanId;
  purchaseToken: string;
}): Promise<SubscriptionRecord> {
  const result = await verifyGooglePlayPurchaseDetailed(params);
  return result.subscription;
}

/** Verifies a Google Play Subscriptions v2 token, enforces plan allowlists, and acknowledges active purchases server-side. */
export async function verifyGooglePlayPurchaseDetailed(params: {
  productId: SubscriptionPlanId;
  purchaseToken: string;
}): Promise<VerifiedPlayPurchaseResult> {
  const rawCreds = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim();
  const packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME?.trim() || 'com.biblenovacompanion.app';

  if (!rawCreds) {
    throw new BillingError(
      'BILLING_VERIFICATION_UNAVAILABLE',
      'Google Play billing verification is not configured on this server. Configure GOOGLE_PLAY_SERVICE_ACCOUNT_JSON for live store verification.',
      503
    );
  }

  let sa: GoogleServiceAccount;
  try {
    sa = JSON.parse(rawCreds) as GoogleServiceAccount;
  } catch {
    throw new BillingError('BILLING_CONFIG_INVALID', 'Invalid GOOGLE_PLAY_SERVICE_ACCOUNT_JSON format', 503);
  }

  const accessToken = await fetchGooglePlayAccessToken(sa);
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(
    packageName
  )}/purchases/subscriptionsv2/tokens/${encodeURIComponent(params.purchaseToken)}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  const data = (await res.json().catch(() => ({}))) as {
    subscriptionState?: string;
    acknowledgementState?: string;
    lineItems?: GooglePlayLineItem[];
    error?: { status?: string; message?: string; errors?: Array<{ reason?: string }> };
  };

  if (!res.ok) {
    if (res.status === 404) {
      throw new BillingError(
        'PURCHASE_NOT_FOUND',
        'Google Play could not find this purchase for Bible Voice.',
        400
      );
    }
    if (res.status === 400) {
      throw new BillingError(
        'INVALID_PURCHASE',
        'Google Play rejected this purchase during verification.',
        400
      );
    }
    throw new BillingError(
      'BILLING_VERIFICATION_UNAVAILABLE',
      `Google Play verification failed with status ${res.status}`,
      503
    );
  }

  const lineItem = selectAllowedGooglePlayLineItem(data.lineItems || []);
  const nowIso = new Date().toISOString();
  const expiryTime = lineItem.expiryTime ?? null;
  let status: SubscriptionStatus = 'none';

  switch (data.subscriptionState) {
    case 'SUBSCRIPTION_STATE_ACTIVE':
      status = 'active';
      break;
    case 'SUBSCRIPTION_STATE_CANCELED':
      status = expiryTime && Date.parse(expiryTime) > Date.now() ? 'canceled_active' : 'expired';
      break;
    case 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD':
      status = 'grace_period';
      break;
    case 'SUBSCRIPTION_STATE_PENDING':
      status = 'pending';
      break;
    case 'SUBSCRIPTION_STATE_EXPIRED':
      status = 'expired';
      break;
    case 'SUBSCRIPTION_STATE_ON_HOLD':
      status = 'expired';
      break;
    default:
      status = 'none';
  }

  const verifiedProductId = lineItem.productId;
  const resolvedPlanId: SubscriptionPlanId =
    verifiedProductId === 'biblenova' || verifiedProductId === 'biblenovayearly'
      ? verifiedProductId
      : params.productId;

  // Ensure active subscriptions are acknowledged server-side within Play's 3-day window
  if (
    (status === 'active' || status === 'canceled_active' || status === 'grace_period') &&
    data.acknowledgementState !== 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'
  ) {
    const ackUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(
      packageName
    )}/purchases/subscriptions/${encodeURIComponent(resolvedPlanId)}/tokens/${encodeURIComponent(
      params.purchaseToken
    )}:acknowledge`;
    const ackRes = await fetch(ackUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });

    if (!ackRes.ok && ackRes.status !== 409) {
      const ackErr = (await ackRes.json().catch(() => ({}))) as {
        error?: { status?: string; errors?: Array<{ reason?: string }> };
      };
      const reason = ackErr.error?.errors?.[0]?.reason;
      const isConcurrent = ackErr.error?.status === 'ABORTED' || reason === 'concurrentUpdate';
      if (!isConcurrent) {
        console.warn('Google Play server-side subscription acknowledgement deferred:', {
          httpStatus: ackRes.status,
          reason,
          productId: resolvedPlanId,
        });
      }
    }
  }

  return {
    orderId: lineItem.latestSuccessfulOrderId ?? null,
    subscription: {
      status,
      planId: resolvedPlanId,
      purchaseToken: params.purchaseToken,
      startedAt: nowIso,
      expiresAt: expiryTime,
      graceEndsAt: status === 'grace_period' ? expiryTime : null,
      updatedAt: nowIso,
      source: 'google_play',
    },
  };
}
