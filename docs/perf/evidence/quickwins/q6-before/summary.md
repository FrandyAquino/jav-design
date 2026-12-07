# Resultados ultrareview · 2026-12-06T23:59:30.584Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/q4-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit f3ef7e6 (dirty true) · Electron 44.10.0
- Carga media al empezar 3.3 / 3.7 / 3.5 · al terminar 2.6 / 3.3 / 3.4
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 98.4 (97.3–99.4) | 306.5 (304.2–308.7) |
| screenshot-card | reloj (harness) | 32.2 / 67.6 | 40.8 / 96.8 |
| screenshot-page | reloj (harness) | 930.9 / 1036.7 | 9912.2 / 10116.2 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 |
|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 |
|---|---|---|

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 181.4 | 217.9 | 107.3 | 160.1 | 54.7 | 721.2 | — | — |
| 1000 | afterOpen | 185.5 | 262.8 | 111.5 | 160.6 | 55.1 | 775.3 | 41.2 | 8854 |
| 1000 | afterScenarios | 187.9 | 627.3 | 117.6 | 166 | 55.9 | 1154.7 | 85.7 | 15208 |
| 10000 | home | 187 | 518.9 | 137.7 | 184.5 | 55 | 1083 | — | — |
| 10000 | afterOpen | 188.6 | 768.6 | 159.9 | 187.1 | 55.4 | 1359.4 | 199.6 | 59140 |
| 10000 | afterScenarios | 190.1 | 3788.6 | 175.1 | 201.7 | 56.2 | 4411.6 | 233.7 | 79269 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":118.6,"open":99.4,"dcl":34.6,"responseEnd":1.7,"docMsg":{"at":53.39999985694885,"bytes":132340,"sync":0.5,"frame":46.10000014305115,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":1928,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":2,"nodes":4780,"jsEventListeners":436},"after":{"documents":2,"nodes":4780,"jsEventListeners":436}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":460.7,"open":308.7,"dcl":41.5,"responseEnd":1.5,"docMsg":{"at":60.90000009536743,"bytes":1205032,"sync":2.299999952316284,"frame":247.79999995231628,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":48,"nodes":576,"allElements":3080,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":2,"nodes":8384,"jsEventListeners":436},"after":{"documents":2,"nodes":8384,"jsEventListeners":436}} · trazas {} · errores []
