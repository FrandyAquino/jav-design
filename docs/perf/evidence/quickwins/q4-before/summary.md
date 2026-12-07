# Resultados ultrareview · 2026-12-06T23:53:06.676Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/q3-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit ac054bf (dirty true) · Electron 44.10.0
- Carga media al empezar 4 / 3.5 / 3.3 · al terminar 4.3 / 3.9 / 3.5
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 110.2 (104.8–115.6) | 331 (330.4–331.7) | 3517.1 (2839.7–4194.4) |
| select | evento→frame asentado | 22.6 / 31.2 | 26.6 / 31.8 | 29.7 / 34.4 |
| select-root | evento→frame asentado | 24.4 / 32.7 | 31.6 / 33.5 | 31.7 / 42.8 |
| shift-select | evento→frame asentado | 23.1 / 28.1 | 24.4 / 27.8 | 25.1 / 33 |
| nudge | evento→frame asentado | 24.4 / 28 | 24.9 / 48.5 | 54.4 / 134.7 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|
| select | 3.5 / 4.4 · 9.6 / 10 | 5.1 / 5.6 · 9.7 / 10.8 | 5.9 / 6.8 · 9.3 / 10.3 |
| select-root | 3 / 3.3 · 12.2 / 12.9 | 4.4 / 4.9 · 12.3 / 15.3 | 5.6 / 5.9 · 10.3 / 22.3 |
| shift-select | 3.2 / 3.6 · 4.2 / 5.8 | 5.6 / 5.9 · 4.6 / 6.7 | 5.7 / 5.9 · 4.9 / 8 |
| nudge | 0.2 / 0.3 · 0.6 / 0.9 | 0.1 / 0.3 · 0.3 / 0.7 | 0.1 / 0.2 · 0.7 / 1.1 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 182.3 | 221.3 | 106.4 | 159.2 | 54.8 | 723.8 | — | — |
| 1000 | afterOpen | 185.4 | 269 | 111.1 | 159.6 | 55.1 | 780.2 | 41.3 | 8854 |
| 1000 | afterScenarios | 186.1 | 320.5 | 115.3 | 171.8 | 55.2 | 848.7 | 35.8 | 3547 |
| 10000 | home | 188.1 | 525.4 | 138.3 | 184.7 | 55.1 | 1091.5 | — | — |
| 10000 | afterOpen | 188.8 | 765.2 | 156.6 | 187.2 | 55.3 | 1353 | 199.6 | 59140 |
| 10000 | afterScenarios | 189.1 | 715.6 | 145.8 | 236.4 | 55.3 | 1342.1 | 59.3 | 4532 |
| 50000 | home | 175.6 | 117.1 | 65.2 | 199.8 | 54.5 | 612.1 | — | — |
| 50000 | afterOpen | 186.6 | 1758.3 | 161.9 | 217.6 | 55.3 | 2379.6 | 617 | 180909.5 |
| 50000 | afterScenarios | 184.8 | 1776 | 155 | 507.6 | 55.3 | 2678.6 | 189 | 8304 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":141,"open":115.6,"dcl":38.8,"responseEnd":2.2,"docMsg":{"at":59.200000047683716,"bytes":132340,"sync":0.5,"frame":56.5,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":35,"nodes":420,"allElements":2147,"zoom":0.7628819942474365} · guardado {"saveToDiskMs":{"n":10,"p50":19.4,"p95":192.3,"max":332.8},"docFileMB":0.3} · fugas {"before":{"documents":5,"nodes":2632,"jsEventListeners":510},"after":{"documents":5,"nodes":2632,"jsEventListeners":484}} · trazas {} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":487.2,"open":330.4,"dcl":41.7,"responseEnd":1.7,"docMsg":{"at":68.40000009536743,"bytes":1205032,"sync":2.299999952316284,"frame":262,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.052542999386787415} · tras encajar {"roots":40,"nodes":480,"allElements":3139,"zoom":0.8640509843826294} · guardado {"saveToDiskMs":{"n":10,"p50":47.6,"p95":266.4,"max":426.2},"docFileMB":2.7} · fugas {"before":{"documents":5,"nodes":3640,"jsEventListeners":523},"after":{"documents":5,"nodes":3640,"jsEventListeners":484}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":5887.9,"open":4194.4,"dcl":1412.9,"responseEnd":2.2,"docMsg":{"at":1444.7000000476837,"bytes":6027619,"sync":11.399999856948853,"frame":2749.7000000476837,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":35,"nodes":420,"allElements":7055,"zoom":0.7275959849357605} · guardado {"saveToDiskMs":{"n":10,"p50":89.1,"p95":351,"max":557.2},"docFileMB":13.3} · fugas {"before":{"documents":5,"nodes":7544,"jsEventListeners":529},"after":{"documents":5,"nodes":7544,"jsEventListeners":484}} · trazas {} · errores []
