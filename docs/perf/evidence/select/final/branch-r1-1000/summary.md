# Resultados ultrareview · 2026-12-07T16:47:43.456Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/final.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 25.1 / 15.9 / 20.3 · al terminar 31.1 / 18.3 / 21
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 579.2 () |
| hover | evento→frame | 7.3 / 10.1 |
| select | evento→frame asentado | 34.3 / 186.8 |
| select-root | evento→frame asentado | 33.7 / 46 |
| shift-select | evento→frame asentado | 31.8 / 40.9 |
| drag | evento→frame | 7.9 / 10.9 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 |
|---|---|
| hover | 8.3 / 9.2 / 1 |
| drag | 8.3 / 9.3 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 |
|---|---|
| hover | 5.9 / 7.8 · 0.2 / 0.6 |
| select | 1.2 / 2.5 · 0.6 / 1.3 |
| select-root | 0.4 / 2.4 · 0.6 / 1 |
| shift-select | 0.9 / 1.5 · 0.7 / 1.1 |
| drag | 5.4 / 8 · 0.6 / 1.1 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 183.8 | 217.9 | 91.5 | 158.5 | 55.1 | 706.8 | — | — |
| 1000 | afterOpen | 144.9 | 216 | 90.3 | 98.3 | 45.4 | 594.9 | 29.5 | 7008 |
| 1000 | afterScenarios | 136.3 | 263.8 | 84.8 | 73.8 | 45.3 | 604 | 26.8 | 3444 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":608.6,"open":579.2,"dcl":52.2,"responseEnd":4.1,"docMsg":{"at":178,"bytes":132340,"sync":0.7000000476837158,"frame":401.7000000476837,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":2054,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":5,"nodes":2534,"jsEventListeners":642},"after":{"documents":5,"nodes":2534,"jsEventListeners":465}} · trazas {} · errores []
