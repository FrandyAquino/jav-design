# Resultados ultrareview · 2026-12-07T16:55:03.865Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/master.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 9.1 / 13.4 / 18.1 · al terminar 9.1 / 13.2 / 18
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 133.4 () |
| hover | evento→frame | 7.5 / 10 |
| select | evento→frame asentado | 23.8 / 25.6 |
| select-root | evento→frame asentado | 25.3 / 27.2 |
| shift-select | evento→frame asentado | 24.9 / 25.5 |
| drag | evento→frame | 7.8 / 10 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 |
|---|---|
| hover | 8.3 / 9.7 / 0 |
| drag | 8.3 / 10 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 |
|---|---|
| hover | 5.9 / 7.9 · 0.4 / 0.7 |
| select | 1.3 / 1.4 · 1.6 / 2 |
| select-root | 1.3 / 1.5 · 1.4 / 2.1 |
| shift-select | 1.3 / 1.5 · 1.5 / 2 |
| drag | 5.7 / 7.8 · 0.5 / 0.7 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 179.9 | 216.3 | 106.9 | 159.8 | 54.7 | 717.6 | — | — |
| 1000 | afterOpen | 184.5 | 265.9 | 111.1 | 160.3 | 55.1 | 776.9 | 41.1 | 8854 |
| 1000 | afterScenarios | 185.4 | 297.5 | 118.3 | 161.6 | 55.1 | 817.9 | 29.1 | 3444 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":154.3,"open":133.4,"dcl":39.6,"responseEnd":1.9,"docMsg":{"at":78.79999995231628,"bytes":132340,"sync":1,"frame":54.700000047683716,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":2054,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":5,"nodes":2534,"jsEventListeners":640},"after":{"documents":5,"nodes":2534,"jsEventListeners":465}} · trazas {} · errores []
