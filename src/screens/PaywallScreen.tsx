import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, AudioLines, BookOpen, Check, NotebookPen } from 'lucide-react';
import { ENVIRONMENTS, getPlanDisplayLabel, type PublicUser, type SubscriptionPlanId, type SubscriptionStatus } from '../../shared/types';
import { BiblicalEnvironment } from '../components/BiblicalEnvironment';
import type { LegalDocType } from '../components/LegalModal';
import { MentorAvatar } from '../components/MentorAvatar';
import { ParchmentSheet, TopBrandBar } from '../components/SanctuaryThemeKit';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { BillingService, type BillingCatalogState } from '../services/BillingService';

const BENEFITS = [
  { icon: AudioLines, text: 'Unlimited 5-minute AI voice chats' },
  { icon: BookOpen, text: 'Guided Bible studies at your pace' },
  { icon: NotebookPen, text: 'A journal for prayers and reflections' },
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
  user, onUserUpdated, onCloseToApp, onAccountData, onOpenLegal, reasonMessage,
}: {
  user: PublicUser;
  onUserUpdated: (user: PublicUser) => void;
  onCloseToApp?: () => void;
  onAccountData: () => void;
  onOpenLegal: (doc: LegalDocType) => void;
  reasonMessage?: string | null;
}) {
  useScreenScroll('paywall');
  const [catalog, setCatalog] = useState<BillingCatalogState | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlanId>('biblenova');
  const [action, setAction] = useState<'purchase' | 'restore' | 'simulation' | 'manage' | null>(null);
  const [status, setStatus] = useState<string | null>(reasonMessage || null);
  const [error, setError] = useState<string | null>(null);
  const busy = action !== null;
  const environment = ENVIRONMENTS.find(e => e.id === 'candlelit_sanctuary') || ENVIRONMENTS[0];

  useEffect(() => {
    let active = true;
    void BillingService.loadCatalog().then(result => {
      if (active) {
        setCatalog(result);
        setSelectedPlan(result.defaultProductId);
      }
    }).catch(() => {
      if (active) {
        setCatalogFailed(true);
        setError('Couldn’t load plans. Check your connection and try again.');
      }
    });
    return () => { active = false; };
  }, [attempt]);

  const selected = catalog?.products.find(p => p.productId === selectedPlan);
  const testing = catalog?.testingAccessEnabled && !catalog.nativeBridgeAvailable;
  const web = catalog && !catalog.nativeBridgeAvailable && !testing;
  const loading = !catalog && !catalogFailed;
  const pending = user.entitlement.status === 'pending';
  const ready = selected && (testing || (selected.localizedPrice && catalog?.googlePlayConfigured));
  const monthly = catalog?.products.find(p => p.billingPeriod === 'monthly');
  const yearly = catalog?.products.find(p => p.billingPeriod === 'yearly');
  const savings = monthly?.priceMicros && yearly?.priceMicros &&
    monthly.priceCurrencyCode && monthly.priceCurrencyCode === yearly.priceCurrencyCode
    ? Math.floor(100 * (1 - yearly.priceMicros / (12 * monthly.priceMicros))) : 0;

  async function submit(kind: NonNullable<typeof action>, simulate?: SubscriptionStatus) {
    if (busy) return;
    setAction(kind);
    setError(null);
    setStatus(null);
    try {
      let updated: PublicUser;
      if (kind === 'manage') {
        await BillingService.openManageSubscriptions();
        return;
      } else if (kind === 'restore') {
        const result = await BillingService.restorePurchases();
        updated = result.user;
        if (!updated.entitlement.active) setStatus(result.message || 'No active subscription found.');
      } else if (simulate) {
        updated = await BillingService.simulateLifecycle(simulate, selectedPlan);
      } else {
        if (!ready || !selected) return;
        updated = await BillingService.purchasePlan(selectedPlan, testing, selected);
        if (!updated.entitlement.active) {
          setStatus('Your subscription isn’t active yet. Once payment completes, tap Restore purchases.');
        }
      }
      onUserUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t confirm your subscription. Try again.');
    } finally {
      setAction(null);
    }
  }

  const retry = () => {
    setCatalogFailed(false);
    setCatalog(null);
    setError(null);
    setStatus(null);
    setAttempt(n => n + 1);
  };
  const label = getPlanDisplayLabel(selectedPlan).toLowerCase();
  const trial = selected?.introOfferText?.toLowerCase().includes('free trial');
  const message = error || status || (pending
    ? 'Payment pending. Restore purchases once Google Play confirms payment.' : null);

  return (
    <div className="safe-sides relative min-h-dvh w-full overflow-x-clip">
      <BiblicalEnvironment
        environment={environment}
        animationsEnabled={!user.preferences.reducedMotion}
        reducedMotion={user.preferences.reducedMotion}
        fixedBackdrop
      />
      <div className="pt-safe pb-safe relative z-10 mx-auto flex min-h-dvh w-full max-w-[500px] flex-col px-3 sm:px-5">
        <TopBrandBar leftSlot={onCloseToApp && (
          <button type="button" aria-label="Back" disabled={busy} onClick={onCloseToApp}
            className="flex size-11 items-center justify-center rounded-full border border-white/50 bg-forest-900/80 text-white">
            <ArrowLeft size={20} />
          </button>
        )} />
        <div className="my-auto flex flex-col items-center pt-2">
          <MentorAvatar action="open_hand" size="medium" reducedMotion={user.preferences.reducedMotion}
            className="plan-mentor -mb-8" />
          <ParchmentSheet className="z-10 w-full px-4 pt-5 pb-2 sm:px-6">
            <h1 className="px-2 text-center font-serif text-[clamp(24px,6.9vw,32px)] font-bold leading-tight">
              {onCloseToApp ? 'Your subscription' : user.entitlement.status === 'none'
                ? 'Your plan is ready' : 'Continue your journey'}
            </h1>
            <ul className="mx-auto my-4 grid w-fit gap-2 text-[14px] leading-snug font-medium text-ink-800 sm:text-base">
              {BENEFITS.map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-center gap-2.5">
                  <Icon size={19} className="shrink-0 text-[#536431]" aria-hidden="true" />
                  {text}
                </li>
              ))}
            </ul>

            {pending ? (
              <button type="button" disabled={busy} onClick={() => void submit('restore')}
                className="btn-gold-gloss min-h-12 w-full rounded-full text-base font-bold">
                {busy ? 'Checking payment…' : 'Restore purchases'}
              </button>
            ) : web ? (
              <p className="rounded-2xl bg-parchment-50 p-4 text-center text-sm">
                Open Bible Voice on Android to subscribe through Google Play. Already subscribed? Restore your purchases below.
              </p>
            ) : (
              <>
                <fieldset className="grid gap-2" disabled={busy} aria-busy={loading}>
                  <legend className="sr-only">Choose your subscription</legend>
                  {loading && [1, 2].map(n => (
                    <div key={n} className="h-16 rounded-2xl bg-[#EEDFB8]" aria-hidden="true" />
                  ))}
                  {catalog?.products.map(product => {
                    const checked = selectedPlan === product.productId;
                    const unavailable = !testing && !product.localizedPrice;
                    const offer = product.introOfferText || (product.billingPeriod === 'yearly' && savings > 0
                      ? `Save ${savings}% vs monthly` : null);
                    return (
                      <label key={product.productId} className={`relative flex min-h-16 flex-wrap items-center justify-between gap-x-2 rounded-2xl border-2 px-3 py-2 focus-within:ring-2 focus-within:ring-forest-800 ${
                        checked && !unavailable ? 'border-[#657444] bg-[#F2F6E5]' : 'border-[#D9CCAC] bg-parchment-50'
                      } ${unavailable ? 'opacity-65' : 'cursor-pointer'}`}>
                        <input type="radio" name="plan" value={product.productId} checked={checked && !unavailable}
                          disabled={unavailable} onChange={() => setSelectedPlan(product.productId)} className="sr-only" />
                        <span className="flex items-center gap-2">
                          <span className={`grid size-5 place-items-center rounded-full border ${checked && !unavailable
                            ? 'border-forest-700 bg-forest-700 text-white' : 'border-[#A89D81]'}`}>
                            {checked && !unavailable && <Check size={14} strokeWidth={3} />}
                          </span>
                          <span className="text-base font-bold">
                            {getPlanDisplayLabel(product.productId)}
                            {offer && <span className="block text-xs font-bold text-[#46612D]">{offer}</span>}
                          </span>
                        </span>
                        <span className="ml-auto text-right">
                          {product.localizedPrice ? (
                            <>
                              <span className="block text-lg leading-tight font-bold tabular-nums">{product.localizedPrice}</span>
                              <span className="block text-xs text-ink-600">{product.billingPeriod === 'monthly' ? 'per month' : 'per year'}</span>
                            </>
                          ) : <span className="text-xs">{testing ? 'Testing access' : 'Unavailable'}</span>}
                        </span>
                      </label>
                    );
                  })}
                </fieldset>
                {catalog && !ready && (
                  <p className="mt-3 text-center text-sm text-ink-800">
                    {catalog.googlePlayConfigured ? 'Plans unavailable. Check your Google Play account and try again.' : 'Purchases are temporarily unavailable.'}
                  </p>
                )}
                <button type="button" disabled={busy || loading} onClick={() => {
                  if (onCloseToApp && catalog?.nativeBridgeAvailable) void submit('manage');
                  else if (ready) void submit('purchase');
                  else retry();
                }}
                  className="btn-gold-gloss mt-3 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full px-3 text-base font-bold disabled:opacity-70">
                  {loading ? 'Loading plans…' : onCloseToApp && catalog?.nativeBridgeAvailable
                    ? 'Manage in Google Play' : action === 'purchase' ? 'Confirming purchase…' : !ready ? 'Retry plans'
                    : testing ? 'Activate test plan' : trial ? 'Start free trial' : `Subscribe ${label}`}
                  {!busy && ready && <ArrowRight size={19} />}
                </button>
                {ready && !testing && !onCloseToApp && (
                  <p className="mt-2 text-center text-xs leading-relaxed text-ink-600">
                    {selected.introOfferText ? `${selected.introOfferText}, then ` : ''}
                    {selected.localizedPrice} {label}. Renews automatically. Cancel anytime in Google Play.
                  </p>
                )}
              </>
            )}

            {message && (
              <p role={error ? 'alert' : 'status'} className="mt-2 rounded-xl bg-parchment-50 px-3 py-2 text-center text-sm text-[#743F10]">
                {message}
              </p>
            )}
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-xs font-bold text-ink-600">
              {!pending && (
                <button type="button" disabled={busy} onClick={() => void submit('restore')} className="min-h-11 text-[#714309]">
                  {action === 'restore' ? 'Restoring…' : 'Restore purchases'}
                </button>
              )}
              <div className="flex gap-4">
                <button type="button" className="min-h-11 underline underline-offset-2" onClick={() => onOpenLegal('terms')}>Terms</button>
                <button type="button" className="min-h-11 underline underline-offset-2" onClick={() => onOpenLegal('privacy')}>Privacy</button>
              </div>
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
                      onClick={() => void submit('simulation', st)}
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
          {!onCloseToApp && (
            <button type="button" disabled={busy} onClick={onAccountData}
              className="mt-1 min-h-11 rounded-full bg-forest-950/75 px-5 text-xs font-semibold text-parchment-50">
              Account &amp; data
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
