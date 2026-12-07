# Resultados ultrareview · 2026-12-07T01:47:55.837Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/qw-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 5.2 / 6.4 / 5.5 · al terminar 4.1 / 5.9 / 5.4
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 392.7 () | 1599.9 () |
| fit-pan | evento→frame | 69.2 / 98.6 | 162 / 235.4 |
| fit-zoom | evento→frame | 113.3 / 141 | 147.8 / 304.5 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| fit-pan | 16.7 / 26.7 / 158 | 31.8 / 83.3 / 265 |
| fit-zoom | 16.8 / 57.4 / 87 | 23.4 / 117 / 98 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| fit-pan | 40.9 / 58.1 · 1 / 1.2 | 102.6 / 155.5 · 2.4 / 8.8 |
| fit-zoom | 67.1 / 88.1 · 1.2 / 6.7 | 81.9 / 172.4 · 7.5 / 24.9 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 184.6 | 384.2 | 102.8 | 184.3 | 54.8 | 910.7 | — | — |
| 10000 | afterOpen | 187 | 768.9 | 163.7 | 187.3 | 55.4 | 1362.3 | 177.2 | 57972 |
| 10000 | afterScenarios | 176.6 | 1680.5 | 127.2 | 160.5 | 51.6 | 2196.4 | 107.3 | 29381 |
| 50000 | home | 156 | 1269.5 | 136.6 | 134.9 | 47.1 | 1744.1 | — | — |
| 50000 | afterOpen | 158.5 | 2241.3 | 164.8 | 138.4 | 47.4 | 2750.4 | 843.6 | 261323 |
| 50000 | afterScenarios | 145.5 | 2204 | 102.9 | 94.8 | 44.9 | 2592.1 | 227 | 67477 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":645,"open":392.7,"dcl":97.6,"responseEnd":6.5,"docMsg":{"at":123.09999990463257,"bytes":1205032,"sync":2.9000000953674316,"frame":269.60000014305115,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3076,"zoom":0.8627910017967224} · guardado undefined · fugas {"before":{"documents":1,"nodes":3572,"jsEventListeners":441},"after":{"documents":1,"nodes":3572,"jsEventListeners":437}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3118.1,"open":1599.9,"dcl":89.4,"responseEnd":1.9,"docMsg":{"at":120.5,"bytes":6027619,"sync":10.700000047683716,"frame":1479.4000000953674,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6832,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7284,"jsEventListeners":580},"after":{"documents":1,"nodes":7284,"jsEventListeners":580}} · trazas {} · errores []
