# Sprint 9.1 · estado local

Actualización 2026-11-12: implementación de 9.1–9.3 guardada en **9b0bfc3**.
Las notas de «sin commit» de la ejecución anterior son históricas. Sin push, merge ni publicación.

Implementado y validado el 2026-11-11 en `sprint9/prototipos-interactivos`, desde master `3940549`.
**Sin commit, staging, push, merge ni publicación**, por instrucción expresa. 9.2, 9.3 y 16 quedan fuera.

Entregado: enlaces clic/hover/tiempo, overlays y volver, inspector y reproducción fullscreen diferidos,
HTML interactivo explícito y MCP de lectura/escritura con validación y permisos. Operaciones atómicas,
renderer existente y fronteras core/server/editor preservados. Corregida la sobrescritura de enlaces
concurrentes por un borrador obsoleto, reproducida en navegador y cubierta por regresión.

Typecheck y **3909/3909** pruebas aprobados. Bundle inicial **633057/675840 bytes gzip**,
**42783 bytes de margen**. Cuatro escenarios ui-shots aislados y aceptación Preview real dentro
del alcance documentado: creación UI, reproducción, fullscreen por botón y descarga/reapertura HTML.

- [Spec y contrato 040](specs/040-prototipos-interactivos.md).
- [Aceptación, comandos, evidencias y límites](sprint9-acceptance.md).
- [Revisión Astra y hallazgo corregido](sprint9-review.md).
- [Inventario completo de archivos de implementación](sprint9-implementation.md#archivos-propios).

Además del inventario del implementador, el integrador modificó `PrototypeSection.tsx` y
`scripts/shots/sprint9Prototype.ts` para el conflicto, creó estos tres informes, y actualizó la spec,
`AGENTS.md` y únicamente el apartado 9.1 de `TASKS.md`. Los logs/capturas/HTML están en
`.factory/shots/sprint9-acceptance/` (ignorados por Git).

No acreditados: Escape físico para salir de fullscreen, Electron empaquetado de Jav ni Safari/Firefox.
Recursos remotos del HTML pueden necesitar red. La navegación autónoma sí se probó.
Los bloqueos externos de Sprint 8 siguen pendientes, no aprobados ni dispensados, sin reintentarlos.
Planificación previa del Sprint 16, cambios de seguimiento Sprint 8 y adjuntos ajenos preservados.
