# Resultados ultrareview · 2026-12-07T16:36:50.607Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/385911541989/scratchpad/apps/before/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 57b3b87 (dirty true) · Electron 44.10.0
- Carga media al empezar 32.2 / 37.2 / 29.2 · al terminar 24.6 / 33.8 / 28.8
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 508.2 () | 5103.2 () |
| nudge | evento→frame asentado | 88.5 / 164.1 | 66.4 / 91.4 |
| undo | evento→frame asentado | 25.1 / 43.5 | 42.6 / 45.9 |
| redo | evento→frame asentado | 24.5 / 101.7 | 45.3 / 56.6 |
| text-enter-edit | evento→frame asentado | 67.7 / 67.7 | 69.9 / 69.9 |
| text-type | evento→frame asentado | 7.3 / 12.9 | 10.3 / 12.2 |
| text-commit | evento→frame asentado | 109.8 / 109.8 | 216.8 / 216.8 |
| text-commit-repeat | evento→frame asentado | 41.3 / 57.9 | 157.9 / 177.8 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| nudge | 0.2 / 0.5 · 0.5 / 2 | 0.1 / 0.2 · 0.7 / 0.9 |
| undo | 0.2 / 0.6 · 0.4 / 0.6 | 0.1 / 0.3 · 0.7 / 1 |
| redo | 0.1 / 0.2 · 0.4 / 0.6 | 0.1 / 0.2 · 0.7 / 1.1 |
| text-enter-edit | 0.4 / 0.4 · 2.5 / 2.5 | 5.7 / 5.7 · 4.4 / 4.4 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 158.3 | 502.2 | 106.5 | 142 | 47.4 | 956.4 | — | — |
| 10000 | afterOpen | 150.6 | 673.8 | 102.4 | 92.1 | 47.8 | 1066.7 | 193 | 59096 |
| 10000 | afterScenarios | 149.4 | 303.6 | 84.8 | 187.5 | 45.5 | 770.8 | 40.6 | 5016 |
| 50000 | home | 166.8 | 153.4 | 92.7 | 215.8 | 50.1 | 678.8 | — | — |
| 50000 | afterOpen | 126 | 963.4 | 104 | 58.3 | 40.9 | 1292.6 | 850.9 | 231250 |
| 50000 | afterScenarios | 106.6 | 292.5 | 75.8 | 185.6 | 39.3 | 699.8 | 198.8 | 20151 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":704.3,"open":508.2,"dcl":57.4,"responseEnd":9.7,"docMsg":{"at":89.40000009536743,"bytes":1205032,"sync":3.0999999046325684,"frame":418.89999985694885,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":40,"nodes":480,"allElements":3334,"zoom":0.8640509843826294} · guardado {"saveToDiskMs":{"n":10,"p50":520.4,"p95":1388.8,"max":1435.3},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":3922,"jsEventListeners":526},"after":{"documents":5,"nodes":3919,"jsEventListeners":519}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":7379.4,"open":5103.2,"dcl":1731,"responseEnd":19.2,"docMsg":{"at":1815.0999999046326,"bytes":6027619,"sync":12.400000095367432,"frame":3288.0999999046326,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":7250,"zoom":0.7275959849357605} · guardado {"saveToDiskMs":{"n":10,"p50":140.5,"p95":576.1,"max":736.7},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":7826,"jsEventListeners":566},"after":{"documents":5,"nodes":7823,"jsEventListeners":519}} · trazas {} · errores []
