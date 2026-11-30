# Sprint 7 · CLI, escritorio, extensión, historial, compartir y API de agentes

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

Sprint 7 añade `npm run cli -- -i in.jav -o out.jav -p "…"`, `npm run cli:build` y `npm run cli:smoke`.
`npm run desktop:build` usa `scripts/package-desktop.ts` y la configuración de `scripts/desktop-config.ts`;
`npm run desktop:matrix` distingue soporte declarado de validación nativa. La extensión se construye con
`npx tsx scripts/build-extension.ts --vsix` y se comprueba con `scripts/smoke-extension.ts` (Cursor/Insiders).

### Módulos de Sprint 7

- `server/storage/historyFiles.ts` e `historyIndex.ts`: historial privado de DocStore; versiones mediante
  `api/versionsRpc.ts`, solo WS `history:request/result`. Restaurar exige revisión y respaldo duradero previo.
- `server/share/`, `core/export/share*.ts`, `http/share.ts`: snapshots HTML autocontenidos. Gestión solo por WS;
  rutas públicas de solo lectura `/s/<token>` y descarga. El enlace es local, no una publicación en Internet.
- `core/agents/api*` y `server/agents/api/`: adaptadores de streaming, perfiles privados, conversaciones y MCP
  con las mismas herramientas permitidas. Las claves nunca van a argumentos, vistas ni transcripciones.
- `server/cli/`: runtime y Chrome aislados, entrada protegida y salidas atómicas. Los fixtures no prueban proveedores reales.
- `extension/` y `server/ide/`: servidor aislado por documento, snapshot/recarga por IPC y ancestros exactos
  autorizados para el iframe. La instancia normal conserva `frame-ancestors 'none'`.
  `DocStoreOptions.historyParent/hostCopy` y `JAV_IDE_HISTORY_DIR` separan el historial de la copia temporal;
  `extension/src/durableHistory.ts` conserva versiones por URI en almacenamiento privado y coordina ventanas.
- `editor/features/layers/layerWindow.ts` y `canvas/useRootCulling.ts`: ventanas de capas y raíces del lienzo.
  Quien mida DOM de capas que podrían estar desmontadas debe usar `editor/lib/canvasMount.ts` y liberar en `finally`.
  `editor/services/captureLayers.ts` divide capturas grandes en tramos consecutivos sin separar dependencias de pintura.
- MCP: `jav_redo` comparte permisos de deshacer; `jav_import_document` importa contenido acotado y validado,
  sin rutas de disco, con permiso Documentos y guardas de chat/solo lectura/grupo también en RPC.

Evidencia y limitaciones en `docs/sprint7-status.md` y documentos por área. El usuario autorizó el cierre local del
Sprint 7 el 2026-11-07 y posteriormente cerró por dispensa las pruebas API reales y Windows/Linux/Intel.
No se ejecutaron. Compilación cruzada, tests simulados y pases parciales nunca equivalen a aprobarlas.

### Reconstruir y abrir un build identificado

`npm run desktop:rebuild` reconstruye y verifica el artefacto generado; `npm run desktop:rebuild -- --open`
abre su ejecutable exacto y espera hasta 30 s por servidor y renderer. `--timeout-ms 60000` amplía esa espera
(máximo 120 s). `--verify-only` comprueba firma y recibo sin construir ni abrir. Este flujo supervisado requiere
macOS nativo (arm64/x64); `desktop:build` y `desktop:matrix` conservan sus destinos anteriores. No acredita
validación nativa de Windows, Linux ni de una arquitectura distinta a la máquina donde se ejecuta.

- **Generado**: `release/mac-arm64/Jav Design.app` (Intel: `release/mac/Jav Design.app`).
- **Instalado**: una copia en `/Applications`, que este comando nunca reemplaza.
- **En ejecución**: el PID y ejecutable del recibo, que pueden pertenecer a otra copia aunque el nombre y la versión sean iguales.

Antes de reconstruir, el comando rechaza sobrescribir el artefacto si está ejecutándose. Con `--open` rechaza
también otras copias empaquetadas abiertas. La persona debe cerrarlas normalmente; no hay cierre forzado,
limpieza de perfiles ni cambios de llavero. Una carrera con el bloqueo de instancia única devuelve
`identity-mismatch`, nunca éxito por haber enfocado otra ventana. La app empaquetada arranca su propio servidor;
si 4573 está ocupado elige otro puerto. Solo la versión de desarrollo puede reutilizar un servidor existente.

`scripts/desktopBuild.ts` calcula un fingerprint SHA256 de contenido de `src/`, `desktop/`, `scripts/` y los
archivos de configuración/dependencias (incluye cambios sin commit y archivos nuevos en esas carpetas), junto
con HEAD, estado dirty y versiones Node/Electron. El build verifica que las fuentes no cambiaron durante la
compilación. `build-identity.json` acompaña los recursos y fija hashes del main, servidor/runtime y editor.
`package-desktop.ts` verifica los recursos y la firma ad hoc y escribe `release/mac-arm64-receipt.json`
(Intel: `mac-receipt.json`) con el hash del `.app` final. Firma ad hoc no significa notarización.

`desktop/startup.ts` define la evidencia de arranque y su clasificación; `desktop/main.ts` guarda
`desktop-startup.json` en el perfil (o en `JAV_STARTUP_REPORT`, ruta absoluta del lanzador), con build, instancia,
PID principal/servidor, puerto real y carga del renderer. Cada proceso nativo asigna un identificador de conexión a su ventana y lo transporta al WebSocket; otra pestaña no satisface esa conexión. `scripts/desktopRebuild.ts` cruza esa evidencia con
`/api/health` (`buildId`, `pid`, `desktopPid`, `instance`, `editorConnected`, `nativeRendererConnected`). La apertura deja
`.factory/desktop-rebuild/launch-*/receipt.json`, `startup.json` y `desktop.log`; no contiene documentos ni credenciales.
Las solicitudes HTTP tienen plazo y el comando termina con código distinto de cero si no acredita readiness:

- `ready`: identidad coincidente, renderer cargado y su conexión nativa activa; no equivale a QA visual o funcional completo.
- `server-ready-editor-not-connected`: HTTP del servidor correcto está listo, pero falta carga/conexión del renderer.
  Revisar la ventana y posibles diálogos nativos, incluido el llavero; por sí solo no prueba un bug del frontend.
- `identity-mismatch`: build, instancia, ejecutable o PID diferente, o segunda instancia redirigida.
- `launch-timeout`: no se acreditó un servidor identificado dentro del plazo.
- `launch-failed`: fallo explícito del arranque/renderer; el recibo conserva el error.

Un timeout no cierra la app ni desbloquea diálogos automáticamente. `server.log` del perfil sigue disponible.
`smoke-desktop-packaged.ts` exige la misma identidad antes de sus pruebas CDP; su perfil temporal y llavero simulado
pertenecen exclusivamente al harness existente, no al comando de apertura normal. Pruebas unitarias/HTTP temporales
en `tests/desktop/startup.test.ts` y `tests/scripts/desktopRebuild.test.ts`; las pruebas sintéticas no sustituyen
una apertura nativa del artefacto firmado.
