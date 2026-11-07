# Sprint 7 · Requisito 3 — Proveedores de agentes por API

Estado: **implementado en módulos propios con pruebas en local; falta que el padre conecte `main.ts`, `editor/messages.ts` y `editor/services/net.ts`.** No se ha validado contra ningún proveedor real (ver «Comprobaciones bloqueadas»).

Actualización del coordinador: conexiones de servidor, WS y transporte del editor implementadas.
El MCP de desarrollo se inicia mediante Node y el import absoluto de tsx, para no depender de shims
POSIX ni de resolver dependencias desde la carpeta de trabajo del agente. Pendiente QA integrada y
validación real con credenciales; las recetas inferiores documentan el contrato de conexión.

## Qué hace

- Un proveedor nuevo, `api`, junto a `claude` y `codex`. Sus «modelos» son **perfiles** que la persona crea en el menú de modelo › «Configurar proveedores…»:
  - Google Gemini (`generateContent` en streaming).
  - OpenRouter (Chat Completions).
  - OpenAI (Responses): GPT-6 Astra y GPT-6.1 Sol solo admiten herramientas por Responses.
  - Endpoint compatible con OpenAI (Chat Completions): Ollama, LM Studio, vLLM…
  - Endpoint compatible con Anthropic (Messages).
- Cada perfil tiene nombre, tipo, URL base, el modelo como texto libre, la ventana de contexto (opcional, solo para el medidor) y la clave. En endpoints de este equipo la clave es opcional.
- Los endpoints compatibles OpenAI/Anthropic también admiten clave vacía por HTTPS; los proveedores cloud
  predefinidos conservan su requisito de clave. Al cancelar, un fallo de persistencia se muestra en el chat.
- Turnos con texto en streaming, uso que informa el proveedor y un bucle real de herramientas sobre el MCP de Jav con la misma lista de permitidas que los CLI. Se respetan cancelar e interrumpir, la cola, la crítica automática, el plan y los puntos de control. La conversación se reanuda por hilo y rol, y los adjuntos van como imágenes.
- El comportamiento de Claude Code y Codex no cambia; sus pruebas pasan sin tocarlas.

## Arquitectura (archivos)

| Capa | Archivo | Qué hace |
|---|---|---|
| core | `src/core/agents/apiProfiles.ts` | Tipos (`ApiKind`, `ApiProtocol`, `ApiProfile`, `ApiProfileView`), `parseEndpoint` (política de URL pura), `parseProfilePatch`, `profileView` sin clave y textos fijos. |
| core | `src/core/agents/api/sse.ts` | Lector SSE incremental con topes. |
| core | `src/core/agents/api/types.ts` | Contrato `ProtocolAdapter`, `ProviderError`, `parseArgs`, `errorBodyMessage`. |
| core | `src/core/agents/api/{anthropic,openaiChat,openaiResponses,gemini}.ts` | Cada adaptador construye la petición, lee el stream y da el formato nativo de usuario, asistente y resultados de herramientas. |
| core | `src/core/agents/api/index.ts` | `adapterFor` y `redactSecrets`. |
| core | `chat.ts` | `AgentProvider` suma `"api"`; añade `CliProvider`, `API_PROVIDER` y el campo `ProviderInfo.models[].needsKey`. |
| core | `settings.ts` | `CAPABILITIES.api` sin esfuerzo ni presupuesto; `parseSettings("api")` acepta `""` o un id `p-…`. |
| core | `usage.ts` | `applyApiUsage`: suma lo que informa cada llamada y nunca estima. |
| server | `src/server/agents/api/profileStore.ts` | Archivo privado `agent-providers.json` (carpeta 0700, archivo 0600, `O_NOFOLLOW`, tope de 64 KiB, escritura con temporal, `fsync` y `rename`, una a la vez). |
| server | `src/server/agents/api/http.ts` | POST en streaming con DNS fijado. Solo http a loopback y https a IPs públicas. Rechaza red local, reservadas, puertos de Jav y credenciales en la URL. No sigue redirecciones; topes de bytes y de espera; descompresión acotada; `agent: false`. |
| server | `src/server/agents/api/mcpTools.ts` | Cliente del SDK de MCP con `StdioClientTransport` al `mcp.ts` de siempre. Solo herramientas `jav_*` de la lista; recorta texto e imágenes. |
| server | `src/server/agents/api/conversations.ts` | Conversación nativa por hilo y rol, acotada a 8 MB quitando encargos enteros. Se guarda en `<docs>/.agents-api/` (0700/0600) o en memoria para las pruebas. |
| server | `src/server/agents/api/runtime.ts` | Bucle modelo ↔ herramientas con topes: 40 pasos, 16 llamadas por respuesta, 16 MB por respuesta, 24 MB por petición, 120 s sin datos, 30 min por turno. Rechaza lo no permitido antes de ejecutar. Cierra bien la conversación al cancelar. Errores sin la clave. |
| server | `src/server/agents/api/apply.ts` | Eventos → `ChatThread`: un mensaje en vivo por llamada, herramientas y uso. |
| server | `src/server/agents/api/editorMessages.ts` | Mensajes WS `agent:apiProviders`, `agent:apiProviderSave` y `agent:apiProviderRemove` (solo el editor). |
| server | `runner.ts` | Nuevas opciones `api?: ApiRuntime`, mapa `apiTurns` y método `launchApi`, que termina en el mismo `closed()` que un proceso. También `providers()` con perfiles, `resolveApiModel` y `FOREIGN_SECRET_ENV`. |
| server | `cli.ts` | `buildApiTurn`: mismo `toolsFor`, prompt de sistema (+ `PLAN_PROMPT`) y `mcpEnv` que un CLI. `mcpEnv` pasa a exportarse. |
| server | `turnInput.ts` | `installedProvider`/`assertInstalled` admiten `api`; las imágenes van en base64 para todos salvo Codex. |
| editor | `src/editor/state/apiProviders.ts` | Estado externo con transporte inyectado: no importa `net.ts`. |
| editor | `features/agent/apiProvidersModel.ts` | Borrador, `saveBlocker`, `draftPatch`, `apiCapabilities` (puro). |
| editor | `features/agent/ApiProvidersDialog.tsx` | Diálogo en un portal: lista, formulario, borrar la clave, eliminar con confirmación. Usa `role=dialog`, Tab atrapado, Esc, foco de vuelta, región viva y `motion-reduce`. |
| editor | `AgentSettings.tsx` | Grupo «Proveedores por API» en el menú de modelo, icono `Plug`, perfiles sin clave desactivados, «Configurar proveedores…», sin esfuerzo para `api` y sin API en las filas del lanzador. |
| editor | `prefs.ts`, `launchModel.ts`, `groupModel.ts` | `settings.api` y la etiqueta «API». |

## Decisiones de protocolo (verificadas en la documentación oficial, 6 nov. 2026)

| Proveedor | Fuente | Qué se usa |
|---|---|---|
| Anthropic | platform.claude.com · streaming, handle-tool-calls, versioning | Eventos `message_start`, `content_block_*`, `message_delta` (su `usage` es **acumulado**: se toma el último), `message_stop`, `ping` y `error` a mitad del stream. Los bloques `thinking` y `redacted_thinking` vuelven con su firma intacta. Los `tool_result` van primero en un único mensaje del usuario, con imágenes y `is_error`. Cabecera `anthropic-version: 2023-06-01`: sigue documentada, la aceptan los compatibles y este cuerpo no usa nada que cambie en `2026-10-21`. |
| OpenAI Responses | developers.openai.com · function-calling, reasoning | `store:false`, `include:["reasoning.encrypted_content"]` (opcional según la doc) y cada elemento de salida reenviado sin tocar. Herramientas `function_call` (`call_id`) y `function_call_output` con texto o lista de `input_image`. `strict:false` explícito. Uso de `response.completed`: `input_tokens` incluye `cached_tokens`. |
| OpenAI Chat / compatibles | function-calling (solo para la nota de modelos) | Deltas `tool_calls[]` por `index` y `stream_options.include_usage`. **No se validó contra la referencia de Chat Completions en streaming** (la página no lo mostraba): el formato sigue el de OpenRouter, que lo documenta como compatible. |
| OpenRouter | openrouter.ai · streaming, tool-calling, usage-accounting, reasoning-tokens | Comentarios `: OPENROUTER PROCESSING`. El último trozo trae `usage` con `cost` antes de `[DONE]`. Error en el nivel superior con `finish_reason:"error"` y HTTP 200. `reasoning_details` se concatena en orden y se devuelve completo; los fragmentos con el mismo `type`+`index` se unen. Esa unión **es una inferencia**: la doc solo dice «concatenar en orden». |
| Gemini | aistudio.google.com · api-reference/generate-content; guía de thought signatures (ai.google.dev) | `models/{m}:streamGenerateContent?alt=sse` con cabecera `x-goog-api-key`. Herramientas en `functionDeclarations[].parametersJsonSchema` (se quita `$schema`). Cada parte se guarda tal cual: solo se unen textos contiguos sin firma, y `thoughtSignature` (que en paralelo va solo en la primera `functionCall`) nunca se copia ni se mueve. `functionResponse {id?, name, response:{result|error}, parts?}` con imágenes en `parts`. Uso: `promptTokenCount − cachedContentTokenCount`, y la salida es `candidatesTokenCount + thoughtsTokenCount`. `alt=sse` y la cabecera **no aparecían** en las páginas consultadas (la doc actual se centra en la Interactions API); se usan por la referencia REST de `streamGenerateContent`. |

Uso y coste: solo lo que trae la respuesta. Un campo ausente queda en `null` y una respuesta sin uso no toca `thread.usage`. Solo OpenRouter informa coste (`usage.cost`); a los demás no se les inventa. El contexto es entrada + caché + salida de la última llamada, con la ventana del perfil si la persona la puso.

## Seguridad

- Las claves solo están en `agent-providers.json` y en memoria del servidor. Nunca aparecen en `process.env`, argumentos, el entorno del MCP hijo (el SDK solo hereda HOME, LOGNAME, PATH, SHELL, TERM y USER, más `mcpEnv`), la vista del editor, las respuestas WS, los registros (textos fijos con código de error), el transcript ni la conversación guardada.
- `redactSecrets` limpia todo error del proveedor: la clave, sus primeros 12 caracteres, `Bearer …`, `x-api-key`/`x-goog-api-key`/`key=…`, `sk-…` y `AIza…`.
- Si se cambia la URL base de un perfil sin dar clave nueva, la clave anterior se borra. Así nunca viaja a otro servidor.
- El destino se decide en dos sitios: la política pura en `parseEndpoint` (al guardar) y la de red en `http.ts` (en cada conexión, con DNS fijado y la IP comprobada al conectar). Un perfil «local» no puede salir a Internet, y uno remoto no puede resolver a la red local ni a IPs propias.
- Herramientas: `toolsFor(permisos, rol, plan, grupo)` sin cambios. `JAV_ALLOWED_TOOLS` limita el MCP, el cliente MCP filtra la lista y el runtime rechaza **antes de ejecutar** cualquier nombre fuera de ella. Las llamadas van con `chat: true` y las guardas del RPC (zonas, solo lectura, permiso `assets`) siguen igual. No hay shell ni herramientas genéricas.
- `agentProcessEnv` quita `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY` y `OPENROUTER_API_KEY` a los CLI. `ANTHROPIC_API_KEY` y `OPENAI_API_KEY` se conservan a propósito, porque son el login con clave de Claude Code y Codex.
- Perfiles y claves solo se gestionan por WS del editor, nunca por RPC ni MCP.

## Evidencia (comandos ejecutados, datos temporales)

Todos los archivos se crean en `mkdtemp` y no se toca ningún documento real ni `~/.jav-design`.

```
npx tsx --test tests/core/agents/api/sse.test.ts tests/core/agents/apiProfiles.test.ts       → 6/6
npx tsx --test tests/core/agents/api/adapters.test.ts                                      → 12/12
npx tsx --test tests/server/agents/api/profileStore.test.ts                                → 4/4
npx tsx --test tests/server/agents/api/http.test.ts                                        → 4/4  (servidor real en 127.0.0.1:0)
npx tsx --test tests/server/agents/api/runtime.test.ts                                     → 7/7
npx tsx --test tests/server/agents/api/mcpTools.test.ts                                    → 4/4  (MCP hijo real por stdio; pid muerto tras close)
npx tsx --test tests/server/agents/runnerApi.test.ts                                       → 8/8
npx tsx --test tests/editor/features/agent/apiProvidersModel.test.ts tests/editor/state/apiProviders.test.ts → 6/6
npx tsx --test tests/server/agents/*.test.ts tests/core/agents/*.test.ts tests/editor/features/agent/*.test.ts tests/server/api/*.test.ts → 713/713 (regresión de CLI, cola, crítica, puntos de control, grupos)
npx tsx --test tests/architecture.test.ts                                                  → 6/6
npm run typecheck                                                                          → sin errores (tras el arreglo de otro agente en layerWindow.test.ts)
npx tsx --test tests/core/agents/api/*.test.ts tests/core/agents/*.test.ts tests/editor/features/agent/*.test.ts tests/editor/state/*.test.ts tests/server/agents/*.test.ts tests/server/agents/api/*.test.ts tests/server/api/*.test.ts tests/architecture.test.ts → 920/921
```

El único fallo, `tests/server/api/documentRpc.test.ts` › «remove + deshacer por el WS», sale de `DocStore.loadDocument` (`src/server/storage/documents.ts`, editado en paralelo por el trabajo de historial) y no toca nada de este requisito. `npm test` completo se detuvo al llegar al límite de 30 min en segundo plano sin dar resultado: no se puede afirmar que pase entero.

Qué cubre cada prueba:

- **SSE:** cortes en todos los bytes, CRLF y CR, comentarios y topes.
- **Adaptadores:** herramientas en paralelo, JSON de argumentos roto, firma de `thinking`, firma de Gemini solo en la primera llamada, `reasoning_details`, errores a mitad del stream (Anthropic `error`, OpenRouter con HTTP 200, Responses `failed`/`error`, Gemini `error`/`blockReason`/`MALFORMED_FUNCTION_CALL`), stream cortado y uso normalizado o ausente.
- **Almacén de perfiles:** persistencia 0700/0600, recarga, clave vacía en local, remoto sin clave, borrar la clave, cambiar el destino olvida la clave, enlace simbólico ignorado y registros sin contenido. Un centinela `sk-SENTINEL…` no aparece en vistas ni respuestas.
- **HTTP:** gzip, sin cookies ni Referer, `tooBig`, redirección rechazada, error HTTP con su cuerpo, espera agotada, cancelación que cierra el socket del servidor, http remoto, puertos de Jav, DNS a la red local o a IP propia, mezcla de clases, «local» que resuelve a pública y cabeceras reservadas o con CRLF.
- **Runtime:** herramienta no permitida y JSON roto que no se ejecutan, resultados en orden, captura en el resultado, continuación con bloque opaco, otro perfil que abre conversación nueva, cancelar en red y en herramienta (cierra el MCP y deja resultados reales y cancelados), topes de pasos, tiempo y petición, errores sin la clave y perfil ausente o sin clave.
- **Runner:** permisos de Diseñador, Crítico, plan, solo lectura y grupo; crítica automática; detener (no es error); interrumpir en la misma conversación; cola; error del proveedor; historial antiguo de CLI y de API; borrar un hilo olvida sus conversaciones; entorno de los CLI.

## Comprobaciones bloqueadas

No hay claves en el entorno: se comprobó que `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY` y `ANTHROPIC_API_KEY` no están definidas. No se hizo **ninguna** llamada real. Todo lo de abajo está sin validar:

1. Gemini real: cabecera `x-goog-api-key` + `alt=sse`, que acepte `parametersJsonSchema`, que `functionResponse.parts` admita imágenes según el modelo y la reproducción de `thoughtSignature` en varias rondas.
2. OpenAI Responses real: `store:false` con elementos `reasoning` reenviados (y sus `id`) y `function_call_output` con `input_image`.
3. OpenRouter real: el trozo final de uso con `cost`, la unión de `reasoning_details` con modelos de Anthropic y Gemini detrás, y el error a mitad del stream.
4. Anthropic real y compatibles: `2023-06-01` con los modelos actuales y `thinking` por defecto.
5. Servidores locales compatibles con OpenAI (Ollama, LM Studio): `stream_options` y llamadas a herramientas en streaming.
6. UI: no hay capturas. El diálogo necesita que `net.ts` esté conectado y `scripts/ui-shots.ts` no es de este trabajo. Falta revisar en claro/oscuro, con reducir movimiento y con lector de pantalla.

Para validar con una clave real (la persona, no un agente): arrancar con datos aislados (`JAV_PORT=4574 JAV_DOCS_DIR=<copia> JAV_PRIVATE_DIR=<tmp> tsx src/server/main.ts`), crear el perfil en el diálogo, enviar «haz una tarjeta» con permisos Editar y comprobar el texto en vivo, las herramientas, el uso y que «Detener» corta.

## Instrucciones de conexión para el padre (archivos que no edité)

### `src/server/main.ts`

```ts
// imports
import { createApiHttp } from "./agents/api/http.ts";
import { createMcpToolSession } from "./agents/api/mcpTools.ts";
import { createFileConversations } from "./agents/api/conversations.ts";
import { createProfileFile, createProfileStore } from "./agents/api/profileStore.ts";
import { createApiRuntime } from "./agents/api/runtime.ts";
```

Pegar justo antes de `const agents = new AgentRunner(...)`, sacando `mcp` a una constante para usarla en los dos sitios:

```ts
const agentMcp = process.env.JAV_MCP_BUNDLE
  ? { command: process.execPath, args: [process.env.JAV_MCP_BUNDLE], env: { ELECTRON_RUN_AS_NODE: "1" } }
  : { command: join(ROOT, "node_modules/.bin/tsx"), args: [fileURLToPath(new URL("./mcp.ts", import.meta.url))] };
// Sprint 7 · R3: proveedores por API. Perfiles y claves en el archivo privado (nunca en el entorno).
const apiPorts = () => [JAV_PORT, DEV_PORT ?? Number(process.env.JAV_DEV_PORT ?? 5173)].filter((n) => Number.isInteger(n) && n > 0);
const apiProfiles = await createProfileStore({ file: createProfileFile(privateDirOf(process.env), new Set(apiPorts())), javPorts: new Set(apiPorts()) });
const apiRuntime = createApiRuntime({
  profiles: apiProfiles,
  conversations: createFileConversations(join(store.dir, ".agents-api")),
  http: createApiHttp({ javPorts: apiPorts }),
  tools: createMcpToolSession,
  mcp: agentMcp,
  cwd: join(homedir(), ".jav-design", "agent"),
});
```

En `new AgentRunner(store.dir, { … })`: `mcp: agentMcp,` y `api: apiRuntime,`.

`createEditorMessageHandler({ …, apiProfiles })`.

Difundir los cambios (debajo de `agents.on("thread", …)`):

```ts
apiProfiles.onChange(() => hub.broadcast({ type: "agent:providers", providers: agents.providers() }));
```

Línea 256: `capabilities: CAPABILITIES` se queda igual (el editor saca los modelos `api` de `providers`).

Nota: `.agents-api/` cuelga de `store.dir` (`documents/`). Si el trabajo de historial o el `.gitignore` filtra puntos, comprobar que no se sube al repositorio, igual que `.agents.json`.

### `src/server/editor/messages.ts`

```ts
import { handleApiProviderMessage } from "../agents/api/editorMessages.ts";
import type { ProfileStore } from "../agents/api/profileStore.ts";
// EditorMessage:
  | { type: "agent:apiProviders"; ref: string }
  | { type: "agent:apiProviderSave"; ref: string; profile: unknown }
  | { type: "agent:apiProviderRemove"; ref: string; id: string }
// Deps:
  /** Proveedores por API (Sprint 7 · R3). Sin él, responden «no disponibles». */
  apiProfiles?: Pick<ProfileStore, "list" | "save" | "remove">;
// desestructurar `apiProfiles` en createEditorMessageHandler y en el switch:
      case "agent:apiProviders":
      case "agent:apiProviderSave":
      case "agent:apiProviderRemove":
        ws.send(JSON.stringify(await handleApiProviderMessage(msg as unknown as Record<string, unknown>, apiProfiles)));
        return;
```

`sendInputOf` no cambia: `provider: "api"` lo valida `installedProvider`.

### `src/editor/services/net.ts`

```ts
import { handleApiProvidersReply, setApiProvidersTransport } from "../state/apiProviders.ts";
// tipo de mensajes del servidor:
  | { type: "agent:providers"; providers: ProviderInfo[] }
  | ({ type: "agent:apiProviders" } & Record<string, unknown>)
// en el switch de mensajes:
    case "agent:providers":
      useEditor.setState({ providers: msg.providers });
      return;
    case "agent:apiProviders":
      handleApiProvidersReply(msg);
      return;
// en ws.onopen:
      setApiProvidersTransport((m) => {
        if (ws.readyState !== WebSocket.OPEN) return false;
        ws.send(JSON.stringify(m));
        return true;
      });
// en ws.onclose (y en dispose):
      setApiProvidersTransport(null);
```

### `AGENTS.md` (añadir una línea en Arquitectura/Seguridad)

```
- Proveedores por API (Sprint 7 · R3): `core/agents/apiProfiles.ts` + `core/agents/api/*` (adaptadores puros Anthropic, OpenAI Chat/Responses, Gemini; SSE), `server/agents/api/*` (perfiles privados `agent-providers.json` 0600, red fijada, MCP por stdio con la misma lista de herramientas, runtime con topes) y el diálogo `features/agent/ApiProvidersDialog.tsx`. Claves solo por WS del editor; nunca en entorno, argumentos, vista, errores ni transcript.
```

`package.json`, `mcp.ts`, `editor/app/*`: sin cambios necesarios. `@modelcontextprotocol/sdk` (1.32.2) ya trae `Client` y `StdioClientTransport`.

## Problemas abiertos

- **Sin esfuerzo ni presupuesto para `api`.** Cada API lo expresa distinto (`reasoning.effort`, `reasoning_effort`, `thinking`, `thinkingConfig`) y no se inventó una equivalencia. Un hilo guardado con esfuerzo cae a ajustes por defecto al recargarse (probado).
- **Sin grupos ni MCP `jav_spawn_agents` con API.** `parseLaunchSpec` sigue con `claude`/`codex` y las filas del lanzador ocultan API. El runtime ya aplica `grouped` (probado) por si se abre después. También queda fuera el Sprint 16 (agentes coordinados).
- **Cambiar de perfil dentro de un hilo** abre una conversación nueva para ese rol: los bloques opacos de un proveedor no valen en otro. El hilo de chat se conserva.
- **La conversación se acota quitando encargos antiguos enteros**, sin resumen. El último encargo nunca se recorta; lo limitan los topes de pasos (40) y de petición (24 MB).
- **Chat Completions:** las imágenes de herramientas van en un mensaje del usuario detrás del `tool`. Algunos servidores locales sin visión pueden rechazarlo.
- **`runner.ts` pasa de 834 a 947 líneas.** La lógica de API vive en `server/agents/api/`; en el runner quedan los ganchos (`launchApi`, `providers`, `resolveApiModel`). Si se quiere, `launchApi` puede pasarse a una factoría en una tarea aparte.
- **`.agents-api/`** sigue el ciclo de vida del hilo: se borra con `remove` y al podar por `MAX_THREADS`. No hay gc de archivos huérfanos, por ejemplo si se edita `.agents.json` a mano.
