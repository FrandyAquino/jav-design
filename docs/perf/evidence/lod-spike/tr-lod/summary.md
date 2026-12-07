# Resultados ultrareview · 2026-12-07T01:42:08.890Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/309353510675/scratchpad/lod-app/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 18.5 / 9.3 / 5.6 · al terminar 15.6 / 9.6 / 5.9
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | 483.5 () |
| fit-pan | evento→frame | 18.3 / 19.9 |
| fit-zoom | evento→frame | 31.6 / 141.6 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 |
|---|---|
| fit-pan | 8.3 / 9.2 / 0 |
| fit-zoom | 8.4 / 49.6 / 37 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 |
|---|---|
| fit-pan | 14.3 / 15.3 · 1.4 / 1.6 |
| fit-zoom | 15.5 / 76.5 · 2.2 / 9 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 166.2 | 493.3 | 122.7 | 114.9 | 49.5 | 946.6 | — | — |
| 10000 | afterOpen | 167.2 | 1101.6 | 160.1 | 110.4 | 49.6 | 1588.9 | 208.1 | 144249 |
| 10000 | afterScenarios | 144 | 716.8 | 103.3 | 69.2 | 85.9 | 1119.2 | 43 | 11836 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":737.3,"open":483.5,"dcl":98.1,"responseEnd":2.7,"docMsg":{"at":122.70000004768372,"bytes":1205032,"sync":2.5999999046325684,"frame":360.7999999523163,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":0,"nodes":0,"allElements":2112,"zoom":0.052542999386787415} · tras encajar {"roots":40,"nodes":480,"allElements":2935,"zoom":0.8640509843826294} · guardado undefined · fugas {"before":{"documents":2,"nodes":5377,"jsEventListeners":438},"after":{"documents":2,"nodes":5377,"jsEventListeners":438}} · trazas {"fit-pan@fit":{"rendererMainPhasesMs":{"script":563.6,"layerize":188.4,"paint":64.1,"prePaint":25.8,"commit":20,"hitTest":18.7,"layout":18.7,"style":17.7,"gc":7.6},"threadTaskMs":{"CrRendererMain":1049.5,"CrGpuMain":312.2,"Compositor":175,"VizCompositorThread":84.4,"CrBrowserMain":68.9,"Chrome_DevToolsHandlerThread":17,"PerfettoTrace":9.3,"Chrome_ChildIOThread":4,"Chrome_IOThread":1.7,"ThreadPoolServiceThread":0.2,"MemoryInfra":0.2}},"fit-zoom@fit":{"rendererMainPhasesMs":{"script":1922.6,"layerize":775.7,"paint":437.7,"style":259.7,"layout":170.1,"prePaint":110.1,"hitTest":105.9,"gc":48.2,"commit":29.5},"threadTaskMs":{"CrRendererMain":4735.1,"CrGpuMain":969.7,"Compositor":230,"VizCompositorThread":100.4,"CrBrowserMain":32.6,"PerfettoTrace":9.4,"Chrome_ChildIOThread":8.6,"Chrome_DevToolsHandlerThread":7,"Chrome_IOThread":0.2,"ThreadPoolServiceThread":0.1}}} · errores []
