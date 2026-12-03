# ATLAS

Navegación para el coche con estética táctica: mapa negro, modo nocturno rojo, modo sigilo (solo la próxima maniobra), voz en español, avisos de radares fijos y registro automático de cada recorrido en la bóveda Cortex.

- **App:** `docs/` (web instalable, publicada en GitHub Pages: https://navegantedelcaos.github.io/atlas/).
- **Servidor del PC:** `servidor/servidor.mjs` recibe los recorridos del móvil y escribe en `Cortex/Recorridos/<USUARIO>/<año>/<año-mes>/` una nota por recorrido (con su traza `.gpx` y un mapa `.svg`) y una nota diaria `<año-mes-día>.md` con los recorridos y kilómetros de ese día.

## Usuarios
Cada recorrido lleva el código de quien conduce (Ajustes → **USUARIO**, por ejemplo `CRV003`). La lista está en `Cortex/ATLAS/usuarios.json` (viene con CRV003) y solo se cambia desde el PC: `POST /api/usuarios` con `{"id":"ABC001","nombre":"…"}` (o `"activo": false` para dar de baja). El PC rechaza recorridos de usuarios que no están dados de alta, y el móvil los guarda hasta que se resuelva. Sin usuario puesto, los recorridos se graban igual pero no se envían. Los recorridos sueltos de versiones anteriores se pasan solos al primer usuario de la lista al arrancar el servidor.

`GET /api/recorridos?usuario=CRV003&desde=2026-12-01&hasta=2026-12-31` (solo desde el PC) devuelve la lista por usuario y fecha. La capa «Recorridos» de ONIX admite filtrar por usuario.
- **Radares:** `herramientas/actualizar-radares.mjs` renueva la copia incluida (`docs/datos/radares-es.json`). Además, el móvil los actualiza solo cada semana.

## Fuentes (todas libres, sin clave)
| Qué | Servicio |
|---|---|
| Mapa | OpenFreeMap (teselas de OpenStreetMap), estilo propio |
| Rutas | OSRM (servidor público de demostración) |
| Buscador | Photon (komoot) |
| Radares | OpenStreetMap `highway=speed_camera` vía Overpass |

Límites: sin tráfico en tiempo real; sin radares móviles (no hay fuente abierta); el servidor público de OSRM es de demostración, sin garantías de disponibilidad.

## App Android (recomendada)
La misma app empaquetada con Capacitor (`android/`): sigue recibiendo el GPS y hablando con la pantalla apagada o en otra app (notificación fija «ATLAS en marcha»), mantiene la pantalla encendida y funciona sin el navegador.
- Cada cambio en `main` compila el APK con GitHub Actions y lo publica en **Releases** (`ATLAS.apk`).
- Instalar: abre https://github.com/NavegantedelCaos/atlas/releases/latest en el móvil, descarga `ATLAS.apk`, permite «instalar apps desconocidas» a Chrome y ábrelo. Las versiones nuevas se instalan encima.
- Firma: con los secretos `ATLAS_KEYSTORE_B64`, `ATLAS_KEYSTORE_PASSWORD`, `ATLAS_KEY_ALIAS` y `ATLAS_KEY_PASSWORD` se usa una clave privada; sin ellos, la clave pública `android/atlas-publica.jks` (vale para uso personal). Cambiar de clave obliga a desinstalar una vez.
- Desarrollo: `npm ci && npx cap sync android` y abrir `android/` en Android Studio.

## Puesta en marcha en el móvil (web, Android)
1. Abre la dirección en Chrome → menú ⋮ → **Instalar aplicación**. Acepta la ubicación.
2. **Abrir sola al conectar el coche:** en Samsung, *Modos y rutinas* → nueva rutina → *Si:* dispositivo Bluetooth del coche conectado → *Entonces:* abrir app → ATLAS. En otros Android, lo mismo con Tasker o «Rutinas» de Google.
3. **Ajustes → Dirección del PC:** la dirección HTTPS de Tailscale del PC (ver abajo). Los viajes se guardan en el móvil y se envían solos cuando lo encuentra.

## PC
- `Iniciar servidor ATLAS.cmd` arranca el servidor (puerto 4949).
- Para recibir viajes fuera de casa: `tailscale serve --bg --https=8443 4949` y usar `https://<pc>.<red>.ts.net:8443` en el móvil.

## Voz
Ajustes → **Estilo de voz**: RADIO (por defecto: estática al abrir canal, frases de operador y pitido de cierre) o NORMAL. En **Voz del sistema** se elige cualquier voz española instalada en el móvil; **Probar voz** la escucha.

## Enlaces
- `?destino=Burgos` abre la app y arranca la ruta al primer resultado.
- `?pc=https://…` guarda la dirección del PC.

## Pruebas
Ajustes → **Simular conducción** recorre la ruta elegida sin moverse de casa. Lo simulado no se graba ni se envía a Cortex. Los recorridos pendientes se pueden borrar desde **Recorridos**.
