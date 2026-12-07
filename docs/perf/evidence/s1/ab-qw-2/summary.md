# Resultados ultrareview · 2026-12-07T02:27:10.427Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/qw-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 5.5 / 4.5 / 4.4 · al terminar 4.9 / 4.6 / 4.5
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 115.7 () | 333.9 () | 1515.3 () |
| screenshot-card | reloj (harness) | 32.1 / 62 | 45.8 / 98 | 124.6 / 249.2 |
| screenshot-page | reloj (harness) | 1132.5 / 1142.7 | 11674.1 / 11689.8 | 56055.9 / 56055.9 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 182.2 | 215.9 | 108.3 | 159.5 | 54.7 | 720.6 | — | — |
| 1000 | afterOpen | 184.8 | 263.6 | 111 | 160 | 55 | 774.4 | 41.4 | 8854 |
| 1000 | afterScenarios | 188 | 776.1 | 115.7 | 165.5 | 55.8 | 1301.1 | 50.1 | 13654 |
| 10000 | home | 187.8 | 517.9 | 143.2 | 184.7 | 55.2 | 1088.8 | — | — |
| 10000 | afterOpen | 188.5 | 785.7 | 149.4 | 187.2 | 55.4 | 1366.2 | 198.5 | 59271 |
| 10000 | afterScenarios | 139.4 | 4415.9 | 108.4 | 81 | 44.7 | 4789.4 | 331.3 | 113006 |
| 50000 | home | 185 | 1001.3 | 101.9 | 216.6 | 55 | 1559.8 | — | — |
| 50000 | afterOpen | 187.4 | 2225.2 | 159.7 | 217.5 | 55.4 | 2845.2 | 821.3 | 231390 |
| 50000 | afterScenarios | 131.3 | 4067.5 | 88.9 | 71.7 | 44 | 4403.4 | 558.3 | 284232 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":138.9,"open":115.7,"dcl":37.6,"responseEnd":1.5,"docMsg":{"at":59.200000047683716,"bytes":132340,"sync":1.5999999046325684,"frame":56.5,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":1928,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":1,"nodes":2373,"jsEventListeners":437},"after":{"documents":1,"nodes":2373,"jsEventListeners":437}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":467.8,"open":333.9,"dcl":41.9,"responseEnd":1.5,"docMsg":{"at":68,"bytes":1205032,"sync":2.5,"frame":265.89999985694885,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":48,"nodes":576,"allElements":3080,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":1,"nodes":3573,"jsEventListeners":437},"after":{"documents":1,"nodes":3573,"jsEventListeners":437}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":4443.5,"open":1515.3,"dcl":190.4,"responseEnd":23.6,"docMsg":{"at":222.69999980926514,"bytes":6027619,"sync":11.600000143051147,"frame":1292.6000001430511,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":63,"nodes":756,"allElements":7396,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7957,"jsEventListeners":437},"after":{"documents":1,"nodes":7957,"jsEventListeners":437}} · trazas {} · errores []
