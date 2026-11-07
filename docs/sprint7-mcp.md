# Sprint 7 · R7: MCP — `jav_redo`, `jav_import_document` y arranque del MCP empaquetado

Unidad MCP. Alcance: herramientas nuevas, contrato de importación estricto para agentes, guardas en el RPC,
política de autoarranque del servidor desde el MCP, listas de permisos, guías y pruebas. Sin commits ni cambios en
`main.ts`, `editor/messages.ts`, `net.ts`, `app/*`, `package*.json`, `storage/documents.ts` ni `AGENTS.md`
(recetas de integración al final).

## Herramientas

| Herramienta | Entrada (zod → JSON Schema del SDK 1.32.2) | RPC | Permiso (`toolsFor`) |
| --- | --- | --- | --- |
| `jav_redo` | `{ docId? }` | `redo` | `DESIGN_TOOLS` (igual que `jav_undo`); en `GROUP_DENIED` |
| `jav_import_document` | `{ content: string (1…8 MiB, maxLength 8 388 608), name?: string (1…120), open?: boolean }`, `required: ["content"]` | `importDocument` con `strict: true` | `DOCUMENT_TOOLS` (nivel `documents`, «Acceso completo»); en `GROUP_DENIED` |

Ninguna de las dos está en `READ_TOOLS`: el Crítico, los turnos de plan y Solo lectura no las reciben. Etiquetas del
chat: `jav_redo` «Rehaciendo», `jav_import_document` «Importando documento». El proveedor por API (R3) no cambia:
usa el mismo MCP y `toolsFor`.

Errores en español con `isError: true` (como el resto). Los de validación de zod los formatea el SDK
(`Input validation error: …`) pero con nuestros mensajes en español.

## Contrato de importación (`src/core/model/docImport.ts`, puro)

**Solo texto.** No hay entrada de ruta: ninguna autoridad nueva de lectura de disco.

Camino estricto (`checkAgentImport`), todo antes de crear nada (sin efectos si falla):

1. `content` texto no vacío, ≤ `MAX_AGENT_IMPORT_BYTES` = 8 MiB **en bytes UTF-8** (`utf8Bytes`, sin búfer).
   Motivo: `POST /api/rpc` corta el cuerpo a 20 MB y `JSON.stringify` de un JSON casi duplica (cada `"` y `\`).
   El MCP lo comprueba también antes de enviar (un texto así nunca llega al RPC).
2. `name` opcional: una línea, sin control ni U+2028/2029, ≤ 120.
3. Anidamiento JSON ≤ 160 (`jsonDepthExceeds`, lineal, **antes** de `JSON.parse`).
4. `JSON.parse`; objeto.
5. Recursos prohibidos para agentes, rechazo explícito (nunca se quitan y se finge importación fiel):
   - `fonts` con contenido → «los agentes no pueden subir fuentes; impórtalo desde el editor…» (AGENTS.md › Fuentes).
     `fonts: {}` no contiene nada y se omite.
   - Con `noRemote` (MCP en sandbox sin `JAV_ALLOW_REMOTE`): cualquier URL remota (`//…`, `https:`…) en `src`,
     `value` o `values` (también por modo) → rechazo. `href` y textos no cuentan (no se cargan).
6. Migración v1 → páginas (informada).
7. `validateDocument` **sin `repairDocument`**: inválido → «no es válido y no se importa (nada se repara): …».
8. Árbol: ≤ 50 000 capas, ≤ 64 niveles, ids únicos en todo el documento.
9. Transformaciones informadas en `changes`: v1 migrado, `library` quitada (spec 032 · S5: un importado no es
   librería), `meta` completado, nombre.

Después, un único `DocStore.importDocument(JSON.stringify(plan.doc), plan.name)`: documento **nuevo** (id libre por
slug, reservado antes de escribir; nunca pisa), y `store.activate(id)` salvo `open: false`. Si `DocStore`
devolviera `dropped` (no debería: ya validado), se añade a `changes`.

Respuesta: `{ id, name, active, opened, pages, nodes, changes }`.

**Actividad y activación.** Importar no escribe entrada en el feed de actividad (`DocStore.log` es privado; ver
receta 3 para la presencia). Con `open` (por defecto) el documento pasa a ser el activo de todos (evento `active` →
el editor cambia), como `jav_create_document`; `open: false` lo deja creado sin cambiar el activo.

**Camino de la persona sin cambios.** El editor (WS `doc:import`, firma «Tú») y el CLI (`src/server/cli/run.ts`,
su firma) siguen por el código de siempre: reparan con aviso (`dropped`), quitan `library`, aceptan fuentes propias
y responden `{ id, active, dropped }`. Prueba: `documentImport.test.ts › camino de la persona`.

Constantes compartidas: `MAX_IMPORT_CONTENT_BYTES` (24 MiB, el tope del WS hoy en caracteres) y
`MAX_AGENT_IMPORT_BYTES` (8 MiB). Ver receta 4.

## Guardas en el RPC (no solo filtrado de herramientas)

`src/server/api/documentImport.ts`. `importDocument` elige el camino estricto si `strict: true`, `chat: true` o la
firma (en cualquiera de sus `signatureForms`: NFC, sin caracteres de control/formato) es de un hilo del chat
(`options.isChatAgent`). En orden, antes de leer el contenido:

1. `refuseReadOnly` / `refuseDocuments` de siempre y, además, por todas las formas de la firma: solo lectura
   (`READ_ONLY_MESSAGE`) y grupo (`IMPORT_GROUP_MESSAGE`).
2. Chat: `options.documentsAllowedOf` (si está conectado) debe ser true → si no, `DOCUMENTS_PERMISSION_MESSAGE`.
   Predicado puro en `src/server/agents/documentAccess.ts`: hilo con ese nombre en un turno ahora, no de plan,
   rol distinto de Crítico, nivel `documents`, y ningún hilo con ese nombre es de grupo o juez.

`redo`: se conserva tal cual el cambio de historial (`fileInfo` regular + `store.get` dentro de `exclusive`, para
reinicios y carreras con borrado). Guardas existentes: `refuseReadOnly`, `assertGroupDoc`, `refuseHistory` con zona.

**Firma y origen desde el entorno del MCP.** `call()` ignora `agent` y `chat` de los parámetros y pone siempre
`agent: JAV_AGENT_NAME` y, en el MCP del chat (`JAV_ALLOWED_TOOLS` definido), `chat: true`. Además zod quita las
claves desconocidas de los argumentos (`agent`, `chat`, `strict` enviados por el modelo no llegan). `strict: true` y
`noRemote` los pone el handler del MCP.

## Autoarranque del servidor (`ensureServer` en `src/server/mcp.ts`)

Sin servidor sano en `JAV_PORT`:

| Caso | Comportamiento |
| --- | --- |
| `ELECTRON_RUN_AS_NODE=1` (MCP empaquetado de la app) | Error «no está disponible en http://127.0.0.1:N: abre la app Jav Design…». **No** resuelve `tsx/cli` (el paquete no tiene `node_modules`). |
| MCP del chat (`JAV_ALLOWED_TOOLS`) | Error «el servidor que lanzó este agente ya no responde». No arranca otro con el entorno del agente. |
| `JAV_MCP_AUTOSTART=0` | Error explícito. |
| CI (`CI` definido y distinto de `""`/`0`/`false`) | Error explícito: nada de servidores reales en CI aislado. |
| MCP de fuente para agentes externos | Como siempre: arranca `main.ts`. |

Arranque: `spawn(process.execPath, [<tsx/cli absoluto>, <main.ts absoluto>], { detached, stdio: "ignore", windowsHide: true })`,
sin shell ni `.cmd`; `tsx` no resoluble → error claro; un `error` del proceso se informa en vez de esperar 10 s.
No se usa ni modifica `desktop/` ni `server/agents/process.ts`.

## Pruebas y evidencia

Comandos (2026-11-06, macOS ARM, Node del repo):

```
npm run typecheck                                    → OK
npx tsx --test tests/core/model/docImport.test.ts    → 11/11
npx tsx --test tests/server/api/documentImport.test.ts → 6/6
npx tsx --test tests/server/mcp.documents.test.ts    → 3/3 (sale solo, sin --test-force-exit; ~4 s)
npx tsx --test tests/server/mcp.assets.test.ts       → 1/1
npx tsx --test tests/architecture.test.ts tests/core/agents/{settings,chat}.test.ts \
  tests/core/model/docImport.test.ts tests/server/api/{documentImport,rpc,guidelines.assets,guidelines.library,webRpc}.test.ts \
  tests/server/agents/{runner,runnerApi,chatSecurity,spawnSecurity}.test.ts tests/server/editor/*.test.ts \
  tests/server/storage/documents{,.history}.test.ts   → 346/346
```

No se ejecutó la suite completa (gate del coordinador) ni `scripts/smoke-mcp.ts` (del coordinador).

**Qué es real y qué simulado** en `tests/server/mcp.documents.test.ts`:

- Real: cliente MCP del SDK (`StdioClientTransport`) → `src/server/mcp.ts` por stdio con `tsx` → `fetch` a
  `POST /api/rpc` → `createHttpHandler` (Host, `x-jav-client`, `readBody`) → `createRpc` → `DocStore` en carpeta
  temporal (archivos, historial `.jav-history`). Entorno del MCP sin heredar `process.env`.
- Simulado: puente del editor (desconectado) y las funciones del runner que conecta `main.ts` (`readOnlyOf`,
  `groupDocOf`, `zoneOf`, `isChatAgent`, `documentsAllowedOf`) con reglas fijas por nombre. No se lanza ningún
  agente real ni proveedor; no hacen falta credenciales.
- Cubre: `listTools` con esquemas reales (tipos, `maxLength`, `required`, sin `path`); importar → documento nuevo,
  dos importaciones con ids distintos e independientes (editar uno no toca el otro), `open:false`; firma/`chat`/
  `strict` de los argumentos ignorados; JSON roto, anidado 200, inválido sin reparar, fuentes, > 8 MiB en bytes y en
  caracteres (estos dos cortados en el MCP: 0 llamadas al RPC) → error y la carpeta no cambia; URL remota rechazada
  con `JAV_EXPORT_SANDBOX=1` y aceptada sin él; Crítico de variantes y agente de grupo rechazados **en el RPC** con
  la herramienta habilitada; chat con la herramienta pero sin permiso «Documentos» rechazado en el RPC (`chat: true`
  enviado) y con permiso aceptado; editar → `jav_undo` → reiniciar servidor y MCP en el mismo puerto y carpeta →
  `jav_redo` `{redone:true}` con el cambio de vuelta y luego `{redone:false}`; perfiles `JAV_ALLOWED_TOOLS` de
  `toolsFor` (Crítico, plan, Solo lectura, grupo, diseño, documentos, lista vacía): presencia exacta y llamada a una
  desactivada sin llegar al RPC; arranque sin servidor con `ELECTRON_RUN_AS_NODE=1`, chat, `CI=true` y
  `JAV_MCP_AUTOSTART=0`: error inmediato (< 5 s) y nadie escucha en ese puerto después.
- `ELECTRON_RUN_AS_NODE=1` se probó con Node (que ignora la variable): demuestra la política, no un binario
  empaquetado real. La comprobación con la app empaquetada queda para `smoke-desktop-packaged` del coordinador.
- `docImport.test.ts` y `documentImport.test.ts` son unitarias (sin MCP): contrato puro y RPC directo con `DocStore`
  temporal (camino de la persona intacto, formas de firma con U+200B, `documentsAllowedOf`).

Fallo encontrado durante la prueba: el primer intento colgaba porque el `after` borraba la carpeta antes de cerrar
el `DocStore` (ENOENT en `.jav-history`); corregido con un único gancho que cierra y después borra.

## Recetas de integración (coordinador)

Integración realizada: `AgentRunner.documentsAllowedOf`, los dos callbacks de `createRpc` en `main.ts`,
las etiquetas de presencia y la documentación de AGENTS. Smoke MCP completo aprobado por el coordinador
en `/tmp/jav-s7-smoke-mcp.log`; la suite integrada al corte anterior pasó 3675/3675 (sin cierre del sprint).

1. **`src/server/agents/runner.ts`** (método nuevo junto a `assetsAllowedOf`):
   ```ts
   import { documentsAllowedOf } from "./documentAccess.ts";
   /** Sprint 7 · R7: permiso «Documentos» del turno en curso (el RPC lo exige al chat en `importDocument`). */
   documentsAllowedOf(agent: string): boolean {
     return documentsAllowedOf(this.threads.values(), (id) => this.turnOf(id), agent);
   }
   ```
2. **`src/server/main.ts`**, en `createRpc(store, hub.bridge, attachments, { … })`:
   ```ts
   isChatAgent: (agent) => agents.isChatAgent(agent),
   documentsAllowedOf: (agent) => agents.documentsAllowedOf(agent),
   ```
   Sin esto el camino estricto funciona igual (el MCP del chat manda `chat: true`), pero falta la tercera capa del
   permiso «Documentos» y la detección por firma.
3. **`src/server/agents/presence.ts`** `ACTIONS`: `redo: "Rehaciendo"`, `importDocument: "Importando documento"`
   (hoy sin presencia en el canvas).
4. **`src/server/editor/messages.ts`**: `MAX_IMPORT_CHARS` (24 MiB en caracteres) puede pasar a
   `MAX_IMPORT_CONTENT_BYTES` de `core/model/docImport.ts` con `utf8Bytes(content)`; el editor
   (`state/importJav.ts`) mide hoy bytes del archivo. Solo valor compartido: el camino del WS no cambia de reglas.
5. **`AGENTS.md`**: en Seguridad/Patrones, una línea para R7 (resumen de este documento: texto sin rutas, camino
   estricto, fuentes y remotas rechazadas, `GROUP_DENIED`, autoarranque solo en el MCP de fuente). La skill
   `.claude/skills/jav-security` ya tiene la fila.
6. **`scripts/smoke-mcp.ts`** (opcional): `jav_import_document` con un `.jav` pequeño y `jav_undo` → `jav_redo`.
