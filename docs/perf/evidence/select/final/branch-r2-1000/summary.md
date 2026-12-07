# Resultados ultrareview · 2026-12-07T16:52:14.886Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/final.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 8.4 / 16.6 / 20.1 · al terminar 7.1 / 15.8 / 19.7
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 125.1 () |
| hover | evento→frame | 7.8 / 10.3 |
| select | evento→frame asentado | 32.1 / 38.8 |
| select-root | evento→frame asentado | 34 / 38.8 |
| shift-select | evento→frame asentado | 33.2 / 34.6 |
| drag | evento→frame | 8.1 / 10.6 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 |
|---|---|
| hover | 8.3 / 9.9 / 0 |
| drag | 8.3 / 10.1 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 |
|---|---|
| hover | 5.9 / 8.1 · 0.3 / 0.6 |
| select | 2.7 / 3 · 0.8 / 1.8 |
| select-root | 1.3 / 1.6 · 0.4 / 0.9 |
| shift-select | 1.3 / 1.6 · 0.4 / 0.6 |
| drag | 5.7 / 8.1 · 0.6 / 0.9 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 181.3 | 215.3 | 106.9 | 159.3 | 54.7 | 717.5 | — | — |
| 1000 | afterOpen | 185.1 | 264.8 | 110.4 | 159.8 | 55.1 | 775.2 | 41 | 8854 |
| 1000 | afterScenarios | 186 | 390.2 | 116 | 161 | 55.2 | 908.4 | 44.4 | 24757 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":147.8,"open":125.1,"dcl":41.9,"responseEnd":2.6,"docMsg":{"at":65.30000019073486,"bytes":132340,"sync":1,"frame":60,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":2054,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":5,"nodes":2534,"jsEventListeners":1146},"after":{"documents":5,"nodes":2534,"jsEventListeners":465}} · trazas {} · errores []
