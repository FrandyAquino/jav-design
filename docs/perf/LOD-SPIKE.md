# Spike LOD «lienzo alejado» — resultado

El experimento de `perf/lod-spike` partió de `perf/quick-wins` (`e7608b8`). Los criterios se explican en
[ULTRAREVIEW §6](ULTRAREVIEW.md). El historial de `main` conserva el prototipo en `58b0534f` para poder
reproducir la medición. El editor mantiene el renderizado habitual. Para consultar el arnés original, usa
`git show 58b0534f:scripts/perf/lod-spike.ts`. Las [mediciones](evidence/lod-spike/RESULTS.md) siguen disponibles en `main`.
Fecha: 2026-12-07. App empaquetada (`npm run desktop:build`), documentos y perfil aislados, misma máquina.

**Veredicto: parar.** El pan con todo encajado baja de 86–208 ms a ≈ 20–27 ms p95, pero apertura de 50k, RSS a 50k y zoom
encajado fallan con margen, y dos de esos fallos son estructurales de la técnica (rasterizar desde el DOM exige montarlo
antes). No se recomienda seguir con esta variante.

## Qué se construyó

- `src/editor/features/canvas/lod/lodModel.ts`: umbral `LOD_ZOOM` = 0,125, rasterizado a `LOD_SCALE` = 0,25 px por
  unidad (1:1 en el umbral con DPR 2), teselas de 4096 u (1024 px), lotes de 120 raíces, validez de píxeles por
  identidad de nodo, componentes usados, variables, temas y fuentes.
- `useLod.ts`: en huecos libres, rasteriza por lotes lo montado (mismo `regionCanvas` de las capturas, `foreignObject`,
  sin IPC ni permisos nuevos), corta un mapa de bits por raíz y lo invalida al editar. Las raíces «sucias» (gesto,
  edición de texto, recorte, trazado, vista previa responsive) nunca salen del mapa de bits. Hover sobre un mapa de bits
  monta esa raíz para que clic y menú sigan yendo por el DOM.
- `LodLayer.tsx`: compone en teselas `<canvas>` bajo el mundo; la cámara solo cambia el `transform`.
- `useRootCulling.ts`: por debajo del umbral desmonta lo cubierto que nada fija; al acercarse monta como mucho
  `LOD_MOUNT_BUDGET` = 24 raíces por frame (lo demás sigue en mapa de bits hasta su tanda).
- Interruptor `localStorage["jav.lod"] = "off"` (mismo build) y estadísticas en `window.__javLod`.
- Arnés: `--wait-lod`, `--lod-off`, `--trace-fit` en `scripts/perf/ultrareview.ts`; `scripts/perf/lod-spike.ts` para
  fidelidad e invalidación. Pruebas: `tests/editor/features/canvas/lod/lodModel.test.ts`.

## Resultados frente a los criterios

A/B intercalado, 2 rondas por variante: quick-wins (`qw`), este build con LOD apagado (`off`) y con LOD (`lod`, tras
esperar a que termine de rasterizar). Latencia = p95 evento → frame (ms).

| Criterio §6 | Objetivo | qw | off | lod | Resultado |
|---|---|---|---|---|---|
| Pan encajado 10k | ≤ 20 | 86 / 90 | 99 / 94 | 21,5 / 27,3 (sueltas: 19,8 · 20,7 · 21,0 · 19,9) | **límite, falla por poco** |
| Zoom encajado 10k | ≤ 20 | 120 / 126 | 141 / 138 | 122 / 120 | **falla con margen** |
| Pan encajado 50k | ≤ 25 | 208 / 206 | 235 / 224 | 26,7 / 21,5 (suelta: 21,0) | límite |
| Zoom encajado 50k | ≤ 25 | 277 / 301 | 305 / 301 | 129 / 114 | **falla con margen** |
| Abrir 50k (marca del arnés) | ≤ 1 s | 1,47 / 1,60 s | 1,49 / 2,84 s | 2,69 / 2,96 s | **falla con margen** |
| RSS renderer 50k abierto | ≤ 1,2 GB | 2,39 / 2,24 GB | 2,46 / 1,38 GB | 2,84 / 2,67 GB (suelta: 3,68) | **falla con margen** |
| Píxeles a zoom 1 (`qa-virtualization`) | ≤ 0,5 % | — | — | 50/50 OK, 0 px | cumple (el LOD no actúa a zoom 1) |
| Invalidación por edición | ≤ +1 frame | `doc:delta` → frame p50 37 ms (off) | | p50 13 ms, máx 18 | cumple |

Otros datos:
- Rasterizado completo: 10k en 1,3–1,4 s tras abrir (0,7 s de raster); 50k en 9,5–10,1 s (4,0–4,9 s de raster en
  34 lotes de ≈ 130 ms en el hilo principal). Hasta entonces el lienzo es el DOM de siempre.
- Tras una edición remota a encajado, la raíz se monta en el frame del commit (se ve el cambio al instante) y vuelve al
  mapa de bits en p50 35 ms, máx 48 ms (`docs/perf/evidence/lod-spike/fidelity-10k/report.json`).
- Fidelidad a zooms de LOD (10k, contenido sin etiquetas, % de píxeles con Δ > 32/255): encajado (0,052) 3,1 %;
  0,12 → 10,3 %. Con etiquetas: 23,6 % y 18,3 %. Capturas en `docs/perf/evidence/lod-spike/fidelity-10k-b/`.
- El build con LOD apagado es algo más lento que `qw` en pan encajado (+8–12 %); no se investigó (posible coste de
  suscripciones de `useLod` o ruido).

## Por qué falla

1. **Zoom encajado.** El gesto del arnés va de 0,052 a 0,32: la mitad del recorrido queda por encima del umbral, donde
   vuelven a montarse cientos de raíces. El perfil (`cpu-10000-fit-zoom-fit.cpuprofile`, atribuido con sourcemaps)
   reparte el tiempo en ≈ 1,5 s de trabajo nativo (layerize 636 ms, paint 337 ms, estilo y layout) y 217 ms de
   `getBoundingClientRect` forzados por `observeCanvas.ts:13` y `CanvasAids.tsx:32`; el JS propio del LOD es < 50 ms.
   Montar por tandas bajó p50 de 65 a 35 ms pero no la cola. Subir el umbral a ~0,35 exigiría rasterizar a 0,5–0,7 px/u
   (4–8× memoria) o aceptar mapas de bits borrosos.
2. **Apertura y RSS a 50k.** El rasterizado lee el DOM montado: el pico de memoria es el de quick-wins más los mapas de
   bits y la basura del raster, y la primera imagen sigue siendo el DOM completo. La apertura no puede bajar de lo que
   ya cuesta montar 50k. Bajar de 1 s / 1,2 GB requiere pintar sin DOM (pintor desde el modelo, o caché de mapas de
   bits persistida en disco más rasterizado por tandas sin montar todo), que ya es otro proyecto.
3. **Fidelidad a zoom alejado.** Texto rasterizado a 0,25 px/u y recompuesto (región → recorte → tesela → pantalla)
   difiere del texto que Blink pinta a esa escala. Además, las etiquetas de frame salen de los hijos montados del mundo
   (`Overlay.tsx:129`): con LOD desaparecen, y con ellas seleccionar una raíz por su etiqueta.

## Limitaciones del spike (no verificadas)

Recuadro (marquee) sobre raíces en mapa de bits, menú contextual sin hover previo, presencia de agentes y comentarios a
zoom alejado. La revisión cruzada de proveedor no se hizo: es código que se recomienda descartar.

## Recomendación

Descartar la rama (conservar este documento y las pruebas de arnés si sirven). El pan encajado demuestra que el
cuello es el número de elementos montados, no el JS. Siguiente paso con mejor relación coste/ganancia: **S1** (captura
nativa en lugar de html-to-image) o atacar los 217 ms de lecturas de layout forzadas en `observeCanvas`/`CanvasAids`
durante el zoom, que afectan también al DOM normal. Un LOD que cumpla §6 necesitaría pintar desde el modelo sin DOM, una
decisión de arquitectura que no se toma sin tu aprobación.
