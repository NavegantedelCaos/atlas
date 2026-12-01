package es.navegantedelcaos.atlas;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/**
 * Entrada propia para «Compartir» (texto o enlace desde Google Maps u otras apps). Algunas capas de
 * fabricante filtran la hoja de compartir cuando la actividad principal es singleTask; esta actividad
 * ligera aparece siempre y reenvía lo recibido a MainActivity.
 */
public class CompartirActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent recibido = getIntent();
        Intent i = new Intent(this, MainActivity.class);
        i.setAction(recibido.getAction());
        if (recibido.getData() != null) i.setData(recibido.getData());
        if (recibido.getType() != null) i.setDataAndType(recibido.getData(), recibido.getType());
        if (recibido.getExtras() != null) i.putExtras(recibido.getExtras());
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        startActivity(i);
        finish();
    }
}
