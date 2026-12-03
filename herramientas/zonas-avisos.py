# Genera docs/datos/zonas-avisos-es.json: zonas de aviso meteorológico de AEMET (códigos EMMA_ID de
# Meteoalarm) simplificadas para el móvil. Origen: geocodes.json del paquete Python «meteoalarm» (MIT).
# Uso: pip download --no-deps meteoalarm, descomprimir el .whl y:
#   python3 herramientas/zonas-avisos.py ruta/a/geocodes.json docs/datos/zonas-avisos-es.json
import json, sys

def rdp(p, tol):
    if len(p) < 3: return p
    (x1, y1), (x2, y2) = p[0], p[-1]
    dx, dy = x2 - x1, y2 - y1
    n = (dx * dx + dy * dy) ** 0.5 or 1e-12
    i, dmax = 0, 0
    for k in range(1, len(p) - 1):
        d = abs(dy * p[k][0] - dx * p[k][1] + x2 * y1 - y2 * x1) / n
        if d > dmax: i, dmax = k, d
    if dmax <= tol: return [p[0], p[-1]]
    return rdp(p[:i + 1], tol)[:-1] + rdp(p[i:], tol)

def anillo(r, tol):
    s = rdp(r, tol)
    if len(s) < 4: s = r[:: max(1, len(r) // 4)] + [r[0]]
    return [[round(x, 3), round(y, 3)] for x, y in s]

def poligonos(g):
    return [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']

d = json.load(open(sys.argv[1]))
salida = []
for f in d['features']:
    pr = f['properties']
    if pr.get('type') != 'EMMA_ID' or not str(pr.get('code', '')).startswith('ES'): continue
    polis = []
    for poli in poligonos(f['geometry']):
        ext = anillo(poli[0], 0.008)
        if len(ext) >= 4: polis.append([ext])
    salida.append({'type': 'Feature', 'properties': {'id': pr['code'], 'nombre': pr['name']},
                   'geometry': {'type': 'MultiPolygon', 'coordinates': polis}})
json.dump({'type': 'FeatureCollection', 'fuente': 'Meteoalarm/EUMETNET EMMA_ID (paquete meteoalarm, MIT)', 'features': salida},
          open(sys.argv[2], 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(salida), 'zonas')
