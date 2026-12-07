# Resultados ultrareview · 2026-12-07T16:52:35.786Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/master.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 7.1 / 15.8 / 19.7 · al terminar 6.7 / 15.1 / 19.4
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 127.2 () |
| hover | evento→frame | 7.7 / 10.7 |
| select | evento→frame asentado | 23.7 / 28.3 |
| select-root | evento→frame asentado | 24.9 / 32.4 |
| shift-select | evento→frame asentado | 25 / 27 |
| drag | evento→frame | 7.9 / 10.8 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 |
|---|---|
| hover | 8.3 / 10 / 0 |
| drag | 8.3 / 10 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 |
|---|---|
| hover | 5.9 / 8.5 · 0.5 / 0.9 |
| select | 1.4 / 2.7 · 1.5 / 2.7 |
| select-root | 1.4 / 2 · 1.6 / 2.4 |
| shift-select | 1.4 / 1.7 · 1.3 / 1.5 |
| drag | 5.7 / 8.1 · 0.6 / 0.8 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 186.2 | 233.5 | 106.3 | 161 | 54.9 | 741.9 | — | — |
| 1000 | afterOpen | 188.6 | 372.2 | 111.3 | 161.3 | 55.3 | 888.7 | 40.3 | 8648 |
| 1000 | afterScenarios | 175.2 | 366.2 | 108.8 | 138.9 | 52.7 | 841.8 | 39 | 3421 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":152,"open":127.2,"dcl":42.4,"responseEnd":2.9,"docMsg":{"at":66.80000019073486,"bytes":132340,"sync":1.0999999046325684,"frame":60.39999985694885,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":2054,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":5,"nodes":2534,"jsEventListeners":815},"after":{"documents":5,"nodes":2534,"jsEventListeners":465}} · trazas {} · errores []
