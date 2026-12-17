# Sprint 6 · Editor pulido

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

## Atajos de teclado

Inicio, el menú, la paleta y «?» abren el mismo diálogo de Arc. `app/ShortcutsDialog.tsx` carga `features/shortcuts/` bajo demanda y conserva el diálogo durante la salida. Desde Inicio se mantiene el proyecto seleccionado y el foco vuelve al control que abrió la ayuda. Escape borra primero la consulta o la selección de una acción y después cierra la ayuda.

La vista inicial de Pen `c0S3Ar` agrupa 29 acciones. El botón de teclado alterna el catálogo completo. La plataforma solo controla cómo se muestran los atajos. El índice de búsqueda se construye con datos locales y comparte entradas entre ambas vistas. Consultar una tecla nunca ejecuta su acción. Las combinaciones reales siguen en `app/useShortcuts.ts` y los controles de cada modo.

Verificación con `tests/editor/features/shortcuts/shortcutModel.test.ts` y `node --import tsx scripts/check-shortcuts.ts` después de compilar. El segundo usa un perfil y documentos aislados, comprueba las medidas de los seis frames, el foco, los mensajes de red y el tiempo entre la entrada y el cambio de DOM.

El signo final de `Ctrl++` y `⌘+` identifica la tecla de acercar. Estas combinaciones y sus equivalentes de alejar consultan la entrada Zoom de Vista incluso desde el catálogo reducido.

## Lienzo vacío y estado del archivo

Los botones del lienzo vacío excluyen sus eventos de la captura del puntero. Crear frame bloquea la repetición y espera el commit antes de cambiar la cámara y la selección. Pedir al agente abre el compositor sin enviar un encargo.

El servidor comunica `saveStatus` en el snapshot y los deltas. El editor muestra «Guardando…» con `pending`, «Sin guardar» y Reintentar con `failed`, y la fecha del documento únicamente con `saved`. El mensaje ligero `doc:save` lleva id, secuencia del editor y estado. Un cambio de documento o una resincronización invalida las notificaciones anteriores. Reintentar pide `doc:retry-save` con el id y la secuencia recibida en esa conexión. Solo se vuelve a programar el guardado de un documento activo con error. Se conserva el historial de edición.

El arnés `node --import tsx scripts/check-desktop-editor-flows.ts` usa el ejecutable empaquetado señalado por `JAV_BENCH_DESKTOP`, un perfil temporal y clics de puntero. Prueba los botones, la selección a través del MCP empaquetado, los atajos y la recuperación de una carpeta sin permiso de escritura. Restaura los permisos en el bloque de limpieza.

## Gestión desde Proyectos

El WebSocket de edición acepta `doc:rename` con `expectedName` opcional. Cuando se proporciona, DocStore revalida el nombre y la firma del archivo al guardar. El cliente de Proyectos detiene un lote ante el primer rechazo y no reenvía acciones inciertas. Las nuevas acciones de escritorio `doc:trash` y `doc:reveal` requieren el socket nativo y se mantienen fuera de HTTP y MCP. El borrado directo heredado es una operación independiente.

## Editor pulido (Sprint 6)

En Ajustes generales → Conexiones MCP, T3 permite elegir «Un proyecto» o «Todos los proyectos». El cambio de alcance descarta la prueba visible e invalida respuestas anteriores. Solo el host de T3 modifica su registro. El escenario `s6set-mcp` comprueba ambas solicitudes y el regreso al proyecto sin copiar códigos temporales a las capturas.

- Consolidación de la rama antigua: `PrecisionControls`/`GuidePosition` recuperan la lista y edición numérica desde la esquina de las reglas. Conservan el formato vigente `{axis, at}` y sus límites; `rulerModel.planGuideEdit` rechaza borradores de otra página/documento o lista modificada. Escape restaura primero el campo y no escribe. `columnClip` recorta las rejillas del overlay por los scrollports de sus ancestros, incluidos rotados. QA: `s6canvas-guides-numeric`, `s6canvas-columns-clip`. Los esquemas antiguos `columns`/`{id,position}` quedan solo en el historial y en `docs/archive/sprint6-original/`.
- Con reglas visibles, la barra de herramientas comienza después de sus 20 px: no puede tapar las marcas de las guías horizontales. `s6canvas-guides-edit` comprueba el hit target antes del arrastre de borrado. La comparación de capturas con/sin ayudas incluye píxeles, dimensiones y MIME; no incluye `renderedRevision`, que cambia legítimamente al editar las ayudas.

- Cancelación y destino: crear/reordenar comparten el token de contexto de las transformaciones. Escape cancela ambas acciones antes de los atajos generales; al cancelar creación vuelve a Seleccionar. La creación liga el token al padre y usa `preservePatches:false` (su caja provisional no debe retener ni borrar patches de una operación anterior). Reordenar comprueba al soltar que la capa sigue entre los hijos del contenedor original: una reubicación ajena no se revierte. Regresiones de ratón/teclado reales y controles positivos en `scripts/qa-canvas-gesture-lifecycle.ts`; no toca documentos reales.

- Contornos sincronizados: `observeCanvas` agrupa invalidaciones por rAF y confirma los estados de geometría con `flushSync` antes de pintar ese cuadro. No trasladar ese flush a cada evento de puntero ni a todo el store. `qa-canvas-drag.ts --motion` toma muestras después de layout y antes de paint (ResizeObserver), exige cuadros con movimiento y verifica alineación también durante el gesto; `--cpu 4` añade ralentización controlada.

- Arrastrar sobre el contenido de un frame raíz ya seleccionado conserva ese frame; un clic sin movimiento profundiza al hijo al soltar. Shift y selección profunda conservan sus reglas. `state/canvasGesture.ts` asigna propiedad temporal de los patches por token/documento/página: los cambios ajenos no borran un gesto activo, pero cambiar de contexto, eliminar/mover sus nodos a otra página o desconectar lo invalida. Escape, `pointercancel` y pérdida de captura cancelan sin commit. Las confirmaciones después de soltar siguen usando el protocolo habitual. `scripts/qa-canvas-drag.ts` comprueba selección, contorno, cambios concurrentes, undo y cancelación, con perfil/documentos temporales y zoom configurable.

- Paneles: cada cabecera ofrece cierre independiente (junto a Páginas y a las pestañas del inspector). `ui/PanelToggle.tsx` deja un acceso en el mismo borde del lienzo para reabrir y transfiere el foco. Se conserva el contenido montado; las preferencias `jav.panels.left/right` y `jav.panels.open` son locales. El atajo ⌘\\ y «Ocultar paneles» siguen actuando sobre ambos. Abrir una pestaña del inspector, renombrar una capa o entrar a Librerías solo muestra el lado necesario. Pizarra suspende la vista y restaura los lados que estaban abiertos. Verificación: estado `ui-panel-controls` de `ui-shots`.

- Capas: `features/layers/layerFilter.ts` y `layerTreeModel.ts` son puros; `LayersTree`, `LayerRow` y `LayerSearch` separan búsqueda, filas y foco. Filtrar conserva ancestros y plegado manual; reordenar se desactiva mientras hay filtro. Páginas se reparte en `pagesUi`, `pageActions`, `PageRow` y `PageFloating`; `PagesPanel` mantiene la fachada de acciones.
- Documentos: `api/documentRpc.ts` gestiona renombrar, duplicar y borrar solo por WS del editor (`doc:rename`, `doc:duplicate`, `doc:delete` → `doc:managed`), nunca MCP. `docLocks.ts` comparte exclusión con lotes y undo/redo. Borrar coordina lecturas, escrituras y flush; una lectura tardía no debe recrear documentos. Hilos normales ocupados bloquean conservadoramente cualquier borrado; los grupos bloquean su documento.
- Preferencias locales: `lib/editorPreferences.ts` valida tema, movimiento, zoom invertido y pasos de flechas; `state/editorPreferences.ts` aplica atributos de `body`. Ajustes en `features/settings`; atajos y portapapeles en `app/useShortcuts.ts` y `useClipboard.ts`. El tema del editor no cambia nodos ni exportaciones; las capturas conservan el color heredado del lienzo. Animaciones JS consultan `prefersReducedMotion()`.
- Canvas es composición; control y gestos en `canvasController`, `canvasPointerDown/Move/Up`, `canvasDrag`, `canvasNodes`, `useCanvasKeys/View`. Reglas y ayudas en `Rulers`/`CanvasAids`, geometría pura en `rulerModel`, `measureModel`, `spacingModel` y `lib/camera.ts` (zoom y cámara, también para `state/`). Letras de herramienta en `canvas/toolKeys.ts` (atajos y modo Interactuar). Guías opcionales `page.guides` se cambian con `updatePage`; `layoutGrid` solo en frames, no en overrides. Son ayudas y no se exportan.
- Notas: `core/library/stickyNote.ts` crea un frame `note:true` y un texto hijo mediante un insert atómico. `core/model/note.ts` valida la marca (solo frame, no overrides); afecta selección y etiquetas; las notas no son diapositivas. No cambia colores ni la exportación individual. Modo pizarra en `features/whiteboard`, local y sin mutar el documento. Las notas se editan también por MCP con operaciones normales.
