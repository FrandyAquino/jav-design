# Resultados ultrareview · 2026-12-06T19:55:04.520Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 02a32dc (dirty false) · Electron 44.10.0
- Carga media al empezar 4.7 / 5.6 / 7.1 · al terminar 6.2 / 6.9 / 6.7
- Corridas por tamaño: 3 · arranques en frío: 6

## Arranque en frío (ms desde spawn)

| Hito | primera | mediana resto | rango resto |
|---|---|---|---|
| report:starting | 130.4 | 116.8 | 111.5–125.3 |
| health | 460.3 | 411.7 | 389.8–440.2 |
| report:server-ready | 468 | 445.5 | 439.6–446.3 |
| cdpTarget | 533.9 | 506.3 | 488.1–512.5 |
| rendererNavStart | 523.5 | 497 | 480.2–503.1 |
| rendererResponseEnd | 541.6 | 513.2 | 494.6–519 |
| rendererDCL | 600.6 | 566.8 | 542.9–574.6 |
| fcp | 735.5 | 686.1 | 656.2–709 |
| lcp | 1099.5 | 1033 | 694.5–1042.1 |
| rendererLoad | 600.9 | 567 | 543.1–574.8 |

RSS en Inicio (última corrida, MB): main 185.9 · utility 159.8 · renderer 221.2 · server 161.1 · total 728

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 100 nodos | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 84.5 (83.3–90.7) | 117.9 (115.7–127.8) | 486.7 (452.7–487.3) | 4313.4 (4142.8–6434.1) |
| fit-pan | evento→frame | 18 / 19.1 | 18.5 / 21.6 | 73.9 / 109.3 | 374.6 / 480.6 |
| fit-zoom | evento→frame | 18.6 / 20.6 | 20.3 / 28.3 | 127.6 / 162.6 | 409.1 / 563.9 |
| pan | evento→frame | 18 / 19.7 | 18.8 / 27.5 | 18.4 / 30.4 | 231.1 / 281 |
| zoom | evento→frame | 18.5 / 20 | 18.1 / 27.3 | 19.1 / 30.7 | 250.2 / 273.1 |
| hover | evento→frame | 7.4 / 11.2 | 9.3 / 11.4 | 8.9 / 14.6 | 192.4 / 247.7 |
| select | evento→frame asentado | 16.5 / 22.1 | 24.3 / 31.3 | 27.7 / 36 | 388.6 / 431.2 |
| select-root | evento→frame asentado | 18 / 18.7 | 24.1 / 31.5 | 29.7 / 37 | 407.6 / 488.8 |
| shift-select | evento→frame asentado | 14.4 / 15.3 | 23.8 / 25 | 28.3 / 36.3 | 450.7 / 496.4 |
| marquee | evento→frame | 8.6 / 17.3 | 9 / 21.1 | 12.5 / 20.4 | 405.5 / 787.9 |
| drag | evento→frame | 10 / 11.2 | 9.8 / 11.1 | 9.2 / 14.1 | 220.1 / 236.2 |
| nudge | evento→frame asentado | 23.9 / 108.7 | 24 / 108.4 | 27.9 / 113 | 234.2 / 390.6 |
| undo | evento→frame asentado | 23.2 / 24.1 | 23.8 / 24.2 | 25.8 / 31.5 | 212.8 / 259.1 |
| redo | evento→frame asentado | 23.2 / 23.6 | 23.7 / 24 | 27.8 / 175.4 | 215.3 / 219.8 |
| text-enter-edit | evento→frame asentado | 22.7 / 22.7 | 32.1 / 32.1 | 53.7 / 53.7 | 916.5 / 916.5 |
| text-type | evento→frame asentado | 15.5 / 16.3 | 11.3 / 12.5 | 12.9 / 13.4 | 13.8 / 16.2 |
| text-commit | evento→frame asentado | 368.6 / 368.6 | 378.1 / 378.1 | 377.8 / 377.8 | 494.3 / 494.3 |
| palette-open | evento→frame asentado | 16.3 / 64.5 | 17 / 44.2 | 22.5 / 36.7 | 212.3 / 490.5 |
| palette-type | evento→frame asentado | 9.3 / 13.1 | 9.8 / 14.7 | 11.3 / 15.8 | 12.5 / 14.2 |
| remote-commit | reloj (harness) | 1.4 / 2.2 | 1.7 / 2.7 | 5.9 / 13.5 | 22 / 32.9 |
| screenshot-card | reloj (harness) | 27.2 / 57 | 33.7 / 52.2 | 58.7 / 75.5 | 522.5 / 535.3 |
| screenshot-page | reloj (harness) | 133.7 / 154.7 | 1084.7 / 1203.8 | 11757.8 / 11890.2 | 61071.5 / 61071.5 |
| search-rpc | reloj (harness) | 0.6 / 1.7 | 0.7 / 2.4 | 1.9 / 4.4 | 4.1 / 12.1 |
| zoom-to-fit | evento→frame asentado | 32.4 / 32.4 | 51.6 / 51.6 | 487.5 / 487.5 | 5426.3 / 5426.3 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 100 | 1000 | 10000 | 50000 |
|---|---|---|---|---|
| fit-pan | 8.3 / 9.2 / 0 | 8.3 / 9.2 / 0 | 15.7 / 33.4 / 156 | 18.3 / 299 / 223 |
| fit-zoom | 8.3 / 9.3 / 0 | 8.3 / 9.2 / 0 | 16.7 / 66.7 / 89 | 10 / 366.8 / 95 |
| pan | 8.3 / 9.2 / 0 | 8.3 / 9.2 / 0 | 8.3 / 9.2 / 0 | 8.4 / 257.9 / 120 |
| zoom | 8.3 / 9.2 / 0 | 8.3 / 9.2 / 0 | 8.3 / 9.3 / 0 | 8.4 / 248.4 / 60 |
| hover | 8.3 / 9.1 / 0 | 8.3 / 9.2 / 0 | 8.3 / 9.3 / 0 | 8.4 / 225 / 89 |
| marquee | 8.3 / 9.3 / 0 | 8.3 / 9.3 / 0 | 8.3 / 9.3 / 0 | 8.5 / 333.1 / 84 |
| drag | 8.3 / 9.1 / 0 | 8.3 / 9.3 / 0 | 8.3 / 9.3 / 1 | 8.4 / 217 / 192 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 100 | 1000 | 10000 | 50000 |
|---|---|---|---|---|
| fit-pan | 14.2 / 15.6 · 1.1 / 1.4 | 14.9 / 16.7 · 0.7 / 1 | 43.1 / 60.3 · 5.1 / 6.3 | 105.4 / 148.8 · 208.6 / 255.3 |
| fit-zoom | 14.4 / 15.5 · 1.1 / 2.2 | 14.7 / 22.8 · 0.8 / 2.6 | 74.9 / 93.6 · 5.8 / 17.5 | 101.4 / 162.4 · 239.5 / 310.4 |
| pan | 14.1 / 15.5 · 1.1 / 1.3 | 14.7 / 22.8 · 0.8 / 1.1 | 11.5 / 20.9 · 4.3 / 5.9 | 14.6 / 29.3 · 213.5 / 259.5 |
| zoom | 13.6 / 15.1 · 1.5 / 2.2 | 14.5 / 21.8 · 1 / 2.7 | 11.4 / 19.6 · 5.4 / 7.3 | 14.5 / 33.2 · 227.9 / 250.4 |
| hover | 6.8 / 7.8 · 0.2 / 1.4 | 6.4 / 7.9 · 0.8 / 1.5 | 3.1 / 8.1 · 4.1 / 5.8 | 6.2 / 9.7 · 182.8 / 236.9 |
| select | 2.4 / 2.6 · 9.4 / 15.1 | 3.1 / 3.7 · 9 / 13.6 | 2.6 / 3.6 · 9.7 / 12.8 | 3 / 3.3 · 186.3 / 211.1 |
| select-root | 2.2 / 2.4 · 11.4 / 12.6 | 2.6 / 3.2 · 11.8 / 12.9 | 1.8 / 2.3 · 11.3 / 14 | 2.8 / 3.3 · 198 / 238.8 |
| shift-select | 2.2 / 2.4 · 3.9 / 5.8 | 2.9 / 3.1 · 4.1 / 5.5 | 2.4 / 2.8 · 7.8 / 9.3 | 6.2 / 7.4 · 214.7 / 244.7 |
| marquee | 6.8 / 8.2 · 0.2 / 5.2 | 6.8 / 8.1 · 0.3 / 5 | 6.9 / 8.1 · 0.2 / 7.4 | 182.1 / 217.9 · 0.5 / 199.4 |
| drag | 5.9 / 7 · 1.1 / 1.4 | 6.2 / 7.3 · 0.9 / 1.3 | 2.9 / 4.7 · 4.4 / 6.4 | 5.3 / 9.5 · 212.6 / 227.5 |
| nudge | 0.2 / 0.3 · 0.6 / 0.7 | 0.2 / 0.4 · 0.7 / 0.8 | 0.1 / 0.2 · 0.4 / 0.6 | 0.1 / 0.2 · 1 / 1.1 |
| undo | 0.2 / 0.3 · 0.4 / 0.6 | 0.2 / 0.3 · 0.4 / 0.6 | 0.1 / 0.2 · 0.5 / 0.7 | 0.1 / 0.2 · 0.7 / 1.3 |
| redo | 0.2 / 0.3 · 0.4 / 0.6 | 0.2 / 0.3 · 0.5 / 0.7 | 0.2 / 0.3 · 0.5 / 0.7 | 0.1 / 0.3 · 0.8 / 1.3 |
| text-enter-edit | 1.9 / 1.9 · 7.4 / 7.4 | 2.6 / 2.6 · 8.6 / 8.6 | 2.8 / 2.8 · 9.1 / 9.1 | 2.6 / 2.6 · 181.6 / 181.6 |
| palette-open | 0.2 / 0.2 · 0.3 / 0.5 | 0.2 / 0.3 · 0.6 / 0.7 | 0.1 / 0.3 · 0.7 / 0.8 | 0.2 / 0.3 · 1.2 / 1.7 |
| zoom-to-fit | 0.3 / 0.3 · 0.5 / 0.5 | 0.2 / 0.2 · 0.7 / 0.7 | 0.3 / 0.3 · 1 / 1 | 0.6 / 0.6 · 2.2 / 2.2 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 100 | home | 181.2 | 186.8 | null | 138.1 | 161.1 | 667.1 | — | — |
| 100 | afterOpen | 185.7 | 218.4 | null | 138.4 | 163.1 | 705.4 | 18.7 | 3532 |
| 100 | afterScenarios | 187 | 299.6 | null | 140.7 | 179.4 | 806.7 | 25.5 | 2865 |
| 1000 | home | 180.8 | 217.8 | null | 159.6 | 162.5 | 720.8 | — | — |
| 1000 | afterOpen | 185.3 | 267.7 | null | 160.1 | 169.6 | 783.1 | 40.7 | 8848 |
| 1000 | afterScenarios | 186.6 | 755 | null | 170.3 | 191.8 | 1301.8 | 61.9 | 13976 |
| 10000 | home | 187.8 | 507.6 | null | 184.4 | 195.2 | 1075.6 | — | — |
| 10000 | afterOpen | 188.5 | 776.9 | null | 186.9 | 201.2 | 1354.8 | 191 | 59265 |
| 10000 | afterScenarios | 154.8 | 3635.3 | null | 152.1 | 185.1 | 4158.8 | 98.6 | 53619 |
| 50000 | home | 185.3 | 1324.8 | null | 216.7 | 207.7 | 1940.7 | — | — |
| 50000 | afterOpen | 151.4 | 1949 | null | 120.4 | 208.2 | 2421.9 | 836 | 261317 |
| 50000 | afterScenarios | 134.1 | 6959.1 | null | 99.7 | 153.4 | 7337.5 | 539.3 | 287662 |

## Montaje y otros datos por tamaño (corrida 0)

- **100**: doc 0.03 MB · abrir {"harnessWallMs":97.3,"open":83.3,"dcl":38.1,"responseEnd":1.9,"docMsg":{"at":59.89999985694885,"bytes":26342,"sync":0.40000009536743164,"frame":23.5,"kind":"doc"},"msgKinds":["doc:26342"]} · montado al abrir {"roots":10,"nodes":120,"allElements":1320,"zoom":0.2071010023355484} · tras encajar {"roots":10,"nodes":120,"allElements":1331,"zoom":0.2071010023355484} · guardado {"saveToDiskMs":{"n":10,"p50":14.7,"p95":325.1,"max":329.9},"docFileMB":0.1} · fugas {"before":{"documents":2,"nodes":1912,"jsEventListeners":433},"after":{"documents":2,"nodes":1911,"jsEventListeners":428}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"script":620.7,"layerize":202.2,"paint":65,"hitTest":55.9,"style":40.8,"layout":29,"commit":27.7,"prePaint":18.1,"gc":5.8},"threadTaskMs":{"CrRendererMain":1387.7,"CrGpuMain":544.9,"Compositor":265.4,"VizCompositorThread":115.3,"CrBrowserMain":70.4,"Chrome_DevToolsHandlerThread":14.8,"Chrome_ChildIOThread":6,"PerfettoTrace":3.6,"Chrome_IOThread":0.1,"ThreadPoolServiceThread":0.1}},"fit-zoom":{"rendererMainPhasesMs":{"script":358.9,"layerize":61.8,"style":56.7,"paint":29.1,"layout":18.5,"hitTest":16.1,"prePaint":10.1,"commit":9.8,"gc":4.7},"threadTaskMs":{"CrRendererMain":636.7,"CrGpuMain":175.8,"Compositor":86.4,"VizCompositorThread":37.2,"CrBrowserMain":27.3,"Chrome_DevToolsHandlerThread":5.8,"PerfettoTrace":3,"Chrome_ChildIOThread":1.9,"Chrome_IOThread":0.1,"ThreadPoolServiceThread":0}},"remote-commit":{"rendererMainPhasesMs":{"script":60.8,"layerize":4.5,"style":3.4,"gc":2.4,"prePaint":1.8,"commit":1.6,"layout":1.6,"paint":1.6,"hitTest":0.5},"threadTaskMs":{"CrRendererMain":100.5,"CrGpuMain":21.8,"Compositor":16.2,"VizCompositorThread":13.4,"CrBrowserMain":2.4,"PerfettoTrace":2,"Chrome_DevToolsHandlerThread":0.3,"Chrome_ChildIOThread":0.1}}} · errores []
- **1000**: doc 0.13 MB · abrir {"harnessWallMs":148.3,"open":127.8,"dcl":42.6,"responseEnd":2.4,"docMsg":{"at":64.90000009536743,"bytes":132340,"sync":0.5999999046325684,"frame":62.89999985694885,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3391,"zoom":0.10324499756097794} · tras encajar {"roots":100,"nodes":1200,"allElements":3602,"zoom":0.10324499756097794} · guardado {"saveToDiskMs":{"n":10,"p50":13.3,"p95":326.2,"max":332.2},"docFileMB":0.3} · fugas {"before":{"documents":2,"nodes":6804,"jsEventListeners":478},"after":{"documents":2,"nodes":6804,"jsEventListeners":472}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"script":465.9,"layerize":280.7,"paint":163.5,"hitTest":98.1,"style":47.2,"layout":26,"commit":22.9,"prePaint":15.7,"gc":5.9},"threadTaskMs":{"CrRendererMain":1632,"CrGpuMain":765.1,"Compositor":224.1,"VizCompositorThread":96.1,"CrBrowserMain":50.4,"Chrome_DevToolsHandlerThread":12.5,"Chrome_ChildIOThread":5.4,"PerfettoTrace":3.3,"Chrome_IOThread":0.1,"ThreadPoolServiceThread":0}},"fit-zoom":{"rendererMainPhasesMs":{"script":464.8,"paint":166.7,"layerize":152.1,"style":106.3,"layout":41.8,"hitTest":30.2,"prePaint":24.5,"commit":16,"gc":5.6},"threadTaskMs":{"CrRendererMain":1300.4,"CrGpuMain":640.7,"Compositor":151.9,"VizCompositorThread":63.1,"CrBrowserMain":27.6,"Chrome_DevToolsHandlerThread":6.8,"PerfettoTrace":3.9,"Chrome_ChildIOThread":3.5,"ThreadPoolServiceThread":0.2,"Chrome_IOThread":0.1}},"remote-commit":{"rendererMainPhasesMs":{"script":106.8,"layerize":14.3,"style":5.4,"gc":5.1,"paint":5,"layout":3.5,"prePaint":1.4,"commit":1.1,"hitTest":0.3},"threadTaskMs":{"CrRendererMain":213.2,"CrGpuMain":33.6,"Compositor":15.4,"VizCompositorThread":10.6,"CrBrowserMain":5.1,"PerfettoTrace":2,"Chrome_DevToolsHandlerThread":0.2,"Chrome_ChildIOThread":0.1,"ThreadPoolServiceThread":0}}} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":890.5,"open":487.3,"dcl":38.3,"responseEnd":22,"docMsg":{"at":62.799999952316284,"bytes":1205032,"sync":2.9000000953674316,"frame":424.5,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24090,"zoom":0.05246639996767044} · tras encajar {"roots":1000,"nodes":12000,"allElements":24301,"zoom":0.05246639996767044} · guardado {"saveToDiskMs":{"n":10,"p50":41.1,"p95":386.5,"max":415.6},"docFileMB":2.7} · fugas {"before":{"documents":2,"nodes":34404,"jsEventListeners":475},"after":{"documents":2,"nodes":34404,"jsEventListeners":472}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"layerize":5169.2,"script":3385.1,"paint":1813.4,"hitTest":474.6,"commit":178.8,"layout":171,"style":170.1,"prePaint":69.6,"gc":19.4},"threadTaskMs":{"CrRendererMain":14746,"CrGpuMain":5431.8,"Compositor":866.3,"VizCompositorThread":229.6,"CrBrowserMain":62.2,"Chrome_DevToolsHandlerThread":13.9,"Chrome_ChildIOThread":12,"PerfettoTrace":11.5,"ThreadPoolServiceThread":0.3,"Chrome_IOThread":0.2,"CacheThread_BlockFile":0}},"fit-zoom":{"rendererMainPhasesMs":{"script":3636.3,"layerize":2245.1,"paint":1126.6,"style":767,"layout":350.5,"prePaint":248.3,"hitTest":142.4,"commit":113.3,"gc":23.3},"threadTaskMs":{"CrRendererMain":9775.2,"CrGpuMain":4167.3,"Compositor":587.1,"VizCompositorThread":217.8,"CrBrowserMain":31.7,"Chrome_ChildIOThread":15.3,"PerfettoTrace":12,"Chrome_DevToolsHandlerThread":7.3,"Chrome_IOThread":0.2,"ThreadPoolServiceThread":0}},"remote-commit":{"rendererMainPhasesMs":{"script":333.3,"layerize":129.3,"paint":34.7,"style":21.8,"layout":13,"gc":9.8,"prePaint":1.3,"commit":1.1,"hitTest":0.6},"threadTaskMs":{"CrRendererMain":717.2,"CrGpuMain":175.3,"Compositor":18.1,"VizCompositorThread":13,"CrBrowserMain":2.2,"PerfettoTrace":2,"Chrome_ChildIOThread":0.3,"Chrome_DevToolsHandlerThread":0.2,"ThreadPoolServiceThread":0}}} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":6814,"open":4313.4,"dcl":86.2,"responseEnd":18.9,"docMsg":{"at":134.09999990463257,"bytes":6027619,"sync":11.5,"frame":4179.299999952316,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87213,"zoom":0.05000000074505806} · tras encajar {"roots":3920,"nodes":47040,"allElements":87421,"zoom":0.05000000074505806} · guardado {"saveToDiskMs":{"n":10,"p50":473.6,"p95":645.7,"max":738.2},"docFileMB":13.3} · fugas {"before":{"documents":2,"nodes":109567,"jsEventListeners":618},"after":{"documents":2,"nodes":109567,"jsEventListeners":615}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"script":25198.9,"layerize":2490,"paint":1045.4,"hitTest":432.7,"commit":222.3,"layout":194.4,"prePaint":135.8,"style":65.1,"gc":31.3},"threadTaskMs":{"CrRendererMain":24074.7,"CrGpuMain":6531.4,"Compositor":587.7,"VizCompositorThread":223.4,"PerfettoTrace":32.2,"CrBrowserMain":22.4,"Chrome_ChildIOThread":16.1,"Chrome_DevToolsHandlerThread":3.6,"Chrome_IOThread":0.1}},"fit-zoom":{"rendererMainPhasesMs":{"script":40153.8,"layerize":2106,"paint":1138.9,"style":788.8,"layout":402.7,"prePaint":344.1,"hitTest":283.3,"commit":159.2,"gc":59.3},"threadTaskMs":{"CrRendererMain":34682.2,"CrGpuMain":5459.2,"Compositor":848,"VizCompositorThread":356.3,"PerfettoTrace":46.4,"CrBrowserMain":31.6,"Chrome_ChildIOThread":22.6,"Chrome_DevToolsHandlerThread":5,"Chrome_IOThread":0.1}},"remote-commit":{"rendererMainPhasesMs":{"script":626.4,"layerize":82.5,"style":48.7,"paint":22.9,"hitTest":17.4,"gc":7.9,"layout":7.2,"prePaint":3.5,"commit":0.6},"threadTaskMs":{"CrRendererMain":884.1,"CrGpuMain":61.3,"Compositor":9.5,"VizCompositorThread":8,"PerfettoTrace":2.5,"CrBrowserMain":2.3,"Chrome_ChildIOThread":0.2,"Chrome_DevToolsHandlerThread":0.1}}} · errores []
