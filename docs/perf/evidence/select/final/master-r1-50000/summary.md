# Resultados ultrareview · 2026-12-07T16:50:50.774Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/master.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 15.7 / 20.1 / 21.6 · al terminar 10.7 / 18.3 / 20.8
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 50.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 1422.8 () |
| hover | evento→frame | 9.9 / 12.9 |
| select | evento→frame asentado | 32 / 37.7 |
| select-root | evento→frame asentado | 26.5 / 44.4 |
| shift-select | evento→frame asentado | 25.3 / 30.8 |
| drag | evento→frame | 9.6 / 11.5 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 50000 |
|---|---|
| hover | 8.3 / 9.2 / 0 |
| drag | 8.3 / 9.2 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 50000 |
|---|---|
| hover | 6.2 / 7.9 · 1 / 1.6 |
| select | 6.1 / 6.4 · 4.2 / 5 |
| select-root | 2.4 / 2.6 · 3.7 / 17.2 |
| shift-select | 5 / 5.3 · 3.3 / 3.5 |
| drag | 5.8 / 7.6 · 1.4 / 1.8 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 50000 | home | 188.2 | 1284.9 | 138.2 | 217 | 55.3 | 1883.6 | — | — |
| 50000 | afterOpen | 159.9 | 2215.9 | 126.1 | 139.5 | 48.6 | 2690 | 844.8 | 261323 |
| 50000 | afterScenarios | 158.9 | 2146.8 | 115.3 | 115.1 | 48.7 | 2584.8 | 583.1 | 196195 |

## Montaje y otros datos por tamaño (corrida 0)

- **50000**: doc 6.03 MB · abrir {"harnessWallMs":2812.6,"open":1422.8,"dcl":80.1,"responseEnd":1.7,"docMsg":{"at":107.20000004768372,"bytes":6027619,"sync":9.700000047683716,"frame":1315.6000001430511,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87215,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6962,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":5,"nodes":7446,"jsEventListeners":1474},"after":{"documents":5,"nodes":7446,"jsEventListeners":608}} · trazas {} · errores []
