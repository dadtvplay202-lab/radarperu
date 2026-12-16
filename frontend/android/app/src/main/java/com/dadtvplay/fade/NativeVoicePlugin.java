package com.dadtvplay.fade;

import android.app.Activity;
import android.content.Intent;
import android.media.AudioAttributes;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.speech.tts.TextToSpeech;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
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

    @PluginMethod
    public void listen(PluginCall call) {
        String prompt = call.getString("prompt", "¿Adónde vas?");
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "es-PE");
        intent.putExtra(RecognizerIntent.EXTRA_PROMPT, prompt);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        try {
            startActivityForResult(call, intent, "handleSpeechResult");
        } catch (Exception e) {
            call.reject("Reconocimiento de voz no disponible en este dispositivo.");
        }
    }

    @ActivityCallback
    private void handleSpeechResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            ArrayList<String> matches = result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (matches != null && !matches.isEmpty() && matches.get(0) != null) {
                ret.put("text", matches.get(0).trim());
                call.resolve(ret);
                return;
            }
        }
        ret.put("text", "");
        call.resolve(ret);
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
