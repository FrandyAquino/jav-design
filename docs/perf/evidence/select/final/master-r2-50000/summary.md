# Resultados ultrareview · 2026-12-07T16:54:23.334Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/master.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 10 / 14.2 / 18.6 · al terminar 9.8 / 13.6 / 18.2
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 50.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 3014.4 () |
| hover | evento→frame | 8.5 / 11.6 |
| select | evento→frame asentado | 25.4 / 43.4 |
| select-root | evento→frame asentado | 26.4 / 36.6 |
| shift-select | evento→frame asentado | 25.3 / 35.7 |
| drag | evento→frame | 9.3 / 12.1 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 50000 |
|---|---|
| hover | 8.3 / 10 / 0 |
| drag | 8.3 / 10.1 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 50000 |
|---|---|
| hover | 5.5 / 8.2 · 0.8 / 1 |
| select | 2.9 / 3.2 · 2.1 / 3.4 |
| select-root | 2.6 / 2.9 · 3.6 / 13.4 |
| shift-select | 5.6 / 5.9 · 3.6 / 3.9 |
| drag | 4.8 / 7.4 · 1.6 / 1.7 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 50000 | home | 182.1 | 182.3 | 93.6 | 215.6 | 54.8 | 728.4 | — | — |
| 50000 | afterOpen | 141.6 | 1715.2 | 110.1 | 84.4 | 44.7 | 2096 | 835.2 | 227310 |
| 50000 | afterScenarios | 152 | 1297.4 | 98.9 | 102.7 | 45.5 | 1696.5 | 717.3 | 213456 |

## Montaje y otros datos por tamaño (corrida 0)

- **50000**: doc 6.03 MB · abrir {"harnessWallMs":4744.4,"open":3014.4,"dcl":57.3,"responseEnd":2.1,"docMsg":{"at":93.5,"bytes":6027619,"sync":11.299999952316284,"frame":2921,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6962,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":5,"nodes":7446,"jsEventListeners":1437},"after":{"documents":5,"nodes":7446,"jsEventListeners":465}} · trazas {} · errores []
