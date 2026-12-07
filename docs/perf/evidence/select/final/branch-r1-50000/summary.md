# Resultados ultrareview · 2026-12-07T16:51:33.064Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/final.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 10.7 / 18.3 / 20.8 · al terminar 8.4 / 16.6 / 20.1
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 50.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 4187.5 () |
| hover | evento→frame | 9.6 / 12.8 |
| select | evento→frame asentado | 34.9 / 40.5 |
| select-root | evento→frame asentado | 34.5 / 38.7 |
| shift-select | evento→frame asentado | 41.1 / 46.2 |
| drag | evento→frame | 9.5 / 13.4 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 50000 |
|---|---|
| hover | 8.3 / 9.3 / 0 |
| drag | 8.3 / 10.2 / 1 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 50000 |
|---|---|
| hover | 7 / 8.5 · 0.3 / 0.8 |
| select | 2.7 / 7.9 · 0.9 / 1.8 |
| select-root | 2.7 / 2.9 · 0.7 / 1 |
| shift-select | 5.6 / 6.3 · 1.6 / 1.8 |
| drag | 4.8 / 7.6 · 1.7 / 2.5 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 50000 | home | 180.5 | 183 | 89 | 216.2 | 54.8 | 723.5 | — | — |
| 50000 | afterOpen | 184.3 | 2158.2 | 132.7 | 197.5 | 53.9 | 2726.6 | 841.6 | 231394 |
| 50000 | afterScenarios | 176 | 2108.9 | 114.7 | 144 | 52.1 | 2595.7 | 708.2 | 217464 |

## Montaje y otros datos por tamaño (corrida 0)

- **50000**: doc 6.03 MB · abrir {"harnessWallMs":5806.2,"open":4187.5,"dcl":1488.8,"responseEnd":25.5,"docMsg":{"at":1517.7000000476837,"bytes":6027619,"sync":11.100000143051147,"frame":2669.7999999523163,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87215,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6962,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":5,"nodes":7446,"jsEventListeners":1580},"after":{"documents":5,"nodes":7446,"jsEventListeners":608}} · trazas {} · errores []
