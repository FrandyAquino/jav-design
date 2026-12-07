# Resultados ultrareview · 2026-12-07T16:31:36.045Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/385911541989/scratchpad/apps/after3/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 57b3b87 (dirty true) · Electron 44.10.0
- Carga media al empezar 39.5 / 38.2 / 25.5 · al terminar 41.4 / 38.7 / 27.2
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 447.1 () | 1732.9 () |
| nudge | evento→frame asentado | 30.3 / 57.2 | 114.6 / 259.3 |
| undo | evento→frame asentado | 28.3 / 32.8 | 42.1 / 65.7 |
| redo | evento→frame asentado | 32.8 / 47.6 | 41.4 / 111.2 |
| text-enter-edit | evento→frame asentado | 68 / 68 | 65.6 / 65.6 |
| text-type | evento→frame asentado | 9.1 / 17.2 | 9.6 / 12.3 |
| text-commit | evento→frame asentado | 109.7 / 109.7 | 215.2 / 215.2 |
| text-commit-repeat | evento→frame asentado | 45.5 / 75.7 | 117 / 166.8 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| nudge | 0.2 / 0.3 · 0.5 / 0.8 | 0.1 / 0.4 · 0.9 / 1.1 |
| undo | 0.2 / 0.3 · 0.5 / 0.7 | 0.1 / 0.3 · 1 / 1.2 |
| redo | 0.2 / 0.4 · 0.5 / 0.8 | 0.2 / 0.2 · 0.9 / 1.1 |
| text-enter-edit | 1.2 / 1.2 · 2.2 / 2.2 | 0.9 / 0.9 · 2.7 / 2.7 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 162 | 503.2 | 109.9 | 131.4 | 49.3 | 955.8 | — | — |
| 10000 | afterOpen | 164.1 | 631.5 | 96.9 | 132.4 | 49.6 | 1074.5 | 187.9 | 59097 |
| 10000 | afterScenarios | 81 | 191.9 | 62.3 | 121.3 | 32.3 | 488.8 | 40.9 | 6735 |
| 50000 | home | 147.5 | 1334.2 | 135.1 | 110.7 | 46.5 | 1774 | — | — |
| 50000 | afterOpen | 134.3 | 1209.7 | 90 | 72.1 | 44.4 | 1550.5 | 822.8 | 256209 |
| 50000 | afterScenarios | 142.9 | 328.8 | 84 | 294.9 | 43.9 | 894.5 | 63.9 | 8919 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":807,"open":447.1,"dcl":63.1,"responseEnd":2.8,"docMsg":{"at":93.5,"bytes":1205032,"sync":2.799999952316284,"frame":353.60000014305115,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24093,"zoom":0.052542999386787415} · tras encajar {"roots":40,"nodes":480,"allElements":3334,"zoom":0.8640509843826294} · guardado {"saveToDiskMs":{"n":10,"p50":294.2,"p95":604,"max":737.7},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":3922,"jsEventListeners":533},"after":{"documents":5,"nodes":3919,"jsEventListeners":519}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3731.3,"open":1732.9,"dcl":128.7,"responseEnd":15.6,"docMsg":{"at":179.90000009536743,"bytes":6027619,"sync":11,"frame":1553,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":7250,"zoom":0.7275959849357605} · guardado {"saveToDiskMs":{"n":10,"p50":1337.7,"p95":2215.7,"max":2350.5},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":7826,"jsEventListeners":526},"after":{"documents":5,"nodes":7823,"jsEventListeners":519}} · trazas {} · errores []
