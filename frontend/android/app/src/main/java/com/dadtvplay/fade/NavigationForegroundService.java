package com.dadtvplay.fade;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;

/**
 * Servicio en primer plano (Foreground Service) con GPS fusionado adaptativo
 * (FusedLocationProviderClient, el mismo motor de bajo consumo que Google Maps):
 *  - En movimiento: alta precisión cada 2.5 s / 5 m.
 *  - Detenido (>= 30 s a < 2 km/h): baja automáticamente a modo ahorro (8 s / 10 m) para reducir calor y batería.
 *  - Respaldo automático a LocationManager si el dispositivo no cuenta con Google Play Services.
 */
public class NavigationForegroundService extends Service {

    public static final String ACTION_START = "com.dadtvplay.fade.NAV_START";
    public static final String ACTION_UPDATE = "com.dadtvplay.fade.NAV_UPDATE";
    public static final String ACTION_STOP = "com.dadtvplay.fade.NAV_STOP";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_SUBTITLE = "subtitle";

    private static final String CHANNEL_ID = "fade_nav_channel";
    private static final int NOTIFICATION_ID = 4102;
    private static final long IDLE_SWITCH_MS = 30000L;

    public interface LocationCallback {
        void onLocation(Location location);
    }

    private static volatile boolean running = false;
    private static volatile LocationCallback locationCallback = null;

    private FusedLocationProviderClient fusedClient;
    private com.google.android.gms.location.LocationCallback fusedCallback;
    private boolean usingFused = false;
    private boolean lowPowerMode = false;
    private long lastMovingAtMs = 0L;

    private LocationManager locationManager;
    private LocationListener gpsListener;
    private LocationListener netListener;
    private PowerManager.WakeLock wakeLock;
    private String currentTitle = "FADE • Navegación GPS activa";
    private String currentSubtitle = "Alertas de velocidad, giros y radares en segundo plano";

    public static boolean isRunning() {
        return running;
    }

    public static void setLocationCallback(LocationCallback cb) {
        locationCallback = cb;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        try {
            fusedClient = LocationServices.getFusedLocationProviderClient(this);
        } catch (Exception ignored) {
            fusedClient = null;
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_STOP.equals(action)) {
            stopNavigationInternal();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (intent != null) {
            String t = intent.getStringExtra(EXTRA_TITLE);
            String s = intent.getStringExtra(EXTRA_SUBTITLE);
            if (t != null && !t.trim().isEmpty()) currentTitle = t.trim();
            if (s != null && !s.trim().isEmpty()) currentSubtitle = s.trim();
        }

        if (ACTION_UPDATE.equals(action) && running) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(NOTIFICATION_ID, buildNotification(currentTitle, currentSubtitle));
            }
            return START_STICKY;
        }

        Notification notif = buildNotification(currentTitle, currentSubtitle);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(NOTIFICATION_ID, notif);
            }
        } catch (Exception e) {
            running = false;
            stopSelf();
            return START_NOT_STICKY;
        }

        running = true;
        lastMovingAtMs = System.currentTimeMillis();
        lowPowerMode = false;
        acquireWakeLock();
        startLocationUpdates();
        return START_STICKY;
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "fade:NavigationWakeLock");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(8 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {
        }
    }

    private void startLocationUpdates() {
        boolean hasFine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
        boolean hasCoarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
        if (!hasFine && !hasCoarse) return;

        stopLocationUpdates();

        if (fusedClient != null && startFusedUpdates(false)) {
            usingFused = true;
            return;
        }

        usingFused = false;
        startLegacyLocationManager(hasFine);
    }

    private boolean startFusedUpdates(boolean idleMode) {
        if (fusedClient == null) return false;
        try {
            if (fusedCallback != null) {
                fusedClient.removeLocationUpdates(fusedCallback);
            }
            lowPowerMode = idleMode;

            LocationRequest request = idleMode
                ? new LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, 8000L)
                    .setMinUpdateIntervalMillis(5000L)
                    .setMinUpdateDistanceMeters(10.0f)
                    .build()
                : new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 2500L)
                    .setMinUpdateIntervalMillis(1500L)
                    .setMinUpdateDistanceMeters(5.0f)
                    .build();

            fusedCallback = new com.google.android.gms.location.LocationCallback() {
                @Override
                public void onLocationResult(@NonNull LocationResult result) {
                    Location loc = result.getLastLocation();
                    if (loc == null) return;
                    adjustAdaptivePower(loc);
                    dispatchLocation(loc);
                }
            };

            fusedClient.requestLocationUpdates(request, fusedCallback, Looper.getMainLooper());
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void adjustAdaptivePower(Location loc) {
        if (!usingFused || !running) return;
        long now = System.currentTimeMillis();
        float speedKmh = loc.hasSpeed() ? loc.getSpeed() * 3.6f : 0f;

        if (speedKmh >= 3.0f) {
            lastMovingAtMs = now;
            if (lowPowerMode) {
                startFusedUpdates(false);
            }
        } else if (!lowPowerMode && (now - lastMovingAtMs) >= IDLE_SWITCH_MS) {
            startFusedUpdates(true);
        }
    }

    private void startLegacyLocationManager(boolean hasFine) {
        if (locationManager == null) return;

        gpsListener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                dispatchLocation(location);
            }
            @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override public void onProviderEnabled(String provider) {}
            @Override public void onProviderDisabled(String provider) {}
        };

        netListener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                dispatchLocation(location);
            }
            @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override public void onProviderEnabled(String provider) {}
            @Override public void onProviderDisabled(String provider) {}
        };

        boolean gpsEnabled = false;
        try {
            if (hasFine && locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    2500L,
                    5.0f,
                    gpsListener,
                    Looper.getMainLooper()
                );
                gpsEnabled = true;
            }
        } catch (Exception ignored) {
        }

        if (!gpsEnabled) {
            try {
                if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                    locationManager.requestLocationUpdates(
                        LocationManager.NETWORK_PROVIDER,
                        5000L,
                        10.0f,
                        netListener,
                        Looper.getMainLooper()
                    );
                }
            } catch (Exception ignored) {
            }
        }
    }

    private void dispatchLocation(Location location) {
        if (location == null) return;
        LocationCallback cb = locationCallback;
        if (cb != null) {
            cb.onLocation(location);
        }
    }

    private void stopLocationUpdates() {
        if (fusedClient != null && fusedCallback != null) {
            try {
                fusedClient.removeLocationUpdates(fusedCallback);
            } catch (Exception ignored) {
            }
            fusedCallback = null;
        }
        usingFused = false;
        if (locationManager == null) return;
        try {
            if (gpsListener != null) {
                locationManager.removeUpdates(gpsListener);
                gpsListener = null;
            }
        } catch (Exception ignored) {
        }
        try {
            if (netListener != null) {
                locationManager.removeUpdates(netListener);
                netListener = null;
            }
        } catch (Exception ignored) {
        }
    }

    private void stopNavigationInternal() {
        running = false;
        stopLocationUpdates();
        releaseWakeLock();
        try {
            stopForeground(true);
        } catch (Exception ignored) {
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Navegación GPS en segundo plano",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Mantiene activos el GPS y los avisos de voz de FADE mientras conduces.");
            channel.setShowBadge(false);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification(String title, String subtitle) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, openIntent, flags);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(subtitle)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
            .setContentIntent(contentIntent)
            .build();
    }

    @Override
    public void onDestroy() {
        stopNavigationInternal();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
