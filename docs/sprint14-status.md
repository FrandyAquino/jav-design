# Sprint 14 · implementación y validación local

**Actualización:** integrado con el otro sprint; el cierre conjunto y la sincronización de ramas están en [sprints-13-14-integration.md](sprints-13-14-integration.md). Lo que sigue conserva la evidencia del cierre individual previo.

Implementación en `/Users/frandyaquino/.t3/worktrees/jav-design/t3-7f20deae-fad49b8c07f572e7`, rama `t3/sprint-14-editor-capabilities`. Base verificada: `1330a92247622c2a524c9b86bbd904cda90f3963`. Checkout inicialmente limpio. Implementación y revisión con modelos OpenAI GPT-6 Astra; cierre con commits locales propios. Sin push, merge, PR ni publicación. La primera entrega del implementador no tuvo commits; el cierre autoritativo figura debajo. No se tocó el checkout principal ni el worktree Sprint 13.

Implementación guardada en **`bc0efc5`**. Los cuatro pendientes de TASKS se cerraron localmente tras corregir la revisión.

## Comportamiento entregado

- Tablas nativas: insertar desde la barra; editar celdas, encabezado y anchos relativos; añadir/eliminar filas y columnas. Persisten como `type:table` y se exportan como tabla semántica con columnas proporcionales. No son una colección de capas independientes.
- Gráficos: frame con fuente CSV/JSON embebida, columna de etiquetas, hasta ocho series y barras/líneas. Importar archivo o pegar/editar fuente actualiza la proyección basada en primitivas Arc. CSV entrecomillado, negativos, cero y una sola observación cubiertos. La fuente es un snapshot editable; no hay watcher de archivos ni conexión remota. La representación final es SVG adaptable, con un path por serie y menos de 40 elementos para 500 registros × 8 series, conservando las 4000 marcas.
- Lápiz/pincel: gesto continuo, preview efímero, un insert de path al soltar, cancelación del gesto sin escribir. El borrador se conserva hasta confirmación, incluyendo errores y cambios de herramienta, con reintento explícito e id estable; las ediciones ajenas no cancelan el gesto. Son trazos nativos editables con el inspector vectorial. El pincel usa grosor redondeado; no simula una biblioteca de materiales ni presión.
- Texto en trayecto: texto, familia, tamaño, color y desplazamiento sobre path editable. SVG textPath real en canvas/HTML/React; identificadores React únicos por instancia. La escala y las copias de formato escalan texto/desplazamiento.
- Minimapa: cajas de raíces visibles, viewport y clic para centrar. Vista general: páginas visibles y raíces, navegación/encuadre de capas desmontadas. Solo cambia cámara/selección local. La inspección documental por MCP sigue disponible mediante get_state/get_nodes; los controles de cámara son del editor.
- MCP: las capacidades persistentes se crean/editan por `jav_batch_design` y se leen por `jav_get_nodes`; descripción del batch ampliada. Se reutilizan permisos, zonas, solo lectura, historial y undo/redo. get_nodes admite dataRead paginado con huella estable; búsqueda incluye celdas y texto del trayecto, y la guía data es accesible también por proveedores API. No hay endpoints alternativos.
- Borradores de datos/texto: valor esperado comparado antes de aplicar el batch, confirmación del servidor y conservación ante conflicto/error. Tablas/gráficos rechazan hijos propios para evitar contenido persistido invisible.

## Evidencia inicial del implementador

Los logs están en `.factory/sprint14/`. Dependencias instaladas con `npm ci --ignore-scripts` solo en este worktree. Sin proveedores/modelos externos; los agentes simulados de las pruebas existentes son fixtures, no llamadas a un modelo.

- Baseline: typecheck limpio después de instalar dependencias. Antes, faltaban `vite/client` y `polygon-clipping`; ese fallo ambiental no se presenta como rojo de comportamiento.
- Rojo de tablas observado: tipo table y propiedad table no reconocidos (`red-data.log`). Nuevas pruebas sobre applyOps/exportHtml siguiendo las pruebas existentes de operaciones y exportación.
- Rojo de parsers y dibujo: módulos nuevos ausentes antes de producción (`red-chart.log`, `red-freehand.log`). Pruebas de CSV/JSON, escala finita, geometría y punto.
- Rojo de texto: pathText no reconocido; después, exportación conserva texto hostil escapado (`red-path-text.log`).
- Rojo de minimapa: módulo nuevo ausente (`red-minimap.log`). Inversión de coordenadas y cobertura de viewport/raíces.
- Rojo de escala: texto/desplazamiento no escalados (`red-scale.log`). Regresión posterior aprobada.
- Rojo de importación: gráfico con hijos persistidos no rechazado (`red-import.log`). Regresión posterior aprobada.
- Prueba RPC con DocStore real temporal: lectura, permisos/zonas, conflicto, commit único, undo/redo y reapertura. Patrón inspeccionado: `tests/server/api/devHandoffRpc.test.ts` y `responsiveRpc.test.ts`.
- UI: `.factory/shots/20261118-194526/report.json`, tres estados y diez PNG, cero errores JS/fallos. Edición de tabla y fuente de gráfico, borrador concurrente, textPath, gesto CDP, undo, Escape y navegación. Capturas inspeccionadas; viewport 1600×1000 y 760×850.
- Exportaciones: `.factory/shots/20261118-195035/report.json`, cero errores/fallos. PNG por cada capacidad, PDF real y PPTX real con tres imágenes de contenido y avisos. Se inspeccionaron PNG y medios internos del PPTX; el archivo no se abrió en PowerPoint.
- La exportación reveló y corrigió dos problemas: defs SVG producía una caja enorme en el escenario fuera de pantalla; los gráficos con contenido generado necesitaban marcar su subárbol para rasterizarlo entero en PPTX. `export-shots.log` conserva la reproducción del primer fallo.
- `npx tsx scripts/check-sprint14-export.ts`: exportación real compila con TypeScript, Vite y Tailwind, incluyendo tabla con width fill y texto SVG; el nombre de la raíz colisiona deliberadamente con el helper para verificar su reserva.
- Una primera suite sin build previo tuvo seis fallos de arranque CLI. Tras build, una repetición encontró una carpeta temporal de otro runtime concurrente; no se borró ni se mató ningún proceso ajeno. La repetición completa posterior pasó 4094/4094 antes de añadir la última regresión de importación.

## Alcance de aceptación

Evidencia local de Chromium, core, RPC y exportaciones. Sin aceptación Electron empaquetado, Safari, Firefox ni PowerPoint nativo. PPTX rasteriza tablas/gráficos/texto curvo, con advertencia; no promete tablas o charts nativos de PowerPoint. Límites almacenados: 100 filas/30 columnas de tabla, 2000 caracteres/celda; 500 registros/30 columnas y ocho series de gráfico, fuente ≤1 MiB de caracteres; paths hasta 5000 puntos, muestreo del gesto prolongado conservando su recorrido. Los topes del bundle no se elevaron.

## Integración con Sprint 13

El padre coordina Sprint 13. No se modificaron colaboración, plugins, ramas ni analíticas. Specs reservadas 058–061, estado Sprint 14 y QA 4970 (el runner existente usa además 5970/6970 derivados, comprobados libres antes de arrancar; `safePorts.ts` valida el conjunto). Todo dato QA estuvo en directorios temporales aislados y `.factory` de este checkout.

Reconciliar especialmente modelo/schema, operaciones y validadores; renderer/exportadores; Canvas/NodeView/Toolbar/Inspector; descripciones MCP; registros de estados UI; TASKS/AGENTS. Son cambios aditivos, pero un merge sin conflicto no sustituye verificación conjunta con Sprint 13.

## Comprobaciones de la primera entrega (antes de revisión)

- `npm run typecheck`: exit 0, sin diagnósticos (`typecheck-final.log`).
- `npm test`: exit 0, **4095 pruebas, 4095 aprobadas, 0 fallos, 0 omitidas**, 11 suites (`full-tests-final.log`).
- `npx tsx scripts/check-bundle.ts --json`: exit 0, `ok:true`, **651092 / 675840 bytes gzip**, margen 24748 bytes. Advertencia preexistente de import dinámico/estático de googleFonts; ningún fallo de peso.
- `npx tsx scripts/check-sprint14-export.ts`: exit 0 (`react-export.log`).
- Cuatro estados UI en dos ejecuciones finales: datos/dibujo/overview y exportación, cero fallos y cero errores JS. Tres imágenes internas del PPTX verificadas con píxeles visibles, además de inspección visual.
- `git diff --check`: limpio. HEAD sigue en la base requerida; sin cambios staged.

## Rutas cambiadas

Todas relativas al worktree indicado al principio.

- [AGENTS.md](../AGENTS.md)
- [TASKS.md](../TASKS.md)
- [docs/specs/058-tablas-nativas.md](../docs/specs/058-tablas-nativas.md)
- [docs/specs/059-graficos-datos.md](../docs/specs/059-graficos-datos.md)
- [docs/specs/060-dibujo-libre.md](../docs/specs/060-dibujo-libre.md)
- [docs/specs/061-minimapa.md](../docs/specs/061-minimapa.md)
- [docs/sprint14-status.md](../docs/sprint14-status.md)
- [scripts/check-sprint14-export.ts](../scripts/check-sprint14-export.ts)
- [scripts/shots/sprint14.ts](../scripts/shots/sprint14.ts)
- [scripts/shots/sprint14Review.ts](../scripts/shots/sprint14Review.ts)
- [scripts/ui-shots.ts](../scripts/ui-shots.ts)
- [src/core/agents/designVariants.ts](../src/core/agents/designVariants.ts)
- [src/core/export/exportHtml.ts](../src/core/export/exportHtml.ts)
- [src/core/export/exportReact.ts](../src/core/export/exportReact.ts)
- [src/core/export/fonts.ts](../src/core/export/fonts.ts)
- [src/core/export/pathText.ts](../src/core/export/pathText.ts)
- [src/core/export/table.ts](../src/core/export/table.ts)
- [src/core/model/chart.ts](../src/core/model/chart.ts)
- [src/core/model/codeLayer.ts](../src/core/model/codeLayer.ts)
- [src/core/model/dataNode.ts](../src/core/model/dataNode.ts)
- [src/core/model/dataRead.ts](../src/core/model/dataRead.ts)
- [src/core/model/freehand.ts](../src/core/model/freehand.ts)
- [src/core/model/schema.ts](../src/core/model/schema.ts)
- [src/core/model/table.ts](../src/core/model/table.ts)
- [src/core/model/types.ts](../src/core/model/types.ts)
- [src/core/model/vector.ts](../src/core/model/vector.ts)
- [src/core/operations/batchReport.ts](../src/core/operations/batchReport.ts)
- [src/core/operations/documentDelta.ts](../src/core/operations/documentDelta.ts)
- [src/core/operations/ops.ts](../src/core/operations/ops.ts)
- [src/core/operations/scale.ts](../src/core/operations/scale.ts)
- [src/core/render/chart.ts](../src/core/render/chart.ts)
- [src/core/render/style.ts](../src/core/render/style.ts)
- [src/core/render/table.ts](../src/core/render/table.ts)
- [src/core/render/typography.ts](../src/core/render/typography.ts)
- [src/core/render/vector.ts](../src/core/render/vector.ts)
- [src/editor/features/canvas/Canvas.tsx](../src/editor/features/canvas/Canvas.tsx)
- [src/editor/features/canvas/NodeView.tsx](../src/editor/features/canvas/NodeView.tsx)
- [src/editor/features/canvas/Toolbar.tsx](../src/editor/features/canvas/Toolbar.tsx)
- [src/editor/features/data/DataNodeView.tsx](../src/editor/features/data/DataNodeView.tsx)
- [src/editor/features/data/DataSection.tsx](../src/editor/features/data/DataSection.tsx)
- [src/editor/features/data/insertData.ts](../src/editor/features/data/insertData.ts)
- [src/editor/features/drawing/DrawingOverlay.tsx](../src/editor/features/drawing/DrawingOverlay.tsx)
- [src/editor/features/drawing/PathTextSection.tsx](../src/editor/features/drawing/PathTextSection.tsx)
- [src/editor/features/inspector/Inspector.tsx](../src/editor/features/inspector/Inspector.tsx)
- [src/editor/features/inspector/multiModel.ts](../src/editor/features/inspector/multiModel.ts)
- [src/editor/features/layers/LayerTypeIcon.tsx](../src/editor/features/layers/LayerTypeIcon.tsx)
- [src/editor/features/overview/DocumentOverview.tsx](../src/editor/features/overview/DocumentOverview.tsx)
- [src/editor/features/overview/minimap.ts](../src/editor/features/overview/minimap.ts)
- [src/editor/lib/doc.ts](../src/editor/lib/doc.ts)
- [src/editor/services/pptxScene.ts](../src/editor/services/pptxScene.ts)
- [src/editor/state/drawing.ts](../src/editor/state/drawing.ts)
- [src/editor/state/store.ts](../src/editor/state/store.ts)
- [src/server/api/guidelines.ts](../src/server/api/guidelines.ts)
- [src/server/api/rpc.ts](../src/server/api/rpc.ts)
- [src/server/mcp.ts](../src/server/mcp.ts)
- [tests/core/model/chart.test.ts](../tests/core/model/chart.test.ts)
- [tests/core/model/freehand.test.ts](../tests/core/model/freehand.test.ts)
- [tests/core/operations/editorData.test.ts](../tests/core/operations/editorData.test.ts)
- [tests/core/operations/editorDataReview.test.ts](../tests/core/operations/editorDataReview.test.ts)
- [tests/core/render/chartPresentation.test.ts](../tests/core/render/chartPresentation.test.ts)
- [tests/editor/features/data/dataPresentation.test.ts](../tests/editor/features/data/dataPresentation.test.ts)
- [tests/editor/features/overview/minimap.test.ts](../tests/editor/features/overview/minimap.test.ts)
- [tests/server/api/dataRead.test.ts](../tests/server/api/dataRead.test.ts)
- [tests/server/api/editorDataRpc.test.ts](../tests/server/api/editorDataRpc.test.ts)
- [tests/server/mcp.dataRead.test.ts](../tests/server/mcp.dataRead.test.ts)

## Revisión independiente y correcciones

Recibo ce-code-review completo `20261118-160410-f1223b8a`, copia local en `.factory/sprint14/review.json`; resolución en `.factory/sprint14/review-resolution.md`. La revisión encontró 6 P1 y 9 P2; se corrigieron los 15, sin hallazgos aceptados pendientes. Solo modelos OpenAI, incluida la revisión adversarial. Se aplicaron dos memoizaciones y se eliminaron tres comentarios redundantes; las pruebas originales se conservaron.

- Guardas de datos sobre el valor efectivo de descendientes de instancias; JSON anterior y huella SHA-256 compatibles. Los gráficos no ocultan hijos al aplicar overrides ni coexisten con código ejecutable.
- SVG compacto compartido por canvas/HTML/React, adaptable al contenedor; tablas agrupadas reciben puntero y conservan enlaces al exportar.
- Trazo retenido hasta confirmación, cancelación por identidad/herramienta y no por delta ajeno; reintento explícito, nunca replay automático.
- Paginación acotada y protegida contra mezcla de versiones, búsqueda del contenido nuevo y guía MCP accesible.
- Lecturas tardías de archivos invalidadas al cambiar/recargar/guardar el borrador o desmontar el editor.

Pruebas nuevas: `editorDataReview.test.ts`, `chartPresentation.test.ts`, `dataPresentation.test.ts`, `dataRead.test.ts`, `mcp.dataRead.test.ts`; QA adicional en `scripts/shots/sprint14Review.ts`. Rojo de invariantes y de lectura con huella observado antes de corrección.

## Validación autoritativa tras revisión

- Typecheck final aprobado.
- Suite autoritativa aislada: **4110/4110 pruebas aprobadas**, 11 suites, 0 fallos, 0 canceladas y 0 omitidas; 109223 ms. El ajuste de transporte y los intentos previos están detallados abajo.
- Bundle final: **650262 / 675840 bytes gzip**, sin elevar topes (`.factory/sprint14/review-bundle-final.log`).
- Exportación React compilada de verdad con TypeScript/Vite/Tailwind (`review-react.log`).
- Siete estados UI aprobados, sin errores JS ni aserciones fallidas: `.factory/shots/20261118-204455/` (seis), `.factory/shots/20261118-204741/` (layout), con repetición final de datos y archivo tardío en `.factory/shots/20261118-204906/`. Se inspeccionaron capturas del gráfico, trazo rechazado y gráfico fill redimensionado. La primera ejecución del estado layout falló por un CSV mal escapado en el propio harness; se corrigió la entrada y pasó.
- QA real incluye PNG/PDF/PPTX, edición y conflictos, cancelación activa Escape/pointercancel, delta durante trazo, rechazo/reintento sin replay, File.text demorado, tabla agrupada, resize fill y salida de dibujo desde la paleta.
- La invocación predeterminada de `npm test` encontró un `ECONNRESET` en `tests/server/agents/spawnSecurity.test.ts` (Host/Origin). Se reprodujo con el mismo Node v25.6.1 sobre un archivo de la base limpia `1330a92` extraído por git archive, sin cambios del Sprint14. Desactivar keep-alive del cliente HTTP hace pasar esa prueba sin modificar sus aserciones ni el router. La suite final usa ese ajuste de proceso explícito; no se afirma que la ejecución predeterminada haya pasado.
- Un primer preload desde `/tmp` impidió que una prueba de sandbox leyera el archivo: no era fallo de producto. Se reemplazó por import data URL, sin archivo ni permisos adicionales; las 39 pruebas HTTP/sandbox conjuntas pasaron.

Comando reproducible de la suite final:

```sh
sprint14_tmp=$(mktemp -d /tmp/jav-s14-tests.XXXXXX)
TMPDIR="$sprint14_tmp" NODE_OPTIONS="--import=data:text/javascript,import%20http%20from%20'node%3Ahttp'%3Bhttp.globalAgent.keepAlive%3Dfalse%3Bhttp.globalAgent.options.keepAlive%3Dfalse" npx tsx --test --test-concurrency=4 --test-timeout=60000 'tests/**/*.test.ts'
```

La pasada de concurrencia predeterminada con ajuste HTTP dio 4109/4110: falló la comprobación de vida del agente tras SIGTERM en CLI; esa misma prueba pasó aislada. La repetición autoritativa usa temporales exclusivos y concurrencia 4 con timeout de 60 s por prueba; no modifica ni omite aserciones. Logs en `.factory/sprint14/review-full-tests-isolated.log`; intentos anteriores conservados en `review-full-tests-final.log`. Aceptación exclusivamente local; no se integró Sprint13 ni master y no se acredita Electron/Safari/Firefox/PowerPoint nativo.
