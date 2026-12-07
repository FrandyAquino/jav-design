# Resultados ultrareview · 2026-12-07T01:23:21.436Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 4.2 / 2.7 / 2.2 · al terminar 4.3 / 3.7 / 2.8
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 319 (318.4–319.7) | 1386.5 (1356.5–1416.5) |
| fit-pan | evento→frame | 51.8 / 123.7 | 220.8 / 942.6 |
| fit-zoom | evento→frame | 98 / 128.5 | 148.1 / 311 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| fit-pan | 16.6 / 41.4 / 65 | 50 / 296.1 / 299.5 |
| fit-zoom | 16.7 / 50 / 72.5 | 20.8 / 117 / 98 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| fit-pan | 31.3 / 82.5 · 0.9 / 1.2 | 147.7 / 659.7 · 2.3 / 8.6 |
| fit-zoom | 55.5 / 80.6 · 1.2 / 6.7 | 83.3 / 184.1 · 6.7 / 22.5 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 187.8 | 511.3 | 132.9 | 184.4 | 55.1 | 1071.4 | — | — |
| 10000 | afterOpen | 188.6 | 837.3 | 155.4 | 186.9 | 55.4 | 1423.5 | 192.7 | 59180.5 |
| 10000 | afterScenarios | 188.9 | 1714.2 | 182.8 | 186.9 | 55.4 | 2328.2 | 106.3 | 29381 |
| 50000 | home | 188.8 | 1446 | 158.6 | 217.7 | 55.1 | 2066.1 | — | — |
| 50000 | afterOpen | 189.5 | 2615.9 | 175.9 | 218.3 | 55.4 | 3254.9 | 847 | 261318.5 |
| 50000 | afterScenarios | 164.4 | 4002.2 | 180.8 | 124.2 | 51.1 | 4522.7 | 48.2 | 7284 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":457.9,"open":318.4,"dcl":48.1,"responseEnd":2.2,"docMsg":{"at":75.89999985694885,"bytes":1205032,"sync":2.4000000953674316,"frame":242.5,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3076,"zoom":0.8627910017967224} · guardado undefined · fugas {"before":{"documents":1,"nodes":3572,"jsEventListeners":442},"after":{"documents":1,"nodes":3572,"jsEventListeners":437}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":2641.4,"open":1356.5,"dcl":78.5,"responseEnd":1.5,"docMsg":{"at":109.80000019073486,"bytes":6027619,"sync":10,"frame":1246.6999998092651,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6832,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7284,"jsEventListeners":437},"after":{"documents":1,"nodes":7284,"jsEventListeners":437}} · trazas {} · errores []
