# Resultados ultrareview · 2026-12-07T01:51:33.639Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /Users/frandyaquino/jav-design/release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design · recibo commit e7608b8 (dirty true) · Electron 44.10.0
- Carga media al empezar 5.6 / 5.6 / 5.3 · al terminar 4.8 / 7.4 / 6.8
- Corridas por tamaño: 2 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos | 50.000 nodos |
|---|---|---|---|
| abrir documento | navegación→mundo pintado | 602 (369.2–834.7) | 1508.2 (1377.6–1638.8) |
| fit-pan | evento→frame | 79.9 / 111.2 | 155 / 219.2 |
| fit-zoom | evento→frame | 140.9 / 192.9 | 154.2 / 320.1 |
| pan | evento→frame | 18.8 / 30.5 | 20 / 29.1 |
| zoom | evento→frame | 18.5 / 31 | 20.8 / 29.7 |
| hover | evento→frame | 9 / 12.7 | 9.5 / 13.6 |
| select | evento→frame asentado | 31.7 / 110.3 | 31.4 / 37.4 |
| select-root | evento→frame asentado | 29.2 / 34.7 | 34 / 50.5 |
| shift-select | evento→frame asentado | 24.7 / 32.1 | 33.5 / 37.3 |
| marquee | evento→frame | 8.6 / 21.5 | 8.5 / 19.8 |
| drag | evento→frame | 9.3 / 11.5 | 9.8 / 12.7 |
| nudge | evento→frame asentado | 34.3 / 79.9 | 69 / 116.1 |
| undo | evento→frame asentado | 27.6 / 36 | 43 / 50.6 |
| redo | evento→frame asentado | 29.1 / 44.9 | 40.7 / 47.9 |
| text-enter-edit | evento→frame asentado | 47.3 / 47.3 | 68.9 / 68.9 |
| text-type | evento→frame asentado | 11.1 / 12.8 | 13.6 / 15.1 |
| text-commit | evento→frame asentado | 59.2 / 59.2 | 133.3 / 133.3 |
| palette-open | evento→frame asentado | 19.5 / 28.3 | 19.1 / 27.5 |
| palette-type | evento→frame asentado | 10.4 / 13.7 | 13.2 / 16.6 |
| remote-commit | reloj (harness) | 5.5 / 12.9 | 22 / 30.5 |
| screenshot-card | reloj (harness) | 47.6 / 75.6 | 162.8 / 178.4 |
| screenshot-page | reloj (harness) | 14347.4 / 15265.3 | 57329.8 / 57329.8 |
| search-rpc | reloj (harness) | 2.2 / 7.6 | 3.5 / 5.3 |
| zoom-to-fit | evento→frame asentado | 479.2 / 479.2 | 684.3 / 684.3 |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 | 50000 |
|---|---|---|
| fit-pan | 16.6 / 37.7 / 164.5 | 25 / 83.2 / 231.5 |
| fit-zoom | 17.2 / 71.4 / 98.5 | 17.2 / 112 / 96 |
| pan | 8.3 / 9.3 / 0 | 8.3 / 9.8 / 0 |
| zoom | 8.3 / 9.3 / 1.5 | 8.3 / 9.6 / 0 |
| hover | 8.3 / 9.3 / 0 | 8.3 / 9.7 / 0 |
| marquee | 8.3 / 9.2 / 0.5 | 8.3 / 9.8 / 1 |
| drag | 8.3 / 9.2 / 0 | 8.3 / 9.7 / 0 |

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 | 50000 |
|---|---|---|
| fit-pan | 47.8 / 70.3 · 1.2 / 2.1 | 92.1 / 148.1 · 2.3 / 9.1 |
| fit-zoom | 81.5 / 117.1 · 1.8 / 9.7 | 84.3 / 168.9 · 7.6 / 24.9 |
| pan | 14.9 / 26.6 · 0.7 / 1.5 | 14.2 / 22.9 · 1 / 1.9 |
| zoom | 14.4 / 22.4 · 1.1 / 2.5 | 14 / 22.3 · 1.3 / 2.2 |
| hover | 6.4 / 8.4 · 0.6 / 1.5 | 5.9 / 8.9 · 1.3 / 1.9 |
| select | 3.5 / 6 · 3.1 / 4.6 | 5.9 / 6.9 · 4.3 / 5.4 |
| select-root | 2 / 4.3 · 2.8 / 7.7 | 3.8 / 4.9 · 5.4 / 21.1 |
| shift-select | 3.1 / 4.5 · 3.1 / 4.6 | 7.2 / 7.8 · 4.8 / 6.7 |
| marquee | 6.6 / 8 · 0.4 / 1.9 | 5.8 / 7.6 · 0.9 / 3.1 |
| drag | 6.2 / 7.6 · 1 / 1.8 | 5.1 / 7.3 · 1.8 / 2.6 |
| nudge | 0.2 / 0.4 · 0.5 / 1.3 | 0.1 / 0.2 · 0.9 / 1 |
| undo | 0.2 / 0.6 · 0.6 / 1.1 | 0.1 / 0.2 · 0.8 / 1.2 |
| redo | 0.3 / 0.8 · 0.6 / 0.9 | 0.1 / 0.3 · 0.8 / 1.2 |
| text-enter-edit | 2.3 / 2.3 · 2.6 / 2.6 | 5.5 / 5.5 · 4 / 4 |
| palette-open | 0.2 / 0.4 · 0.6 / 0.8 | 0.2 / 0.3 · 1.3 / 1.4 |
| zoom-to-fit | 1.4 / 1.4 · 2.1 / 2.1 | 0.4 / 0.4 · 1.2 / 1.2 |

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|
| 10000 | home | 149.7 | 398.2 | 91.6 | 139.9 | 45.2 | 824.5 | — | — |
| 10000 | afterOpen | 139.3 | 554.2 | 116.5 | 102.5 | 44.3 | 956.8 | 191.1 | 61022 |
| 10000 | afterScenarios | 128.3 | 1628.1 | 111.1 | 86.3 | 42.6 | 1996.4 | 100.7 | 37580 |
| 50000 | home | 185.1 | 737.6 | 121.5 | 217.4 | 55.2 | 1316.7 | — | — |
| 50000 | afterOpen | 187.8 | 2220.9 | 168.4 | 219 | 55.5 | 2851.6 | 839.4 | 247732.5 |
| 50000 | afterScenarios | 143.7 | 7686.9 | 126.4 | 199.6 | 46.3 | 8202.9 | 821.6 | 362905.5 |

## Montaje y otros datos por tamaño (corrida 0)

- **10000**: doc 1.20 MB · abrir {"harnessWallMs":545.8,"open":369.2,"dcl":39.8,"responseEnd":2.2,"docMsg":{"at":63.59999990463257,"bytes":1205032,"sync":2.700000047683716,"frame":305.59999990463257,"kind":"doc"},"msgKinds":["doc:1205032"]} · montado al abrir {"roots":1000,"nodes":12000,"allElements":24096,"zoom":0.052542999386787415} · tras encajar {"roots":1000,"nodes":12000,"allElements":24305,"zoom":0.052542999386787415} · guardado {"saveToDiskMs":{"n":10,"p50":39.1,"p95":337.1,"max":513.6},"docFileMB":2.7} · fugas {"before":{"documents":1,"nodes":29605,"jsEventListeners":477},"after":{"documents":1,"nodes":29605,"jsEventListeners":474}} · trazas {} · errores []
- **50000**: doc 6.03 MB · abrir {"harnessWallMs":3260.5,"open":1638.8,"dcl":218.7,"responseEnd":2,"docMsg":{"at":246.20000004768372,"bytes":6027619,"sync":13.600000143051147,"frame":1392.6000001430511,"kind":"doc"},"msgKinds":["doc:6027619"]} · montado al abrir {"roots":3920,"nodes":47040,"allElements":87216,"zoom":0.05000000074505806} · tras encajar {"roots":2640,"nodes":31680,"allElements":61825,"zoom":0.05000000074505806} · guardado {"saveToDiskMs":{"n":10,"p50":143.2,"p95":622.4,"max":735.3},"docFileMB":13.3} · fugas {"before":{"documents":1,"nodes":74048,"jsEventListeners":478},"after":{"documents":1,"nodes":74048,"jsEventListeners":474}} · trazas {} · errores []
