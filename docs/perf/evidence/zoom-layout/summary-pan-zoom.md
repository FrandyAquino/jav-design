# Resultados ultrareview · 2026-12-07T02:52:36.980Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/s1f-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 8.9 / 8.3 / 7.4 · al terminar 16.2 / 11.4 / 8.7
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 471.4 () | 1845.3 () |
| fit-pan | evento→frame | 87.2 / 121.5 | 210.5 / 353 |
| fit-zoom | evento→frame | 151.9 / 210.3 | 183.4 / 350.1 |
| pan | evento→frame | 18.8 / 34.9 | 21.3 / 30.2 |
| zoom | evento→frame | 18.7 / 21.9 | 21.6 / 31.6 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| fit-pan | 16.7 / 40.7 / 195 | 41.3 / 116.7 / 287 |
| fit-zoom | 25 / 75.2 / 112 | 24.1 / 125.2 / 106 |
| pan | 8.3 / 9.3 / 0 | 8.3 / 9.1 / 0 |
| zoom | 8.3 / 9.3 / 2 | 8.3 / 9.3 / 1 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| fit-pan | 55.5 / 75.7 · 1.1 / 2.1 | 123.6 / 233.8 · 2.8 / 14.9 |
| fit-zoom | 91.7 / 128 · 1.5 / 10.2 | 105.3 / 204 · 8.5 / 27 |
| pan | 14.8 / 25.1 · 0.7 / 1.1 | 14.4 / 22.6 · 1.2 / 2.6 |
| zoom | 14.5 / 16.6 · 1 / 1.9 | 14.4 / 22.8 · 1.5 / 3 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 188.6 | 510.2 | 145.1 | 186.3 | 55 | 1085.2 | — | — |
| 10000 | afterOpen | 189.7 | 895.6 | 167.5 | 188.9 | 55.2 | 1496.9 | 189 | 59271 |
| 10000 | afterScenarios | 189.9 | 1659.4 | 169.3 | 188.9 | 55.2 | 2262.7 | 121.7 | 30675 |
| 50000 | home | 189.3 | 1517.3 | 163.6 | 218.2 | 55.3 | 2143.7 | — | — |
| 50000 | afterOpen | 189.6 | 2010.3 | 171.2 | 218.8 | 55.6 | 2645.5 | 767 | 235256 |
| 50000 | afterScenarios | 160.9 | 2440.6 | 149.6 | 115.3 | 48.5 | 2914.9 | 54.7 | 8635 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":658,"open":471.4,"dcl":51.1,"responseEnd":2,"docMsg":{"at":79,"bytes":1205032,"sync":2.700000047683716,"frame":392.40000009536743,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":30,"nodes":360,"allElements":2716,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":1,"nodes":3140,"jsEventListeners":977},"after":{"documents":1,"nodes":3140,"jsEventListeners":437}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":4127,"open":1845.3,"dcl":96.9,"responseEnd":1.7,"docMsg":{"at":156.90000009536743,"bytes":6027619,"sync":12.099999904632568,"frame":1688.4000000953674,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6832,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7284,"jsEventListeners":760},"after":{"documents":1,"nodes":7284,"jsEventListeners":580}} · trazas {} · errores []
