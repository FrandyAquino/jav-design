# Resultados ultrareview · 2026-12-06T21:22:36.633Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit 02a32dc (dirty false) · Electron 44.10.0
- Carga media al empezar 3 / 4.1 / 5.1 · al terminar 9.5 / 7.2 / 5.6
- Corridas por tamaño: 3 · arranques en frío: 6

## Arranque en frío (ms desde spawn)

| Hito | primera | mediana resto | rango resto |
|---|---|---|---|
| report:starting | 236.6 | 104.5 | 103–119.9 |
| health | 522.6 | 337.8 | 326.3–363.9 |
| report:server-ready | 569.8 | 372.5 | 366.4–380.5 |
| cdpTarget | 630.4 | 427.3 | 414.6–434.2 |
| rendererNavStart | 620.1 | 416.8 | 406.8–426.2 |
| rendererResponseEnd | 636.4 | 431.4 | 418.6–438.9 |
| rendererDCL | 684.3 | 473 | 460.7–479.6 |
| fcp | 800.1 | 580.8 | 566.8–586.2 |
| lcp | 1176.1 | 941.4 | 936.1–964.8 |
| rendererLoad | 684.7 | 473.3 | 460.9–479.9 |

RSS en Inicio (última corrida, MB): main 185.8 · gpu 109.9 · utility 54.9 · renderer 284.3 · server 161.6 · total 796.5

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 1000 nodos | 10.000 nodos | 50.000 nodos |
|---|---|---|---|---|
| abrir documento | navegación→mundo pintado | 101.7 (99.7–104.7) | 427.6 (405.1–458.8) | 5738 (5659.1–5756) |
| fit-pan | evento→frame | 18.5 / 20.4 | 71.1 / 99.6 | 342.5 / 397.4 |
| fit-zoom | evento→frame | 20 / 22.7 | 120.3 / 143.4 | 360 / 511.3 |
| pan | evento→frame | 18.6 / 27.1 | 18.6 / 28.5 | 197.9 / 231.9 |
| zoom | evento→frame | 18 / 26.2 | 18.8 / 27.9 | 196.7 / 225.8 |
| hover | evento→frame | 8.8 / 10.8 | 8.8 / 15.8 | 171.9 / 199.1 |
| select | evento→frame asentado | 23.5 / 31.7 | 25.4 / 33.2 | 366.8 / 413.4 |
| select-root | evento→frame asentado | 23.9 / 32.4 | 28.3 / 31.2 | 355.3 / 373.4 |
| shift-select | evento→frame asentado | 23.6 / 29.4 | 22.6 / 29.9 | 338.1 / 356.2 |
| marquee | evento→frame | 8.9 / 21.9 | 12.2 / 19.2 | 330.9 / 670.2 |
| drag | evento→frame | 9.7 / 10.9 | 9.1 / 10.4 | 172.2 / 192.3 |
| nudge | evento→frame asentado | 23.8 / 108.5 | 25.5 / 111.9 | 219.8 / 347 |
| undo | evento→frame asentado | 23 / 24.2 | 25.7 / 30.7 | 216.2 / 226.6 |
| redo | evento→frame asentado | 23.6 / 24.1 | 25.6 / 194.9 | 208.7 / 224.5 |
| text-enter-edit | evento→frame asentado | 32.4 / 32.4 | 49.1 / 49.1 | 831.4 / 831.4 |
| text-type | evento→frame asentado | 11 / 12.4 | 12.5 / 13.7 | 13.3 / 16.3 |
| text-commit | evento→frame asentado | 377.4 / 377.4 | 375.4 / 375.4 | 460.1 / 460.1 |
| palette-open | evento→frame asentado | 16 / 51 | 22.2 / 35.7 | 190 / 495.9 |
| palette-type | evento→frame asentado | 9.5 / 15 | 10.6 / 15 | 12.6 / 14.7 |
| remote-commit | reloj (harness) | 1.5 / 2.4 | 4.1 / 8.2 | 14.3 / 27.4 |
| screenshot-card | reloj (harness) | 31.9 / 51.8 | 52.5 / 69 | 460.7 / 488.9 |
| screenshot-page | reloj (harness) | 969.7 / 1087.6 | 11157.2 / 11239 | 58768.2 / 58768.2 |
| search-rpc | reloj (harness) | 0.8 / 2.4 | 2 / 4.5 | 4.3 / 11.9 |
| zoom-to-fit | evento→frame asentado | 49.7 / 49.7 | 438.6 / 438.6 | 5042.2 / 5042.2 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 1000 | 10000 | 50000 |
|---|---|---|---|
| fit-pan | 8.3 / 9.2 / 0 | 16.6 / 33.3 / 156 | 25 / 250.5 / 246 |
| fit-zoom | 8.3 / 9.3 / 0 | 17 / 58.4 / 93 | 16.7 / 306.7 / 103 |
| pan | 8.3 / 8.9 / 0 | 8.3 / 9.3 / 0 | 8.4 / 191.8 / 120 |
| zoom | 8.3 / 8.8 / 0 | 8.3 / 9.3 / 0 | 8.4 / 183.6 / 60 |
| hover | 8.3 / 9.2 / 0 | 8.3 / 9.3 / 0 | 8.4 / 175.1 / 89 |
| marquee | 8.3 / 9.1 / 0 | 8.3 / 9.3 / 0 | 8.4 / 299.9 / 84 |
| drag | 8.3 / 9.1 / 0 | 8.3 / 9.3 / 0 | 8.4 / 174.9 / 192 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 1000 | 10000 | 50000 |
|---|---|---|---|
| fit-pan | 14.8 / 15.9 · 0.8 / 1 | 37 / 55 · 4.9 / 6.5 | 103.9 / 140 · 179 / 208.2 |
| fit-zoom | 14.9 / 15.8 · 0.7 / 2.4 | 68 / 85.8 · 5.4 / 14.7 | 98.8 / 156.2 · 192.6 / 256.7 |
| pan | 14.8 / 22.9 · 0.8 / 1 | 11.3 / 20.2 · 4.6 / 5.7 | 14.1 / 32.9 · 177.2 / 203.1 |
| zoom | 14.6 / 21.9 · 1.1 / 2.6 | 11.6 / 19.6 · 4.7 / 5.8 | 14.3 / 33.2 · 175.1 / 204 |
| hover | 6.4 / 7.9 · 0.7 / 1.3 | 3.4 / 8.6 · 4.2 / 5.2 | 6.5 / 8.9 · 164.9 / 190.7 |
| select | 3.3 / 3.8 · 8.8 / 13.4 | 1.9 / 2.6 · 8.9 / 11.4 | 2.8 / 3 · 175 / 214.3 |
| select-root | 2.8 / 3 · 11.9 / 12.8 | 1.8 / 2.3 · 9.9 / 12.1 | 2.6 / 2.8 · 168.7 / 187.4 |
| shift-select | 2.9 / 3.3 · 4.2 / 5.5 | 2.3 / 2.4 · 6.2 / 7.2 | 6 / 6.4 · 162.9 / 176.9 |
| marquee | 6.8 / 8.1 · 0.3 / 4.9 | 7 / 8.2 · 0.2 / 7.2 | 149.5 / 175.6 · 0.6 / 165.3 |
| drag | 6.3 / 7.2 · 0.9 / 1.2 | 2.9 / 4.2 · 4.6 / 5.2 | 4.9 / 8.6 · 164.3 / 183.9 |
| nudge | 0.2 / 0.4 · 0.7 / 0.8 | 0.1 / 0.2 · 0.4 / 0.5 | 0.1 / 0.2 · 1 / 1 |
| undo | 0.1 / 0.3 · 0.5 / 0.7 | 0.2 / 0.3 · 0.6 / 0.7 | 0.1 / 0.3 · 0.9 / 1.5 |
| redo | 0.1 / 0.3 · 0.4 / 0.6 | 0.1 / 0.3 · 0.5 / 0.7 | 0.2 / 0.2 · 1.1 / 1.3 |
| text-enter-edit | 3.1 / 3.1 · 7.9 / 7.9 | 2 / 2 · 8.4 / 8.4 | 2.4 / 2.4 · 159.3 / 159.3 |
| palette-open | 0.2 / 0.3 · 0.6 / 0.7 | 0.2 / 0.3 · 0.8 / 0.9 | 0.2 / 0.3 · 1.3 / 1.6 |
| zoom-to-fit | 0.2 / 0.2 · 0.5 / 0.5 | 0.2 / 0.2 · 1 / 1 | 1 / 1 · 1.8 / 1.8 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | home | 180.9 | 216.6 | 107.3 | 159.3 | 54.6 | 718.7 | — | — |
| 1000 | afterOpen | 185.4 | 263.4 | 111.7 | 159.7 | 55 | 775.7 | 40.6 | 8848 |
| 1000 | afterScenarios | 186.4 | 725.7 | 135.8 | 170.1 | 55.7 | 1275.7 | 28.4 | 7541 |
| 10000 | home | 186.2 | 503.9 | 120.6 | 184.3 | 55.1 | 1050.4 | — | — |
| 10000 | afterOpen | 187.3 | 789 | 153.7 | 187.1 | 55.2 | 1372.3 | 191.2 | 59256 |
| 10000 | afterScenarios | 186.8 | 3904.9 | 179.4 | 192.7 | 55.8 | 4476.9 | 307.1 | 105879 |
| 50000 | home | 174.5 | 107.4 | 65.3 | 196 | 54.8 | 598.1 | — | — |
| 50000 | afterOpen | 186.2 | 1372.7 | 154.4 | 217.2 | 55.2 | 1986.1 | 423 | 130572 |
| 50000 | afterScenarios | 139.4 | 6530 | 115 | 101.1 | 44.6 | 6936.5 | 418.9 | 154760 |

## Montaje y otros datos por tamaño (corrida 0)

- **1000**: doc 0.13 MB · abrir {"harnessWallMs":118.8,"open":99.7,"dcl":33,"responseEnd":1.4,"docMsg":{"at":52.200000047683716,"bytes":132340,"sync":0.5,"frame":47.5,"kind":"doc"},"msgKinds":["doc:132340"]} · montado al abrir {"roots":100,"nodes":1200,"allElements":3390,"zoom":0.10324499756097794} · tras encajar {"roots":100,"nodes":1200,"allElements":3602,"zoom":0.10324499756097794} · guardado {"saveToDiskMs":{"n":10,"p50":16,"p95":329.3,"max":332.6},"docFileMB":0.3} · fugas {"before":{"documents":2,"nodes":6804,"jsEventListeners":472},"after":{"documents":2,"nodes":6804,"jsEventListeners":472}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"script":431.3,"layerize":265.5,"paint":142.2,"hitTest":91.7,"style":43.4,"layout":25.7,"commit":21.6,"prePaint":13.9,"gc":4.9},"threadTaskMs":{"CrRendererMain":1480.3,"CrGpuMain":711.2,"Compositor":192.3,"VizCompositorThread":75.2,"CrBrowserMain":41.6,"Chrome_DevToolsHandlerThread":8.9,"Chrome_ChildIOThread":5,"PerfettoTrace":3.1,"Chrome_IOThread":0.1,"ThreadPoolServiceThread":0}},"fit-zoom":{"rendererMainPhasesMs":{"script":396,"layerize":130.7,"paint":127.6,"style":92.4,"layout":35.2,"hitTest":27.4,"prePaint":20.3,"commit":12.2,"gc":4.5},"threadTaskMs":{"CrRendererMain":1058.3,"CrGpuMain":539.5,"Compositor":112,"VizCompositorThread":43.2,"CrBrowserMain":20.7,"Chrome_DevToolsHandlerThread":4.7,"Chrome_ChildIOThread":2.9,"PerfettoTrace":2.5,"Chrome_IOThread":0.1,"ThreadPoolServiceThread":0.1}},"remote-commit":{"rendererMainPhasesMs":{"script":74.7,"layerize":12.1,"style":4.2,"gc":4,"paint":3.9,"layout":2.5,"prePaint":1.2,"commit":1,"hitTest":0.3},"threadTaskMs":{"CrRendererMain":150.8,"CrGpuMain":28.7,"Compositor":10.6,"VizCompositorThread":8,"CrBrowserMain":2,"PerfettoTrace":1,"Chrome_DevToolsHandlerThread":0.1,"Chrome_ChildIOThread":0.1}}} · errores []
- **10000**: doc 1.20 MB · abrir {"harnessWallMs":539,"open":405.1,"dcl":40.5,"responseEnd":2,"docMsg":{"at":65.5,"bytes":1205032,"sync":2.299999952316284,"frame":339.7000000476837,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24090,"zoom":0.05246639996767044} · tras encajar {"roots":1000,"nodes":12000,"allElements":24301,"zoom":0.05246639996767044} · guardado {"saveToDiskMs":{"n":10,"p50":39.5,"p95":387.4,"max":422.2},"docFileMB":2.7} · fugas {"before":{"documents":2,"nodes":34404,"jsEventListeners":477},"after":{"documents":2,"nodes":34404,"jsEventListeners":472}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"layerize":4608.5,"script":2930.4,"paint":1602.1,"hitTest":525.4,"layout":163.6,"style":147.6,"commit":118.9,"prePaint":60.9,"gc":14.5},"threadTaskMs":{"CrRendererMain":13345.7,"CrGpuMain":4371.1,"Compositor":687.6,"VizCompositorThread":129.4,"CrBrowserMain":52.8,"Chrome_DevToolsHandlerThread":15.2,"PerfettoTrace":8.1,"Chrome_ChildIOThread":7,"ThreadPoolServiceThread":0.2,"Chrome_IOThread":0.1,"CacheThread_BlockFile":0}},"fit-zoom":{"rendererMainPhasesMs":{"script":3448,"layerize":2243.1,"paint":1199.3,"style":705.8,"layout":327,"prePaint":228.2,"hitTest":194.7,"commit":127.7,"gc":16.9},"threadTaskMs":{"CrRendererMain":9934.9,"CrGpuMain":4257.9,"Compositor":553.7,"VizCompositorThread":167.3,"CrBrowserMain":31.4,"Chrome_ChildIOThread":11.8,"PerfettoTrace":10,"Chrome_DevToolsHandlerThread":6.8,"Chrome_IOThread":0.1,"GpuWatchdog":0}},"remote-commit":{"rendererMainPhasesMs":{"script":342.4,"layerize":94.7,"paint":21.7,"style":19.9,"layout":13.2,"hitTest":12.7,"gc":7.8,"prePaint":1.2,"commit":0.5},"threadTaskMs":{"CrRendererMain":699.6,"CrGpuMain":127.4,"Compositor":15.1,"VizCompositorThread":9.6,"CrBrowserMain":4.6,"PerfettoTrace":1.5,"Chrome_ChildIOThread":0.3,"Chrome_DevToolsHandlerThread":0.1}}} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":6915.4,"open":5659.1,"dcl":36,"responseEnd":3.4,"docMsg":{"at":70.69999980926514,"bytes":6027619,"sync":12.800000190734863,"frame":5588.400000095367,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87210,"zoom":0.05000000074505806} · tras encajar {"roots":3920,"nodes":47040,"allElements":87421,"zoom":0.05000000074505806} · guardado {"saveToDiskMs":{"n":10,"p50":424.6,"p95":503,"max":565.1},"docFileMB":13.3} · fugas {"before":{"documents":2,"nodes":109567,"jsEventListeners":620},"after":{"documents":2,"nodes":109567,"jsEventListeners":615}} · trazas {"fit-pan":{"rendererMainPhasesMs":{"script":20206.4,"layerize":2467,"paint":1059.2,"hitTest":495.9,"commit":267.2,"layout":196.5,"prePaint":148.5,"style":61.3,"gc":24},"threadTaskMs":{"CrRendererMain":21507.1,"CrGpuMain":6014,"Compositor":479.9,"VizCompositorThread":149.2,"PerfettoTrace":20.8,"CrBrowserMain":17.6,"Chrome_ChildIOThread":8.5,"Chrome_DevToolsHandlerThread":2.3,"Chrome_IOThread":0}},"fit-zoom":{"rendererMainPhasesMs":{"script":32320.5,"layerize":2078.8,"paint":1155.9,"style":825.9,"layout":431.9,"prePaint":361.5,"hitTest":304.6,"commit":258.8,"gc":56.9},"threadTaskMs":{"CrRendererMain":29596.6,"CrGpuMain":5214.2,"Compositor":725.2,"VizCompositorThread":228.2,"PerfettoTrace":28.8,"CrBrowserMain":26.2,"Chrome_ChildIOThread":13.5,"Chrome_DevToolsHandlerThread":4.3,"Chrome_IOThread":0.1}},"remote-commit":{"rendererMainPhasesMs":{"script":621,"layerize":84.4,"style":52,"paint":23,"hitTest":17.6,"gc":7.4,"layout":6.1,"prePaint":3.8,"commit":0.6},"threadTaskMs":{"CrRendererMain":886,"CrGpuMain":65.2,"Compositor":8.5,"VizCompositorThread":5.5,"CrBrowserMain":2.1,"PerfettoTrace":1.5,"Chrome_ChildIOThread":0.2,"Chrome_DevToolsHandlerThread":0.1}}} · errores []
