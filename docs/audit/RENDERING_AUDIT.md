# Render, geometría e interacción

## Qué escala y por qué

No hay un framebuffer único que la aplicación repinte manualmente. El mundo es un árbol de React con DOM, CSS y SVG. Los vídeos, imágenes, filtros, tipos de letra y objetos interactivos dependen de Chromium. No se encontró un renderizador GPU de escena alternativo en la ruta principal. Esto no implica ausencia de aceleración del navegador. No se obtuvo tiempo GPU ni memoria de texturas.

|Trabajo|Implementación y escala|
|---|---|
|Paneo y zoom|useCanvasWheel.ts:45–69 resuelve scroll frente a cámara, lee el viewport al hacer zoom y cambia estado. Canvas.tsx:151–159 transforma el padre con translate y scale. hitZoom.ts separa el ancho de hit vectorial. El coste incluye raíces, overlays y trabajo del compositor.|
|Culling|cullModel.ts:408–470 construye geometría y recorre raíces. useRootCulling.ts:115–186 añade pins de gesto, edición, presencia y materialización. No hay árbol espacial multidimensional en esa consulta. Un mapa por id acelera localización, no intersección espacial.|
|Layout intrínseco|useRootCulling.ts:189–230 aplaza medidas y cullMeasure.ts:32–66 lee rectángulos. Se invalidan por geometría, cambios de componentes, fuentes y temas. Si no se puede demostrar la caja, conservar raíz evita desapariciones incorrectas.|
|Descendientes|NodeView.tsx:26–44 memoiza hijos, observa parche por id y recursos de documento, hereda modos. subtreeContainment.ts:5–22 permite contención de subárboles absolutos, fijos y recortados con ≥64 hijos, sin máscaras, filtros o transformaciones incompatibles. Conserva nodos DOM.|
|Hit y selección|El navegador resuelve puntero, geometría de vectores y hit areas. canvasPointerMove.ts:135–139 compara candidatos de marquee con cajas. snap.ts:31 compara características y candidatos, guías en 137. Overlay.tsx:105–128 lee cajas orientadas y pinta selección, flashes, etiquetas y tiradores. Las transformaciones visuales se superponen al layout.|
|Invalidación|observeCanvas.ts:7–66 registra MutationObserver de subárbol y ResizeObserver, escucha scroll, carga y fuentes. Agrupa en rAF y usa flushSync. Cada consumidor puede registrar su propia observación. Hay limpieza. No se probó fuga por duplicación.|
|Imágenes y texto|Las fuentes se piden vía servicios y caché del servidor. Las pruebas no usan Google remoto. Un recurso no asentado puede aplazar captura o conservar montaje. No se midió un documento fotográfico ni presión de decodificadores.|
|Fuera de pantalla|canvasMount.ts:78–114 permite materialización con espera máxima por solicitud y liberación. La captura usa un canvas de salida. No equivale a componer toda la escena en OffscreenCanvas. No hay caché explícita de texturas del mundo observada.|

## Mediciones interpretadas

- [Frame gigante](evidence/giant.json). Plano de 10.000 hojas conserva 10.001 nodos con mediana 66,50 ms de tareas por secuencia, n=3. Agrupado conserva 10.101 nodos, contador visibleLeaves 1000 frente a 10.000 y mediana 39,37 ms. El contador del harness no es un censo de píxeles visibles. La geometría difiere y el fixture añade casos con efectos. No extrapolar la diferencia como ganancia garantizada. Hubo capturas de hojas lejanas sin artefacto anterior para cotejo.
- [Instrumentación React](evidence/fibers.json). Virtualización desactivada intencionalmente. Con 10.001 nodos, cambio local da mediana 2 renders de componentes de nodo, cambio de raíz 1 y cambio en otra página 0. El caso de variable compartida dio 10.000 y cambio de tema 10.001. CPU de tareas 21,1 / 29,8 / 9,4 / 82,9 / 141,1 ms respectivamente, n=3. El contador recorre fibras e introduce coste. No tratarlo como producción. Los consumidores reales de un token deben cambiar. No se confirmó que toda edición redibuje todo.
- [Pan 13k](evidence/gestures.json). Paint 163,8 ms y Layerize 198,6 acumulados durante 3094 ms. Script 126,7, HitTest 34,5. Las categorías de traza pueden anidarse. No sumarlas ni leerlas como GPU. En commit-text el muestreo asignó 68,7 ms propios a getBoundingClientRect y 14,2 al recolector. Falta mapa de origen para atribuirlo a un único componente y traza de invalidación para afirmar reflow forzado.
- [Multiselección](evidence/selection.json) y [repetición](evidence/selection-repeat.json). 400 raíces, 2400 nodos. Seleccionar todo consumió 116 / 136 ms de CPU acumulada, lazo 499 / 452 ms, máximo intervalo del lazo 24 / 26 ms. El escenario incluye espera de estabilización. No convertir CPU acumulada en latencia de primer feedback.
- [Resize a DPR 2](evidence/resize.json) demostró interceptación por el minimapa. El primer movimiento de la prueba sostenida también quedó bloqueado y se excluye como medida de resize efectivo. El resto de movimientos y mutaciones se midieron aparte.

## Decisión

Mantener DOM para edición precisa y semántica. Primero medir raíces consultadas, montadas y materializadas, lecturas por consumidor, tiempo de pintura y pérdida de cuadros. En zoom lejano, probar vistas simplificadas solo en ramas seguras y restauración completa para editar, exportar o hacer hit preciso. Considerar índice espacial si la enumeración domina tras reducir DOM. Una caché geométrica debe invalidarse con scroll, zoom, fuente y revisión, incluso en resize y exportaciones fuera de pantalla. Aplazar un motor GPU o migración de lenguaje hasta demostrar que la vía incremental falla con fixtures y paridad de texto. [CANVAS-001](issues/CANVAS-001.md) · [CANVAS-002](issues/CANVAS-002.md) · [UX-001](issues/UX-001.md).
