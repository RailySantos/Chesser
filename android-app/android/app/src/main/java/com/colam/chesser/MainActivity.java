package com.colam.chesser;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String LIVE_HOST = "chesser-73ib.onrender.com";
    private String pendingAuthHash = null;
    private StartupIntroView introView = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        configureSystemBars();
        configureWebView();
        configureBackNavigation();
        attachStartupIntro();
        handleAuthIntent(getIntent());
    }

    private void attachStartupIntro() {
        ViewGroup root = findViewById(android.R.id.content);
        if (root == null) return;
        introView = new StartupIntroView(this, () -> {
            if (introView != null) {
                ViewGroup parent = (ViewGroup) introView.getParent();
                if (parent != null) {
                    parent.removeView(introView);
                }
                introView = null;
            }
        });
        root.addView(
            introView,
            new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );
        introView.startIntro();
    }

    private void configureSystemBars() {
        Window window = getWindow();
        if (window == null) return;
        int walnutDark = Color.parseColor("#24160E");
        int walnutBar = Color.parseColor("#3A2416");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            window.setStatusBarColor(walnutBar);
            window.setNavigationBarColor(walnutDark);
        }
        WindowInsetsControllerCompat insets =
            new WindowInsetsControllerCompat(window, window.getDecorView());
        insets.setAppearanceLightStatusBars(false);
        insets.setAppearanceLightNavigationBars(false);
    }

    private void configureWebView() {
        if (bridge == null) return;
        WebView webView = bridge.getWebView();
        if (webView == null) return;

        webView.setBackgroundColor(Color.parseColor("#3A2416"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        WebSettings settings = webView.getSettings();
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        webView.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request != null ? request.getUrl() : null;
                if (uri == null) return false;
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
                String path = uri.getPath() != null ? uri.getPath() : "";

                // Launch Google OAuth inside Android Chrome Custom Tabs (avoids WebView OAuth block)
                if (LIVE_HOST.equals(host) && path.startsWith("/api/auth/google")) {
                    Uri authUri = uri;
                    if (uri.getQueryParameter("platform") == null) {
                        authUri = uri.buildUpon().appendQueryParameter("platform", "android").build();
                    }
                    openCustomTab(authUri);
                    return true;
                }

                // External links (mailto:, privacy/terms external targets, Google accounts) open in system browser
                if ("mailto".equals(scheme) || (!LIVE_HOST.equals(host) && ("http".equals(scheme) || "https".equals(scheme)))) {
                    openExternalUri(uri);
                    return true;
                }

                return super.shouldOverrideUrlLoading(view, request);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (introView != null) {
                    introView.notifyPageReady();
                }
                deliverPendingAuthHash();
            }
        });
    }

    private void configureBackNavigation() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = bridge != null ? bridge.getWebView() : null;
                if (webView == null) {
                    finish();
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return !!(window.__chesserAndroidBack && window.__chesserAndroidBack());}catch(e){return false;}})()",
                    value -> {
                        if ("true".equals(value)) {
                            return;
                        }
                        if (webView.canGoBack()) {
                            webView.goBack();
                        } else {
                            moveTaskToBack(true);
                        }
                    }
                );
            }
        });
    }

    private void openCustomTab(Uri uri) {
        try {
            CustomTabColorSchemeParams colors = new CustomTabColorSchemeParams.Builder()
                .setToolbarColor(Color.parseColor("#3A2416"))
                .setNavigationBarColor(Color.parseColor("#24160E"))
                .build();
            CustomTabsIntent customTabsIntent = new CustomTabsIntent.Builder()
                .setDefaultColorSchemeParams(colors)
                .setShowTitle(true)
                .build();
            customTabsIntent.launchUrl(this, uri);
        } catch (ActivityNotFoundException ex) {
            openExternalUri(uri);
        }
    }

    private void openExternalUri(Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            startActivity(intent);
        } catch (ActivityNotFoundException ignored) {
            // No handler available on device
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleAuthIntent(intent);
    }

    private void handleAuthIntent(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data == null) return;
        if ("chesser".equalsIgnoreCase(data.getScheme()) && "auth".equalsIgnoreCase(data.getHost())) {
            String frag = data.getFragment();
            if (frag != null && !frag.isEmpty()) {
                pendingAuthHash = frag;
                deliverPendingAuthHash();
            }
        }
    }

    private void deliverPendingAuthHash() {
        if (pendingAuthHash == null || bridge == null) return;
        WebView webView = bridge.getWebView();
        if (webView == null) return;
        final String hashPayload = pendingAuthHash;
        pendingAuthHash = null;
        final String js = "(function(h){if(window.__chesserApplyAuthHash){window.__chesserApplyAuthHash(h);}else{window.location.hash=h;window.location.reload();}})("
            + JSONObject.quote(hashPayload)
            + ");";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    @Override
    public void onPause() {
        if (introView != null) {
            introView.onHostPause();
        }
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView != null) {
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView != null) {
            webView.onResume();
        }
        deliverPendingAuthHash();
    }
}
