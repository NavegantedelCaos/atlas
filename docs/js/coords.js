// Coordenadas: UTM y MGRS (WGS84) y grados decimales. Sin dependencias.
const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996;
const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
const rad = (g) => (g * Math.PI) / 180;

export function utm(lat, lon) {
  let zona = Math.floor((lon + 180) / 6) + 1;
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) zona = 32; // Noruega
  if (lat >= 72 && lat < 84) { // Svalbard
    if (lon >= 0 && lon < 9) zona = 31; else if (lon >= 9 && lon < 21) zona = 33;
    else if (lon >= 21 && lon < 33) zona = 35; else if (lon >= 33 && lon < 42) zona = 37;
  }
  const l0 = rad((zona - 1) * 6 - 180 + 3), fi = rad(lat), la = rad(lon);
  const N = a / Math.sqrt(1 - e2 * Math.sin(fi) ** 2), T = Math.tan(fi) ** 2, C = ep2 * Math.cos(fi) ** 2;
  const A = Math.cos(fi) * (la - l0);
  const M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * fi - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * fi)
    + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * fi) - (35 * e2 ** 3 / 3072) * Math.sin(6 * fi));
  const este = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
  let norte = k0 * (M + N * Math.tan(fi) * (A ** 2 / 2 + (5 - T + 9 * C + 4 * C ** 2) * A ** 4 / 24 + (61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6 / 720));
  if (lat < 0) norte += 10000000;
  const banda = 'CDEFGHJKLMNPQRSTUVWXX'[Math.max(0, Math.min(20, Math.floor((lat + 80) / 8)))];
  return { zona, banda, este, norte };
}

// MGRS con precisión de 1 m (5 + 5 cifras): «30T VK 40123 74567».
export function mgrs(lat, lon) {
  if (lat < -80 || lat > 84) return '—';
  const u = utm(lat, lon);
  const col = ['STUVWXYZ', 'ABCDEFGH', 'JKLMNPQR'][u.zona % 3];
  const fila = 'ABCDEFGHJKLMNPQRSTUV';
  const e100 = Math.floor(u.este / 100000), n100 = Math.floor(u.norte / 100000) % 20;
  const letraCol = col[e100 - 1];
  const letraFila = fila[(n100 + (u.zona % 2 === 0 ? 5 : 0)) % 20];
  const cinco = (v) => String(Math.floor(v % 100000)).padStart(5, '0');
  return `${u.zona}${u.banda} ${letraCol}${letraFila} ${cinco(u.este)} ${cinco(u.norte)}`;
}

export function textoUtm(lat, lon) {
  const u = utm(lat, lon);
  return `${u.zona}${u.banda} ${Math.floor(u.este)}E ${Math.floor(u.norte)}N`;
}

export function textoGrados(lat, lon) {
  return `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(5)}° ${lon >= 0 ? 'E' : 'O'}`;
}
