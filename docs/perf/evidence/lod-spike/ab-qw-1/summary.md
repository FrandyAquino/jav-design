# Resultados ultrareview · 2026-12-07T01:44:41.551Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/qw-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 4.9 / 7.6 / 5.6 · al terminar 6.1 / 7.4 / 5.7
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 381.5 () | 1467.1 () |
| fit-pan | evento→frame | 59 / 86.4 | 139.8 / 208 |
| fit-zoom | evento→frame | 105.2 / 119.5 | 131.7 / 277 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| fit-pan | 16.6 / 25.1 / 96 | 25.4 / 74.4 / 243 |
| fit-zoom | 16.7 / 50.1 / 74 | 16.7 / 104.8 / 90 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| fit-pan | 35.5 / 49 · 0.8 / 0.9 | 85.3 / 133.7 · 2.1 / 8 |
| fit-zoom | 60.9 / 73.6 · 1 / 6.3 | 71.4 / 142.9 · 6.6 / 21.3 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 173.2 | 117.1 | 64.6 | 179.7 | 53.7 | 588.3 | — | — |
| 10000 | afterOpen | 185.2 | 538.9 | 158.3 | 187.3 | 55.1 | 1124.8 | 112.7 | 29839 |
| 10000 | afterScenarios | 185.9 | 1179.2 | 144.5 | 187.4 | 55.1 | 1752.1 | 105.2 | 29381 |
| 50000 | home | 187.3 | 1287.1 | 153.4 | 217.4 | 55.3 | 1900.5 | — | — |
| 50000 | afterOpen | 189.6 | 2387.1 | 174.8 | 218 | 55.5 | 3025 | 865.8 | 261319 |
| 50000 | afterScenarios | 175.4 | 3065.3 | 117.6 | 93.6 | 50.9 | 3502.8 | 170.4 | 48993 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":631.5,"open":381.5,"dcl":31.3,"responseEnd":1.7,"docMsg":{"at":87.10000014305115,"bytes":1205032,"sync":5.099999904632568,"frame":294.39999985694885,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3076,"zoom":0.8627910017967224} · guardado undefined · fugas {"before":{"documents":1,"nodes":3572,"jsEventListeners":437},"after":{"documents":1,"nodes":3572,"jsEventListeners":437}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":2728.7,"open":1467.1,"dcl":175.5,"responseEnd":1.6,"docMsg":{"at":203.29999995231628,"bytes":6027619,"sync":9.799999952316284,"frame":1263.7999999523163,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6832,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7284,"jsEventListeners":580},"after":{"documents":1,"nodes":7284,"jsEventListeners":580}} · trazas {} · errores []
