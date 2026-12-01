package es.navegantedelcaos.atlas;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private boolean notificacionesPedidas = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(EnlacePlugin.class); // ubicaciones que llegan de otras apps
        registerPlugin(EscuchaPlugin.class); // reconocimiento de voz del asistente
        registerPlugin(ActualizarPlugin.class); // botón ACTUALIZAR (descarga e instala el APK nuevo)
        super.onCreate(savedInstanceState);
        // La voz y los pitidos suenan aunque nadie toque la pantalla (p. ej. al abrirse con el Bluetooth del coche).
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        // Android 13+: permiso para la notificación fija del GPS en segundo plano. Se pide solo cuando la
        // ubicación ya está concedida, para no pisar el diálogo de ubicación que abre la app al arrancar.
        if (!notificacionesPedidas && Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            notificacionesPedidas = true;
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
        }
    }
}
