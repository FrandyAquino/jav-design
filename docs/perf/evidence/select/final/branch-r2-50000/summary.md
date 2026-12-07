# Resultados ultrareview · 2026-12-07T16:53:42.677Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/final.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 7.5 / 14.2 / 18.8 · al terminar 10 / 14.2 / 18.6
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 50.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 1574.8 () |
| hover | evento→frame | 8.5 / 11 |
| select | evento→frame asentado | 34.8 / 50.5 |
| select-root | evento→frame asentado | 34.5 / 35 |
| shift-select | evento→frame asentado | 42.2 / 42.9 |
| drag | evento→frame | 9.1 / 11.6 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 50000 |
|---|---|
| hover | 8.3 / 10 / 0 |
| drag | 8.3 / 9.6 / 1 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 50000 |
|---|---|
| hover | 6 / 8.2 · 0.3 / 0.5 |
| select | 2.6 / 4.5 · 0.6 / 1.6 |
| select-root | 2.4 / 2.7 · 0.6 / 0.7 |
| shift-select | 5.8 / 6.6 · 1.3 / 1.7 |
| drag | 4.7 / 6.6 · 1.7 / 1.9 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 50000 | home | 181.9 | 187.2 | 91 | 216 | 54.8 | 730.9 | — | — |
| 50000 | afterOpen | 162.2 | 1767.4 | 113.8 | 164.5 | 48.2 | 2256.1 | 824.6 | 227306 |
| 50000 | afterScenarios | 154.3 | 1641.4 | 105.1 | 102.7 | 46.5 | 2050 | 610.7 | 175472 |

## Montaje y otros datos por tamaño (corrida 0)

- **50000**: doc 6.03 MB · abrir {"harnessWallMs":5024.8,"open":1574.8,"dcl":72.7,"responseEnd":2.4,"docMsg":{"at":115.59999990463257,"bytes":6027619,"sync":11.400000095367432,"frame":1459.4000000953674,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6962,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":5,"nodes":7446,"jsEventListeners":1443},"after":{"documents":5,"nodes":7446,"jsEventListeners":465}} · trazas {} · errores []
