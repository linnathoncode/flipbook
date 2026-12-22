package com.linnathoncode.flipbook;

import android.annotation.SuppressLint;
import android.app.Dialog;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.content.FileProvider;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The phone's version of "the CSFloat tab you're logged in to". The login lives in the WebView's
 * own cookie store; this class never reads it.
 *
 * login() shows csfloat.com so the user can sign in. run() executes one of sync's page functions
 * inside a hidden csfloat.com page and hands back what it returned.
 */
@CapacitorPlugin(name = "Csfloat")
public class CsfloatPlugin extends Plugin {

    private static final String ORIGIN = "https://csfloat.com";
    private static final long LOAD_TIMEOUT_MS = 45_000;
    private static final long RUN_TIMEOUT_MS = 5 * 60_000;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, PluginCall> running = new HashMap<>();
    private final List<PluginCall> waitingForPage = new ArrayList<>();
    private WebView page;
    private boolean pageReady;
    private int nextId = 1;

    @SuppressLint("SetJavaScriptEnabled")
    private WebView newWebView() {
        WebView view = new WebView(getContext());
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptCookie(true);
        return view;
    }

    @PluginMethod
    public void login(PluginCall call) {
        main.post(() -> {
            Dialog dialog = new Dialog(getActivity(), android.R.style.Theme_Material_Light_NoActionBar);

            LinearLayout column = new LinearLayout(getContext());
            column.setOrientation(LinearLayout.VERTICAL);
            column.setBackgroundColor(Color.WHITE);
            ViewCompat.setOnApplyWindowInsetsListener(column, (view, insets) -> {
                androidx.core.graphics.Insets bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });

            LinearLayout header = new LinearLayout(getContext());
            header.setGravity(Gravity.CENTER_VERTICAL);
            TextView host = new TextView(getContext());
            host.setTextColor(Color.BLACK);
            host.setPadding(32, 0, 0, 0);
            Button done = new Button(getContext());
            done.setText("Done");
            done.setOnClickListener(v -> dialog.dismiss());
            header.addView(host, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
            header.addView(done);

            WebView view = newWebView();
            view.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                    // Only secure pages; anything else (steam:// and friends) is ignored.
                    return !"https".equals(request.getUrl().getScheme());
                }

                @Override
                public void doUpdateVisitedHistory(WebView v, String url, boolean isReload) {
                    // Always show whose page is asking for a password.
                    host.setText(Uri.parse(url).getHost());
                }
            });

            column.addView(header);
            column.addView(view, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
            dialog.setContentView(column);
            dialog.setOnKeyListener((d, keyCode, event) -> {
                if (keyCode == android.view.KeyEvent.KEYCODE_BACK && event.getAction() == android.view.KeyEvent.ACTION_UP && view.canGoBack()) {
                    view.goBack();
                    return true;
                }
                return false;
            });
            dialog.setOnDismissListener(d -> {
                CookieManager.getInstance().flush();
                view.destroy();
                dropPage(); // Reload the hidden page so it sees the new login.
                call.resolve();
            });
            view.loadUrl(ORIGIN);
            dialog.show();
        });
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        main.post(() -> {
            dropPage();
            CookieManager.getInstance().removeAllCookies(done -> {
                CookieManager.getInstance().flush();
                call.resolve();
            });
        });
    }

    /** A WebView can't download, so an export is handed to Android's share sheet instead. */
    @PluginMethod
    public void share(PluginCall call) {
        String name = call.getString("name");
        String data = call.getString("data");
        if (name == null || data == null) {
            call.reject("Nothing to share.");
            return;
        }
        try {
            File file = new File(getContext().getCacheDir(), new File(name).getName());
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType(name.endsWith(".json") ? "application/json" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(send, "Export flipbook"));
            call.resolve();
        } catch (Exception e) {
            call.reject("Export failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void run(PluginCall call) {
        if (call.getString("func") == null || call.getString("args") == null) {
            call.reject("Nothing to run.");
            return;
        }
        main.post(() -> {
            if (pageReady) {
                evaluate(call);
                return;
            }
            waitingForPage.add(call);
            if (page == null) loadPage();
        });
    }

    private void loadPage() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            failWaiting("Update Android System WebView to sync.");
            return;
        }
        WebView view = newWebView();
        page = view;
        // Only pages on csfloat.com can see this channel.
        WebViewCompat.addWebMessageListener(view, "flipbookBridge", Collections.singleton(ORIGIN),
            (v, message, sourceOrigin, isMainFrame, reply) -> {
                if (v != page || !isMainFrame || message.getData() == null) return;
                try {
                    JSONObject answer = new JSONObject(message.getData());
                    PluginCall call = running.remove(answer.getString("id"));
                    if (call == null) return;
                    JSObject result = new JSObject();
                    result.put("json", answer.getString("json"));
                    call.resolve(result);
                } catch (JSONException ignored) {
                    // Not one of ours.
                }
            });
        view.setWebViewClient(new WebViewClient() {
            private boolean failed;

            @Override
            public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) fail("Could not reach CSFloat. Check your connection.");
            }

            @Override
            public void onReceivedHttpError(WebView v, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) fail("CSFloat returned HTTP " + response.getStatusCode() + " to the app.");
            }

            private void fail(String why) {
                if (v() != page) return;
                failed = true;
                failWaiting(why);
                dropPage();
            }

            private WebView v() {
                return view;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                if (v != page || failed || pageReady) return;
                pageReady = true;
                List<PluginCall> ready = new ArrayList<>(waitingForPage);
                waitingForPage.clear();
                for (PluginCall call : ready) evaluate(call);
            }
        });
        view.loadUrl(ORIGIN);
        main.postDelayed(() -> {
            if (view == page && !pageReady) {
                failWaiting("CSFloat took too long to load.");
                dropPage();
            }
        }, LOAD_TIMEOUT_MS);
    }

    private void evaluate(PluginCall call) {
        String id = String.valueOf(nextId++);
        running.put(id, call);
        // func is one of the app's own bundled functions; args is JSON.
        String script = "(async () => { let out; try { out = { value: await (" + call.getString("func") + ")(..."
            + call.getString("args") + ") }; } catch (e) { out = { error: String((e && e.message) || e) }; }"
            + " flipbookBridge.postMessage(JSON.stringify({ id: '" + id + "', json: JSON.stringify(out) })); })();";
        page.evaluateJavascript(script, null);
        main.postDelayed(() -> {
            PluginCall stuck = running.remove(id);
            if (stuck != null) stuck.reject("CSFloat did not answer in time.");
        }, RUN_TIMEOUT_MS);
    }

    private void failWaiting(String why) {
        for (PluginCall call : waitingForPage) call.reject(why);
        waitingForPage.clear();
    }

    private void dropPage() {
        for (PluginCall call : running.values()) call.reject("The CSFloat page was closed.");
        running.clear();
        pageReady = false;
        if (page != null) page.destroy();
        page = null;
    }
}
