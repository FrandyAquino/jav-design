# Sprint 15 · Integración y aceptación nativa

El 23 de noviembre de 2026 se integraron los cinco commits del Sprint 15 en `master`, desde `ab4c9f9` hasta `0558b4f`, mediante fast-forward. El trabajo y las compilaciones continuaron en el worktree T3 existente. Los untracked preexistentes del checkout principal (`.context/`, `assets/`, `documents/.attachments/`) se conservaron; no se publicó ni se modificaron diseños reales.

## Fallo reproducido y corrección

La primera app macOS arm64 arrancó correctamente y pasó identidad del servidor, HTML distribuido, renderer Electron y MCP. El catálogo HTTPS abrió, pero falló la conversión. El paquete no contenía `server/node_modules/esbuild-wasm` ni `server/node_modules/tailwindcss`, aunque ambos existían en el directorio de build: electron-builder los omitía al recorrer los recursos generales.

`desktop-config.ts` ahora los incluye mediante entradas explícitas de `extraResources`. `package-desktop.ts` verifica los archivos críticos del compilador y runtime antes de firmar. Se reconstruyó el artefacto, se verificó su firma ad hoc y se repitió el flujo entero. La prueba anterior del runtime fuera del repo no había atravesado electron-builder y no detectaba esta omisión.

## Aceptación ejecutada

Comando: `npx tsx scripts/check-sprint15-desktop.ts --port 5014`.

- App real macOS arm64: Electron **44.10.0**, Node **24.22.1**, Chromium **152.0.7977.169**; sin emulación.
- Ventana Electron conectada por CDP; servidor hijo y MCP procedentes de los recursos de la misma `.app`. El HTML servido coincide por SHA-256 con el editor distribuido.
- Proveedor público real: `https://ui.shadcn.com/r/styles/new-york-v4/badge.json`. Sin loader de fixtures ni servidor del repo sustituyendo al empaquetado.
- **21 controles aprobados**: catálogo y conversión por UI, original/resultado aislado, componentes y slots nativos, edición de texto/dimensión por MCP empaquetado, undo/redo, exportación PNG, consulta HTTPS sin cambios, reinicio con nueva identidad de proceso/servidor, persistencia de componentes/edición y base efectiva, liberación de procesos y puertos.
- Documentos, perfil, privados, fuentes, modelos y exportaciones temporales; llavero simulado. No se ejecutó ningún modelo.
- Typecheck completo y **4.346/4.346 pruebas**, 11 suites, sin fallos, canceladas ni omitidas; concurrencia 4.

[Resultado original](sprint15-evidence/desktop/result.json), [manifiesto de recursos](sprint15-evidence/desktop/resource-manifest.json), [preview](sprint15-evidence/desktop/02-preview.png), [edición](sprint15-evidence/desktop/03-edited.png), [reapertura](sprint15-evidence/desktop/04-reopened.png) y [PNG exportado](sprint15-evidence/desktop/export.png). Registro local completo: `.factory/sprint15-desktop/2026-11-23T15-02-17-428Z/`. El [primer intento fallido](sprint15-evidence/desktop/first-failed.json) se conserva y no cuenta como aceptación.

Artefacto local: `release/mac-arm64/Jav Design.app` dentro de este worktree. No sustituye una instalación en `/Applications` ni implica notarización/publicación.

La revisión del harness detectó una limpieza demasiado amplia por ruta del ejecutable. Ahora se limita a PIDs registrados con comando y fecha de arranque, sus descendientes y el perfil temporal único. Dos regresiones comprueban otra instancia del mismo paquete y reutilización de PID; se repitieron los 21 controles nativos después del ajuste.

## Alcance y ramas históricas

Esta aceptación cubre el flujo nativo descrito y una consulta sin cambios del proveedor público. Los conflictos/actualizaciones remotas y fallos de persistencia conservan la evidencia de fixtures y pruebas de dominio del cierre original; no se provocó una nueva revisión en el proveedor real ni una caída abrupta. Tampoco acredita Windows, Linux, Intel, Safari/Firefox, PowerPoint ni segunda pantalla.

Se inspeccionaron las otras ramas no fusionadas. `perf/p99-baseline` contiene implementaciones de filas/overlay ya superadas y benchmarks antiguos cuyo harness no respeta las condiciones actuales de virtualización/aislamiento. `sprint6/editor-pulido` contiene un refactor y configuración `assets.env` sustituidos por cierres posteriores. No se fusionaron ni borraron esas ramas: no representan funcionalidades pendientes que deban entrar para esta integración.

## Entrega

Corrección y harness en `f0bac61`. [Validación consolidada](sprint15-evidence/desktop/validation.json) y [revisión independiente](sprint15-evidence/desktop/review.json), estado complete y veredicto Ready to merge. El [hallazgo original](sprint15-evidence/desktop/adversarial.json) de limpieza se conserva; fue corregido, probado y releído antes del cierre.
