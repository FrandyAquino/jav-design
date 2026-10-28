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
| WebSocket `/ws` | Rechaza `Origin` que no sea localhost/127.0.0.1 (ws no tiene CORS). |
| Archivos estáticos | `normalize` + comprobación de prefijo `DIST`. |
| Ids de documento | `ID_RE` en `store.ts` antes de construir rutas. |
| Agentes del chat (`src/server/agents.ts`) | `spawn` con arreglo de argumentos (sin shell), prompt por stdin; Claude con `--allowedTools` solo `mcp__jav-design` + `--permission-mode dontAsk` + `--strict-mcp-config`; Codex con sandbox `read-only`; el Crítico solo `READ_TOOLS`. |
| Cuerpo de peticiones | Límite 20 MB; imágenes pegadas ≤ 3 MB. |

## Checklist de revisión
1. **Red:** ¿algún endpoint o mensaje WS nuevo? ¿Valida origen/cabecera? ¿Expone datos o acciones (lanzar agentes, escribir disco) a otros orígenes? ¿Algo escucha fuera de 127.0.0.1?
2. **Procesos:** ¿se construye algún comando con strings concatenados o `shell: true`? ¿Entra texto del usuario/documento como flag (`-…`) en vez de por stdin? ¿Se amplían herramientas o permisos de los agentes?
3. **Disco:** ¿rutas desde input (`dir` de export, ids, nombres) sin normalizar/validar? ¿Escritura fuera de `documents/` o del directorio pedido? ¿Escritura atómica (tmp + rename)?
4. **Inyección en contenido:** HTML exportado y canvas: ¿texto de nodos escapado? ¿URLs de imágenes `javascript:`/`data:` no imagen? ¿`dangerouslySetInnerHTML`?
5. **Prompt injection:** contenido de documentos/kits llega a los agentes. Los permisos (no las instrucciones) son la defensa: un agente engañado no debe poder ejecutar comandos ni leer archivos fuera del MCP.
6. **Validación:** todo lo que entra por RPC/WS pasa por zod (`schema.ts`) o validación explícita; límites de tamaño y número (40 ops por lote).
7. **Secretos y privacidad:** nada de tokens en logs, documentos, exportaciones o el historial de agentes (`documents/.agents.json`).
8. **Dependencias:** `npm audit --omit=dev`; versiones fijadas; scripts CDN con versión exacta.

## Formato del informe
Lista de lo más grave a lo menos: `[crítica|alta|media|baja] archivo:línea — vulnerabilidad — escenario de explotación concreto — arreglo`. Solo hallazgos con escenario plausible; marca como "endurecimiento" lo que sea defensa en profundidad. Última línea: `VEREDICTO: APROBADO` (sin críticas ni altas) o `VEREDICTO: CAMBIOS`.
