package com.dadtvplay.fade;

import android.content.Intent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Plugin nativo para abrir el menú estándar de Android ("Compartir con...")
 * mostrando WhatsApp, Telegram, Copiar enlace, SMS, correo, etc.
 */
@CapacitorPlugin(name = "NativeShare")
public class NativeSharePlugin extends Plugin {

    @PluginMethod
    public void share(PluginCall call) {
        String title = call.getString("title", "Compartir ubicación");
        String text = call.getString("text", "");
        String dialogTitle = call.getString("dialogTitle", "Compartir ubicación con");

        if (text == null || text.trim().isEmpty()) {
            call.reject("Texto vacío para compartir.");
            return;
        }

        try {
            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType("text/plain");
            sendIntent.putExtra(Intent.EXTRA_SUBJECT, title);
            sendIntent.putExtra(Intent.EXTRA_TEXT, text);

            Intent chooser = Intent.createChooser(sendIntent, dialogTitle);
            if (getActivity() != null) {
                getActivity().startActivity(chooser);
            } else {
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("No se pudo abrir el menú de compartir: " + e.getMessage());
        }
    }
}
