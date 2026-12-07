# Resultados ultrareview · 2026-12-07T16:38:35.012Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/385911541989/scratchpad/apps/after3/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 57b3b87 (dirty true) · Electron 44.10.0
- Carga media al empezar 24.6 / 33.8 / 28.8 · al terminar 11.2 / 27 / 26.7
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 380.9 () | 1883.2 () |
| nudge | evento→frame asentado | 24.5 / 48.2 | 38.4 / 54 |
| undo | evento→frame asentado | 24.2 / 26.4 | 32.6 / 56.7 |
| redo | evento→frame asentado | 23.8 / 69.1 | 30.6 / 37.5 |
| text-enter-edit | evento→frame asentado | 48.1 / 48.1 | 67.3 / 67.3 |
| text-type | evento→frame asentado | 11.4 / 14.8 | 13.6 / 16.1 |
| text-commit | evento→frame asentado | 37 / 37 | 112 / 112 |
| text-commit-repeat | evento→frame asentado | 32.4 / 42.3 | 97.8 / 101.7 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| nudge | 0.1 / 0.6 · 0.4 / 0.5 | 0.1 / 0.2 · 0.8 / 1 |
| undo | 0.1 / 0.5 · 0.4 / 0.7 | 0.1 / 0.3 · 0.9 / 1.8 |
| redo | 0.2 / 0.3 · 0.7 / 1 | 0.1 / 0.3 · 0.8 / 0.9 |
| text-enter-edit | 5.3 / 5.3 · 3.4 / 3.4 | 6.4 / 6.4 · 4.8 / 4.8 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 165.1 | 494.6 | 111.7 | 142.2 | 49.3 | 962.9 | — | — |
| 10000 | afterOpen | 156.1 | 652.1 | 107.8 | 140.7 | 49.4 | 1106.1 | 183.3 | 59270 |
| 10000 | afterScenarios | 149.5 | 246.4 | 82.9 | 117.9 | 44.1 | 640.8 | 41.2 | 6927 |
| 50000 | home | 134.8 | 925.6 | 125.5 | 71.7 | 45.4 | 1303 | — | — |
| 50000 | afterOpen | 134 | 920.9 | 93.1 | 67.8 | 43.9 | 1259.7 | 848.4 | 261319 |
| 50000 | afterScenarios | 143.2 | 429.5 | 89.6 | 246.4 | 44.9 | 953.6 | 52.4 | 8912 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":485.4,"open":380.9,"dcl":47.4,"responseEnd":3,"docMsg":{"at":70.90000009536743,"bytes":1205032,"sync":2.5,"frame":310,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3495,"zoom":0.8627910017967224} · guardado {"saveToDiskMs":{"n":10,"p50":75.6,"p95":354.2,"max":503},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":4114,"jsEventListeners":533},"after":{"documents":5,"nodes":4111,"jsEventListeners":519}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3252.8,"open":1883.2,"dcl":73.5,"responseEnd":1.8,"docMsg":{"at":115.39999985694885,"bytes":6027619,"sync":11.200000047683716,"frame":1767.8000001907349,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":7250,"zoom":0.7275959849357605} · guardado {"saveToDiskMs":{"n":10,"p50":132.1,"p95":489.8,"max":639.8},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":7826,"jsEventListeners":519},"after":{"documents":5,"nodes":7823,"jsEventListeners":519}} · trazas {} · errores []
