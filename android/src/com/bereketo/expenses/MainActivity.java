package com.bereketo.expenses;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.provider.Telephony;
import android.util.AtomicFile;
import android.util.Log;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedDispatcher;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Shows the bundled web screens and gives them the payment messages. */
public class MainActivity extends Activity {
    private static final String ORIGIN = "https://app.local/";
    /** The only senders ever read. LIKE without wildcards is a case-insensitive match. */
    private static final String[] SENDERS = {"127", "telebirr", "CBE"};
    private static final Map<String, String> TYPES =
            Map.of("html", "text/html", "js", "text/javascript", "css", "text/css");

    private WebView web;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.page));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebViewClient(new Screens());
        web.addJavascriptInterface(new Phone(), "Phone");

        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.addView(web);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets i = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsets.CONSUMED;
        });
        setContentView(root);

        getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                () -> web.evaluateJavascript("window.closeSheet ? closeSheet() : false", closed -> {
                    if (!"true".equals(closed)) finish();
                }));
        web.loadUrl(ORIGIN + "index.html");
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Picks up messages that arrived, or a permission changed, while away.
        web.evaluateJavascript("window.refresh && refresh()", null);
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        web.evaluateJavascript("window.onPermission(" + allowed() + ")", null);
    }

    private boolean allowed() {
        return checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED;
    }

    /** Serves files from the app itself and refuses everything else. */
    private class Screens extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            String name = request.getUrl().getLastPathSegment();
            if (url.startsWith(ORIGIN) && name != null) {
                String type = TYPES.get(name.substring(name.lastIndexOf('.') + 1));
                try {
                    if (type != null) return new WebResourceResponse(type, "utf-8", getAssets().open(name));
                } catch (IOException missing) {
                    // Falls through to the empty 404.
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", Map.of(),
                    new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true;
        }
    }

    /** Called from app.js, on a background thread. */
    private class Phone {
        private final AtomicFile state = new AtomicFile(new File(getFilesDir(), "state.json"));

        @JavascriptInterface
        public boolean hasPermission() {
            return allowed();
        }

        @JavascriptInterface
        public void requestPermission() {
            runOnUiThread(() -> requestPermissions(new String[] {Manifest.permission.READ_SMS}, 1));
        }

        @JavascriptInterface
        public void openSettings() {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", getPackageName(), null)));
        }

        @JavascriptInterface
        public String readMessages() throws JSONException {
            JSONArray out = new JSONArray();
            if (!allowed()) return out.toString();
            String[] columns = {Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE};
            try (Cursor c = getContentResolver().query(Telephony.Sms.Inbox.CONTENT_URI, columns,
                    "address LIKE ? OR address LIKE ? OR address LIKE ?", SENDERS, "date ASC")) {
                while (c != null && c.moveToNext()) {
                    if (c.isNull(0) || c.isNull(1)) continue;
                    out.put(new JSONObject().put("address", c.getString(0))
                            .put("body", c.getString(1)).put("date", c.getLong(2)));
                }
            }
            return out.toString();
        }

        @JavascriptInterface
        public synchronized String loadState() throws IOException {
            try {
                return new String(state.readFully(), StandardCharsets.UTF_8);
            } catch (FileNotFoundException firstRun) {
                return "";
            }
        }

        @JavascriptInterface
        public synchronized void saveState(String json) {
            FileOutputStream out = null;
            try {
                out = state.startWrite();
                out.write(json.getBytes(StandardCharsets.UTF_8));
                state.finishWrite(out);
            } catch (IOException e) {
                Log.e("Expenses", "Could not save", e);
                state.failWrite(out);
            }
        }
    }
}
