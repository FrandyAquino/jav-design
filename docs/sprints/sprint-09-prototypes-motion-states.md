# Sprint 9 · Prototipos, motion y estados interactivos (specs 040–042)

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

### Sprint 9.1 · Prototipos interactivos (spec 040)

- `core/model/prototype.ts`: enlaces declarativos en nodos concretos, validación final del batch, remapeo de copias y navegación pura. Destinos: frames raíz visibles, no notas; enlaces rotos preexistentes permanecen reparables.
- `editor/features/prototype/`: inspector, sesión y reproductor diferidos con NodeView; sin ops al jugar. Solo capa activa, timers cancelados por generación y cierre al cambiar documento/revisión. El borrador detecta cambios recibidos antes de guardar.
- `core/export/prototypeHtml.ts`: HTML interactivo explícito; `jav_export_html` con `prototype:true`. Reutiliza exportador visual, escapa datos y omite notas. Navegación sin servidor; recursos remotos pueden necesitar red.
- `jav_set_prototype_links` pasa por batch/diseño/zonas/read-only; `jav_get_prototype_links` es lectura acotada. Catálogo y guías actualizados. Copiar remapea destinos internos y elimina externos.
- Chat del inspector diferido para liberar peso. Bundle inicial 633057/675840 bytes gzip, sin elevar el límite. Evidencia local y límites en `docs/sprint9-status.md`; no inferir aceptación de Electron/Safari/Firefox.

### Resumen del flujo y capacidades de exportación (U7, producto 14)

- `core/model/prototypeOverview.ts · prototypeOverview(doc, startId)`: lista acotada (300 enlaces, `truncated`) de cada enlace del documento con su estado: `ok`, `back`, `missing` (destino inexistente), `hidden`, `note`, `notRoot` (no es frame raíz), `sourceHidden` (origen oculto: no responde) y `sourceOutside` (origen fuera de un frame raíz visible). Calcula los frames alcanzables desde el inicio solo con enlaces `ok`, en orden de recorrido, y los frames sin camino. Lee ids del documento vigente; nunca sigue, abre ni ejecuta enlaces. No es un motor de grafos ni cambia el esquema `.jav`. Vive fuera de `prototype.ts` para no sumar peso al bundle inicial (ese módulo entra en la validación de ops).
- `core/model/prototype.ts · prototypeStartFrame`: inicio compartido por Jugar, la descarga y el resumen (frame raíz seleccionado o el primero visible de la página).
- `features/prototype/PrototypeOverview.tsx`, diferido dentro de la sección Prototipo: inicio, enlaces que no funcionan con su explicación, enlaces que funcionan, frames sin camino y «Qué conserva cada exportación». «Ir» y «Origen» solo cambian página, selección y cámara; revalidan `docId` y que el id siga disponible (destino: frame raíz visible) y, si no, avisan sin elegir otra capa. Cero ops.
- `core/export/capabilities.ts`: catálogo puro compartido por salida (`react`, `html`, `prototype-html`, `site`) y función (`links`, `states`, `motion`, `fonts`, `code`, `hrefs`) con soporte `full`/`partial`/`none` y texto en español. `assessExport(doc, output, roots?)` devuelve las funciones usadas y solo las limitaciones aplicables, con un tope de 20 000 nodos (`truncated`). U1 (paquete React) y U12 (semántica) deben leer de aquí en vez de escribir avisos propios; si cambia un exportador, se cambian el catálogo y `tests/core/export/capabilities.test.ts` en el mismo commit.
- Decisiones verificadas contra los exportadores reales (prueba de capacidades): React ofrece cada estado como valor de la propiedad de variante pero no lo conecta a hover/pressed/focus; HTML interactivo conserva solo la variante base y quita los `href`; el sitio conserva los `href` permitidos e incrusta fuentes en el servidor; ninguna salida de código incluye motion ni la configuración `code` (se exporta lo visible). Las fuentes se consideran usadas solo por una familia declarada distinta de Inter; los estados, por conjuntos de variantes con `states`. Nunca se deducen por nombres.
- Límites: el resumen de React/HTML/sitio evalúa el frame de inicio, no la selección exacta que se exportará; el sitio y el HTML de código no se evalúan sobre la revisión del servidor. Evidencia: `ui-shots --states design,prototype-overview` (claro/oscuro, 1600 y 1024 px, Enter real, estado obsoleto tras borrar el destino, cero ops).

### Sprint 9.2 · Motion (spec 041)

- `core/model/motion.ts`: timeline opcional en frame raíz, pistas/keyframes/easing, evaluación pura y remapeo de copias. Dimensiones numéricas, x/y libres y fill sólido; no convierte layout/variables. Validación al terminar batch; destinos borrados inertes y reparables.
- `editor/features/motion/`: panel/preview diferidos con NodeView, RAF efímero sin ops. Borrador completo con `expected` comparado bajo el candado del batch. Revisión/documento cancela reproducción/exportación; conflictos conservan borrador.
- `editor/services/motionExport.tsx`: WebCodecs + Mediabunny para MP4 AVC/WebM VP9 y gifenc para GIF; dependencias diferidas. Lottie nativo puro en `core/export/motionLottie.ts`, secuencia PNG con aviso cuando no es representable. Renderer registrado desde App para respetar services/features.
- `jav_get_motion`, `jav_set_motion`, `jav_export_motion`; puente `motion:export`, hash/revisión fijados y permisos/catálogo/sandbox existentes. Abort libera slot/DOM/encoder incluso con raster pendiente. Salida ≤16 MiB, sin ampliar WS; duración ≤30 s, lados ≤1920, presupuestos de frames/píxeles/capas documentados.
- Evidencia y límites en `docs/sprint9-motion-status.md`: 3919 pruebas, cuatro formatos reales y regresión 9.1. Bundle inicial 635026/675840 bytes gzip. No acredita Electron empaquetado ni Safari/Firefox. lottie-web se usa como reproductor de QA, no en el bundle inicial.

### Sprint 9.3 · Estados interactivos (spec 042)

- `variantSet.states`: mapas opcionales hover/pressed/focus a ejes parciales. Combinación exacta; pressed > hover > focus > base. `core/model/interactiveStates.ts` resuelve/normaliza sin mutar la fuente.
- Inspector diferido en `InteractiveStatesSection.tsx`, guardado por batch con `expectedVariantSet` comprobado bajo candado. MCP usa batch/get_nodes; permisos y zonas existentes.
- `prototype/interactiveRender.ts` proyecta variantes por ruta de instancia reutilizando matching/slots/props; `interactiveEvents.ts` gestiona puntero/teclado/foco y cleanup. El efecto de enfoque de PrototypePlayer sincroniza también foco inicial y restaurado; no depender solo de focusin.
- Jugar encaja cada frame (fijo, hug o fill) sin ampliarlo: `prototype/prototypeFit.ts` calcula escala y caja escalada; la pista centrada mide la caja visual y el frame sin escalar cuelga de su esquina con `transform-origin: 0 0`. Un `transform` no cambia el layout, así que nunca centrar la caja sin escalar (B1: un 1440×900 se salía a 1280×800). QA: `npx tsx scripts/qa-prototype-fit.ts` (esquinas, centrado, hotspot inferior derecho, redimensionar, claro/oscuro, ancho/estrecho, cero ops).
- Solo Jugar activa estados; sin ops durante reproducción. HTML conserva variante base y enlaces, con aviso explícito de que no exporta estos estados. Copias de conjuntos configurados conservan sus componentes reutilizables.
- Cierre local y límites en `docs/sprint9-states-status.md`: 3928 pruebas, ocho escenarios y Preview; bundle 636774/675840 bytes gzip. Sin certificación adicional de Electron/Safari/Firefox.
