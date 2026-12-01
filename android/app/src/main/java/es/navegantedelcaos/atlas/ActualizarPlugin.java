package es.navegantedelcaos.atlas;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Botón ACTUALIZAR: descarga el APK nuevo y abre el instalador de Android, que lo pone encima
 * de la versión instalada sin perder datos (misma firma). La web decide qué versión toca.
 */
@CapacitorPlugin(name = "Actualizar")
public class ActualizarPlugin extends Plugin {

    @PluginMethod
    public void version(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject r = new JSObject();
            r.put("nombre", info.versionName);
            r.put("codigo", Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("No se pudo leer la versión", e);
        }
    }

    // Android 8+: hay que permitir que ATLAS instale apps (una sola vez).
    private boolean puedeInstalar() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void instalar(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) { call.reject("Dirección no válida"); return; }
        if (!puedeInstalar()) {
            Intent ajustes = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            ajustes.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(ajustes);
            call.reject("Permite «Instalar apps desconocidas» para ATLAS y vuelve a pulsar ACTUALIZAR", "PERMISO");
            return;
        }
        new Thread(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "actualizacion");
                dir.mkdirs();
                File apk = new File(dir, "ATLAS.apk");
                descargar(url, apk);
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                call.resolve();
            } catch (Exception e) {
                call.reject("No se pudo descargar la actualización: " + e.getMessage(), e);
            }
        }).start();
    }

    private void descargar(String direccion, File destino) throws Exception {
        String actual = direccion;
        HttpURLConnection c = null;
        // GitHub redirige a su almacén de archivos: se siguen hasta 5 saltos (solo https).
        for (int saltos = 0; saltos < 5; saltos++) {
            c = (HttpURLConnection) new URL(actual).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "ATLAS");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String sig = c.getHeaderField("Location");
                c.disconnect();
                if (sig == null || !sig.startsWith("https://")) throw new Exception("redirección no válida");
                actual = sig;
                continue;
            }
            if (code != 200) throw new Exception("HTTP " + code);
            break;
        }
        long total = c.getContentLengthLong(), hecho = 0;
        int ultimo = -1;
        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(destino)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                hecho += n;
                int pct = total > 0 ? (int) (hecho * 100 / total) : -1;
                if (pct != ultimo && pct % 5 == 0) {
                    ultimo = pct;
                    JSObject p = new JSObject();
                    p.put("porcentaje", pct);
                    notifyListeners("progreso", p);
                }
            }
        } finally {
            c.disconnect();
        }
        if (destino.length() < 100000) throw new Exception("archivo incompleto");
    }
}
