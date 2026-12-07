# Resultados ultrareview · 2026-12-07T16:35:08.467Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/385911541989/scratchpad/apps/after3/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 57b3b87 (dirty true) · Electron 44.10.0
- Carga media al empezar 35 / 38.2 / 28.4 · al terminar 32.2 / 37.2 / 29.2
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 568.8 () | 1606 () |
| nudge | evento→frame asentado | 30 / 101.7 | 36.4 / 121.4 |
| undo | evento→frame asentado | 23.2 / 30.2 | 27.5 / 31.4 |
| redo | evento→frame asentado | 23.8 / 58 | 31 / 50.2 |
| text-enter-edit | evento→frame asentado | 75.2 / 75.2 | 52.8 / 52.8 |
| text-type | evento→frame asentado | 8.5 / 10.9 | 10.4 / 11.6 |
| text-commit | evento→frame asentado | 45.4 / 45.4 | 104.3 / 104.3 |
| text-commit-repeat | evento→frame asentado | 43.1 / 48.5 | 99.5 / 167.1 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| nudge | 0.1 / 0.6 · 0.5 / 0.7 | 0.2 / 0.2 · 0.5 / 1.1 |
| undo | 0.1 / 0.6 · 0.4 / 0.5 | 0.2 / 0.2 · 0.7 / 1 |
| redo | 0.1 / 0.2 · 0.4 / 0.5 | 0.1 / 0.3 · 0.6 / 0.9 |
| text-enter-edit | 0.4 / 0.4 · 2 / 2 | 2.4 / 2.4 · 2 / 2 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 185.8 | 522.5 | 116.7 | 174.3 | 55 | 1054.3 | — | — |
| 10000 | afterOpen | 178.5 | 755 | 119.2 | 162 | 50.9 | 1265.6 | 199.2 | 59005 |
| 10000 | afterScenarios | 153 | 300.5 | 87.2 | 174.5 | 45.2 | 760.4 | 48.6 | 9289 |
| 50000 | home | 165.1 | 1541.3 | 117.9 | 164.4 | 48.3 | 2037 | — | — |
| 50000 | afterOpen | 148.1 | 2051.9 | 117.5 | 86 | 46.5 | 2450 | 857 | 261197 |
| 50000 | afterScenarios | 142 | 337.8 | 85.7 | 265.3 | 44.3 | 875.1 | 76.5 | 13219 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":787.2,"open":568.8,"dcl":65,"responseEnd":7.4,"docMsg":{"at":101.70000004768372,"bytes":1205032,"sync":5,"frame":467.09999990463257,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":40,"nodes":480,"allElements":3334,"zoom":0.8640509843826294} · guardado {"saveToDiskMs":{"n":10,"p50":146.3,"p95":527.6,"max":721.2},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":3922,"jsEventListeners":533},"after":{"documents":5,"nodes":3919,"jsEventListeners":519}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3252.2,"open":1606,"dcl":56.7,"responseEnd":3.5,"docMsg":{"at":137.5,"bytes":6027619,"sync":10.699999809265137,"frame":1761.1999998092651,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":7250,"zoom":0.7275959849357605} · guardado {"saveToDiskMs":{"n":10,"p50":500.5,"p95":764.4,"max":955.4},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":7826,"jsEventListeners":541},"after":{"documents":5,"nodes":7823,"jsEventListeners":519}} · trazas {} · errores []
