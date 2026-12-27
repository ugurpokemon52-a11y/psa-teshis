package com.huseyin.psateshis;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Navigasyon gibi başka bir uygulama açıkken Bluetooth OBD bağlantısını,
 * yolculuk bilgisayarını, kara kutuyu ve hararet/yağ uyarılarını canlı tutan
 * ön plan servisi (Android connectedDevice).
 */
public class DriveService extends Service {
    static final String CHANNEL_ID = "psa_drive";
    static final int NOTIF_ID = 407;
    static final String ACTION_UPDATE = "com.huseyin.psateshis.DRIVE_UPDATE";
    static final String ACTION_STOP = "com.huseyin.psateshis.DRIVE_STOP";

    private PowerManager.WakeLock wakeLock;
    private boolean fgStarted;

    @Override
    public void onCreate() {
        super.onCreate();
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Canlı Sürüş İzleme", NotificationManager.IMPORTANCE_LOW);
                ch.setShowBadge(false);
                ch.setDescription("Canlı veri, yolculuk bilgisayarı ve hararet uyarıları");
                nm.createNotificationChannel(ch);
            }
        } catch (Exception ignored) {
        }
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "psateshis:drive");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(4L * 3600L * 1000L);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            Bridge b = Bridge.active;
            if (b != null) b.emit("bgStop", "notif");
            stopForeground(true);
            fgStarted = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        String title = intent != null ? intent.getStringExtra("title") : null;
        String text = intent != null ? intent.getStringExtra("text") : null;
        if (title == null || title.isEmpty()) title = "C4 B7 Canlı İzleme";
        if (text == null || text.isEmpty()) text = "Arka planda bağlantı aktif";

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(this, 0, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent stopIntent = new Intent(this, DriveService.class).setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 1, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification n = new Notification.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notif)
                .setContentTitle(title)
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(openPi)
                .addAction(new Notification.Action.Builder(R.drawable.ic_notif, "Durdur", stopPi).build())
                .build();

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (!fgStarted) {
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
                } else {
                    startForeground(NOTIF_ID, n);
                }
                fgStarted = true;
            } catch (Exception e) {
                // Demo modu veya API 34 BT izni eksikse çökmeden bildirimle düş
                try {
                    if (nm != null) nm.notify(NOTIF_ID, n);
                } catch (Exception ignored) {
                }
                stopSelf();
            }
        } else if (nm != null) {
            try {
                nm.notify(NOTIF_ID, n);
            } catch (Exception ignored) {
            }
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NOTIF_ID);
        } catch (Exception ignored) {
        }
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {
        }
        wakeLock = null;
        fgStarted = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
