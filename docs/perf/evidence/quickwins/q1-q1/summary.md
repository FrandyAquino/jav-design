# Resultados ultrareview · 2026-12-06T21:58:27.586Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit c7c2dd3 (dirty true) · Electron 44.10.0
- Carga media al empezar 2.9 / 4.1 / 4.8 · al terminar 2.7 / 3.3 / 4.3
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 387.4 (386.9–387.9) | 3477.4 (3369.6–3585.1) |
| pan | evento→frame | 18.3 / 26.9 | 20.9 / 37.9 |
| zoom | evento→frame | 17.7 / 26.6 | 21.8 / 35.6 |
| hover | evento→frame | 8.5 / 12.8 | 9.5 / 12 |
| select | evento→frame asentado | 31.6 / 39.6 | 38.2 / 47.1 |
| select-root | evento→frame asentado | 32.6 / 41 | 33.3 / 51.9 |
| shift-select | evento→frame asentado | 24.9 / 33.3 | 33.3 / 38.6 |
| drag | evento→frame | 8.8 / 11.3 | 9.4 / 11.7 |
| nudge | evento→frame asentado | 24.9 / 113.1 | 50.7 / 137.8 |
| text-enter-edit | evento→frame asentado | 48.1 / 48.1 | 84.7 / 84.7 |
| text-type | evento→frame asentado | 12.8 / 15.5 | 13.9 / 16.6 |
| text-commit | evento→frame asentado | 50.4 / 50.4 | 151.1 / 151.1 |
| palette-open | evento→frame asentado | 20.7 / 31.5 | 25.5 / 34.9 |
| palette-type | evento→frame asentado | 12.6 / 17.4 | 15 / 20.3 |
| zoom-to-fit | evento→frame asentado | 411 / 411 | 4730.1 / 4730.1 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| pan | 8.3 / 9.3 / 0 | 8.3 / 9.2 / 0 |
| zoom | 8.3 / 9.6 / 0 | 8.3 / 9.2 / 1 |
| hover | 8.3 / 9.6 / 0 | 8.3 / 8.7 / 0.5 |
| drag | 8.3 / 9.6 / 0 | 8.3 / 9.6 / 1 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| pan | 13.6 / 21 · 0.8 / 1.3 | 13.8 / 28.8 · 1.1 / 7.2 |
| zoom | 13.5 / 21.3 · 1.1 / 2.8 | 13.7 / 22.7 · 1.5 / 5.8 |
| hover | 5.5 / 7.9 · 0.8 / 1.5 | 5.2 / 7.5 · 1.3 / 1.8 |
| select | 5.4 / 6.3 · 11.5 / 17.3 | 7.6 / 8.3 · 11.9 / 17.3 |
| select-root | 4 / 4.8 · 12.5 / 17 | 4.8 / 6.3 · 11.6 / 29.7 |
| shift-select | 4.8 / 5.7 · 4.8 / 9 | 7.8 / 8.2 · 5.8 / 11.1 |
| drag | 5.2 / 7.1 · 1 / 1.9 | 4.3 / 6.4 · 2 / 2.8 |
| nudge | 0.2 / 0.4 · 0.6 / 1 | 0.1 / 0.2 · 0.8 / 1.5 |
| text-enter-edit | 5 / 5 · 11.7 / 11.7 | 7.1 / 7.1 · 13.9 / 13.9 |
| palette-open | 0.4 / 0.4 · 1.2 / 1.4 | 0.3 / 0.5 · 2.1 / 2.6 |
| zoom-to-fit | 0.4 / 0.4 · 1.2 / 1.2 | 0.3 / 0.3 · 2.1 / 2.1 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 187.6 | 541.8 | 140.8 | 184.5 | 55.1 | 1109.8 | — | — |
| 10000 | afterOpen | 188.7 | 809.5 | 171.5 | 187 | 55.3 | 1411.9 | 193.9 | 59264.5 |
| 10000 | afterScenarios | 186.4 | 678.4 | 175.6 | 195.6 | 55.4 | 1291.4 | 100.6 | 29918.5 |
| 50000 | home | 188.5 | 1345.2 | 157.2 | 217.3 | 55.1 | 1963.1 | — | — |
| 50000 | afterOpen | 189.3 | 2321.9 | 182.3 | 217.9 | 55.4 | 2966.7 | 833 | 261253.5 |
| 50000 | afterScenarios | 187.5 | 1700.8 | 188.4 | 260.2 | 55.4 | 2392.1 | 417 | 131131.5 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":526.1,"open":386.9,"dcl":40.1,"responseEnd":2.6,"docMsg":{"at":63.700000047683716,"bytes":1205032,"sync":2.4000000953674316,"frame":323.2000000476837,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24090,"zoom":0.05246639996767044} · tras encajar {"roots":1000,"nodes":12000,"allElements":24298,"zoom":0.05246639996767044} · guardado {"saveToDiskMs":{"n":10,"p50":58.2,"p95":404,"max":433.2},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":29625,"jsEventListeners":484},"after":{"documents":5,"nodes":29624,"jsEventListeners":480}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":4729.4,"open":3369.6,"dcl":75.5,"responseEnd":2.1,"docMsg":{"at":101.70000004768372,"bytes":6027619,"sync":9.699999809265137,"frame":3267.899999856949,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87210,"zoom":0.05000000074505806} · tras encajar {"roots":3920,"nodes":47040,"allElements":87417,"zoom":0.05000000074505806} · guardado {"saveToDiskMs":{"n":10,"p50":108.5,"p95":353,"max":546},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":104787,"jsEventListeners":632},"after":{"documents":5,"nodes":104787,"jsEventListeners":623}} · trazas {} · errores []
