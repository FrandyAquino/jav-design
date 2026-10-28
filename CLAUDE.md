# Jav Design

Canvas de diseño local para trabajar con agentes vía MCP. Código original (no deriva de Pen/Pencil).

## Estructura

- `src/core/` — modelo `.jav` compartido por servidor y editor: tipos, validación zod (`schema.ts`), operaciones atómicas por lotes (`ops.ts`), instancias de componentes y variables (`resolve.ts`), traducción a CSS (`style.ts`), exportación HTML y React + Tailwind (`exportReact.ts`), edición pura para pegar/agrupar/reordenar (`edit.ts`), kits (`kits/`), documento inicial Jav.
- `src/server/main.ts` — servidor HTTP + WebSocket en `127.0.0.1:4573`. Fuente de verdad de los documentos (`documents/*.jav`), historial deshacer/rehacer, feed de actividad. Sirve `dist/` cuando está compilado.
- `src/server/agents.ts` — chat del editor: lanza `claude -p --output-format stream-json` o `codex exec --json` con el MCP de Jav, traduce sus streams a `ChatThread` (`src/core/chat.ts`) y los emite por WebSocket. Roles (`designer` por defecto, que reúne UI y UX, y `critic`; `ui`/`ux` solo para hilos antiguos) con prompt y sesión propios; con crítica automática encadena diseñador → crítico → diseñador hasta `VEREDICTO: APROBADO` o agotar rondas. Reanuda sesiones con `--resume` / `exec resume`. Historial en `documents/.agents.json`.
- `src/core/agentSettings.ts` — catálogo de modelos y esfuerzos por proveedor, `parseSettings` (validación) y `toolsFor` (permisos → herramientas). El runner aplica modelo, `--effort`/`model_reasoning_effort`, `--max-budget-usd` y el flujo de plan (turno de solo lectura → `agent:plan` aprobar/descartar).
- `src/server/mcp.ts` — servidor MCP stdio (`jav_*`). Habla con `main.ts` por `POST /api/rpc` y lo arranca solo si no está corriendo.
- `src/editor/` — editor React 19 + Tailwind v4 + zustand. Renderiza nodos como HTML con el mismo `nodeStyle` que la exportación. Las capturas (`jav_screenshot`) se hacen en el editor con html-to-image.
- `desktop/main.ts` — app de escritorio (Electron): lanza el servidor empaquetado como proceso hijo (`ELECTRON_RUN_AS_NODE`) o reutiliza uno sano en 4573, ventana con `contextIsolation` + `sandbox` sin preload, menú nativo vía RPC, `.jav` asociados. `scripts/build-desktop.ts` empaqueta main, servidor y MCP con esbuild; `npm run desktop:build` genera la `.app` (electron-builder + firma ad-hoc). El servidor admite `JAV_DIST_DIR` y `JAV_MCP_BUNDLE`.
- `skills/jav-design/SKILL.md` — instrucciones para agentes.

## Comandos

- `npm run dev` — servidor + Vite (http://localhost:5173, proxy a 4573).
- `npm start` — compila el editor y lo sirve en http://localhost:4573.
- `npm test` — pruebas del núcleo. `npm run typecheck`.
- `npx tsx scripts/smoke-mcp.ts [carpeta] [--no-build]` — prueba de punta a punta del MCP con servidor, documentos y Chrome aislados (puerto 4592); compila de verdad el export React. Salida por defecto en `$TMPDIR/jav-smoke-out/` (el export rechaza carpetas ocultas).
- `npx tsx scripts/gen-lucide-icons.ts` — regenera `src/core/lucideIcons.gen.ts` al actualizar lucide-react (una prueba falla si no coincide).

## Convenciones

- Toda mutación pasa por `applyOps` (atómica, valida con zod). El editor también envía ops; no edites documentos a mano.
- Para copiar documentos/nodos validados usa `cloneDocumentData`: aísla objetos y arreglos sin duplicar las cadenas de imágenes en cada paso del historial. Solo admite el modelo JSON de `.jav`, no clases ni ciclos. El store conserva 100 pasos de historial; solo expulsa de caché documentos inactivos sin cambios pendientes ni historial.
- La sincronización del editor usa `doc:subscribe` (protocol 1) para recibir `doc:delta` con revisiones; un desajuste solicita `doc:resync`. Conexión inicial, cambio de documento y clientes antiguos reciben snapshots `doc`. Los deltas son datos autoritativos, no ops que deban volver a ejecutarse; conserva la recuperación por snapshot al cambiar el protocolo.
- Ids de nodos dentro de instancias: `instancia/idHijo`; `update` sobre ellos escribe `overrides`.
- Valores `$nombre` se resuelven contra `doc.variables`.
- Los ids son únicos en todo el documento, también dentro de componentes (prefíjalos: `btn-label`, `sh-card-title`). Hay una prueba que lo exige para cada kit.
- Las referencias de instancias se validan al final del lote: un insert puede traer el componente y sus instancias juntos.
- Cambios en `exportReact.ts`: compílalo de verdad (Vite + Tailwind v4) y compara con `jav_screenshot`; las clases inválidas no fallan, solo se ven mal.
- Los agentes del chat solo deben tener herramientas `jav_*`: no quites `--allowedTools`/`dontAsk` (Claude) ni el sandbox de solo lectura (Codex). El Crítico solo recibe `READ_TOOLS` (`enabled_tools` en Codex).
- Para probar el chat sin tocar los documentos reales: `JAV_PORT=4574 JAV_DOCS_DIR=<copia> tsx src/server/main.ts`.
- Textos de UI y mensajes de error en español.

## Fábrica de diseño (equipo interno)

Para construir o pulir la UI/UX de la propia app usa `/jav-factory <pedido>` (o `review`, `audit <área>`). Equipo en `.claude/agents/` (spec writer, UX, UI, motion, crítico, revisor de código, seguridad, QA) con skills en `.claude/skills/` (`jav-app-ui`, `jav-app-ux`, `jav-motion`, `jav-security`, `jav-critique-app`, `jav-spec`). Specs en `docs/specs/`.
- `npx tsx scripts/ui-shots.ts [--states design,variables,agent-empty,…]` — capturas del editor con servidor y documentos aislados en `.factory/shots/` (sale con 1 si hay errores de JS). Los agentes la usan para ver la app.
- Las skills describen el sistema real: si cambias tokens, primitivas o patrones, actualiza la skill en el mismo cambio.
