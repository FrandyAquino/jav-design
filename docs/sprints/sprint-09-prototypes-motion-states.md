# Sprint 9 · Prototipos, motion y estados interactivos (specs 040–042)

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

### Sprint 9.1 · Prototipos interactivos (spec 040)

- `core/model/prototype.ts`: enlaces declarativos en nodos concretos, validación final del batch, remapeo de copias y navegación pura. Destinos: frames raíz visibles, no notas; enlaces rotos preexistentes permanecen reparables.
- `editor/features/prototype/`: inspector, sesión y reproductor diferidos con NodeView; sin ops al jugar. Solo capa activa, timers cancelados por generación y cierre al cambiar documento/revisión. El borrador detecta cambios recibidos antes de guardar.
- `core/export/prototypeHtml.ts`: HTML interactivo explícito; `jav_export_html` con `prototype:true`. Reutiliza exportador visual, escapa datos y omite notas. Navegación sin servidor; recursos remotos pueden necesitar red.
- `jav_set_prototype_links` pasa por batch/diseño/zonas/read-only; `jav_get_prototype_links` es lectura acotada. Catálogo y guías actualizados. Copiar remapea destinos internos y elimina externos.
- Chat del inspector diferido para liberar peso. Bundle inicial 633057/675840 bytes gzip, sin elevar el límite. Evidencia local y límites en `docs/sprint9-status.md`; no inferir aceptación de Electron/Safari/Firefox.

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
