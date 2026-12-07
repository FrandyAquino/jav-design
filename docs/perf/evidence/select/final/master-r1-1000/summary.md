# Resultados ultrareview · 2026-12-07T16:47:16.516Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/master.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 6 / 11.9 / 19.1 · al terminar 25.1 / 15.9 / 20.3
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 155.3 () |
| hover | evento→frame | 7.5 / 11.9 |
| select | evento→frame asentado | 25.2 / 27.5 |
| select-root | evento→frame asentado | 22.3 / 29.5 |
| shift-select | evento→frame asentado | 24.8 / 30.3 |
| drag | evento→frame | 8.4 / 11.3 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 |
|---|---|
| hover | 8.3 / 9.2 / 0 |
| drag | 8.3 / 9.1 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 |
|---|---|
| hover | 5.7 / 8.4 · 0.5 / 1.2 |
| select | 1.4 / 2.9 · 1.6 / 3.2 |
| select-root | 1.1 / 1.8 · 1.6 / 2.2 |
| shift-select | 1.3 / 1.6 · 1.7 / 2.5 |
| drag | 5.9 / 8.3 · 0.7 / 1.1 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 163 | 204 | 102.2 | 109.7 | 48.7 | 627.6 | — | — |
| 1000 | afterOpen | 161.8 | 230.6 | 98 | 108.9 | 48.5 | 647.8 | 39.8 | 8645 |
| 1000 | afterScenarios | 106.3 | 224 | 69.1 | 55.8 | 36.6 | 491.8 | 39.1 | 3421 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":195.6,"open":155.3,"dcl":49.6,"responseEnd":3.9,"docMsg":{"at":75,"bytes":132340,"sync":1.5999999046325684,"frame":80.39999985694885,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":2054,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":5,"nodes":2534,"jsEventListeners":817},"after":{"documents":5,"nodes":2534,"jsEventListeners":465}} · trazas {} · errores []
