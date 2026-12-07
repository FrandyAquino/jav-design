# Resultados ultrareview · 2026-12-07T16:29:43.108Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/385911541989/scratchpad/apps/before/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 57b3b87 (dirty true) · Electron 44.10.0
- Carga media al empezar 59.1 / 39.8 / 24.3 · al terminar 39.5 / 38.2 / 25.5
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 461.5 () | 3253.4 () |
| nudge | evento→frame asentado | 28.2 / 77.8 | 103.6 / 446.7 |
| undo | evento→frame asentado | 29.2 / 35.1 | 57.6 / 76.7 |
| redo | evento→frame asentado | 30.5 / 34.6 | 77 / 160 |
| text-enter-edit | evento→frame asentado | 67.3 / 67.3 | 85.7 / 85.7 |
| text-type | evento→frame asentado | 12.1 / 13.2 | 10 / 12.7 |
| text-commit | evento→frame asentado | 50.6 / 50.6 | 333.3 / 333.3 |
| text-commit-repeat | evento→frame asentado | 42.6 / 50.1 | 182.6 / 288.2 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| nudge | 0.2 / 0.6 · 0.4 / 0.7 | 0.1 / 0.3 · 1 / 1.3 |
| undo | 0.2 / 0.5 · 0.6 / 0.9 | 0.1 / 0.2 · 0.9 / 1.1 |
| redo | 0.2 / 0.5 · 0.6 / 0.7 | 0.2 / 0.2 · 1 / 1.2 |
| text-enter-edit | 4.3 / 4.3 · 3.6 / 3.6 | 1 / 1 · 3.4 / 3.4 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 154 | 370.9 | 85.8 | 85.2 | 47.4 | 743.3 | — | — |
| 10000 | afterOpen | 158.9 | 721.6 | 113.9 | 86.1 | 47.5 | 1128 | 187.2 | 57883 |
| 10000 | afterScenarios | 145.5 | 242 | 81.6 | 132.1 | 44 | 645.2 | 48 | 6726 |
| 50000 | home | 136.2 | 859.4 | 86.6 | 95.6 | 45.7 | 1223.5 | — | — |
| 50000 | afterOpen | 105.5 | 1662.2 | 77 | 53.4 | 35.6 | 1933.7 | 755 | 235257 |
| 50000 | afterScenarios | 106.5 | 292.2 | 74.4 | 219.2 | 39.8 | 732.1 | 152.6 | 19619 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":812.6,"open":461.5,"dcl":81.5,"responseEnd":4.5,"docMsg":{"at":120,"bytes":1205032,"sync":5.5,"frame":341.5,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":40,"nodes":480,"allElements":3334,"zoom":0.8640509843826294} · guardado {"saveToDiskMs":{"n":10,"p50":41.7,"p95":262.1,"max":436},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":3922,"jsEventListeners":526},"after":{"documents":5,"nodes":3919,"jsEventListeners":519}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":5613.8,"open":3253.4,"dcl":76,"responseEnd":3.4,"docMsg":{"at":142.60000014305115,"bytes":6027619,"sync":15.799999952316284,"frame":3110.899999856949,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":7250,"zoom":0.7275959849357605} · guardado {"saveToDiskMs":{"n":10,"p50":775.6,"p95":1562.7,"max":1740.7},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":7826,"jsEventListeners":562},"after":{"documents":5,"nodes":7823,"jsEventListeners":519}} · trazas {} · errores []
