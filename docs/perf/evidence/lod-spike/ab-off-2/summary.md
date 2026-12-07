# Resultados ultrareview · 2026-12-07T01:49:09.651Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/lod-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 4.1 / 5.9 / 5.4 · al terminar 4.2 / 5.5 / 5.3
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 391 () | 2839.4 () |
| fit-pan | evento→frame | 66.9 / 93.8 | 163.5 / 223.9 |
| fit-zoom | evento→frame | 111.6 / 137.7 | 149.5 / 301 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| fit-pan | 16.6 / 26.6 / 125 | 33.3 / 83.4 / 260 |
| fit-zoom | 16.7 / 58.4 / 86 | 16.5 / 108.6 / 96 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| fit-pan | 38.5 / 55.1 · 0.9 / 1.2 | 103.5 / 150.7 · 2.4 / 8.8 |
| fit-zoom | 64.6 / 86 · 1.2 / 7 | 84.3 / 161 · 7.3 / 19.7 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 184.9 | 383.6 | 111.2 | 184.5 | 55 | 919.2 | — | — |
| 10000 | afterOpen | 187.2 | 791.6 | 173.6 | 187.6 | 55.6 | 1395.6 | 187.7 | 58282 |
| 10000 | afterScenarios | 187.6 | 1761.5 | 156 | 187.6 | 55.7 | 2348.4 | 106.7 | 29389 |
| 50000 | home | 175.1 | 95 | 64.8 | 197.2 | 54.5 | 586.6 | — | — |
| 50000 | afterOpen | 186.4 | 1376.7 | 162.3 | 218.8 | 55.5 | 1999.7 | 426.8 | 130583 |
| 50000 | afterScenarios | 158.4 | 2510.2 | 109.1 | 110.9 | 46.9 | 2935.5 | 233.7 | 67485 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":647.2,"open":391,"dcl":75.8,"responseEnd":6.3,"docMsg":{"at":110.90000009536743,"bytes":1205032,"sync":2.700000047683716,"frame":280.09999990463257,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24096,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3080,"zoom":0.8627910017967224} · guardado undefined · fugas {"before":{"documents":1,"nodes":3580,"jsEventListeners":494},"after":{"documents":1,"nodes":3580,"jsEventListeners":438}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":4104.9,"open":2839.4,"dcl":23.6,"responseEnd":3.4,"docMsg":{"at":90.5,"bytes":6027619,"sync":13.599999904632568,"frame":2748.899999856949,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87216,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6836,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7292,"jsEventListeners":581},"after":{"documents":1,"nodes":7292,"jsEventListeners":581}} · trazas {} · errores []
