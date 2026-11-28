# Auditoría crítica de UI/UX, accesibilidad y motion

Fecha: 2026-11-28. Alcance de este documento: investigación externa actual, inventario de superficies del editor y diseño de pruebas adversariales. No se operó la aplicación, no se ejecutaron pruebas de accesibilidad, no se hizo profiling y no se cambiaron fuentes del producto desde este encargo. Por tanto, los riesgos de esta revisión son **hipótesis de auditoría**, salvo diferencias de contratos comprobadas leyendo código/documentación.

## Bar de producto

La petición actual rechaza la UI y reporta lentitud. «Se compila», «está hecho con Arc» y «30 capturas pasan» no cierran esa observación. El resultado debe demostrar que una persona encuentra la acción, entiende su estado, puede ejecutarla con teclado y puntero, obtiene feedback rápido y recupera una operación fallida sin perder trabajo.

Evaluar cuatro dimensiones separadas:

- **Descubribilidad:** nombre, lugar, agrupación, atajo visible donde ayuda y retorno a contexto.
- **Ejecución:** precisión, latencia real, prevención de duplicados, cancelación y confirmación correcta.
- **Recuperación:** borrador intacto, identidad de documento fijada, error con siguiente paso, undo/CAS conservado.
- **Calidad sensorial:** jerarquía, densidad, legibilidad, movimiento pertinente e interrumpible; no disfrazar retraso con animaciones.

## Estándares externos aplicables

| Fuente comprobada | Regla concreta | Aplicación a Jav |
| --- | --- | --- |
| WCAG 2.2 2.5.8 Target Size Minimum | Objetivo de puntero mínimo 24×24 CSS px, con excepciones explícitas de espaciado/equivalencia/etc. | Un icono de 14 px puede vivir en target28; medir hit area, no tamaño del SVG. No declarar 44 px como mínimo AA universal. |
| WCAG 2.2 2.4.11 Focus Not Obscured Minimum | El elemento enfocado no queda completamente tapado por contenido del autor. | Popovers del rail, teclado dentro de inspector estrecho, footer sticky de diálogos y botones al hacer scroll. |
| WCAG 2.2 2.5.7 Dragging Movements | Alternativa de puntero simple sin arrastre, salvo gesto esencial. | Campos numéricos para transformar, botones para mover/reordenar y controles de redimensionado; no basta ofrecer solo atajo de teclado como alternativa de puntero. |
| WAI APG Dialog Modal | Foco entra, Tab cicla, Escape cierra y foco vuelve al disparador o destino lógico si ya no existe. | Un solo dueño de Escape por capa. Inert del fondo no desactiva listeners globales en captura. |
| WAI APG Tabs | Activación automática solo si el panel se muestra sin latencia perceptible; si no, selección manual Enter/Space. | Chat/código/librerías diferidos deben precargarse o usar activación manual; no disparar carga costosa recorriendo flechas. |
| Apple HIG Motion | Propósito, brevedad, precisión, opcionalidad y cancelación; evitar movimiento superfluo en acciones frecuentes. | No cambiar instantáneamente posición de una herramienta bajo el puntero; no bloquear clics por salidas; no per-word animation del streaming. |
| web.dev Layout Thrashing | Leer medidas tras escrituras puede forzar layout; agrupar lecturas antes de escrituras y reducir alcance. | Medición de auto-height, menús, zoom/pan, tooltips y ResizeObserver: medir antes/después en runtime real. |

Contraste: texto normal 4.5:1; texto grande 3:1 solo cuando cumple el umbral real de tamaño/peso de WCAG. La guía Arc menciona 18.5 px «medium»; no usar peso500 como sustituto automático del umbral de texto grande en negrita. Componentes y estados informativos necesitan contraste no textual 3:1 cuando aplica. Comprobar composición efectiva, incluidos alpha, hover, selección y fondos de warning.

El foco de teclado no debe depender exclusivamente de un cambio sutil de color. Ajustar el token compartido y respetar `focus-visible`. Un popover **no modal** no hereda por defecto el contrato de focus trap de un modal; elegir patrón por función y verificar la implementación real.

## Inventario de superficies, sin omisiones por familia

Inventario estático de carpetas en `src/editor/features`. Los conteos de controles de abajo son ocurrencias de tags nativos en TSX por búsqueda de fuente; **no** son número de botones renderizados ni cobertura de prueba. Las listas, componentes reutilizados y condiciones crean más estados.

| Familia | Fuentes que hay que recorrer | Pruebas que deben quedar trazadas |
| --- | --- | --- |
| Shell y Home | `app/TopBar`, `App`, `home/Home`, `commands/CommandPalette` | 960×600 y viewport habitual, título largo, abrir/cerrar rápido, búsqueda/vacío, foco, no mutation desde fondo inert, tráfico nativo. |
| Documentos | `documents/DocumentsMenu`, `NewDocument`, `NewDocumentForm`, `DocumentDialog` | Crear/importar/abrir/renombrar/duplicar/borrar; cancelar inerte; última página/doc; offline; cambio de doc durante espera. |
| Páginas/capas | `layers/PagesPanel`, `LayersPanel`, `LayerSearch`, `LayersTree`, menús/flotantes | Buscar/filtrar/limpiar, teclado árbol, fold conservado, renombrar, DnD, multi-select, slots, bloqueo y visibilidad. |
| Librerías y kits | `libraries/LibrariesPanel`, pickers, `PasteConflictDialog` | Buscar, insertar, usar/actualizar/reconectar/desvincular; conflicto keep/replace/rename; standalone y dependencia; no red inesperada. |
| Inspector básico | `inspector/Inspector`, `PagePanel`, `AppearanceSection`, `TransformRow`, `AutoLayoutSection`, `ConstraintsSection`, `SizeLimitsRow` | X/Y/W/H, min/max, rotación/flip, mixed/hug/fill/inherit, absolute, layout; input vs commit vs Escape y undo. |
| Inspector pintura | `FillSection`, `StrokeSection`, `EffectsSection`, `PaintPopover`, `MaskSection`, `VectorSection` | Capas de relleno, gradiente, imagen, alpha, reordenar, lados, blur/blend; popover anidado; frame estrecho y contenidos largos. |
| Tipografía/iconos | `TextSection`, `FontPicker`, `FontUploadDialog`, grids de iconos | Family/search/peso, offline, fuente propia, tamaño/línea/letter spacing, truncado/link; no perder navegación ni familia. |
| Componentes | `InstanceSection`, `VariantsSection`, `InteractiveStatesSection`, `ComponentPropsSection`, `PropBindingSection`, `SlotSection` | Override, swap, slots, ejes, default, reusable, cambio concurrente y copia; no romper referencias para simplificar UI. |
| Datos | `data/DataSection`, inserción tabla/gráfico, `drawing/PathTextSection` | CSV/JSON malformado, edición tabular grande, selección, errores, confirmación/undo. |
| Código de canvas | `codeLayers/CodeLayerSection`, superficie y runtime client | Editar/previsualizar/guardar/parar, fallo/timeout, documento cambiado, requests tardíos; no ejecutar código dentro del chrome. |
| Responsive | `responsive/ResponsiveSection` | Activar, tablet/móvil, herencia, salir del preview, conflicto; estructura bloqueada como contrato existente. |
| Prototipos | `prototype/PrototypeSection`, player | Crear enlace, elegir destino, desaparecer destino, jugar/volver, foco inicial/restaurado, timer cleanup. |
| Motion | `motion/MotionPanel`, controles y export | Tracks/keyframes, scrub, reproducir/parar, formatos, cancelación, error; ninguna op por frame. |
| Handoff | `handoff/DevPanel`, `CodeConnectSection`, `TokenSyncPanel`, versiones | Metadatos, preview/conflicto de tokens, diff, doc/revisión fijados; no evaluar fuente importada. |
| Código/exportación | `code/CodePanel`, `inspector/ExportSection`, TopBar export | React/HTML/CSS, scope correcto, assets, sitio, warnings, copiar/descargar, error/cancelar sin falsa confirmación. |
| Historial | `history/HistoryDialog`, comparación y pasos | Paginación, guardar, comparar, restaurar con respaldo, error, apertura y retorno de foco. |
| Compartir | `share/ShareDialog`, analíticas y snapshots | Crear/descargar/revocar, consentimientos, estados vacíos, link local honesto y no publicación tácita. |
| Assets | `assets/*Dialog`, `InsertImageMenu`, `VectorizePopover` | Stock/generar/icono/vectorizar/quitar fondo; proveedor ausente, límite, cola, cancelación y revisión fija. |
| Importar web/archivos | `import/WebImportDialog`, input de documentos | Validación URL/archivo, progresos, cancelar, parcial/warnings, foco/error, nunca enviar tokens a otro origen. |
| Registries | `RegistriesDialog`, `RegistrySettings`, `RegistryCatalog`, `RegistryPreview`, `RegistrySubscriptions` | Origen/token, preparar/revisar/confirmar/cancelar, rollback/CAS, cache/offline y token no visible. |
| Colaboración | `collaboration/PeoplePanel`, `CollaborationMenu`, `branches/BranchesDialog` | Presencia/página propia, ramas y revisión completa, permisos y foco. |
| Plugins | `plugins/PluginsPanel` | Instalar, elegir, permiso/hash, aprobar/ejecutar/cancelar/eliminar; error no repite ejecución. |
| Comentarios | `comments/CommentsPanel`, overlay | Responder, resolver/reabrir, ancla huérfana, concurrencia UUID, pan/zoom conserva posición. |
| Presentación | `slides/SlidesPanel`, `PresentMenu`, Presenter/Audience y controles | Reordenar/nota, selección, siguiente/anterior, timer/tour, zoom, láser/ink/foco, fullscreen y ventana de público. |
| Pizarra/overview | `whiteboard/WhiteboardToggle`, `overview/DocumentOverview` | Entrar/salir restaura paneles; dibujo no queda activo accidentalmente; minimapa/acceso por teclado. |
| Chat/equipos | 22 TSX de `agent`, 2 de `teams` | Inventario especializado en `chat-interactions.md`: roles, modelo/esfuerzo, streaming, cola, tool calls, permisos, errores y cancelación. |
| Primitivas compartidas | `ui/fields`, `Popover`, `Tooltip`, `Toast`, `ResizeHandle`, layerStack | Cada consumidor conserva API, semántica y comportamiento; paridad antes de borrar implementación antigua. |

El barrido encontró 31 familias de features. Las de mayor número de ocurrencias interactivas nativas: inspector106, agent91, registries40, slides28, libraries26, canvas25, handoff24, teams24. No usar estos números para afirmar «106 acciones probadas»: hay render condicional y listas.

## Matriz adversarial obligatoria

Cada familia anterior necesita una fila de ejecución con `estado Git/runtime/fixture/tema/viewport/acción/resultado/artefacto`; estado final: PASA, FALLA, NO APLICA o NO VERIFICADO. Nunca dejar celdas en blanco y contarlas como pases.

| Ataque | Invariante | Evidencia que cierra |
| --- | --- | --- |
| Abrir y cerrar 10 veces alternando ratón/Escape | Sin capas fantasma, listeners acumulados, scroll lock residual ni foco body | DOM/layer count y foco después de cada cierre; recording o timings para interrupción. |
| Menú dentro de diálogo dentro de Inicio | Escape cierra solo el nivel activo; fondo no consume tecla | Teclas reales y assert de menú/modal/foco; no `.click()` para fingir Enter. |
| Invocar modal mientras Lápiz, recorte o edición de path está activo | Dibujo detrás no recibe teclas, no se cancela/guarda sin intención | Snapshot de estado y documento antes/después, overlay correcto al volver. |
| Tab/Shift+Tab durante carga, error y disabled | Foco visible, nombre claro, salida alcanzable | Recorrido real, no solo role correcto. |
| Cambiar documento mientras hay request pendiente | Nunca aplicar respuesta al doc nuevo ni perder borrador del viejo | Revisión/ID fijados + respuesta tardía inyectada. |
| Doble clic, Enter sostenido, submit tras timeout | Como máximo una mutación confirmada; UNKNOWN no replay automático | Contador real de solicitudes/ops/commits, no solo estado busy. |
| Cerrar durante guardar/compilar/exportar | Contrato de cancelación explícito; cleanup y cola liberados | Estado servidor/editor, DOM materializado, workers/procesos y listeners liberados. |
| Texto muy largo y 200% zoom de UI | Acciones accesibles, sin superposición, foco no tapado | Bounds/hit tests de todos los controles, captura y teclado. |
| Ventana mínima y panel min/max | Popovers dentro del viewport; scroll descubierto; tamaño persistido | Geometría y hit testing de esquinas, resize cancel/lost capture. |
| Claro/oscuro y colores alfa | Jerarquía legible, errores no solo color, contraste real | Muestra computada sobre fondo efectivo y ratio documentado. |
| Reduced motion SO y explícito | Ningún movimiento espacial no esencial; estado final idéntico | Medición de animaciones activas durante operación y snapshots de estado. |
| Conexión cae al iniciar/terminar | Borrador/selección conservados, estado veraz, acción de recuperación | Fallo de red controlado, reconexión y ausencia de replay. |
| Conversación/árbol grande y agente escribiendo | Teclear y mover canvas no bloquean por trabajo ajeno | Perfil por etapa, long tasks, distribución de latencia y tamaño/fixture registrados. |

## Jerarquía y comportamiento propuestos

- Header: navegación/documento primero; herramientas y acciones de entrega en grupos estables. Acciones de baja frecuencia en menú con nombre, sin retirarlas. No centrar matemáticamente un grupo si eso comprime el título o crea solapamientos.
- Canvas: superficie tranquila y controles persistentes, sin animaciones por fotograma sobre nodos. El feedback de selección tiene prioridad sobre decoración. Zoom muestra valor y acceso a ajustar/selección/100%; alternativa de teclado y puntero.
- Inspector: identidad y propiedades esenciales antes de código/responsive/exportación. Agrupar según objeto/operación, no según sprint que añadió la función. Estados mixtos/heredados no se representan como vacío ambiguo.
- Settings: navegación por tema y búsqueda si el inventario lo justifica. Distinguir preferencia inmediata, borrador con guardar y credencial guardada. No añadir una barra Save que no haga nada.
- Diálogo: título específico, alcance del objeto visible, contenido desplazable con acciones accesibles; destructive destaca consecuencia real y objeto estable, Cancel por defecto cuando corresponda.
- Feedback: `aria-busy` y estado textual; la animación no es un temporizador de éxito. Toast informa y puede deshacer donde hay contrato real; errores locales pertenecen a su campo/acción.

## Sistema de especialistas: endurecimiento recomendado

Los perfiles existentes en `.claude/agents` ya cubren dirección, UX, UI, motion, accesibilidad, QA, rendimiento y crítica. Sus instrucciones actuales describen actividades, pero no asignan casos de ruptura ni exigen una contabilidad completa de acciones. Mejor ampliarlos que crear once nombres duplicados.

### Contrato compartido nuevo

Cada especialista recibe una familia, la matriz de acciones, baseline, presupuesto, archivos que puede tocar y riesgos conocidos. Devuelve hallazgos con severidad, escenario, prueba, artefacto, causa, arreglo mínimo y criterio de cierre. Su trabajo no está completo si solo enumera recomendaciones. La revisión independiente es read-only y no certifica su propia implementación.

### Responsabilidades adversariales

- **Crítico de producto:** intenta encontrar acciones escondidas, rutas sin salida, confusión entre guardar/ejecutar/publicar y feedback falso. Debe recorrer entradas alternativas y volver sin pérdida.
- **Crítico de interacción:** cambia método de entrada en mitad del gesto, abre overlays anidados, cambia documento/página y pulsa Escape/Enter rápido. Busca carreras y foco perdido.
- **Accesibilidad:** teclado completo, rotor/lector cuando disponible, estados anunciados y contraste compuesto. No llamar a axe/árbol AX «VoiceOver aprobado».
- **Motion:** interrumpe/reversa entradas y salidas, activa reduced motion en vivo, exige mismo estado final. Rechaza loops decorativos y delay de input.
- **Rendimiento:** exige perfil medido y distribución de latencia; separa dev/prod/Electron y coste de observación. No «memoizar todo» ni eliminar funcionalidad para bajar métricas.
- **Anti-slop:** cada contenedor, borde, radio, color y animación debe tener función. Señala dónde una demo Arc ha sustituido contenido real o introducido UI de dashboard en un editor.
- **Regresión:** matriza todas las acciones de la familia y sus vecinos; fija fixture/tema/viewport, mide datos/ops y captura. No regenera baseline para borrar un fallo.
- **Custodio Arc:** verifica fuente autenticada, dependencias, licencia, token de tema/motion, localización y paridad; prohíbe mezclar demo/API falsa con contratos Jav.

### Puertas de aceptación

P0/P1: pérdida de datos, credencial expuesta, acción sin autorización, canvas inutilizable o bloqueo sin recuperación. P2: camino inaccesible, foco/teclado roto, feedback incorrecto o degradación medible relevante. P3: inconsistencia localizada sin bloquear tarea. Cierre requiere cero P0/P1/P2 sin resolver en el alcance ejecutado; lo no ejecutado permanece NO VERIFICADO con motivo y siguiente comprobación. Una certificación «toda la app» exige completar el inventario, no elegir capturas convenientes.

## Fuentes y límites

- https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
- https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html
- https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html
- https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/
- https://www.w3.org/WAI/ARIA/apg/patterns/tabs/
- https://developer.apple.com/design/human-interface-guidelines/motion.md
- https://web.dev/articles/avoid-large-complex-layouts-and-layout-thrashing
- https://uiarc.dev/r/skills/arc/accessibility.md
- https://uiarc.dev/r/skills/arc/motion.md

Consultadas en vivo. La investigación no midió latency/FPS ni probó VoiceOver. El inventario es estático; los hallazgos de ejecución corresponden a los responsables de rendimiento/chat y a la posterior pasada de QA.
