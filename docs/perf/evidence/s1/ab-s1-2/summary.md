# Resultados ultrareview · 2026-12-07T02:29:23.178Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/s1-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 4.9 / 4.6 / 4.5 · al terminar 4.5 / 4.5 / 4.4
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 111.2 () | 339.1 () | 1899.8 () |
| screenshot-card | reloj (harness) | 27.7 / 57 | 38 / 81.8 | 135.3 / 249.3 |
| screenshot-page | reloj (harness) | 95.8 / 114.2 | 733.5 / 844.7 | 3839.1 / 3839.1 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 180.2 | 215.1 | 104.7 | 158.6 | 54.7 | 713.3 | — | — |
| 1000 | afterOpen | 184.6 | 263.1 | 109 | 159.1 | 55.1 | 770.9 | 41.1 | 8854 |
| 1000 | afterScenarios | 187.1 | 358.8 | 113.6 | 164.5 | 55.8 | 879.8 | 45.3 | 22256 |
| 10000 | home | 187.9 | 513.6 | 137.5 | 184.8 | 55.3 | 1079.1 | — | — |
| 10000 | afterOpen | 188.5 | 782.6 | 146.2 | 187.3 | 55.5 | 1360.1 | 196.8 | 59271 |
| 10000 | afterScenarios | 190.8 | 1309.3 | 154.8 | 203.3 | 56 | 1914.2 | 292.3 | 199113 |
| 50000 | home | 185.3 | 1495.2 | 154.3 | 217.6 | 55.2 | 2107.6 | — | — |
| 50000 | afterOpen | 186.3 | 2389 | 170.6 | 218.2 | 55.3 | 3019.4 | 834.9 | 261172 |
| 50000 | afterScenarios | 184.8 | 2666 | 267.4 | 239.8 | 55.8 | 3413.8 | 537.2 | 486573 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":133.4,"open":111.2,"dcl":42.1,"responseEnd":8,"docMsg":{"at":61.40000009536743,"bytes":132340,"sync":0.7999999523162842,"frame":49.799999952316284,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":1928,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":1,"nodes":2379,"jsEventListeners":437},"after":{"documents":1,"nodes":2379,"jsEventListeners":437}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":488.5,"open":339.1,"dcl":41.6,"responseEnd":1.8,"docMsg":{"at":68.79999995231628,"bytes":1205032,"sync":2.5,"frame":270.2999999523163,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":48,"nodes":576,"allElements":3080,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":1,"nodes":3579,"jsEventListeners":437},"after":{"documents":1,"nodes":3579,"jsEventListeners":437}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3228.4,"open":1899.8,"dcl":89.7,"responseEnd":2.3,"docMsg":{"at":117.40000009536743,"bytes":6027619,"sync":16.899999856948853,"frame":1782.3999998569489,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":63,"nodes":756,"allElements":7396,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7963,"jsEventListeners":437},"after":{"documents":1,"nodes":7963,"jsEventListeners":437}} · trazas {} · errores []
