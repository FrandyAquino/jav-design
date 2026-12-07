# Resultados ultrareview · 2026-12-06T22:14:05.923Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 0a03feb (dirty true) · Electron 44.10.0
- Carga media al empezar 4.8 / 5.8 / 5.1 · al terminar 3.6 / 4.4 / 4.6
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 100.3 (100.3–100.3) | 320.3 (317.7–322.8) | 1884.5 (1389.4–2379.5) |
| pan | evento→frame | 18.1 / 27.1 | 19.1 / 25.4 | 20.5 / 30.7 |
| zoom | evento→frame | 17.6 / 27.1 | 18.6 / 27.8 | 21.3 / 32 |
| hover | evento→frame | 8.7 / 12.1 | 9 / 12.6 | 9.4 / 14.8 |
| select | evento→frame asentado | 23.3 / 30.3 | 25.1 / 32.4 | 35 / 41.8 |
| select-root | evento→frame asentado | 23.6 / 31 | 27.7 / 34.9 | 37.2 / 49.2 |
| shift-select | evento→frame asentado | 23.2 / 28.7 | 24.2 / 28.6 | 29.3 / 33.1 |
| drag | evento→frame | 8.9 / 12.1 | 9.4 / 12.7 | 9.2 / 12.9 |
| nudge | evento→frame asentado | 23.6 / 108.8 | 25.5 / 108.1 | 52.5 / 142.2 |
| text-enter-edit | evento→frame asentado | 32.7 / 32.7 | 47 / 47 | 86.4 / 86.4 |
| text-type | evento→frame asentado | 11.3 / 14 | 12.2 / 15.9 | 14.4 / 17.4 |
| text-commit | evento→frame asentado | 26.1 / 26.1 | 41.8 / 41.8 | 129.7 / 129.7 |
| palette-open | evento→frame asentado | 16.1 / 25 | 19.5 / 25.5 | 24.8 / 34.2 |
| palette-type | evento→frame asentado | 10.1 / 14.3 | 12.5 / 17.1 | 15.3 / 21.1 |
| zoom-to-fit | evento→frame asentado | 58.9 / 58.9 | 288.5 / 288.5 | 673.8 / 673.8 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|
| pan | 8.3 / 10.3 / 0 | 8.3 / 10.3 / 0 | 8.3 / 10.2 / 0 |
| zoom | 8.3 / 10.1 / 0 | 8.3 / 10.3 / 0.5 | 8.3 / 10.2 / 0.5 |
| hover | 8.3 / 10.1 / 0 | 8.3 / 10 / 0 | 8.3 / 10.2 / 0 |
| drag | 8.3 / 10.3 / 0 | 8.3 / 10.3 / 0 | 8.3 / 10.2 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|
| pan | 14.2 / 22.4 · 0.7 / 1 | 14 / 20.2 · 0.9 / 1.3 | 13.9 / 22.3 · 1 / 2 |
| zoom | 13.8 / 21.7 · 1.1 / 2.6 | 13.9 / 21.7 · 1.2 / 2.7 | 14 / 22.7 · 1.3 / 2.2 |
| hover | 5.8 / 8.7 · 0.7 / 1.2 | 5.9 / 8.6 · 0.8 / 1.5 | 5.5 / 8.7 · 1.3 / 1.8 |
| select | 3.5 / 4.6 · 8.7 / 12.6 | 4.7 / 5.7 · 9.4 / 13.4 | 7.3 / 8.2 · 10.3 / 14.2 |
| select-root | 2.9 / 3.3 · 11.9 / 13 | 3.7 / 4.6 · 10.9 / 17 | 6 / 7.3 · 12.1 / 25.6 |
| shift-select | 3 / 3.4 · 4.1 / 5.6 | 5.5 / 6 · 5.1 / 7.2 | 6.4 / 7.7 · 4.7 / 8.9 |
| drag | 5.4 / 8.5 · 0.8 / 1.3 | 5.3 / 8.3 · 1.2 / 1.8 | 4.8 / 7.6 · 1.6 / 2.6 |
| nudge | 0.3 / 0.4 · 0.6 / 1 | 0.1 / 0.3 · 0.4 / 0.8 | 0.1 / 0.3 · 0.8 / 1.4 |
| text-enter-edit | 3.6 / 3.6 · 9.1 / 9.1 | 4.4 / 4.4 · 11.3 / 11.3 | 9.7 / 9.7 · 13.3 / 13.3 |
| palette-open | 0.3 / 0.3 · 0.7 / 0.8 | 0.3 / 0.3 · 1.1 / 1.1 | 0.3 / 0.4 · 2.2 / 2.4 |
| zoom-to-fit | 0.3 / 0.3 · 0.9 / 0.9 | 0.3 / 0.3 · 1 / 1 | 0.4 / 0.4 · 2.4 / 2.4 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 181.2 | 216.4 | 108.9 | 159.9 | 54.7 | 721 | — | — |
| 1000 | afterOpen | 185.6 | 262.6 | 113.1 | 160.4 | 55.1 | 776.6 | 40.4 | 8749.5 |
| 1000 | afterScenarios | 186.3 | 335.3 | 127.4 | 155.4 | 55.2 | 859.5 | 23.2 | 4458 |
| 10000 | home | 187.9 | 524.5 | 138.6 | 185 | 55 | 1090.9 | — | — |
| 10000 | afterOpen | 188.6 | 775.5 | 163.1 | 187.5 | 55.4 | 1370 | 200.5 | 59138 |
| 10000 | afterScenarios | 187.7 | 582.9 | 167 | 195.1 | 55.5 | 1188.1 | 99.2 | 29627 |
| 50000 | home | 184.1 | 779.5 | 126.1 | 216.5 | 55 | 1361.1 | — | — |
| 50000 | afterOpen | 187.6 | 2166.1 | 163 | 217.7 | 55.3 | 2789.6 | 833.8 | 244360.5 |
| 50000 | afterScenarios | 185.8 | 1855.2 | 179.9 | 329.9 | 55.4 | 2606.1 | 261.2 | 75554 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":120.4,"open":100.3,"dcl":34.1,"responseEnd":1.7,"docMsg":{"at":52.89999985694885,"bytes":132340,"sync":0.7999999523162842,"frame":47.40000009536743,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3391,"zoom":0.10324499756097794} · tras encajar {"roots":100,"nodes":1200,"allElements":3599,"zoom":0.10324499756097794} · guardado {"saveToDiskMs":{"n":10,"p50":20.7,"p95":332.3,"max":335},"docFileMB":0.3} · fugas {"before":{"documents":5,"nodes":4427,"jsEventListeners":481},"after":{"documents":5,"nodes":4439,"jsEventListeners":482}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":473.2,"open":322.8,"dcl":39.6,"responseEnd":2.1,"docMsg":{"at":59.200000047683716,"bytes":1205032,"sync":2.3999998569488525,"frame":263.59999990463257,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24091,"zoom":0.05246639996767044} · tras encajar {"roots":1000,"nodes":12000,"allElements":24299,"zoom":0.05246639996767044} · guardado {"saveToDiskMs":{"n":10,"p50":43.3,"p95":363.9,"max":372.1},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":29627,"jsEventListeners":483},"after":{"documents":5,"nodes":29626,"jsEventListeners":480}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":2630.1,"open":1389.4,"dcl":65.6,"responseEnd":1.7,"docMsg":{"at":90.70000004768372,"bytes":6027619,"sync":15.200000047683716,"frame":1298.7000000476837,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87211,"zoom":0.05000000074505806} · tras encajar {"roots":2640,"nodes":31680,"allElements":61819,"zoom":0.05000000074505806} · guardado {"saveToDiskMs":{"n":10,"p50":109.1,"p95":394.8,"max":610.2},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":74070,"jsEventListeners":626},"after":{"documents":5,"nodes":74069,"jsEventListeners":623}} · trazas {} · errores []
