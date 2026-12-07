# Resultados ultrareview · 2026-12-07T16:56:34.222Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/master.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 13.8 / 13.4 / 17.6 · al terminar 10.4 / 12.6 / 17.1
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 50.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 1735.1 () |
| hover | evento→frame | 8.6 / 11.7 |
| select | evento→frame asentado | 22.6 / 33.6 |
| select-root | evento→frame asentado | 25.4 / 35 |
| shift-select | evento→frame asentado | 25.5 / 32.4 |
| drag | evento→frame | 9.1 / 12.7 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 50000 |
|---|---|
| hover | 8.3 / 10.1 / 0 |
| drag | 8.3 / 10 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 50000 |
|---|---|
| hover | 6.1 / 8.6 · 0.8 / 1.1 |
| select | 2.6 / 3.2 · 2 / 3 |
| select-root | 2.3 / 3.1 · 3.6 / 12.4 |
| shift-select | 5.2 / 6.2 · 3.5 / 4.2 |
| drag | 4.7 / 8.1 · 1.6 / 1.8 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 50000 | home | 185.1 | 1413 | 133.4 | 217 | 55.2 | 2003.7 | — | — |
| 50000 | afterOpen | 187.1 | 2448.8 | 133.4 | 217.9 | 55.6 | 3042.8 | 865.2 | 261319 |
| 50000 | afterScenarios | 173.5 | 2156.3 | 111 | 149.5 | 50.8 | 2641.1 | 726 | 247468 |

## Montaje y otros datos por tamaño (corrida 0)

- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3334.9,"open":1735.1,"dcl":109.2,"responseEnd":3.5,"docMsg":{"at":149.79999995231628,"bytes":6027619,"sync":16.5,"frame":1585.2999999523163,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6962,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":5,"nodes":7446,"jsEventListeners":1577},"after":{"documents":5,"nodes":7446,"jsEventListeners":608}} · trazas {} · errores []
