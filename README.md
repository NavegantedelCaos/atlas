# ATLAS

Navegación para el coche con estética táctica: mapa negro, modo nocturno rojo, modo sigilo (solo la próxima maniobra), voz en español, avisos de radares fijos y registro automático de cada recorrido en la bóveda Cortex.

- **App:** `docs/` (web instalable, publicada en GitHub Pages: https://navegantedelcaos.github.io/atlas/).
- **Servidor del PC:** `servidor/servidor.mjs` recibe los recorridos del móvil y escribe en `Cortex/Recorridos` una nota, su traza `.gpx` y un mapa `.svg`.
- **Radares:** `herramientas/actualizar-radares.mjs` renueva la copia incluida (`docs/datos/radares-es.json`). Además, el móvil los actualiza solo cada semana.

## Fuentes (todas libres, sin clave)
| Qué | Servicio |
|---|---|
| Mapa | OpenFreeMap (teselas de OpenStreetMap), estilo propio |
| Rutas | OSRM (servidor público de demostración) |
| Buscador | Photon (komoot) |
| Radares | OpenStreetMap `highway=speed_camera` vía Overpass |

Límites: sin tráfico en tiempo real; sin radares móviles (no hay fuente abierta); el servidor público de OSRM es de demostración, sin garantías de disponibilidad.

## Puesta en marcha en el móvil (Android)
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
