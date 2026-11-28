# Matriz de aceptación adversarial · Arc y Jav Design

Esta matriz combina comprobaciones ejecutadas y pendientes. Los recibos enlazados acreditan únicamente sus casos, no todas las acciones de una familia. Actualización: 2026-11-28; véase [entrega](delivery.md). Los escenarios citados existen en `scripts/ui-shots.ts` o sus módulos; una etiqueta histórica no garantiza que todos sus selectores sigan vigentes después de una migración.

## Estados y unidad de cobertura

Una celda es una acción con entrada, estado inicial y resultado esperado, bajo un runtime/fixture concreto. PASA exige ejecución y artefacto; FALLA exige escenario reproducible; NO VERIFICADO exige motivo/próximo paso; NO APLICA exige justificación. Toda celda empieza **NO VERIFICADO**. «Compila» no cambia el estado de un flujo visual.

Por fila registrar: HEAD/diff, build, fecha, runtime/versiones, viewport/DPR, tema, movimiento, fixture, comando, resultado, hallazgos y retest. Si la fuente cambia, los pases anteriores son evidencia histórica hasta repetir los casos afectados.

Rutas abreviadas de evidencia bajo `.factory/arc-research/`, salvo indicación distinta. Manifiesto de fuente en `final/source-manifest.json`.

## Puertas transversales

| Gate | Comando o ensayo | Criterio | Estado final |
| --- | --- | --- | --- |
| G01 Tipos | `npm run typecheck` | Sin errores sobre el árbol final | PASA · `final/typecheck.log` |
| G02 Suite | `npm test` | Resultados exactos; cada fallo clasificado, sin omisiones tácitas | PASA · 4353/4353, sin omitidas · `final/tests.log` |
| G03 Arquitectura | `npx tsx --test tests/architecture.test.ts` | Sin relajar fronteras ni imports prohibidos | PASA · incluida en suite completa |
| G04 Bundle | `npx tsx scripts/check-bundle.ts --json` | Cap existente intacto; fuente/helper duplicados y demos fuera del entry | PASA · 565658/675840 bytes gzip · `final-bundle.json` |
| G05 Build servido | `npm run build` | Reconstrucción explícita del árbol que se va a inspeccionar | PASA · `final/build.log` y manifiesto fuente |
| G06 Shell nuevo | comando A | Geometría, tabs, menús, Home, temas, reduced motion, commit/undo/cámara | PASA acotado · 6 estados `ui-refactor-*` en `acceptance-core` |
| G07 Diálogos comunes | comando B | Escape, foco, no escritura al cancelar, persistencia y errores | PASA acotado · 16 estados `dialogs/verified` y 13 contratos `dialogs/contracts-final` |
| G08 Chat funcional | comando C | Recibos, recuperación, cola y seguimiento sin proveedor real | PASA acotado · `chat/verification.json`, `chat/model-acceptance-final/report.json` |
| G09 Rendimiento | comando D + distribución de interacciones | Muestras comparables, sin HMR, p50/p95 sin confundir RAF con INP | PARCIAL · 6 sesiones AB/BA/AB en `chat/paired-summary.json`; sin p95 de interacción |
| G10 Documento intacto | comandos A/E + comparaciones de datos/renderer | Tema/fuente/Arc del chrome no alteran documento ni exportación | PASA casos A/E · estilos/fuente/cámara/undo y 28 estados avanzados; ver advanced-verification.md |
| G11 Nativo | sesión Electron aislada, sin inventar flag del harness | Tráfico, drag region, shortcuts, portales, fullscreen y cierre | PARCIAL · paquete macOS arm64 smoke pasa; Computer Use bloqueado, drag/fullscreen/VoiceOver pendientes |
| G12 Accesibilidad humana | teclado + lector de pantalla real | Anuncios, orden, formularios, estado y foco; AX/axe no sustituyen lector | PARCIAL · teclado/contraste/AX automatizados; VoiceOver no ejecutado |
| G13 Arc/secretos | inspección de procedencia/dependencias y configuración redactada | Sin token en Git/log/URL/frontend; sin demos/guardado simulado; Pro solo chrome | PASA inspección acotada · env0600 ignorado, placeholder, copia temporal eliminada; procedencia separada |

Comandos de UI: ejecutarlos serializados respecto a perfiles de rendimiento. `ui-shots` comprueba puertos; seleccionar otros si 5070–5073 están ocupados. Usa documentos privados del harness. No pasar `--no-build` salvo comprobar que `dist` corresponde exactamente al árbol actual; `check-bundle` no sustituye la build que sirve `dist`.

### A · Shell, fundamentos y controles

```sh
npx tsx scripts/ui-shots.ts --states ui-refactor-shell,ui-refactor-menus,ui-refactor-themes,ui-refactor-motion,ui-refactor-home,ui-refactor-editing --blank-docs --port 5070 --out .factory/design-breaker/shell
```

Añadir al recibo los checks de cada botón superior por hit testing, con nombre de documento largo, 960×600 y reserva de controles macOS; asociaciones `aria-controls`/IDs tras Arc Tabs; popover portaled en rail; y acciones desde Inicio sin que el canvas reciba Escape/cut/paste.

### B · Navegación, documentos y ajustes

```sh
npx tsx scripts/ui-shots.ts --states s6-layers-search,s6-layers-filters,s6-layers-keyboard,s6-layers-narrow,s6-regression,s6-regression-new,s6-doc-rename,s6-doc-delete-cancel,s6set-open,s6set-light,s6set-motion,s6set-nudge,s6set-export,s6set-palette,s7-history-open,s7-share-open,shortcuts,context-menu-empty --blank-docs --port 5071 --out .factory/design-breaker/navigation
```

La navegación de ajustes nueva añade búsqueda, pestañas de sección y handoff a proveedores. Los escenarios antiguos no cubren automáticamente esos controles. Si `s6set-open` asume un número fijo de tabs para volver a Cerrar, verificar el nuevo inventario y corregir la cantidad de pasos, no quitar la aserción de trap/foco. `inspector-frame` histórico depende de `shot-layout`; usar fixture propio o sembrar explícitamente, no contar un «no encontré la capa» como fallo del inspector.

### C · Entrega, streaming y cola

```sh
mkdir -p .factory/design-breaker .factory/arc-research/chat
npx tsx --test 'tests/editor/features/agent/*.test.ts'
npx tsx scripts/check-chat-send-perf.ts --dist dist --out .factory/design-breaker/chat-send.json
npx tsx scripts/check-arc-chat.ts --dist dist
npx tsx scripts/ui-shots.ts --states agent-empty,agent-model-menu,agent-model-effort,agent-model-keyboard,agent-permissions-menu,agent-plus-menu,agent-narrow-320,agent-thread,agent-markdown,agent-markdown-away --blank-docs --port 5072 --out .factory/design-breaker/chat
```

Estos scripts usan fixtures/inyección WS y no acreditan tiempo real de generación del modelo. `check-arc-chat.ts` escribe su reporte en `.factory/arc-research/chat/verification.json`; archivar una copia con el recibo si la siguiente ejecución lo reemplazará. Ningún harness puede enviar `agent:send/launch/queue` a proveedores por accidente: confirmar su interceptor antes de ejecutar.

### D · Rendimiento comparativo acotado

```sh
mkdir -p .factory/design-breaker/performance
npx tsx scripts/benchmark-chat-streaming.ts --dist dist --items 400 --events 120 --nodes 1000 --runs 3 --out .factory/design-breaker/performance/chat-400.json
npx tsx scripts/benchmark-chat-streaming.ts --dist dist --items 1500 --events 120 --nodes 1000 --runs 3 --out .factory/design-breaker/performance/chat-1500.json
```

El harness reserva puertos libres. Repetir sobre build congelada anterior y actual, alternando orden, con carga idéntica. Los reportes suman CPU/layout y muestras por evento; no extraer p95 de tres totales. Para cada control crítico recoger al menos 30 interacciones por variante y publicar el vector crudo, definición de finalización y percentil por orden estadístico. Si la medición termina en siguiente RAF, decir «hasta siguiente RAF»; nunca «INP real». Un presupuesto debe fijarse antes de decidir PASA. Separar resultados de Vite dev, build y Electron; no vender la diferencia dev/build como mejora causada por un patch.

### E · Features avanzadas con estado propio

```sh
npx tsx scripts/ui-shots.ts --states responsive-editor,prototype-draft-conflict,prototype-editor-player,prototype-invalidation,motion-editor,motion-cancellation,handoff-dev,handoff-versions,s12-deadlines,s12-comments,s12-comments-pan,s12-creative,s13-people,s13-branches,s13-branch-pages,s13-plugins,s13-share,s14-data,s14-draw,s14-overview,s15-registry-fixtures,s16-team-fixtures --blank-docs --port 5073 --out .factory/design-breaker/advanced
```

Código/runtime Chrome y formatos son gates aparte: `code-inputs,code-async,code-layers,motion-formats,site-export,present-pptx-options`. Un fallo preexistente del runtime no autoriza omitirlo ni modificar su sandbox; registrar comparación contra baseline y qué parte de la UI no se pudo verificar.

Ejecución E y gates extra: **28 estados efectivos pasan**, según [recibo avanzado](advanced-verification.md) y `.factory/design-breaker/final-advanced-consolidated.json`. El primer run tuvo fallos, conservados; seis estados se resolvieron delimitando selectores/setup y Motion requirió un arreglo real de layout. Retest de 13 contratos de diálogos aprobado sobre la build corregida.

## Inventario de 31 familias de features

Las familias siguientes son el inventario completo; sus comandos no equivalen a aceptación total. Los recibos transversales anteriores y el documento de entrega precisan los subconjuntos ejecutados. Cualquier acción no identificada en un recibo permanece NO VERIFICADA. Fuente: `src/editor/features/<familia>/`. Shell `src/editor/app` y primitivas `src/editor/ui` son transversales G06/G07, no sustituyen estas familias.

| ID | Familia | Acciones/estados indispensables | Gate existente y complemento requerido |
| --- | --- | --- | --- |
| F01 | agent | 28 áreas de la tabla siguiente | C/D; complementar casos async de ruptura |
| F02 | assets | Generar/stock/icono, upload, quitar fondo/vectorizar, provider settings, error/cancelar | `assets-*` según estado existente; no proveedor real sin autorización |
| F03 | branches | Crear, listar, revisar cada página, abrir, fusionar, conflicto | `s13-branches,s13-branch-pages`; backup/token/revisión completos |
| F04 | canvas | Tools, selección/multi, move/scale/rotate/crop/path, pan/zoom, contexto | A + suites de resize/rotate/vector; datos y geometría iguales |
| F05 | code | Tabs de formato, copiar/descargar, scope, assets/warnings | `code-icons-retry,site-export`; copy/archivo real no UI-only |
| F06 | codeLayers | Configurar, preview, inputs, guardar, stop, error/timeout | `code-inputs,code-async,code-layers`; proceso/slot/DOM liberados |
| F07 | collaboration | Personas, presencia, página propia, menú y ramas/plugins | `s13-people` + dos ventanas reales aisladas |
| F08 | commands | Abrir/buscar/sin resultados, elegir/disabled/atajo, Escape | `s6set-palette,s6-regression`; teclado real y no canvas detrás |
| F09 | comments | Crear/reply/resolve/reopen, ancla, concurrencia, error | `s12-comments,s12-comments-pan`; UUID/revisión preservados |
| F10 | creative | Auditoría, boceto, marca, idiomas/formatos, errores | `s12-creative,s12-deadlines`; contratos sin datos demo |
| F11 | data | Insertar/editar tabla/gráfico, CSV/JSON inválido, undo | `s14-data,s14-export`; datos grandes/errores |
| F12 | documents | Nuevo/abrir/importar/rename/duplicate/delete/cancel | B + `s6-doc-duplicate,s6-doc-delete-confirm,s6-doc-last,s6-doc-offline` |
| F13 | drawing | Lápiz/pincel/pathText, Escape, pointercancel, batch al terminar | `s14-draw,s14-review-drawing`; overlays anidados sobre dibujo |
| F14 | handoff | DevReady/anotación/tokens/CodeConnect/versiones | `handoff-dev,handoff-versions`; conflicto y no ejecución fuente |
| F15 | history | Save/list/compare/restore/delete/cancel/offline | `s7-history-*`; respaldo y snapshot no sustituye store |
| F16 | home | Search/empty/open/new/import/back, cold open, teclado | A; cambiar documento pendiente y volver con borrador |
| F17 | import | URL/file, validación, progreso, cancel/error/warnings | `web-import-dialog,web-import-errors,web-import-progress,web-import-done` |
| F18 | inspector | Geometry/layout/paint/text/vector/components/themes/slots | Fixtures por tipo; no solo frame normal; mixed/herencia/concurrencia |
| F19 | layers | Pages/tree/search/filter/fold/rename/reorder/lock/hide | B; selección y fila virtualizada/slots intactos |
| F20 | libraries | Search/icons/components/kits/shared/use/update/conflict | `libraries,libraries-icons,libraries-narrow,library-*`; no pérdida de búsqueda |
| F21 | motion | Tracks/keys/easing/play/stop/export/cancel/conflict | E + `motion-formats`; no ops por frame |
| F22 | overview | Abrir/cerrar, navegar página/raíz, minimapa/pan | `s14-overview`; accesible y sin coste desproporcionado |
| F23 | plugins | Install/permissions/hash/approve/run/cancel/remove | `s13-plugins`; no replay ni ampliación de permisos |
| F24 | prototype | Links/destinations/player/back/timers/focus/errors | E + `prototype-html-offline`; original no muta al jugar |
| F25 | registries | Catalog/origin/token/prepare/preview/apply/sync/conflict | `s15-registry-fixtures`; fuente real separada de fixtures y secretos |
| F26 | responsive | Enable/profile/override/inherit/preview/exit/conflict | `responsive-editor,responsive-export`; todos los perfiles/fonts |
| F27 | settings | Theme/motion/zoom/nudge/reset/search/connection handoff | B + búsquedas vacías/no match, provider/registry y foco entre modales |
| F28 | share | Create/list/download/revoke/analytics/consent/errors | `s7-share-*,s13-share`; link local, revocación real |
| F29 | slides | Reorder/notes/present/tour/audience/ink/laser/export | `slides-panel,present-menu,present-keys,present-escape-levels`; native aparte |
| F30 | teams | Launch/roles/ownership/messages/review/resume/archive/revert | `s16-team-fixtures`; proveedores reales y crash requieren gates propios |
| F31 | whiteboard | Enter/exit/tools/notes/restorepanels | `s6wb-board-toggle,s6wb-board-palette,s6wb-blockers`; keyboard desde Lápiz |

Las etiquetas con `*` son **familias para seleccionar**, no valores literales aceptados por `--states`. Resolver los nombres concretos con `rg` en `scripts/ui-shots.ts`/`scripts/shots/` antes del comando. No ejecutar un wildcard como si el harness lo expandiera.

## Chat: 28 áreas que no se pueden perder

La fuente completa y controles están en [chat-interactions.md](chat-interactions.md). Registrar una celda por entrada/estado relevante de cada área:

| Nº | Área | Ataque prioritario |
| --- | --- | --- |
| C01 | Cabecera | Cambiar entre chat/actividad/equipo durante entrega pendiente |
| C02 | Conversaciones | Borrar/cancelar y retorno de foco; no confirmar por timer |
| C03 | Uso/contexto | Sin datos no es cero; coste no informado no es gratis |
| C04 | Vacío/sugerencias | Añadir idea sin pisar borrador, todas accesibles a 320 px |
| C05 | Composer | IME/Enter/Shift+Enter, autoheight y typing bajo stream |
| C06 | Envío | Unmount antes de ack/reject, multi-ref y nuevo borrador |
| C07 | Contexto | Selección/doc cambia mientras captura está pendiente |
| C08 | Adjuntos | Upload lento/error/quitar, IDs y objectURLs recuperables |
| C09 | Galería | Imagen rota, lista extrema, Escape y fondo bloqueado |
| C10 | Skills | Cargar/error/offline, Escape por nivel, chip y bandeja |
| C11 | Modelo/proveedor | Cambio mientras stream; identidad del turno no cambia |
| C12 | Effort | Auto/niveles válidos por proveedor, siguiente turno exacto |
| C13 | Rol | Diseñar/Revisar y rondas; color nunca único indicador |
| C14 | Permisos | Read-only/diseño/completo sin elevación accidental |
| C15 | Plan | Aprobar/descartar doble, comentario concurrente conservado |
| C16 | Presupuesto/nombres | Inválido no se guarda por carácter; límites reales |
| C17 | API proveedor | URL/clave/modelo, error conserva borrador y secreto no vuelve |
| C18 | API destructivo | Quitar clave/perfil con identidad y Cancel estable |
| C19 | Ejecución | Waiting/running/stopping/done/error anunciados sin spam |
| C20 | Mensajes | Markdown/código/texto largo, selección/copia completa |
| C21 | Herramientas | Expandir/colapsar grupo durante stream; error visible |
| C22 | Scroll | Mismo mensaje crece; alejarse interrumpe follow; imagen tardía |
| C23 | Cola | Doble quitar/enviar ya/reanudar; ack/ref e imágenes |
| C24 | Detener | Pending y error, no confirmar solo por quitar spinner |
| C25 | Checkpoints | Revert con conflicto, trabajo ajeno preservado |
| C26 | Grupos | Elegir/conmutar zonas/agentes, límite y stop-all |
| C27 | Variantes/equipos | Comparar/elegir/revisión/archivar, destino fijado |
| C28 | Actividad | Fuente y firma correctas; no confundir log con conversación |

## Casos de ruptura con evidencia histórica

| ID | Baseline investigada | Retest final obligatorio | Estado final |
| --- | --- | --- | --- |
| R01 / CHAT-01 | Rechazo tras salir/remontar Agente dejó borrador vacío | Texto+skill+imágenes sobreviven ack/reject/unknown fuera de montaje | PASA · `chat/verification.json` + 179 tests enfocados |
| R02 / CHAT-02 | Misma respuesta creció y quedó gap de 1315 px estando antes al final | Seguir final permanece; lectura humana a mitad no se mueve | PASA · gap final 0 y lectura manual preservada |
| R03 / CHAT-03 | Dos quitar-cola enviaron dos removes y duplicaron texto | Un comando, espera de recibo, recuperación una vez con adjuntos | PASA · un comando y recuperación después del recibo |
| R04 | Escape de menú abierto por ratón perdió foco | Popup abre ratón, Escape cierra solo popup y vuelve al trigger | PASA · `ui-refactor-menus` y retorno de foco de diálogos |
| R05 | Lápiz detrás de Inicio consumió Escape | Cerrar Inicio sin cambiar dibujo; canvas sigue inerte durante modal | PASA · `ui-refactor-home` y guardas de teclado |
| R06 | Footer Pizarra separado dejó drawing.mode activo | Entrar/salir con teclado desde lápiz/pincel y draft pendiente | PASA · `ui-refactor-home-whiteboard-keyboard` |
| R07 | Header anterior solapaba selector/Nuevo a 960 px | Bounds y hit testing con nombre largo, mac reserve y UI 200% | PARCIAL · 960 px/nombre largo/mac pasan; zoom UI200% sin aceptación completa |
| R08 | Nueva composición con portales invalida previousElementSibling | Rename/delete/import desde menú retornan al trigger asociado | PASA · rename/delete/import y foco en `dialogs/verified` |

R01–R03 proceden de investigación ejecutada documentada; R04–R07 de la iteración previa; R08 es el riesgo contractual de la migración que debe probarse, no un fallo actual asumido. Los resultados anteriores son acotados a los recibos citados; la geometría a 200% permanece pendiente.

## Gates aún sin automatización suficiente

- Foco y Escape de cada combinación de overlay, incluyendo campos de título/número abiertos desde otro diálogo.
- Cambio de doc/proveedor/hilo con múltiples entregas, queue ack tardío y permiso rechazado mientras otro flujo tiene foco.
- Medición por interacción p50/p95 a partir de muestras crudas, con frame budget e interrupción bajo streaming y documento grande.
- Lector de pantalla real, zoom de interfaz 200%, target spacing y contraste efectivo de cada composición alfa.
- Native macOS completo y otras plataformas soportadas; 2 pantallas/audience/fullscreen cuando corresponda.
- Regresión visual de cada familia de inspector y configuración, no solo las seis fixtures base.
- Revisión de todas las dependencias Arc recibidas, recursos externos, demo-only callbacks y licencia de distribución.

Estos gates deben implementarse o quedar NO VERIFICADO con razón explícita. No ampliar tolerancias ni eliminar aserciones para conseguir verde. No reemplazar el backlog por una promesa de perfección.
