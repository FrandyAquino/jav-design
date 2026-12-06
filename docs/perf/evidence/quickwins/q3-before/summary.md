# Resultados ultrareview · 2026-12-06T23:48:06.396Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/q2-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 782decc (dirty true) · Electron 44.10.0
- Carga media al empezar 4.2 / 3.3 / 3.2 · al terminar 3.7 / 3.4 / 3.3
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 164.4 (104.4–224.3) | 364.4 (334.3–394.4) |
| select | evento→frame asentado | 23.6 / 48.7 | 29.7 / 31.5 |
| select-root | evento→frame asentado | 23.9 / 31.3 | 29 / 32.3 |
| nudge | evento→frame asentado | 24 / 105.5 | 24.6 / 110.3 |
| text-enter-edit | evento→frame asentado | 32.5 / 32.5 | 40 / 40 |
| text-type | evento→frame asentado | 11.3 / 12.4 | 12.9 / 14.3 |
| text-commit | evento→frame asentado | 28.2 / 28.2 | 35.5 / 35.5 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 |
|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 |
|---|---|---|
| select | 2 / 2.9 · 6.7 / 9.6 | 5 / 5.7 · 9.2 / 10.3 |
| select-root | 2.7 / 3.4 · 11 / 12.8 | 4.4 / 5 · 12.1 / 14.4 |
| nudge | 0.2 / 0.3 · 0.7 / 1 | 0.2 / 0.3 · 0.3 / 0.6 |
| text-enter-edit | 3.8 / 3.8 · 9.4 / 9.4 | 5.3 / 5.3 · 9.2 / 9.2 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 180.3 | 210.4 | 95.4 | 159.7 | 54.6 | 700.2 | — | — |
| 1000 | afterOpen | 185 | 276.2 | 115.5 | 160.3 | 55 | 791.8 | 37.3 | 8594.5 |
| 1000 | afterScenarios | 186.7 | 317.2 | 119.3 | 178.6 | 55.1 | 856.9 | 23.4 | 4060 |
| 10000 | home | 187.8 | 486.9 | 123.7 | 185 | 55 | 1038.3 | — | — |
| 10000 | afterOpen | 188.7 | 827.1 | 150 | 187.5 | 55.4 | 1408.5 | 194.6 | 59266.5 |
| 10000 | afterScenarios | 189.2 | 709.4 | 142 | 234.3 | 55.4 | 1330.2 | 27.3 | 3927 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":237.5,"open":224.3,"dcl":36.6,"responseEnd":2.1,"docMsg":{"at":56.200000047683716,"bytes":132340,"sync":0.40000009536743164,"frame":168.10000014305115,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":2133,"zoom":0.7628819942474365} · guardado {"saveToDiskMs":{"n":10,"p50":15.9,"p95":325.8,"max":328.2},"docFileMB":0.3} · fugas {"before":{"documents":5,"nodes":2617,"jsEventListeners":524},"after":{"documents":5,"nodes":2615,"jsEventListeners":480}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":579.5,"open":394.4,"dcl":103.2,"responseEnd":1.6,"docMsg":{"at":136.20000004768372,"bytes":1205032,"sync":2.3999998569488525,"frame":258.2000000476837,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24091,"zoom":0.052542999386787415} · tras encajar {"roots":40,"nodes":480,"allElements":3125,"zoom":0.8640509843826294} · guardado {"saveToDiskMs":{"n":10,"p50":44.9,"p95":362.8,"max":374.5},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":3625,"jsEventListeners":480},"after":{"documents":5,"nodes":3623,"jsEventListeners":480}} · trazas {} · errores []
