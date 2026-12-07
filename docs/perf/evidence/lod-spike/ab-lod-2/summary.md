# Resultados ultrareview · 2026-12-07T01:50:19.138Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/lod-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 4.2 / 5.5 / 5.3 · al terminar 5.7 / 5.7 / 5.3
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 374 () | 2964 () |
| fit-pan | evento→frame | 19 / 27.3 | 19.4 / 21.5 |
| fit-zoom | evento→frame | 35.9 / 119.6 | 35 / 113.5 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| fit-pan | 8.3 / 10.3 / 0 | 8.3 / 9.3 / 0 |
| fit-zoom | 8.4 / 34.3 / 35 | 8.4 / 33.4 / 28 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| fit-pan | 13.3 / 20.1 · 1.9 / 2.9 | 14 / 15.2 · 1.5 / 3.4 |
| fit-zoom | 16.9 / 65.2 · 2.1 / 9.1 | 14.8 / 64.3 · 3.4 / 8 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 186.7 | 563.6 | 141.4 | 185.2 | 55.5 | 1132.4 | — | — |
| 10000 | afterOpen | 189.5 | 1148.2 | 184.5 | 188.4 | 55.7 | 1766.3 | 232.6 | 151047 |
| 10000 | afterScenarios | 178.1 | 1557.6 | 167.5 | 159.1 | 50.9 | 2113.2 | 98.7 | 69550 |
| 50000 | home | 174.7 | 101.6 | 64.8 | 197.5 | 55.3 | 593.9 | — | — |
| 50000 | afterOpen | 187.2 | 2665.2 | 215.4 | 219.1 | 55.7 | 3342.6 | 243.3 | 272946 |
| 50000 | afterScenarios | 150 | 1494.5 | 145.1 | 98.3 | 46.2 | 1934.1 | 159.5 | 96640 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":534.2,"open":374,"dcl":79.5,"responseEnd":1.9,"docMsg":{"at":103,"bytes":1205032,"sync":2.5999999046325684,"frame":271,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":0,"nodes":0,"allElements":2112,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3095,"zoom":0.8627910017967224} · guardado undefined · fugas {"before":{"documents":2,"nodes":5566,"jsEventListeners":483},"after":{"documents":2,"nodes":5566,"jsEventListeners":438}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":4219.5,"open":2964,"dcl":26.8,"responseEnd":3.9,"docMsg":{"at":100.40000009536743,"bytes":6027619,"sync":13.700000047683716,"frame":2863.5999999046326,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":0,"nodes":0,"allElements":6139,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6879,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":2,"nodes":13186,"jsEventListeners":438},"after":{"documents":2,"nodes":13186,"jsEventListeners":438}} · trazas {} · errores []
