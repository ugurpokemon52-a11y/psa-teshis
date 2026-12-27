package com.huseyin.psateshis;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

public class MainActivity extends Activity {
    static final int REQ_BT = 11;
    static final int REQ_NOTIF = 12;
    static final int REQ_EXPORT = 20;
    static final int REQ_IMPORT = 21;

    WebView web;
    Bridge bridge;
    String pendingExport;
    WebView printView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(0xFF0C121B);
        getWindow().setNavigationBarColor(0xFF0C121B);

        web = new WebView(this);
        web.setBackgroundColor(0xFF080C12);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(false);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if ("file".equals(u.getScheme())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient());

        bridge = new Bridge(this, web);
        web.addJavascriptInterface(bridge, "Native");
        web.loadUrl("file:///android_asset/index.html");
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.evaluateJavascript("window.onAppResume&&onAppResume()", null);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript("window.onBack?String(onBack()):'false'", value -> {
            if (value == null || !value.contains("true")) {
                MainActivity.super.onBackPressed();
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        boolean ok = grantResults.length > 0;
        for (int g : grantResults) if (g != PackageManager.PERMISSION_GRANTED) ok = false;
        if (bridge == null) return;
        if (requestCode == REQ_BT) bridge.emit("perm", "bt:" + (ok ? "ok" : "no"));
        else if (requestCode == REQ_NOTIF) bridge.emit("perm", "notif:" + (ok ? "ok" : "no"));
    }

    void startExport(String name, String content) {
        pendingExport = content;
        String n = name == null ? "" : name.toLowerCase(Locale.ROOT);
        String mime = n.endsWith(".csv") ? "text/csv" : n.endsWith(".json") ? "application/json" : n.endsWith(".html") ? "text/html" : "text/plain";
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(mime);
        i.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(i, REQ_EXPORT);
    }

    void startImport() {
        try {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            startActivityForResult(i, REQ_IMPORT);
        } catch (Exception e) {
            if (bridge != null) bridge.emit("file", "error:" + e.getMessage());
        }
    }

    void printHtml(String title, String html) {
        try {
            final String job = title == null || title.isEmpty() ? "C4 B7 Teşhis Raporu" : title;
            WebView w = new WebView(this);
            printView = w; // yazdırma bitene kadar çöpe gitmesin
            w.setWebViewClient(new WebViewClient() {
                @Override
                public void onPageFinished(WebView view, String url) {
                    PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                    if (pm == null) return;
                    PrintDocumentAdapter ad = view.createPrintDocumentAdapter(job);
                    pm.print(job, ad, new PrintAttributes.Builder().build());
                }
            });
            w.loadDataWithBaseURL(null, html == null ? "" : html, "text/html", "UTF-8", null);
        } catch (Exception e) {
            if (bridge != null) bridge.emit("file", "error:" + e.getMessage());
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (bridge == null) return;
        if (requestCode == REQ_IMPORT) {
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                bridge.emit("file", "cancel");
                return;
            }
            try (InputStream in = getContentResolver().openInputStream(data.getData())) {
                if (in == null) throw new IOException("dosya açılamadı");
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                long total = 0;
                int n;
                while ((n = in.read(buf)) > 0) {
                    bo.write(buf, 0, n);
                    total += n;
                    if (total > 20L * 1024 * 1024) throw new IOException("dosya çok büyük");
                }
                bridge.emit("fileImport", new String(bo.toByteArray(), StandardCharsets.UTF_8));
            } catch (Exception e) {
                bridge.emit("file", "error:" + e.getMessage());
            }
            return;
        }
        if (requestCode != REQ_EXPORT) return;
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            bridge.emit("file", "cancel");
            pendingExport = null;
            return;
        }
        try (OutputStream os = getContentResolver().openOutputStream(data.getData())) {
            if (os != null && pendingExport != null) {
                os.write(pendingExport.getBytes(StandardCharsets.UTF_8));
            }
            bridge.emit("file", "exported");
        } catch (Exception e) {
            bridge.emit("file", "error:" + e.getMessage());
        }
        pendingExport = null;
    }

    @Override
    protected void onDestroy() {
        if (bridge != null) {
            bridge.obd.disconnect();
            bridge.shutdown();
        }
        super.onDestroy();
    }
}
