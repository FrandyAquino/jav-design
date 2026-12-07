# Resultados ultrareview · 2026-12-07T16:33:23.862Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/385911541989/scratchpad/apps/before/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 57b3b87 (dirty true) · Electron 44.10.0
- Carga media al empezar 40.9 / 38.7 / 27.2 · al terminar 34.8 / 38.2 / 28.4
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 533.5 () | 1580.6 () |
| nudge | evento→frame asentado | 33.3 / 247.2 | 77 / 142.9 |
| undo | evento→frame asentado | 27.1 / 49.9 | 53.1 / 61.2 |
| redo | evento→frame asentado | 23.7 / 54.4 | 45.1 / 50.1 |
| text-enter-edit | evento→frame asentado | 42.3 / 42.3 | 51.9 / 51.9 |
| text-type | evento→frame asentado | 9.1 / 14.9 | 10.4 / 11.7 |
| text-commit | evento→frame asentado | 65.9 / 65.9 | 180.8 / 180.8 |
| text-commit-repeat | evento→frame asentado | 39.5 / 64.8 | 142.1 / 149.8 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| nudge | 0.2 / 0.5 · 0.4 / 0.5 | 0.1 / 0.2 · 0.9 / 1 |
| undo | 0.1 / 2 · 0.4 / 1 | 0.2 / 0.3 · 0.8 / 1.2 |
| redo | 0.1 / 0.2 · 0.4 / 0.5 | 0.1 / 0.2 · 0.8 / 0.9 |
| text-enter-edit | 0.5 / 0.5 · 1.8 / 1.8 | 2.4 / 2.4 · 2 / 2 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 166.4 | 530.3 | 104.9 | 142 | 47.7 | 991.3 | — | — |
| 10000 | afterOpen | 145.9 | 763.8 | 105.2 | 70.6 | 45.5 | 1131 | 188.7 | 59271 |
| 10000 | afterScenarios | 135.1 | 226.4 | 80.4 | 116.1 | 44.1 | 602.1 | 38.8 | 5015 |
| 50000 | home | 160.2 | 1192.6 | 120.6 | 129.2 | 47.9 | 1650.5 | — | — |
| 50000 | afterOpen | 159.4 | 2078.8 | 115.7 | 129.9 | 48.2 | 2532 | 844.8 | 261323 |
| 50000 | afterScenarios | 145.6 | 488.4 | 88.4 | 315.3 | 44.1 | 1081.8 | 223 | 20151 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":729.4,"open":533.5,"dcl":66.7,"responseEnd":10.1,"docMsg":{"at":92.90000009536743,"bytes":1205032,"sync":2.5999999046325684,"frame":440.59999990463257,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":40,"nodes":480,"allElements":3334,"zoom":0.8640509843826294} · guardado {"saveToDiskMs":{"n":10,"p50":207.9,"p95":1014.7,"max":1171.9},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":3922,"jsEventListeners":526},"after":{"documents":5,"nodes":3919,"jsEventListeners":519}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3787.9,"open":1580.6,"dcl":87.7,"responseEnd":4,"docMsg":{"at":130.60000014305115,"bytes":6027619,"sync":10.699999809265137,"frame":1450,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":7250,"zoom":0.7275959849357605} · guardado {"saveToDiskMs":{"n":10,"p50":145.7,"p95":590.9,"max":771.5},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":7826,"jsEventListeners":657},"after":{"documents":5,"nodes":7823,"jsEventListeners":519}} · trazas {} · errores []
