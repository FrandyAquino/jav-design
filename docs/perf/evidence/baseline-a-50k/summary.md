# Resultados ultrareview · 2026-12-06T19:35:17.627Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 02a32dc (dirty false) · Electron 44.10.0
- Carga media al empezar 9.7 / 9.7 / 9.5 · al terminar 4.5 / 5.6 / 7.1
- Corridas por tamaño: 3 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 50.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 4312.6 (3611–5475) |
| fit-pan | evento→frame | 358.5 / 481.7 |
| fit-zoom | evento→frame | 343.8 / 521.1 |
| pan | evento→frame | 290 / 383.9 |
| zoom | evento→frame | 320.6 / 446.8 |
| hover | evento→frame | 211 / 260.5 |
| marquee | evento→frame | 281 / 1026.4 |
| undo | evento→frame asentado | — / — |
| redo | evento→frame asentado | — / — |
| palette-open | evento→frame asentado | 241.6 / 540.7 |
| palette-type | evento→frame asentado | 32 / 36.6 |
| remote-commit | reloj (harness) | 19.7 / 43.5 |
| screenshot-card | reloj (harness) | 501.2 / 526.5 |
| screenshot-page | reloj (harness) | 61121.5 / 61121.5 |
| search-rpc | reloj (harness) | 4.5 / 10.3 |
| zoom-to-fit | evento→frame asentado | 4113.5 / 4113.5 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 50000 |
|---|---|
| fit-pan | 23.4 / 283.4 / 229 |
| fit-zoom | 10 / 316 / 90 |
| pan | 15.7 / 258.3 / 179 |
| zoom | 9.1 / 269.6 / 81 |
| hover | 8.4 / 225 / 64 |
| marquee | 199.7 / 380.4 / 100 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 50000 |
|---|---|
| fit-pan | 107.4 / 168.2 · 186.5 / 222.6 |
| fit-zoom | 90.4 / 169.7 · 183.4 / 261.3 |
| pan | 58.8 / 120.1 · 179.2 / 216 |
| zoom | 79.9 / 130.8 · 177.4 / 223.5 |
| hover | 19.9 / 34.7 · 155.9 / 195.3 |
| marquee | 32.6 / 199.1 · 182.1 / 209.2 |
| undo | 0.2 / 0.4 · 6.5 / 6.8 |
| redo | 0.1 / 0.3 · 6.6 / 7.2 |
| palette-open | 0.1 / 0.2 · 3.1 / 3.5 |
| zoom-to-fit | 0.3 / 0.3 · 8.1 / 8.1 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 50000 | home | 174.6 | 904.2 | null | 196.4 | 173.1 | 1306.2 | — | — |
| 50000 | afterOpen | 186 | 1373 | null | 217.3 | 218.2 | 1994.5 | 835.1 | 261317 |
| 50000 | afterScenarios | 141 | 7438.7 | null | 97.6 | 165.2 | 7916.5 | 417.7 | 177580 |

## Montaje y otros datos por tamaño (corrida 0)

- **50000**: doc 6.03 MB · abrir {"harnessWallMs":6667.5,"open":4312.6,"dcl":569,"responseEnd":2,"docMsg":{"at":598.1999998092651,"bytes":6027619,"sync":11.400000095367432,"frame":3717.100000143051,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87210,"zoom":0.05000000074505806} · tras encajar {"roots":3920,"nodes":47040,"allElements":87434,"zoom":0.05000000074505806} · guardado undefined · fugas {"before":{"documents":2,"nodes":109579,"jsEventListeners":622},"after":{"documents":2,"nodes":109579,"jsEventListeners":619}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"script":20709,"layerize":2995.1,"paint":1008.5,"hitTest":663.1,"commit":282.6,"layout":241.5,"prePaint":166.6,"style":69.8,"gc":63.5},"threadTaskMs":{"CrRendererMain":23058.8,"CrGpuMain":6754.7,"Compositor":722.9,"VizCompositorThread":286.8,"CrBrowserMain":39,"PerfettoTrace":38.4,"Chrome_ChildIOThread":16,"Chrome_DevToolsHandlerThread":5.4,"ThreadPoolServiceThread":0.4,"Chrome_IOThread":0.2}},"fit-zoom":{"rendererMainPhasesMs":{"script":39798.3,"layerize":2853.4,"paint":1606.3,"style":1169.9,"layout":675.8,"prePaint":513.8,"hitTest":304.3,"gc":277.4,"commit":87.9},"threadTaskMs":{"CrRendererMain":38301.3,"CrGpuMain":4950.6,"Compositor":845.5,"VizCompositorThread":437.2,"PerfettoTrace":98.3,"CrBrowserMain":65.8,"Chrome_ChildIOThread":13.9,"Chrome_DevToolsHandlerThread":12,"Chrome_IOThread":0.2}},"remote-commit":{"rendererMainPhasesMs":{"script":945.9,"layerize":213.5,"paint":183.1,"style":75.2,"gc":15.5,"layout":13.8,"prePaint":10.2,"commit":1.7,"hitTest":1.2},"threadTaskMs":{"CrRendererMain":1800.9,"CrGpuMain":133.9,"Compositor":40.6,"CrBrowserMain":37.7,"VizCompositorThread":36.9,"PerfettoTrace":11.4,"Chrome_DevToolsHandlerThread":0.3,"Chrome_ChildIOThread":0.3}}} · errores []
