package com.linnathoncode.flipbook;

import android.Manifest;
import android.annotation.SuppressLint;
import android.annotation.TargetApi;
import android.app.Dialog;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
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
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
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
@CapacitorPlugin(
    name = "Csfloat",
    permissions = @Permission(alias = CsfloatPlugin.OLD_STORAGE, strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE })
)
public class CsfloatPlugin extends Plugin {

    private static final String ORIGIN = "https://csfloat.com";
    /** Only asked for on Android 9 and older; newer versions let an app add to Download without it. */
    static final String OLD_STORAGE = "oldStorage";
    /** Inside the phone's Download folder, which survives uninstalling the app. */
    private static final String BACKUP_FOLDER = "flipbook backups";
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

    /** Writes an automatic backup and answers with what removeBackup needs to find it again. */
    @PluginMethod
    public void saveBackup(PluginCall call) {
        if (call.getString("name") == null || call.getString("text") == null) {
            call.reject("Nothing to back up.");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState(OLD_STORAGE) != PermissionState.GRANTED) {
            requestPermissionForAlias(OLD_STORAGE, call, "saveBackupIfAllowed");
            return;
        }
        writeBackup(call);
    }

    @PermissionCallback
    private void saveBackupIfAllowed(PluginCall call) {
        if (getPermissionState(OLD_STORAGE) == PermissionState.GRANTED) writeBackup(call);
        else call.reject("Allow flipbook to use storage in Android's settings.");
    }

    private void writeBackup(PluginCall call) {
        String name = new File(call.getString("name")).getName();
        byte[] text = call.getString("text").getBytes(StandardCharsets.UTF_8);
        try {
            call.resolve(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? addToDownloads(name, text) : writeToDownloads(name, text));
        } catch (Exception e) {
            call.reject("Android could not save the file: " + e.getMessage());
        }
    }

    @TargetApi(Build.VERSION_CODES.Q)
    private JSObject addToDownloads(String name, byte[] text) throws IOException {
        ContentResolver files = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + BACKUP_FOLDER);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("no room in Download");
        try {
            try (OutputStream out = files.openOutputStream(uri)) {
                if (out == null) throw new IOException("the file would not open");
                out.write(text);
            }
            // Pending files are hidden, so a half-written one is never mistaken for a backup.
            ContentValues finished = new ContentValues();
            finished.put(MediaStore.MediaColumns.IS_PENDING, 0);
            files.update(uri, finished, null, null);
            String saved = nameOf(uri);
            if (saved == null) throw new IOException("the file is not there");
            return backupFile(uri.toString(), saved);
        } catch (IOException | RuntimeException e) {
            files.delete(uri, null, null);
            throw e;
        }
    }

    /** Android adds "(1)" to a name that is taken. */
    private String nameOf(Uri uri) {
        String[] columns = { MediaStore.MediaColumns.DISPLAY_NAME };
        try (Cursor row = getContext().getContentResolver().query(uri, columns, null, null, null)) {
            return row != null && row.moveToFirst() ? row.getString(0) : null;
        }
    }

    private static File oldBackupFolder() {
        return new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), BACKUP_FOLDER);
    }

    private JSObject writeToDownloads(String name, byte[] text) throws IOException {
        File folder = oldBackupFolder();
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("Download is not available");
        File file = new File(folder, name);
        // Never over an existing file, whoever wrote it.
        if (!file.createNewFile()) throw new IOException(name + " already exists");
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(text);
        } catch (IOException e) {
            file.delete();
            throw e;
        }
        return backupFile(Uri.fromFile(file).toString(), name);
    }

    private static JSObject backupFile(String ref, String name) {
        JSObject file = new JSObject();
        file.put("ref", ref);
        file.put("name", name);
        return file;
    }

    /** Deletes a file saveBackup wrote. The name has to match too, in case Android gave its number to another file. */
    @PluginMethod
    public void removeBackup(PluginCall call) {
        String ref = call.getString("ref");
        String name = call.getString("name");
        if (ref == null || name == null) {
            call.reject("No file to remove.");
            return;
        }
        try {
            Uri uri = Uri.parse(ref);
            if ("file".equals(uri.getScheme())) {
                File file = new File(oldBackupFolder(), new File(name).getName());
                if (Uri.fromFile(file).equals(uri) && file.exists() && !file.delete()) throw new IOException("still there");
            } else if (ref.startsWith(MediaStore.Downloads.EXTERNAL_CONTENT_URI + "/") && name.equals(nameOf(uri))) {
                getContext().getContentResolver().delete(uri, null, null);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Android could not remove the file: " + e.getMessage());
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
