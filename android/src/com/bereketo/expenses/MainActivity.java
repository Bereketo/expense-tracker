package com.bereketo.expenses;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.provider.Telephony;
import android.util.AtomicFile;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.window.OnBackInvokedDispatcher;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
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

    private static final int SAVE_FILE = 2;
    private static final String OPEN_SETTINGS = "settings";

    private WebView web;
    private String export;

    /** Applies the chosen theme before anything is drawn, so the phone's own parts follow it too. */
    @Override
    protected void attachBaseContext(Context base) {
        super.attachBaseContext(base);
        String theme = preferences(base).getString("theme", "system");
        if (theme.equals("system")) return;
        Configuration change = new Configuration();
        change.fontScale = 0; // 0 leaves the phone's text size alone
        change.uiMode = theme.equals("dark")
                ? Configuration.UI_MODE_NIGHT_YES : Configuration.UI_MODE_NIGHT_NO;
        applyOverrideConfiguration(change);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("app", MODE_PRIVATE);
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.brand));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebViewClient(new Screens());
        web.addJavascriptInterface(new Phone(), "Phone");

        web.setOverScrollMode(View.OVER_SCROLL_NEVER);

        // A strip in the header's color sits behind the status bar, then the screens.
        View strip = new View(this);
        strip.setBackgroundColor(getColor(R.color.brand));
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(getColor(R.color.page));
        root.addView(strip, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0));
        root.addView(web, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(i.left, 0, i.right, i.bottom);
                strip.getLayoutParams().height = i.top;
                strip.requestLayout();
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
        // After a change of theme, go back to where it was changed.
        boolean settings = getIntent().getBooleanExtra(OPEN_SETTINGS, false);
        getIntent().removeExtra(OPEN_SETTINGS);
        web.loadUrl(ORIGIN + "index.html" + (settings ? "#settings" : ""));
    }

    /** Only called before Android 13. */
    @Override
    public void onBackPressed() {
        goBack();
    }

    private void goBack() {
        web.evaluateJavascript("window.goBack ? goBack() : false", handled -> {
            if (!"true".equals(handled)) finish();
        });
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

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != SAVE_FILE) return;
        boolean saved = false;
        if (result == RESULT_OK && data != null && data.getData() != null && export != null) {
            try (OutputStream out = getContentResolver().openOutputStream(data.getData(), "wt")) {
                // The byte order mark makes Excel read names in Amharic correctly.
                out.write(("\uFEFF" + export).getBytes(StandardCharsets.UTF_8));
                saved = true;
            } catch (IOException | RuntimeException e) {
                Log.e("Expenses", "Could not export", e);
            }
        }
        export = null;
        web.evaluateJavascript("window.onExport && onExport(" + saved + ")", null);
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
        public String theme() {
            return preferences(MainActivity.this).getString("theme", "system");
        }

        @JavascriptInterface
        public void setTheme(String theme) {
            preferences(MainActivity.this).edit().putString("theme", theme).apply();
            runOnUiThread(() -> {
                getIntent().putExtra(OPEN_SETTINGS, true);
                recreate();
            });
        }

        /** Lets the user choose where to save, so no storage permission is needed. */
        @JavascriptInterface
        public void exportFile(String name, String text) {
            runOnUiThread(() -> {
                export = text;
                startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE).setType("text/csv")
                        .putExtra(Intent.EXTRA_TITLE, name), SAVE_FILE);
            });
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
