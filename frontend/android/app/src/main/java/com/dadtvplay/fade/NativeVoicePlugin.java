package com.dadtvplay.fade;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.speech.RecognizerIntent;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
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
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private PowerManager.WakeLock speakWakeLock;
    private boolean ready = false;
    private String pendingText = null;
    private boolean pendingInterrupt = true;

    @Override
    public void load() {
        super.load();
        audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        initTts();
    }

    private AudioAttributes buildNavAudioAttributes() {
        return new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build();
    }

    private void requestNavAudioFocus() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (focusRequest == null) {
                    focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                        .setAudioAttributes(buildNavAudioAttributes())
                        .setAcceptsDelayedFocusGain(false)
                        .setWillPauseWhenDucked(false)
                        .build();
                }
                audioManager.requestAudioFocus(focusRequest);
            } else {
                audioManager.requestAudioFocus(
                    null,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
                );
            }
        } catch (Exception ignored) {
        }
    }

    private void abandonNavAudioFocus() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
                audioManager.abandonAudioFocusRequest(focusRequest);
            } else {
                audioManager.abandonAudioFocus(null);
            }
        } catch (Exception ignored) {
        }
    }

    private void acquireBriefSpeakWakeLock() {
        try {
            if (speakWakeLock == null) {
                PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    speakWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "fade:TtsSpeakLock");
                    speakWakeLock.setReferenceCounted(false);
                }
            }
            if (speakWakeLock != null) {
                speakWakeLock.acquire(8000L);
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseSpeakWakeLock() {
        try {
            if (speakWakeLock != null && speakWakeLock.isHeld()) {
                speakWakeLock.release();
            }
        } catch (Exception ignored) {
        }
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
                tts.setAudioAttributes(buildNavAudioAttributes());
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String utteranceId) {}
                    @Override
                    public void onDone(String utteranceId) {
                        abandonNavAudioFocus();
                        releaseSpeakWakeLock();
                    }
                    @Override
                    public void onError(String utteranceId) {
                        abandonNavAudioFocus();
                        releaseSpeakWakeLock();
                    }
                });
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
        acquireBriefSpeakWakeLock();
        requestNavAudioFocus();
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
        abandonNavAudioFocus();
        releaseSpeakWakeLock();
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
        abandonNavAudioFocus();
        releaseSpeakWakeLock();
        super.handleOnDestroy();
    }
}
