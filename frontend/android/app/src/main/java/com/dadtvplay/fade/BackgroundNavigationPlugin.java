package com.dadtvplay.fade;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Plugin nativo Capacitor para iniciar/actualizar/detener el servicio GPS
 * en segundo plano (Foreground Service) y entregar coordenadas al WebView
 * aun con otra app abierta o la pantalla bloqueada.
 */
@CapacitorPlugin(name = "BackgroundNavigation")
public class BackgroundNavigationPlugin extends Plugin {

    private static final int REQ_POST_NOTIF = 4103;

    @Override
    public void load() {
        super.load();
        NavigationForegroundService.setLocationCallback(location -> {
            if (location == null) return;
            JSObject data = new JSObject();
            data.put("lat", location.getLatitude());
            data.put("lng", location.getLongitude());
            data.put("accuracy", location.hasAccuracy() ? location.getAccuracy() : 25.0);
            data.put("speed", location.hasSpeed() ? location.getSpeed() : 0.0);
            if (location.hasBearing()) {
                data.put("heading", location.getBearing());
            }
            data.put("timestamp", location.getTime());
            notifyListeners("location", data);
        });
    }

    @PluginMethod
    public void start(PluginCall call) {
        String title = call.getString("title", "FADE • Navegación GPS activa");
        String subtitle = call.getString("subtitle", "Alertas de velocidad, giros y radares activas");

        // En Android 13+, pedir permiso de notificaciones si aún no está concedido
        if (Build.VERSION.SDK_INT >= 33 && getActivity() != null) {
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                    getActivity(),
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_POST_NOTIF
                );
            }
        }

        boolean hasFine = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
        boolean hasCoarse = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;

        if (!hasFine && !hasCoarse) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("reason", "no_location_permission");
            call.resolve(ret);
            return;
        }

        try {
            Intent svc = new Intent(getContext(), NavigationForegroundService.class);
            svc.setAction(NavigationForegroundService.ACTION_START);
            svc.putExtra(NavigationForegroundService.EXTRA_TITLE, title);
            svc.putExtra(NavigationForegroundService.EXTRA_SUBTITLE, subtitle);
            ContextCompat.startForegroundService(getContext(), svc);

            JSObject ret = new JSObject();
            ret.put("started", true);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        if (!NavigationForegroundService.isRunning()) {
            call.resolve();
            return;
        }
        String title = call.getString("title", "FADE • Navegación GPS activa");
        String subtitle = call.getString("subtitle", "");
        try {
            Intent svc = new Intent(getContext(), NavigationForegroundService.class);
            svc.setAction(NavigationForegroundService.ACTION_UPDATE);
            svc.putExtra(NavigationForegroundService.EXTRA_TITLE, title);
            svc.putExtra(NavigationForegroundService.EXTRA_SUBTITLE, subtitle);
            getContext().startService(svc);
        } catch (Exception ignored) {
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            Intent svc = new Intent(getContext(), NavigationForegroundService.class);
            svc.setAction(NavigationForegroundService.ACTION_STOP);
            getContext().startService(svc);
        } catch (Exception ignored) {
        }
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        NavigationForegroundService.setLocationCallback(null);
        super.handleOnDestroy();
    }
}
