# Resultados ultrareview · 2026-12-06T23:55:52.827Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit ac054bf (dirty true) · Electron 44.10.0
- Carga media al empezar 4.2 / 3.8 / 3.5 · al terminar 3.6 / 3.8 / 3.5
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 104.3 (103–105.6) | 329 (328.1–329.9) | 2091 (1497.6–2684.4) |
| select | evento→frame asentado | 23.2 / 30.9 | 27 / 31.9 | 35.3 / 41.7 |
| select-root | evento→frame asentado | 25.7 / 33.1 | 31.8 / 33.8 | 36.8 / 46.9 |
| shift-select | evento→frame asentado | 23.2 / 27.9 | 24.5 / 28.4 | 29.1 / 35.6 |
| nudge | evento→frame asentado | 24.4 / 28.9 | 25.2 / 47.9 | 54.2 / 131.6 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|
| select | 3.8 / 4.4 · 3 / 3.6 | 5.3 / 6 · 3.1 / 3.4 | 7.4 / 8.4 · 4.2 / 5.1 |
| select-root | 3 / 3.2 · 2.8 / 3.7 | 4.6 / 5.4 · 3.9 / 8.9 | 5.9 / 6.5 · 6.3 / 16.4 |
| shift-select | 3.1 / 3.7 · 2.7 / 3.1 | 5.8 / 6.1 · 3.3 / 3.9 | 7 / 8.2 · 4 / 6.3 |
| nudge | 0.2 / 0.3 · 0.6 / 0.9 | 0.1 / 0.3 · 0.4 / 0.9 | 0.2 / 0.2 · 0.8 / 1.2 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 180.9 | 218.5 | 106.7 | 159.3 | 54.7 | 719.9 | — | — |
| 1000 | afterOpen | 185 | 264.5 | 112.1 | 159.7 | 55.1 | 776.3 | 41.1 | 8854 |
| 1000 | afterScenarios | 186 | 317.3 | 116.3 | 174.8 | 55.1 | 849.5 | 27 | 3559 |
| 10000 | home | 188 | 518.4 | 141.1 | 184.5 | 55.2 | 1087.2 | — | — |
| 10000 | afterOpen | 188.7 | 787.4 | 148.5 | 187.1 | 55.3 | 1366.9 | 197.7 | 59271 |
| 10000 | afterScenarios | 189.1 | 721.3 | 139.8 | 236 | 55.4 | 1341.4 | 69.2 | 4725 |
| 50000 | home | 185.3 | 752.8 | 128.2 | 216.4 | 54.9 | 1337.6 | — | — |
| 50000 | afterOpen | 188.3 | 2191 | 169.4 | 217.6 | 55.3 | 2821.6 | 838.5 | 244314.5 |
| 50000 | afterScenarios | 185.6 | 2139.8 | 163.8 | 516.6 | 55.4 | 3061.2 | 101.8 | 7986.5 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":125.9,"open":105.6,"dcl":35.7,"responseEnd":1.9,"docMsg":{"at":56.60000014305115,"bytes":132340,"sync":0.5999999046325684,"frame":49,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":2147,"zoom":0.7628819942474365} · guardado {"saveToDiskMs":{"n":10,"p50":18.1,"p95":196.3,"max":338},"docFileMB":0.3} · fugas {"before":{"documents":5,"nodes":2632,"jsEventListeners":536},"after":{"documents":5,"nodes":2632,"jsEventListeners":484}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":486.3,"open":329.9,"dcl":40.7,"responseEnd":1.8,"docMsg":{"at":65.59999990463257,"bytes":1205032,"sync":2.5,"frame":264.2999999523163,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.05246639996767044} · tras encajar {"roots":48,"nodes":576,"allElements":3299,"zoom":0.8627910017967224} · guardado {"saveToDiskMs":{"n":10,"p50":42.1,"p95":274.3,"max":430.5},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":3832,"jsEventListeners":525},"after":{"documents":5,"nodes":3832,"jsEventListeners":484}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3128.7,"open":1497.6,"dcl":80.6,"responseEnd":1.8,"docMsg":{"at":108.10000014305115,"bytes":6027619,"sync":10.399999856948853,"frame":1389.5,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":7055,"zoom":0.7275959849357605} · guardado {"saveToDiskMs":{"n":10,"p50":91,"p95":357.3,"max":555},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":7544,"jsEventListeners":647},"after":{"documents":5,"nodes":7544,"jsEventListeners":627}} · trazas {} · errores []
