---
name: jav-security
description: Modelo de amenazas y checklist de seguridad de Jav Design — servidor local HTTP/WebSocket, RPC, MCP, lanzamiento de agentes (claude/codex), escritura de archivos, exportaciones y dependencias. Úsalo al revisar o cambiar src/server, src/core/export*, scripts o cualquier cosa que toque red, procesos o disco.
user-invocable: false
---

# Seguridad de Jav Design

Jav Design corre en la máquina del usuario y **lanza agentes con acceso a sus cuentas de Claude/Codex**. El atacante típico es una página web cualquiera abierta en el navegador, un documento `.jav` o kit malicioso, o contenido que un agente lee.

## Superficie y controles que deben mantenerse
| Superficie | Control actual (no lo debilites) |
|---|---|
| Servidor HTTP/WS (`src/server/main.ts`) | Escucha solo en `127.0.0.1`. |
| `POST /api/rpc` | Exige cabecera `x-jav-client` (bloquea CSRF de formularios/fetch simples sin preflight). |
| WebSocket `/ws` | Solo el Origin exacto del editor (puerto de Jav o de Vite); sin Origin, se cierra (ws no tiene CORS). |
| Archivos estáticos | `normalize` + comprobación de prefijo `DIST + sep`. RPC con `Object.hasOwn` (sin métodos del prototipo). |
| Ids de documento | `ID_RE` en `store.ts` antes de construir rutas. |
| Agentes del chat (`src/server/agents/runner.ts`) | `spawn` con arreglo de argumentos (sin shell), prompt por stdin; Claude con `--allowedTools` solo `mcp__jav-design` + `--permission-mode dontAsk` + `--strict-mcp-config`; Codex con sandbox `read-only`; el Crítico solo `READ_TOOLS`. |
| Cuerpo de peticiones | Límite 20 MB; WS `maxPayload` 25 MB; imágenes pegadas ≤ 3 MB; prompts ≤ 20 000 caracteres. |
| Host / Origin (`main.ts`) | `Host` debe ser localhost/127.0.0.1/[::1] en el puerto de Jav o de Vite (421 si no: DNS rebinding). Origin exacto del editor en WS (obligatorio) y en RPC (si viene). |
| Valores del documento (`src/core/model/safe.ts`) | `isSafeColor`, `isSafeIdent`, `isSafeSrc`, `isSafeText` en zod (props, overrides, variables) y `validateDocument` al cargar un `.jav`. En los puntos de salida, `resolveColor`/`safeFont`/`safeSrc`/`iconKey`/`cssSafe`; en el TSX, `jsxAttr` y `cleanClass`. |
| Exportaciones (`src/server/storage/exports.ts`) | Agentes del chat (`JAV_EXPORT_SANDBOX=1`) solo escriben en `~/.jav-design/exports` y no pueden usar URLs remotas (imágenes/variables). Externos: ruta absoluta sin carpetas ocultas, extensión fija, sin enlaces simbólicos y sin pisar archivos que no generó Jav salvo `overwrite`. |
| Aislamiento de agentes | Claude: `--tools ""` (sin herramientas integradas) y `--setting-sources project` (sin tu allowlist ni hooks). Codex: `--ignore-user-config`, web y navegador/apps/subagentes desactivados; la shell sí puede **leer** el disco (limitación conocida), por eso se cierran los canales de salida. Modelos validados contra `PROVIDERS`, sesiones con `safeSession`. |
| HTML exportado | lucide con versión fija + SRI. |
| Lanzar agentes (MCP) (`src/server/api/agentsRpc.ts`, `src/server/agents/launcher.ts`, spec 017 · D9) | `spawnAgents`/`agentsStatus`/`stopAgents` solo en `POST /api/rpc` (el WS usa `baseRpc`; el editor lanza con `agent:launch`, origen `editor`). Sin recursión en tres capas: el MCP del chat (`JAV_ALLOWED_TOOLS`) no registra `SPAWN_TOOLS` y manda `chat: true` en todo; `toolsFor` nunca las concede; el RPC rechaza `chat: true` y cualquier firma de un hilo del chat (`isChatAgent`), antes incluso de mirar `JAV_SPAWN=0`. Editor conectado obligatorio. Topes: 1…6 por llamada, 6 hilos de grupo trabajando sumando editor y MCP, un grupo MCP vivo; los lanzamientos van en cola (sin carreras). MCP: permisos fijos `design` sin exportar ni remotas, sin plan, sin crítica, sin `agentNames` ni adjuntos, `budgetUsd` 0,05…5 (1 por defecto, el lanzador lo recorta otra vez) y reloj de 20 min por agente (Codex no tiene presupuesto). Solo en el documento activo (`NOT_ACTIVE`) y nunca firmado como «Tú». `task` por stdin; `part` con `cleanPart` y nombres en «» con `oneLine`. Pruebas: `tests/server/agents/spawnSecurity.test.ts`. |
| Zonas de agentes en grupo (`src/core/agents/zones.ts`, `rpc.ts`, `styles.ts`, D4/D5) | Con zona en el documento: `batch` compara antes/después (`zoneViolations`, contenedor en el mismo sitio), sin ops de página, variables solo nuevas y sin `themes`; `setVariables` igual; `importKit`, `undo`, `redo` y `applyStyle` rechazados. La zona va por el nombre de la firma (`Nombre · Rol`), que pone el MCP desde `JAV_AGENT_NAME`. Herramientas de grupo sin `jav_undo`, `jav_import_kit`, `jav_apply_style`, `jav_create_document`, `jav_open_document`. Una firma de grupo solo muta su propio documento (`groupDocOf` en `rpc.ts` y `styles.ts`: `batch`, `setVariables`, `importKit`, `undo`, `redo`, `applyStyle` con otro `docId` o con otro documento activo se rechazan), y `openDocument`/`createDocument`/`importDocument`/`setFonts` se rechazan para cualquier firma de grupo. Continuar un hilo de grupo respeta el tope de 6 trabajando. «Tú» y «Jav Agent» son nombres reservados. |
| Permisos del chat (`src/core/agents/settings.ts`) | `toolsFor` decide las herramientas por turno: Crítico, turnos de plan y nivel "read" solo `READ_TOOLS`; exportar y documentos son opt-in. Se aplican tres veces: `--allowedTools` (Claude), `enabled_tools` (Codex) y `JAV_ALLOWED_TOOLS` (el MCP desactiva el resto). `remoteImages` es opt-in (`JAV_ALLOW_REMOTE`). Modelo, esfuerzo y presupuesto validados con `parseSettings`. |
| App de escritorio (`desktop/main.ts`) | Servidor propio verificado con `JAV_INSTANCE_ID`, origen exacto `127.0.0.1`, permisos solo portapapeles, fuses endurecidos (`RunAsNode` activo por el MCP), sin flags de depuración. |

## Checklist de revisión
1. **Red:** ¿algún endpoint o mensaje WS nuevo? ¿Valida origen/cabecera? ¿Expone datos o acciones (lanzar agentes, escribir disco) a otros orígenes? ¿Algo escucha fuera de 127.0.0.1?
2. **Procesos:** ¿se construye algún comando con strings concatenados o `shell: true`? ¿Entra texto del usuario/documento como flag (`-…`) en vez de por stdin? ¿Se amplían herramientas o permisos de los agentes?
3. **Disco:** ¿rutas desde input (`dir` de export, ids, nombres) sin normalizar/validar? ¿Escritura fuera de `documents/` o del directorio pedido? ¿Escritura atómica (tmp + rename)?
4. **Inyección en contenido:** HTML exportado y canvas: ¿texto de nodos escapado? ¿URLs de imágenes `javascript:`/`data:` no imagen? ¿`dangerouslySetInnerHTML`?
5. **Prompt injection:** contenido de documentos/kits llega a los agentes. Los permisos (no las instrucciones) son la defensa: un agente engañado no debe poder ejecutar comandos ni leer archivos fuera del MCP.
6. **Validación:** todo lo que entra por RPC/WS pasa por zod (`schema.ts`) o validación explícita; límites de tamaño y número (40 ops por lote).
7. **Agentes que lanzan agentes:** ¿un método nuevo que lance procesos pasa por `agentsRpc` (recursión, editor conectado, `JAV_SPAWN`, topes)? ¿Alguna ruta de escritura nueva del RPC mira `zoneOf`? ¿Algo del cliente WS (`group`, `agentName`, `origin`) llega al runner o al lanzador sin construirse campo a campo?
8. **Secretos y privacidad:** nada de tokens en logs, documentos, exportaciones o el historial de agentes (`documents/.agents.json`).
9. **Dependencias:** `npm audit --omit=dev`; versiones fijadas; scripts CDN con versión exacta.

## Formato del informe
Lista de lo más grave a lo menos: `[crítica|alta|media|baja] archivo:línea — vulnerabilidad — escenario de explotación concreto — arreglo`. Solo hallazgos con escenario plausible; marca como "endurecimiento" lo que sea defensa en profundidad. Última línea: `VEREDICTO: APROBADO` (sin críticas ni altas) o `VEREDICTO: CAMBIOS`.
