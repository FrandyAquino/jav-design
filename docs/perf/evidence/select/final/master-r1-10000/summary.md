# Resultados ultrareview · 2026-12-07T16:48:12.605Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/master.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 31.1 / 18.3 / 21 · al terminar 39.5 / 21.1 / 21.9
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 466.6 () |
| hover | evento→frame | 8.3 / 12.9 |
| select | evento→frame asentado | 27.7 / 33.9 |
| select-root | evento→frame asentado | 26.4 / 32.5 |
| shift-select | evento→frame asentado | 24.9 / 25.8 |
| drag | evento→frame | 9.5 / 10.9 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 |
|---|---|
| hover | 8.3 / 9.3 / 0 |
| drag | 8.3 / 9.3 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 |
|---|---|
| hover | 5.7 / 8.1 · 0.7 / 1.5 |
| select | 1 / 2.7 · 2.1 / 3.5 |
| select-root | 1.9 / 2.2 · 2.2 / 5.8 |
| shift-select | 2.5 / 2.9 · 2.1 / 3.6 |
| drag | 6.3 / 7.7 · 0.8 / 1.3 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 164.4 | 474.6 | 106.4 | 144.2 | 48.9 | 938.5 | — | — |
| 10000 | afterOpen | 149.6 | 727 | 101.4 | 109.1 | 45.4 | 1132.5 | 178.3 | 58969 |
| 10000 | afterScenarios | 131.9 | 366.5 | 87.6 | 73 | 44.5 | 703.5 | 209.8 | 80702 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":647.6,"open":466.6,"dcl":53.2,"responseEnd":2.7,"docMsg":{"at":79.09999990463257,"bytes":1205032,"sync":2.4000000953674316,"frame":387.5,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.05261959880590439} · tras encajar {"roots":40,"nodes":480,"allElements":3046,"zoom":0.86531001329422} · guardado undefined · fugas {"before":{"documents":5,"nodes":3542,"jsEventListeners":1447},"after":{"documents":5,"nodes":3542,"jsEventListeners":465}} · trazas {} · errores []
