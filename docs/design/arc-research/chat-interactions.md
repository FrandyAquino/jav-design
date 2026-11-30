# Investigación del chat, streaming y controles de agentes

Fecha: 2026-11-28. Las secciones de investigación registran el estado previo a implementación. El cierre al final documenta los cambios y su evidencia posterior. Se conservaron el refactor anterior, la configuración privada, los documentos reales y los proveedores.

## Alcance y método

Se inspeccionaron AgentChat, Conversation, Messages/MessageText, Composer/useComposerSend, ajustes de modelo/esfuerzo/permisos, roles, bandejas, cola, conversaciones, planes, checkpoints, grupos, variantes, skills, proveedores API y publicación incremental. Se leyó la evidencia de rendimiento previa y su harness, sin reutilizar sus números como medición actual.

Se ejecutaron 142 pruebas existentes de `tests/editor/features/agent/*.test.ts`: todas pasan. Se midió una ejecución del benchmark de chat sobre el build congelado `.factory/arc-research/baseline-dist`; después se ejecutó un probe determinista en una instancia aislada. Los mensajes de agentes fueron sintéticos y todos los envíos `agent:*` capaces de lanzar/modificar agentes se interceptaron. No se enviaron prompts a proveedores.

La cobertura de lectura no equivale a haber pulsado cada combinación en la app nativa. La matriz siguiente distingue contratos existentes, defectos reproducidos y aceptaciones que la implementación deberá ejecutar.

## Hallazgos reproducidos

### CHAT-01 · P1 · Un rechazo pierde el mensaje al salir del panel

Secuencia: escribir → Enviar → pestaña Diseño → pestaña Agente → recibir `agent:error` con el mismo ref.

Resultado observado: el borrador esperado era `Mensaje que debe recuperarse tras rechazo`; el borrador real queda vacío. No hubo error JavaScript ni ejecución de proveedor.

Cadena causal: `useComposerSend` conserva un único `pending` en un ref del componente; `submit` vacía la bandeja y el texto antes del recibo; desmontar el chat ejecuta `settle()` y elimina la retención del envío. Al volver, la nueva instancia no conoce el ref rechazado. El error correcto llega, pero no existe propietario capaz de recuperar texto/skill/adjuntos. Fuente: `useComposerSend.ts:104–150`, `:191–226`, y montaje condicional de AgentChat en Inspector.

Riesgos relacionados confirmados en código, aún no ejecutados en el probe:

- El temporizador de 20 segundos también llama a `settle()` sin un recibo: silencio o desconexión se interpretan como aceptación.
- `hold()` libera el pendiente anterior; dos envíos sin recibo pueden perder la recuperación del primero.
- Ante rechazo, si la persona ya escribió otro texto, se conserva ese nuevo borrador pero el mensaje rechazado no se ofrece en otro lugar.

Corrección propuesta: trasladar propiedad de entregas a un servicio/store del editor por `ref` y bandeja, independiente del montaje del compositor. Confirmar solo por recibo. Rechazo conocido → recuperación visible sin sobreescribir texto nuevo; plazo/conexión perdida → estado «sin confirmación» que conserva datos y no repite automáticamente. Liberar object URLs solo cuando su entrega o recuperación tenga propietario conocido. No hace falta rediseñar los permisos ni el proveedor para reparar esto.

Regresión necesaria en `scripts/check-chat-send-perf.ts`: salir a Diseño/Actividad/Equipo antes del recibo, cerrar/reabrir panel, error/ack tardío, dos refs intercalados, borrador nuevo durante rechazo, timeout y reconexión. Las 15 aceptaciones anteriores cubren cambio de conversación dentro del chat, no su desmontaje.

### CHAT-02 · P2 · El streaming no sigue la respuesta visible

Secuencia: conversación en ejecución, scroller al final; el servidor amplía el texto del mismo mensaje de asistente sin crear otro item ni cambiar status.

Medición: antes `scrollTop=1184`, `scrollHeight=1741`, `clientHeight=557`, gap=0. Después de añadir 50 fragmentos y esperar 800 ms: `scrollTop=1184`, `scrollHeight=3056`, `clientHeight=557`, gap=1315 px.

Cadena causal: `Conversation.tsx:50–57` observa id, cantidad de items, último status y status del hilo, pero no cambios de altura del contenido. El texto crece y el efecto no vuelve a ejecutarse. Tampoco hay ResizeObserver sobre el contenido. Puede parecer que el agente dejó de responder aunque siga llegando texto fuera de vista.

Corrección propuesta: observación del tamaño del contenido con una única actualización de scroll por frame cuando se está siguiendo el final. Durante streaming, seguimiento directo, no iniciar un scroll suave completo por token. La acción explícita «Ir al final» puede animarse; wheel/touch/teclas de navegación deben interrumpirla y conservar la posición humana. Reduced motion elimina el movimiento suave. El mismo mecanismo debe cubrir imágenes que terminan de cargar y grupos de herramientas que cambian de tamaño.

Regresión: crecimiento del mismo item manteniendo count/status, imagen con carga tardía, usuario a mitad del historial, ráfagas de tokens, cambio de hilo, cerrar/reabrir y reduced motion. La actual prueba `agent-markdown-away` no sustituye estos casos.

### CHAT-03 · P2 · Quitar de la cola duplica texto antes de confirmarse

Secuencia: cola pausada con un mensaje; activar «Quitar de la cola» dos veces antes de recibir el hilo autoritativo actualizado.

Resultado observado: se emiten dos comandos remove, la fila sigue visible y el borrador se convierte en `Pendiente de la cola\n\nPendiente de la cola`.

Cadena causal: `QueueList` espera snapshot para retirar la fila, pero `useComposerSend.ts:233–237` agrega texto inmediatamente en cada clic; `queueAction` no ofrece ref ni resultado (`net.ts:924–928`). No hay estado pendiente por queueId ni protección contra doble activación.

Corrección propuesta: operación pendiente por hilo/queueId, botón inerte mientras espera, recuperación una sola vez tras retirada autoritativa. Un rechazo deja la fila y conserva su información. Para distinguir cancelación, timeout y retirada de otra ventana sin ambigüedad, preferir recibo correlacionado; si no se cambia protocolo, documentar y probar el límite del reconocimiento por snapshot. Nunca repetir remove/now/resume automáticamente.

Riesgo adicional de fuente: `takeBack()` solo conserva texto y skill; no devuelve las imágenes de un mensaje de cola para reescribirlo. La aceptación debe incluir sus adjuntos y no prometer recuperación completa si se pierden.

## Accesibilidad y claridad: defectos de estructura y decisiones pendientes

1. **Estados del agente sin anuncio.** El probe no encontró `role=log`; las regiones live existentes estaban vacías mientras se ampliaba la respuesta. `Working` y errores de `Message` son divs sin status/alert. No concluir incumplimiento de todo WCAG solo por falta de `log`, pero sí falta una política de anuncios de esperando/ejecutando/finalizado/error. Incorporar estado polite conciso y estable; evitar anunciar el temporizador cada segundo o cada token. Verificar con VoiceOver además del DOM.
2. **Modelo y esfuerzo poco visibles.** En el ancho habitual de inspector, el esfuerzo se oculta y el rol puede quedar reducido a un punto de color. Los nombres accesibles existen, pero el valor operativo exige hover/abrir menú. Mostrar el esfuerzo seleccionado y distinguir claramente «próximo mensaje» de los ajustes del turno que ya corre.
3. **Preferencia global frente a hilo.** `Composer.tsx:56–60` usa proveedor del hilo, pero modelo/esfuerzo de prefs globales; no usa `thread.settings/model`. Esto es una decisión actual, no un bug que se deba invertir silenciosamente. Definir explícitamente si los ajustes se recuerdan por conversación o por proveedor; mostrar la semántica en la UI antes de cambiarla. Nunca alterar el turno en curso al cambiar solo el selector.
4. **Selector sobrecargado.** El mismo popup mezcla catálogo de modelos, esfuerzo, presupuesto, nombres propios y administración de API. Separar selección frecuente de configuración rara; el selector de modelo debe permitir búsqueda y agrupación por proveedor, con bloqueos explicados. Los campos largos pertenecen a un formulario/dialog y no a un menú de opciones.
5. **Borrado de conversación cronometrado.** `ThreadMenu.tsx:14–17` retira la confirmación a los tres segundos. Cambiar a confirmación estable con cancelar/Escape y foco predecible. Hay que probar conversación activa/running sin borrar datos reales durante la auditoría.
6. **Feedback de controles inconsistente.** Equipo usa `hover:bg-hover`, sin token `hover` en el sistema actual; modelos/permisos usan pills, actividad botones cuadrados, plan tarjetas resaltadas y tool groups tarjetas dentro de conversación. Unificar estados y composición antes de adornar.
7. **Ayuda sobre esfuerzo demasiado absoluta.** «Más esfuerzo: más calidad, más lento» promete mejora de calidad que no siempre ocurre. Proponer copy factual: mayor presupuesto de razonamiento y posible aumento de espera, sin garantía de calidad.
8. **Campos con bindings medidos en cada render.** `useModelFit` ejecuta lecturas de layout en cada render y observa todos los hijos de la fila. La suscripción del compositor a todo `doc` provoca renders durante diseño. Son candidatos a perf, pero no se atribuye la lentitud a ellos sin perfil diferencial. Mantener el selector medido o sustituirlo por layout simple solo con prueba de todos los nombres largos y anchos.

## Medición actual y límites

Comando: `npx tsx scripts/benchmark-chat-streaming.ts --dist .factory/arc-research/baseline-dist --items 400 --events 60 --nodes 1000 --runs 1 --out .factory/arc-research/chat/baseline.json`.

Chrome headless 158; seis conversaciones de 400 items cada una, 1000 nodos en canvas, textos repetidos ocho veces, 60 updates por caso. Snapshots completos sintéticos se inyectan al receptor WS. No se mide tiempo del modelo ni publicación/red del servidor.

| Caso | CPU tarea | CPU script | Layout | Evidencia adicional |
| --- | ---: | ---: | ---: | --- |
| Hilo de fondo | 198.4 ms | 156.6 ms | 0 ms | 0 mutaciones del historial visible |
| Streaming visible | 517.1 ms | 171.7 ms | 32.3 ms | 60 mutaciones; 10209 elementos DOM del historial |
| Seis hilos | 251.1 ms | 102.4 ms | 5.7 ms | 10 mutaciones del historial visible |
| 60 entradas sobre prompt de 12170 caracteres | 442.0 ms | no separada | 86.1 ms | 0 lecturas JS de scrollHeight; altura 200 px |
| Streaming y 10 ediciones | 558.8 ms | no separada | 14.1 ms | RPC frío 64.4 ms; siguientes 3.7–11.2 ms |

La latencia por entrada ronda 16.6 ms porque el harness mide hasta el siguiente requestAnimationFrame; está acotada por vsync, no demuestra INP real de 16.6 ms. Es una sola muestra, no p95 estadístico. La carga no reprodujo la lentitud extrema percibida. Sí reprodujo pérdida de borrador, mala continuidad visual del streaming y duplicación de recuperación de cola.

Para ampliar rendimiento: repetir tres muestras serializadas; separar build producción de Vite/StrictMode; contar DOM y perf en 400/1500/3000 items; perfil durante streaming largo y edición real de documento grande. No introducir virtualización destructiva que rompa búsqueda, selección/copia o acceso al historial. Considerar contención visual o render diferido solo tras perfil y conservando el texto autoritativo.

## Inventario de controles y aceptación

Cada fila exige hover/focus/pressed/disabled cuando aplique, 320/340/680 px de panel, temas claro/oscuro, texto largo, teclado, reduced motion, desconexión y cambio de documento. Los nombres citados son los actuales; reorganizarlos no autoriza eliminar su función.

| Área | Acciones/estados que deben conservarse | Fuente y evidencia existente | Aceptación adicional |
| --- | --- | --- | --- |
| Cabecera | Cambiar conversación, nueva, Equipo, actividad, volver al chat, campana, uso/contexto | AgentChat, ThreadMenu, ContextMeter; notifyModel/contextMeterModel tests | Navegación consistente; no reset de borradores; estados activos visibles |
| Conversaciones | Lista ordenada, hilo activo, trabajando, grupo/juez, borrar/confirmar | ThreadMenu; UI agent-thread/group-threads | Confirmación sin plazo; retorno de foco; no reorder bajo puntero al streaming |
| Uso | Contexto aproximado, total tokens, entrada/caché/salida, coste/no informado, nueva conversación | ContextMeter + model tests | Diferenciar sin datos de cero; no afirmar coste Codex |
| Vacío | Ideas, contexto selección/página, subir/capturar, rol crítico, proveedor ausente | EmptyChat; emptyChatModel tests; agent-empty-* | Ideas añaden sin pisar texto; funciones presentes a 320 px |
| Composer | Texto, autoheight, Enter, Shift+Enter, IME, Cmd/Ctrl+Enter, Shift+Tab plan | Composer; queueModel/slashModel tests | Entrada urgente durante streaming; nunca enviar composición parcial; documentar atajo plan |
| Envío | Preparar captura, enviando, confirmado, rechazo, sin confirmación, reintento explícito | useComposerSend; check-chat-send-perf | CHAT-01 + multi-ref, timeout, cierre/remontaje y draft concurrente |
| Contexto | Selección como contexto, captura automática, captura manual, chip de selección | ComposerPlusMenu/prefs tests | Destino/documento fijado durante captura; no transmitir selección de otra ventana |
| Adjuntos | Upload/drop/paste, 6 imágenes, subiendo, error, quitar, preview, badges | ChatAttachments/ImageGallery; agent-attachments-* | Rechazo/unmount recuperan mismos IDs; quitar cola conserva adjuntos |
| Galería | Anterior/siguiente, cerrar/Escape, quitar, colocar en canvas, límites/error | ImageGallery | Foco, bloqueo de fondo, imagen rota y extremo de lista |
| Skills | Abrir `/`, filtrar, cargar/error/offline, teclas, elegir, quitar chip, abrir carpeta | SlashMenu/useSlashMenu; slashModel tests | Popup accesible sin robar texto; Escape un nivel; texto/skill por bandeja |
| Modelo | Proveedor disponible/ausente, modelo activo, proveedor fijo de conversación, API sin clave | ModelPicker; modelLabel tests; agent-model-* | Búsqueda, etiquetas legibles; nunca modificar turno en curso |
| Esfuerzo | Auto y niveles del proveedor; fila segmentada/lista; valor elegido | EffortControl | Valor visible en composer y próximo turno; flechas no confirman accidentalmente |
| Rol | Diseñar/Revisar, crítica automática ±rondas y límites | ModePicker; roles/modes tests | Rol más texto, no solo color; restricciones del crítico preservadas |
| Permisos | Solo lectura/Diseño/Completo, imágenes opcionales, crítico y plan incompatibles | PermissionsPicker; modes tests | Descripción exacta de capacidades; nunca ampliar por cambio visual |
| Plan | Alternar, pendiente, comentario, aprobar, descartar | PlanToggle/PlanCard | Pending/ack/error/doble click; no perder comentario al actualizar otro item |
| Presupuesto/nombres | Gasto válido o sin límite, nombres parseados/ignorados | BudgetField/AgentNamesField | Sacarlos de selección frecuente; confirmar al blur/Enter sin guardar cada carácter inválido |
| Proveedores API | Lista, crear/editar, tipo, URL, modelo, ventana contexto, clave, guardar/cancelar | ApiProvidersDialog/state; apiProvidersModel tests; s7-api-* | Secreto password, no devolución, destino explícito, guardado sin duplicación, error conserva borrador |
| Proveedores API destructivo | Quitar clave, eliminar perfil, confirmar/cancelar | ProfileRow + API store | Confirmación estable; no permisos nuevos ni secreto en error/log |
| Ejecución | Working/rol/elapsed, herramientas, done/error, seguir texto | Messages + elapsed tests | Anuncio de estado sin timer/token spam; CHAT-02 |
| Mensajes | Usuario, asistente, crítico estructurado, status/error, markdown, listas/código, chips de capa | Messages/MessageText/markdown tests | Lectura/copia completa; errores con contexto; no animar texto viejo al remontar |
| Herramientas | Pasos colapsados, ver todo/plegar, errores siempre visibles, seleccionar capa | ToolGroup/ToolRow | Resize no rompe scroll; estados anunciados; grupos estables durante tokens |
| Scroll | Seguir final, alejarse, nuevos mensajes, ir al final, Ctrl/Cmd+A | Conversation; agent-markdown-away | Misma respuesta creciente, imágenes tardías, interrupción de autoscroll y copiar texto sin saltos |
| Cola | En cola/pausa, quitar para editar, enviar ya, reanudar, límite, stopping/offline | QueueList/queueModel tests | CHAT-03, ack por operación, doble clic, imágenes, reconexión |
| Detener | Stop individual, stopping, detener todos | Composer/GroupBar; server queue tests | Estado pendiente visible, no doble comando, sin replay de interrumpir |
| Checkpoints | Capas cambiadas, deshacer encargo, conflictos, seleccionar conflictos, rehacer | CheckpointBar/model tests | Estado por id/documento, una mutación, no pisar intervención humana |
| Grupo | Agentes 1–6, modo/copias/secciones, objetivo/zonas, filas/nombres/modelos | MultiLaunch/useGroupLaunch/model tests | Mantener borrador al cambiar pestaña/vista; validación inline; teclas y enfoque de fila |
| Variantes | Eje/brief por copia, juez, puntuar, elegir, archivar/borrar otras, seguir iterando | GroupActions/VariantPicker/pickFlow; variants tests | Revisión explícita y guardas fuente; ningún atajo visual salta aprobación |
| Equipo coordinado | Launch, estado, tareas, mensajes, revisión, stop/resume/revert/archive | TeamStatus (antes TeamPanel) y spec062 (área enlazada, no auditada en profundidad aquí) | Matriz independiente necesaria; no contar este inventario como aceptación de teams |
| Actividad | Registro documento, firmas/tiempos, selección/revelado | ActivityList | Actualizaciones de fondo sin repintar todo; no confundir actividad con conversación |

## Reutilización de Arc para este dominio

La selección final de componentes requiere el catálogo/source real que investiga el coordinador. No instalar a ciegas un bloque de chat completo que reemplace el protocolo y borre permisos o cola.

- Adaptar primitivas de botón, tooltip, menús, combobox, segmentado, dialog y textarea. Mantener callbacks/guardas/modelos puros actuales.
- Composición de chat: header corto, conversación editorial, herramientas progresivas, composer estable y ajustes explícitos. El bloque visual no debe ser dueño de la ejecución del agente.
- Separar selector de modelo con búsqueda de formulario de proveedor/presupuesto/nombres.
- Estado envío/ejecución mediante componentes pequeños con identidad estable; jamás animar a nivel del árbol de mensajes completo por token.
- El refactor de diseño y el arreglo de recibos son cambios distintos, con criterios y pruebas propios. Un bloque elegante no corrige una entrega perdida.

## Fuentes primarias consultadas

- [WAI APG: Combobox](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/): selección exploratoria, valor/foco y Escape predecibles. Aplicar al selector de modelo buscable, no simularlo con menús de campos mixtos.
- [WAI APG: Menu button](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/): Enter/Espacio abren y entran a opciones; nombres, expanded y haspopup deben corresponder al widget real.
- [WAI APG: Dialog modal](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/): foco inicial/retorno, Tab confinado e inercia real del fondo. `aria-modal` por sí solo no protege la interacción.
- [WAI APG: Toolbar](https://www.w3.org/WAI/ARIA/apg/patterns/toolbar/): agrupación de controles con un tab stop y flechas cuando corresponda; no capturar las flechas necesarias para editar texto.
- [WCAG 2.2: Status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html): espera, resultados y errores deben poder anunciarse sin mover foco. El chat necesita una política explícita de anuncios discretos.
- [MDN: log role](https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Roles/log_role): historial secuencial con nombre accesible y anuncios polite; adaptar con cautela a texto que se modifica durante streaming.
- [WCAG 2.2: Target size minimum](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html): objetivos de 24×24 CSS px o separación/equivalencia aplicable. La densidad desktop no justifica acciones imposibles de pulsar.
- [WCAG 2.2: Timing adjustable](https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html): no imponer una ventana breve de confirmación que excluya a quien necesita más tiempo.
- [React: useDeferredValue](https://react.dev/reference/react/useDeferredValue): permite render secundario interrumpible; no reduce por sí solo peticiones ni elimina coste de DOM. Usar solamente tras medir y nunca para retrasar controles críticos o confirmaciones.

## Paquete de evidencia

- `.factory/arc-research/chat/baseline.json` / `baseline.log`: métricas completas y runtime.
- `.factory/arc-research/chat/probe.ts` / `probe.json`: reproducción actual de CHAT-01/02/03 y regiones live.
- `.factory/arc-research/chat/unit-baseline.log`: 142 pruebas, 0 fallos/omitidas.

No se acredita ejecución de proveedor real, tiempo de generación del modelo, VoiceOver completo, native Electron ni rendimiento con todos los documentos. Esas afirmaciones requieren sus propios ensayos. El probe tuvo dos errores de montaje antes de la ejecución válida (documento blank sin raíz requerido por el harness, y escape de un literal de salto de línea); ambos se corrigieron en el artefacto aislado. Los tres resultados anteriores proceden de la ejecución final válida, sin errores JS.

## Implementación y cierre verificado

Se reutilizan los módulos CSS de los bloques reales Arc `ai-chat` y `ai-composer`, y su componente Button. El chat mantiene estado, protocolo, permisos y respuestas de Jav; no se importa el responder simulado de los ejemplos Arc. `agentChat.css` limita las adaptaciones al panel. El modelo tiene búsqueda por proveedor/modelo y controles separados de esfuerzo; Diseñar/Revisar permanece legible a 320 px. Presupuesto, nombres y configuración API se agrupan en ajustes avanzados. Las selecciones afectan al próximo mensaje.

| Cambio | Evidencia posterior |
| --- | --- |
| CHAT-01: ledger por ref fuera del componente, recuperación de texto/skill/adjuntos, rechazo separado de estado desconocido | Rechazo tras Diseño→Agente recupera el texto exacto; rechazo con borrador nuevo lo conserva y ofrece añadir el anterior una sola vez |
| Silencio del servidor | Timeout real de 20 s muestra estado desconocido, conserva la recuperación y no reenvía; un recibo tardío resuelve el envío |
| CHAT-02: ResizeObserver del contenido/scroller y un RAF de seguimiento | El mismo mensaje crece manteniendo gap=0; sin recrear la conversación por token |
| CHAT-03: `agent:queue-result` opcional compatible con clientes anteriores, operación única por hilo | Dos activaciones emiten un remove; no hay texto antes del recibo; después se recuperan texto, skill e imagen PNG32×24 real |
| Recibos de cola | Tests: el ack espera la promesa del runner; error de validación y error del runner responden con ref y sin éxito |
| Preparación asíncrona de grupos | Reproducción del antiguo orden de operaciones con el store real guardada en `launch-race-before.json`; snapshot explícito de bandeja y revalidación conservan la bandeja nueva en tests con promesa retrasada |
| Navegación y recibos tardíos | Contexto doc/hilo/generación capturado antes del await; nueva intención «Nueva conversación» conserva su borrador aunque llegue `agent:started` del envío anterior |
| Galería y proveedores API | Migrados a EditorDialog compartido; Escape, salida y retorno a miniatura/selector comprobados en Chrome aislado. API se desmonta al completar salida y no conserva el formulario secreto oculto |
| Accesibilidad del streaming | Log nombrado sin live por token, región polite breve de ejecución; modelo combobox/listbox y esfuerzo con texto explícito |
| Confirmación de borrar conversación | Se elimina el vencimiento de 3 s; Cancelar/Borrar son explícitos y abrir el menú reinicia la confirmación |

Verificación final acotada:

- `npx tsx --test tests/editor/features/agent/*.test.ts tests/editor/services/attachments.test.ts tests/editor/lib/agentReplyFocus.test.ts tests/server/editor/messages.test.ts`: **179/179**, sin omitidas.
- `npm run typecheck`: pasa; ver `.factory/arc-research/chat/typecheck.log`.
- Build privado en `.factory/arc-research/chat/delivery-dist`; no reemplaza el bundle compartido.
- `npx tsx scripts/check-arc-chat.ts --dist .factory/arc-research/chat/delivery-dist`: pasa con **0 errores JS**. Resultados en `verification.json`; capturas `arc-chat-320.png`, `arc-model-menu.png`, `arc-image-gallery.png`, `arc-api-providers.png`.
- Captura a320 inspeccionada: modelo GPT-6.1 Sol, esfuerzo Muy alto y rol Diseñar visibles, sin overflow del composer.

Límites de `check-arc-chat`: mensajes/recibos de proveedor sintéticos e interceptados; el ensayo real adicional se describe abajo. La preparación retrasada de grupos está acreditada por store/tests, no por una sesión visual retrasando materialización DOM. No se ejecutó VoiceOver ni una matriz nativa/completa de todas las combinaciones. La cola conserva una operación de resultado desconocido hasta revisión explícita; nunca se reproduce automáticamente. La cobertura anterior no equivale a afirmar que cada acción del inventario fue aceptada visualmente. No se atribuye reducción global de latencia a estos cambios sin otro benchmark comparable.

### Conversación real acotada con Codex

`npx tsx scripts/check-arc-chat-live.ts --live --dist .factory/arc-research/chat/perf-after-final-dist` pasó con el Codex instalado y la autenticación existente. Usa documentos, servidor y Chrome aislados; el permiso de Jav es Solo lectura, sin exportación ni imágenes remotas. Se eligió Medio en el control de esfuerzo antes de enviar. El modelo enviado es `defaultSettings('codex').model === ''`, que delega al defecto local de Codex; el recibo no identifica el modelo resuelto y no se le atribuye un nombre.

Prompt único: «Responde una frase breve en español confirmando que puedes responder. No uses herramientas, no leas archivos, no tomes ni envíes capturas y no modifiques el documento.» Respuesta real: «Sí, puedo responderte desde el chat.» Se observaron `agent:started`, `agent:thread-delta` y estado final `idle`, con `settings.effort=medium` y `permissions.level=read`. Duración de esta única conversación: 8963 ms; no representa un percentil ni una promesa de rendimiento del proveedor.

No hubo items de herramientas ni adjuntos; el documento `.jav` aislado permaneció idéntico byte a byte y el renderer no registró errores. Evidencia: `.factory/arc-research/chat/live-codex.json` y `live-codex.log`. Esta aceptación acredita un ciclo real de mensaje; no acredita grupos, cola, interrupción, proveedores API, capacidad de editar diseños ni todo el catálogo de modelos.

### Comparación posterior de CPU, tres muestras por build

Se congeló el build integrado final en `.factory/arc-research/chat/perf-after-final-dist`. Se comparó con `.factory/arc-research/baseline-dist` en orden **AB / BA / AB**, seis sesiones secuenciales, sin builds ni otros ensayos del equipo durante la medición. Ambas variantes recibieron la misma carga: seis hilos de 400 items, 8 repeticiones de texto, 60 eventos por caso, 1000 nodos de trabajo más las 199 raíces de selección del fixture. Chrome158/macOS arm64, viewport1440×813. Solo se adaptó la activación inicial de Tabs a eventos reales de puntero en ambos builds, fuera de los intervalos medidos.

Mediana de CPU TaskDuration, en milisegundos por caso completo:

| Caso | Antes | Después | Cambio |
| --- | ---: | ---: | ---: |
| Mensajes de hilos de fondo | 134.04 | 154.07 | +14.95% |
| Streaming visible | 483.81 | 445.81 | −7.85% |
| Seis agentes alternados | 283.42 | 258.18 | −8.91% |
| Escribir prompt de 12170 caracteres | 460.07 | 393.13 | −14.55% |
| Streaming + 10 ediciones RPC aisladas | 609.49 | 568.31 | −6.76% |

El caso de fondo **aumentó** 20.03 ms por 60 eventos en la mediana (0.334 ms/evento). Sus muestras posteriores, 123.89–184.39 ms, se solapan con las anteriores, 127.73–134.88 ms. Ambos builds conservaron layout 0 ms y 0 mutaciones del historial en ese caso. La dispersión y tres muestras no permiten establecer una regresión uniforme ni descartarla; se conserva el aumento observado en el informe. No se justifica una reescritura especulativa ni afirmar que todas las acciones mejoraron.

Los cuatro casos restantes bajaron en la mediana de esta carga; no se presenta este ensayo sintético como latencia de servidor/proveedor, p95 poblacional o prueba de que la aplicación completa sea más rápida. Historial, borrador, cola, estado y presencia pasaron las aceptaciones en las seis ejecuciones. Raw por orden: `paired-1-A.json`, `paired-2-B.json`, `paired-3-B.json`, `paired-4-A.json`, `paired-5-A.json`, `paired-6-B.json`; resumen, runtimes y hashes de index.html en `.factory/arc-research/chat/paired-summary.json`. El orquestador aislado se conserva en `compare-streaming.mjs` de esa carpeta.

### Capturas registradas de modelo, esfuerzo y API

Se migraron los helpers de `agent-model-menu`, `agent-model-effort`, `agent-model-keyboard`, la entrada API de Sprint7 y el selector del brief de deck a `data-jav-model-trigger`, el menú avanzado y el combobox actual. Se añadieron comprobaciones explícitas de existencia, selección y foco; las capturas históricas abrían el menú, pero sus descripciones y selectores secundarios estaban desactualizados. El primer ensayo expuso dos problemas del harness: intentar pulsar antes de cargar el Composer diferido y enviar Enter por CDP sin el carácter `\r`. Se corrigieron las esperas y el gesto; no se cambió el renderer por esos fallos.

Los cinco estados `agent-model-menu,agent-model-effort,agent-model-keyboard,s7-api-open,present-deck-brief` pasan sobre el `dist` final con 0 errores JavaScript y 0 comprobaciones fallidas. Capturas inspeccionadas en `.factory/arc-research/chat/model-acceptance-final/`: búsqueda enfocada con navegación por flechas sin selección accidental, esfuerzo Alto independiente y persistente, API con retorno de foco y brief que conserva el modelo sin enviar.
