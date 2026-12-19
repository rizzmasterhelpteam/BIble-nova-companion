import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PublicUser, SubscriptionPlanId, SubscriptionStatus } from '../../shared/types';
import { api } from './api';

export interface NativeProductQuote {
  productId: SubscriptionPlanId;
  basePlanId: string;
  offerId?: string;
  quoteKey: string;
  billingPeriod: string;
  localizedPrice: string;
  trialPeriod?: string;
  trialCycles?: number;
}

export interface AndroidBillingBridge {
  queryProducts?: (
    products: SubscriptionPlanId[]
  ) => Promise<NativeProductQuote[]>;
  purchaseSubscription?: (
    productId: SubscriptionPlanId,
    options?: { quoteKey?: string }
  ) => Promise<{ purchaseToken: string; productId: SubscriptionPlanId }>;
  restorePurchases?: () => Promise<
    Array<{ purchaseToken: string; productId: SubscriptionPlanId }>
  >;
  openManageSubscriptions?: () => Promise<void>;
}

interface NativePlayBillingPlugin {
  queryProducts(options: { productIds: SubscriptionPlanId[] }): Promise<{
    products: NativeProductQuote[];
  }>;
  purchaseSubscription(options: {
    productId: string;
    quoteKey: string;
  }): Promise<{
    purchaseToken: string;
    productId: SubscriptionPlanId;
  }>;
  restorePurchases(): Promise<{
    items: Array<{ purchaseToken: string; productId: SubscriptionPlanId }>;
  }>;
  openManageSubscriptions(): Promise<void>;
}

const NativePlayBilling = registerPlugin<NativePlayBillingPlugin>('PlayBilling');

function trialLabel(period: string, cycles: number): string | undefined {
  const match = /^P([1-9][0-9]*)([DWMY])$/.exec(period);
  if (!match || !Number.isSafeInteger(cycles) || cycles < 1) return;
  const units: Record<string, string> = { D: 'day', W: 'week', M: 'month', Y: 'year' };
  return `${Number(match[1]) * cycles}-${units[match[2]]} free trial`;
}

function getActiveBillingBridge(): AndroidBillingBridge | undefined {
  if (typeof window !== 'undefined' && window.BibleNovaAndroidBilling) {
    return window.BibleNovaAndroidBilling;
  }
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return {
      queryProducts: async (productIds) => {
        const res = await NativePlayBilling.queryProducts({ productIds });
        return res.products || [];
      },
      purchaseSubscription: async (productId, options) => {
        if (!options?.quoteKey) throw new Error('Reload plans before purchasing.');
        return NativePlayBilling.purchaseSubscription({ productId, quoteKey: options.quoteKey });
      },
      restorePurchases: async () => {
        const res = await NativePlayBilling.restorePurchases();
        return res.items || [];
      },
      openManageSubscriptions: async () => {
        await NativePlayBilling.openManageSubscriptions();
      },
    };
  }
  return undefined;
}

declare global {
  interface Window {
    BibleNovaAndroidBilling?: AndroidBillingBridge;
  }
}

export interface CatalogProductView {
  productId: SubscriptionPlanId;
  quoteKey?: string;
  billingPeriod?: 'monthly' | 'weekly';
  localizedPrice: string | null;
  introOfferText?: string;
}

export interface BillingCatalogState {
  products: CatalogProductView[];
  defaultProductId: SubscriptionPlanId;
  googlePlayConfigured: boolean;
  devSimulatorEnabled: boolean;
  testingAccessEnabled: boolean;
  nativeBridgeAvailable: boolean;
}

export const BillingService = {
  async loadCatalog(): Promise<BillingCatalogState> {
    const serverCatalog = await api.getBillingCatalog();
    const bridge = getActiveBillingBridge();
    const plans = serverCatalog.products.filter(p => p.productId === 'biblenova' || p.productId === 'weekly');
    const products: CatalogProductView[] = [];
    if (bridge?.queryProducts) {
      const quotes = await bridge.queryProducts(plans.map(p => p.productId));
      for (const plan of plans) {
        let best: CatalogProductView | undefined;
        for (const quote of quotes) {
          if (quote.productId !== plan.productId || quote.basePlanId !== plan.basePlanId ||
              !quote.quoteKey || !quote.localizedPrice) continue;
          if (plan.allowedOfferIds && !plan.allowedOfferIds.includes(quote.offerId || '__NONE__')) continue;
          const billingPeriod = quote.billingPeriod === 'P1W' ? 'weekly'
            : quote.billingPeriod === 'P1M' ? 'monthly' : undefined;
          // A misconfigured weekly SKU must never sell a monthly renewal.
          if (!billingPeriod || (billingPeriod === 'weekly') !== (plan.productId === 'weekly')) continue;
          const introOfferText = quote.trialPeriod
            ? trialLabel(quote.trialPeriod, quote.trialCycles ?? 0) : undefined;
          if (quote.trialPeriod && !introOfferText) continue;
          if (best && !introOfferText) continue;
          best = { productId: plan.productId, billingPeriod, introOfferText,
            localizedPrice: quote.localizedPrice, quoteKey: quote.quoteKey };
          if (introOfferText) break;
        }
        if (best) products.push(best);
      }
    } else if (serverCatalog.testingAccessEnabled) {
      for (const plan of plans) products.push({ productId: plan.productId, localizedPrice: null });
    }

    return {
      ...serverCatalog,
      defaultProductId: products.find(p => p.productId === serverCatalog.defaultProductId)?.productId
        ?? products[0]?.productId ?? serverCatalog.defaultProductId,
      testingAccessEnabled: Boolean(serverCatalog.testingAccessEnabled),
      products,
      nativeBridgeAvailable: Boolean(bridge?.purchaseSubscription),
    };
  },

  async purchasePlan(
    productId: SubscriptionPlanId,
    testingAccessEnabled: boolean = false,
    options?: { quoteKey?: string }
  ): Promise<PublicUser> {
    const bridge = getActiveBillingBridge();
    if (!bridge?.purchaseSubscription) {
      if (testingAccessEnabled) {
        const activated = await api.activateTestingPass(productId);
        return activated.user;
      }
      throw new Error(
        'Google Play Billing is available inside the Bible Voice Android app. Please open the app from Google Play to subscribe.'
      );
    }
    if (!options?.quoteKey) throw new Error('Reload plans before purchasing.');
    const purchase = await bridge.purchaseSubscription(productId, { quoteKey: options.quoteKey });
    const verified = await api.verifyGooglePlay(purchase.productId, purchase.purchaseToken);
    return verified.user;
  },

  async restorePurchases(): Promise<{ restored: boolean; user: PublicUser; message?: string }> {
    const bridge = getActiveBillingBridge();
    if (bridge?.restorePurchases) {
      const items = await bridge.restorePurchases();
      if (items.length > 0) {
        return api.restorePurchases(items[0]);
      }
    }
    return api.restorePurchases();
  },

  async openManageSubscriptions(): Promise<void> {
    const bridge = getActiveBillingBridge();
    if (bridge?.openManageSubscriptions) {
      await bridge.openManageSubscriptions();
    }
  },

  async simulateLifecycle(
    status: SubscriptionStatus,
    planId: SubscriptionPlanId = 'biblenova'
  ): Promise<PublicUser> {
    const res = await api.simulateSubscription(status, planId);
    return res.user;
  },

  getManageSubscriptionMessage(): string {
    return 'Subscriptions are billed and managed through Google Play (Play Store > Payments & subscriptions > Subscriptions).';
  },
};
