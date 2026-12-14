package com.dadtvplay.fade;

import android.media.AudioAttributes;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

@CapacitorPlugin(name = "NativeVoice")
public class NativeVoicePlugin extends Plugin {

    private TextToSpeech tts;
    private boolean ready = false;
    private String pendingText = null;
    private boolean pendingInterrupt = true;

    @Override
    public void load() {
        super.load();
        initTts();
    }

    private void initTts() {
        if (tts != null) return;
        tts = new TextToSpeech(getContext(), status -> {
            if (status == TextToSpeech.SUCCESS && tts != null) {
                Locale[] preferred = new Locale[]{
                    new Locale("es", "PE"),
                    new Locale("es", "419"),
                    new Locale("es", "MX"),
                    new Locale("es", "ES"),
                    new Locale("es")
                };
                for (Locale loc : preferred) {
                    int res = tts.setLanguage(loc);
                    if (res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED) {
                        break;
                    }
                }
                tts.setSpeechRate(1.02f);
                tts.setPitch(1.0f);
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                tts.setAudioAttributes(attrs);
                ready = true;
                if (pendingText != null) {
                    speakNow(pendingText, pendingInterrupt);
                    pendingText = null;
                }
            }
        });
    }

    private void speakNow(String text, boolean interrupt) {
        if (tts == null || !ready || text == null || text.trim().isEmpty()) return;
        int queueMode = interrupt ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD;
        Bundle params = new Bundle();
        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
        tts.speak(text, queueMode, params, "fade-" + System.currentTimeMillis());
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        boolean interrupt = call.getBoolean("interrupt", false);
        if (text == null || text.trim().isEmpty()) {
            call.resolve();
            return;
        }
        if (tts == null) {
            initTts();
        }
        if (ready) {
            speakNow(text, interrupt);
        } else {
            pendingText = text;
            pendingInterrupt = interrupt;
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        pendingText = null;
        if (tts != null && ready) {
            tts.stop();
        }
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) {
            tts.stop();
            tts.shutdown();
            tts = null;
            ready = false;
        }
        super.handleOnDestroy();
    }
}
