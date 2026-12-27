package com.huseyin.psateshis;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class Bridge {
    static volatile Bridge active;
    final MainActivity act;
    final WebView web;
    final ObdLink obd;
    final Handler ui = new Handler(Looper.getMainLooper());
    TextToSpeech tts;
    volatile boolean ttsReady;
    String ttsPending;

    Bridge(MainActivity act, WebView web) {
        this.act = act;
        this.web = web;
        this.obd = new ObdLink(act.getApplicationContext(), this);
        active = this;
    }

    void emit(String ev, String payload) {
        final String js = "window.NativeCb&&NativeCb(" + JSONObject.quote(ev) + "," + JSONObject.quote(payload == null ? "" : payload) + ")";
        web.post(() -> web.evaluateJavascript(js, null));
    }

    String[] btPerms() {
        List<String> l = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 31) {
            l.add(Manifest.permission.BLUETOOTH_CONNECT);
            l.add(Manifest.permission.BLUETOOTH_SCAN);
        } else {
            l.add(Manifest.permission.ACCESS_FINE_LOCATION);
        }
        return l.toArray(new String[0]);
    }

    @JavascriptInterface
    public boolean hasBtPermission() {
        for (String p : btPerms()) {
            if (act.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return false;
        }
        return true;
    }

    @JavascriptInterface
    public void requestBtPermission() {
        act.runOnUiThread(() -> act.requestPermissions(btPerms(), MainActivity.REQ_BT));
    }

    @JavascriptInterface
    public boolean btAvailable() {
        return obd.available();
    }

    @JavascriptInterface
    public boolean btEnabled() {
        return obd.enabled();
    }

    @JavascriptInterface
    @SuppressWarnings("MissingPermission")
    public void btEnable() {
        act.runOnUiThread(() -> {
            try {
                act.startActivity(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE));
            } catch (Exception e) {
                emit("btError", "Bluetooth açılamadı: " + e.getMessage());
            }
        });
    }

    @JavascriptInterface
    public void openBtSettings() {
        act.runOnUiThread(() -> {
            try {
                act.startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS));
            } catch (Exception ignored) {
            }
        });
    }

    @JavascriptInterface
    public void openAppSettings() {
        act.runOnUiThread(() -> {
            try {
                act.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + act.getPackageName())));
            } catch (Exception ignored) {
            }
        });
    }

    @JavascriptInterface
    public String btBonded() {
        return obd.bonded();
    }

    @JavascriptInterface
    public void btScan() {
        obd.scan();
    }

    @JavascriptInterface
    public void btConnect(String address, boolean ble) {
        obd.connect(address, ble);
    }

    @JavascriptInterface
    public void btSend(String cmd) {
        obd.send(cmd);
    }

    @JavascriptInterface
    public void btDisconnect() {
        obd.disconnect();
        emit("btDisconnected", "user");
    }

    @JavascriptInterface
    public boolean btConnected() {
        return obd.connected;
    }

    @JavascriptInterface
    public void keepScreenOn(boolean on) {
        act.runOnUiThread(() -> {
            if (on) act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    @JavascriptInterface
    public void setBarColor(String hex) {
        act.runOnUiThread(() -> {
            try {
                int c = android.graphics.Color.parseColor(hex);
                act.getWindow().setStatusBarColor(c);
                act.getWindow().setNavigationBarColor(c);
            } catch (Exception ignored) {
            }
        });
    }

    @JavascriptInterface
    public void exportFile(String name, String content) {
        act.runOnUiThread(() -> act.startExport(name, content));
    }

    @JavascriptInterface
    public void shareText(String text) {
        act.runOnUiThread(() -> {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_TEXT, text);
            act.startActivity(Intent.createChooser(i, "Paylaş"));
        });
    }

    /** Uyarı titreşimi. pattern: "açık,kapalı,açık..." milisaniye, ör. "350,150,350" */
    @JavascriptInterface
    @SuppressWarnings("deprecation")
    public void vibrate(String pattern) {
        try {
            Vibrator v = (Vibrator) act.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            String[] parts = (pattern == null || pattern.trim().isEmpty() ? "300" : pattern).split(",");
            long[] t = new long[parts.length + 1];
            t[0] = 0;
            for (int i = 0; i < parts.length; i++) {
                long ms = Long.parseLong(parts[i].trim());
                t[i + 1] = Math.max(0, Math.min(3000, ms));
            }
            v.vibrate(VibrationEffect.createWaveform(t, -1));
        } catch (Exception ignored) {
        }
    }

    /** Kısa çift bip (alarm ses kanalı) */
    @JavascriptInterface
    public void beep() {
        ui.post(() -> {
            try {
                final ToneGenerator tg = new ToneGenerator(AudioManager.STREAM_ALARM, 85);
                tg.startTone(ToneGenerator.TONE_PROP_BEEP2, 500);
                ui.postDelayed(tg::release, 900);
            } catch (Exception ignored) {
            }
        });
    }

    /** Türkçe sesli uyarı (telefonun metin okuma motoru) */
    @JavascriptInterface
    public void speak(String text) {
        final String t = text == null ? "" : text;
        ui.post(() -> {
            try {
                if (tts == null) {
                    ttsPending = t;
                    tts = new TextToSpeech(act.getApplicationContext(), status -> {
                        ttsReady = status == TextToSpeech.SUCCESS;
                        if (!ttsReady || tts == null) return;
                        tts.setLanguage(new Locale("tr", "TR"));
                        if (ttsPending != null) {
                            tts.speak(ttsPending, TextToSpeech.QUEUE_FLUSH, null, "psa");
                            ttsPending = null;
                        }
                    });
                } else if (ttsReady) {
                    tts.speak(t, TextToSpeech.QUEUE_FLUSH, null, "psa");
                } else {
                    ttsPending = t;
                }
            } catch (Exception ignored) {
            }
        });
    }

    /** Yedek geri yükleme: dosya seçtirir, içerik "fileImport" olayı ile gelir */
    @JavascriptInterface
    public void importFile() {
        act.runOnUiThread(act::startImport);
    }

    /** Raporu Android yazdırma ekranına gönderir (PDF olarak kaydet seçeneği dahil) */
    @JavascriptInterface
    public void printHtml(String title, String html) {
        act.runOnUiThread(() -> act.printHtml(title, html));
    }

    /** Android 13+ bildirim izni isteği (arka plan sürüş bildirimi için) */
    @JavascriptInterface
    public void requestNotifPermission() {
        if (Build.VERSION.SDK_INT >= 33 && act.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            act.runOnUiThread(() -> act.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, MainActivity.REQ_NOTIF));
        }
    }

    /** Arka plan sürüş izleme servisini başlatır / günceller */
    @JavascriptInterface
    public void bgStart(String title, String text) {
        ui.post(() -> {
            try {
                if (Build.VERSION.SDK_INT >= 34 && !hasBtPermission()) return;
                Intent i = new Intent(act, DriveService.class)
                        .setAction(DriveService.ACTION_UPDATE)
                        .putExtra("title", title == null ? "" : title)
                        .putExtra("text", text == null ? "" : text);
                act.startForegroundService(i);
            } catch (Exception ignored) {
            }
        });
    }

    @JavascriptInterface
    public void bgUpdate(String title, String text) {
        bgStart(title, text);
    }

    @JavascriptInterface
    public void bgStop() {
        ui.post(() -> {
            try {
                act.stopService(new Intent(act, DriveService.class));
            } catch (Exception ignored) {
            }
        });
    }

    void shutdown() {
        if (active == this) active = null;
        bgStop();
        try {
            if (tts != null) tts.shutdown();
        } catch (Exception ignored) {
        }
        tts = null;
    }

    @JavascriptInterface
    public String version() {
        try {
            return act.getPackageManager().getPackageInfo(act.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "?";
        }
    }
}
