# Resultados ultrareview · 2026-12-07T02:24:02.607Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/qw-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 4.3 / 3.3 / 4 · al terminar 6.8 / 4.4 / 4.4
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 101.9 () | 323.9 () | 3022.2 () |
| screenshot-card | reloj (harness) | 32.7 / 61 | 44.8 / 110.1 | 136.5 / 246.2 |
| screenshot-page | reloj (harness) | 1012.4 / 1036 | 10341 / 10698.1 | 57786.7 / 57786.7 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 180.3 | 213.3 | 106.2 | 159.6 | 54.6 | 714 | — | — |
| 1000 | afterOpen | 180.6 | 262.4 | 106.7 | 160.1 | 55 | 764.8 | 41.1 | 8854 |
| 1000 | afterScenarios | 184.4 | 613.6 | 111.3 | 165.6 | 55.8 | 1130.7 | 57.6 | 13659 |
| 10000 | home | 187.8 | 517.5 | 146.2 | 184.6 | 55.3 | 1091.4 | — | — |
| 10000 | afterOpen | 188.5 | 785.8 | 152.1 | 187.1 | 55.5 | 1369 | 196.6 | 59267 |
| 10000 | afterScenarios | 154.6 | 4536.6 | 121.4 | 136.2 | 47 | 4995.8 | 333.5 | 103447 |
| 50000 | home | 181.2 | 179.2 | 93.5 | 215.8 | 54.8 | 724.5 | — | — |
| 50000 | afterOpen | 186.5 | 2176.4 | 164.2 | 217.6 | 55.3 | 2800 | 840.3 | 231386 |
| 50000 | afterScenarios | 142.3 | 6474.7 | 101.5 | 82.6 | 45.9 | 6847 | 562.4 | 275333 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":125.7,"open":101.9,"dcl":34.5,"responseEnd":2,"docMsg":{"at":53.200000047683716,"bytes":132340,"sync":1,"frame":48.799999952316284,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":1928,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":1,"nodes":2373,"jsEventListeners":437},"after":{"documents":1,"nodes":2373,"jsEventListeners":437}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":450.4,"open":323.9,"dcl":40.2,"responseEnd":1.8,"docMsg":{"at":66.29999995231628,"bytes":1205032,"sync":2.4000000953674316,"frame":257.60000014305115,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":48,"nodes":576,"allElements":3080,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":1,"nodes":3573,"jsEventListeners":437},"after":{"documents":1,"nodes":3573,"jsEventListeners":437}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":5829,"open":3022.2,"dcl":1763.6,"responseEnd":2.3,"docMsg":{"at":1795.0999999046326,"bytes":6027619,"sync":13.600000143051147,"frame":2580.300000190735,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":63,"nodes":756,"allElements":7396,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7957,"jsEventListeners":437},"after":{"documents":1,"nodes":7957,"jsEventListeners":437}} · trazas {} · errores []
