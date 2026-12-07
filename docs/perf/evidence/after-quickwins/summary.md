# Resultados ultrareview · 2026-12-07T00:52:18.090Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit dd67a11 (dirty false) · Electron 44.10.0
- Carga media al empezar 5.4 / 3.9 / 3 · al terminar 1.9 / 2.1 / 2.3
- Corridas por tamaño: 3 · arranques en frío: 6

## Arranque en frío (ms desde spawn)

| Hito | primera | mediana resto | rango resto |
|---|---|---|---|
| report:starting | 209 | 107.9 | 100.2–111.6 |
| health | 487.8 | 327.2 | 320.4–336.9 |
| report:server-ready | 528.4 | 370 | 364.3–378.2 |
| cdpTarget | 592.1 | 423.3 | 416.6–431.9 |
| rendererNavStart | 587.3 | 414.3 | 410.8–422 |
| rendererResponseEnd | 607.2 | 427.5 | 425–438 |
| rendererDCL | 660.3 | 468.4 | 465.3–486.7 |
| fcp | 779.3 | 576.6 | 568.6–594 |
| lcp | 1127.3 | 960.6 | 592.9–966.3 |
| rendererLoad | 660.7 | 468.6 | 465.6–486.9 |

RSS en Inicio (última corrida, MB): main 186.1 · gpu 111.4 · utility 54.8 · renderer 238.9 · server 161.5 · total 752.7

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 101.8 (98.2–105.1) | 306.8 (304.1–314.6) | 1337.7 (1336.6–1442.8) |
| fit-pan | evento→frame | 17.8 / 20.1 | 56.9 / 87 | 135 / 200.9 |
| fit-zoom | evento→frame | 20.3 / 29.9 | 102.9 / 122.2 | 131.6 / 281.1 |
| pan | evento→frame | 17 / 26.2 | 18.4 / 26.1 | 20.3 / 29.9 |
| zoom | evento→frame | 17 / 26 | 17.9 / 26.2 | 20.6 / 32.6 |
| hover | evento→frame | 8.1 / 11.1 | 8.7 / 11.8 | 9.3 / 12.3 |
| select | evento→frame asentado | 31.1 / 38.4 | 31.1 / 39.1 | 38 / 44.6 |
| select-root | evento→frame asentado | 32.5 / 38.3 | 32.4 / 42.8 | 39.9 / 53.3 |
| shift-select | evento→frame asentado | 23.1 / 31.9 | 24.3 / 32.7 | 33.3 / 39.4 |
| marquee | evento→frame | 7.6 / 26.6 | 7.5 / 23.3 | 8 / 20.1 |
| drag | evento→frame | 8.4 / 10.9 | 8.9 / 11.2 | 9.3 / 12.5 |
| nudge | evento→frame asentado | 23.8 / 34.5 | 24.7 / 55.4 | 48.9 / 131 |
| undo | evento→frame asentado | 23.7 / 25 | 27.5 / 31.8 | 40.6 / 51.9 |
| redo | evento→frame asentado | 24 / 75.5 | 28.4 / 33.4 | 40.3 / 89.3 |
| text-enter-edit | evento→frame asentado | 42.9 / 42.9 | 54.9 / 54.9 | 85.6 / 85.6 |
| text-type | evento→frame asentado | 11.7 / 14 | 12.7 / 15.7 | 13.7 / 16.2 |
| text-commit | evento→frame asentado | 30.8 / 30.8 | 44.9 / 44.9 | 129.3 / 129.3 |
| palette-open | evento→frame asentado | 18.3 / 27.4 | 19.9 / 28.8 | 24.9 / 34.2 |
| palette-type | evento→frame asentado | 11.1 / 15.4 | 12.1 / 16.5 | 15.1 / 20.2 |
| remote-commit | reloj (harness) | 1.4 / 5 | 3.3 / 7 | 12.4 / 18.1 |
| screenshot-card | reloj (harness) | 33.2 / 63.4 | 38.8 / 61.2 | 119.3 / 133.9 |
| screenshot-page | reloj (harness) | 934 / 1040.2 | 10081 / 10196.9 | 51587.8 / 51587.8 |
| search-rpc | reloj (harness) | 0.9 / 2.7 | 2.2 / 5 | 4.6 / 13.1 |
| zoom-to-fit | evento→frame asentado | 57.3 / 57.3 | 269.9 / 269.9 | 702.3 / 702.3 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|
| fit-pan | 8.3 / 8.4 / 0 | 12.6 / 25 / 61 | 25 / 74.9 / 218 |
| fit-zoom | 8.3 / 9 / 0 | 16.7 / 50 / 72 | 16.7 / 100 / 88 |
| pan | 8.3 / 8.5 / 0 | 8.3 / 8.8 / 0 | 8.3 / 10 / 0 |
| zoom | 8.3 / 8.5 / 0 | 8.3 / 9.5 / 0 | 8.3 / 9.2 / 0 |
| hover | 8.3 / 9.6 / 0 | 8.3 / 9.9 / 0 | 8.3 / 8.5 / 0 |
| marquee | 8.3 / 9.4 / 0 | 8.3 / 9.6 / 0 | 8.3 / 9.8 / 0 |
| drag | 8.3 / 9 / 0 | 8.3 / 8.5 / 0 | 8.3 / 9.5 / 1 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|
| fit-pan | 13.9 / 15.3 · 0.6 / 0.9 | 32.6 / 47.1 · 0.9 / 1.1 | 80.8 / 133.7 · 2 / 7.9 |
| fit-zoom | 13.9 / 22.4 · 0.8 / 2.8 | 59.4 / 78.3 · 1.1 / 6.6 | 72.1 / 151.3 · 6.5 / 21.7 |
| pan | 13.9 / 21.9 · 0.6 / 1.1 | 13.6 / 20.7 · 0.8 / 1.1 | 13.5 / 21.6 · 1.2 / 2.3 |
| zoom | 13.6 / 21 · 1 / 2.4 | 13.5 / 20.9 · 1.1 / 2.5 | 13.3 / 22 · 1.5 / 2.6 |
| hover | 5.5 / 7.7 · 0.7 / 1.2 | 5.5 / 8.1 · 0.8 / 1.4 | 5.2 / 8.3 · 1.3 / 1.8 |
| select | 4 / 4.7 · 3.7 / 4.9 | 5.4 / 5.9 · 3.9 / 5.4 | 7.2 / 8 · 5.1 / 6.3 |
| select-root | 2.9 / 3.6 · 3.2 / 4.5 | 3.8 / 5.3 · 4.1 / 9.9 | 5 / 6.2 · 6.9 / 23.2 |
| shift-select | 3 / 4 · 2.9 / 3.3 | 5 / 5.5 · 3.8 / 5 | 7.8 / 8.4 · 5.1 / 8.6 |
| marquee | 5.7 / 7.8 · 0.3 / 2.9 | 5.7 / 7.5 · 0.4 / 2.4 | 5.2 / 6.5 · 0.9 / 3.5 |
| drag | 5.3 / 7.1 · 0.8 / 1.2 | 5 / 6.8 · 1.1 / 1.8 | 4.3 / 6.4 · 1.9 / 2.4 |
| nudge | 0.3 / 0.4 · 0.9 / 1.2 | 0.1 / 0.3 · 0.6 / 0.9 | 0.1 / 0.2 · 0.8 / 1.5 |
| undo | 0.3 / 0.4 · 0.8 / 0.9 | 0.3 / 0.4 · 0.9 / 1.1 | 0.2 / 0.3 · 1.4 / 2.5 |
| redo | 0.3 / 0.4 · 0.8 / 1 | 0.3 / 0.4 · 0.9 / 1.2 | 0.2 / 0.4 · 1 / 2 |
| text-enter-edit | 3.6 / 3.6 · 4.1 / 4.1 | 5.2 / 5.2 · 4.5 / 4.5 | 6.5 / 6.5 · 5.8 / 5.8 |
| palette-open | 0.3 / 0.4 · 0.9 / 1.1 | 0.3 / 0.4 · 1.1 / 1.3 | 0.3 / 0.4 · 2.2 / 2.5 |
| zoom-to-fit | 0.4 / 0.4 · 1 / 1 | 0.4 / 0.4 · 1.4 / 1.4 | 0.8 / 0.8 · 2.5 / 2.5 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 173.4 | 101.5 | 65.7 | 157.1 | 54.7 | 552.3 | — | — |
| 1000 | afterOpen | 185.2 | 230.3 | 113.3 | 160.6 | 55 | 744.3 | 26.4 | 4593 |
| 1000 | afterScenarios | 186.7 | 698.1 | 135.1 | 169.8 | 55.8 | 1244 | 28.2 | 8006 |
| 10000 | home | 188 | 506.4 | 143.1 | 184.5 | 54.9 | 1076.9 | — | — |
| 10000 | afterOpen | 188.8 | 784 | 153.5 | 187 | 55.3 | 1373 | 192.4 | 59266 |
| 10000 | afterScenarios | 189.4 | 3532.5 | 189.7 | 192.9 | 56.1 | 4160.6 | 103.4 | 44724 |
| 50000 | home | 189 | 1284.1 | 142.3 | 217.4 | 55.2 | 1888 | — | — |
| 50000 | afterOpen | 189.7 | 2394.2 | 177 | 218 | 55.4 | 3034.3 | 851.5 | 261323 |
| 50000 | afterScenarios | 141.3 | 7402.6 | 125.6 | 173.2 | 44.8 | 7918.8 | 271.7 | 100246 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":194.6,"open":101.8,"dcl":23.9,"responseEnd":5.2,"docMsg":{"at":45.69999980926514,"bytes":132340,"sync":0.8000001907348633,"frame":56.90000009536743,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3392,"zoom":0.10324499756097794} · tras encajar {"roots":100,"nodes":1200,"allElements":3603,"zoom":0.10324499756097794} · guardado {"saveToDiskMs":{"n":10,"p50":19.9,"p95":196.4,"max":339.9},"docFileMB":0.3} · fugas {"before":{"documents":1,"nodes":4399,"jsEventListeners":478},"after":{"documents":1,"nodes":4399,"jsEventListeners":473}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"script":474.2,"layerize":316.8,"paint":156.5,"hitTest":87.5,"style":46.7,"layout":27.8,"commit":23.5,"prePaint":15.4,"gc":7},"threadTaskMs":{"CrRendererMain":1613.1,"CrGpuMain":795.8,"Compositor":208.4,"VizCompositorThread":87.2,"CrBrowserMain":48.1,"Chrome_DevToolsHandlerThread":10.5,"Chrome_ChildIOThread":5.3,"PerfettoTrace":4.7,"Chrome_IOThread":0.1,"ThreadPoolServiceThread":0.1}},"fit-zoom":{"rendererMainPhasesMs":{"script":449.7,"layerize":141.1,"paint":137.1,"style":107.7,"layout":39.4,"hitTest":27,"prePaint":22.4,"commit":12,"gc":5.4},"threadTaskMs":{"CrRendererMain":1153.9,"CrGpuMain":573.7,"Compositor":113.5,"VizCompositorThread":45.8,"CrBrowserMain":22.2,"Chrome_DevToolsHandlerThread":5,"PerfettoTrace":3.1,"Chrome_ChildIOThread":2.9,"ThreadPoolServiceThread":0.2,"Chrome_IOThread":0.1}},"remote-commit":{"rendererMainPhasesMs":{"script":66.7,"layerize":4.8,"gc":3.5,"style":3.2,"paint":2.1,"layout":1.9,"commit":1.1,"prePaint":0.6,"hitTest":0.2},"threadTaskMs":{"CrRendererMain":123.8,"CrGpuMain":23.4,"Compositor":12.6,"VizCompositorThread":10.2,"CrBrowserMain":1.9,"PerfettoTrace":1,"Chrome_DevToolsHandlerThread":0.1,"Chrome_ChildIOThread":0.1}}} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":439.7,"open":304.1,"dcl":37.9,"responseEnd":1.5,"docMsg":{"at":63.10000014305115,"bytes":1205032,"sync":2.299999952316284,"frame":241,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24092,"zoom":0.05246639996767044} · tras encajar {"roots":1000,"nodes":12000,"allElements":24303,"zoom":0.05246639996767044} · guardado {"saveToDiskMs":{"n":10,"p50":55.6,"p95":285,"max":449.9},"docFileMB":2.7} · fugas {"before":{"documents":1,"nodes":29599,"jsEventListeners":476},"after":{"documents":1,"nodes":29599,"jsEventListeners":473}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"layerize":4081.2,"paint":1507.9,"script":1316.4,"hitTest":410.9,"layout":136.2,"style":127,"commit":96,"prePaint":52.1,"gc":12.3},"threadTaskMs":{"CrRendererMain":10960,"CrGpuMain":4008.8,"Compositor":572.5,"VizCompositorThread":99.6,"CrBrowserMain":41.7,"Chrome_DevToolsHandlerThread":12.7,"Chrome_ChildIOThread":6.1,"PerfettoTrace":5.3,"Chrome_IOThread":0.1,"ThreadPoolServiceThread":0.1}},"fit-zoom":{"rendererMainPhasesMs":{"script":2362.9,"layerize":2029.1,"paint":1050.5,"style":649.6,"layout":296.1,"prePaint":197.8,"hitTest":168.9,"commit":95.9,"gc":21.5},"threadTaskMs":{"CrRendererMain":8383.2,"CrGpuMain":3199.4,"Compositor":406.6,"VizCompositorThread":104.3,"CrBrowserMain":25.4,"PerfettoTrace":7.3,"Chrome_ChildIOThread":7.3,"Chrome_DevToolsHandlerThread":6.5,"Chrome_IOThread":0.1,"ThreadPoolServiceThread":0}},"remote-commit":{"rendererMainPhasesMs":{"script":226.3,"layerize":67.4,"style":24,"paint":14.8,"layout":10.2,"hitTest":8.4,"gc":8.1,"prePaint":0.9,"commit":0.6},"threadTaskMs":{"CrRendererMain":538.7,"CrGpuMain":115.7,"Compositor":12.1,"VizCompositorThread":8.1,"CrBrowserMain":2,"PerfettoTrace":1.5,"Chrome_ChildIOThread":0.2,"Chrome_DevToolsHandlerThread":0.1,"ThreadPoolServiceThread":0}}} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":2599.8,"open":1336.6,"dcl":59.9,"responseEnd":1.9,"docMsg":{"at":85.60000014305115,"bytes":6027619,"sync":9.699999809265137,"frame":1251.0999999046326,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87212,"zoom":0.05000000074505806} · tras encajar {"roots":2640,"nodes":31680,"allElements":61823,"zoom":0.05000000074505806} · guardado {"saveToDiskMs":{"n":10,"p50":116.2,"p95":367.9,"max":563.4},"docFileMB":13.3} · fugas {"before":{"documents":1,"nodes":74042,"jsEventListeners":618},"after":{"documents":1,"nodes":74042,"jsEventListeners":616}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"script":3281.6,"layerize":2732.5,"paint":1102.5,"hitTest":429.1,"layout":198.8,"commit":190.3,"prePaint":142,"style":88.1,"gc":31.6},"threadTaskMs":{"CrRendererMain":10441.9,"CrGpuMain":5567.2,"Compositor":458.9,"VizCompositorThread":110.4,"CrBrowserMain":16.1,"PerfettoTrace":13.4,"Chrome_ChildIOThread":8.7,"Chrome_DevToolsHandlerThread":2.5,"Chrome_IOThread":0.1}},"fit-zoom":{"rendererMainPhasesMs":{"script":4643.6,"layerize":2018.2,"paint":1157.3,"style":763,"layout":381.7,"prePaint":325.5,"hitTest":266.4,"commit":206.5,"gc":47},"threadTaskMs":{"CrRendererMain":11056.1,"CrGpuMain":4017.4,"Compositor":494.7,"VizCompositorThread":129.3,"CrBrowserMain":21.6,"PerfettoTrace":14.5,"Chrome_ChildIOThread":10,"Chrome_DevToolsHandlerThread":4.5,"Chrome_IOThread":0}},"remote-commit":{"rendererMainPhasesMs":{"script":576.2,"layerize":109.4,"style":59.1,"hitTest":29.2,"paint":28.1,"layout":24.3,"gc":23.6,"prePaint":5.2,"commit":0.2},"threadTaskMs":{"CrRendererMain":1019.9,"CrGpuMain":94.2,"Compositor":7.6,"VizCompositorThread":4,"CrBrowserMain":2,"PerfettoTrace":1.7,"Chrome_ChildIOThread":0.2,"Chrome_DevToolsHandlerThread":0.1}}} · errores []
