# Resultados ultrareview · 2026-12-07T01:21:03.877Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/qw-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 3.3 / 2 / 2 · al terminar 4.2 / 2.7 / 2.2
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 315.4 (314.3–316.5) | 1465.1 (1443.4–1486.8) |
| fit-pan | evento→frame | 60.1 / 88 | 143.5 / 210.4 |
| fit-zoom | evento→frame | 105.5 / 132.2 | 133.4 / 279.6 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| fit-pan | 16.6 / 25 / 81 | 25.1 / 75 / 234 |
| fit-zoom | 16.7 / 50.1 / 72 | 16.7 / 107.1 / 86 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| fit-pan | 37.6 / 48.4 · 0.9 / 1.2 | 87.1 / 139.2 · 2.1 / 8.3 |
| fit-zoom | 60.7 / 78.9 · 1.2 / 6.5 | 72.6 / 146.9 · 6.8 / 20 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 188.2 | 533.4 | 146.4 | 184.3 | 55.2 | 1107.4 | — | — |
| 10000 | afterOpen | 188.9 | 812.8 | 159.6 | 186.7 | 55.4 | 1403.3 | 196.3 | 59271 |
| 10000 | afterScenarios | 189.3 | 1667.8 | 143 | 186.8 | 55.4 | 2242.1 | 106.1 | 29381 |
| 50000 | home | 188.8 | 1304.3 | 159 | 217.4 | 55.2 | 1924.7 | — | — |
| 50000 | afterOpen | 189.6 | 2397.7 | 173 | 218 | 55.5 | 3033.7 | 845.1 | 261323.5 |
| 50000 | afterScenarios | 155.7 | 4159.5 | 114.9 | 106.7 | 45.6 | 4582.3 | 401.5 | 123567.5 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":460,"open":314.3,"dcl":38.5,"responseEnd":1.4,"docMsg":{"at":64.29999995231628,"bytes":1205032,"sync":2.4000000953674316,"frame":250.10000014305115,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3076,"zoom":0.8627910017967224} · guardado undefined · fugas {"before":{"documents":1,"nodes":3572,"jsEventListeners":437},"after":{"documents":1,"nodes":3572,"jsEventListeners":437}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":2754.8,"open":1486.8,"dcl":177.3,"responseEnd":1.9,"docMsg":{"at":203.5,"bytes":6027619,"sync":9.799999952316284,"frame":1283.2999999523163,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6832,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7284,"jsEventListeners":437},"after":{"documents":1,"nodes":7284,"jsEventListeners":437}} · trazas {} · errores []
