# 004 · App de escritorio (macOS)

## Objetivo
Usar Jav Design como app nativa (Dock, ventana propia, `.jav` con doble clic) sin terminal ni navegador, manteniendo el MCP para agentes externos y el chat de agentes. Fuera de alcance: Windows/Linux, actualizaciones automáticas, firma y notarización de Apple.

## Experiencia
- Abrir la app → arranca su servidor (o usa el de `npm start` si ya corre en 4573) → ventana del editor (recuerda tamaño y posición).
- Menú: Archivo (Nuevo ⌘N, Abrir… ⌘O, Mostrar documentos en el Finder, Exportar selección a React… ⇧⌘E, Exportar como HTML…), Edición (Deshacer/Rehacer: texto si hay un campo enfocado, documento si no; Cortar/Copiar/Pegar nativos), Visualización (pantalla completa), Ventana.
- Doble clic o arrastrar un `.jav` al Dock → se importa como documento nuevo (validado; si se descartaron valores, aviso).
- Documentos en `~/Documents/Jav Design` (primera vez: copia de `documents/` del repo).

## Técnico
- `desktop/main.ts` (proceso principal), `scripts/build-desktop.ts` (esbuild: `main.cjs`, `server/server.mjs`, `server/mcp.mjs`), electron-builder (`dir`, arm64, ad-hoc codesign), recursos: `editor/` (= `dist/`) y `server/`.
- Servidor: `JAV_DIST_DIR`, `JAV_MCP_BUNDLE` (MCP con `process.execPath` + `ELECTRON_RUN_AS_NODE=1`), RPC `importDocument`.
- PATH del shell de login para encontrar `claude`/`codex` desde el Finder.
- Seguridad: `contextIsolation`, `sandbox`, sin `nodeIntegration` ni preload ni webview; navegación limitada al editor, enlaces https externos al navegador; permisos denegados salvo escribir en el portapapeles.

## Criterios de aceptación
- [x] La `.app` abre, arranca su servidor y se cierra limpiando el proceso hijo.
- [x] El chat detecta claude y codex abriendo desde el Finder.
- [x] Abrir un `.jav` por asociación lo importa y lo activa.
- [x] Typecheck, pruebas y build limpios; revisión de seguridad.
