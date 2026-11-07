# Sprint 7 · Requisito 4 — CLI `jav`

Estado: **implementado y validado en esta Mac ARM con procesos y archivos reales**, incluidos Chrome headless y un encargo real a Claude Code. Falta que el padre lo integre en `package.json` y `tsconfig.json` (receta abajo). Windows y Linux no se han probado.

Actualización del coordinador: `bin`, los tres comandos del CLI y los scripts de typecheck ya están integrados.
Se inspeccionaron el JSON de evidencia y el PNG del encargo real: entrada intacta y resultado esperado.

## Uso

```
jav -i entrada.jav -o salida.jav -p "encargo"            # un agente edita una copia
jav -i entrada.jav --image salida.png                      # solo render, sin agente
jav -i entrada.jav -o salida.jav -p "…" --image out.webp   # edita y exporta
jav -i entrada.jav -o normalizado.jav                      # valida/repara y reescribe
```

`jav --help` muestra todas las opciones: `--format`, `--scale`, `--node`, `--page`, `--force`, `--provider`, `--model`, `--effort`, `--max-budget-usd`, `--providers-file`, `--require-change`, `--timeout`, `--json`, `--quiet`, `--no-browser`, `--chrome`, `--offline-fonts` y `--unsafe-chrome-no-sandbox`.

### Contrato de salida

- Con `--json`, stdout lleva **exactamente una línea** con un objeto JSON. Los diagnósticos van a stderr, o a ninguna parte con `-q`. Campos: `ok`, `exitCode`, `mode` (`agent`|`render`|`convert`), `error {code, message}`, `input {path, bytes, sha256, unchanged}`, `output {path, bytes, sha256}`, `image {path, format, bytes, sha256, width, height, scale}`, `document {name, pages, repaired, changed}`, `agent {provider, model, effort, threadId, status, reply, tools, usage}`, `warnings`, `runtime {kind, port, serverPid, chromePid, blockedRequests, blockedSink, editorErrors}`, `cleanup {browser, server, tempRemoved, alive}` y `durationMs`.
- Sin `--json`, un resumen legible va a stdout si todo sale bien. Si falla, el error va a stderr.
- Un error de argumentos con `--json` también deja un JSON en stdout.

| Código | `error.code` | Cuándo |
|---|---|---|
| 0 | — | Bien |
| 1 | `internal` | Error inesperado |
| 2 | `usage` | Argumentos inválidos o incompatibles, `--prompt-file` vacío o no UTF-8, modelo desconocido |
| 3 | `input` | Entrada inexistente, carpeta, vacía, > 16 MiB, no UTF-8, JSON o `.jav` inválido; o la entrada cambió en disco durante la ejecución |
| 4 | `output` | La salida existe sin `--force`, es la entrada (misma ruta, ruta real o enlace duro), es un enlace simbólico, su carpeta no existe o no se pudo escribir |
| 5 | `provider` | No hay agente: no hay CLI instalado o falta el elegido, faltan perfiles por API o un perfil no tiene clave |
| 6 | `agent` | El agente terminó con error o se detuvo, cambió de documento, el resultado no valida, o `--require-change` sin cambios |
| 7 | `render` | Sin Chrome, el editor no cargó, la exportación falló o los bytes no tienen la firma del formato |
| 8 | `timeout` | Se agotó `--timeout`, que por defecto es 900 s y admite de 5 a 7200 |
| 9 | `runtime` | El servidor aislado no arrancó (3 intentos de puerto), falta `dist/` o el bundle, o el WS se cerró |
| 130 / 143 | `sigint` / `sigterm` | Señal: limpia y sale. Una segunda señal fuerza la salida |

Si falla algo, **no se escribe ninguna salida**. Hay una excepción: si falla la imagen después de publicar el documento, `output` queda escrito y el error lo indica.

## Arquitectura

Todo vive en la capa `server`, en `src/server/cli/`. No se añadió ninguna capa nueva y `tests/architecture.test.ts` pasa.

| Archivo | Qué hace |
|---|---|
| `errors.ts` | `CliError(code)` y `EXIT`: contrato de códigos. |
| `args.ts` | Parser puro y `USAGE`. Matriz de combinaciones inválidas. |
| `files.ts` | Entrada leída una sola vez por descriptor (`fstat` y lectura sobre el mismo fd, tope antes de leer). Comprobación de salidas y `writeAtomic`. |
| `image.ts` | Firma PNG/JPEG/WebP/PDF y tamaño del IHDR; rechaza base64 inválido, otro formato o un PDF sin `%%EOF`. |
| `runtime.ts` | Disposición `source` (tsx + `src/server/main.ts` + `dist/`) o `bundle` (`build/cli`). Entorno aislado, puerto libre y arranque con verificación de `JAV_INSTANCE_ID`. Parada ordenada y del árbol de procesos. |
| `browser.ts` | Chrome headless propio para el editor (ver Seguridad). Usa `web/cdp.ts` y, de `web/chrome.ts`, solo `findChrome`, `chromeEnv` y `startSink`; no lo modifica. |
| `session.ts` | WebSocket con el servidor aislado: `agents`, `doc` (snapshots), `agent:thread`, `agent:started`/`agent:error`. Responde con error a cualquier petición del puente. |
| `agent.ts` | `chooseAgent`, `sendMessage` (`agent:send` campo a campo: Diseñador, `review: 0`, sin plan ni selección) y `agentOutcome` (fin real del encargo). |
| `run.ts` | Orquestación y `CliResult`; `preflightDocument`, `documentBytes` y `stageProviders`. |
| `main.ts` | Señales, tiempo total, salida JSON o humana, vaciado de stdout antes de `exit`. |
| `bin/jav.mjs` | Lanzador desde el repositorio: `tsx/esm/api` `register()` + `main.ts`. |
| `scripts/build-cli.ts` | Bundle autónomo en `build/cli/` (`jav.mjs`, `server/server.mjs`, `server/mcp.mjs`, `editor/`). |
| `scripts/smoke-cli.ts` | Humo con evidencia JSON; con `--real claude|codex` añade un encargo real acotado. |

### Flujo

1. Se valida todo lo que se puede **sin arrancar nada**: argumentos, lectura de la entrada (sha256), `validateDocument` con `repairDocument` (igual que `DocStore.importDocument`), encargo y primera comprobación de las salidas.
2. Se crea una carpeta temporal `jav-cli-*` con permisos 0700. Dentro van `documents/`, `private/`, `fonts/`, `models/` y `skills/`, más el perfil de Chrome.
3. Se lanza el `main.ts` de siempre como proceso hijo, en un puerto libre de 127.0.0.1 que nunca es 4573, 4574 ni 5173. Solo se acepta si `/api/health` devuelve el `JAV_INSTANCE_ID` aleatorio que se le pasó. Si el puerto lo tiene otro proceso, o el hijo dice `EADDRINUSE`, se reintenta (hasta 3 veces). Nunca se reutiliza un servidor ajeno.
4. La importación se hace con `POST /api/rpc importDocument`: validación y reparación del servidor, `library` eliminada y documento nuevo activo.
5. El WS del CLI se conecta **antes** que Chrome. Como `EditorHub.bridge` pide al último editor conectado, las capturas van al editor headless. Si alguna llegara al CLI, este responde con error al instante.
6. Se abre el editor headless, que sirve `dist/` real. Está listo cuando existe `[data-jav-world]`.
7. Agente: `agent:send` lleva el `AgentRunner` con los mismos permisos, herramientas, prompt de sistema y banderas que el chat. El fin del encargo se observa con `agent:thread`: `idle`/`error` después de `running`, sin cola. Con tiempo agotado o una señal se envía `agent:stop`.
8. Documento final: `doc:resync` → snapshot del documento importado (se comprueba el id), revalidado con `validateDocument`.
9. Imagen: `exportImage` por el RPC de siempre. La captura de página del editor llama a `withMaterialized({ full: true })`, así que **pinta la página entera aunque el lienzo virtualice**. Prueba: 5 raíces repartidas en 37 200 px salieron todas en la imagen. Si el editor reduce la escala por el tope de 4000 px, se avisa en `warnings`.
10. Se comprueba en disco que la entrada no cambió y se publican las salidas de forma atómica.
11. Limpieza en `finally`, en este orden:
    - Se cierra la sesión.
    - Se cierra Chrome: se mata su grupo, se cierra el sumidero y se borra el perfil.
    - Se para el servidor:
      - En POSIX, primero `SIGTERM`, que hace que `main.ts` llame a `agents.stopAll()` y guarde. Tras 8 s, `SIGKILL` al grupo.
      - En Windows, `taskkill /T /F`.
    - Se borra la carpeta temporal.
    - `cleanup.alive` comprueba los pids.

## Seguridad

- **La entrada nunca se escribe**:
  - Solo se abre en lectura y se lee una vez.
  - Una salida se rechaza siempre, también con `--force`, si coincide con la entrada por ruta absoluta, ruta real (carpetas enlazadas), inodo (enlace duro) o si es un enlace simbólico.
  - La comprobación se repite justo antes de publicar.
  - Antes de publicar se vuelve a calcular el sha256 de la entrada en disco.
- **Salidas atómicas**:
  - Se escribe un temporal `.<nombre>.<hex>.jav-tmp` (`O_EXCL|O_NOFOLLOW`, 0644) con `fsync`.
  - Sin `--force` se publica con `link()` exclusivo: falla si el nombre apareció durante la ejecución, así que no hay carrera. Si el sistema de archivos no admite enlaces duros, se usa `COPYFILE_EXCL`.
  - Con `--force` se usa `rename()`, que nunca escribe dentro del inodo anterior: otro enlace duro conserva su contenido (está probado).
  - El temporal se borra siempre.
- **Aislamiento del runtime**:
  - Del entorno del padre se quitan todos los `JAV_*` (documentos, puertos, sandbox, claves de assets), `NODE_OPTIONS` y `ELECTRON_RUN_AS_NODE`.
  - Se fijan `JAV_DOCS_DIR`, `JAV_PRIVATE_DIR`, `JAV_FONTS_CACHE_DIR`, `JAV_MODELS_DIR` y `JAV_SKILLS_DIR` en la carpeta temporal.
  - Se fija `JAV_DIST_DIR`, y también `JAV_MCP_BUNDLE` en el bundle.
  - Se apagan `JAV_WEB_IMPORT=0`, `JAV_ASSETS=0` y `JAV_SPAWN=0`.
  - Se conservan PATH, HOME, `ANTHROPIC_API_KEY` y `OPENAI_API_KEY`, que son la sesión de los CLI. El runner ya filtra lo demás (`agentProcessEnv`).
  - No se usan los documentos, los ajustes privados, las skills, la caché de fuentes ni el perfil de Chrome de la persona.
  - La única ruta personal que se toca es `~/.jav-design/agent`: el cwd vacío que el runner da siempre a los agentes y que está fijado en `runner.ts`.
- **Chrome del editor**:
  - Perfil temporal 0700, CDP por pipe (sin puerto), `--headless=new`, y sin extensiones, sync, red de fondo, component update, breakpad ni pings.
  - Diálogos rechazados, descargas denegadas y popups cerrados.
  - Sandbox de Chrome **activo**. `--unsafe-chrome-no-sandbox` es explícito y solo para contenedores.
  - La red tiene dos capas:
    - Proxy sumidero para todo, con `--proxy-bypass-list=<-loopback>;127.0.0.1:<puerto>`: solo el servidor aislado va directo. Además, `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`.
    - `Fetch` de CDP en la página y en sus workers (auto-attach con `waitForDebuggerOnStart`): toda URL que no sea del origen exacto se corta.
  - El resultado informa `blockedRequests` y `blockedSink`. En las ejecuciones hubo 0 peticiones del editor bloqueadas y entre 8 y 18 intentos internos de Chrome al sumidero.
  - `web/chrome.ts` no se reutiliza tal cual: manda todo loopback al sumidero. Tampoco se ha modificado.
- **Credenciales**:
  - Nada secreto va en argv ni en los registros del CLI. El encargo es el que escribe la persona.
  - Con `--provider api` se copia **solo** `agent-providers.json` a la carpeta privada temporal: archivo regular, ≤ 64 KiB, abierto con `O_NOFOLLOW`, escrito como 0600 con `wx` y borrado al final.
  - El origen es `--providers-file` o, por defecto, `privateDirOf(env)/agent-providers.json`; así los perfiles no se pierden por aislar `JAV_PRIVATE_DIR`.
  - Nunca se copia `assets.json`. Con claude o codex no se copia nada.
- **Agente**:
  - Mismos permisos que el chat con «Editar» (`design`): sin exportar a disco, sin imágenes remotas, sin `assets`, sin plan y sin crítica.
  - Esfuerzo `medium` por defecto; con `--effort` se admite `low`, `medium` o `high`.
  - `--max-budget-usd` (solo Claude) acota el gasto.
  - El proveedor por defecto es el primer CLI instalado (claude y luego codex). `api` solo se usa con `--provider api`.

## Requisitos e invocación

- Node ≥ 22 (probado en 24.22.2). Para imágenes, o para que el agente pueda capturar, hace falta Chrome o Chromium (`--chrome`, `CHROME_PATH` o las rutas conocidas). Para `-p` hace falta Claude Code o Codex con la sesión iniciada, o perfiles por API.
- Desde el repositorio: `npm run build` (para `dist/`) y luego `node bin/jav.mjs …`.
- Autónomo: `npx tsx scripts/build-cli.ts` compila el editor en `build/cli/editor` sin tocar `dist/`. Con `--reuse-dist` copia el `dist/` actual. Resultado: `node build/cli/jav.mjs …`. La carpeta `build/cli` (37 MB) se puede copiar a cualquier sitio: se probó desde `/tmp/javcli-standalone`, fuera del repositorio y sin `node_modules`.

## Receta de integración para el padre (archivos que no edité)

`package.json`:

```jsonc
{
  "bin": { "jav": "bin/jav.mjs" },
  "scripts": {
    "cli": "node bin/jav.mjs",
    "cli:build": "tsx scripts/build-cli.ts",
    "cli:smoke": "tsx scripts/smoke-cli.ts"
  }
}
```

- `bin/jav.mjs` importa `tsx/esm/api`. Hoy `tsx` es devDependency: con `npm link` o `npx jav` dentro del repositorio funciona. Para publicarlo, el `bin` debería apuntar a `build/cli/jav.mjs` (sin dependencias en tiempo de ejecución) e incluir `build/cli` en `files`. No hace falta ninguna dependencia nueva; `ws` y `esbuild` ya están.
- `tsconfig.json` → `include`: añade `"scripts/build-cli.ts"` y `"scripts/smoke-cli.ts"`. Ya pasan `tsc --noEmit` con un tsconfig temporal que extiende el del repositorio. `src/server/cli` y `tests/server/cli` ya están dentro de `src` y `tests`.
- `AGENTS.md`: fila de comandos (`node bin/jav.mjs`, `scripts/build-cli.ts`, `scripts/smoke-cli.ts`) y una línea en `server/` → `cli/` (CLI `jav`: runtime aislado, editor headless y archivos atómicos).
- `main.ts` **no necesita cambios**: el CLI usa `JAV_PORT` (puerto libre comprobado y reintentos), `JAV_INSTANCE_ID`, `JAV_DIST_DIR`, `JAV_MCP_BUNDLE` y `JAV_PRIVATE_DIR` como ya los lee. Una mejora opcional: con `JAV_PORT=0` que escuche en un puerto efímero y lo imprima. Eso eliminaría la ventana de carrera entre «puerto libre» y `listen`, que hoy se cubre con reintentos.
- `.gitignore`: `build/` ya está ignorado.

## Evidencia (ejecutada el 6 nov. 2026, macOS ARM, Chrome 156, Node 24.22.2)

Pruebas (`tests/server/cli/`):

```
npx tsx --test tests/architecture.test.ts tests/server/cli/*.test.ts   → 39/39
npx tsx --test tests/server/cli/e2e.test.ts                            → 8/8 (≈17 s; procesos reales)
npm run typecheck                                                      → sin errores
tsc --noEmit sobre scripts/build-cli.ts y scripts/smoke-cli.ts         → sin errores
```

- `args.test.ts` (7): contrato `-i/-o/-p`, formatos, `--opción=valor` y la matriz de errores de uso.
- `files.test.ts` (6, fs real): entrada inexistente, carpeta, vacía o demasiado grande; misma ruta, `./`, enlace duro, enlace simbólico y carpeta enlazada rechazados también con `--force`; existe sin `--force`, carpeta inexistente; carrera (el nombre aparece durante el trabajo); `--force` con `rename` que no toca otro enlace duro; salida convertida en enlace duro de la entrada antes de publicar; ningún temporal sobrante.
- `agent.test.ts` (6): proveedor automático o explícito, `api` con o sin perfiles o clave, ajustes (`medium`), `agent:send` y fin del encargo.
- `runtime.test.ts` (6): entorno sin `JAV_*`/`NODE_OPTIONS` (centinela `sk-SENTINEL` ausente), puertos reservados, argumentos de Chrome (sin `--no-sandbox` ni puerto de depuración), `allowedRequest`, firmas de imagen, pre-validación y `stageProviders` (enlace simbólico, inexistente, > 64 KiB, 0600).
- `e2e.test.ts` (8, procesos reales):
  - Matriz de códigos 2/3/4/5 sin arrancar nada; solo JSON en stdout.
  - **FIXTURE** que edita: salida con el nodo nuevo, entrada con el mismo hash, banderas del runner (`--effort medium`, `dontAsk`), servidor muerto y temporales borrados.
  - **FIXTURE** con error → 6. Sin cambios con `--require-change` → 6.
  - Colgado con `-t 8` → 8: el pid del agente, el servidor y la carpeta temporal desaparecen.
  - `SIGTERM` → 143, agente muerto.
  - Render real PNG, JPEG, WebP y PDF con firma, hash, 320×200 y Chrome y perfil eliminados; no pisa sin `--force`.
  - FIXTURE más imagen real (480×200: el render refleja el cambio).
  - Los casos con FIXTURE y Chrome se saltan en Windows o sin Chrome o `dist/`.

`npx tsx scripts/smoke-cli.ts --real claude --out /tmp/javcli-evidence` → 9/9 sin fallos (evidencia en `/tmp/javcli-evidence/smoke-cli.json`). En **todos** los casos, la entrada conservó el sha256 `7cc64c86…`, el mismo inodo `114203846` y el mismo `mtime`; servidor y Chrome muertos; ninguna carpeta `jav-cli-*` sobrante; `cleanup.alive = []`.

| Caso | Tipo | Exit | Artefacto (firma · bytes) |
|---|---|---|---|
| solo imagen PNG | sin agente | 0 | `89504e470d0a1a0a` · 5318 B |
| solo imagen JPEG ×2 | sin agente | 0 | `ffd8ffe0…` · 9801 B (640×400) |
| solo imagen WebP | sin agente | 0 | `52494646…` · 2840 B |
| solo imagen PDF | sin agente | 0 | `255044462d312e34` · 5161 B |
| no pisa sin `--force` | sin agente | 4 | — |
| salida = entrada | sin agente | 4 | — |
| agente + imagen | FIXTURE | 0 | `.jav` 6331 B + PNG 6059 B |
| agente colgado, `-t 8` | FIXTURE | 8 | — |
| **agente REAL** | **Claude Code, `claude-sonnet-5-5`, `medium`, ≤ 1 USD** | 0 | `.jav` 6111 B + PNG 7571 B |

Encargo REAL: «Cambia el texto «Hola CLI» de la Tarjeta por «Hola desde jav» y el relleno de la Tarjeta a #16A34A. No cambies nada más.»

- Herramientas usadas: `jav_search_nodes` ×2 y `jav_batch_design`.
- Tiempo: ≈ 8,5 s. Coste informado por el stream: ≈ 0,08 USD.
- `diff` entrada/salida: solo `fill` `#2563EB` → `#16A34A`, `text` → «Hola desde jav» y `meta.updatedAt`.
- El PNG muestra la tarjeta verde con el texto nuevo.
- Una ejecución real anterior (`/tmp/javcli-real2`) dio el mismo resultado: 6,5 s, 0,077 USD.

Otras comprobaciones a mano:

- `SIGINT` durante un agente colgado → 130, fixture muerto, sin Chrome ni temporales.
- **Bundle copiado a `/tmp/javcli-standalone`**: `--version`, render WebP 320×200 y FIXTURE más PNG 480×200 con `runtime.kind = "bundle"`.
- Página con 5 raíces repartidas en 37 200 px: las 5 aparecen. La escala bajó a 0,1075 por el tope de 4000 px, y ahora se avisa.

## Límites y pendientes

- Solo probado en macOS ARM. El código de Windows (`taskkill /T /F`, sin señales de grupo, `findChrome` de Windows) y el de Linux **no se han ejecutado**. En Windows el fixture e2e se salta.
- Codex real **no** se ejecutó (solo Claude). `--provider api` solo está probado en sus errores (sin perfiles): no hay claves.
- En Windows la parada no es ordenada: no hay `SIGTERM`, así que `agents.stopAll()` no se ejecuta y se confía en `taskkill /T`. Los agentes se lanzan con `detached`; hay que verificar que `/T` alcanza sus árboles.
- Entre «puerto libre» y `listen` hay una ventana de carrera. Se cubre con reintentos y la verificación de `JAV_INSTANCE_ID`; `JAV_PORT=0` en `main.ts` la eliminaría.
- La imagen tiene como tope 4000 px por lado (lo impone el editor) y la captura tiene un tiempo de 20 s en el puente.
- Las fuentes de Google se descargan a una caché temporal en cada ejecución, salvo con `--offline-fonts`. Las pruebas usan `--offline-fonts`.
- Un `.jav` > 16 MiB se rechaza (`input`). El límite de cuerpo del RPC es de 20 MB.
