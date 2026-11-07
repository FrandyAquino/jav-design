# Sprint 7: implementación y evidencia

Base comprobada: `master` en `1dd0174`; trabajo en `sprint7-plataforma`.
El plan previo de Sprint 16 en `TASKS.md` y `documents/.attachments/` se conservan.
No se configura remoto, publica, despliega ni hace push. El criterio inicial exigía todos los gates antes del commit.
El 7 de noviembre de 2026 el usuario autorizó cerrar, confirmar e integrar localmente con las pruebas API reales
y Windows/Linux/Intel nativas como pendientes documentados. Después pidió cerrar esos cuatro ítems por dispensa:
no se ejecutaron y ya no condicionan el cierre del sprint. Implementación: `708877c`.

## Responsabilidades y dependencias

| Área | Responsable | Dependencias y aceptación |
| --- | --- | --- |
| Historial y versiones | Opus, unidad de persistencia | DocStore y módulos nuevos propios. Reinicio con undo/redo y cursor, límites por pasos/bytes, recuperación, carreras de guardado/borrado. Restaurar conserva duraderamente el estado previo, comprueba revisión y crea un cambio deshacible. |
| Snapshots | Unidad posterior de snapshots | Exportación autocontenida de una revisión con fuentes/assets/iconos; crear, ver, revocar y descargar. Aislamiento, CSP, enlaces locales declarados y pruebas de inmutabilidad. |
| Proveedores | Opus, unidad de proveedores | Runtime, contratos y UI de agentes. Ajustes privados, claves vacías, streaming, herramientas, cancelación y uso suministrado. Fixtures y validación real son gates distintos. |
| CLI | Unidad posterior de CLI | Runner existente y render aislado; integración API después de proveedores. Ejecución real con archivos temporales, protección del input, códigos, timeout, limpieza y exportación sin editor manual. |
| Extensión | Unidad posterior de extensión | Servidor empaquetado y transporte seguro. Cada documento necesita aislamiento real: no cambiar globalmente el documento activo al enfocar pestañas. Abrir/editar/guardar/reabrir y ciclo múltiple en hosts reales. |
| Escritorio | Unidad posterior de escritorio | Cambios de lanzamiento se integran después del runner API para evitar colisiones. Empaquetado Windows/Linux/macOS Intel y ARM; artefactos y pruebas nativas se registran por separado. |
| MCP | Coordinador, después de proveedores | No solapar settings/chat con el dueño API. Redo/import con esquemas, límites, permisos de documentos, critic/plan/group guards y prueba stdio a RPC. |
| Virtualización | Opus, unidad de rendimiento | Dueño exclusivo de capas/canvas/geometría/captura y benchmark. Línea base antes de editar, fixtures grandes reproducibles, interacción y exportación completas después. |

El coordinador conserva `main.ts`, `editor/messages.ts`, `editor/services/net.ts`,
`editor/app/*`, manifiestos, lockfile y documentación general para integrar por orden.
Cada unidad devuelve módulos, pruebas y un contrato concreto de conexión. Nadie
revierte trabajo ajeno ni crea subagentes adicionales.

## Decisiones

- Versiones: restauración completa, aviso visible, respaldo automático previo y
  comprobación contra ediciones concurrentes. No descartar versiones manuales
  silenciosamente al alcanzar la cuota.
- Compartir: el servidor actual solo es accesible por loopback. La descarga debe
  llevar sus recursos; revocar un enlace no revoca copias descargadas.
- Extensión: servidor propio, sin reutilizar la instancia personal ni permitir
  carreras entre documentos. El CSP y Origin del editor normal siguen restringidos.
- Rendimiento: no quitar hijos de auto-layout que alteren la geometría. Capturas y
  exportaciones deben materializar el documento completo independientemente del viewport.
- Los límites de red, archivos y herramientas se aplican en el servidor, no solo en UI.

## Matriz de validación

Cada unidad registra comandos, resultados y bloqueos en su documento de evidencia.
El cierre integrado ejecuta `npm run typecheck && npm test`, `ui-shots`, smoke MCP,
CLI/export real, hosts de extensión, artefactos nativos y benchmarks antes/después.
Una compilación, fixture o artefacto cruzado no sustituye los gates reales.

Inventario inicial: macOS ARM, Chrome, Cursor 3.28.7 y VS Code Insiders 1.141.
VS Code estable no está instalado. Rosetta no constituye validación Intel nativa.
No hay claves de proveedores en las variables de entorno comprobadas. Pendientes:
credenciales para pruebas reales y acceso a Windows/Linux/macOS Intel.

Confirmación del usuario: solo se puede probar en esta Mac ARM. No dispone de
Linux ni macOS Intel; su PC Windows no está accesible ahora. Esos tres gates
nativos quedan bloqueados; no se intenta configurar remoto ni reemplazarlos
por compilación cruzada o Rosetta.

## Fuentes oficiales consultadas durante discovery

- https://nodejs.org/docs/latest-v24.x/api/fs.html
- https://modelcontextprotocol.io/specification/2025-06-18/server/tools
- https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox
- https://platform.claude.com/docs/en/build-with-claude/streaming
- https://developers.openai.com/api/docs/guides/function-calling
- https://openrouter.ai/docs/api-reference/streaming
- https://aistudio.google.com/api-reference/generate-content
- https://code.visualstudio.com/api/extension-guides/custom-editors
- https://code.visualstudio.com/api/extension-guides/webview
- https://www.electronjs.org/docs/latest/api/app

Las propuestas de discovery no son resultados de implementación ni de validación.
