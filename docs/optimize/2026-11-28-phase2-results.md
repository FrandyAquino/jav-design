# Fase 2 · Resultados · 2026-11-28

Plan: [`2026-11-28-performance-plan.md`](2026-11-28-performance-plan.md) (sección Fase 2). Línea base:
[`2026-11-28-phase0-baseline.md`](2026-11-28-phase0-baseline.md). Mismo método que las fases 1 y 3: Apple M5, Chrome
158 headless (no empaquetado), producción (`npm run build`), viewport 1440×813, `scripts/benchmark-interactions.ts`.
La máquina tenía otras sesiones activas (carga media 4,3–6,8): diferencias < 10 % se consideran ruido.

## Problema (C2)

El culling de raíces nunca desmontaba una raíz sin caja exacta en el modelo (`modelBox(r) === null`: alto/ancho
hug, auto layout, texto, grupos, instancias). En los documentos reales todas las raíces son así: tras alejar la
cámara 36.000 px seguían montadas 12/12 raíces y 14.772 nodos con 0 visibles.

## Cambios

1. **`cullModel.ts · cullGeometry`** (puro, probado). Sustituye el cálculo en línea del hook. Una raíz sin caja de
   modelo solo va a `keep` si no tiene medida vigente (`depsValid`); con medida vigente y fuentes asentadas usa la
   caja de pintura medida y se puede desmontar fuera de la vista. Sin fuentes asentadas, se sigue montando. El
   scroll en el DOM (`entry.keep`) sigue reteniéndola siempre.
2. **Vista previa responsive.** La raíz con preview (`state/responsive.ts`) pinta otro árbol: va a `keep`
   (`live`), no se mide ni publica caja. Al salir de la preview, la medida del documento base sigue siendo válida.
3. **Caja de layout medida.** `measureRoot` devuelve también la caja del elemento raíz (`box`, la de
   `getBoundingClientRect`, sin efectos) y la guarda en `CacheEntry.box`. Con imágenes `<img>` sin cargar
   (`pending`) no guarda la medida y reintenta a los 500 ms (salvaguarda: las imágenes del lienzo son fondos CSS).
4. **`lib/canvasMount.ts · publishMeasuredBoxes / measuredRootBox(node)`.** El Canvas publica, tras cada render, las
   cajas medidas y vigentes de las raíces sin caja de modelo, atadas al objeto nodo medido: si el nodo cambió no hay
   caja (inmutabilidad de los snapshots). Lectores:
   - **Imanes y espaciado** (`canvasController.snapContext`): raíces hermanas desmontadas usan `modelBox ??
     measuredRootBox`; antes solo imantaban las de caja exacta.
   - **Minimapa** (`DocumentOverview`): usa la caja publicada y solo hace `materialize` de las raíces sin ninguna.
     Sin esto, cada lote remontaba y desmontaba todas las raíces desmontadas.
   - **Pins de comentarios** (`CommentsOverlay`): un ancla sobre una raíz desmontada con caja vigente usa la caja;
     anclas en nodos internos siguen con `materialize`.
5. **No hace falta marcador** (paso 2 del plan): las raíces van posicionadas en absoluto dentro de
   `[data-jav-world]`, sin tamaño propio; quitar una no mueve a las demás ni cambia la geometría del mundo.

### Inventario de lecturas del DOM del mundo

| Lector | Decisión |
|---|---|
| Overlay de selección, hover, grupos, flash; Inspector, MultiInspector, TextSection, `constraintActions`, `cropActions`, `scaleActions`, `slotActions`, menú contextual, `SlotOverlay`, `PenLayer`, `DevOverlay` (medida), reordenar | Selección/hover/edición/patches: raíz fijada (`pinned`). Sin cambios. |
| `AgentPresence`, zonas de grupo, `AssetPlaceholders` | Fijadas por presencia, zonas y trabajos de assets. |
| `FrameLabels` (Overlay), `ColumnGrids` (CanvasAids), anotaciones de `DevOverlay` | Solo raíces montadas; una desmontada está fuera de INNER/OUTER y su etiqueta no se vería. |
| Marquesina, soltar de Librerías, crear dentro de un frame | Dentro del viewport ⊂ INNER: cualquier raíz que corte el viewport está montada. |
| Imanes/espaciado de raíces hermanas | `modelBox ?? measuredRootBox` (nuevo). |
| Minimapa | Caja publicada; `materialize` solo sin caja (nuevo). |
| Comentarios | Caja publicada para anclas en raíces; `materialize` para el resto (nuevo). |
| `HumanOverlay`, `TeamPresenceOverlay`, encuadres (`useCanvasView`), capturas/exportaciones, `layerTreeState`, `libraries/insert`, `useGroupLaunch` | Ya usan `materialize`/`withMaterialized` con liberación en `finally`. |

## Mediciones

`cullingAfterPanAway` = raíces/nodos montados tras alejar la cámara (0 visibles en todos los casos). ms/frame =
hilo principal por frame (`taskPerFrameMs`). Una ejecución completa antes y otra después por documento; el pan y el
zoom de «pages» se repitieron dos veces más después (5,60 y 5,44 ms/frame; zoom 3,96 y 3,80).

| Medida | Antes | Después |
|---|---|---|
| Fixture «pages»: montado tras alejar | 7 raíces / 13.335 nodos | 1 / 1.905 |
| Fixture «pages»: montado al empezar | 7 / 13.335 | 3 / 5.715 |
| Fixture «pages»: pan | 8,51 ms/frame (layerize 1.360 ms) | 5,63 · 5,60 · 5,44 (layerize 835 ms) |
| Fixture «pages»: zoom | 10,13 | 3,58 · 3,96 · 3,80 |
| Fixture «pages»: hover | 4,55 | 1,67 |
| Fixture «pages»: commit texto | 13,8 (12/101 frames > 33 ms) | 6,92 (0/115) |
| Fixture «pages»: commit color | 9,84 (4/111) | 6,00 (0/113) |
| Fixture «pages»: heap | 121 MB | 49 MB |
| Documento real B, página pesada: montado tras alejar | 12 / 14.772 | 1 / 2.456 |
| Documento real B: pan | 3,59 | 2,11 |
| Documento real B: zoom | 4,86 | 3,04 |
| Documento real B: commit texto / color | 7,30 / 6,09 | 6,72 / 5,43 |
| Documento real B: heap | 134 MB | 71 MB |

La raíz que queda montada tras alejar es la fijada por la selección del benchmark.

**Objetivo del plan (pan ≤ 4 ms/frame en «pages») no alcanzado: 5,4–5,6.** Lo que queda es layerize y paint del
contenido visible: cada raíz del fixture es una columna de 28 secciones (~1.900 nodos) y el pan recorre las mismas
2–3 raíces montadas. Bajar de ahí exige el paso 5 del plan (culling de secciones dentro de una raíz) o reducir el
coste de layerize, no más culling de raíces. El documento real ya cumple (2,11).

## Verificación

- Pruebas puras: `tests/editor/features/canvas/cullModel.test.ts` («cullGeometry: una raíz hug solo se desmonta con
  medida vigente y fuentes asentadas»: sin medida, medida vigente, fuentes cargando, nodo cambiado, scroll y preview
  responsive) y `tests/editor/lib/canvasMount.test.ts` (`measuredRootBox` atada a la identidad del nodo, copia).
- `npm run typecheck` en verde. `npm test`: 4.340/4.351, los mismos 11 fallos previos de Chrome real (código en el
  canvas, registries, plugins), comparados por nombre.
- `ui-shots --port 4993`: `design`, `frame-labels`, `s14-overview`, `s12-comments-pan`, `s12-comments`,
  `s6canvas-guides-snap`, `s6canvas-measure`, `s6canvas-spacing`, `s6canvas-rulers-ticks`, `resize-snap`,
  `marquee-in-frame`, `responsive-editor`, `scroll-perf`, `s16-team-fixtures`, `s13-people`, `vector-hit` sin errores
  de JavaScript. Comparación por píxeles con el código anterior (misma lista y orden: `s14-overview`,
  `s12-comments-pan`, `responsive-editor`, `frame-labels`, `s16-team-fixtures`): 0 píxeles distintos en el lienzo;
  4 y 29 píxeles en la barra superior y el panel derecho (estado de interruptores), fuera del canvas.
- `scripts/qa-frame-labels.ts --baseline <build anterior>`: pasa. El script es inestable en 1–2 px: la línea base
  contra sí misma falló una vez (`label-click`, 2 px) y la primera comparación con el cambio falló por 1 px.
- Bundle inicial: 469.340 → 469.704 bytes gzip (+364; tope 675.840).

## Riesgos y pendientes

- **Remontar al entrar en vista**: la raíz se monta al cruzar INNER (0,5 viewports de margen). En un pan muy rápido
  sobre raíces grandes, el montaje cae en un frame; no se midió con un pan largo entre raíces lejanas.
- **Imágenes**: si un nodo pintara un `<img>` cuyo tamaño intrínseco cambiara el layout de un hug tras medirlo, la
  caja quedaría pequeña. Hoy el lienzo usa fondos CSS; la salvaguarda `pending` cubre los `<img>` sin cargar.
- **Recursos con carga asíncrona sin cambiar el documento** (iconos Material/Phosphor por `import()`, superficies
  de código): tienen tamaño fijo en el modelo, así que no mueven la caja; no hay invalidación explícita para ellos.
- **`HumanOverlay`** remonta temporalmente las raíces seleccionadas por otras personas en cada lote (`materialize`).
  Correcto pero con coste cuando hay colaboración; podría usar la caja publicada en las selecciones de raíz.
- **Paso 5 del plan** (secciones dentro de una raíz) pendiente; es lo que falta para pan ≤ 4 ms en «pages».
- No se ejecutaron `benchmark-renderer.ts` ni pruebas en Electron empaquetado, Safari o Firefox.
