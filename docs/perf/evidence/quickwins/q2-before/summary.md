# Resultados ultrareview · 2026-12-06T22:05:00.865Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/before-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 0a03feb (dirty true) · Electron 44.10.0
- Carga media al empezar 2.5 / 3.1 / 4 · al terminar 4.8 / 5.8 / 5.1
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 103 (98.7–107.3) | 436.4 (434.2–438.5) | 4719.3 (4468.5–4970) |
| pan | evento→frame | 17.4 / 26.5 | 22.1 / 33.9 | 201.3 / 237.7 |
| zoom | evento→frame | 17.5 / 26.8 | 23.2 / 33.5 | 191.6 / 230.3 |
| hover | evento→frame | 8.6 / 11.4 | 11.1 / 16.5 | 171.6 / 226.3 |
| select | evento→frame asentado | 22.4 / 30.8 | 28.5 / 33.6 | 361.3 / 444.1 |
| select-root | evento→frame asentado | 25 / 32.2 | 29.8 / 32.6 | 351.2 / 420.2 |
| shift-select | evento→frame asentado | 23.6 / 28.1 | 26.7 / 33.1 | 351.5 / 396.4 |
| drag | evento→frame | 8.8 / 11.3 | 11 / 17.6 | 184.3 / 218.1 |
| nudge | evento→frame asentado | 23.8 / 107.3 | 26.2 / 113.1 | 263.1 / 419.5 |
| text-enter-edit | evento→frame asentado | 32.8 / 32.8 | 52.3 / 52.3 | 944 / 944 |
| text-type | evento→frame asentado | 11.9 / 14.1 | 12.3 / 14.6 | 12.5 / 33 |
| text-commit | evento→frame asentado | 29 / 29 | 45 / 45 | 480.9 / 480.9 |
| palette-open | evento→frame asentado | 15.8 / 25.5 | 22 / 33.8 | 196.6 / 480 |
| palette-type | evento→frame asentado | 12 / 15 | 11.9 / 14.5 | 13 / 16 |
| zoom-to-fit | evento→frame asentado | 56.2 / 56.2 | 470.9 / 470.9 | 5826.4 / 5826.4 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|
| pan | 8.3 / 9.8 / 0 | 8.3 / 10.3 / 1 | 8.4 / 196.4 / 120.5 |
| zoom | 8.3 / 9.8 / 0.5 | 8.3 / 10.3 / 0 | 8.4 / 195.3 / 60 |
| hover | 8.3 / 9.7 / 0 | 8.3 / 10.3 / 0 | 8.4 / 208.1 / 88.5 |
| drag | 8.3 / 9.8 / 0.5 | 8.3 / 10.3 / 1.5 | 8.4 / 195.9 / 192 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|
| pan | 14 / 22.2 · 0.8 / 1.1 | 14.2 / 26.1 · 4.6 / 6.1 | 14.7 / 30 · 178.8 / 212.9 |
| zoom | 13.8 / 21.4 · 1.2 / 3.1 | 14.9 / 25.7 · 4.9 / 6.1 | 13.8 / 28.6 · 170.1 / 210.3 |
| hover | 5.6 / 8.1 · 0.8 / 1.5 | 6.1 / 10.4 · 4.4 / 6.1 | 6 / 9.6 · 163.2 / 216 |
| select | 3.3 / 4.8 · 9.1 / 12.7 | 2.6 / 3.1 · 8.8 / 13.1 | 3 / 3.2 · 177.7 / 224 |
| select-root | 2.8 / 3.2 · 11.8 / 13.3 | 1.8 / 2.1 · 10.4 / 12.6 | 2.7 / 3 · 177.9 / 215.4 |
| shift-select | 3 / 3.3 · 4.2 / 5.6 | 2.5 / 2.8 · 6.4 / 7.3 | 6.2 / 6.5 · 167.2 / 193.8 |
| drag | 5.4 / 7.4 · 1 / 1.3 | 3.8 / 10.3 · 5.1 / 6.3 | 5.1 / 9.8 · 175.3 / 207.6 |
| nudge | 0.2 / 0.4 · 0.7 / 0.8 | 0.1 / 0.3 · 0.4 / 0.6 | 0.3 / 0.6 · 1.3 / 1.7 |
| text-enter-edit | 3.2 / 3.2 · 8.5 / 8.5 | 2.6 / 2.6 · 8.7 / 8.7 | 6.4 / 6.4 · 190.5 / 190.5 |
| palette-open | 0.3 / 0.3 · 0.7 / 0.8 | 0.2 / 0.3 · 0.9 / 1 | 0.2 / 0.4 · 1.1 / 1.7 |
| zoom-to-fit | 0.3 / 0.3 · 0.7 / 0.7 | 0.2 / 0.2 · 0.8 / 0.8 | 0.2 / 0.2 · 1.5 / 1.5 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 181.4 | 218 | 108.5 | 160.1 | 54.7 | 722.5 | — | — |
| 1000 | afterOpen | 185.4 | 264.8 | 112.6 | 160.6 | 55.1 | 778.5 | 40.6 | 8848 |
| 1000 | afterScenarios | 173.4 | 324.9 | 119.4 | 136.5 | 51.2 | 805.3 | 23.1 | 4456 |
| 10000 | home | 173.4 | 94.4 | 65.6 | 177.8 | 54 | 565.2 | — | — |
| 10000 | afterOpen | 185.1 | 549 | 149.6 | 187.6 | 55.3 | 1126.6 | 101.5 | 29838 |
| 10000 | afterScenarios | 184.6 | 588.8 | 161 | 194.9 | 55.4 | 1184.6 | 98.4 | 30225.5 |
| 50000 | home | 164.4 | 1088.7 | 143.9 | 151.5 | 50.1 | 1598.5 | — | — |
| 50000 | afterOpen | 161.1 | 1502.2 | 127.1 | 141.6 | 49 | 1980.8 | 843.8 | 261402.5 |
| 50000 | afterScenarios | 141.7 | 998.9 | 131.1 | 163.3 | 44.8 | 1479.7 | 421 | 130777 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":118.8,"open":98.7,"dcl":33.1,"responseEnd":1.1,"docMsg":{"at":51.59999990463257,"bytes":132340,"sync":0.5,"frame":47.200000047683716,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3390,"zoom":0.10324499756097794} · tras encajar {"roots":100,"nodes":1200,"allElements":3598,"zoom":0.10324499756097794} · guardado {"saveToDiskMs":{"n":10,"p50":16.3,"p95":329.1,"max":331.4},"docFileMB":0.3} · fugas {"before":{"documents":5,"nodes":4425,"jsEventListeners":481},"after":{"documents":5,"nodes":4437,"jsEventListeners":482}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":777,"open":438.5,"dcl":24,"responseEnd":2.3,"docMsg":{"at":51.200000047683716,"bytes":1205032,"sync":3,"frame":387.2999999523163,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24090,"zoom":0.052542999386787415} · tras encajar {"roots":1000,"nodes":12000,"allElements":24298,"zoom":0.052542999386787415} · guardado {"saveToDiskMs":{"n":10,"p50":43.2,"p95":397.6,"max":432.4},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":29625,"jsEventListeners":484},"after":{"documents":5,"nodes":29624,"jsEventListeners":480}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":6590.6,"open":4468.5,"dcl":509.8,"responseEnd":2.3,"docMsg":{"at":539.3999998569489,"bytes":6027619,"sync":11.200000047683716,"frame":3929.100000143051,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87210,"zoom":0.05000000074505806} · tras encajar {"roots":3920,"nodes":47040,"allElements":87417,"zoom":0.05000000074505806} · guardado {"saveToDiskMs":{"n":10,"p50":542.5,"p95":716.8,"max":779.1},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":104787,"jsEventListeners":632},"after":{"documents":5,"nodes":104787,"jsEventListeners":623}} · trazas {} · errores []
