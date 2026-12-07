# Resultados ultrareview · 2026-12-07T16:57:19.416Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/final.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 10 / 12.5 / 17 · al terminar 15.9 / 13.5 / 17.2
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 50.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 1698.1 () |
| hover | evento→frame | 8.2 / 13.3 |
| select | evento→frame asentado | 35.4 / 42.3 |
| select-root | evento→frame asentado | 35.1 / 39.6 |
| shift-select | evento→frame asentado | 41.6 / 55 |
| drag | evento→frame | 10.1 / 16.9 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 50000 |
|---|---|
| hover | 8.3 / 10.1 / 0 |
| drag | 8.3 / 10.2 / 1 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 50000 |
|---|---|
| hover | 5.4 / 8.5 · 0.4 / 0.9 |
| select | 0.6 / 4.5 · 1.1 / 1.8 |
| select-root | 1.9 / 3.6 · 0.9 / 1.8 |
| shift-select | 5.8 / 6.2 · 1.4 / 3.1 |
| drag | 4.8 / 8.4 · 1.8 / 3.8 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 50000 | home | 154.2 | 1356.9 | 115.7 | 120.6 | 47.6 | 1795 | — | — |
| 50000 | afterOpen | 143.4 | 2042.1 | 85.3 | 80.6 | 44.3 | 2395.7 | 866.2 | 261319 |
| 50000 | afterScenarios | 135.4 | 389 | 84.4 | 71.4 | 44.2 | 724.4 | 730.4 | 247432 |

## Montaje y otros datos por tamaño (corrida 0)

- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3639.9,"open":1698.1,"dcl":110,"responseEnd":31.8,"docMsg":{"at":153,"bytes":6027619,"sync":11,"frame":1545.2999999523163,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6962,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":5,"nodes":7446,"jsEventListeners":1590},"after":{"documents":5,"nodes":7446,"jsEventListeners":608}} · trazas {} · errores []
