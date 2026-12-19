import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PublicUser, SubscriptionPlanId, SubscriptionStatus } from '../../shared/types';
import { api } from './api';

export interface BillingQuerySpec {
  productId: SubscriptionPlanId;
  basePlanId: string;
  preferredOfferId: string | null;
}

export interface NativeProductQuote {
  productId: SubscriptionPlanId;
  localizedPrice: string;
  priceMicros?: number;
  priceCurrencyCode: string;
  introOfferText?: string | null;
}

export interface AndroidBillingBridge {
  queryProducts?: (
    products: Array<SubscriptionPlanId | BillingQuerySpec>
  ) => Promise<NativeProductQuote[]>;
  purchaseSubscription?: (
    productId: SubscriptionPlanId,
    options?: { basePlanId?: string; preferredOfferId?: string | null }
  ) => Promise<{ purchaseToken: string; productId: SubscriptionPlanId }>;
  restorePurchases?: () => Promise<
    Array<{ purchaseToken: string; productId: SubscriptionPlanId }>
  >;
  openManageSubscriptions?: () => Promise<void>;
}

interface NativePlayBillingPlugin {
  queryProducts(options: { items: BillingQuerySpec[] }): Promise<{
    products: NativeProductQuote[];
  }>;
  purchaseSubscription(options: {
    productId: string;
    basePlanId?: string;
    preferredOfferId?: string | null;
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

function getDefaultPlanMeta(productId: SubscriptionPlanId): {
  basePlanId: string;
  preferredOfferId: string | null;
} {
  if (productId === 'biblenovayearly') {
    return { basePlanId: 'yearlyoffer', preferredOfferId: null };
  }
  return { basePlanId: 'monthly', preferredOfferId: 'trial' };
}

function getActiveBillingBridge(): AndroidBillingBridge | undefined {
  if (typeof window !== 'undefined' && window.BibleNovaAndroidBilling) {
    return window.BibleNovaAndroidBilling;
  }
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return {
      queryProducts: async (products) => {
        const items: BillingQuerySpec[] = products.map((entry) =>
          typeof entry === 'string'
            ? { productId: entry, ...getDefaultPlanMeta(entry) }
            : entry
        );
        const res = await NativePlayBilling.queryProducts({ items });
        return res.products || [];
      },
      purchaseSubscription: async (productId, options) => {
        const defaults = getDefaultPlanMeta(productId);
        return NativePlayBilling.purchaseSubscription({
          productId,
          basePlanId: options?.basePlanId ?? defaults.basePlanId,
          preferredOfferId:
            options?.preferredOfferId !== undefined
              ? options.preferredOfferId
              : defaults.preferredOfferId,
        });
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
  basePlanId: string;
  preferredOfferId: string | null;
  title: string;
  billingPeriod: 'monthly' | 'yearly';
  recommended: boolean;
  localizedPrice: string | null;
  priceMicros?: number;
  priceCurrencyCode: string | null;
  introOfferText?: string | null;
  priceSource: 'google_play' | 'unavailable';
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
    let products: CatalogProductView[] = serverCatalog.products;

    if (bridge?.queryProducts) {
      try {
        const nativeProducts = await bridge.queryProducts(
          serverCatalog.products.map((p) => ({
            productId: p.productId,
            basePlanId: p.basePlanId,
            preferredOfferId: p.preferredOfferId,
          }))
        );
        products = serverCatalog.products.map((p) => {
          const match = nativeProducts.find((n) => n.productId === p.productId);
          if (!match) return p;
          return {
            ...p,
            localizedPrice: match.localizedPrice,
            priceMicros: match.priceMicros,
            priceCurrencyCode: match.priceCurrencyCode,
            introOfferText: match.introOfferText ?? null,
            priceSource: 'google_play',
          };
        });
      } catch {
        // Keep server catalog with unavailable price rather than inventing prices
      }
    }

    const available = products.filter(p => p.localizedPrice);
    return {
      ...serverCatalog,
      defaultProductId: available.find(p => p.productId === serverCatalog.defaultProductId)?.productId
        ?? available[0]?.productId ?? serverCatalog.defaultProductId,
      testingAccessEnabled: Boolean(serverCatalog.testingAccessEnabled),
      products,
      nativeBridgeAvailable: Boolean(bridge?.purchaseSubscription),
    };
  },

  async purchasePlan(
    productId: SubscriptionPlanId,
    testingAccessEnabled: boolean = false,
    options?: { basePlanId?: string; preferredOfferId?: string | null }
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
    const defaults = getDefaultPlanMeta(productId);
    const purchase = await bridge.purchaseSubscription(productId, {
      basePlanId: options?.basePlanId ?? defaults.basePlanId,
      preferredOfferId:
        options?.preferredOfferId !== undefined
          ? options.preferredOfferId
          : defaults.preferredOfferId,
    });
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
