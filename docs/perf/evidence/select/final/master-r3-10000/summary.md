# Resultados ultrareview · 2026-12-07T16:55:45.367Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/master.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 8 / 12.6 / 17.6 · al terminar 8.9 / 12.5 / 17.4
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 347.9 () |
| hover | evento→frame | 8 / 13 |
| select | evento→frame asentado | 29.6 / 32.5 |
| select-root | evento→frame asentado | 32.2 / 33 |
| shift-select | evento→frame asentado | 24.4 / 32.6 |
| drag | evento→frame | 8.3 / 11.4 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 |
|---|---|
| hover | 8.3 / 10.2 / 0 |
| drag | 8.3 / 10.1 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 |
|---|---|
| hover | 5.7 / 8.8 · 0.6 / 1.1 |
| select | 5.3 / 7 · 3.3 / 3.9 |
| select-root | 4.2 / 4.7 · 3.9 / 8.2 |
| shift-select | 5.4 / 5.6 · 3.6 / 4 |
| drag | 5.2 / 8.4 · 0.8 / 1 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 187.7 | 498.4 | 126 | 184.7 | 55.2 | 1052 | — | — |
| 10000 | afterOpen | 188.5 | 770.7 | 135.3 | 187.3 | 55.4 | 1337.2 | 201 | 59271 |
| 10000 | afterScenarios | 163.8 | 692.5 | 100.2 | 124 | 48.5 | 1129 | 23.8 | 3542 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":543.1,"open":347.9,"dcl":42.9,"responseEnd":2.2,"docMsg":{"at":66.29999995231628,"bytes":1205032,"sync":3.0999999046325684,"frame":281.59999990463257,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":40,"nodes":480,"allElements":3046,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":5,"nodes":3542,"jsEventListeners":465},"after":{"documents":5,"nodes":3542,"jsEventListeners":465}} · trazas {} · errores []
