package com.biblenovacompanion.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

@CapacitorPlugin(name = "PlayBilling")
public class PlayBillingPlugin extends Plugin implements PurchasesUpdatedListener {

    private static final String PLAY_LICENSE_KEY =
        "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA4GuHwU/6yqf9XryIVgI4lDo9vaIa/gffsxGASJIzt0gDhk9PC9tj4Gs6cLA3iahLSGi6rPVdNNwi558+Grt3K9pFY30Wc5maW4qHAEflYQUJu/YOP8FbvDMmLgjHgw1ckbn2PZIQxbi+LJiCn92q1s0ynBYrbeMPsRxBtFNWFQLZpXgVlnXpAXXGw0YDuweHCYy3nkbT3qaVs12ClDfcHw2FQ+3cL34yV5emuB4UievDs1V/Vg6eOWrHYRqBSdk6X+n2ndFjn/xbUfYNvTy/Sg72bkj8lu3d13c5IxWvOLGKsDTH2i23F9wt4dj0JgVtdYqCQ3H4HWK8g7ytF08a0QIDAQAB";

    private boolean isVerifiedPurchase(Purchase purchase) {
        String signature = purchase.getSignature();
        if (signature == null || signature.isEmpty()
                || !getContext().getPackageName().equals(purchase.getPackageName())) return false;
        try {
            X509EncodedKeySpec key = new X509EncodedKeySpec(Base64.decode(PLAY_LICENSE_KEY, Base64.DEFAULT));
            Signature verifier = Signature.getInstance("SHA1withRSA");
            verifier.initVerify(KeyFactory.getInstance("RSA").generatePublic(key));
            verifier.update(purchase.getOriginalJson().getBytes(StandardCharsets.UTF_8));
            return verifier.verify(Base64.decode(signature, Base64.DEFAULT));
        } catch (GeneralSecurityException | IllegalArgumentException invalid) {
            return false;
        }
    }

    private BillingClient billingClient;
    private PluginCall pendingPurchaseCall;
    private String pendingProductId;

    @Override
    public void load() {
        ensureBillingClient();
    }

    @Override
    protected void handleOnDestroy() {
        if (billingClient != null) {
            billingClient.endConnection();
            billingClient = null;
        }
        super.handleOnDestroy();
    }

    private synchronized void ensureBillingClient() {
        if (billingClient == null) {
            billingClient = BillingClient.newBuilder(getContext())
                .setListener(this)
                .enablePendingPurchases(
                    PendingPurchasesParams.newBuilder()
                        .enableOneTimeProducts()
                        .enablePrepaidPlans()
                        .build()
                )
                .build();
        }
    }

    private void withConnectedBilling(PluginCall call, Runnable onReady) {
        ensureBillingClient();
        if (billingClient.isReady()) {
            onReady.run();
            return;
        }
        billingClient.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(@NonNull BillingResult billingResult) {
                if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                    onReady.run();
                } else {
                    call.reject("Google Play Billing unavailable: " + billingResult.getDebugMessage());
                }
            }

            @Override
            public void onBillingServiceDisconnected() {
                // Next request will reconnect cleanly via startConnection
            }
        });
    }

    // Only quote a recurring plan or a free trial followed by that plan.
    @Nullable
    private static JSObject quote(ProductDetails pd, ProductDetails.SubscriptionOfferDetails offer) {
        List<ProductDetails.PricingPhase> phases = offer.getPricingPhases().getPricingPhaseList();
        if (phases.isEmpty() || phases.size() > 2) return null;
        ProductDetails.PricingPhase renewal = phases.get(phases.size() - 1);
        if (renewal.getRecurrenceMode() != ProductDetails.RecurrenceMode.INFINITE_RECURRING
            || renewal.getPriceAmountMicros() <= 0) return null;

        JSObject item = new JSObject();
        item.put("productId", pd.getProductId());
        item.put("basePlanId", offer.getBasePlanId());
        if (offer.getOfferId() != null) item.put("offerId", offer.getOfferId());
        item.put("billingPeriod", renewal.getBillingPeriod());
        item.put("localizedPrice", renewal.getFormattedPrice());
        item.put("priceMicros", renewal.getPriceAmountMicros());
        item.put("priceCurrencyCode", renewal.getPriceCurrencyCode());
        if (phases.size() == 2) {
            ProductDetails.PricingPhase intro = phases.get(0);
            if (intro.getPriceAmountMicros() != 0 || intro.getBillingCycleCount() < 1) return null;
            item.put("trialPeriod", intro.getBillingPeriod());
            item.put("trialCycles", intro.getBillingCycleCount());
        }
        return item;
    }

    @PluginMethod
    public void queryProducts(PluginCall call) {
        List<QueryProductDetailsParams.Product> productList = new ArrayList<>();
        JSArray ids = call.getArray("productIds");
        if (ids != null) {
            for (int i = 0; i < ids.length(); i++) {
                String id = ids.optString(i, "").trim();
                if (id.isEmpty()) continue;
                productList.add(QueryProductDetailsParams.Product.newBuilder()
                    .setProductId(id)
                    .setProductType(BillingClient.ProductType.SUBS)
                    .build());
            }
        }

        if (productList.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("products", new JSArray());
            call.resolve(ret);
            return;
        }

        withConnectedBilling(call, () -> {
            QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
                .setProductList(productList)
                .build();

            billingClient.queryProductDetailsAsync(params, (billingResult, detailsList) -> {
                if (billingResult.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                    call.reject("Unable to query Play Store products: " + billingResult.getDebugMessage());
                    return;
                }

                JSArray out = new JSArray();
                if (detailsList != null) {
                    for (ProductDetails pd : detailsList) {
                        if (pd.getSubscriptionOfferDetails() == null) continue;
                        for (ProductDetails.SubscriptionOfferDetails offer : pd.getSubscriptionOfferDetails()) {
                            JSObject item = quote(pd, offer);
                            if (item == null) continue;
                            item.put("quoteKey", item.toString());
                            out.put(item);
                        }
                    }
                }

                JSObject ret = new JSObject();
                ret.put("products", out);
                call.resolve(ret);
            });
        });
    }

    @PluginMethod
    public void purchaseSubscription(PluginCall call) {
        String rawProductId = call.getString("productId");
        if (rawProductId == null || rawProductId.trim().isEmpty()) {
            call.reject("A valid subscription productId is required.");
            return;
        }
        String productId = rawProductId.trim();
        String quoteKey = call.getString("quoteKey");
        if (quoteKey == null || quoteKey.isEmpty()) {
            call.reject("Reload plans before purchasing.", "OFFER_CHANGED");
            return;
        }

        if (pendingPurchaseCall != null) {
            call.reject("Another Google Play purchase is already in progress.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Android activity unavailable for Google Play Billing.");
            return;
        }

        withConnectedBilling(call, () -> {
            QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
                .setProductList(
                    Collections.singletonList(
                        QueryProductDetailsParams.Product.newBuilder()
                            .setProductId(productId)
                            .setProductType(BillingClient.ProductType.SUBS)
                            .build()
                    )
                )
                .build();

            billingClient.queryProductDetailsAsync(params, (billingResult, detailsList) -> {
                if (billingResult.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                    call.reject("Unable to load Google Play subscription: " + billingResult.getDebugMessage());
                    return;
                }
                if (detailsList == null || detailsList.isEmpty()) {
                    call.reject("Subscription product '" + productId + "' is not yet configured in Google Play Console.");
                    return;
                }

                ProductDetails pd = detailsList.get(0);
                ProductDetails.SubscriptionOfferDetails selectedOffer = null;
                if (pd.getSubscriptionOfferDetails() != null) {
                    for (ProductDetails.SubscriptionOfferDetails offer : pd.getSubscriptionOfferDetails()) {
                        JSObject current = quote(pd, offer);
                        if (current != null && quoteKey.equals(current.toString())) {
                            selectedOffer = offer;
                            break;
                        }
                    }
                }
                if (selectedOffer == null) {
                    call.reject("The offer changed. Please review the updated plans.", "OFFER_CHANGED");
                    return;
                }
                String offerToken = selectedOffer.getOfferToken();
                BillingFlowParams.ProductDetailsParams pdParams = BillingFlowParams.ProductDetailsParams.newBuilder()
                    .setProductDetails(pd)
                    .setOfferToken(offerToken)
                    .build();

                BillingFlowParams flowParams = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(Collections.singletonList(pdParams))
                    .build();

                pendingPurchaseCall = call;
                pendingProductId = productId;

                activity.runOnUiThread(() -> {
                    BillingResult launchResult = billingClient.launchBillingFlow(activity, flowParams);
                    if (launchResult.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                        PluginCall failedCall = pendingPurchaseCall;
                        pendingPurchaseCall = null;
                        pendingProductId = null;
                        if (failedCall != null) {
                            failedCall.reject("Unable to open Google Play Billing sheet: " + launchResult.getDebugMessage());
                        }
                    }
                });
            });
        });
    }

    @Override
    public void onPurchasesUpdated(@NonNull BillingResult billingResult, @Nullable List<Purchase> purchases) {
        PluginCall activeCall = pendingPurchaseCall;
        String fallbackProductId = pendingProductId;
        pendingPurchaseCall = null;
        pendingProductId = null;

        if (activeCall == null) {
            return;
        }

        int code = billingResult.getResponseCode();
        if (code == BillingClient.BillingResponseCode.USER_CANCELED) {
            activeCall.reject("Purchase was canceled.");
            return;
        }
        if (code != BillingClient.BillingResponseCode.OK || purchases == null || purchases.isEmpty()) {
            activeCall.reject("Google Play Billing failed: " + billingResult.getDebugMessage());
            return;
        }

        Purchase target = purchases.get(0);
        if (target.getPurchaseState() == Purchase.PurchaseState.PENDING) {
            activeCall.reject("Your purchase is pending confirmation in Google Play.");
            return;
        }

        if (target.getPurchaseState() != Purchase.PurchaseState.PURCHASED || !isVerifiedPurchase(target)) {
            activeCall.reject("Google Play purchase verification failed.");
            return;
        }

        String resolvedProductId = !target.getProducts().isEmpty()
            ? target.getProducts().get(0)
            : (fallbackProductId != null ? fallbackProductId : "biblenova");
        String purchaseToken = target.getPurchaseToken();

        Runnable resolveSuccess = () -> {
            JSObject ret = new JSObject();
            ret.put("purchaseToken", purchaseToken);
            ret.put("productId", resolvedProductId);
            activeCall.resolve(ret);
        };

        if (!target.isAcknowledged()) {
            AcknowledgePurchaseParams ackParams = AcknowledgePurchaseParams.newBuilder()
                .setPurchaseToken(purchaseToken)
                .build();
            billingClient.acknowledgePurchase(ackParams, ackResult -> resolveSuccess.run());
        } else {
            resolveSuccess.run();
        }
    }

    @PluginMethod
    public void restorePurchases(PluginCall call) {
        withConnectedBilling(call, () -> {
            QueryPurchasesParams params = QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.SUBS)
                .build();

            billingClient.queryPurchasesAsync(params, (billingResult, purchases) -> {
                if (billingResult.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                    call.reject("Unable to restore Google Play purchases: " + billingResult.getDebugMessage());
                    return;
                }

                JSArray items = new JSArray();
                if (purchases != null) {
                    for (Purchase p : purchases) {
                        if (p.getPurchaseState() != Purchase.PurchaseState.PURCHASED) continue;
                        if (!isVerifiedPurchase(p)) {
                            call.reject("Google Play could not verify the restored purchase.");
                            return;
                        }
                        String pid = !p.getProducts().isEmpty()
                            ? p.getProducts().get(0)
                            : "biblenova";
                        JSObject item = new JSObject();
                        item.put("purchaseToken", p.getPurchaseToken());
                        item.put("productId", pid);
                        items.put(item);
                    }
                }

                JSObject ret = new JSObject();
                ret.put("items", items);
                call.resolve(ret);
            });
        });
    }

    @PluginMethod
    public void openManageSubscriptions(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Android activity unavailable.");
            return;
        }
        String pkg = activity.getPackageName();
        Intent intent = new Intent(
            Intent.ACTION_VIEW,
            Uri.parse("https://play.google.com/store/account/subscriptions?package=" + Uri.encode(pkg))
        );
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            activity.startActivity(intent);
            call.resolve();
        } catch (Exception err) {
            call.reject("Unable to open Google Play subscription settings.");
        }
    }
}
