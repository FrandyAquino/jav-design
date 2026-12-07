# Resultados ultrareview · 2026-12-07T01:46:57.816Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/lod-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 3.7 / 6.4 / 5.5 · al terminar 5.2 / 6.4 / 5.5
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 337.5 () | 2687.8 () |
| fit-pan | evento→frame | 18 / 21.5 | 20.4 / 26.7 |
| fit-zoom | evento→frame | 34.8 / 122.1 | 34.4 / 129.3 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| fit-pan | 8.3 / 10 / 0 | 8.3 / 10.2 / 0 |
| fit-zoom | 8.4 / 33.3 / 31 | 8.4 / 42 / 33 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| fit-pan | 13 / 15.8 · 1.6 / 2.5 | 13.4 / 17.1 · 1.9 / 4.2 |
| fit-zoom | 15.5 / 66.3 · 2.2 / 8.4 | 16 / 67.5 · 2.1 / 8.4 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 187.3 | 514.2 | 139.5 | 184.7 | 55.4 | 1081.1 | — | — |
| 10000 | afterOpen | 189.6 | 1194 | 186.1 | 188.5 | 55.6 | 1813.8 | 203.6 | 140880 |
| 10000 | afterScenarios | 189.6 | 1531.8 | 166.6 | 188.5 | 55.7 | 2132.2 | 65.4 | 65106 |
| 50000 | home | 182.1 | 188.7 | 91.1 | 215.8 | 55 | 732.7 | — | — |
| 50000 | afterOpen | 140.7 | 2843.4 | 176.3 | 71.1 | 43.9 | 3275.4 | 787.7 | 481848 |
| 50000 | afterScenarios | 148.3 | 1618.7 | 162.4 | 99.8 | 44.3 | 2073.5 | 136.6 | 42845 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":578.7,"open":337.5,"dcl":49,"responseEnd":2.1,"docMsg":{"at":75.90000009536743,"bytes":1205032,"sync":2.5,"frame":261.7000000476837,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":0,"nodes":0,"allElements":2112,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3095,"zoom":0.8627910017967224} · guardado undefined · fugas {"before":{"documents":2,"nodes":5569,"jsEventListeners":483},"after":{"documents":2,"nodes":5569,"jsEventListeners":438}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":4411,"open":2687.8,"dcl":49.6,"responseEnd":1.9,"docMsg":{"at":79.90000009536743,"bytes":6027619,"sync":9.599999904632568,"frame":2607.9000000953674,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":0,"nodes":0,"allElements":6145,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":6883,"zoom":0.7275959849357605} · guardado undefined · fugas {"before":{"documents":2,"nodes":13313,"jsEventListeners":438},"after":{"documents":2,"nodes":13313,"jsEventListeners":438}} · trazas {} · errores []
