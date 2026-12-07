# Resultados ultrareview · 2026-12-06T21:51:12.263Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/before-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit c7c2dd3 (dirty true) · Electron 44.10.0
- Carga media al empezar 6.6 / 7.2 / 5.8 · al terminar 2.9 / 4.1 / 4.8
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 401.2 (382.7–419.6) | 3780.4 (3734–3826.8) |
| pan | evento→frame | 24.8 / 33 | 181.7 / 213.5 |
| zoom | evento→frame | 24.9 / 36.7 | 192.4 / 210.9 |
| hover | evento→frame | 10.2 / 17.4 | 151.4 / 175.9 |
| select | evento→frame asentado | 34.5 / 41.2 | 331.3 / 348.2 |
| select-root | evento→frame asentado | 33.6 / 42 | 329.9 / 367.2 |
| shift-select | evento→frame asentado | 31.5 / 35.7 | 349.3 / 395.4 |
| drag | evento→frame | 15.2 / 19 | 178.1 / 193.6 |
| nudge | evento→frame asentado | 26.4 / 114.9 | 221.1 / 327 |
| text-enter-edit | evento→frame asentado | 66 / 66 | 795.7 / 795.7 |
| text-type | evento→frame asentado | 12.7 / 15.3 | 13.5 / 16.5 |
| text-commit | evento→frame asentado | 59.5 / 59.5 | 416.5 / 416.5 |
| palette-open | evento→frame asentado | 29.6 / 39.6 | 192.5 / 453.5 |
| palette-type | evento→frame asentado | 11.8 / 15.5 | 13.3 / 15.2 |
| zoom-to-fit | evento→frame asentado | 434.8 / 434.8 | 5099.5 / 5099.5 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| pan | 8.3 / 10.1 / 0.5 | 8.4 / 174.2 / 120 |
| zoom | 8.3 / 10.3 / 2 | 8.4 / 187 / 60 |
| hover | 8.3 / 10.1 / 0.5 | 8.4 / 158.3 / 88 |
| drag | 8.3 / 10.2 / 2 | 8.4 / 175.8 / 192 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| pan | 16 / 22.5 · 5.6 / 7.7 | 14.3 / 32 · 161.4 / 186.8 |
| zoom | 16.5 / 25.5 · 5.8 / 7.3 | 14 / 25.2 · 171.4 / 190.1 |
| hover | 5.3 / 9.8 · 4.7 / 7.1 | 5.5 / 9.3 · 144.7 / 167.9 |
| select | 3.1 / 3.7 · 13 / 18.7 | 2.4 / 2.6 · 161.1 / 171.6 |
| select-root | 3.1 / 3.5 · 14 / 18 | 2.3 / 2.5 · 166.6 / 184.9 |
| shift-select | 3.4 / 4.3 · 8.9 / 11.6 | 5.4 / 5.7 · 166.1 / 188.6 |
| drag | 6.6 / 10.1 · 6.3 / 7.6 | 4.6 / 9.2 · 171.1 / 185.3 |
| nudge | 0.2 / 0.3 · 0.6 / 1 | 0.2 / 0.4 · 1.5 / 2.2 |
| text-enter-edit | 3.6 / 3.6 · 16.5 / 16.5 | 2.1 / 2.1 · 149 / 149 |
| palette-open | 0.3 / 0.4 · 1.2 / 1.3 | 0.3 / 0.4 · 1.9 / 2.7 |
| zoom-to-fit | 0.4 / 0.4 · 1.2 / 1.2 | 0.4 / 0.4 · 2.5 / 2.5 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 188 | 499.8 | 121.5 | 184.6 | 55.1 | 1048.9 | — | — |
| 10000 | afterOpen | 188.9 | 837.3 | 163.5 | 187.1 | 55.3 | 1432 | 192 | 59263 |
| 10000 | afterScenarios | 186.6 | 799.7 | 170.1 | 189.6 | 55.4 | 1401.3 | 97.8 | 30235.5 |
| 50000 | home | 188.7 | 1291.7 | 152.7 | 217.3 | 55.2 | 1905.6 | — | — |
| 50000 | afterOpen | 189.6 | 2413.6 | 170.2 | 218.3 | 55.5 | 3047.1 | 843.6 | 261317 |
| 50000 | afterScenarios | 187.8 | 1353.6 | 186.2 | 306.8 | 55.6 | 2089.9 | 423.3 | 130777 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":609.5,"open":419.6,"dcl":64.2,"responseEnd":2.3,"docMsg":{"at":95.20000004768372,"bytes":1205032,"sync":2.299999952316284,"frame":324.39999985694885,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24090,"zoom":0.05246639996767044} · tras encajar {"roots":1000,"nodes":12000,"allElements":24298,"zoom":0.05246639996767044} · guardado {"saveToDiskMs":{"n":10,"p50":49.5,"p95":402.4,"max":429.9},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":29625,"jsEventListeners":484},"after":{"documents":5,"nodes":29624,"jsEventListeners":480}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":5597.6,"open":3826.8,"dcl":522.5,"responseEnd":1.1,"docMsg":{"at":548.3999998569489,"bytes":6027619,"sync":9.799999952316284,"frame":3278.4000000953674,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87210,"zoom":0.05000000074505806} · tras encajar {"roots":3920,"nodes":47040,"allElements":87417,"zoom":0.05000000074505806} · guardado {"saveToDiskMs":{"n":10,"p50":425.8,"p95":497.6,"max":552.5},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":104787,"jsEventListeners":632},"after":{"documents":5,"nodes":104787,"jsEventListeners":623}} · trazas {} · errores []
