# Pasada 1 · Capacidades de agentes

Alcance: `src/server/mcp.ts`, `src/server/api/*Rpc.ts` + `rpc.ts`, `src/core/agents/settings.ts` (`toolsFor`),
`src/server/api/guidelines.ts`, `src/server/main.ts`.

Evidencia de Git: `mcp.ts` es el archivo con más commits de `src/` (39). Cuando cambia, cambian con él
`guidelines.ts` (28 de 39), `rpc.ts` (27), `types.ts`/`schema.ts` (19) y `settings.ts` (14). `jav_import_svg`
aparece en 12 archivos.

## Arreglos (cada uno encima de los problemas que resuelve)

- **A1 · Un catálogo de herramientas en `core/agents/tools.ts`**: cada `jav_*` declara una vez su nivel (lectura,
  diseño, documentos, exportar, red de imágenes, solo agentes externos) y si un agente de grupo la recibe. `toolsFor`,
  `READ_TOOLS`, `SPAWN_TOOLS`, `WEB_TOOLS`, `ASSET_NET_TOOLS` y `GROUP_DENIED` se derivan de él; `mcp.ts` solo puede
  registrar nombres del catálogo (tipo `ToolName`) y deja de registrar las de agentes externos en el MCP del chat
  por su nivel, no por un `if (!CHAT)` aparte. Una prueba exige que catálogo y registro coincidan.
  - `settings.ts:150-237` mantiene cuatro listas a mano (`READ_TOOLS`, `DESIGN_TOOLS`, `DOCUMENT_TOOLS`,
    `EXPORT_TOOLS`) más `SPAWN_TOOLS`, `WEB_TOOLS`, `ASSET_NET_TOOLS` y `GROUP_DENIED`; una herramienta nueva que no
    se añade a ninguna desaparece en silencio del chat (falla segura, pero sin aviso).
  - `mcp.ts:890` envuelve en `if (!CHAT)` las herramientas de `SPAWN_TOOLS` y `WEB_TOOLS`: la misma lista dicha dos
    veces, en dos capas, sin nada que las ate.
  - `smoke-mcp.ts:748` repite `SPAWN_TOOLS` a mano (sin `jav_pick_variant`).
- **A2 · Guardas del RPC en un solo módulo `server/api/guards.ts`**: `createGuards` da `agentOf`, `refuseReadOnly`,
  `assertGroupDoc`, `refuseDocuments`, `refuseHistory` y `zoneFor` con sus mensajes; `rpc.ts`, `styles.ts` y
  `libraryRpc.ts` reciben el mismo objeto en vez de reimplementar o recibir funciones sueltas.
  - `libraryRpc.ts:216` reimplementa `refuseReadOnly` (copia de `rpc.ts:566`).
  - `READ_ONLY_MESSAGE` vive en `styles.ts:40` y `rpc.ts` lo importa y reexporta desde ahí: lo general depende de un caso.
  - `createStyleRpc` y `createLibraryRpc` reciben `zoneOf`, `assertGroupDoc` y `readOnlyOf` por separado, cada uno opcional.
- **A3 · Una sola identidad de quien llama (`core/agents/signature.ts`)**: firma por defecto `EXTERNAL_SIGNATURE`,
  `signatureOf(params)` y `signatureForms` en un sitio.
  - `signatureForms` está copiada en `agentsRpc.ts:44` y `webRpc.ts:113`; `assetsRpc.ts` y `documentImport.ts` la
    importan de `webRpc.ts` (necesitan una utilidad de firmas, no el importador de webs).
  - `"Jav Agent"` como firma por defecto está escrita en 12 sitios (`mcp.ts:21`, `launcher.ts:146`, `rpc.ts:507`,
    `libraryRpc.ts:111`, `styles.ts:100`, `agentsRpc.ts:37`, `assetsRpc.ts:327,457,819`, `webRpc.ts:308,458`,
    `documentImport.ts:26`, `jobs.ts:179`); unas tratan `""` como vacía y otras no.
- **A4 · `mcp.ts` sin repeticiones**: `call` ya pone la firma (`{ ...args, agent: AGENT }` sobra en 20 herramientas);
  un único `noRemote()`; un único formato de error para las herramientas que devuelven imagen.
  - `mcp.ts:306,401,628,669,691,720,742,753,770,810,829,835,847,937,951,960,983,1000`: `agent: AGENT` que `call` pisa.
  - `mcp.ts:698` `assetNoRemote` y `mcp.ts:810,829,882` el mismo `blockRemote() ? { noRemote: true } : {}` en línea.
  - `mcp.ts:430,479`: el `catch` de `run` copiado en las dos herramientas con imagen.
- **A5 · Límites con una sola fuente**: los textos para agentes y los esquemas del MCP leen las constantes reales.
  - `guidelines.ts:1` escribe «máx. 40», «2000 nodos» y «de 1 a 20 copias» (`MAX_OPS_PER_BATCH`,
    `MAX_CREATED_PER_BATCH`, `MAX_REPEAT`).
  - `mcp.ts:930,948`: `budgetUsd` 0,05–5 y `waitSeconds` ≤ 50 copian `MCP_BUDGET_*` y `MAX_WAIT_SECONDS` de
    `launcher.ts`; `agents.max(6)` copia `MAX_GROUP_AGENTS`.
  - `mcp.ts:720,983`: tiempos del cliente (200 s, 60 s) calculados a mano sobre `ASSET_LIMITS.localMs` (180 s) y
    `WEB_IMPORT_TIMEOUT_MS` (45 s) del servidor.

## Resultado de la primera ronda (A1–A5)

- `npm run typecheck` limpio; `npm test` 3717/3717 (línea base 3713 + 3 del catálogo + 1 de `signatureOf`).
- Revisión de seguridad (subagente `jav-security-reviewer`): nada debilitado; mismas herramientas por turno, mismo
  registro en el MCP del chat, mismas guardas y en el mismo orden, mismos tiempos y topes. Única nota: mantener como
  módulos de solo constantes lo que `mcp.ts` importa para límites (`web/types.ts`, `assets/assets.ts`, `agents/group.ts`).
- Grafo: `styles.ts` y `webRpc.ts` dejan de ser dependencia de otros módulos de `api/`; 0 ciclos.
- Cambio de comportamiento aceptado: `agent: ""` cae en la firma por defecto «Jav Agent» en todos los módulos.

## Segunda ronda (pendiente): hallazgos del auditor, agrupados por arreglo

- **B1 · Límites y enumeraciones del MCP desde su constante** (como A5, el resto de `mcp.ts`).
  - Descripción de `jav_spawn_agents` (`mcp.ts:906-913`): «1 a 6», «máx. 5», «20 min» frente a `MAX_GROUP_AGENTS`, `MCP_BUDGET_*`, `MCP_AGENT_MINUTES`.
  - `jav_list_icons` (`mcp.ts:346-348`): 64/100/30 y familias frente a `MAX_ICON_QUERY`, `MAX_ICON_LIMIT`, `ICON_SETS` (exportadas en `rpc.ts` y sin usar).
  - Rangos de captura y lectura (`mcp.ts` escala 0,25–3, contexto 0–800, depth 0–10, fuentes 64/1–50/20, diapositivas 1–3) repetidos en `rpc.ts`.
  - Topes de SVG y vectorizar escritos en texto (`SVG_LIMITS`, `TRACE_LIMITS`); prompt 1000, query 100, página 100 (`ASSET_LIMITS`, `MAX_STOCK_PAGE`).
  - `jav_search_nodes.type` copia `NODE_TYPES`; `jav_create_document.template` copia los ids de `KITS` (un kit nuevo no llega a los agentes).
  - «3 MB / 12 MB» (`webRpc.ts:101`, `mcp.ts:267`, `guidelines.ts:85`) frente a `MAX_CANVAS_*`; «50 MB» en `libraryRpc.ts:245,415`.
- **B2 · Quién llama, una sola regla**: `isChatCaller(p, runner)` y el mismo criterio de formas de firma en `guards.ts`
  y en `assetsRpc`/`webRpc`/`documentImport`/`agentsRpc` (hoy unos comparan la firma tal cual y otros `signatureForms`).
  Mensajes duplicados (`ASSET_READ_ONLY_MESSAGE`, `WEB_READ_ONLY_MESSAGE`, `ASSET_GROUP_DOC_MESSAGE`, `IMPORT_GROUP_MESSAGE`).
  `RpcOptions` extiende `GuardSources` en vez de redeclararlo (`ZoneOf`, `GroupDocOf`, `ReadOnlyOf` sin usar).
- **B3 · Validación de parámetros compartida**: `NODE_ID`, `RESERVED`, `coordParam`, `docIdParam` copiados en cinco
  módulos RPC; `oneLine` importado de `variants.ts` por cuatro módulos que no tienen que ver con variantes; `fold` doble.
- **B4 · Sobrantes**: exportaciones muertas (`CODE_FORMATS`, `MAX_SVG_TEXT`, `MAX_SVG_NAME`, `importSvgErrorMessage`,
  `ICON_BOX`, `VECTOR_LIMITS`, `cleanVectorNode`, `WEB_ERROR_PREFIX`, `styleZoneMessage`…), `ICON_JOB_MISSING` doble,
  `listIcons` envuelto, `insertOp(kind)` sin usar, tipo del candado copiado en vez de `Exclusive`.
- **B5 · Composición en `main.ts`**: `importSvg` construido dos veces y elegido por el orden del spread; lista de
  puertos de Jav construida tres veces; contrato de variables de entorno del MCP (`JAV_ALLOWED_TOOLS` también significa «es el chat»).
- **Para pasadas posteriores**: guardas aplicadas a mano método a método (convención de orden; `setFonts` sin
  `assertGroupDoc`); método RPC de cada herramienta solo como texto en `call("…")`; `undo`/`redo` copiados.

## Casos especiales encontrados

- `mcp.ts:890` `if (!CHAT)` para registrar herramientas → lo absorbe A1 (nivel «externo»).
- Cada método que muta llama a mano a `refuseReadOnly`/`assertGroupDoc` («llamar al principio de cada método que
  muta»): convención que hay que saber. A2 la deja en un solo módulo; envolver los métodos automáticamente cambiaría
  el orden de los errores, que las pruebas fijan, así que se queda como llamada explícita al mismo objeto.
- `rpc.ts:1021` `try { codeRoots } catch { roots = [] }`: se queda (el error correcto lo da `exportCode` después).
- `rpc.ts:551` tiempo de captura 120 s con más de 10 000 nodos: se queda (razón externa: rasterizar).

## Fuera de esta pasada

- Guardas propias de `webRpc.ts` y `assetsRpc.ts` (orden de rechazo fijado por sus specs): solo pasan a usar A3.
- `createRpc` sigue siendo grande (1084 líneas): partirlo por dominio (fuentes, exportación, kits) va en la pasada 3/5.
