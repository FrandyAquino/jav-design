# Resultados ultrareview · 2026-12-07T16:53:20.223Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/master.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 8.5 / 14.9 / 19.2 · al terminar 7.5 / 14.2 / 18.8
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 352.6 () |
| hover | evento→frame | 7.8 / 10 |
| select | evento→frame asentado | 25.5 / 25.8 |
| select-root | evento→frame asentado | 26.1 / 27.7 |
| shift-select | evento→frame asentado | 25.7 / 26.9 |
| drag | evento→frame | 8.5 / 10.8 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 |
|---|---|
| hover | 8.3 / 9.3 / 0 |
| drag | 8.3 / 10 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 |
|---|---|
| hover | 5.6 / 7.6 · 0.5 / 0.8 |
| select | 2 / 3.7 · 1.5 / 3.2 |
| select-root | 2 / 2.3 · 2 / 5 |
| shift-select | 2.5 / 2.7 · 1.8 / 2 |
| drag | 5.4 / 8.1 · 0.8 / 1 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 187.8 | 512.8 | 118 | 183.9 | 55.1 | 1057.6 | — | — |
| 10000 | afterOpen | 188.8 | 863.2 | 128.5 | 186.5 | 55.3 | 1422.3 | 202.2 | 59271 |
| 10000 | afterScenarios | 163.8 | 724.3 | 101.6 | 114 | 48.7 | 1152.4 | 24.3 | 4424 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":554.6,"open":352.6,"dcl":44.5,"responseEnd":2.4,"docMsg":{"at":68.29999995231628,"bytes":1205032,"sync":3.1000001430511475,"frame":284.40000009536743,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":40,"nodes":480,"allElements":3046,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":5,"nodes":3542,"jsEventListeners":639},"after":{"documents":5,"nodes":3542,"jsEventListeners":465}} · trazas {} · errores []
