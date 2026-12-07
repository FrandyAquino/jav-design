# Resultados ultrareview · 2026-12-07T02:48:43.100Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/s1f-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 6.9 / 8.2 / 7 · al terminar 9 / 8.6 / 7.3
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 138 () | 356.1 () | 2063 () |
| screenshot-card | reloj (harness) | 29.1 / 88.7 | 41.5 / 106.5 | 202.1 / 522.3 |
| screenshot-page | reloj (harness) | 128.4 / 137.2 | 868.6 / 882.6 | 5300.4 / 5300.4 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 165.2 | 208.3 | 104.3 | 116.9 | 49 | 643.7 | — | — |
| 1000 | afterOpen | 163.1 | 230.1 | 92.1 | 113.8 | 49.1 | 648.2 | 41.2 | 8850 |
| 1000 | afterScenarios | 133.5 | 297.9 | 86.9 | 87.9 | 46.2 | 652.4 | 49.9 | 18062 |
| 10000 | home | 165.7 | 523.8 | 131.7 | 134.9 | 48.7 | 1004.8 | — | — |
| 10000 | afterOpen | 164.3 | 660.1 | 120.7 | 133.9 | 48.3 | 1127.3 | 197.4 | 59270 |
| 10000 | afterScenarios | 139.4 | 1057.6 | 124.9 | 121.6 | 44.5 | 1488 | 115.5 | 170615 |
| 50000 | home | 149.3 | 1174.1 | 152.8 | 85.1 | 45.3 | 1606.6 | — | — |
| 50000 | afterOpen | 131.4 | 554.3 | 107.5 | 63.2 | 42.6 | 899 | 843.6 | 261319 |
| 50000 | afterScenarios | 132.9 | 1574.8 | 195.9 | 68.9 | 44 | 2016.5 | 530.2 | 486543 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":169.6,"open":138,"dcl":44.9,"responseEnd":2.4,"docMsg":{"at":67.90000009536743,"bytes":132340,"sync":1.2999999523162842,"frame":70.09999990463257,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":1928,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":1,"nodes":2379,"jsEventListeners":437},"after":{"documents":1,"nodes":2379,"jsEventListeners":437}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":559.4,"open":356.1,"dcl":43,"responseEnd":1.9,"docMsg":{"at":64.89999985694885,"bytes":1205032,"sync":2.8000001907348633,"frame":291.30000019073486,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":48,"nodes":576,"allElements":3080,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":1,"nodes":3579,"jsEventListeners":437},"after":{"documents":1,"nodes":3579,"jsEventListeners":437}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3632.8,"open":2063,"dcl":91.2,"responseEnd":2.4,"docMsg":{"at":128.29999995231628,"bytes":6027619,"sync":11.200000047683716,"frame":1934.7000000476837,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":63,"nodes":756,"allElements":7396,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7963,"jsEventListeners":437},"after":{"documents":1,"nodes":7963,"jsEventListeners":437}} · trazas {} · errores []
