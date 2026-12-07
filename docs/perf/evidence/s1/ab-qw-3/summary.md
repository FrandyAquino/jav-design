# Resultados ultrareview · 2026-12-07T02:46:18.653Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/qw-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 10.2 / 9.8 / 7.3 · al terminar 6.9 / 8.2 / 7
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 106 () | 337.4 () | 1498.5 () |
| screenshot-card | reloj (harness) | 35.1 / 63.1 | 41.2 / 84.4 | 133 / 251.4 |
| screenshot-page | reloj (harness) | 975.1 / 1065.4 | 11011.1 / 11069.4 | 67103.5 / 67103.5 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 180.7 | 214.7 | 106.2 | 159.8 | 54.7 | 716.1 | — | — |
| 1000 | afterOpen | 185.2 | 262.6 | 110.3 | 160.3 | 55 | 773.4 | 41.1 | 8854 |
| 1000 | afterScenarios | 188.3 | 603.9 | 115.2 | 165.7 | 55.8 | 1128.9 | 85.6 | 15218 |
| 10000 | home | 188 | 517 | 144.6 | 184.2 | 55.1 | 1088.9 | — | — |
| 10000 | afterOpen | 188.7 | 787.3 | 150.9 | 186.8 | 55.3 | 1369 | 196.6 | 59271 |
| 10000 | afterScenarios | 157.6 | 3811 | 118.4 | 128 | 46.8 | 4261.8 | 241.7 | 84149 |
| 50000 | home | 189 | 1294.2 | 159 | 216.8 | 55.1 | 1914.1 | — | — |
| 50000 | afterOpen | 189.9 | 2409.1 | 175 | 217.4 | 55.4 | 3046.8 | 844.6 | 261323 |
| 50000 | afterScenarios | 131.5 | 1633.5 | 87.1 | 73.6 | 43.9 | 1969.6 | 655.1 | 314161 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":126.6,"open":106,"dcl":34.9,"responseEnd":1.4,"docMsg":{"at":55.200000047683716,"bytes":132340,"sync":0.8999998569488525,"frame":50.89999985694885,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":1928,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":1,"nodes":2373,"jsEventListeners":437},"after":{"documents":1,"nodes":2373,"jsEventListeners":437}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":467,"open":337.4,"dcl":40.7,"responseEnd":1.5,"docMsg":{"at":66,"bytes":1205032,"sync":2.4000000953674316,"frame":271.5,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":48,"nodes":576,"allElements":3080,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":1,"nodes":3573,"jsEventListeners":437},"after":{"documents":1,"nodes":3573,"jsEventListeners":437}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3004.8,"open":1498.5,"dcl":84,"responseEnd":1.7,"docMsg":{"at":111.60000014305115,"bytes":6027619,"sync":12.899999856948853,"frame":1386.8999998569489,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":63,"nodes":756,"allElements":7396,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7957,"jsEventListeners":437},"after":{"documents":1,"nodes":7957,"jsEventListeners":437}} · trazas {} · errores []
