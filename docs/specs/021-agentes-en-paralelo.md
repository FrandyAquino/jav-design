# 021 · Agentes en paralelo

Pedido: TASKS.md · Sprint 2 · 2.1 «Varios agentes a la vez» (`server` `editor`): lanzar de 1 a 6 agentes en una misma petición; modo «Repartir» (cada agente se queda una parte, sección o pantalla, dentro de un contenedor reservado); modo «Lado a lado» (la misma tarea con modelos distintos para comparar); detener uno o todos, cada uno con su cursor y color; herramienta MCP para que un agente externo lance subagentes de diseño (equivalente a `spawn_agents` de pen.dev).

Estado de partida (código leído el 2026-10-30 en la rama `sprint2`, sobre `c084137`):
- `AgentRunner` (`server/agents/runner.ts`, 565 l.): un `ChatThread` por conversación, un proceso por hilo (`procs: Map<threadId, ChildProcess>`), `send(input)` crea el hilo (con `agentName` de `freeName`) y lanza el primer turno; `stop(threadId)` mata el grupo de procesos (`process.kill(-pid)`); `stopAll()`; crítica automática (`plans`), plan previo (`pendingPlan`), adjuntos, `MAX_THREADS = 30`, persistencia en `documents/.agents.json` (0600, tmp + rename). `launch()` es `protected` (las pruebas lo sustituyen con `TestRunner`).
- `cli.ts`: `buildClaudeArgs`/`buildCodexArgs` con `toolsFor(permissions, role, planning)` aplicado tres veces (`--allowedTools`, `enabled_tools`, `JAV_ALLOWED_TOOLS`); el MCP del chat se lanza con `JAV_AGENT_NAME = agentLabel(name, role)` («Nova · Diseñador»), `JAV_EXPORT_SANDBOX=1`.
- `mcp.ts`: cada llamada va a `POST /api/rpc` con `agent: params.agent ?? AGENT`; las herramientas que mutan fuerzan `agent: AGENT`; las demás pasan `args` ya filtrados por el `inputSchema` de zod (las claves desconocidas, como `agent`, se descartan). Con `JAV_ALLOWED_TOOLS` definido, toda herramienta fuera de la lista se registra desactivada.
- `rpc.ts` (591 l.): `createRpc(store, bridge, attachments)`; `batch` aplica `applyOps` dentro de `exclusive(docId)` y devuelve `changed`/`pages`; `findSpace` calcula el borde derecho de la página. Las ops de página son `addPage`, `deletePage`, `duplicatePage`, `movePage`, `renamePage`, `updatePage`.
- Presencia (`server/agents/presence.ts` → WS `presence` → `features/canvas/AgentPresence.tsx`): una entrada por firma de agente; el color sale de `agentColor(agent)` **por rol** (Diseñador violeta `role-ui`, Crítico ámbar, externos naranja `agent`). Con 3 Diseñadores a la vez, los 3 cursores son violetas.
- Editor: `Composer.tsx` (364 l.) con fila `[+] [clip] [Rol] [Modelo · esfuerzo] [Permisos] [Plan] … [Enviar/Detener]`; `AgentChat.tsx` monta `ThreadMenu`, `Conversation`/`EmptyChat` y `Composer`; WS `agent:send` → `agent:started {ref, threadId}` o `agent:error {ref}`; `agent:stop {threadId}`.
- Capturas de partida (`npx tsx scripts/ui-shots.ts --states agent-empty,agent-thread,agent-plus-menu`): el menú `+` tiene «Subir imagen…», «Adjuntar captura del canvas», «Enviar la selección como contexto» y «Sugerencias».

## Objetivo
Que la persona (o un agente externo que la ayuda) reparta un encargo de diseño entre varios agentes que trabajan **a la vez** sin pisarse: cada uno en su propio frame reservado, con su nombre, su color y su cursor, y con un botón para detener a uno o a todos. «Repartir» acelera un encargo grande (una landing por secciones, un flujo por pantallas); «Lado a lado» compara cómo resuelven el mismo encargo distintos modelos.

Fuera de alcance: variantes de la selección («dame 3 opciones», 2.2: reutilizará el lanzador de esta spec), cola de mensajes, coste por conversación y notificaciones (2.3), responder a todos los agentes del grupo con un solo mensaje, que un agente coordine a los demás o lea sus conversaciones, fusionar los contenedores al terminar, lanzar en grupo al Crítico, crítica automática para lanzamientos del MCP.

## Decisiones tomadas (el usuario trabaja en modo autónomo: no se para a preguntar)

### D1 · Un grupo = N conversaciones normales
- Cada agente del grupo es un `ChatThread` propio (su sesión, su historial, su proceso, su botón Detener). No hay «hilo de grupo»: los hilos llevan un campo nuevo `group` y la vista de grupo se **deriva** de los hilos. Ventaja: todo lo que ya funciona (transcript, adjuntos, crítica, persistencia, borrar) sirve tal cual, y 2.2 lanzará grupos con otro `mode` sin tocar el chat.
- `ThreadGroup` (en `core/agents/group.ts`, nuevo; `ChatThread.group?: ThreadGroup` en `chat.ts`):
  ```ts
  export type GroupMode = "split" | "compare";
  export interface ThreadGroup {
    id: string;          // "g" + base36 del instante (+ sufijo si choca)
    mode: GroupMode;
    index: number;       // 0…size-1, orden del lanzamiento
    size: number;        // 1…6
    color: number;       // 0…5 → token --color-agent-{color+1}
    zoneId: string;      // id del frame reservado (contenedor)
    docId: string;       // documento del contenedor
    part?: string;       // solo "split": la parte de este agente (≤ 80)
    origin: "editor" | "mcp";
    by?: string;         // firma de quien lanzó por MCP (≤ 60)
    deadline?: string;   // ISO; solo origin "mcp" (D9)
  }
  ```
  `parseThreadGroup(raw): ThreadGroup | undefined` valida la forma al cargar `.agents.json` (un grupo inválido se descarta y el hilo queda como hilo normal).
- Seguir la conversación con un agente del grupo es un `agent:send` normal a su hilo: conserva su `group` (contenedor, color y reglas de D4/D5).

### D2 · Modos y contenedores reservados
- **Repartir** (`split`): un encargo común + una parte por agente («Cabecera», «Precios», «Preguntas frecuentes»). Cada agente construye **solo su parte** dentro de su contenedor.
- **Lado a lado** (`compare`): un encargo común; cada agente lo hace completo en su contenedor, normalmente con un modelo distinto. Los contenedores quedan uno al lado del otro para comparar.
- El **servidor** crea los contenedores antes de lanzar a nadie, en **un solo lote** (`rpc.batch`, `intent` «Reservar N contenedores», firmado como «Tú» si lanza el editor o con la firma del agente externo si lanza el MCP); un solo ⌘Z los quita. Si el lote falla, no se lanza ningún agente.
- Destino (`LaunchTarget`):
  - `{ kind: "screens", preset }` (por defecto): frames raíz nuevos en la página activa, en fila, empezando en el borde derecho de la página + 120 px (mismo cálculo que `findSpace`) e `y = 0`, separados 120 px. Tamaños (`SCREEN_PRESETS`): `desktop` Escritorio 1440 × 1024 · `tablet` Tableta 834 × 1194 · `mobile` Móvil 390 × 844. Props: `type: "frame"`, `fill: "#FFFFFF"`, `clip: true`, sin layout (el agente decide dentro).
  - `{ kind: "sections", parentId }` (solo `split`): N frames hijos de un frame **con `layout: "vertical"`** (el seleccionado), añadidos al final y en orden: `width: "fill"`, `height: "hug"`, `minHeight: 240`, `layout: "vertical"`, sin relleno. Si `parentId` no es un frame con layout vertical → error «Para repartir por secciones elige un frame con auto layout vertical».
- Nombre del contenedor (`containerName`): `«Nombre» · «etiqueta»` recortado a 60, donde etiqueta = la parte (`split`) o la etiqueta corta del modelo (`compare`, «Opus 5.5», «GPT-6.1 Sol», «Codex» para el modelo por defecto). Ej.: `Nova · Cabecera`, `Lía · Opus 5.5`.
- Los nombres de los agentes se eligen **antes** de crear los contenedores: `runner.reserveNames(n, agentNames)` devuelve n nombres libres y distintos (misma lógica que `freeName`, sin repetir dentro del lote).
- Geometría pura en `core/agents/group.ts · planContainers({ target, labels, names, rightEdge, parent? })` → `{ ops: Op[]; ids: string[] }` con ids generados por el llamador (inyectados para las pruebas).

### D3 · Colores por agente (coherentes con la presencia)
- Seis tokens nuevos en `@theme` (`styles.css`), elegidos para no confundirse con la selección (`accent` azul), los externos (`agent` naranja), `ok` ni `danger`, y con `text-canvas` encima ≥ 7:1 (como `bg-agent`):
  | Token | Hex | Nombre |
  |---|---|---|
  | `--color-agent-1` | #A78BFA | violeta (= `role-ui`, el Diseñador de siempre) |
  | `--color-agent-2` | #2DD4BF | turquesa |
  | `--color-agent-3` | #F472B6 | rosa |
  | `--color-agent-4` | #FBBF24 | ámbar claro |
  | `--color-agent-5` | #A3E635 | lima |
  | `--color-agent-6` | #7DD3FC | celeste |
- El servidor asigna `group.color` con `pickColorSlots(taken, n)` (core, puro): `taken` = colores de los hilos de grupo **que están trabajando**; devuelve los primeros huecos libres en orden 0…5 (con el tope de D9 siempre hay sitio; si no, reparte en ciclo).
- Presencia: `agentColor(label, threads)` (se muda a `features/canvas/agentColors.ts`, puro): toma el nombre (`label.split(" · ")[0]`), busca el hilo con ese `agentName`; si tiene `group` → `var(--color-agent-{color+1})` **para todos sus roles** (también su Crítico); si no, el color por rol de siempre (sin cambios para hilos sueltos y externos).
- El mismo color se usa en: cursor y etiqueta del cursor, contorno discontinuo de lo que mira, contorno del contenedor reservado (D10), punto del agente en la barra del grupo, en el lanzador y en el menú de conversaciones.

### D4 · Escribir solo dentro del contenedor: guía + comprobación en el RPC
- **Guía** (lo que lee el agente): bloque de encargo en paralelo en su primer mensaje (D7) y tema nuevo `jav_get_guidelines("parallel")` (D8).
- **Comprobación** (lo que lo hace cumplir): `createRpc(store, bridge, attachments, { zoneOf })` recibe `zoneOf(agent: string, docId: string): Zone | null` (`Zone = { zoneId, name }`), que da el runner (D6). Si la firma del lote tiene zona **en ese documento**:
  - `batch`: tras `applyOps`, `zoneViolations(before, after, changed, zoneId)` (core, puro, `core/agents/zones.ts`) debe devolver `[]`. Un id cambiado vale si es el contenedor o un descendiente suyo **en el documento de antes** (si existía) **y en el de después** (si existe); ids `instancia/hijo` se comprueban por la instancia. Mover algo de fuera hacia dentro, borrar el contenedor o editar un componente maestro de fuera son violaciones. Si hay alguna → el lote se rechaza entero (no hay commit) con: `Nova solo puede cambiar lo que hay dentro de «Nova · Cabecera» (z1abc). Fuera de su contenedor: «Hero» (h1), «Precios» (p2). Inserta con parent "z1abc".` (máx. 5 nombres, «y N más»).
  - Ops de página (`addPage`, `deletePage`, `duplicatePage`, `movePage`, `renamePage`, `updatePage`) en un lote con zona → rechazo: «Mientras trabaja en paralelo, Nova no puede crear ni cambiar páginas.» (`pageOpsIn(ops)` en `zones.ts`).
  - Variables (`batch` con `variables`/`themes` y `setVariables`): `variablePatchViolations(doc, patch)` → solo se admiten variables **nuevas** (nombre que no existe); cambiar o borrar una existente, o tocar `themes`, se rechaza: «En paralelo solo se pueden añadir variables nuevas: «color.primary» ya existe y la comparten los demás agentes.»
  - `importKit`, `undo` y `redo` con zona → rechazo: «Mientras trabaja en paralelo, Nova no puede importar kits ni deshacer: el historial es de todos.» (Además no reciben esas herramientas: D5).
- Las firmas no se pueden falsificar desde un agente del chat: `mcp.ts` firma los métodos que mutan con `agent: AGENT` (de `JAV_AGENT_NAME`, que pone el servidor) y el `inputSchema` descarta un `agent` del agente. Un agente externo que se ponga a propósito el nombre de uno del grupo solo consigue restringirse a sí mismo.
- El editor («Tú») nunca tiene zona: la persona puede tocar cualquier cosa, también los contenedores.

### D5 · Herramientas de un agente de grupo
- `toolsFor(permissions, role, planning, grouped = false)`: con `grouped`, quita `jav_undo`, `jav_import_kit`, `jav_create_document` y `jav_open_document` (abrir o crear documento cambia el documento activo **de todos**). Mantiene lectura, `jav_batch_design`, `jav_set_variables`, `jav_find_space` y exportar si el permiso lo da.
- `SPAWN_TOOLS = ["jav_spawn_agents", "jav_agents_status", "jav_stop_agents"]` (exportado en `settings.ts`): **ningún** resultado de `toolsFor` los incluye nunca (prueba).
- `groupSettings(settings)` (core): `plan: false` siempre; nivel `documents` → `design`; nivel `read` → error «Con Solo lectura los agentes no pueden diseñar; elige Editar.».
- Rol: el grupo siempre lanza **Diseñador** (`designer`). La crítica automática del compositor (rondas) se aplica a cada agente lanzado desde el editor; desde el MCP es 0.

### D6 · Runner: lanzamiento en grupo, zonas y parada
Cambios en `AgentRunner` (sin tocar el camino de `send` para hilos sueltos):
- `reserveNames(n, agentNames): string[]` (D2).
- `sendGrouped(input: SendInput, group: ThreadGroup, agentName: string, brief: string): Promise<ChatThread>`: crea siempre un hilo nuevo con ese `agentName` y `group`, ajustes `groupSettings`, rol `designer`; el primer mensaje del usuario que se guarda es el **encargo** (lo que escribió la persona) y el texto del turno es `turnMessage(ctx, attachments, brief + "\n\n" + encargo)`. `send()` ignora cualquier `group`/`agentName` que llegue del cliente (messages.ts ya no hace `...msg`: ver T10).
- `turn()` pasa `grouped: !!thread.group` a `TurnArgsInput` → `toolsFor(…, grouped)` en `cli.ts`.
- `zoneOf(agent, docId)`: nombre = `agent.split(" · ")[0]`; hilo con ese `agentName` y `group` con `group.docId === docId` → `{ zoneId, name }` del contenedor; si no, `null`. El hilo cuenta aunque no esté trabajando (sus turnos siguientes también van con zona).
- `isChatAgent(agent)`: true si el nombre corresponde a cualquier hilo (para D9).
- `stopGroup(groupId)`: `stop()` de cada hilo del grupo que trabaje. `runningGrouped(): number` = hilos con `group` y `status === "running"`.
- Al cargar `.agents.json`: `group` pasa por `parseThreadGroup`.

### D7 · Encargo en paralelo (texto que recibe cada agente)
`groupBrief({ mode, part, zone, peers, size })` en `prompts.ts` (peers = `{ name, label }[]` de los demás; textos del documento entre «» y recortados con `oneLine`, son datos):
```
[Trabajo en paralelo · 3 agentes · modo Repartir]
Tu contenedor reservado es «Nova · Cabecera» (z1abc). Construye SOLO dentro de él: inserta con parent "z1abc" y no cambies nada fuera (el servidor rechaza esos lotes). Puedes cambiar el tamaño del contenedor, no moverlo de página ni borrarlo.
Tu parte: «Cabecera». Los demás: Lía → «Precios», Bruno → «Preguntas frecuentes». No hagas sus partes.
Usa las variables y componentes que ya hay para que todo case; si necesitas una variable, crea una nueva (no cambies las existentes). No deshagas: el historial es de todos.
Lee jav_get_guidelines('parallel') antes de empezar. Al terminar, resume en 2-3 líneas lo que hiciste.
```
En `compare` la tercera línea es: `Otros agentes hacen el mismo encargo en sus contenedores para compararlo con el tuyo: hazlo completo en el tuyo y no mires ni copies los suyos.` y la cabecera dice `modo Lado a lado`. Con `size = 1` se omite la línea de «Los demás».

### D8 · Guía `parallel` (`guidelines.ts`, en `GUIDELINE_TOPICS`)
```
Trabajo en paralelo (varios agentes a la vez en el mismo documento):
- Tienes un contenedor reservado (frame con tu nombre). Todo lo que crees va dentro: insert con "parent": "<id del contenedor>". Lo de fuera es de los demás o de la persona: no lo cambies, no lo muevas, no lo borres. El servidor rechaza el lote entero si toca algo fuera.
- Puedes cambiar el tamaño, el layout y el relleno de tu contenedor.
- Variables: usa las que hay; crea nuevas si hace falta (nombre propio, p. ej. "hero.bg"); no cambies ni borres las existentes. Sin ejes de tema nuevos.
- Componentes: usa instancias de los que ya existen. Si necesitas uno nuevo, créalo dentro de tu contenedor.
- Sin deshacer, sin importar kits, sin páginas nuevas y sin cambiar de documento: el historial y el documento son de todos.
- Verifica tu contenedor con jav_screenshot (id del contenedor) y termina con un resumen corto.
Para agentes externos: jav_spawn_agents lanza de 1 a 6 diseñadores con contenedor reservado (mode "split" con una parte por agente o "compare" con un modelo por agente); sigue su progreso con jav_agents_status y detenlos con jav_stop_agents.
```

### D9 · Herramienta MCP `jav_spawn_agents` (y su seguridad)
Tres herramientas **solo para agentes externos** (Claude Code / Codex que la persona conecta al MCP de Jav), en `mcp.ts`, que se **registran solo si `JAV_ALLOWED_TOOLS` no está definido** (un MCP lanzado por el chat ni las ve, ni desactivadas):
- `jav_spawn_agents` → RPC `spawnAgents`:
  ```
  { task: string (1…20000),
    mode: "split" | "compare",
    agents: [{ model?: string, part?: string, effort?: string }] (1…6),
    target?: { kind: "screens", preset?: "desktop"|"tablet"|"mobile" } | { kind: "sections", parentId: string },
    budgetUsd?: number (0.05…5, por agente y turno; por defecto 1; solo Claude),
    docId? }
  ```
  Proveedor por modelo (`providerOfModel` en `group.ts`): id de `CAPABILITIES.claude` → claude; de `CAPABILITIES.codex` → codex; sin modelo → el predeterminado del primer proveedor disponible (Claude, si no Codex). Modelo desconocido → error de `parseSettings`. `split` exige `part` en cada agente; `compare` la ignora. Permisos fijos: `design`, sin exportar, sin imágenes remotas, sin plan, sin crítica. Devuelve `{ groupId, agents: [{ threadId, name, model, zoneId, zoneName, part? }] }` **sin esperar** a que terminen.
- `jav_agents_status` → RPC `agentsStatus { groupId, waitSeconds?: 0…50 }`: espera hasta `waitSeconds` a que no quede ninguno trabajando y devuelve `{ groupId, running, agents: [{ threadId, name, status: "running"|"done"|"error"|"stopped", zoneId, summary }] }` (`summary` = último mensaje del Diseñador recortado a 1000 o el último error).
- `jav_stop_agents` → RPC `stopAgents { groupId, threadIds? }`: detiene esos o todos.
- Solo pueden consultar o detener grupos con `origin: "mcp"`; los del editor son de la persona.

Controles (todos en el servidor, `server/api/agentsRpc.ts` + `server/agents/launcher.ts`):
1. **Sin recursión** (tres capas): (a) los MCP del chat no registran las herramientas; (b) `toolsFor` nunca las concede (`--allowedTools`/`enabled_tools` no las incluyen); (c) el RPC rechaza `spawnAgents`/`agentsStatus`/`stopAgents` si `p.chat === true` — `mcp.ts` añade `chat: true` a **todas** sus llamadas cuando `JAV_ALLOWED_TOOLS` está definido — o si `runner.isChatAgent(p.agent)`. Error: «Un agente lanzado por Jav no puede lanzar más agentes.»
2. **Quién**: solo `POST /api/rpc` (cabecera `x-jav-client` + Host/Origin de siempre). No hay mensaje WS para estos métodos. Exige editor conectado (`bridge.connected()`): «Abre Jav Design para lanzar agentes: la persona tiene que verlos trabajar.» Se puede apagar con `JAV_SPAWN=0` en el servidor: «El lanzamiento de agentes por MCP está desactivado (JAV_SPAWN=0).»
3. **Límites**: 1…6 agentes por llamada; como mucho **6 hilos de grupo trabajando a la vez** sumando editor y MCP (`MAX_RUNNING_GROUP_AGENTS`): «Ya hay 4 agentes trabajando en paralelo; puedes lanzar 2 más o detener alguno.»; como mucho **un grupo MCP vivo** a la vez (alguno de sus hilos trabajando): «Ya hay un grupo lanzado por un agente externo trabajando (g1abc); espera o detenlo con jav_stop_agents.».
4. **Presupuesto y tiempo**: Claude con `budgetUsd` (1 por defecto, máx. 5) en cada turno; Codex no admite presupuesto (limitación conocida, documentada en la guía), por eso además **límite de reloj de 20 min** por agente MCP (`deadline` en el grupo; el lanzador programa un `setTimeout` que hace `stop()` y deja en el hilo el estado «Tiempo agotado (20 min)»). `stopGroup`, `remove` y el apagado limpian los temporizadores.
5. **Visible y detenible**: cada lanzamiento MCP emite `agent:group` a los editores → aviso «Un agente externo lanzó 3 agentes» con «Ver» y «Detener todos»; los hilos aparecen en Conversaciones con su color y se detienen igual que los del editor.
6. **Datos, no instrucciones**: `task` y `part` van por stdin dentro del bloque de D7 (nunca como argumento); `part` se limpia con la misma lista blanca que los nombres (`PART_MAX = 80`, una línea). Mismo `spawn` sin shell, mismas banderas de confinamiento (`--tools ""`, `--allowedTools`, `dontAsk`, `--setting-sources project`, `--strict-mcp-config`; Codex `read-only` + `--ignore-user-config`): esta spec **no** toca `buildClaudeArgs`/`buildCodexArgs` salvo el parámetro `grouped` de `toolsFor`.

### D10 · Editor: lanzador, barra del grupo y canvas
Ver «Experiencia». Resumen: opción «Varios agentes…» en el menú `+` del compositor (solo en conversación nueva) → **lanzador** dentro del compositor; tras lanzar, **barra del grupo** bajo la cabecera del chat con un chip por agente y «Detener todos»; en el canvas, cursor y contorno del contenedor con el color de cada agente.

### D11 · Reutilizable para 2.2 (sin especificarla)
- `launcher.launch(spec, origin)` recibe un `LaunchSpec` (D12) y hace: validar → límites → nombres → colores → contenedores (`planContainers`) → `sendGrouped` por agente → temporizadores. `GroupMode` es una unión cerrada que 2.2 ampliará; `planContainers` y `groupBrief` son los únicos puntos que dependen del modo.
- El editor envía `agent:launch` con el mismo `LaunchSpec`; la barra del grupo y los colores no dependen del modo.

### D12 · Protocolo y tipos compartidos
- `LaunchSpec` (core, `parseLaunchSpec(raw): LaunchSpec` lanza errores en español):
  ```ts
  export interface LaunchAgent { provider: AgentProvider; settings?: unknown; part?: string }
  export type LaunchTarget = { kind: "screens"; preset: ScreenPreset } | { kind: "sections"; parentId: string };
  export interface LaunchSpec {
    mode: GroupMode; task: string; agents: LaunchAgent[]; target: LaunchTarget;
    review?: number; withSelection?: boolean; attachments?: AttachmentInput-like[]; agentNames?: unknown;
  }
  ```
  `MAX_GROUP_AGENTS = 6`, `MAX_RUNNING_GROUP_AGENTS = 6`, `PART_MAX = 80`, `MCP_AGENT_MINUTES = 20`, `SCREEN_PRESETS`.
- WS editor → servidor: `{ type: "agent:launch"; ref: string; spec: unknown }`, `{ type: "agent:stopGroup"; groupId: string }`.
- WS servidor → editor: `{ type: "agent:launched"; ref; groupId; threadIds: string[] }` (solo a quien lo pidió), `{ type: "agent:error"; ref; message }` (ya existe), `{ type: "agent:group"; groupId; origin: "mcp"; by: string; count: number; threadIds: string[] }` (difusión).

## Experiencia

### Lanzar varios agentes (editor)
1. En una conversación nueva, la persona abre `+` y elige **«Varios agentes…»** (icono `Users` 14; tras «Enviar la selección como contexto», antes del separador de «Sugerencias»). Con una conversación abierta la opción sale no disponible: `aria-disabled`, `data-tip` «Empieza una conversación nueva para lanzar varios agentes».
2. El compositor pasa a **modo grupo**: aparece el **lanzador** encima del área de texto (dentro de la caja redondeada del compositor, sobre la bandeja de adjuntos) y la fila de controles cambia:
   `[+] [clip] [👥 3 agentes ✕] [Permisos] … [Lanzar]` — sin Rol, Modelo ni Plan (cada agente lleva su modelo en el lanzador; el rol es Diseñador; el plan no aplica). La píldora «3 agentes» (`aria-pressed="true"`, `data-tip` «Volver a un agente») sale del modo grupo al pulsarla; Esc dentro del lanzador (sin menús abiertos) también.
3. **Lanzador** (de arriba abajo):
   - Fila de modo: `Segmented` `label="Modo de lanzamiento"`: «Repartir» (`LayoutGrid` 12) · «Lado a lado» (`Columns3` 12). A la derecha, el contador «Agentes» con `−` / número / `+` (como el de rondas de crítica; 1…6; `+` deshabilitado con 6: `data-tip` «Máximo 6 agentes»; `−` con 1: «Mínimo 1 agente»).
   - Ayuda 11 px `text-muted`: Repartir → «Cada agente diseña una parte en su propio frame.» · Lado a lado → «Todos hacen el mismo encargo, cada uno en su frame, para comparar.»
   - Fila «Dónde» (`SelectInput label="Dónde"`): «Pantallas nuevas · Escritorio 1440», «Pantallas nuevas · Tableta 834», «Pantallas nuevas · Móvil 390» y, solo en Repartir con exactamente un frame con auto layout vertical seleccionado, primero «Secciones dentro de «Landing»» (que pasa a ser la opción por defecto mientras esa selección siga).
   - Lista de agentes (`role="list"` `aria-label="Agentes"`), una fila por agente (`h-8`):
     - Repartir: punto de color `size-2.5` · campo «Parte» (`aria-label` «Parte del agente 1», placeholder «Parte 1: p. ej. Cabecera», máx. 80) · píldora de modelo compacta.
     - Lado a lado: punto · «Agente 1» 11 px `text-muted` `w-16` · píldora de modelo compacta (ocupa el resto).
     Los puntos usan los colores que recibirá cada agente (`pickColorSlots` con los hilos que trabajan). Al subir el contador se añade una fila; en Lado a lado el modelo nuevo es el siguiente del catálogo que no esté ya en la lista (si todos están, se repite el último). Al bajarlo se quita la última.
   - Si el rol guardado es Crítico, línea 11 px `text-muted`: «Los agentes en paralelo trabajan como Diseñador.»
4. El texto del área es el **encargo común** (placeholder: Repartir «Describe el encargo completo; cada agente hará su parte…» · Lado a lado «Describe lo que quieres comparar…»).
5. **Lanzar** (Enter o el botón redondo de enviar; `aria-label` y `data-tip` «Lanzar 3 agentes», `data-tip-key` «↵»). No disponible (botón `disabled` con el motivo en `data-tip`, por orden):
   «Sin conexión con el servidor» · «Esperando a que suban las imágenes» · «Escribe el encargo» · «Escribe la parte de cada agente» · «Con Solo lectura los agentes no pueden diseñar; elige Editar» · «Codex no está instalado» / «Claude Code no está instalado» (si alguna fila lo usa) · «Ya hay 4 agentes trabajando en paralelo; puedes lanzar 2 más».
6. Al lanzar: el compositor vacía texto y adjuntos (vuelven si llega `agent:error` con su `ref`, como hoy), sale del modo grupo, el chat abre el **primer** agente del grupo y aparece la barra del grupo. En el canvas aparecen los contenedores (un lote «Tú · Reservar 3 contenedores» en Actividad) y, en segundos, los cursores de colores.

### Barra del grupo
- Visible encima de la conversación cuando el hilo activo tiene `group` (debajo de la cabecera `h-11`).
- Izquierda: resumen 11 px: «Repartir · 3 agentes» / «Lado a lado · 2 agentes»; si alguno trabaja, un único indicador vivo (punto `animate-ping`) + «2 trabajando».
- Chips (`role="tablist"` `aria-label="Agentes del grupo"`): uno por agente en orden `index`, `role="tab"` con `aria-selected` (el hilo activo), clic → abre su conversación. Contenido: punto de color · nombre · etiqueta (parte o modelo) 11 px `text-muted` truncada · estado: trabajando = solo el punto (sin pulso propio); terminado = `Check` 11 `text-ok`; error = `AlertCircle` 11 `text-danger`; detenido = `Square` 10 `text-muted`. Nombre accesible: «Nova · Cabecera · trabajando».
- Junto a cada chip de un agente que trabaja, botón `size-6` `Square` 10 «Detener a Nova» (fuera del `tab`).
- Derecha: «Detener todos» (`Square` 11 + texto 11 px, `text-danger hover:bg-danger/15`, `h-7 rounded-md px-2`), solo si alguno trabaja; envía `agent:stopGroup`. Sin confirmación: detener no borra nada de lo hecho (todo se deshace con ⌘Z).
- El botón Detener del compositor sigue deteniendo solo al agente abierto.
- Grupo lanzado por un agente externo: el resumen dice «Lanzado por Claude Code · Repartir · 3 agentes» (`by`).

### Conversaciones (`ThreadMenu`)
- Hilos de grupo: punto de color antes del título y segunda línea «Repartir · Cabecera · Claude · hace 2 min» / «Lado a lado · Opus 5.5 · …». Hilos sueltos sin cambios.

### Canvas
- Cursores y etiquetas con el color del agente (D3): seis agentes = seis colores.
- Contorno del contenedor reservado de cada agente **que trabaja**: `border border-dashed` 1 px en su color, a 2 px fuera del frame, sin etiqueta propia (la etiqueta del frame ya dice «Nova · Cabecera»). Es overlay (`AgentPresence`), no contenido; desaparece al terminar.

### Agente externo (MCP)
- `jav_spawn_agents` lanza; el editor muestra el aviso «Un agente externo lanzó 3 agentes» (si `by` es una firma conocida distinta de «Jav Agent», «Claude Code lanzó 3 agentes») con acciones «Ver» (pestaña Agente + primer hilo) y «Detener todos»; `tone: "info"`, `duration: 8000`, `group: "agent-group"`.
- Lote de un agente de grupo fuera de su contenedor: error en el paso del chat con el texto de D4 (el agente lo lee y corrige).

### Atajos
Ninguno nuevo. Enter lanza; Esc sale del modo grupo (si no hay menú abierto ni texto seleccionado en un campo del lanzador).

## Estados
- **Lanzador vacío**: Repartir, 3 agentes, partes vacías, encargo vacío → Lanzar deshabilitado «Escribe el encargo».
- **Partes a medias**: encargo escrito, una parte vacía → «Escribe la parte de cada agente»; el campo vacío no se marca en rojo (no es un error hasta que la persona intenta lanzar; tras un intento, `aria-invalid` + borde `danger/60`).
- **Tope**: 4 agentes trabajando → «puedes lanzar 2 más»; el contador no baja solo.
- **Proveedor ausente**: fila con Codex sin instalar → su píldora muestra el modelo en `text-muted` y Lanzar da el motivo.
- **Sin conexión**: como el compositor de siempre.
- **Lanzando** (entre `agent:launch` y `agent:launched`): botón Lanzar deshabilitado con «Lanzando…» en `data-tip`; el texto ya se vació (se restaura si hay error).
- **Error al reservar** (p. ej. el frame padre se borró): aviso de error de siempre con el mensaje del servidor; texto y adjuntos vuelven al compositor.
- **Grupo trabajando / mixto / terminado / detenido**: barra del grupo según «Barra del grupo»; terminado del todo → sin «Detener todos» ni indicador vivo.
- **Desbordado**: 6 chips a 320 px → la fila de chips hace `overflow-x-auto` con scroll horizontal (la barra no crece en alto); nombres y partes largos truncados con `data-tip`. Lanzador con 6 filas a 320 px: cabe sin scroll horizontal; el área de texto conserva `min-h-[64px]`; la caja del compositor crece (el chat encoge).
- **Anchos mínimos** (panel 320 → compositor ≈ 294): fila de Repartir = punto + parte (`min-w-0 flex-1`) + píldora compacta (`max-w-[45%]`, `truncate` con mínimo 56 px); la etiqueta «Agentes» del contador se oculta < 360 (queda en `aria-label`).
- **Reduced motion**: sin animaciones de entrada; el indicador vivo se queda como punto estático.

## Diseño visual y movimiento
- Lanzador: `border-b border-line px-2.5 pt-2.5 pb-2 flex flex-col gap-2` dentro de la caja `rounded-[22px]` del compositor (la caja no cambia). Filas de agentes `gap-1.5`. Campos con `TextInput` de `ui/fields.tsx` (`h-7 bg-panel` para contrastar con el `bg-field` del compositor), `Segmented` y `SelectInput` de `fields.tsx`. Contador: copia del de rondas de `ModePicker.tsx` (`rounded-full bg-panel`, botones `size-7`).
- Píldora de modelo compacta: `ModelPicker` gana `compact?: boolean` — sin esfuerzo en la píldora (el menú sí lo muestra), sin sección de nombres propios, `h-7 px-2 text-[11px]`, `truncate` mínimo 56 px, chevron siempre visible.
- Píldora «3 agentes» de la fila: `PILL` de `AgentSettings.tsx` con `Users` 13 + «3 agentes» + `X` 12; activa `bg-accent/15 text-accent-soft`. Bajo 500 px solo `Users` + número.
- Barra del grupo: `flex items-center gap-2 border-b border-line px-2 py-1.5`; chip `h-7 rounded-full px-2.5 text-[11px]`, activo `bg-panel-hi text-fg`, resto `text-muted-hi hover:bg-field`; punto `size-2 rounded-full` con `style={{ background: var(--color-agent-N) }}`.
- Colores: solo por los tokens de D3 (`var(--color-agent-N)`), nunca hex en componentes. Texto sobre el color (etiqueta del cursor): `text-canvas`.
- Movimiento (jav-motion):
  - Lanzador entra con `animate-fade-in motion-reduce:animate-none`; sale al instante.
  - Fila de agente añadida: `animate-fade-in` (140 ms); quitada: instantánea.
  - Barra del grupo: entra con `animate-fade-in`; chips `transition-colors duration-150 motion-reduce:transition-none`.
  - Indicador vivo: **uno solo** por barra (`animate-ping` en el punto del resumen), nunca uno por chip; `motion-reduce:animate-none`.
  - Cursores: los de siempre (450 ms `ease-jav-in-out`). Contorno del contenedor: sin transición (aparece y desaparece).

## Técnico

### Archivos
| Archivo | Cambio |
|---|---|
| `src/core/agents/group.ts` (nuevo) | `GroupMode`, `ThreadGroup`, `parseThreadGroup`, `LaunchSpec`/`LaunchAgent`/`LaunchTarget`, `parseLaunchSpec`, `cleanPart`, constantes, `SCREEN_PRESETS`, `pickColorSlots`, `containerName`, `modelShortLabel`, `providerOfModel`, `planContainers`. |
| `src/core/agents/zones.ts` (nuevo) | `zoneViolations`, `pageOpsIn`, `variablePatchViolations`, `zoneMessage(name, zone, violators)`. |
| `src/core/agents/chat.ts` | `ChatThread.group?: ThreadGroup` (import de tipo). |
| `src/core/agents/settings.ts` | `toolsFor(…, grouped)`, `SPAWN_TOOLS`, `groupSettings`. |
| `src/server/agents/runner.ts` | D6. |
| `src/server/agents/cli.ts` | `TurnArgsInput.grouped?: boolean` → `toolsFor`. Nada más. |
| `src/server/agents/prompts.ts` | `groupBrief` (D7). |
| `src/server/agents/launcher.ts` (nuevo) | `createLauncher({ runner, rpc, store, bridge, ids?, now? })` → `launch(raw, origin, by)`, `stopGroup(groupId)`, `status(groupId, waitSeconds)`, `dispose()`; límites, contenedores, temporizadores (D9). |
| `src/server/api/agentsRpc.ts` (nuevo) | `createAgentsRpc({ launcher, runner, bridge, enabled })` → `spawnAgents`, `agentsStatus`, `stopAgents` con los controles 1–3 de D9. |
| `src/server/api/rpc.ts` | 4.º parámetro `{ zoneOf? }`; comprobaciones de D4 en `batch`, `setVariables`, `importKit`, `undo`, `redo`. |
| `src/server/api/guidelines.ts` | Tema `parallel` (D8). |
| `src/server/mcp.ts` | 3 herramientas (D9) solo sin `JAV_ALLOWED_TOOLS`; `chat: true` en todas las llamadas con `JAV_ALLOWED_TOOLS`. |
| `src/server/editor/messages.ts` | `agent:launch`, `agent:stopGroup`; `agent:send` construye `SendInput` campo a campo (sin `...msg`). |
| `src/server/main.ts` | Composición: `createRpc(…, { zoneOf: (a, d) => agents.zoneOf(a, d) })`, `createLauncher`, `rpc = { ...createRpc(…), ...createAgentsRpc(…) }`, difusión de `agent:group`, `launcher.dispose()` al apagar. |
| `src/editor/features/agent/launchModel.ts` (nuevo) | Borrador del lanzador (puro): `LaunchDraft`, `initialDraft`, `setMode`, `setCount`, `setPart`, `setRowModel`, `nextCompareModel`, `targetOptions(doc, selection, mode)`, `launchBlocker(draft, ctx)` (motivo o null, orden de «Experiencia» 5), `toLaunchSpec`. |
| `src/editor/features/agent/groupModel.ts` (nuevo) | `groupOf(threads, threadId)` → `{ id, mode, origin, by, members: { threadId, name, label, color, state }[], running }`; `memberState(thread)` (`running|done|error|stopped`: «Detenido» = último `status` del hilo); `runningGroupColors(threads)`; `runningGroupCount(threads)`; `threadSubtitle(thread)`. |
| `src/editor/features/agent/prefs.ts` | `multi: { mode, count, preset }` recordado (partes no). |
| `src/editor/features/canvas/agentColors.ts` (nuevo) | `agentColor(label, threads)` (D3), `AGENT_COLOR_VARS`, `groupZones(threads)` (contenedores de hilos que trabajan con su color). |
| `src/editor/features/canvas/AgentPresence.tsx` | Usa `agentColor(label, threads)`; dibuja los contornos de `groupZones`. |
| `src/editor/styles.css` | Tokens `--color-agent-1…6`. |
| `src/editor/features/agent/MultiLaunch.tsx` (nuevo) | Lanzador. |
| `src/editor/features/agent/GroupBar.tsx` (nuevo) | Barra del grupo. |
| `src/editor/features/agent/AgentSettings.tsx` | `ModelPicker compact`; exporta `MultiPill`. |
| `src/editor/features/agent/Composer.tsx` | Modo grupo: opción del `+`, lanzador, fila, envío `launchAgents`. Si pasa de ~400 líneas, el `+` sale a `ComposerPlusMenu.tsx` (misma tarea). |
| `src/editor/features/agent/AgentChat.tsx` | Monta `GroupBar`; estado `multi` (on/off) junto a `prefs`. |
| `src/editor/features/agent/ThreadMenu.tsx` | Punto y subtítulo de grupo. |
| `src/editor/services/net.ts` | `launchAgents(spec)` (devuelve `ref`), `stopGroup(groupId)`, mensajes `agent:launched` (activa el primer hilo si el `ref` es el pendiente) y `agent:group` (aviso con `pushToast`). |

### Seguridad (jav-security)
- Superficie nueva: método RPC que **lanza procesos con las cuentas del usuario**. Controles en D9 (recursión, quién, límites, presupuesto/tiempo, visible/detenible, datos-no-instrucciones). Los métodos nuevos no se exponen por WS a nadie salvo el editor (`agent:launch` pasa por el mismo `launcher` con origin `editor`, con los mismos límites de 6).
- Sin cambios en `access.ts`, CORS, cabeceras, ni en las banderas de confinamiento; `toolsFor` solo **quita** herramientas con `grouped`.
- La comprobación de zona es defensa real (el RPC rechaza el lote), no solo instrucción; se apoya en que la firma de los métodos que mutan la pone el MCP desde `JAV_AGENT_NAME` (D4). Limitación conocida: un agente de Codex podría leer el disco con su shell de solo lectura (ya documentada); no puede hacer `POST` (sandbox sin red), así que no puede saltarse la firma.
- Prompt injection: el encargo, las partes y los nombres de los contenedores llegan al prompt como datos (`oneLine`, «»). Un documento malicioso no puede hacer que un agente del chat lance agentes (no tiene la herramienta y el RPC lo rechaza).
- Coste: 6 agentes × rondas de crítica desde el editor es decisión de la persona (lo ve y lo detiene); desde el MCP, sin crítica, 1 USD/turno por defecto en Claude y 20 min por agente.
- `.agents.json`: `group` no guarda secretos; `by` es una firma recortada.

### Rendimiento
- 6 procesos a la vez: cada uno con su MCP (≈ 6 procesos Node más). El RPC serializa los lotes por documento (`exclusive`), así que no hay carreras; la cola puede alargar algo cada lote (aceptable).
- Presencia: hasta 6 cursores + 6 contornos (overlay con `transform`); `groupZones` se memoiza por `threads`.
- `agentColor` busca por nombre en ≤ 30 hilos: trivial.

## Tareas
Roles: `ux`, `ui`, `motion`, `security` (servidor, procesos y MCP). Máximo 4 por fase. Cada archivo tiene una sola tarea por fase. Nadie toca `state/store.ts` ni `ui/fields.tsx`. `messages.ts` y `main.ts`: solo T10. `rpc.ts`: solo T5. `runner.ts`, `cli.ts`, `prompts.ts`: solo T4. Los tipos y firmas de D1, D6, D9 y D12 son el contrato: las fases siguientes programan contra ellos.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | security | Modelo de grupo (D1, D2 geometría, D3 `pickColorSlots`, D5, D12): `group.ts` completo; `ChatThread.group`; `toolsFor(…, grouped)`, `SPAWN_TOOLS`, `groupSettings` | `src/core/agents/group.ts` (nuevo), `src/core/agents/chat.ts`, `src/core/agents/settings.ts`, `tests/core/agents/group.test.ts` (nuevo), `tests/core/agents/settings.test.ts` | — |
| T2 | security | Zonas (D4, puro): `zoneViolations`, `pageOpsIn`, `variablePatchViolations`, `zoneMessage` | `src/core/agents/zones.ts` (nuevo), `tests/core/agents/zones.test.ts` (nuevo) | — |
| T3 | ux | Guía `parallel` (D8) y skill pública: sección «Trabajo en paralelo» con las 3 herramientas y sus límites | `src/server/api/guidelines.ts`, `skills/jav-design/SKILL.md` | — |
| T4 | security | Runner (D6) + `grouped` en `cli.ts` + `groupBrief` (D7) | `src/server/agents/runner.ts`, `src/server/agents/cli.ts`, `src/server/agents/prompts.ts`, `tests/server/agents/runner.test.ts` | T1 |
| T5 | security | Comprobación de zona en el RPC (D4): 4.º parámetro `{ zoneOf }` y rechazos en `batch`, `setVariables`, `importKit`, `undo`, `redo` | `src/server/api/rpc.ts`, `tests/server/api/rpc.test.ts` | T2 |
| T6 | ux | Modelos puros del editor: `launchModel.ts`, `groupModel.ts`, `multi` en prefs | `src/editor/features/agent/launchModel.ts` (nuevo), `src/editor/features/agent/groupModel.ts` (nuevo), `src/editor/features/agent/prefs.ts`, `tests/editor/features/agent/launchModel.test.ts` (nuevo), `tests/editor/features/agent/groupModel.test.ts` (nuevo) | T1 |
| T7 | ui | Colores (D3): tokens, `agentColors.ts`, `AgentPresence` con color por agente y contorno del contenedor | `src/editor/styles.css`, `src/editor/features/canvas/agentColors.ts` (nuevo), `src/editor/features/canvas/AgentPresence.tsx`, `tests/editor/features/canvas/agentColors.test.ts` (nuevo) | T1 |
| T8 | security | Lanzador y RPC de agentes (D9, D11): `launcher.ts`, `agentsRpc.ts` | `src/server/agents/launcher.ts` (nuevo), `src/server/api/agentsRpc.ts` (nuevo), `tests/server/agents/launcher.test.ts` (nuevo), `tests/server/api/agentsRpc.test.ts` (nuevo) | T4, T5 |
| T9 | ui | Componentes: `MultiLaunch.tsx`, `GroupBar.tsx`, `ModelPicker compact` y `MultiPill` | `src/editor/features/agent/MultiLaunch.tsx` (nuevo), `src/editor/features/agent/GroupBar.tsx` (nuevo), `src/editor/features/agent/AgentSettings.tsx` | T6, T7 |
| T10 | security | Cableado del servidor: herramientas MCP y `chat: true` (D9), mensajes WS (D12; `agent:send` sin `...msg`), composición en `main.ts`, comprobación en el smoke del MCP | `src/server/mcp.ts`, `src/server/editor/messages.ts`, `src/server/main.ts`, `scripts/smoke-mcp.ts` | T3, T8 |
| T11 | ux | Cableado del editor: modo grupo en el compositor, `GroupBar` en el chat, `ThreadMenu`, red (`launchAgents`, `stopGroup`, `agent:launched`, aviso de `agent:group`) | `src/editor/features/agent/Composer.tsx`, `src/editor/features/agent/ComposerPlusMenu.tsx` (nuevo, si hace falta), `src/editor/features/agent/AgentChat.tsx`, `src/editor/features/agent/ThreadMenu.tsx`, `src/editor/services/net.ts` | T9 |
| T12 | ui | Estados de ui-shots (abajo); skills `jav-app-ui` (lanzador, barra del grupo, tokens `agent-1…6`, `ModelPicker compact`) y `jav-app-ux` (modo grupo del compositor, barra del grupo); AGENTS.md (chat: grupos y zonas; seguridad: `jav_spawn_agents` y sus límites) | `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md`, `AGENTS.md` | T10, T11 |
| T13 | motion | Revisión de movimiento (sección «Diseño visual y movimiento»): un solo `animate-ping`, `motion-reduce` en todo, contorno sin transición; skill `jav-motion` (patrón «Grupo de agentes») | (solo clases) `MultiLaunch.tsx`, `GroupBar.tsx`, `AgentPresence.tsx`; `.claude/skills/jav-motion/SKILL.md` | T11 |
| T14 | security | Auditoría de la superficie nueva con la checklist de jav-security; pruebas de extremo a extremo de los controles de D9 sobre `createAgentsRpc` + `createLauncher` + runner de prueba; skill `jav-security` (fila «Lanzar agentes (MCP)») | `tests/server/agents/spawnSecurity.test.ts` (nuevo), `.claude/skills/jav-security/SKILL.md`; arreglos que encuentre en `launcher.ts`/`agentsRpc.ts` (libres en esta fase) | T10 |

**Fase A en paralelo: T1, T2, T3 · Fase B en paralelo: T4, T5, T6, T7 · Fase C en paralelo: T8, T9 · Fase D en paralelo: T10, T11 · Fase E en paralelo: T12, T13, T14.**

(T3 escribe la guía desde D8/D9 sin depender del código. T11 programa contra el protocolo de D12 sin esperar a T10; la prueba de punta a punta la hace T12 con capturas. T13 y T14 no comparten archivos con T12.)

### Pruebas (`node:test`, en `tests/`)
- `core/agents/group.test.ts` (T1): `parseLaunchSpec` — 0 y 7 agentes rechazados con mensaje; `split` sin parte rechazado; parte con saltos de línea/control/emoji limpiada y recortada a 80; `task` vacía rechazada; `target` desconocido rechazado; `compare` ignora partes. `parseThreadGroup`: forma válida, color fuera de 0…5 / `index ≥ size` / modo desconocido → `undefined`. `pickColorSlots([], 3)` = [0,1,2]; con [0,2] ocupados y n = 2 → [1,3]; con los 6 ocupados → ciclo. `containerName` recorta a 60. `providerOfModel` (claude, codex, desconocido → null). `planContainers`: 3 pantallas Escritorio desde `rightEdge` 1000 → x = 1120, 2680, 4240, y = 0, 1440 × 1024, nombres; secciones → ops `insert` con `parent`, `width:"fill"`, `height:"hug"`, `minHeight:240`, en orden.
- `core/agents/settings.test.ts` (T1): `toolsFor(…, true)` sin `jav_undo`, `jav_import_kit`, `jav_create_document`, `jav_open_document` aunque el nivel sea `documents`; Crítico agrupado = `READ_TOOLS`; ninguna combinación (roles × niveles × plan × export × grouped) devuelve algo de `SPAWN_TOOLS`. `groupSettings`: plan → false, documents → design, read → error.
- `core/agents/zones.test.ts` (T2, con `applyOps` real): insertar dentro del contenedor → []; `update` del propio contenedor (tamaño) → []; `update` de un hermano fuera → [id]; `move` de fuera hacia dentro → [id]; `move` de dentro hacia fuera → [id]; `delete` del contenedor → [contenedor]; `update` de `instancia/hijo` dentro → []; de un maestro de componente fuera → [id]; `pageOpsIn` con cada op de página; `variablePatchViolations`: nueva → []; existente cambiada / borrada (`null`) → [nombre]; `themes` presente → violación.
- `server/agents/runner.test.ts` (T4, `TestRunner`): `reserveNames(3)` distintos y libres; `sendGrouped` crea hilo con `group`, `agentName` dado, rol designer, plan apagado, primer mensaje = encargo y texto del turno con el bloque de D7; los argumentos lanzados (Claude y Codex) no incluyen `jav_undo` ni `jav_spawn_agents` y conservan `--tools ""`, `dontAsk`, `--setting-sources project`, `read-only`, `--ignore-user-config`; `send` con `group`/`agentName` en el input los ignora; `zoneOf` por nombre y documento (otro documento → null; hilo sin grupo → null); `stopGroup` llama a `stop` de los que trabajan; `.agents.json` con `group` inválido → hilo sin `group`.
- `server/api/rpc.test.ts` (T5): con `zoneOf` doble: lote dentro → commit; lote fuera → rechazo con el texto de D4 y documento sin cambiar (revisión igual); op de página → rechazo; `setVariables` nueva → ok, existente → rechazo; `importKit`/`undo` con zona → rechazo; firma «Tú» o sin zona → todo como antes (pruebas existentes intactas).
- `editor/features/agent/launchModel.test.ts` (T6): `setCount` 1…6 (topes); en compare el modelo añadido no repite mientras haya libres; `targetOptions` ofrece «Secciones dentro de «X»» solo con un frame vertical seleccionado y en split; `launchBlocker` en el orden de «Experiencia» 5 (cada motivo); `toLaunchSpec` (rol, partes recortadas, `target`).
- `editor/features/agent/groupModel.test.ts` (T6): `groupOf` ordena por `index`, cuenta `running`; `memberState` (running, done, error, stopped por el estado «Detenido»/«Tiempo agotado»); `threadSubtitle` para split, compare y hilo suelto; `runningGroupColors`.
- `editor/features/canvas/agentColors.test.ts` (T7): hilo de grupo color 2 → `var(--color-agent-3)` para «Nova · Diseñador» y «Nova · Crítico»; hilo suelto → color por rol; externo → `var(--color-agent)`; `groupZones` solo de hilos que trabajan en el documento abierto.
- `server/agents/launcher.test.ts` (T8, runner de prueba + rpc real sobre un `DocStore` temporal): lanzar 3 en split crea 3 frames en un lote y 3 hilos con `zoneId` = esos frames y colores libres; target sections con padre sin layout → error y **ningún** hilo ni frame; si el lote de contenedores falla, no hay hilos; tope de 6 trabajando (4 + 3 → error con el texto); un grupo MCP vivo → segundo rechazado; MCP: `budgetUsd` por defecto 1, máx. 5, review 0, deadline a 20 min con reloj inyectado → `stop` y estado «Tiempo agotado (20 min)»; `stopGroup` limpia temporizadores; `dispose()` los limpia todos.
- `server/api/agentsRpc.test.ts` (T8): `chat: true` → rechazo; `agent` de un hilo del chat → rechazo; editor desconectado → rechazo; `enabled: false` → rechazo; `agentsStatus`/`stopAgents` de un grupo `origin: "editor"` → «Ese grupo no existe»; `waitSeconds` > 50 recortado; `summary` recortado a 1000.
- `server/agents/spawnSecurity.test.ts` (T14): los seis controles de D9 de punta a punta; un subagente lanzado (su `JAV_ALLOWED_TOOLS`) no contiene ninguna de `SPAWN_TOOLS`; `task` que empieza por `--` llega solo por stdin (no en `args`).
- `scripts/smoke-mcp.ts` (T10): `listTools` sin `JAV_ALLOWED_TOOLS` incluye las 3 herramientas; con `JAV_ALLOWED_TOOLS=jav_get_state` no aparecen (ni desactivadas).

### Estados de `scripts/ui-shots.ts` (T12)
Siembran hilos con `group` en el `.agents.json` aislado (como `seedMarkdownThread`) y contenedores por RPC; ninguno lanza agentes reales:
- `agent-multi-split`: modo grupo, Repartir, 3 agentes, partes «Cabecera», «Precios», vacía; Lanzar con `data-tip` «Escribe la parte de cada agente».
- `agent-multi-compare`: Lado a lado, 3 agentes con 3 modelos distintos; «Dónde» abierto.
- `agent-multi-sections`: frame con auto layout vertical seleccionado → «Secciones dentro de «…»» por defecto.
- `agent-multi-narrow`: panel 320, 6 agentes en Repartir → sin scroll horizontal (`scrollWidth ≤ clientWidth` en el lanzador y en cada fila), píldoras de modelo sin truncarse por debajo de 56 px.
- `agent-plus-multi`: menú `+` con «Varios agentes…»; con un hilo abierto, la opción no disponible y su motivo.
- `agent-group-bar`: grupo de 4 (trabajando, trabajando, terminado, error) → resumen «Repartir · 4 agentes» + «2 trabajando» con un único `animate-ping` en toda la barra; chips con su estado; «Detener a …» solo en los dos que trabajan; «Detener todos» visible.
- `agent-group-narrow`: 6 chips a 320 px → fila con scroll horizontal, barra de una sola línea.
- `agent-group-canvas`: 3 hilos de grupo trabajando + presencia sembrada por RPC con sus firmas → 3 cursores de 3 colores distintos (lee `background` de las etiquetas) y 3 contornos discontinuos sobre sus contenedores.
- `agent-group-threads`: menú de conversaciones con punto de color y subtítulo «Repartir · Cabecera · Claude · …».
- `agent-group-toast`: mensaje `agent:group` simulado → aviso «Un agente externo lanzó 3 agentes» con «Ver» y «Detener todos».

## Criterios de aceptación
- [ ] Desde el editor se lanzan de 1 a 6 Diseñadores en una petición, en Repartir (una parte cada uno) o Lado a lado (un modelo cada uno); cada uno recibe un frame reservado con su nombre, creado por el servidor en un solo lote (un ⌘Z lo quita).
- [ ] Un lote de un agente de grupo que toca algo fuera de su contenedor, páginas, variables existentes, kits o deshacer se rechaza entero con el mensaje de D4 (pruebas de T2 y T5).
- [ ] Cada agente del grupo tiene su color (tokens `agent-1…6`) en cursor, etiqueta, contorno de su contenedor, barra del grupo, lanzador y conversaciones; los hilos sueltos y los externos se ven como antes.
- [ ] «Detener a Nova» detiene a uno; «Detener todos» detiene el grupo; lo hecho se queda y se deshace con ⌘Z.
- [ ] `jav_spawn_agents`, `jav_agents_status` y `jav_stop_agents` funcionan para un agente externo y no existen para los agentes del chat; todos los controles de D9 tienen prueba (T8, T14) y el smoke del MCP lo comprueba (T10).
- [ ] Banderas de confinamiento de Claude y Codex sin cambios (prueba de T4); el Crítico sigue solo con `READ_TOOLS`.
- [ ] `npm run typecheck && npm test` limpios (incluido `architecture.test.ts`); `npx tsx scripts/smoke-mcp.ts` limpio; estados de T12 sin errores de JS; `Composer.tsx` ≤ ~400 líneas.
- [ ] Skills (`jav-app-ui`, `jav-app-ux`, `jav-motion`, `jav-security`, `skills/jav-design`) y AGENTS.md al día; TASKS.md 2.1 marcado con el commit.

## Preguntas abiertas
Ninguna bloqueante. Las decisiones están en «Decisiones tomadas» (D1–D12); si la persona quiere otra cosa, lo más fácil de cambiar es: tamaños de `SCREEN_PRESETS`, colores de D3, topes de D9 (6 trabajando, 1 USD, 20 min) y si `jav_spawn_agents` debe pedir confirmación en el editor (hoy: aviso visible con «Detener todos», sin confirmación).
