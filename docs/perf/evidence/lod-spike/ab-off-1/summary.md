# Resultados ultrareview · 2026-12-07T01:45:48.878Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/lod-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 6.1 / 7.4 / 5.7 · al terminar 3.7 / 6.4 / 5.5
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 360.4 () | 1488.1 () |
| fit-pan | evento→frame | 61.5 / 90.1 | 154.3 / 205.6 |
| fit-zoom | evento→frame | 105.9 / 126.2 | 135 / 300.8 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| fit-pan | 16.6 / 25.1 / 120 | 32.5 / 75 / 262 |
| fit-zoom | 16.7 / 50 / 74 | 16.8 / 105.5 / 89 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| fit-pan | 38.7 / 55 · 0.8 / 1.1 | 93.9 / 134 · 2 / 8.1 |
| fit-zoom | 62.6 / 76.3 · 1.1 / 6.2 | 73.8 / 148.5 · 6.5 / 20.8 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 173.4 | 115.2 | 64.7 | 179.3 | 54 | 586.6 | — | — |
| 10000 | afterOpen | 185.1 | 541.4 | 159.7 | 187 | 55.5 | 1128.7 | 113.7 | 29859 |
| 10000 | afterScenarios | 185.9 | 1205.9 | 144.4 | 187.1 | 55.5 | 1778.8 | 105.6 | 29389 |
| 50000 | home | 188.9 | 1311.8 | 160.5 | 217.8 | 55.4 | 1934.4 | — | — |
| 50000 | afterOpen | 189.9 | 2461.2 | 190.6 | 219.2 | 55.8 | 3116.7 | 847.2 | 268139 |
| 50000 | afterScenarios | 187 | 4076 | 176.9 | 172.9 | 55.9 | 4668.7 | 253.3 | 79545 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":633.8,"open":360.4,"dcl":40,"responseEnd":4.4,"docMsg":{"at":76.40000009536743,"bytes":1205032,"sync":3.0999999046325684,"frame":284,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24096,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3080,"zoom":0.8627910017967224} · guardado undefined · fugas {"before":{"documents":1,"nodes":3580,"jsEventListeners":438},"after":{"documents":1,"nodes":3580,"jsEventListeners":438}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":2890.8,"open":1488.1,"dcl":189.1,"responseEnd":4.3,"docMsg":{"at":215.5,"bytes":6027619,"sync":9.599999904632568,"frame":1272.5999999046326,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87216,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6836,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":1,"nodes":7292,"jsEventListeners":581},"after":{"documents":1,"nodes":7292,"jsEventListeners":581}} · trazas {} · errores []
