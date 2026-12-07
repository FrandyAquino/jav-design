# Resultados ultrareview · 2026-12-07T02:26:13.177Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/s1-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 6.8 / 4.4 / 4.4 · al terminar 4.9 / 4.3 / 4.4
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 158.7 () | 329.9 () | 1393.3 () |
| screenshot-card | reloj (harness) | 24.7 / 59.5 | 34.5 / 79.6 | 131 / 243.4 |
| screenshot-page | reloj (harness) | 111.8 / 123.2 | 692.2 / 799.6 | 4189.2 / 4189.2 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 173.3 | 111.3 | 65 | 157.8 | 53.8 | 561.2 | — | — |
| 1000 | afterOpen | 185.1 | 258.2 | 111.4 | 160.4 | 55.1 | 770.2 | 35.3 | 7506 |
| 1000 | afterScenarios | 187.3 | 343.9 | 115.9 | 166 | 55.9 | 869 | 35.7 | 13669 |
| 10000 | home | 187.7 | 518.4 | 141.3 | 184.8 | 55.1 | 1087.3 | — | — |
| 10000 | afterOpen | 184.1 | 783.8 | 141.3 | 187.3 | 55.3 | 1351.8 | 196.6 | 59267 |
| 10000 | afterScenarios | 186.9 | 1227.9 | 150.6 | 203.6 | 56 | 1825 | 271.9 | 198964 |
| 50000 | home | 188.5 | 1309.3 | 170.5 | 217.3 | 55.3 | 1940.9 | — | — |
| 50000 | afterOpen | 189.3 | 2401.3 | 177.9 | 218 | 55.5 | 3042 | 844.4 | 261323 |
| 50000 | afterScenarios | 155.5 | 3276.3 | 214.8 | 137.8 | 47 | 3831.4 | 866.9 | 617174 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":249.7,"open":158.7,"dcl":90.4,"responseEnd":23,"docMsg":{"at":114.40000009536743,"bytes":132340,"sync":0.5999999046325684,"frame":45.09999990463257,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":1928,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":1,"nodes":2379,"jsEventListeners":437},"after":{"documents":1,"nodes":2379,"jsEventListeners":437}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":475.1,"open":329.9,"dcl":45.4,"responseEnd":1.5,"docMsg":{"at":66.79999995231628,"bytes":1205032,"sync":2.4000000953674316,"frame":263.2000000476837,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":48,"nodes":576,"allElements":3080,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":1,"nodes":3579,"jsEventListeners":437},"after":{"documents":1,"nodes":3579,"jsEventListeners":437}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":2753.5,"open":1393.3,"dcl":77,"responseEnd":1.7,"docMsg":{"at":102.70000004768372,"bytes":6027619,"sync":9.799999952316284,"frame":1290.6999998092651,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":63,"nodes":756,"allElements":7396,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7963,"jsEventListeners":437},"after":{"documents":1,"nodes":7963,"jsEventListeners":437}} · trazas {} · errores []
