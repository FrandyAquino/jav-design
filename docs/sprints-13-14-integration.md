# Integración de Sprints 13–14

Integración local autorizada el 18 de noviembre de 2026, coordinada entre ambos hilos y realizada con modelos OpenAI. Base común `1330a92`; Sprint 13 `e43c57f` + `587f230`, Sprint 14 `bc0efc5` + `f55eb89`. La fusión conserva ambos historiales. El trabajo se integró y validó en el worktree de Sprint 14 antes de avanzar `master` y `sprint13/colaboracion` por fast-forward.

## Contratos reconciliados

- Canvas conserva presencia humana, minimapa y dibujo como overlays separados del mundo exportable.
- RPC mantiene contexto por persona, página/selección independientes y lectura paginada de datos con huella estable; los registros QA incluyen ambos sprints.
- Ramas fusiona tablas, gráficos y texto en trayecto, preserva cambios ajenos y undo; las guardas anteriores al merge quedan obsoletas. La combinación chart/code y gráficos con hijos se rechaza por validación del documento integrado.
- Plugins propone cambios a datos mediante batch y conserva permisos, guardas y undo. No puede insertar hijos invisibles en un gráfico.
- La revisión del otro hilo reprodujo celdas `100 → 999` resumidas como «1 elementos → 1 elementos». Se corrigió con detalle por celda/columna y fragmentos de 1000 caracteres para fuentes de gráficos. La paginación cuenta esos detalles: 1200 celdas requieren dos páginas y no reciben token de fusión antes de la última.

## Evidencia conjunta

Artefactos en `.factory/integration-13-14/` del worktree `/Users/frandyaquino/.t3/worktrees/jav-design/t3-7f20deae-fad49b8c07f572e7`.

- TypeScript aprobado.
- Primera suite conjunta: 4160/4160 pruebas. Suite final posterior al detalle de revisión: **4162/4162**, 11 suites, 0 fallos/canceladas/omitidas, 94989 ms (`tests-final.log`).
- Node 24.22.2, temporales exclusivos, concurrencia 4 y timeout de 60 s por prueba, sin omisiones ni ajustes de keep-alive. El caso HTTP problemático bajo Node 25 pasó aislado con Node 24 antes de elegir ese runtime.
- 29 pruebas focalizadas de ramas e integración aprobadas; rojo inicial del detalle de celda/fuente observado en `review-red.log`.
- Bundle conjunto **651306/675840 bytes gzip**, sin elevar límite (`bundle.log`). La corrección posterior es de servidor/dominio de ramas y no se importa desde el editor.
- 12 estados UI de ambos sprints aprobados, sin errores JS, sobre compilación nueva: `.factory/shots/20261118-210508/`. Repetición de revisión/fusión y paginación posterior en `branches-ui-final.log`. Se inspeccionó la captura de Personas con ambas identidades y minimapa presentes.
- `check-human-collaboration.ts`: dos ventanas Chrome reales, selección/página independientes, ediciones bidireccionales, cursor final exacto y desconexión (`two-editors.log`).
- `check-share-analytics.ts`: consentimiento, dos frames, imagen/fuente embebidas, aislamiento y pausa/revocación (`analytics.log`).
- PNG/PDF/PPTX reales en los estados UI y exportación React compilada por TypeScript/Vite/Tailwind (`react-export.log`). PPTX conserva datos complejos mediante rasterización con avisos.

La primera pasada visual con `--no-build` usó un dist previo y fue descartada: `check-bundle` compila en memoria, no escribe dist. Se detuvo únicamente ese runner propio y se repitió con build explícito; no se modificó el producto para ocultar esos fallos.

No se acredita aceptación Electron empaquetado, Safari/Firefox ni PowerPoint nativo. El servidor continúa siendo local. No hay remoto Git configurado ni publicación. Los archivos sin seguimiento preexistentes de `assets/` y `documents/.attachments/` del checkout principal se preservaron fuera de los commits.
