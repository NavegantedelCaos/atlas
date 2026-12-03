package es.navegantedelcaos.atlas;

import android.Manifest;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;

/**
 * Reconocimiento de voz de Android para el asistente de ATLAS («búscame una gasolinera»).
 * escuchar() abre el micrófono, espera a que termines de hablar y devuelve { texto, alternativas }.
 * Usa el reconocedor del sistema (el de Google), sin ventanas emergentes ni coste.
 */
@CapacitorPlugin(name = "Escucha", permissions = { @Permission(alias = "microfono", strings = { Manifest.permission.RECORD_AUDIO }) })
public class EscuchaPlugin extends Plugin {
    private SpeechRecognizer reconocedor;
    private PluginCall pendiente;
    private final Handler principal = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void disponible(PluginCall call) {
        JSObject r = new JSObject();
        r.put("disponible", SpeechRecognizer.isRecognitionAvailable(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void escuchar(PluginCall call) {
        if (getPermissionState("microfono") != PermissionState.GRANTED) {
            requestPermissionForAlias("microfono", call, "permisoMicrofono");
            return;
        }
        empezar(call);
    }

    @PermissionCallback
    private void permisoMicrofono(PluginCall call) {
        if (getPermissionState("microfono") == PermissionState.GRANTED) empezar(call);
        else call.reject("Sin permiso para el micrófono", "SIN_PERMISO");
    }

    @PluginMethod
    public void parar(PluginCall call) {
        principal.post(() -> {
            if (reconocedor != null) reconocedor.stopListening();
            call.resolve();
        });
    }

    private void empezar(PluginCall call) {
        principal.post(() -> {
            if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                call.reject("Este móvil no tiene reconocimiento de voz", "NO_DISPONIBLE");
                return;
            }
            cerrar();
            if (pendiente != null) pendiente.reject("Cancelado", "CANCELADO");
            pendiente = call;
            reconocedor = SpeechRecognizer.createSpeechRecognizer(getContext());
            reconocedor.setRecognitionListener(new Oyente());
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, call.getString("idioma", "es-ES"));
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
            reconocedor.startListening(intent);
        });
    }

    private void cerrar() {
        if (reconocedor != null) {
            try { reconocedor.destroy(); } catch (Exception ignored) { }
            reconocedor = null;
        }
    }

    private void terminar(JSObject r, String error, String codigo) {
        PluginCall c = pendiente;
        pendiente = null;
        cerrar();
        if (c == null) return;
        if (error != null) c.reject(error, codigo);
        else c.resolve(r);
    }

    private class Oyente implements RecognitionListener {
        @Override public void onReadyForSpeech(Bundle params) { notifyListeners("estado", estado("escuchando")); }
        @Override public void onBeginningOfSpeech() { notifyListeners("estado", estado("hablando")); }
        @Override public void onRmsChanged(float rmsdB) { }
        @Override public void onBufferReceived(byte[] buffer) { }
        @Override public void onEndOfSpeech() { notifyListeners("estado", estado("pensando")); }
        @Override public void onEvent(int eventType, Bundle params) { }

        @Override
        public void onPartialResults(Bundle partial) {
            ArrayList<String> l = partial.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (l == null || l.isEmpty()) return;
            JSObject r = new JSObject();
            r.put("texto", l.get(0));
            notifyListeners("parcial", r);
        }

        @Override
        public void onResults(Bundle results) {
            ArrayList<String> l = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            JSObject r = new JSObject();
            r.put("texto", l != null && !l.isEmpty() ? l.get(0) : "");
            JSArray alt = new JSArray();
            if (l != null) for (String s : l) alt.put(s);
            r.put("alternativas", alt);
            terminar(r, null, null);
        }

        @Override
        public void onError(int error) {
            if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                JSObject r = new JSObject();
                r.put("texto", "");
                r.put("alternativas", new JSArray());
                terminar(r, null, null);
            } else if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                terminar(null, "Sin permiso para el micrófono", "SIN_PERMISO");
            } else if (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT) {
                terminar(null, "Sin conexión para reconocer la voz", "RED");
            } else {
                terminar(null, "Error del reconocimiento de voz (" + error + ")", "ERROR_" + error);
            }
        }
    }

    private JSObject estado(String e) {
        JSObject r = new JSObject();
        r.put("estado", e);
        return r;
    }
}
