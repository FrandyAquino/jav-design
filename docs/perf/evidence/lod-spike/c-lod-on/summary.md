# Resultados ultrareview · 2026-12-07T02:00:37.788Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 4.8 / 7.4 / 6.8 · al terminar 2.2 / 3.8 / 5.2
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 318.7 (307.6–329.8) | 1506.2 (1499.7–1512.6) |
| fit-pan | evento→frame | 17.1 / 19.5 | 19.6 / 25.7 |
| fit-zoom | evento→frame | 36.4 / 111.4 | 26.7 / 116.1 |
| pan | evento→frame | 17.9 / 25.2 | 20.1 / 29.4 |
| zoom | evento→frame | 17.7 / 26.5 | 20.4 / 30.4 |
| hover | evento→frame | 8.3 / 12.3 | 9.1 / 12.9 |
| select | evento→frame asentado | 35.7 / 44 | 38.1 / 48.1 |
| select-root | evento→frame asentado | 29.3 / 38.8 | 35.9 / 53.2 |
| shift-select | evento→frame asentado | 24.1 / 32.5 | 32.2 / 37.9 |
| marquee | evento→frame | 7.6 / 23.3 | 8 / 19.9 |
| drag | evento→frame | 8.6 / 12.2 | 9.1 / 13 |
| nudge | evento→frame asentado | 24.7 / 55.8 | 51.7 / 132.2 |
| undo | evento→frame asentado | 28.4 / 32.7 | 42.4 / 56.2 |
| redo | evento→frame asentado | 25.7 / 62.1 | 43.5 / 63.1 |
| text-enter-edit | evento→frame asentado | 36.5 / 36.5 | 84.4 / 84.4 |
| text-type | evento→frame asentado | 12.6 / 14.9 | 14.2 / 17.1 |
| text-commit | evento→frame asentado | 52.5 / 52.5 | 146.4 / 146.4 |
| palette-open | evento→frame asentado | 19.8 / 31.4 | 19.4 / 35.5 |
| palette-type | evento→frame asentado | 11.6 / 17.2 | 12.8 / 16.4 |
| remote-commit | reloj (harness) | 3.5 / 8.8 | 13 / 22 |
| screenshot-card | reloj (harness) | 40.1 / 52.7 | 126.7 / 135.6 |
| screenshot-page | reloj (harness) | 10127.1 / 10248.7 | 52153.1 / 52153.1 |
| search-rpc | reloj (harness) | 2.3 / 4.9 | 4.6 / 9.3 |
| zoom-to-fit | evento→frame asentado | 68.7 / 68.7 | 82.3 / 82.3 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| fit-pan | 8.3 / 10.2 / 0 | 8.3 / 9.9 / 0 |
| fit-zoom | 8.4 / 33.3 / 29 | 8.4 / 33.5 / 30.5 |
| pan | 8.3 / 10.1 / 0 | 8.3 / 9.6 / 1 |
| zoom | 8.3 / 10.1 / 0.5 | 8.3 / 9.5 / 0 |
| hover | 8.3 / 10 / 0 | 8.3 / 9.8 / 0 |
| marquee | 8.3 / 10.3 / 0 | 8.3 / 10.3 / 0.5 |
| drag | 8.3 / 10.1 / 1.5 | 8.3 / 9.4 / 1.5 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| fit-pan | 13.1 / 15.7 · 1.6 / 1.8 | 12.6 / 18.6 · 2 / 4.1 |
| fit-zoom | 15.9 / 56.4 · 2.4 / 8.6 | 15.1 / 62.7 · 2.3 / 7.5 |
| pan | 13.5 / 20.3 · 1.1 / 1.7 | 13.2 / 21.7 · 1.7 / 3 |
| zoom | 13.5 / 20.9 · 1.3 / 2.3 | 13.2 / 21.5 · 1.9 / 2.8 |
| hover | 5.7 / 8.4 · 1 / 1.8 | 5.1 / 8 · 1.9 / 2.5 |
| select | 5.3 / 6.3 · 5.1 / 6.4 | 6.7 / 7.6 · 5.5 / 7 |
| select-root | 3.4 / 4.3 · 4 / 8.6 | 4.8 / 5.9 · 7 / 23.8 |
| shift-select | 3.3 / 4.7 · 3.9 / 5.6 | 7.4 / 8.1 · 5.4 / 7.8 |
| marquee | 5.7 / 7.8 · 0.4 / 3.3 | 5.3 / 7.8 · 0.8 / 4.2 |
| drag | 4.8 / 7.9 · 1.6 / 2.3 | 3 / 5.8 · 3.3 / 4 |
| nudge | 0.2 / 0.3 · 0.5 / 0.8 | 0.2 / 0.2 · 0.6 / 1.2 |
| undo | 0.3 / 0.4 · 0.8 / 1.2 | 0.2 / 0.3 · 1 / 1.9 |
| redo | 0.2 / 0.4 · 0.6 / 0.7 | 0.2 / 0.3 · 0.9 / 2 |
| text-enter-edit | 2.5 / 2.5 · 2.4 / 2.4 | 5.9 / 5.9 · 5.9 / 5.9 |
| palette-open | 0.4 / 0.4 · 1.1 / 1.4 | 0.2 / 0.4 · 1.5 / 2.2 |
| zoom-to-fit | 0.4 / 0.4 · 1.5 / 1.5 | 0.7 / 0.7 · 1.9 / 1.9 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 187.8 | 533.6 | 138.1 | 184.8 | 55.2 | 1099.4 | — | — |
| 10000 | afterOpen | 189.2 | 1186.2 | 185.9 | 188.5 | 55.6 | 1805.3 | 208.9 | 142565 |
| 10000 | afterScenarios | 187.1 | 3238.4 | 211.4 | 195.8 | 56.2 | 3888.9 | 258 | 71931 |
| 50000 | home | 188.1 | 1303.9 | 157.5 | 217.7 | 55.5 | 1922.6 | — | — |
| 50000 | afterOpen | 188.9 | 3623.7 | 218.9 | 219.2 | 55.9 | 4306.4 | 842.5 | 544681.5 |
| 50000 | afterScenarios | 163.3 | 7015.7 | 165.4 | 187 | 50 | 7581.4 | 177 | 97328.5 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":487.9,"open":329.8,"dcl":61.9,"responseEnd":1,"docMsg":{"at":83.90000009536743,"bytes":1205032,"sync":2.5999999046325684,"frame":245.90000009536743,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":0,"nodes":0,"allElements":2112,"zoom":0.052542999386787415} · tras encajar {"roots":0,"nodes":0,"allElements":2321,"zoom":0.052542999386787415} · guardado {"saveToDiskMs":{"n":10,"p50":54.4,"p95":291.7,"max":440.2},"docFileMB":2.7} · fugas {"before":{"documents":2,"nodes":3710,"jsEventListeners":484},"after":{"documents":2,"nodes":3710,"jsEventListeners":475}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":2877.7,"open":1512.6,"dcl":195.8,"responseEnd":1.4,"docMsg":{"at":221.40000009536743,"bytes":6027619,"sync":9.799999952316284,"frame":1291.1999998092651,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":0,"nodes":0,"allElements":6139,"zoom":0.05000000074505806} · tras encajar {"roots":0,"nodes":0,"allElements":6348,"zoom":0.05000000074505806} · guardado {"saveToDiskMs":{"n":10,"p50":105.2,"p95":360.5,"max":564.7},"docFileMB":13.3} · fugas {"before":{"documents":1,"nodes":10577,"jsEventListeners":480},"after":{"documents":1,"nodes":10577,"jsEventListeners":475}} · trazas {} · errores []
