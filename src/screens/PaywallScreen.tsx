import { useScreenScroll } from '../hooks/useScreenScroll';
import { useLayoutEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, RefreshCw, Shield } from 'lucide-react';
import {
  ENVIRONMENTS,
  getPlanDisplayLabel,
  type PublicUser,
  type SubscriptionPlanId,
  type SubscriptionStatus,
} from '../../shared/types';
import { BiblicalEnvironment } from '../components/BiblicalEnvironment';
import type { LegalDocType } from '../components/LegalModal';
import { MentorAvatar } from '../components/MentorAvatar';
import {
  GoldFlourish,
  ParchmentSheet,
  StorybookSpeechBubble,
  TopBrandBar,
} from '../components/SanctuaryThemeKit';
import { BillingService, type BillingCatalogState } from '../services/BillingService';

const BENEFITS = [
  'Unlimited AI Bible voice conversations',
  'Unlimited guided Bible study sessions',
  'Personalized spiritual guidance',
  'Real-time natural voice responses',
  'Interactive prayer and reflection',
  'Saved spiritual journal',
  'Beautiful biblical environments',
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

export function PaywallScreen({
  user,
  onUserUpdated,
  onCloseToApp,
  onOpenLegal,
  reasonMessage,
}: {
  user: PublicUser;
  onUserUpdated: (user: PublicUser) => void;
  onCloseToApp: () => void;
  onOpenLegal: (doc: LegalDocType) => void;
  reasonMessage?: string | null;
}) {
  useScreenScroll('paywall');
  const [catalog, setCatalog] = useState<BillingCatalogState | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlanId>('biblenova');
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(reasonMessage || null);
  const [error, setError] = useState<string | null>(null);

  const sanctuaryEnv = ENVIRONMENTS.find((e) => e.id === 'candlelit_sanctuary') || ENVIRONMENTS[0];

  useLayoutEffect(() => {
    let active = true;
    void BillingService.loadCatalog()
      .then((c) => {
        if (!active) return;
        setCatalog(c);
        setSelectedPlan(c.defaultProductId);
      })
      .catch(() => {
        if (active) setError('Unable to load subscription options right now.');
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubscribe = async () => {
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const selectedProduct = catalog?.products.find((p) => p.productId === selectedPlan);
      const updated = await BillingService.purchasePlan(
        selectedPlan,
        Boolean(catalog?.testingAccessEnabled),
        selectedProduct
          ? {
              basePlanId: selectedProduct.basePlanId,
              preferredOfferId: selectedProduct.preferredOfferId,
            }
          : undefined
      );
      onUserUpdated(updated);
      if (updated.entitlement.active) {
        onCloseToApp();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Google Play purchase.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const res = await BillingService.restorePurchases();
      onUserUpdated(res.user);
      setStatusMessage(
        res.message ||
          (res.restored
            ? 'Your subscription has been restored.'
            : 'No active subscription was found to restore.')
      );
      if (res.restored) {
        onCloseToApp();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore purchases right now.');
    } finally {
      setBusy(false);
    }
  };

  const handleSimulate = async (status: SubscriptionStatus) => {
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const updated = await BillingService.simulateLifecycle(status, selectedPlan);
      onUserUpdated(updated);
      setStatusMessage(`Development subscription state set to: ${status.replace('_', ' ')}`);
      if (updated.entitlement.active) {
        onCloseToApp();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="safe-sides relative min-h-dvh w-full overflow-x-clip">
      <BiblicalEnvironment
        environment={sanctuaryEnv}
        animationsEnabled={!user.preferences.reducedMotion}
        reducedMotion={user.preferences.reducedMotion}
        fixedBackdrop={true}
      />

      <div className="pt-safe pb-safe relative z-10 mx-auto flex min-h-dvh w-full max-w-[600px] flex-col justify-between px-4 py-4 sm:px-6">
        <TopBrandBar
          leftSlot={
            <button
              type="button"
              onClick={onCloseToApp}
              className="inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-full border border-[#F8E2A8]/45 bg-[#2A331C]/75 px-2 text-xs font-semibold text-[#FFFDF7] backdrop-blur-md hover:bg-[#2A331C]/95"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="max-[400px]:sr-only">{user.entitlement.active ? 'Back' : 'Journal'}</span>
            </button>
          }
        />

        <div className="mt-1 flex flex-col">
          {/* Mentor + Speech Bubble rising directly behind the parchment sheet */}
          <div className="relative z-10 -mb-5 flex items-end justify-center gap-2 sm:gap-4">
            <MentorAvatar
              action="open_hand"
              reducedMotion={user.preferences.reducedMotion}
              size="medium"
              className="plan-mentor"
            />
            <StorybookSpeechBubble
              text="Take a calm, unhurried moment in Scripture whenever you need it."
              tailDirection="left"
              className="mb-7 min-w-0 max-w-[56%] sm:max-w-[240px]"
            />
          </div>

          <ParchmentSheet className="z-20 pt-4 sm:pt-7">
            <div className="text-center">
              <h1 className="font-serif text-[28px] font-bold leading-tight text-[#1D1810] sm:text-[34px]">
                Make time for your faith.
              </h1>
              <GoldFlourish className="mt-1.5 w-40" />
              <p className="mt-2 text-sm leading-relaxed text-[#3E3628] sm:text-[15px]">
                Explore Scripture with your personal Bible mentor.
              </p>
            </div>

            {statusMessage && (
              <div className="mt-4 rounded-2xl border border-[#8E9E60] bg-[#EEF5DE] px-4 py-3 text-sm font-medium text-[#2A3D16]">
                {statusMessage}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mt-4 rounded-2xl border border-[#D9822B] bg-[#FFF2DF] px-4 py-3 text-sm font-medium text-[#7A3B08]"
              >
                {error}
              </div>
            )}

            <ul className="mt-3 grid grid-cols-2 gap-2 rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] p-2.5 sm:p-4">
              {BENEFITS.map((benefit) => (
                <li key={benefit} className="flex items-start gap-2 text-xs font-medium text-[#2B2216] sm:text-sm">
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#E6A324] text-[#1D1810]">
                    <Check className="h-3 w-3 stroke-[3]" aria-hidden="true" />
                  </span>
                  <span>{benefit}</span>
                </li>
              ))}
            </ul>

            {/* Google Play Plan Selector — Monthly selected by default; never invents prices */}
            <div
              className="mt-3 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2"
              role="radiogroup"
              aria-label="Subscription plans"
              aria-busy={!catalog && !error}
            >
              {!catalog && !error && [0, 1].map((slot) => (
                <div key={slot} aria-hidden="true" className="min-h-[80px] rounded-2xl bg-[#EEDFB8]" />
              ))}
              {(catalog?.products || []).map((product) => {
                const selected = selectedPlan === product.productId;
                return (
                  <button
                    key={product.productId}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setSelectedPlan(product.productId)}
                    className={`relative flex min-h-[80px] flex-col justify-between rounded-2xl p-2.5 sm:p-4 text-left transition-all ${
                      selected ? 'parchment-tile-selected' : 'parchment-tile'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-serif text-base font-bold text-[#1D1810]">
                        {product.title}
                      </span>
                      {product.recommended && (
                        <span className="rounded-full bg-[#D99216] px-2.5 py-0.5 text-[11px] font-bold text-white">
                          Recommended
                        </span>
                      )}
                    </div>
                    <div className="mt-2">
                      {product.localizedPrice ? (
                        <div>
                          <p className="text-lg font-bold text-[#1D1810] tabular-nums">
                            {product.localizedPrice}
                            <span className="text-xs font-medium text-[#5C4E38]">
                              {' '}
                              / {product.billingPeriod === 'monthly' ? 'month' : 'year'}
                            </span>
                          </p>
                          {product.introOfferText && (
                            <p className="mt-0.5 text-[11px] font-semibold text-[#216D32]">
                              {product.introOfferText}
                            </p>
                          )}
                        </div>
                      ) : catalog?.testingAccessEnabled && !catalog?.nativeBridgeAvailable ? (
                        <p className="text-xs font-semibold text-[#6F4C0C]">
                          Unlocked for testing · Tap below to activate {product.billingPeriod} plan
                        </p>
                      ) : (
                        <p className="text-xs font-medium text-[#5C4E38]">
                          Localized pricing shown in Google Play · Billed {product.billingPeriod}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 space-y-2">
              <button
                type="button"
                disabled={busy || !catalog?.products.length}
                onClick={handleSubscribe}
                className="btn-gold-gloss flex min-h-[54px] w-full items-center justify-center gap-2 rounded-full px-6 text-base font-bold disabled:opacity-60"
              >
                <span>
                  {!catalog?.products.length
                    ? (error || catalog ? 'Plans unavailable' : 'Loading plans...')
                    : busy
                      ? 'Activating plan...'
                      : catalog.testingAccessEnabled && !catalog.nativeBridgeAvailable
                        ? `Activate ${getPlanDisplayLabel(selectedPlan)} (Testing Access)`
                        : `Continue with ${getPlanDisplayLabel(selectedPlan)} via Google Play`}
                </span>
                {!busy && !!catalog?.products.length && <ArrowRight className="h-5 w-5" />}
              </button>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs font-semibold text-[#5C4E38]">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRestore}
                  className="inline-flex min-h-[40px] items-center gap-1.5 text-[#8C570A] hover:underline"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Restore purchases</span>
                </button>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenLegal('terms')}
                    className="min-h-[40px] underline underline-offset-2 hover:text-[#1D1810]"
                  >
                    Terms
                  </button>
                  <span aria-hidden="true">|</span>
                  <button
                    type="button"
                    onClick={() => onOpenLegal('privacy')}
                    className="min-h-[40px] underline underline-offset-2 hover:text-[#1D1810]"
                  >
                    Privacy
                  </button>
                </div>
              </div>

              <p className="flex items-start gap-2 text-xs leading-relaxed text-[#5C4E38]">
                <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5C7330]" />
                <span>
                  Unlimited 5-minute Talk sessions and Guided Bible Studies while subscribed. Manage or cancel anytime in Google Play. Saved Spiritual Journal entries always remain accessible.
                </span>
              </p>
            </div>

            {/* Development-only lifecycle simulator — strictly disabled in production */}
            {catalog?.devSimulatorEnabled && (
              <div className="mt-5 border-t border-[#D7C7A0] pt-4">
                <p className="text-xs font-bold text-[#8C570A]">
                  Development billing lifecycle tester (disabled in production)
                </p>
                <p className="mt-1 text-xs text-[#5C4E38]">
                  Current status: <strong className="text-[#1D1810]">{user.entitlement.status}</strong>
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {DEV_STATES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={busy}
                      onClick={() => handleSimulate(st)}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-bold transition-colors ${
                        st === 'active'
                          ? 'border-[#D99216] bg-[#FCE5A6] text-[#1D1810] hover:bg-[#F8D474]'
                          : 'border-[#C6B892] bg-[#FFFDF7] text-[#3E3628] hover:border-[#8C570A]'
                      }`}
                    >
                      {st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </ParchmentSheet>
        </div>
      </div>
    </div>
  );
}
