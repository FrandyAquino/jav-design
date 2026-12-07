# Resultados ultrareview · 2026-12-06T23:49:36.439Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 782decc (dirty true) · Electron 44.10.0
- Carga media al empezar 3.7 / 3.4 / 3.3 · al terminar 3.1 / 3.3 / 3.2
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 110 (96–124) | 325.2 (319.9–330.4) |
| select | evento→frame asentado | 31.4 / 38.4 | 27.7 / 32.1 |
| select-root | evento→frame asentado | 31 / 33.6 | 31.7 / 32.8 |
| nudge | evento→frame asentado | 26 / 35.8 | 24.6 / 48.4 |
| text-enter-edit | evento→frame asentado | 47.8 / 47.8 | 41.2 / 41.2 |
| text-type | evento→frame asentado | 11.3 / 12.8 | 13.7 / 15.3 |
| text-commit | evento→frame asentado | 31.9 / 31.9 | 36.6 / 36.6 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 |
|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 |
|---|---|---|
| select | 4.4 / 5.5 · 12.3 / 13.8 | 5.3 / 6.3 · 9.1 / 10 |
| select-root | 3.2 / 3.5 · 11.7 / 13.8 | 4.7 / 5.2 · 12 / 14.7 |
| nudge | 0.3 / 0.4 · 0.8 / 1.1 | 0.1 / 0.2 · 0.3 / 0.7 |
| text-enter-edit | 4.8 / 4.8 · 13.2 / 13.2 | 5.4 / 5.4 · 9.3 / 9.3 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 181 | 225.5 | 109 | 160.7 | 54.8 | 730.9 | — | — |
| 1000 | afterOpen | 186.6 | 272 | 115.6 | 161.1 | 55.1 | 790.3 | 41.1 | 8746.5 |
| 1000 | afterScenarios | 187.9 | 328.6 | 118.7 | 179.1 | 55.2 | 869.4 | 27.4 | 4953 |
| 10000 | home | 187.9 | 512.1 | 142.6 | 184.5 | 55 | 1081.9 | — | — |
| 10000 | afterOpen | 188.7 | 777.2 | 150.4 | 187 | 55.4 | 1358.6 | 186.7 | 59117.5 |
| 10000 | afterScenarios | 189.1 | 813.3 | 140.5 | 230.3 | 55.4 | 1428.5 | 45.7 | 6121 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":115,"open":96,"dcl":33.3,"responseEnd":2,"docMsg":{"at":50.200000047683716,"bytes":132340,"sync":0.5999999046325684,"frame":45.799999952316284,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":2133,"zoom":0.7628819942474365} · guardado {"saveToDiskMs":{"n":10,"p50":13.1,"p95":193.1,"max":336.7},"docFileMB":0.3} · fugas {"before":{"documents":5,"nodes":2617,"jsEventListeners":538},"after":{"documents":5,"nodes":2615,"jsEventListeners":480}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":467.4,"open":319.9,"dcl":39.3,"responseEnd":1.4,"docMsg":{"at":64.89999985694885,"bytes":1205032,"sync":2.299999952316284,"frame":255,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3285,"zoom":0.8627910017967224} · guardado {"saveToDiskMs":{"n":10,"p50":41.6,"p95":266.1,"max":423.5},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":3817,"jsEventListeners":548},"after":{"documents":5,"nodes":3815,"jsEventListeners":480}} · trazas {} · errores []
