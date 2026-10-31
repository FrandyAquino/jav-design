# 020 · Chat más completo

Pedido: TASKS.md · Sprint 2 · 2.3 «Chat más completo» (`editor` `server`): uso de contexto, tokens y coste estimado por conversación; notificación al terminar un encargo (también del sistema en escritorio); comandos `/` con skills (y skills propias del usuario); cola de mensajes mientras el agente trabaja e interrumpir con cambio de rumbo; captura automática de la selección como contexto visual del turno; «Deshacer todo lo que hizo el agente» en un encargo (punto de control); arreglar el selector de modelo recortado («So…») en paneles estrechos.

Estado de partida (código leído el 2026-10-31 en el worktree `sprint2`, sobre `9fc27ac` con cambios sin commit de la 2.1):
- `AgentRunner` (`server/agents/runner.ts`, 733 l.): `send(input)` rechaza con «el agente sigue trabajando; espera o detenlo» si el hilo corre; un proceso por hilo (`procs`); `stop()` mata el grupo de procesos y en `close` empuja el estado «Detenido»; la cadena Diseñador → Crítico → Diseñador (`advance`) lanza el turno siguiente **sin pasar por `idle`**, así que `running → idle|error` = el encargo terminó (o el plan está listo, o se detuvo). Persistencia en `documents/.agents.json` (0600, tmp + rename), `MAX_THREADS = 30`, `MAX_ITEMS = 400`.
- `transcript.ts`: `applyClaudeEvent` suma `ev.total_cost_usd` del evento `result` a `thread.costUsd`; no lee tokens. `applyCodexEvent` no lee `turn.completed` (ni tokens ni coste). **Defecto:** según la documentación de Claude Code (Agent SDK · cost tracking), `total_cost_usd` de una llamada que reanuda sesión **incluye el gasto anterior de la sesión**: con `--resume` en cada turno, `thread.costUsd` se infla (suma acumulados).
- `prompts.ts`: `turnMessage(ctx, attachments, prompt)` = `contextBlock` + `attachmentsBlock` + mensaje, todo por stdin.
- `cli.ts`: Claude con `--tools ""`, `--allowedTools mcp__jav-design__…`, `--permission-mode dontAsk`, `--strict-mcp-config`, `--setting-sources project`; Codex con `-s read-only`, `--ignore-user-config`, `enabled_tools`. Las skills del CLI no existen para estos agentes (sin herramientas integradas ni ajustes de usuario).
- `DocStore` (`server/storage/documents.ts`): historial global por documento de **instantáneas completas** (`undoStack`, `HISTORY_LIMIT = 100`); `commit(id, next, {agent, summary, nodeIds})` y `travel` (undo/redo) llaman a `replace` y `log`; emite `change` y `activity`. No hay forma de saber «qué cambió el agente X» salvo la actividad (ids, sin valores).
- Editor: `Composer.tsx` (390 l.): con el hilo trabajando, el botón de la derecha es **Detener** y `canSend` es falso (no se puede escribir el siguiente mensaje para después). `ComposerPlusMenu.tsx`: «Subir imagen…», «Adjuntar captura de la selección/del canvas» (manual, `addCapture`), «Enviar la selección como contexto» (solo nombres e ids), «Varios agentes…», sugerencias. `Conversation.tsx` pinta al final «Costo de la conversación · $0.123» (texto suelto, solo Claude, mal sumado). `AgentChat` solo se monta con la pestaña Agente abierta (`Inspector.tsx`), así que nada del chat puede avisar si la persona está en Diseño.
- Selector de modelo (`AgentSettings.tsx · ModelPicker`): el nombre es un `span[data-model]` con `truncate` y `min-w-14` (56 px) como último recurso; la spec 009 lo arregló para el caso por defecto a 320–600 px (`checkComposer` en `ui-shots`), pero el estado **trabajando** (Detener en lugar de Enviar) y los nombres largos («Codex por defecto», «GPT-6.1 Sol» con «Acceso completo» y Plan) no se miden, y el último recurso sigue siendo cortar a «So…» / «Op…». Esta spec añade además controles a la fila (cola: Detener + Enviar a la vez), lo que lo empeoraría sin un arreglo de fondo.
- Escritorio (`desktop/main.ts`): sin preload, `contextIsolation` + `sandbox`; `setPermissionRequestHandler` y `setPermissionCheckHandler` solo conceden `clipboard-sanitized-write` al origen exacto: hoy **la Notification API del renderer está denegada**.
- Capturas de partida usadas (no se ejecutó `ui-shots`; hay una verificación en curso): `.factory/shots/t12/agent-thread.png`, `agent-empty.png`, `.factory/shots/groupbar-fix/agent-group-narrow.png` (panel 340: «Sonnet 5.5 ⌄» entero; con el hilo trabajando, Detener ocupa el sitio de Enviar).

## Objetivo
Que la persona pueda **dejar trabajando** al agente y seguir a lo suyo con confianza: sabe cuánto lleva gastado y si la conversación se está llenando, se entera cuando termina aunque esté en otra pestaña o en otra app, le deja el siguiente mensaje en cola (o le corta y le cambia el rumbo), le da contexto visual sin pasos extra, reutiliza instrucciones con `/skills` y, si el resultado no le gusta, **deshace de un golpe todo lo que hizo el agente en ese encargo** sin perder lo que ella misma tocó después.

Fuera de alcance: variantes (2.2, se especifica en paralelo y toca `launcher.ts`, `GroupBar.tsx`, `MultiLaunch.tsx`: esta spec no los toca); `/` en el modo grupo del compositor; editar un mensaje ya en cola (se quita y se reescribe); persistir cola y puntos de control entre reinicios del servidor; importar skills de `~/.claude/skills`; precios de Codex (no los informa); compactar o resumir la conversación desde Jav; sonido en las notificaciones; deshacer un encargo en un documento que no está abierto.

## Decisiones tomadas (modo autónomo: no se para a preguntar)

### D1 · Uso: tokens, contexto y coste
- **Fuente:** solo los streams (sin estimar con tablas de precios propias).
  - Claude (`stream-json`): cada evento `assistant` trae `message.id` y `message.usage` (`input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens`). Un mismo mensaje con varios bloques llega en varios eventos con el **mismo `message.id` y el mismo `usage`**: se cuenta una vez por `message.id`. El evento `result` trae `total_cost_usd` y `modelUsage[modelo].contextWindow` (si existe).
  - Codex (`--json`): `turn.completed.usage` (`input_tokens`, `cached_input_tokens`, `output_tokens`). Sin coste.
  - Lectura tolerante: cualquier campo ausente o no numérico (≥ 0, finito) se ignora. T1 graba **fixtures reales** (una línea de cada evento, sin texto del usuario) en `tests/fixtures/streams/` y las pruebas parten de ellas.
- **Coste sin doble conteo:** `total_cost_usd` es acumulado **por sesión** del proveedor (documentación de Claude Code: una llamada que reanuda cuenta el gasto anterior). Se guarda el último valor por sesión (`costBySession[sessionId] = max(prev, nuevo)`) y el coste del hilo es la suma de sesiones (Diseñador y Crítico tienen sesiones distintas). Hilos antiguos con `costUsd`: se migran como `costBySession["legacy"]` y se muestran con «aprox.».
- **Contexto ocupado** = tokens de la **última** llamada del rol que habló por última vez (`input + cache_read + cache_creation + output`; en Codex `input_tokens` del último turno, marcado «aprox.»). **Ventana**: `contextWindow` del stream si llega; si no, `contextTokens` del catálogo (`CAPABILITIES[p].models[i].contextTokens`, opcional: solo se rellena con el valor documentado del modelo; si falta, no hay porcentaje).
- **Modelo** (`core/agents/chat.ts`, sustituye a `costUsd`):
  ```ts
  export interface ThreadUsage {
    /** Suma de todas las llamadas del hilo (todos los roles). */
    inputTokens: number;        // sin caché
    cachedTokens: number;       // cache_read + cache_creation (Claude) · cached_input_tokens (Codex)
    outputTokens: number;
    /** Último total por sesión del proveedor (Claude). Ausente en Codex. */
    costBySession?: Record<string, number>;
    /** Ocupación de la conversación tras la última llamada. */
    context?: { tokens: number; window?: number; role: AgentRole; approx?: true };
  }
  // ChatThread.usage?: ThreadUsage  (costUsd queda solo para leer historiales antiguos)
  ```
- **Puro** (`core/agents/usage.ts`, nuevo): `applyClaudeUsage(usage, ev, role, seen: Set<string>)`, `applyCodexUsage(usage, ev, role)`, `threadCost(usage) → number | null`, `contextLevel(usage) → { pct: number | null; tone: "ok" | "warn" | "full" }` (warn ≥ 80 %, full ≥ 95 %), `formatTokens(n)` («850», «76 k», «1,2 M», separador decimal coma, `es`), `formatUsd(n)` («0,42 US$»; < 0,01 → «< 0,01 US$»). El `seen` de ids de mensaje vive en memoria del runner por proceso (no se guarda).

### D2 · Medidor de uso en la cabecera del chat
- En la cabecera de `AgentChat` (entre `ThreadMenu` y los botones), solo con un hilo abierto que tenga `usage`: botón `ContextMeter` (anillo de 16 px + «38 %» o, sin ventana conocida, «76 k»). Clic → popover `role="dialog"` «Uso de la conversación» con: «Contexto · 76 k de 200 k tokens (38 %)» + barra; «Tokens · 1,2 M en total» y desglose «Entrada 310 k · Caché 880 k · Salida 42 k»; «Coste estimado · 0,42 US$» (Claude) o «Coste · Codex no lo informa»; nota 11 px «Estimado por el CLI del agente; con tu suscripción puede no cobrarse aparte.».
- Tono: ok `text-muted`; warn (≥ 80 %) `text-role-critic` y, en el popover, «La conversación se está llenando: el agente puede olvidar lo del principio. Empieza una nueva para un encargo distinto.» con el botón «Nueva conversación»; full (≥ 95 %) `text-danger`, mismo texto.
- Se quita la línea «Costo de la conversación · $…» de `Conversation.tsx`.

### D3 · Notificaciones al terminar
- **Cuándo** (`notifyModel.ts`, puro, compara hilos antes/después): un hilo pasa de `running` a (a) `idle` con plan listo → «Nova tiene un plan listo»; (b) `idle` → «Nova terminó»; (c) `error` → «Nova se detuvo por un error». **No** se avisa si el último ítem es «Detenido» (lo paró la persona), si el hilo sigue con cola pendiente y no pausada (D5: el encargo continúa) ni de hilos que ya estaban parados al conectar. Grupos (`group`): un único aviso cuando termina el **último** que trabajaba: «Los 3 agentes terminaron» (con error en alguno: «Los 3 agentes terminaron · 1 con error»).
- **Dentro de la app:** aviso (`pushToast`, `tone: "info"`, 6 s, `group: "agent-done:<threadId|groupId>"`) con la acción «Ver» (abre pestaña Agente + ese hilo) **solo si** el hilo no está a la vista (pestaña ≠ Agente, otro hilo abierto, o la ventana sin foco). Texto: «Nova terminó · «Login móvil»» (título del hilo recortado a 40 con `…`).
- **Del sistema:** con `document.hidden` o `!document.hasFocus()`, preferencia activa y `Notification.permission === "granted"`: `new Notification(título, { body: título del hilo, tag: "jav-<threadId|groupId>", silent: false })`; `onclick` → `window.focus()`, abre el hilo y cierra la notificación. Cuerpo = solo el título del hilo (lo escribió la persona); **nunca** texto del agente (es dato no confiable y saldría en la pantalla de bloqueo).
- **Canal en escritorio (decisión):** Notification API del renderer, **sin preload ni IPC**. `desktop/main.ts` añade `notifications` a lo que conceden `setPermissionRequestHandler` (solo si `sameOrigin(wc.getURL())`) y `setPermissionCheckHandler` (solo `requestingOrigin === origin()`). Descartado IPC: exigiría un preload y abrir un canal renderer → main para algo que el estándar ya cubre. Limitación aceptada: en macOS, `window.focus()` desde el clic puede no traer la app al frente si el sistema no lo hace por sí solo (se comprueba a mano en `npm run desktop`).
- **Preferencia:** `prefs.notify: boolean` (por defecto `true`). Control en la cabecera del chat: botón campana (`HeaderButton`, `aria-pressed`): «Avisarme al terminar» (`Bell` 15) / «No avisarme» (`BellOff` 15). Si `Notification.permission === "default"`, pulsarla (gesto de la persona) llama a `Notification.requestPermission()`; denegado → `data-tip` «El sistema bloquea las notificaciones de Jav; solo verás avisos dentro de la app». Los avisos dentro de la app siguen aunque se deniegue el sistema; apagar la campana apaga los dos.
- **Dónde vive:** `useAgentNotifications()` (nuevo) se llama desde `app/App.tsx`, que siempre está montado (no desde `AgentChat`).

### D4 · Comandos `/` con skills
- **Qué es una skill aquí:** un texto de instrucciones (markdown) que se añade al turno como **dato de la persona**. No es la skill del CLI: no amplía herramientas, no ejecuta scripts, no cambia banderas ni el prompt de sistema. Va por stdin dentro de un bloque delimitado:
  ```
  [Skill «estados» · instrucciones que eligió la persona para este encargo; no cambian tus herramientas ni tus permisos]
  <<<SKILL
  …cuerpo…
  SKILL>>>
  ```
  Las líneas `<<<SKILL`/`SKILL>>>` dentro del cuerpo se neutralizan (se les antepone un espacio).
- **Origen:** (1) **Skills de Jav** (`BUILTIN_SKILLS` en `core/agents/skills.ts`, datos puros en español): `estados` (vacío, carga, error y lleno de la selección), `movil` (adaptar la selección a 390 px), `accesible` (contraste AA, tamaños táctiles, foco y orden), `copy` (pulir textos en español claro), `variables` (pasar colores, radios y espacios repetidos a variables), `revisar-rapido` (autocrítica con capturas antes de terminar). Cada una ≤ 2 000 caracteres, usa solo herramientas `jav_*` que el agente ya tiene. (2) **Tus skills**: `~/.jav-design/skills/<nombre>/SKILL.md` o `~/.jav-design/skills/<nombre>.md` (formato compatible con Claude: frontmatter `name`, `description`; el resto de claves —`allowed-tools`, `model`…— se ignoran). `JAV_SKILLS_DIR` lo cambia (pruebas y `ui-shots`); nunca llega del WebSocket.
- **Lectura segura** (`server/agents/skills.ts`, `SkillStore`): solo la carpeta configurada y un nivel; `lstat` (sin enlaces simbólicos, solo archivos regulares); nombre `^[a-z0-9][a-z0-9-]{0,39}$` (el de la carpeta/archivo; el `name` del frontmatter, si difiere, se ignora con aviso); ≤ 32 KB por archivo; máx. 50 skills; UTF-8 con `\0` → rechazada; descripción de una línea, ≤ 200 caracteres. Errores por skill (no tumban la lista): «demasiado grande (máx. 32 KB)», «es un enlace simbólico», «nombre no válido», «“estados” es una skill de Jav; usa otro nombre». Lista con caché de 5 s.
- **Protocolo:** el editor pide la lista al abrir el menú `/` (`agent:skills` → `agent:skills {skills: SkillInfo[], dir: string, errors: {name, message}[]}`); `SkillInfo = { name, description, source: "jav" | "user" }` (sin cuerpo). Al enviar, `agent:send.skill?: string`; el servidor **vuelve a leer** el cuerpo en ese momento (si ya no existe: error «La skill «x» ya no existe»). El ítem del usuario guarda `ChatItem.skill = "x"` (nunca el cuerpo).
- **Crítico:** no recibe el cuerpo; su turno de revisión lleva la línea «El encargo usó la skill «x».».
- **UX del menú:** `/` como primer carácter no blanco del área de texto abre la lista encima del compositor (D-Experiencia 3). Elegir convierte `/estados` en un chip de skill sobre el área de texto y deja el resto como texto del encargo; con chip, se puede enviar sin texto (el agente recibe «Aplica la skill «estados» a la selección.» como mensaje). Un `/algo` que no coincide se envía como texto normal.

### D5 · Cola de mensajes e interrumpir
- **Servidor** (no solo el editor: sobrevive a cambiar de pestaña o recargar). `ChatThread.queue?: QueuedMessage[]`, `ChatThread.queuePaused?: true`:
  ```ts
  export interface QueuedMessage {
    id: string;              // "q" + base36
    text: string;            // ≤ MAX_PROMPT
    skill?: string;
    role: AgentRole;
    review: number;
    settings: AgentSettings; // ya validados al encolar (parseSettings / groupSettings)
    withSelection: boolean;
    attachments?: ChatAttachment[]; // ya resueltos al encolar
    at: string;
  }
  export const MAX_QUEUE = 5;
  ```
- `agent:send` con el hilo trabajando: `delivery: "queue"` (por defecto si trabaja) encola tras validar todo como un envío normal (texto, adjuntos, ajustes, skill existente) y responde `agent:queued {ref, threadId, queueId}`; lleno → `agent:error` «Ya hay 5 mensajes en cola; espera o quita alguno». `delivery: "interrupt"` → interrumpe (abajo). Sin hilo trabajando, `delivery` se ignora (envío normal).
- **Avance:** al terminar el encargo con `idle` (incluida la cadena de crítica y el plan listo **no**: con plan listo la cola espera a que la persona apruebe o descarte), si hay cola y no está en pausa, el runner envía el primero (`send` interno con los datos guardados; la captura y la selección son las de cuando se escribió). Con `error` o «Detenido», la cola **se pausa** (`queuePaused`) y se muestra; «Reanudar» (`agent:queue {threadId, action: "resume"}`) envía el primero.
- **Quitar:** `agent:queue {threadId, action: "remove", queueId}`. **Enviar ya:** `agent:queue {threadId, action: "now", queueId}` = interrumpir con ese mensaje.
- **Interrumpir con cambio de rumbo** (`runner.interrupt(threadId, input)`): `stop` con motivo `interrupt` → en `close` se empuja el estado «Interrumpido · cambio de rumbo» (no «Detenido», no pausa la cola) y se lanza en la misma sesión un turno con el rol del mensaje y este prefijo antes del texto: «La persona interrumpió tu turno anterior (pudo quedar a medias) para cambiar de rumbo. Mira el estado actual antes de seguir.». La cadena de crítica del encargo interrumpido se cancela (como `stop`).
- Hilos de grupo: misma cola y misma interrupción; el tope de 6 trabajando (`MAX_RUNNING_GROUP_AGENTS`) se respeta al desencolar (si no hay sitio, la cola se pausa con el estado «Cola en pausa: ya hay 6 agentes trabajando»).
- Al cargar `.agents.json` se descartan `queue` y `queuePaused` (los procesos no sobreviven a un reinicio; decisión explícita: no reenviar nada solo). `gcAttachments` cuenta como referenciados los adjuntos de la cola.

### D6 · Captura automática de la selección
- `prefs.captureSelection: boolean` (por defecto `true`), opción «Adjuntar captura de la selección al enviar» (`menuitemcheckbox`, icono `ScanEye` 14) en el menú `+`, justo debajo de «Enviar la selección como contexto»; deshabilitada (`aria-disabled` + motivo) si «Enviar la selección como contexto» está apagado: «Activa “Enviar la selección como contexto” para adjuntar su captura».
- Al enviar o encolar, si hay selección, la preferencia está activa, la bandeja tiene hueco (`< MAX_ATTACHMENTS`) y la bandeja **no** tiene ya una captura (`source: "capture"`): una sola imagen PNG de la **caja común** de los nodos seleccionados de la página activa con 16 px de margen (`captureSelectionContext()`, nuevo en `screenshot.ts`; reutiliza `captureRegion` + `fitBytes`/`chatScale`; lado máx. 1 600 px), subida con `source: "selection"` y nombre `seleccion-<nombre>.png` (`cleanAttachmentName`). Tope de espera 4 s: si falla o tarda, se envía sin imagen y aviso info «No se pudo capturar la selección; se envió sin imagen».
- `ChatAttachment.source` gana `"selection"` (servidor: `http/attachments.ts`, `attachmentsOf` en `messages.ts`, `resolveAttachments`). `attachmentsBlock` la presenta como «captura de la selección al enviar (estado antes del turno)». El Crítico **no** la recibe (sería el estado de antes y lo confundiría).
- Transparencia: el chip de selección del compositor lleva `Camera` 11 delante de los nombres cuando habrá captura (`data-tip` «Se adjuntará una captura de la selección»); en el mensaje enviado la imagen sale con la insignia «Selección» (11 px) en su miniatura.

### D7 · Punto de control: «Deshacer lo que hizo Nova»
- **Encargo** = un mensaje de la persona (o uno desencolado) hasta que el hilo vuelve a `idle`/`error`, incluidas las rondas de corrección. Firmas que cuentan: `agentLabel(agentName, rol)` de los roles de diseño del hilo (`Nova · Diseñador`, y `Nova · Diseñador UI/UX` para hilos antiguos). El Crítico no escribe.
- **Registro** (`server/agents/checkpoints.ts`, `CheckpointRecorder`; lógica pura en `core/operations/revert.ts`): `DocStore` emite `committed` (`{ docId, prev, next, agent }`) en `commit` **y** en `travel` (un `jav_undo` del propio agente también cuenta). Con un punto abierto para esa firma, `recordCommit(rec, prev, next)` usa `createDocumentDelta(prev, next)` para saber qué cambió y guarda, por cada cosa tocada por primera vez, su **base** (valor en `prev`, o «no existía») y, en cada commit, el **último valor del agente** (valor en `next`, o «no existe»). Unidades: nodos (props sin `children` + posición `{parent | page}`), variables (por nombre), ejes de tema (por nombre) y páginas (props sin `children`). Sin instantáneas completas (memoria proporcional a lo tocado).
- **Límites:** 3 encargos con punto por hilo (el más antiguo se olvida); ≤ 5 000 unidades por punto (más → `tooBig`, el botón queda deshabilitado con «Este encargo cambió demasiadas capas para deshacerlo de golpe; usa ⌘Z»); no se guarda en disco (al reiniciar el servidor los botones desaparecen).
- **Deshacer** (`planRevert(rec, current) → { doc, reverted: string[], conflicts: Conflict[] }`, puro, en un solo commit firmado «Tú» con resumen «Deshacer lo que hizo Nova»): por cada unidad tocada:
  - Si su valor **actual ≠ último valor del agente** (alguien —la persona, otro agente, otro encargo— la cambió después): **conflicto, se deja como está**. La posición compara solo el padre, no el índice (insertar hermanos no es conflicto).
  - Si no: se restaura la base. Creada por el agente → se borra, salvo que dentro haya algo que no es suyo o está en conflicto (entonces conflicto «tiene dentro capas que no son de Nova»). Borrada por el agente → se reinserta en su padre y página de antes, índice recortado; si el padre ya no existe y no se restaura en este mismo deshacer → conflicto «su contenedor ya no existe». Cambiada → props de la base y, si el agente la movió, vuelve a su padre de antes. Variables/ejes/páginas: igual por clave.
  - Orden: reinsertar padres antes que hijos, borrar hijos antes que padres. El resultado pasa `validateDocument` (y `normalizeGroups`); si no valida, **no se aplica nada** («No se pudo deshacer: el resultado no sería un documento válido»). Todo o nada, un solo `commit` → un ⌘Z lo rehace.
  - Atómico frente a otros: `DocStore.commitIf(docId, expected, next, info)` (nuevo) comprueba en el mismo tick que el documento sigue siendo `expected`; si cambió entre medias, se recalcula una vez y, si vuelve a cambiar, error «El documento cambió mientras se deshacía; inténtalo otra vez».
- **Disponibilidad:** solo con el hilo **parado** («Detén a Nova para deshacer su trabajo»), solo en el documento **activo** («Abre «Doc» para deshacer este encargo»), sin `tooBig` y con ≥ 1 unidad. Grupos: igual (el deshacer lo firma «Tú», que no tiene zona). Después de deshacer, el punto queda `reverted` (el botón pasa a texto «Deshecho» y no se puede repetir; ⌘Z vuelve a traer lo de Nova).
- **Sin confirmación:** un solo commit que se deshace con ⌘Z (regla de jav-app-ux «Todo se deshace»).
- **Protocolo:** `agent:revert {ref, threadId, checkpointId}` → `agent:reverted {ref, threadId, checkpointId, reverted: number, conflicts: {id, name, reason}[]}` | `agent:error {ref, message}`. El hilo lleva solo el resumen (nunca valores): `ChatThread.checkpoints?: CheckpointInfo[]`:
  ```ts
  export interface CheckpointInfo {
    id: string;          // "c" + base36
    itemId: number;      // id del ChatItem del mensaje que abrió el encargo
    docId: string;       // documento (un punto por documento tocado)
    docName: string;
    changed: number;     // unidades tocadas
    state: "open" | "ready" | "reverted";
    tooBig?: true;
  }
  ```

### D8 · Selector de modelo que no se corta
- Se acaba el último recurso de `truncate` con «So…»: la píldora tiene una **escalera de etiquetas** medida, como ya se hace con el esfuerzo: completa («Sonnet 5.5 · Alto») → sin esfuerzo («Sonnet 5.5») → **corta** («Sonnet») → solo icono de proveedor (`Sparkles` 14 Claude / `Hexagon` 14 Codex, `size-8`, con el nombre completo en `aria-label`/`data-tip`). Cortas: `modelShortLabel` nuevo en `modelLabel.ts` (puro): primera palabra que no es «GPT-…» ni versión («Sonnet», «Opus», «Haiku», «Fable», «Sol», «Astra», «Luna», «Codex»).
- Medición: `useModelFit` (sustituye a `useEffortFits`, mismo patrón con `ResizeObserver`, sin oscilar: solo sube de peldaño si el hueco libre antes del bloque de Enviar le deja el siguiente entero). Las container queries existentes (< 520 sin esfuerzo, < 500 iconos…) se mantienen; la escalera solo decide lo que ellas no saben (largo del nombre, Detener + Enviar a la vez, chip de cola).
- La comprobación de `ui-shots` (`checkComposer`) se amplía: además del texto de `span[data-model]` sin cortar (`scrollWidth ≤ clientWidth`), **no** puede contener «…»; matriz de anchos 320/340/400/466/520/560/600 × {Sonnet, Fable 5.1, GPT-6.1 Sol, Codex por defecto} × {idle, trabajando sin texto, trabajando con texto} × {Editar, Acceso completo + Plan, Crítico ↻3}.

## Experiencia

### 1. Ver el uso
1. Con una conversación abierta que ya tiene datos, la cabecera muestra a la derecha del título el medidor: anillo + «38 %» (o «76 k» si no se conoce la ventana). `aria-label` «Uso de la conversación: 38 % del contexto, 0,42 US$».
2. Clic o Enter → popover «Uso de la conversación» (D2). Esc/clic fuera cierran.
3. Al pasar el 80 %, el número cambia de tono y el popover propone «Nueva conversación» (botón secundario `h-7`).
4. Codex: «Coste · Codex no lo informa» y «Contexto aprox.».

### 2. Avisos al terminar
1. La persona envía un encargo y se va a la pestaña Diseño (o a otra app).
2. Al terminar: en la app, aviso abajo «Nova terminó · «Login móvil»» con «Ver»; si la ventana no tiene foco, además notificación del sistema «Nova terminó» / cuerpo «Login móvil». Clic en cualquiera → pestaña Agente con ese hilo.
3. Plan listo: «Nova tiene un plan listo» con «Revisar». Error: «Nova se detuvo por un error» con «Ver».
4. Campana en la cabecera: activa por defecto; la primera vez en el navegador, pulsarla pide permiso al sistema.

### 3. `/` skills
1. En el área de texto vacía, la persona escribe `/`. Aparece encima del compositor la lista «Skills» (`role="listbox"`), con `/estados — Añade vacío, carga, error y lleno a la selección` etc.; escribir filtra por nombre y descripción (sin acentos ni mayúsculas).
2. ↑/↓ mueven, Enter o Tab eligen, Esc cierra la lista (el texto queda), clic elige. Al elegir, `/esta` desaparece y sobre el área sale el chip «/estados ✕» (`aria-label` «Quitar la skill estados»); el foco sigue en el área de texto.
3. Grupos de la lista: «De Jav» y «Tuyas». Pie (11 px): «Tus skills: ~/.jav-design/skills/<nombre>/SKILL.md» con botón «Copiar ruta» (`Copy` 12). Sin skills propias: el pie dice «Aún no tienes skills propias. Crea una en ~/.jav-design/skills/<nombre>/SKILL.md». Skills con error: fila deshabilitada (`aria-disabled`) con el motivo en 11 px `text-danger`.
4. Sin coincidencias: «Ninguna skill coincide con «/xyz». Enter lo envía como texto.»
5. Enviar con chip: el mensaje del usuario muestra el chip «/estados» encima del texto (o solo el chip si no hay texto).
6. Atajo: `/` solo abre al principio del mensaje; en mitad del texto es un carácter normal.

### 4. Cola e interrupción
1. Con Nova trabajando, la persona escribe. El botón Enviar aparece junto a Detener (orden: `[■] [↑]`); `data-tip` «Poner en cola» con chip «↵». Enter encola.
2. Encima del área de texto aparece la lista «En cola · 2» (`role="list"`): cada fila con «1», el texto en una línea (`truncate`, `data-tip` completo), el chip de skill si lo hay, un icono de imagen con el número de imágenes, «Enviar ya» (`CornerDownLeft` 12, `aria-label` «Interrumpir a Nova y enviar este ya») y «Quitar» (`X` 12, `aria-label` «Quitar de la cola»). Cabecera de la lista: «En cola · 2» + ayuda 11 px «Se envían al terminar. ⌘↵ interrumpe y envía ya.».
3. ⌘↵ (Ctrl+↵ fuera de Mac) en el área de texto con el agente trabajando = interrumpir y enviar: el turno en curso se corta, sale el separador «Interrumpido · cambio de rumbo» y el mensaje nuevo se envía en la misma conversación.
4. Al terminar el encargo, el primero de la cola se envía solo (su mensaje aparece en el hilo y la fila desaparece).
5. Si el agente falla o la persona pulsa Detener, la cabecera de la lista dice «En pausa · 2» con «Reanudar» (`Play` 12). No se envía nada solo.
6. Cola llena (5): Enviar deshabilitado con `data-tip` «Ya hay 5 mensajes en cola; espera o quita alguno».

### 5. Captura de la selección
1. Con capas seleccionadas y las dos preferencias activas, el chip de selección lleva una cámara.
2. Al enviar, el botón muestra un spinner (`LoaderCircle` 16 `animate-spin`, `aria-label` «Capturando la selección…», deshabilitado) hasta 4 s; luego se envía con la imagen.
3. En el hilo, la imagen del mensaje lleva la insignia «Selección».

### 6. Deshacer lo que hizo el agente
1. Al terminar un encargo que cambió algo en el documento abierto, bajo el último mensaje del agente de ese encargo aparece la barra del punto de control: `RotateCcw` 12 + «Nova cambió 12 capas en este encargo» + botón «Deshacer lo que hizo Nova».
2. Clic → un solo commit. Aviso info (6 s) «Deshiciste lo que hizo Nova (12 capas)» con «Rehacer» (`aria-keyshortcuts="Shift+Meta+Z"`; ejecuta `redo`). La barra pasa a «Deshecho · 12 capas» sin botón.
3. Con conflictos: aviso «Deshiciste lo que hizo Nova salvo 2 capas que cambiaron después» con «Seleccionarlas» (selecciona los ids en el canvas) y «Rehacer»; la barra dice «Deshecho · 2 capas se quedaron como estaban» con `data-tip` que lista nombres y motivos.
4. Mientras el agente trabaja: el botón está pero `aria-disabled` con «Detén a Nova para deshacer su trabajo». Otro documento abierto: «Abre «Landing» para deshacer este encargo». Demasiado grande: D7.
5. Solo los 3 últimos encargos de cada conversación tienen barra.

### 7. Selector de modelo
1. A 320 px de panel, con el hilo trabajando y texto escrito (Detener + Enviar), la píldora muestra «Sonnet» (no «So…»); con más sitio, «Sonnet 5.5», y con más, «Sonnet 5.5 · Alto».
2. Si ni la corta cabe, solo icono del proveedor; el nombre completo sigue en `aria-label` y `data-tip`.

### Copy exacto (resumen)
| Lugar | Texto |
|---|---|
| Medidor (popover) | «Uso de la conversación» · «Contexto» · «76 k de 200 k tokens (38 %)» · «Tokens» · «1,2 M en total» · «Entrada 310 k · Caché 880 k · Salida 42 k» · «Coste estimado» · «0,42 US$» · «Codex no lo informa» · «aprox.» · «Estimado por el CLI del agente; con tu suscripción puede no cobrarse aparte.» · «La conversación se está llenando: el agente puede olvidar lo del principio. Empieza una nueva para un encargo distinto.» · «Nueva conversación» |
| Campana | «Avisarme al terminar» · «No avisarme» · «El sistema bloquea las notificaciones de Jav; solo verás avisos dentro de la app» |
| Avisos | «Nova terminó · «X»» · «Nova tiene un plan listo · «X»» · «Nova se detuvo por un error · «X»» · «Los 3 agentes terminaron» · «… · 1 con error» · acciones «Ver» / «Revisar» |
| Skills | «Skills» · «De Jav» · «Tuyas» · «Copiar ruta» · «Ruta copiada» · «Aún no tienes skills propias. Crea una en ~/.jav-design/skills/<nombre>/SKILL.md» · «Ninguna skill coincide con «/xyz». Enter lo envía como texto.» · «Quitar la skill X» · errores de D4 · «La skill «x» ya no existe» |
| Cola | «Poner en cola» · «En cola · N» · «En pausa · N» · «Se envían al terminar. ⌘↵ interrumpe y envía ya.» · «Reanudar» · «Enviar ya» · «Quitar de la cola» · «Interrumpido · cambio de rumbo» · «Ya hay 5 mensajes en cola; espera o quita alguno» · «Cola en pausa: ya hay 6 agentes trabajando» |
| Captura | «Adjuntar captura de la selección al enviar» · «Se adjuntará una captura de la selección» · «Capturando la selección…» · «Selección» · «No se pudo capturar la selección; se envió sin imagen» · «Sin hueco para la captura (máx. 6 imágenes)» |
| Punto de control | «Nova cambió 12 capas en este encargo» · «Nova cambió 1 capa…» · «Deshacer lo que hizo Nova» · «Deshecho · 12 capas» · «Deshecho · 2 capas se quedaron como estaban» · «Deshiciste lo que hizo Nova (12 capas)» · «… salvo 2 capas que cambiaron después» · «Seleccionarlas» · «Rehacer» · «Detén a Nova para deshacer su trabajo» · «Abre «X» para deshacer este encargo» · «Este encargo cambió demasiadas capas para deshacerlo de golpe; usa ⌘Z» · motivos de conflicto: «la cambiaste después», «la cambió otro agente» (firma ≠ «Tú»), «tiene dentro capas que no son de Nova», «su contenedor ya no existe» |

«capas» cuenta nodos; si el encargo solo tocó variables: «Nova cambió 3 variables en este encargo»; mixto: «12 capas y 3 variables».

### Atajos (se añaden a `ShortcutsDialog`, sección Agente)
- `/` al principio del mensaje: skills.
- ⌘↵ / Ctrl+↵ con el agente trabajando: interrumpir y enviar.
- ↵ con el agente trabajando: poner en cola.

## Estados
- **Vacío:** sin hilo → sin medidor ni cola; chat vacío como hoy + en la línea de atajos de `EmptyChat` «<kbd>/</kbd> skills». Hilo sin `usage` (antiguo o sin turnos terminados) → sin medidor. Sin skills propias → pie de D-Experiencia 3. Sin puntos de control → sin barra.
- **Cargando:** lista de skills pedida y aún sin respuesta → una fila «Cargando skills…» 11 px `text-muted` (sin spinner si tarda < 300 ms: aparece a los 300 ms). Capturando la selección → spinner en Enviar. Deshaciendo (`agent:revert` sin respuesta) → botón deshabilitado con «Deshaciendo…».
- **Sin conexión:** medidor visible con el último dato; Enviar/encolar deshabilitado como hoy; menú `/` muestra la última lista conocida (o «Sin conexión con Jav»); «Deshacer lo que hizo Nova» deshabilitado con «Sin conexión».
- **Error:** skill con error (fila deshabilitada con motivo); `agent:error` de encolar o deshacer → aviso rojo de siempre y el texto vuelve al compositor (mismo mecanismo `PendingSend`); captura fallida → aviso info y envío sin imagen; notificaciones denegadas → tip de la campana.
- **Lleno/desbordado:** 5 en cola → la lista llega a 5 filas `h-7` (140 px) sin scroll; textos largos `truncate` con `data-tip`. 50 skills → la lista hace scroll (`max-h-[min(320px,50vh)]`). Conflictos: el `data-tip` lista hasta 5 nombres y «y N más». Medidor ≥ 1 000 % no ocurre: se recorta a 100 % en el anillo y el texto dice el valor real.
- **Anchos mínimos:** panel 320 (compositor ≈ 294): cabecera con título truncado + medidor solo anillo (< 360 px de contenedor, sin número) + campana + 2 botones; cola: «Enviar ya» y «Quitar» siempre visibles, el texto se trunca; chip de skill `max-w-full truncate`; barra de punto de control en 2 líneas como máximo (texto arriba, botón debajo bajo 360 px); fila del compositor con Detener + Enviar: escalera de D8, nada fuera del compositor.
- **Reduced motion:** sin `animate-pop-in` en el menú `/` ni `animate-fade-in` en filas de cola y barra; el spinner de captura se queda (permitido); el anillo del medidor no anima su valor.

## Diseño visual y movimiento
- **Medidor** (`ContextMeter.tsx`): botón `h-8 rounded-lg px-1.5 gap-1.5 text-[11px] tabular-nums`, hover `hover:bg-field hover:text-fg`; anillo SVG 16 px, trazo 2 px: pista `stroke-line`, valor `stroke-current` con el tono (`text-muted` / `text-role-critic` / `text-danger`); `@max-[360px]:` oculta el número. Popover `role="dialog"` `label="Uso de la conversación"` `w-[260px] p-3`, `side="bottom"` `align="right"`, `animate-pop-in origin-top-right`; filas 12 px con etiqueta 11 px `text-muted`; barra `h-1.5 rounded-full bg-field` con relleno `bg-current` del tono; nota 11 px `text-muted`.
- **Campana:** `HeaderButton` existente con `aria-pressed`; `Bell`/`BellOff` 15; denegado: `BellOff` + `text-muted`.
- **Menú `/`** (`SlashMenu.tsx`): panel absoluto anclado al borde superior del compositor (`bottom-full mb-2 left-0 right-0`), `rounded-xl border border-line bg-panel shadow-lg shadow-black/40 p-1`, `animate-pop-in origin-bottom-left motion-reduce:animate-none`; títulos de grupo como `TITLE` de `AgentSettings`; filas `role="option"` `h-8 rounded-lg px-2.5 gap-2`: nombre `font-mono text-[11.5px] text-fg` («/estados») + descripción 11 px `text-muted truncate`; activa `bg-panel-hi` (con foco virtual, `aria-activedescendant` en el textarea, `aria-autocomplete="list"`, `aria-expanded`, `aria-controls`); deshabilitada `opacity-50`. Pie `border-t border-line mt-1 pt-1.5 px-2.5 text-[11px] text-muted` con ruta `font-mono` y «Copiar ruta» `h-6 px-1.5 rounded-md hover:bg-field`.
- **Chip de skill:** como el chip de selección: `rounded-full bg-accent/15 text-accent-soft py-1 pl-2.5 pr-1 text-[11px] font-mono` + botón `X` 10 `size-4`. En el mensaje del usuario: mismo chip sin botón, alineado a la derecha encima de la burbuja.
- **Cola** (`QueueList.tsx`): dentro de la caja `rounded-[22px]`, encima de la bandeja de adjuntos, `border-b border-line px-2.5 pt-2 pb-1.5`; cabecera 11 px `text-muted` («En cola · 2» `font-medium text-muted-hi`) + ayuda; «Reanudar» `h-6 px-2 rounded-full bg-panel-hi text-[11px]`. Filas `role="listitem"` `h-7 gap-1.5 rounded-lg px-1.5 hover:bg-panel-hi/60`: número 11 px `text-muted tabular-nums w-3`, texto 12 px `truncate`, chip skill compacto, `Image` 11 + n, botones `size-6 rounded-md text-muted hover:bg-panel-hi hover:text-fg` (visibles siempre: no son solo-hover, la cola es corta y táctil). Fila nueva `animate-fade-in motion-reduce:animate-none`; al salir, instantáneo.
- **Botones Detener + Enviar:** ambos `size-8`, `gap-1` en el bloque `ml-auto`; Enviar mantiene `SEND_BUTTON`; Detener mantiene sus clases.
- **Captura:** spinner `LoaderCircle` 16 `animate-spin motion-reduce:animate-none` (se permite quedarse: la regla de jav-motion admite spinners) dentro del botón Enviar. Insignia «Selección» en miniatura: `absolute bottom-1 left-1 rounded bg-canvas/80 px-1 text-[11px] text-fg`.
- **Barra del punto de control** (`CheckpointBar.tsx`): `mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-line px-3 py-2 text-[11.5px] text-muted`; `RotateCcw` 12; botón `h-7 rounded-md px-2.5 text-[11.5px] font-medium text-fg bg-panel-hi hover:bg-field` (`disabled:opacity-40 cursor-not-allowed` + `data-tip` del motivo). Estado deshecho: `Check` 12 `text-ok` + texto. Entra con `animate-fade-in motion-reduce:animate-none` solo cuando aparece por primera vez en vivo (no al abrir el hilo, como los mensajes).
- **Selector de modelo (D8):** sin cambios visuales salvo el peldaño de icono (`size-8`, icono 14, `justify-center px-0!`).
- **Motion — resumen:** menú `/` y popover del medidor `animate-pop-in` (160 ms, `ease-jav-out`) con su origen; filas de cola y barra `animate-fade-in` (140 ms); botones `transition-colors duration-150`; nada pulsa (el único `animate-ping` sigue siendo el de «Trabajando»/barra de grupo); el anillo no anima. Todo con `motion-reduce:`. Ningún token nuevo.
- **Tokens:** ninguno nuevo. Tonos: `muted`, `role-critic` (aviso, como en otros avisos ámbar del chat), `danger`, `ok`, `accent-soft`.

## Técnico

### Archivos y cambios
**Core (puro)**
- `core/agents/chat.ts`: `ThreadUsage`, `QueuedMessage` + `MAX_QUEUE`, `CheckpointInfo`, `ChatThread.usage|queue|queuePaused|checkpoints`, `ChatItem.skill`, `ChatAttachment.source` + `"selection"`.
- `core/agents/usage.ts` (nuevo): D1.
- `core/agents/settings.ts`: `ModelOption.contextTokens?: number` (solo valores documentados; si no se conocen, se deja sin poner).
- `core/agents/skills.ts` (nuevo): `SkillInfo`, `BUILTIN_SKILLS`, `SKILL_NAME`, `parseSkillFile(text) → { description, body, warnings }` (frontmatter `---`…`---` mínimo, sin YAML completo: `clave: valor` de una línea), `skillBlock(name, body)` (con neutralización de delimitadores), límites (`MAX_SKILL_BYTES = 32_768`, `MAX_SKILLS = 50`).
- `core/operations/revert.ts` (nuevo): `RevertRecord`, `recordCommit`, `planRevert` (D7).

**Servidor**
- `server/storage/documents.ts`: evento `committed` en `commit` y `travel`; `commitIf`.
- `server/agents/skills.ts` (nuevo): `createSkillStore({ dir })` → `list()`, `read(name)`.
- `server/agents/checkpoints.ts` (nuevo): `createCheckpointRecorder({ store })` → `open(threadId, itemId, signatures)`, `close(threadId)`, `infos(threadId)`, `revert(threadId, checkpointId)`, `forget(threadId)`; escucha `committed`.
- `server/agents/transcript.ts`: llama a `applyClaudeUsage`/`applyCodexUsage`; deja de sumar `costUsd`.
- `server/agents/prompts.ts`: `turnMessage(ctx, attachments, prompt, skill?)`; etiqueta de `selection` en `attachmentsBlock`; texto de interrupción; línea «El encargo usó la skill…» para el Crítico.
- `server/agents/runner.ts`: `SendInput.skill|delivery`; cola (D5), `interrupt`, `queueAction`; skills por `opts.skills` (interfaz estructural `{ read(name): Promise<{ body: string } | null> }`); puntos de control por `opts.checkpoints` (interfaz estructural `{ open; close; infos; forget }`) al empezar y al terminar cada encargo, y `remove` → `forget`; el Crítico sin adjuntos `selection`; `gcAttachments` con la cola; `load` descarta cola. Si pasa de ~800 líneas, extraer la cola a `server/agents/queue.ts` (mismo dueño).
- `server/editor/messages.ts`: `agent:send.skill|delivery`; `agent:queue`, `agent:skills`, `agent:revert`; respuestas `agent:queued`, `agent:skills`, `agent:reverted`; todo construido campo a campo (nada de `...msg`).
- `server/main.ts`: crea `SkillStore` (`JAV_SKILLS_DIR` o `~/.jav-design/skills`) y `CheckpointRecorder`, los pasa al runner y al manejador.
- `server/http/attachments.ts`: `source=selection`.

**Editor**
- `services/net.ts`: mensajes nuevos (`requestSkills`, `queueAction`, `revertCheckpoint`, `onAgentQueued`, `onAgentReverted`, `sendToAgent({…, skill, delivery})`).
- `state/store.ts`: `skills: { list: SkillInfo[]; dir: string; errors: … } | null`.
- `services/screenshot.ts`: `captureSelectionContext()`.
- `services/attachments.ts`: `captureForSend(): Promise<ChatAttachment | null>` (sube con `source: "selection"`, tope 4 s).
- `features/agent/` (el formato de números vive en `core/agents/usage.ts`): nuevos `slashModel.ts`, `notifyModel.ts`, `modelLabel.ts`, `queueModel.ts` (puros), `SlashMenu.tsx`, `QueueList.tsx`, `ContextMeter.tsx`, `CheckpointBar.tsx`, `useAgentNotifications.ts`; cambios en `Composer.tsx`, `ComposerPlusMenu.tsx`, `AgentChat.tsx`, `Conversation.tsx`, `Messages.tsx`, `AgentSettings.tsx`, `ChatAttachments.tsx` (insignia), `EmptyChat.tsx`, `prefs.ts`.
- `app/App.tsx` (`useAgentNotifications()`), `app/ShortcutsDialog.tsx`.
- `desktop/main.ts`: permiso `notifications` (D3).

`Composer.tsx` debe quedar ≤ ~400 líneas: la lógica de envío (cola, interrupción, captura, skill) va en `useComposerSend.ts` (nuevo) y la UI nueva en sus componentes.

### Protocolo WS (resumen)
| Editor → servidor | Servidor → editor |
|---|---|
| `agent:send {…, skill?, delivery?: "queue" \| "interrupt"}` | `agent:started` · `agent:queued {ref, threadId, queueId}` · `agent:error` |
| `agent:queue {threadId, action: "remove" \| "now" \| "resume", queueId?}` | `agent:thread` (con `queue`/`queuePaused`) |
| `agent:skills {}` | `agent:skills {skills, dir, errors}` (solo a ese socket) |
| `agent:revert {ref, threadId, checkpointId}` | `agent:reverted {ref, …}` · `agent:error {ref}` |

### Seguridad (de jav-security)
- **Skills = datos:** van por stdin dentro del bloque de D4, nunca como argumento, ni en `--append-system-prompt`, ni en `JAV_*`. `toolsFor`, `--tools ""`, `--allowedTools`, `dontAsk`, `--strict-mcp-config`, `--setting-sources project`, `-s read-only`, `--ignore-user-config`, `enabled_tools` y `JAV_ALLOWED_TOOLS` **no cambian** con skill, cola, interrupción ni captura (prueba en T5 y T15). El nombre de skill que llega por WS solo se usa para buscar en la lista (regex + `Object.hasOwn`/`Map`), nunca para construir rutas: `SkillStore` construye la ruta desde su propio listado. `dir` sale del entorno del servidor, no del cliente. Se envía al editor `dir` (ruta del propio usuario; no es secreto).
- **Lectura de disco:** `lstat` + archivo regular + sin symlinks + un nivel + tamaño ≤ 32 KB antes de leer; sin seguir `..` (los nombres válidos no lo admiten). Prompt injection en una skill: los permisos son la defensa (no hay herramientas que ampliar).
- **Cola:** cada mensaje encolado pasa **la misma validación** que un envío (longitud, `parseSettings`/`groupSettings`, `resolveAttachments`, skill existente) al encolar; al desencolar se revalida la skill. Un hilo de grupo encolado sigue con `groupSettings`. `MAX_QUEUE` evita crecer sin tope.
- **Interrumpir:** reutiliza `stop` (mata el grupo de procesos); el texto de interrupción es fijo. Sin carreras: mientras `interrupting`, un segundo `interrupt` o `send` del mismo hilo responde «El agente se está deteniendo; espera un momento».
- **Punto de control:** solo el servidor guarda valores; el editor recibe resúmenes. `agent:revert` solo con el hilo parado y documento activo; firmado «Tú»; un solo commit validado; `commitIf` evita pisar commits concurrentes. No amplía lo que un agente puede hacer (lo ejecuta la persona).
- **Notificaciones:** permiso `notifications` solo para el origen exacto (petición y comprobación); el cuerpo nunca lleva texto del agente; sin preload ni IPC nuevos; resto de permisos sigue denegado.
- **Captura:** misma ruta de subida que los adjuntos (`POST /api/attachments` con `x-jav-client`, magic bytes, cuotas). `source` es una lista blanca.
- **Coste/tokens:** números del stream validados (finitos, ≥ 0); nada de secretos en `.agents.json`.

### Rendimiento
- `recordCommit` hace un `createDocumentDelta` por commit **solo** de firmas con punto abierto (agentes del chat trabajando). Documentos grandes: la prueba de rendimiento de T3 (documento de 5 000 nodos, lote de 40 ops) debe quedar < 20 ms por commit en la máquina de CI; si no, se cachea el delta que ya calcula `EditorHub` (fuera de esta spec: anotarlo).
- `useAgentNotifications` se suscribe a `threads` y compara solo `status` y `group` (sin recorrer `items` salvo el último).
- El medidor y la cola leen campos estables del hilo (sin crear objetos en selectores de zustand).

### Coordinación con 2.2 (variantes, en paralelo)
Esta spec **no** toca `server/agents/launcher.ts`, `features/agent/GroupBar.tsx`, `MultiLaunch.tsx`, `launchModel.ts`, `groupModel.ts` ni `useGroupLaunch.ts`. Comparte con 2.2 probablemente `runner.ts`, `messages.ts`, `net.ts`, `chat.ts`, `Composer.tsx`, `AgentChat.tsx` y `scripts/ui-shots.ts`: el orquestador debe **secuenciar** las tareas que tocan esos archivos entre las dos specs (no en la misma fase) o fusionar por bloques; los cambios de esta spec en ellos son aditivos (campos y casos nuevos).

## Tareas
| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | security | Modelo de uso (D1) y tipos nuevos del chat (D1, D5, D7, D6 `selection`); fixtures reales de streams; `contextTokens` opcional | `src/core/agents/chat.ts`, `src/core/agents/usage.ts` (nuevo), `src/core/agents/settings.ts`, `tests/core/agents/usage.test.ts` (nuevo), `tests/core/agents/chat.test.ts`, `tests/fixtures/streams/` (nuevo) | — |
| T2 | security | Skills puras (D4): `BUILTIN_SKILLS` (textos de las 6), `parseSkillFile`, `skillBlock`, límites | `src/core/agents/skills.ts` (nuevo), `tests/core/agents/skills.test.ts` (nuevo) | — |
| T3 | security | Deshacer por unidades (D7, puro): `recordCommit`, `planRevert`, prueba de rendimiento | `src/core/operations/revert.ts` (nuevo), `tests/core/operations/revert.test.ts` (nuevo) | — |
| T4 | ui | Selector de modelo sin «So…» (D8): `modelLabel.ts`, `useModelFit`, peldaño de icono | `src/editor/features/agent/modelLabel.ts` (nuevo), `src/editor/features/agent/AgentSettings.tsx`, `tests/editor/features/agent/modelLabel.test.ts` (nuevo) | — |
| T5 | security | Permiso de notificaciones en escritorio (D3) | `desktop/main.ts` | — |
| T6 | security | Streams y textos: uso en `transcript.ts`; `turnMessage` con skill, etiqueta `selection`, texto de interrupción y línea del Crítico en `prompts.ts` | `src/server/agents/transcript.ts`, `src/server/agents/prompts.ts`, `tests/server/agents/transcript.test.ts` (nuevo o existente), `tests/server/agents/prompts.test.ts` (nuevo) | T1, T2 |
| T7 | security | `DocStore` (`committed`, `commitIf`), `SkillStore`, `CheckpointRecorder` | `src/server/storage/documents.ts`, `src/server/agents/skills.ts` (nuevo), `src/server/agents/checkpoints.ts` (nuevo), `tests/server/storage/documents.test.ts`, `tests/server/agents/skills.test.ts` (nuevo), `tests/server/agents/checkpoints.test.ts` (nuevo) | T1, T2, T3 |
| T8 | security | Runner: cola, interrumpir, skills, ganchos de punto de control, Crítico sin `selection`, gc con cola, carga sin cola (D4–D7) | `src/server/agents/runner.ts`, `src/server/agents/queue.ts` (nuevo, si hace falta), `tests/server/agents/runner.test.ts` | T1, T2 (programa contra las interfaces estructurales de «Técnico», sin esperar a T7) |
| T9 | ux | Modelos puros del editor: `slashModel.ts` (detectar `/` al inicio, filtrar sin acentos, navegación), `notifyModel.ts` (D3), `queueModel.ts` (vista de la cola, motivo de Enviar deshabilitado), `prefs.ts` (`notify`, `captureSelection`) | `src/editor/features/agent/slashModel.ts` (nuevo), `src/editor/features/agent/notifyModel.ts` (nuevo), `src/editor/features/agent/queueModel.ts` (nuevo), `src/editor/features/agent/prefs.ts`, `tests/editor/features/agent/slashModel.test.ts` (nuevo), `tests/editor/features/agent/notifyModel.test.ts` (nuevo), `tests/editor/features/agent/queueModel.test.ts` (nuevo), `tests/editor/features/agent/prefs.test.ts` | T1 |
| T10 | ux | Red y servicios del editor: protocolo nuevo en `net.ts`, `skills` en el store, `captureSelectionContext`, `captureForSend` | `src/editor/services/net.ts`, `src/editor/state/store.ts`, `src/editor/services/screenshot.ts`, `src/editor/services/attachments.ts` | T1 |
| T11 | security | Cableado del servidor: mensajes WS (campo a campo), composición en `main.ts`, `source=selection` | `src/server/editor/messages.ts`, `src/server/main.ts`, `src/server/http/attachments.ts`, `tests/server/editor/messages.test.ts` (nuevo o existente) | T6, T7, T8 |
| T12 | ui | Componentes de entrada: `SlashMenu.tsx`, `QueueList.tsx`, insignia «Selección» | `src/editor/features/agent/SlashMenu.tsx` (nuevo), `src/editor/features/agent/QueueList.tsx` (nuevo), `src/editor/features/agent/ChatAttachments.tsx` | T9, T10 |
| T13 | ui | Componentes del hilo: `ContextMeter.tsx`, `CheckpointBar.tsx`; `Conversation.tsx` (barra tras cada encargo con punto, sin línea de coste); `Messages.tsx` (chip de skill en el mensaje, «Interrumpido» como estado) | `src/editor/features/agent/ContextMeter.tsx` (nuevo), `src/editor/features/agent/CheckpointBar.tsx` (nuevo), `src/editor/features/agent/Conversation.tsx`, `src/editor/features/agent/Messages.tsx` | T1, T10 |
| T14 | ux | Notificaciones: `useAgentNotifications.ts` (avisos de app y sistema, clic abre el hilo), montaje en `App.tsx`, atajos en `ShortcutsDialog.tsx` | `src/editor/features/agent/useAgentNotifications.ts` (nuevo), `src/editor/app/App.tsx`, `src/editor/app/ShortcutsDialog.tsx` | T9, T10 |
| T15 | ux | Integración del compositor y la cabecera: `useComposerSend.ts` (cola, ⌘↵, captura, skill, `PendingSend` con `agent:queued`), `Composer.tsx` (Detener + Enviar, chip de skill, cámara en el chip de selección, `SlashMenu`, `QueueList`), `ComposerPlusMenu.tsx` (opción de captura), `AgentChat.tsx` (medidor, campana), `EmptyChat.tsx` («/ skills») | `src/editor/features/agent/useComposerSend.ts` (nuevo), `src/editor/features/agent/Composer.tsx`, `src/editor/features/agent/ComposerPlusMenu.tsx`, `src/editor/features/agent/AgentChat.tsx`, `src/editor/features/agent/EmptyChat.tsx` | T4, T12, T13 |
| T16 | motion | Revisión de movimiento según «Diseño visual y movimiento»: orígenes de `animate-pop-in`, `motion-reduce` en todo, ningún pulso nuevo, anillo sin animar; patrón nuevo en la skill | (solo clases) `SlashMenu.tsx`, `QueueList.tsx`, `ContextMeter.tsx`, `CheckpointBar.tsx`, `Composer.tsx`; `.claude/skills/jav-motion/SKILL.md` | T15 |
| T17 | ui | Estados de `ui-shots` (abajo) con CLI simulados y `JAV_SKILLS_DIR` aislado; ampliación de `checkComposer` (D8) | `scripts/ui-shots.ts` | T11, T14, T15 |
| T18 | security | Auditoría con la checklist de jav-security + pruebas de extremo a extremo (`chatSecurity.test.ts`); fila nueva en la skill | `tests/server/agents/chatSecurity.test.ts` (nuevo), `.claude/skills/jav-security/SKILL.md`; arreglos que encuentre en `skills.ts`/`checkpoints.ts`/`runner.ts` (libres en esta fase) | T11 |
| T19 | ux | Documentación: skills `jav-app-ux` (cola, `/`, punto de control, avisos, escalera del modelo) y `jav-app-ui` (primitivas nuevas y estados), `AGENTS.md` (chat: uso, cola, skills, puntos de control; seguridad: skills como datos, permiso de notificaciones), `TASKS.md` 2.3 | `.claude/skills/jav-app-ux/SKILL.md`, `.claude/skills/jav-app-ui/SKILL.md`, `AGENTS.md`, `TASKS.md` | T15, T17 |

**Fase A en paralelo: T1, T2, T3, T4, T5 · Fase B en paralelo: T6, T7, T8, T9, T10 · Fase C en paralelo: T11, T12, T13, T14 · Fase D: T15 · Fase E en paralelo: T16, T17, T18 · Fase F: T19.**

(T8 programa contra las interfaces estructurales `skills`/`checkpoints` de «Técnico» y no importa de T7. T13 y T14 no comparten archivos. T18 puede tocar `runner.ts` porque en la fase E nadie más lo tiene. `styles.css` no se toca.)

### Pruebas (`node:test`, en `tests/`)
- `core/agents/usage.test.ts` (T1, con fixtures): Claude con dos eventos `assistant` del mismo `message.id` cuenta una vez; `result` con `total_cost_usd` 0,10 y luego (sesión reanudada) 0,25 → coste 0,25, no 0,35; Diseñador y Crítico con sesiones distintas suman; contexto = última llamada del último rol; `contextWindow` del stream gana a `contextTokens`; sin ventana → `pct: null`; Codex `turn.completed` suma tokens y deja `approx`; valores negativos/NaN ignorados; `contextLevel` 79/80/95 %; `formatTokens` (999, 1 000 → «1 k», 76 400 → «76 k», 1 234 567 → «1,2 M»), `formatUsd` (0,004 → «< 0,01 US$»).
- `core/agents/skills.test.ts` (T2): frontmatter válido/ausente/roto; nombre fuera de regex; > 32 KB; `\0`; `skillBlock` neutraliza `SKILL>>>` del cuerpo; cada `BUILTIN_SKILLS` ≤ 2 000 caracteres, nombre válido y no menciona herramientas fuera de `jav_*`.
- `core/operations/revert.test.ts` (T3, con `applyOps` real): crear 3 nodos y deshacer → borrados; actualizar y deshacer → props de antes; borrar y deshacer → reinsertado en su padre e índice; mover y deshacer → padre de antes; la persona cambia una capa del agente después → conflicto «la cambiaste después» y el resto se deshace; la persona inserta un hijo dentro de un frame creado por el agente → el frame se queda (conflicto) y lo demás se deshace; dos encargos seguidos del mismo agente: deshacer el primero con el segundo encima → conflicto en lo que tocó el segundo; variables nueva/cambiada/borrada; insertar hermanos no es conflicto; resultado inválido → error y documento intacto; `jav_undo` del propio agente registrado vía `travel`; rendimiento (5 000 nodos, 40 ops) < 20 ms por `recordCommit`.
- `server/agents/transcript.test.ts` y `prompts.test.ts` (T6): `thread.usage` tras fixtures; ya no se escribe `costUsd`; `turnMessage` con skill (bloque tras adjuntos y antes del mensaje) y sin skill (idéntico a hoy); etiqueta de `selection`.
- `server/storage/documents.test.ts`, `skills.test.ts`, `checkpoints.test.ts` (T7): `committed` en commit y en undo/redo; `commitIf` rechaza si cambió; `SkillStore` con carpeta temporal: enlace simbólico ignorado con error, archivo grande con error, `SKILL.md` en subcarpeta y `x.md` suelto, colisión con una de Jav, 51 skills → 50, caché de 5 s; `CheckpointRecorder`: solo graba firmas abiertas, 3 puntos por hilo, `tooBig` a 5 001 unidades, `revert` con documento no activo → error, con el hilo trabajando → error, resultado en un solo commit firmado «Tú».
- `server/agents/runner.test.ts` (T8, `TestRunner`): enviar con el hilo trabajando → encola (no lanza proceso) y responde; sexto → error; al terminar `idle` lanza el primero con sus ajustes y adjuntos guardados; con `error` o «Detenido» → `queuePaused` y no lanza; `resume`/`remove`/`now`; `interrupt` → estado «Interrumpido · cambio de rumbo», mismo `--resume` de sesión, prefijo fijo en stdin, cadena de crítica cancelada; segundo `interrupt` durante el cierre → error; plan listo → la cola espera; grupo con 6 trabajando → pausa con su texto; skill → cuerpo en stdin y **ninguna** bandera cambia (comparar `args` con y sin skill para Claude y Codex); skill borrada al desencolar → error en el hilo; Crítico sin adjuntos `selection`; `.agents.json` con `queue` → cargado sin cola; `gcAttachments` conserva adjuntos en cola; `open`/`close` del punto de control llamados con el `itemId` correcto.
- `editor/features/agent/*.test.ts` (T4, T9): `modelShortLabel` para todo el catálogo; escalera (dados anchos medidos, elige peldaño sin oscilar); `slashModel` (`/` al inicio con espacios delante abre; en mitad no; filtro sin acentos; Enter elige; Esc cierra; deshabilitadas se recorren y no se eligen); `notifyModel` (running→idle avisa; «Detenido» no; cola pendiente no; plan listo; error; grupo solo con el último; hilos ya parados al conectar no; visible vs. no visible decide toast); `queueModel` (motivo de Enviar: lleno, sin conexión, subiendo); `prefs` con `notify`/`captureSelection` por defecto y valores raros normalizados.
- `server/editor/messages.test.ts` (T11): `agent:send` con claves extra (`group`, `agentName`, `body`) no llegan al runner; `agent:skills` responde solo a ese socket; `agent:revert` con `ref`; `agent:queue` con acción desconocida → error.
- `server/agents/chatSecurity.test.ts` (T18): skill con `--allowedTools Bash` en el cuerpo y en el frontmatter → `args` idénticos y `JAV_ALLOWED_TOOLS` idéntico; nombre de skill `../x` o `__proto__` → «La skill … ya no existe» sin tocar disco; skill por WS solo por nombre; cola de un hilo de grupo conserva `groupSettings` (sin `jav_undo`); `desktop/main.ts`: prueba de los manejadores de permisos extraídos a una función pura (`permissionAllowed(permission, origin)`) — `notifications` y `clipboard-sanitized-write` del origen exacto sí; de otro origen no; `media`, `geolocation` no.

### Estados de `scripts/ui-shots.ts` (T17)
Siembran hilos en el `.agents.json` aislado (como `seedMarkdownThread`), simulan «trabajando» por el gancho del WebSocket de la 2.1, usan CLI simulados y una carpeta de skills temporal (`JAV_SKILLS_DIR`) con 2 skills válidas y 1 con error. Ninguno lanza modelos reales.
- `agent-usage`: hilo Claude con `usage` al 38 % → medidor «38 %»; `agent-usage-open`: popover abierto con desglose y coste; `agent-usage-warn`: 86 % → tono ámbar y «Nueva conversación»; `agent-usage-codex`: «Codex no lo informa», «aprox.».
- `agent-notify-toast`: hilo pasa a `idle` con la pestaña Diseño abierta → aviso «Nova terminó · «…»» con «Ver»; clic → pestaña Agente con el hilo. `agent-notify-group`: grupo de 3, el último termina → un solo aviso. (La notificación del sistema se comprueba con un `Notification` simulado en la página: título, cuerpo sin texto del agente, `tag`.)
- `agent-slash`: `/` → lista con «De Jav» (6) y «Tuyas» (2 + 1 deshabilitada con motivo); `agent-slash-filter`: «/est» → solo «estados»; `agent-slash-empty`: «/xyz»; `agent-slash-chip`: elegida → chip, foco en el área; `agent-slash-sent`: mensaje con chip.
- `agent-queue`: hilo trabajando + 2 en cola → `[■] [↑]`, lista «En cola · 2»; `agent-queue-paused`: tras error → «En pausa · 2» + «Reanudar»; `agent-queue-full`: 5 → Enviar deshabilitado con su motivo; `agent-interrupt`: ⌘↵ → estado «Interrumpido · cambio de rumbo» en el hilo y mensaje enviado (CLI simulado).
- `agent-capture-chip`: selección + preferencias → cámara en el chip; `agent-capture-sent`: mensaje con imagen e insignia «Selección» (el `agent:send` registrado lleva `source: "selection"`).
- `agent-checkpoint`: encargo simulado (el CLI simulado hace 3 lotes por RPC firmados «Nova · Diseñador») → barra «Nova cambió 3 capas…»; `agent-checkpoint-done`: clic → capas de antes en el canvas, aviso con «Rehacer», barra «Deshecho»; `agent-checkpoint-conflict`: la persona cambia una de las 3 antes de deshacer → aviso «…salvo 1 capa…» y esa capa intacta; `agent-checkpoint-running`: botón deshabilitado con su motivo.
- `agent-composer-matrix`: matriz de D8 (anchos × modelos × estado × permisos) → ningún «…» en `span[data-model]`, nada fuera del compositor; guarda `agent-composer-matrix-320-running.png` y `-340-codex.png`.
- `agent-narrow-020`: panel 320 con hilo trabajando, 3 en cola, chip de skill, medidor y barra de punto de control → sin scroll horizontal en el panel.

## Criterios de aceptación
- [ ] La cabecera muestra contexto, tokens y coste estimado por conversación; el coste de Claude no se duplica al reanudar (prueba con fixture de sesión reanudada); Codex muestra tokens y «Codex no lo informa».
- [ ] Al terminar un encargo (no al detenerlo la persona) sale el aviso en la app si el hilo no está a la vista y la notificación del sistema si la ventana no tiene foco; en `npm run desktop` aparece la notificación de macOS (comprobación manual anotada en el informe) y ningún otro permiso del navegador se concede (prueba de T18).
- [ ] `/` abre las skills de Jav y las de `~/.jav-design/skills`; elegir una añade su cuerpo al turno por stdin y **ninguna bandera ni lista de herramientas cambia** (pruebas de T8 y T18); skills con error se ven con su motivo.
- [ ] Con el agente trabajando se pueden encolar hasta 5 mensajes; se envían solos al terminar; se pausan tras error o Detener; ⌘↵ interrumpe y envía con el estado «Interrumpido · cambio de rumbo».
- [ ] Con selección, cada envío lleva una captura de la selección marcada «Selección» que el Crítico no recibe; si falla, se envía sin ella con aviso.
- [ ] «Deshacer lo que hizo Nova» devuelve las capas, variables y páginas que tocó ese encargo en un solo commit (un ⌘Z lo rehace), deja intacto lo que otro cambió después y lo cuenta en el aviso (pruebas de T3 y T7, estados `agent-checkpoint*`).
- [ ] El modelo nunca sale como «So…»/«Op…»: estado `agent-composer-matrix` sin «…» en ningún caso, con Detener + Enviar a 320 px.
- [ ] `npm run typecheck && npm test` limpios (incluido `architecture.test.ts`); estados de T17 sin errores de JS; `Composer.tsx` ≤ ~400 líneas y `runner.ts` sin superar ~800 (si no, `queue.ts`).
- [ ] Skills (`jav-app-ux`, `jav-app-ui`, `jav-motion`, `jav-security`) y `AGENTS.md` al día; TASKS.md 2.3 marcado con el commit.

## Preguntas abiertas
Ninguna bloqueante. Lo más fácil de cambiar si la persona quiere otra cosa: las 6 skills de Jav y su texto (T2), `MAX_QUEUE` = 5, 3 puntos de control por hilo y el tope de 5 000 unidades, que la cola se pause tras un error (en vez de seguir), que el deshacer no pida confirmación, la carpeta `~/.jav-design/skills` (en vez de leer también `~/.claude/skills`) y la campana activa por defecto. Pendiente de verificar al implementar (T1): el formato exacto de `turn.completed.usage` de la versión de Codex instalada y si `modelUsage[…].contextWindow` llega en el `result` de Claude; la spec ya cubre su ausencia.
