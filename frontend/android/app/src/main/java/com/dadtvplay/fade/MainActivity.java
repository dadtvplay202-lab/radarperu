package com.dadtvplay.fade;

import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DeviceAccountPlugin.class);
        registerPlugin(NativeVoicePlugin.class);
        registerPlugin(BackgroundNavigationPlugin.class);
        registerPlugin(NativeSharePlugin.class);
        super.onCreate(savedInstanceState);

        // Respetar siempre la barra de estado superior y los botones inferiores de Android
        WindowCompat.setDecorFitsSystemWindows(getWindow(), true);
        getWindow().setStatusBarColor(Color.parseColor("#0f172a"));
        getWindow().setNavigationBarColor(Color.parseColor("#0f172a"));
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
        }

        View content = findViewById(android.R.id.content);
        if (content != null) {
            content.setBackgroundColor(Color.parseColor("#0f172a"));
            ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
        }

        handleLocationIntent(getIntent());
    }

    @Override
    public void onPause() {
        super.onPause();
        // Si hay navegación GPS activa en segundo plano, mantener el WebView despierto
        // para seguir procesando velocidad, giros y avisos de voz con pantalla bloqueada u otra app.
        if (NavigationForegroundService.isRunning() && this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().onResume();
            this.bridge.getWebView().resumeTimers();
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        if (NavigationForegroundService.isRunning() && this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().onResume();
            this.bridge.getWebView().resumeTimers();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleLocationIntent(intent);
    }

    private void handleLocationIntent(Intent intent) {
        if (intent == null || this.bridge == null || this.bridge.getWebView() == null) return;
        String action = intent.getAction();
        String shared = null;

        if (Intent.ACTION_SEND.equals(action) && "text/plain".equals(intent.getType())) {
            shared = intent.getStringExtra(Intent.EXTRA_TEXT);
        } else if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            shared = intent.getData().toString();
        }

        if (shared != null && !shared.trim().isEmpty()) {
            final String targetUrl = "https://localhost/?share_text=" + Uri.encode(shared.trim());
            this.bridge.getWebView().post(() -> this.bridge.getWebView().loadUrl(targetUrl));
        }
    }
}
