# Resultados ultrareview · 2026-12-07T16:55:24.405Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/final.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 8.5 / 13 / 17.9 · al terminar 8 / 12.6 / 17.6
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 117.7 () |
| hover | evento→frame | 7.5 / 9.9 |
| select | evento→frame asentado | 32 / 33.8 |
| select-root | evento→frame asentado | 33.5 / 34.9 |
| shift-select | evento→frame asentado | 33.3 / 34 |
| drag | evento→frame | 7.9 / 10.5 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 |
|---|---|
| hover | 8.3 / 9.7 / 0 |
| drag | 8.3 / 10.1 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 |
|---|---|
| hover | 6 / 8.3 · 0.2 / 0.4 |
| select | 1.4 / 1.9 · 0.5 / 0.9 |
| select-root | 1.4 / 1.6 · 0.5 / 0.6 |
| shift-select | 1.3 / 1.5 · 0.4 / 0.5 |
| drag | 5.7 / 8 · 0.5 / 0.7 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 180.1 | 217.4 | 105.8 | 159.8 | 54.7 | 717.8 | — | — |
| 1000 | afterOpen | 184.8 | 265.5 | 113.5 | 160.3 | 55.1 | 779.2 | 41.1 | 8854 |
| 1000 | afterScenarios | 185.5 | 388.7 | 118.7 | 161.5 | 55.2 | 909.6 | 17.7 | 3411 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":141.2,"open":117.7,"dcl":43.8,"responseEnd":2,"docMsg":{"at":64.90000009536743,"bytes":132340,"sync":1.0999999046325684,"frame":53,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":2054,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":5,"nodes":2534,"jsEventListeners":465},"after":{"documents":5,"nodes":2534,"jsEventListeners":465}} · trazas {} · errores []
