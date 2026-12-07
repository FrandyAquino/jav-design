# Resultados ultrareview · 2026-12-07T00:10:46.197Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit f3ef7e6 (dirty true) · Electron 44.10.0
- Carga media al empezar 3.5 / 2.6 / 2.9 · al terminar 2.4 / 2.5 / 2.8
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 98 (97.4–98.6) | 306 (303.9–308) |
| screenshot-card | reloj (harness) | 35.2 / 70.2 | 41.2 / 97.5 |
| screenshot-page | reloj (harness) | 933.7 / 1038.3 | 10045.3 / 10188.2 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 |
|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 |
|---|---|---|

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 181.1 | 217.5 | 108.2 | 159.8 | 54.7 | 721.2 | — | — |
| 1000 | afterOpen | 185.6 | 265.7 | 113.9 | 160.3 | 55.1 | 780.3 | 41.1 | 8854 |
| 1000 | afterScenarios | 186.4 | 607 | 115.9 | 165.6 | 55.9 | 1130.7 | 85.6 | 15218 |
| 10000 | home | 188.1 | 510.5 | 144.5 | 184.6 | 54.9 | 1082.6 | — | — |
| 10000 | afterOpen | 189 | 822.2 | 153.1 | 187.1 | 55.3 | 1406.7 | 196.4 | 59271 |
| 10000 | afterScenarios | 190.8 | 3729.1 | 169.3 | 202.9 | 56 | 4348 | 286.2 | 88990 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":118.3,"open":98.6,"dcl":32.6,"responseEnd":1.9,"docMsg":{"at":51.5,"bytes":132340,"sync":0.5999999046325684,"frame":47.09999990463257,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":1928,"zoom":0.7628819942474365} · guardado undefined · fugas {"before":{"documents":1,"nodes":2373,"jsEventListeners":436},"after":{"documents":1,"nodes":2373,"jsEventListeners":436}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":435.7,"open":308,"dcl":38.1,"responseEnd":1.9,"docMsg":{"at":63.09999990463257,"bytes":1205032,"sync":2.200000047683716,"frame":244.90000009536743,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3080,"zoom":0.8627910017967224} · guardado undefined · fugas {"before":{"documents":1,"nodes":3576,"jsEventListeners":436},"after":{"documents":1,"nodes":3576,"jsEventListeners":436}} · trazas {} · errores []
