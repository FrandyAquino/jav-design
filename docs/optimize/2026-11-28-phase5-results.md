# Fase 5 · Persistencia, apertura y arranque · Resultados · 2026-11-28

Plan: [`2026-11-28-performance-plan.md`](2026-11-28-performance-plan.md) (Fase 5). Línea base:
[`2026-11-28-phase0-baseline.md`](2026-11-28-phase0-baseline.md). M5, Node 24.22, Electron 44.10 (Node 24.22.1).
Máquina con otras sesiones activas: diferencias < 10 % son ruido. Medianas de 9 ejecuciones salvo que se diga.

## Cambios

### 1. Guardado fuera del hilo del servidor (`src/server/storage/docSerializer.ts`)

- `DocumentSerializer`: un `worker_threads` perezoso por `DocStore`. El hilo principal solo hace
  `JSON.stringify` compacto y pasa la cadena; el hilo interpreta, escribe el texto indentado del `.jav`, su sha256 y
  la instantánea comprimida del historial, y devuelve los búferes transferidos (sin copia).
- Medido antes de decidir (`scripts/benchmark-persistence.ts` y pruebas sueltas): la copia estructurada del objeto
  costaba 4,3 ms (13k) y 16,6 ms (50k); `stringify` compacto + `postMessage` de la cadena, 3,4 y 11,9 ms. Se pasa la
  cadena. `docText(JSON.parse(JSON.stringify(doc))) === docText(doc)` para datos JSON; la prueba lo comprueba con
  Unicode, sustitutos sueltos, `-0`, `1e21`, etc., y la huella lo vuelve a comprobar al leer cada instantánea.
- El código del hilo es una cadena fija del módulo (`new Worker(src, { eval: true })`), solo con módulos de Node: no
  hay archivo aparte que empaquetar. Comprobado con `server.mjs` de escritorio ejecutado con
  `ELECTRON_RUN_AS_NODE`, `build-cli.ts` y `build-extension.ts`.
- Umbral: se usa el hilo si el último guardado (o el archivo abierto) pasa de 512 KiB (≈ 1.500 nodos); por debajo,
  el hilo principal como antes (< 1 ms). Si el hilo no arranca o se cae, lo pendiente y lo siguiente se hace en el
  hilo principal, con un aviso en consola una vez. El hilo se cierra tras 15 s sin trabajo y no retiene el proceso.
- Sin cambios: orden de guardados (`DocStore.write` sigue encadenando por documento y captura cabeza/pilas de forma
  síncrona antes de esperar), escritura atómica con fsync, publicación con comprobación de identidad, `flush` al
  borrar/cerrar, errores visibles y el `.jav` indentado byte a byte igual.
- **Hallazgo en el camino**: cada guardado releía el `.jav` entero y calculaba su sha256 en el hilo principal
  (`externalChange`), porque la firma recordada tras publicar era la del temporal antes del `rename`, y `rename`
  cambia el `ctime`. Ahora `HistoryFiles.publish` adopta la firma posterior **solo** si el nombre sigue siendo
  nuestro inodo con el mismo tamaño y `mtime`; si no, la de antes (y el guardado siguiente lee y compara, como
  siempre). La prueba «una escritura externa después de publicar…» sigue pasando.

### 2. Instantáneas del historial en JSON compacto (`historyFiles.ts`)

- Contenido: cabecera `"\0jav-compact-1\n"` + `JSON.stringify(doc)`, gzip nivel 6. La huella sigue siendo la del
  texto indentado (la del `.jav`), así que índice, versiones y publicación no cambian.
- Lectura: sin cabecera → formato antiguo, tal cual; con cabecera → se reconstruye el texto indentado, se aplica el
  tope de siempre al texto reconstruido y se comprueba la huella («instantánea alterada» si no coincide).
- Los cambios externos se siguen guardando como sus bytes exactos (formato antiguo): no tienen por qué ser canónicos.
- `putSnapshot` recibe `{ raw }` (externo), `{ gz }` (ya comprimida por el hilo) o `{ doc }` (se comprime con el
  gzip asíncrono del pool de libuv, como antes).

### 3. Validación compilada al abrir (`src/server/storage/compiledSchemas.ts`)

- Documentación consultada (ctx7, zod v4.6.7): `z.compile(schema)` devuelve un clon con un camino generado; ante
  cualquier entrada que ese camino no acepta, Zod la pasa por el parser de siempre, que es quien da los errores. Sin
  `strict`, si no puede compilar devuelve el original.
- Solo se compila `NodeHeadSchema` (el 90 % del perfil de `validateDocument`) y solo en el servidor:
  `installNodeHeadCompiler` en `core/model/schema.ts` permite que el servidor lo sustituya. El editor no lo importa
  (CSP sin `unsafe-eval` y tope del bundle inicial). Compilar cuesta ≈ 35 ms, así que se hace la primera vez que
  `DocStore` abre un documento de ≥ 1 MB, no al arrancar.
- Prueba diferencial (`tests/server/storage/compiledSchemas.test.ts`): todos los nodos del documento inicial y de
  todos los kits, más 15 mutaciones inválidas por nodo de muestra: mismo `success`, misma salida y mismos `issues`
  (mensaje, ruta, código); `validateDocument` da el mismo documento y el mismo error con y sin compilar.

### 4. Escritorio (`desktop/main.ts`, `src/server/main.ts`, `src/server/desktopIpc.ts`)

- `v8CacheOptions: "bypassHeatCheck"` en la ventana principal (no en la de snapshots ni en la del público).
- El servidor arranca en paralelo a la shell de login (`loadShellPath`). macOS/Linux empaquetados abren el canal
  IPC (como ya hacía Windows) y el PATH llega con `{ type: "jav:path" }`, validado (`shellPathMessage`: una línea,
  sin NUL, ≤ 32 KiB). La ventana se crea después de recibirlo: ningún agente puede lanzarse con el PATH viejo. Efecto
  colateral: si el proceso principal muere, el servidor se apaga guardando (`disconnect`), como en Windows.
- Caché de compilación de V8 con `NODE_COMPILE_CACHE=<userData>/compile-cache` en el entorno del servidor
  empaquetado; el servidor la borra de `process.env` al arrancar para que no la hereden agentes, Chrome ni plugins.
  `module.enableCompileCache()` dentro de `main.ts` **no** sirve: `server.mjs` es un único archivo ya compilado
  cuando se ejecuta esa línea.
- Sin cambios en `desktop/permissions.ts`, fuses, sandbox ni flags de GPU.

## Mediciones

`npx tsx scripts/benchmark-persistence.ts` (antes = el camino anterior reproducido en el script):

| Medida | pages 13k (4,7 MB) | mixta 15k (4,7 MB) | pages 50k (17,5 MB) |
|---|---|---|---|
| Hilo principal por guardado, antes (texto + sha256 + 2 codificaciones) | 14,2 ms | 13,3 ms | 56,8 ms |
| Hilo principal por guardado, ahora (con hilo) | 3,3 ms | 4,0 ms | 12,1 ms |
| Latencia del guardado con hilo (no bloquea) | 33 ms | 36 ms | 121 ms |
| Instantánea en disco, antes → ahora | 96,5 → 64,6 KB | 107,9 → 85,2 KB | 352,3 → 234,8 KB |
| gzip (pool de libuv), antes → ahora | 22,2 → 6,7 ms | 21,1 → 8,7 ms | 82,2 → 25,6 ms |
| Leer una instantánea, antiguo → compacto | 16,0 → 20,9 ms | 15,6 → 21,5 ms | 59,5 → 78,4 ms |
| `validateDocument`, runtime → compilado | 88,5 → 65,5 ms | 101,0 → 76,9 ms | 321,4 → 243,3 ms |

`DocStore` real, commit + guardado completo con fsync, mediana de 9 (antes = commit `bbdd2a9`, mismo método:
intervalo de 1 ms; «ocupado» = suma de lo que pasa de 2 ms entre disparos):

| | Bloqueo máximo antes → ahora | Hilo ocupado antes → ahora | `.jav-history` tras 10 commits |
|---|---|---|---|
| pages 13k | 12,4 → 3,6 ms | 20,2 → 1,6 ms | 1.068 → 716 KB |
| mixta 15k | 12,0 → 4,2 ms | 19,3 → 2,3 ms | 1.200 → 936 KB |
| pages 50k | 44,5 → 13,2 ms | 86,3 → 11,4 ms | 3.840 → 2.564 KB |

Arranque de `server.mjs` con el Node de Electron hasta `/api/health` (mediana de 6): 323 ms sin caché, 275 ms con
`NODE_COMPILE_CACHE` caliente. El paralelo con la shell ahorra además lo que tarde la shell de login (cientos de ms
con un `.zshrc` normal, hasta el tope de 4 s); no se midió en la app empaquetada.

## Verificación

- `npm run typecheck` en verde.
- `npm test`: 4.352/4.363. Los 11 fallos son los previos de Chrome real (3 en `tests/server/code/runtime.test.ts`,
  2 en `tests/server/plugins/runtime.test.ts`, 6 en `tests/server/registries/converter.test.ts`); ninguno nuevo.
- Pruebas nuevas: `tests/server/storage/docSerializer.test.ts` (hilo = hilo principal byte a byte, orden FIFO,
  caída del hilo y `close`, instantáneas antiguas/compactas/alteradas/enormes, `.jav` indentado, firma tras publicar,
  reinicio y deshacer, historial con instantáneas antiguas, borrar durante un guardado),
  `tests/server/storage/compiledSchemas.test.ts` (diferencial de Zod) y `tests/server/desktopIpc.test.ts`.
- Las suites de `tests/server/storage`, `ide`, `api` y `extension` (477 pruebas) pasan también forzando el hilo
  para todo documento (umbral 0).
- `npx tsx scripts/build-desktop.ts` (12 s), `build-cli.ts`, `build-extension.ts` y `smoke-cli.ts` en verde;
  `server.mjs` de escritorio con IPC: arranca, acepta `jav:path`, crea la caché y se apaga al desconectar. No se
  firmó ni empaquetó la `.app` (no se acredita Electron empaquetado).

## Riesgos

- Instantáneas compactas: una versión anterior de Jav **no** puede leer un historial escrito por esta (lo vería como
  instantánea alterada y perdería esos pasos/versiones, no el `.jav`). Volver atrás de versión afecta al historial.
- Leer una instantánea compacta cuesta +30 % (reconstruir el texto para comprobar la huella). Se lee al abrir con
  historial pendiente, al deshacer más allá de la memoria y al comparar/restaurar versiones.
- El hilo usa `eval: true` con código fijo del módulo (nunca datos). Si no arranca en algún entorno, el guardado
  vuelve al hilo principal con aviso: más lento, no incorrecto.
- La firma tras publicar confía en (inodo, tamaño, `mtime`) del archivo recién renombrado: el mismo límite residual
  que ya documenta `sameContentSig` (un escritor que reescribe en sitio con el mismo tamaño y el mismo `mtime` en ns).
- IPC en macOS/Linux: el servidor se apaga si el proceso principal se desconecta (antes podía quedar huérfano).

## Descartado

- **`minify` de `server.mjs`/`mcp.mjs`**: 8,0 → 6,0 MB, pero arranque igual (321 frente a 323 ms sin caché, 267
  frente a 275 con caché) y peores trazas. No compensa.
- **Copia estructurada del documento al hilo**: 30–40 % más cara que pasar el JSON compacto.
- **Compilar Zod al arrancar o en el editor**: 35 ms de arranque para documentos pequeños; en el editor, `new
  Function` choca con la CSP y suma peso al bundle inicial.
- **Reutilizar el texto de páginas sin cambios**: con el hilo, el coste restante del hilo principal es el
  `stringify` compacto (3–12 ms); trocear por páginas obliga a rehacer el indentado a mano y no baja de ahí.

## Diseño pendiente · historial como deltas inversos (no implementado)

Objetivo: que cada paso persistido ocupe lo que cambia, no el documento entero.

- Formato: `snap/<hash>.json.gz` sigue existiendo para la cabeza, las versiones con nombre y una instantánea completa
  cada N pasos (p. ej. 16) o cuando la cadena de deltas supere el 50 % del tamaño de la completa. Los pasos
  intermedios son `delta/<hash>.json.gz` = `{ base: <hash>, delta: DocumentDelta }` con
  `createDocumentDelta(después, antes)` (ya existe y está probado en `documentDeltaParity.test.ts`).
- Índice: versión 2 con `kind: "snap" | "delta"` por entrada; la versión 1 se sigue leyendo (todo `snap`).
- Lectura: reconstruir desde la instantánea completa más cercana aplicando deltas (`applyDocumentDelta`) y
  comprobar la huella al final; una cadena rota invalida solo los pasos que dependen de ella (aviso `step-lost`).
- Restaurar una versión sigue exigiendo un respaldo duradero previo; las versiones siempre son completas.
- Recogida: una completa no se borra mientras algún delta la use como base.
- Riesgo: deshacer síncrono (`readSnapshotSync`) tendría que aplicar cadenas de deltas en el hilo principal; acotar
  la longitud de la cadena o precargar.

## Texto propuesto para `AGENTS.md`

No se edita en esta rama. Sección sugerida (tras «Rendimiento de edición y agentes»):

```md
## Persistencia y arranque · fase 5 (2026-11-28)

- `server/storage/docSerializer.ts`: a partir de 512 KiB el guardado serializa en un `worker_threads` (código fijo con
  `eval: true`, sin archivo que empaquetar): el hilo principal solo hace `JSON.stringify` compacto. Sin hilo, el mismo
  resultado en el hilo principal. El orden lo sigue poniendo `DocStore.write`; el `.jav` sigue indentado.
- Instantáneas de `.jav-history` en JSON compacto con la cabecera `COMPACT_SNAPSHOT_MARK`; la huella es la del texto
  indentado. Se leen también las antiguas; los cambios externos se guardan tal cual. No hay vuelta atrás de versión.
- `HistoryFiles.publish` recuerda la firma del archivo ya renombrado solo si es nuestro inodo con mismo tamaño y
  `mtime`: no volver a la firma del temporal (cada guardado releía y resumía el archivo).
- El servidor compila el esquema de nodo con `z.compile` (`server/storage/compiledSchemas.ts`, al abrir el primer
  documento ≥ 1 MB) mediante `installNodeHeadCompiler`; el editor nunca. Toda regla nueva de nodo debe pasar
  `tests/server/storage/compiledSchemas.test.ts`.
- Escritorio: servidor en paralelo a la shell de login; el PATH llega por IPC (`jav:path`, `server/desktopIpc.ts`)
  antes de crear la ventana. `NODE_COMPILE_CACHE` solo para `server.mjs` y borrada del entorno al arrancar.
  `v8CacheOptions: "bypassHeatCheck"` en la ventana principal. Benchmark: `scripts/benchmark-persistence.ts`;
  resultados en `docs/optimize/2026-11-28-phase5-results.md`.
```

## Tras la revisión de seguridad (2026-11-28)

`jav-security-reviewer` aprobó el cambio sin bloqueantes. Se aplicó además:

- **Caché de compilación retirada.** `NODE_COMPILE_CACHE` en `userData/compile-cache` era un directorio escribible
  por cualquier proceso del usuario cuyo bytecode se ejecutaría dentro del servidor sin firma. El ahorro (~50 ms
  de arranque en caliente) no compensa esa superficie: el escritorio ya no la define y el servidor sigue borrando
  la variable heredada antes de lanzar nada. Las cifras de arranque de arriba que la usan ya no aplican.
- PATH por IPC: solo entradas absolutas (una vacía o relativa buscaría `claude`/`codex`/`npm` en la carpeta del
  servidor) y se acepta una sola vez.
- Worker de serialización con `env: {}`.
- Instantánea compacta mayor que el tope: se rechaza antes de parsear y reindentar.
- La prueba diferencial de `z.compile` fija entradas hostiles (`javascript:`, `data:text/html`, `//host`,
  `url(…)`, CSS en `fontFamily`, `__proto__`/`constructor` en `overrides` y `propValues`).

Pendiente señalado por la revisión, sin cambiar: el orden de `shutdown` hace `dispose` de equipos, importador web,
plugins y runtime de código antes de `store.flush()` sin tope de tiempo (ya era así); con el padre desconectado
nadie fuerza la salida si uno se cuelga. La firma adoptada en `publish` admite, en teoría, una reescritura externa
del mismo inodo que forje `mtime` en microsegundos.
