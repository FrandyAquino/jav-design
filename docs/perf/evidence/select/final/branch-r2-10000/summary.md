# Resultados ultrareview · 2026-12-07T16:52:57.157Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/final.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 6.7 / 15.1 / 19.4 · al terminar 8.5 / 14.9 / 19.2
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 495.6 () |
| hover | evento→frame | 8 / 10.6 |
| select | evento→frame asentado | 34 / 34.6 |
| select-root | evento→frame asentado | 34.2 / 35.3 |
| shift-select | evento→frame asentado | 33.3 / 34.7 |
| drag | evento→frame | 8.5 / 11.1 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 |
|---|---|
| hover | 8.3 / 9.9 / 0 |
| drag | 8.3 / 10.2 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 |
|---|---|
| hover | 6 / 7.9 · 0.2 / 0.5 |
| select | 2.1 / 4.7 · 0.5 / 1 |
| select-root | 1.8 / 2.8 · 0.4 / 0.6 |
| shift-select | 2.5 / 2.8 · 0.5 / 0.7 |
| drag | 5.5 / 7.9 · 0.8 / 0.9 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 176.2 | 115.9 | 65 | 179.9 | 53.8 | 590.8 | — | — |
| 10000 | afterOpen | 166.6 | 716.5 | 120.5 | 146.1 | 49.8 | 1199.5 | 196.6 | 53266 |
| 10000 | afterScenarios | 163.6 | 723.1 | 103 | 135.6 | 48.9 | 1174.2 | 125.4 | 41782 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":970.9,"open":495.6,"dcl":158,"responseEnd":18.9,"docMsg":{"at":183.70000004768372,"bytes":1205032,"sync":3,"frame":312.09999990463257,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.05261959880590439} · tras encajar {"roots":40,"nodes":480,"allElements":3046,"zoom":0.86531001329422} · guardado undefined · fugas {"before":{"documents":5,"nodes":3542,"jsEventListeners":1114},"after":{"documents":5,"nodes":3542,"jsEventListeners":465}} · trazas {} · errores []
