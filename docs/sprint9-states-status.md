# Sprint 9.3 · cierre local

Actualización 2026-11-12: implementación de 9.1–9.3 guardada en **9b0bfc3**.
Las notas de «sin commit» de la ejecución anterior son históricas. Sin push, merge ni publicación.

Cerrado localmente el 2026-11-11 en `sprint9/estados-interactivos`, HEAD `3940549` más WIP 9.1/9.2/9.3.
**Sin staging, commit, push, merge ni publicación.** Cambios previos, adjuntos y seguimiento externo preservados.

Hover, pressed y focus configurables por ejes de variantes, visibles en Jugar. Instancias y tamaños
independientes, anidadas y con slots/props/overrides; teclado y puntero, foco estable y navegación única.
Guardado atómico con detección de conflicto; paridad MCP por batch/get_nodes y permisos existentes.
Corregido el foco inicial/restaurado que tenía foco DOM pero seguía pintando la variante base.

**3928/3928 pruebas**, typecheck, bundle y ocho escenarios aislados PASS. Preview independiente
comprobó edición, pintura, teclado, overlay único y cero ops. Bundle **636774/675840 bytes gzip**,
margen **39066 bytes**, sin elevar topes.

- [Spec 042](specs/042-estados-interactivos.md).
- [Aceptación y evidencia verificable](sprint9-states-acceptance.md).
- [Revisión Astra y corrección](sprint9-states-review.md).
- [Inventario del implementador](sprint9-states-implementation-result.json).
- Inventario final de 9.3: `.factory/shots/sprint9-states/acceptance/changed-files.json`.

El integrador modificó PrototypePlayer y el escenario visual para sincronizar/probar foco inicial y
reiniciado; añadió aceptación/revisión/estado y actualizó spec, AGENTS y únicamente 9.3 de TASKS.

**Límites:** estados nuevos solo en Jugar; HTML conserva variante base y lo advierte. Touch/cancel/
lostcapture/blur tienen pruebas simuladas, no hardware táctil. Snapshots de Preview agotaron su espera;
se conservan mediciones DOM y capturas del runner. Electron empaquetado, Safari/Firefox y pendientes
externos de Sprint 8 no se reabrieron, aprobaron ni dispensaron.
