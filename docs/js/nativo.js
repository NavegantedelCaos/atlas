// Puente con la app Android (Capacitor). En el navegador todo queda en null y se usa la web normal.
// Ojo: el puente nativo de Capacitor no trae registerPlugin; hay que usar el de @capacitor/core
// (copiado en vendor/), que además sabe llamar a los métodos con «callback» como addWatcher.
import { Capacitor, CapacitorHttp, registerPlugin } from '../vendor/capacitor-core.js';

let esNativa = false;
try { esNativa = Capacitor.isNativePlatform(); } catch { esNativa = false; }
export const nativa = esNativa;

function plugin(nombre) {
  if (!nativa) return null;
  try { return Capacitor.isPluginAvailable(nombre) ? registerPlugin(nombre) : null; } catch { return null; }
}

export const GeoNativo = plugin('BackgroundGeolocation');
export const Despierta = plugin('KeepAwake');
export const VozNativa = plugin('TextToSpeech');
export const Enlace = plugin('Enlace'); // ubicaciones compartidas desde otras apps
export const Escucha = plugin('Escucha'); // reconocimiento de voz (asistente)
export const Actualizar = plugin('Actualizar'); // botón ACTUALIZAR
export const HttpNativo = nativa ? CapacitorHttp : null; // HTTP sin CORS (enlaces cortos de Maps)
