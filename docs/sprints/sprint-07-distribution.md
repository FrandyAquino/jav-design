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
