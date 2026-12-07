# Resultados ultrareview · 2026-12-06T19:17:47.639Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 02a32dc (dirty false) · Electron 44.10.0
- Carga media al empezar 7.9 / 9.7 / 10 · al terminar 11.6 / 10 / 9.6
- Corridas por tamaño: 3 · arranques en frío: 6

## Arranque en frío (ms desde spawn)

| Hito | primera | mediana resto | rango resto |
|---|---|---|---|
| report:starting | 119.4 | 132 | 123.3–136.4 |
| health | 432 | 455.8 | 408.9–471.7 |
| report:server-ready | 447.2 | 464.4 | 447.3–526.9 |
| cdpTarget | 507.8 | 527.8 | 514.2–583.3 |
| rendererNavStart | 497.3 | 518.6 | 503.9–573.5 |
| rendererResponseEnd | 517.2 | 535.7 | 520.4–591.1 |
| rendererDCL | 572.4 | 595.1 | 579.6–648.8 |
| fcp | 701.3 | 736.9 | 704.5–789.5 |
| lcp | 1069.3 | 1060.5 | 715.9–1157.5 |
| rendererLoad | 572.7 | 595.5 | 579.8–649 |

RSS en Inicio (última corrida, MB): main 185.8 · utility 201 · renderer 223.1 · server 161.7 · total 771.6

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 100 nodos | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 81.3 (80.7–87.6) | 111.2 (109.5–112.9) | 435 (406.1–471.7) | — () |
| fit-pan | evento→frame | 17.5 / 18.8 | 18.2 / 21.4 | 70.5 / 103.1 | — |
| fit-zoom | evento→frame | 18.3 / 20 | 20.5 / 22.8 | 121.8 / 144.2 | — |
| pan | evento→frame | 17.4 / 18.9 | 18 / 26.8 | 19.8 / 32.2 | — |
| zoom | evento→frame | 18.3 / 19.8 | 17.9 / 26.6 | 24.4 / 32.9 | — |
| hover | evento→frame | 7.5 / 10.6 | 8.2 / 11.2 | 10.3 / 17 | — |
| select | evento→frame asentado | 16.4 / 17.6 | 23.8 / 28.1 | 28.2 / 34.6 | — |
| select-root | evento→frame asentado | 18.5 / 19 | 24.2 / 30.6 | 30.4 / 35.7 | — |
| shift-select | evento→frame asentado | 15.5 / 15.9 | 24.3 / 25.3 | 27.5 / 34.3 | — |
| marquee | evento→frame | 7.9 / 13.3 | 8.2 / 23.1 | 11.1 / 18.3 | — |
| drag | evento→frame | 9.1 / 10.4 | 8.9 / 11.5 | 9.2 / 16.9 | — |
| nudge | evento→frame asentado | 24.5 / 107.6 | 24.2 / 108.6 | 26.7 / 115.2 | — |
| undo | evento→frame asentado | 24 / 24.5 | 23.9 / 24.3 | 26 / 31 | — |
| redo | evento→frame asentado | 24 / 24.3 | 23.7 / 24.3 | 27 / 33.2 | — |
| text-enter-edit | evento→frame asentado | 24.6 / 24.6 | 34.3 / 34.3 | 54.3 / 54.3 | — |
| text-type | evento→frame asentado | 15.7 / 16.5 | 11.1 / 12.4 | 13 / 14.9 | — |
| text-commit | evento→frame asentado | 369 / 369 | 373.7 / 373.7 | 377.3 / 377.3 | — |
| palette-open | evento→frame asentado | 17.1 / 85.2 | 17.2 / 75.9 | 23.5 / 60.3 | — |
| palette-type | evento→frame asentado | 9.1 / 13.5 | 10.1 / 14 | 12 / 15 | — |
| remote-commit | reloj (harness) | 2.1 / 2.7 | 2.2 / 3.5 | 5.3 / 9.5 | — |
| screenshot-card | reloj (harness) | 32 / 53.3 | 30.7 / 65.7 | 51.7 / 73.6 | — |
| screenshot-page | reloj (harness) | 136 / 152.1 | 1068.2 / 1184.6 | 11222.9 / 11326.6 | — |
| search-rpc | reloj (harness) | 0.7 / 1.4 | 0.9 / 2.3 | 2 / 4.2 | — |
| zoom-to-fit | evento→frame asentado | 32.9 / 32.9 | 47.3 / 47.3 | 440 / 440 | — |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 100 | 1000 | 10000 | 50000 |
|---|---|---|---|---|
| fit-pan | 8.3 / 9.1 / 0 | 8.3 / 9.3 / 0 | 10.4 / 33.3 / 156 | — |
| fit-zoom | 8.3 / 9.2 / 0 | 8.3 / 9.7 / 0 | 16.7 / 60 / 90 | — |
| pan | 8.3 / 9.3 / 0 | 8.3 / 9.8 / 0 | 8.3 / 10.2 / 0 | — |
| zoom | 8.3 / 9.2 / 0 | 8.3 / 9.8 / 0 | 8.3 / 10.3 / 0 | — |
| hover | 8.3 / 9.2 / 0 | 8.3 / 9.8 / 0 | 8.3 / 10.3 / 0 | — |
| marquee | 8.3 / 9.2 / 0 | 8.3 / 9.8 / 0 | 8.3 / 10.3 / 0 | — |
| drag | 8.3 / 9.2 / 0 | 8.3 / 9.6 / 0 | 8.3 / 10.2 / 1 | — |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 100 | 1000 | 10000 | 50000 |
|---|---|---|---|---|
| fit-pan | 14.7 / 15.6 · 0.7 / 0.9 | 14.4 / 16.3 · 0.7 / 1.1 | 37.3 / 57 · 5 / 6.6 | — |
| fit-zoom | 14.3 / 15.2 · 1 / 1.5 | 14.2 / 15.6 · 0.9 / 1.9 | 67.7 / 85.8 · 5.3 / 15.4 | — |
| pan | 14.7 / 15.7 · 0.6 / 0.9 | 14.5 / 22.9 · 0.7 / 1.1 | 12.2 / 23.7 · 4.5 / 6.3 | — |
| zoom | 14.3 / 15.2 · 1.1 / 1.6 | 14.2 / 22.5 · 1.1 / 2.3 | 16.7 / 22.7 · 4.8 / 6.6 | — |
| hover | 7 / 8.1 · 0.1 / 1 | 5.9 / 8.3 · 0.7 / 1.2 | 6.1 / 9.9 · 4.6 / 6.3 | — |
| select | 1.5 / 2.5 · 9.2 / 9.8 | 2.3 / 3.4 · 7 / 12 | 2 / 3.6 · 9.1 / 13.3 | — |
| select-root | 2.1 / 2.4 · 11 / 12.4 | 2.7 / 3.1 · 9.7 / 12.5 | 1.8 / 2.1 · 10.6 / 12.9 | — |
| shift-select | 1.8 / 2.4 · 3.6 / 5.6 | 2.2 / 2.3 · 3.2 / 4.2 | 2.4 / 2.7 · 6.6 / 7.7 | — |
| marquee | 6.8 / 8.1 · 0.2 / 3.2 | 6.4 / 8 · 0.2 / 4.3 | 6 / 8.4 · 0.2 / 6.8 | — |
| drag | 6.3 / 7.4 · 0.8 / 1 | 5.9 / 7.5 · 0.9 / 1.2 | 2.6 / 9.5 · 4.5 / 5.9 | — |
| nudge | 0.1 / 0.2 · 0.4 / 0.6 | 0.2 / 0.2 · 0.7 / 0.7 | 0.1 / 0.2 · 0.3 / 0.7 | — |
| undo | 0.2 / 0.3 · 0.3 / 0.6 | 0.1 / 0.2 · 0.5 / 0.6 | 0.2 / 0.2 · 0.5 / 0.8 | — |
| redo | 0.2 / 0.3 · 0.4 / 0.6 | 0.2 / 0.3 · 0.5 / 0.6 | 0.1 / 0.2 · 0.5 / 0.7 | — |
| text-enter-edit | 1.9 / 1.9 · 7.7 / 7.7 | 2.8 / 2.8 · 8.6 / 8.6 | 2.4 / 2.4 · 8.4 / 8.4 | — |
| palette-open | 0.2 / 0.2 · 0.3 / 0.5 | 0.2 / 0.3 · 0.5 / 0.6 | 0.2 / 0.3 · 0.6 / 0.9 | — |
| zoom-to-fit | 0.2 / 0.2 · 0.4 / 0.4 | 0.2 / 0.2 · 0.7 / 0.7 | 0.2 / 0.2 · 0.6 / 0.6 | — |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 100 | home | 181.7 | 189.9 | null | 138.2 | 161.2 | 672.8 | — | — |
| 100 | afterOpen | 185.4 | 221.1 | null | 138.4 | 163.3 | 710.7 | 18.6 | 3528 |
| 100 | afterScenarios | 187 | 287.3 | null | 140.4 | 178.3 | 794.1 | 22.6 | 2545 |
| 1000 | home | 181.3 | 218.5 | null | 159.3 | 164.1 | 723.2 | — | — |
| 1000 | afterOpen | 185.5 | 265.5 | null | 159.8 | 169.1 | 779.9 | 40.6 | 8846 |
| 1000 | afterScenarios | 174.5 | 772 | null | 150.9 | 182.4 | 1279.7 | 52.9 | 13946.5 |
| 10000 | home | 188.2 | 514.8 | null | 184.2 | 195.8 | 1084.2 | — | — |
| 10000 | afterOpen | 188.9 | 790 | null | 186.7 | 204.9 | 1369.7 | 192.4 | 59265 |
| 10000 | afterScenarios | 188.5 | 3894.1 | null | 191.7 | 231.1 | 4505.4 | 96.7 | 44316 |

## Montaje y otros datos por tamaño (corrida 0)

- **100**: doc 0.03 MB · abrir {"harnessWallMs":106.8,"open":87.6,"dcl":39.3,"responseEnd":1.5,"docMsg":{"at":62.60000014305115,"bytes":26342,"sync":0.2999999523162842,"frame":25.09999990463257,"kind":"doc"},"msgKinds":["doc:26342"]} · montado al abrir {"roots":10,"nodes":120,"allElements":1320,"zoom":0.2071010023355484} · tras encajar {"roots":10,"nodes":120,"allElements":1331,"zoom":0.2071010023355484} · guardado {"saveToDiskMs":{"n":10,"p50":13.3,"p95":344.7,"max":371.5},"docFileMB":0.1} · fugas {"before":{"documents":2,"nodes":1912,"jsEventListeners":433},"after":{"documents":2,"nodes":1911,"jsEventListeners":428}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"script":482.5,"layerize":185.3,"paint":59.8,"hitTest":43.8,"style":37.2,"layout":27.5,"commit":26.2,"prePaint":17.3,"gc":6.2},"threadTaskMs":{"CrRendererMain":1202.3,"CrGpuMain":537.5,"Compositor":250.3,"VizCompositorThread":117.5,"CrBrowserMain":69,"Chrome_DevToolsHandlerThread":14.4,"Chrome_ChildIOThread":6.2,"PerfettoTrace":4.5,"Chrome_IOThread":0.2,"ThreadPoolServiceThread":0.1}},"fit-zoom":{"rendererMainPhasesMs":{"script":357.9,"layerize":57.2,"style":56.4,"paint":28.8,"layout":18.8,"hitTest":16.3,"prePaint":10,"commit":9.7,"gc":5.4},"threadTaskMs":{"CrRendererMain":639.9,"CrGpuMain":161.8,"Compositor":89.7,"VizCompositorThread":39.4,"CrBrowserMain":30.6,"Chrome_DevToolsHandlerThread":5.6,"PerfettoTrace":2.8,"Chrome_ChildIOThread":1.9,"Chrome_IOThread":0.1,"ThreadPoolServiceThread":0}},"remote-commit":{"rendererMainPhasesMs":{"script":63.8,"layerize":4.6,"style":3.6,"gc":2.5,"prePaint":2,"layout":1.7,"paint":1.7,"commit":1.5,"hitTest":0.4},"threadTaskMs":{"CrRendererMain":106.3,"CrGpuMain":22.2,"Compositor":17,"VizCompositorThread":13.8,"CrBrowserMain":2.7,"PerfettoTrace":1.6,"Chrome_DevToolsHandlerThread":0.2,"Chrome_ChildIOThread":0.2}}} · errores []
- **1000**: doc 0.13 MB · abrir {"harnessWallMs":136.5,"open":112.9,"dcl":41.4,"responseEnd":1.8,"docMsg":{"at":60.799999952316284,"bytes":132340,"sync":0.5,"frame":52.10000014305115,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3390,"zoom":0.10324499756097794} · tras encajar {"roots":100,"nodes":1200,"allElements":3602,"zoom":0.10324499756097794} · guardado {"saveToDiskMs":{"n":10,"p50":12.2,"p95":328.7,"max":334.5},"docFileMB":0.3} · fugas {"before":{"documents":2,"nodes":6804,"jsEventListeners":478},"after":{"documents":2,"nodes":6804,"jsEventListeners":472}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"script":505.5,"layerize":334.6,"paint":208.6,"hitTest":120.1,"style":52.9,"commit":30,"layout":26.7,"prePaint":18.7,"gc":7},"threadTaskMs":{"CrRendererMain":1971,"CrGpuMain":1029.5,"Compositor":317.1,"VizCompositorThread":150.1,"CrBrowserMain":64.6,"Chrome_DevToolsHandlerThread":14.3,"Chrome_ChildIOThread":9.3,"PerfettoTrace":4.7,"Chrome_IOThread":0.4,"ThreadPoolServiceThread":0.1,"CacheThread_BlockFile":0}},"fit-zoom":{"rendererMainPhasesMs":{"script":504.4,"paint":190,"layerize":164.1,"style":113.3,"layout":44.8,"hitTest":36.6,"prePaint":27,"commit":20.1,"gc":7},"threadTaskMs":{"CrRendererMain":1459.4,"CrGpuMain":736,"Compositor":193,"VizCompositorThread":85.3,"CrBrowserMain":34.3,"Chrome_DevToolsHandlerThread":8,"Chrome_ChildIOThread":5.5,"PerfettoTrace":4.1,"Chrome_IOThread":0.2,"ThreadPoolServiceThread":0.1}},"remote-commit":{"rendererMainPhasesMs":{"script":96.7,"layerize":16.8,"paint":6.3,"style":5.8,"gc":4.6,"layout":3.3,"prePaint":2,"commit":1.4,"hitTest":0.3},"threadTaskMs":{"CrRendererMain":210,"CrGpuMain":41.8,"Compositor":18.9,"VizCompositorThread":15.9,"CrBrowserMain":2.3,"PerfettoTrace":2,"Chrome_ChildIOThread":0.3,"Chrome_DevToolsHandlerThread":0.1}}} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":589.3,"open":435,"dcl":55,"responseEnd":2.2,"docMsg":{"at":82.69999980926514,"bytes":1205032,"sync":2.4000000953674316,"frame":352.40000009536743,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24090,"zoom":0.05246639996767044} · tras encajar {"roots":1000,"nodes":12000,"allElements":24301,"zoom":0.05246639996767044} · guardado {"saveToDiskMs":{"n":10,"p50":41.8,"p95":394.9,"max":432.9},"docFileMB":2.7} · fugas {"before":{"documents":2,"nodes":34404,"jsEventListeners":477},"after":{"documents":2,"nodes":34404,"jsEventListeners":472}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"layerize":4604.8,"script":3004.9,"paint":1787,"hitTest":574.1,"layout":163.3,"style":151.9,"commit":134.7,"prePaint":64,"gc":16.5},"threadTaskMs":{"CrRendererMain":13938.2,"CrGpuMain":4442.8,"Compositor":754.6,"VizCompositorThread":180.9,"CrBrowserMain":61.8,"Chrome_DevToolsHandlerThread":13.3,"PerfettoTrace":10,"Chrome_ChildIOThread":7.8,"ThreadPoolServiceThread":0.4,"Chrome_IOThread":0.1,"CacheThread_BlockFile":0}},"fit-zoom":{"rendererMainPhasesMs":{"script":3546.4,"layerize":2418.7,"paint":1351.1,"style":729.9,"layout":346.6,"prePaint":247.7,"hitTest":207.4,"commit":82.3,"gc":22.3},"threadTaskMs":{"CrRendererMain":10565.4,"CrGpuMain":3715.8,"Compositor":545.4,"VizCompositorThread":189.4,"CrBrowserMain":35.7,"PerfettoTrace":12.9,"Chrome_ChildIOThread":12.4,"Chrome_DevToolsHandlerThread":7.4,"Chrome_IOThread":0.1,"ThreadPoolServiceThread":0.1,"GpuWatchdog":0}},"remote-commit":{"rendererMainPhasesMs":{"script":292.4,"layerize":141.7,"paint":32.9,"style":21.8,"hitTest":20.4,"layout":10,"gc":7.5,"prePaint":1.6,"commit":0.7},"threadTaskMs":{"CrRendererMain":733.6,"CrGpuMain":148.3,"Compositor":20.9,"VizCompositorThread":15.1,"CrBrowserMain":3.6,"PerfettoTrace":1.9,"Chrome_ChildIOThread":0.3,"Chrome_DevToolsHandlerThread":0.2}}} · errores []
- 50000: error Error: {"exceptionId":1,"text":"Uncaught","lineNumber":0,"columnNumber":80,"scriptId":"61","stackTrace":{"callFrames":[{"functionName":"","scriptId":"61","url":"","lineNumber":0,"columnNumber":80},{"functionName":"","scriptId":"61","url":"","lineNumber":0,"columnNumber":127}]},"exception":{"type":"o
