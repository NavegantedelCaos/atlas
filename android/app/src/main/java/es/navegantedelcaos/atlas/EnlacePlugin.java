package es.navegantedelcaos.atlas;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Ubicaciones que otras apps mandan a ATLAS: «Compartir» desde Google Maps (texto con enlace),
 * enlaces geo:, google.navigation: y enlaces de Google Maps. La web las recoge con pendiente()
 * al arrancar y con el evento «enlace» si llegan con la app ya abierta.
 */
@CapacitorPlugin(name = "Enlace")
public class EnlacePlugin extends Plugin {
    private String pendiente = null;

    @Override
    public void load() {
        leer(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        leer(intent);
    }

    private void leer(Intent intent) {
        if (intent == null) return;
        String texto = null;
        String accion = intent.getAction();
        if (Intent.ACTION_SEND.equals(accion)) {
            String asunto = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            String cuerpo = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (cuerpo != null) texto = (asunto != null && !cuerpo.contains(asunto)) ? asunto + "\n" + cuerpo : cuerpo;
        } else if (Intent.ACTION_VIEW.equals(accion)) {
            Uri datos = intent.getData();
            if (datos != null) texto = datos.toString();
        }
        if (texto == null || texto.trim().isEmpty()) return;
        // Que no se vuelva a procesar al recrear la actividad.
        intent.setAction(Intent.ACTION_MAIN);
        pendiente = texto;
        if (hasListeners("enlace")) {
            JSObject r = new JSObject();
            r.put("texto", texto);
            pendiente = null;
            notifyListeners("enlace", r, true);
        }
    }

    @PluginMethod
    public void pendiente(PluginCall call) {
        JSObject r = new JSObject();
        r.put("texto", pendiente);
        pendiente = null;
        call.resolve(r);
    }
}
