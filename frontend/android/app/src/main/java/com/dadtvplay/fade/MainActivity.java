package com.dadtvplay.fade;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        handleLocationIntent(getIntent());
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
