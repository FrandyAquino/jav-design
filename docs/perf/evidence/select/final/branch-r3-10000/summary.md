# Resultados ultrareview · 2026-12-07T16:56:09.368Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/final.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 11.2 / 12.9 / 17.6 · al terminar 14.1 / 13.5 / 17.6
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 434.2 () |
| hover | evento→frame | 8.2 / 10.9 |
| select | evento→frame asentado | 33.3 / 36.9 |
| select-root | evento→frame asentado | 36.5 / 41.6 |
| shift-select | evento→frame asentado | 34.7 / 38.6 |
| drag | evento→frame | 8.8 / 12 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 |
|---|---|
| hover | 8.3 / 10.2 / 0 |
| drag | 8.3 / 10 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 |
|---|---|
| hover | 6.5 / 8.7 · 0.2 / 0.5 |
| select | 2.1 / 2.4 · 0.5 / 0.8 |
| select-root | 1.9 / 2.2 · 0.6 / 1.2 |
| shift-select | 1.7 / 2.8 · 0.5 / 0.7 |
| drag | 5.7 / 8.8 · 0.9 / 1.1 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 175 | 545.8 | 115.5 | 156.8 | 51.4 | 1044.5 | — | — |
| 10000 | afterOpen | 175.8 | 772.9 | 127.3 | 159.5 | 51.6 | 1287.1 | 197.8 | 58969 |
| 10000 | afterScenarios | 176.2 | 746.2 | 120.5 | 160 | 51.7 | 1254.6 | 22.7 | 4129 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":599.9,"open":434.2,"dcl":48.9,"responseEnd":2.1,"docMsg":{"at":76.39999985694885,"bytes":1205032,"sync":5.299999952316284,"frame":358,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":40,"nodes":480,"allElements":3046,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":5,"nodes":3542,"jsEventListeners":465},"after":{"documents":5,"nodes":3542,"jsEventListeners":465}} · trazas {} · errores []
