# 024 · Importar `.jav` desde la web

Pedido: TASKS.md · Sprint 3 · 3.5 «Importar `.jav` desde la web» (`editor`): botón Importar en la web (hoy solo existe en la app de escritorio).

Modo autónomo (trabajo de fábrica 20261101-202356-48fc): no hay persona. Las decisiones van en «Decisiones tomadas» con su porqué; no hay preguntas abiertas bloqueantes.

Estado de partida (código leído el 2026-11-01 sobre `cf45a41`, rama `sprint3/importar-jav-web`):
- **Escritorio**: `desktop/main.ts · openFiles` (línea ≈ 253) comprueba extensión `.jav`, abre con `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, exige archivo normal y `MAX_IMPORT` = 20 MB **antes de leer**, y llama por HTTP al RPC `importDocument {content, name: basename sin .jav}`. Con `dropped` muestra «Documento abierto con cambios · Se descartaron N valores no válidos: a, b…» (6 primeros); el error, «No se pudo abrir el documento · x.jav: motivo». Menú Archivo › «Abrir…» (`CmdOrCtrl+O`, `openDialog`, varios archivos).
- **Servidor**: `src/server/api/rpc.ts · importDocument` (línea 422): `refuseReadOnly(p)` + `refuseDocuments(agentOf(p))`, luego `store.importDocument(content, name)` y `store.activate(id)`; devuelve `{ id, active, dropped }`. `DocStore.importDocument` (`src/server/storage/documents.ts:262`): tope 50 MB, `JSON.parse` («el archivo no es un documento Jav (JSON inválido)»), `validateDocument` y, si falla, `repairDocument` + `validateDocument` otra vez (si sigue fallando, lanza `JavValidationError` «<nombre>: no es un documento Jav válido» u otro motivo del esquema); nombre del propio archivo (≤ 120) o el de reserva; id nuevo con `slugify` sin pisar ninguno (reservado en `allocatedIds`). `activate` vacía la selección y emite `active`: el hub manda el documento nuevo a todos los editores.
- **Editor ↔ servidor** solo por WebSocket (`src/editor/services/net.ts`). `createDocument` manda `{type:"create"}` sin respuesta; el patrón con respuesta es `fonts` → `fonts:result {ref, ok, …}` (`sendFonts`, `pendingFonts`, temporizador 60 s, `rejectPending` al cerrar). `src/server/editor/messages.ts` despacha (`refOf` recorta `ref` a 64; la persona firma `USER = "Tú"`). Un error lanzado en el manejador llega como `{type:"error"}` → `showError` (aviso rojo, 6 s, uno a la vez). `maxPayload` del WS: **25 MB** (`src/server/main.ts:120`): pasarse **cierra la conexión** (código 1009), no da un error amable.
- **Menú de documento**: `src/editor/app/TopBar.tsx` (Popover `role="menu"` «Documentos», `w-[260px]`, filas `menuitemradio` `h-8`). No tiene acciones ni tope de alto.
- **Soltar y pegar archivos**: `Canvas.tsx · onDrop` y `App.tsx · useClipboard` (archivos del portapapeles) llaman a `insertDroppedFiles(files, at)` de `src/editor/state/importFiles.ts` (spec 023), que separa SVG de raster **por contenido** (cabecera de 4 KB) y manda lo demás a `insertImages`. Hoy un `.jav` soltado acaba en `insertImages` → «no es una imagen compatible».
- **Tamaños reales**: `documents/proyecto-jav-2.jav` pesa 9,2 MB; envuelto en un mensaje JSON crece ×1,07 (×1,17 el más pequeño, por las comillas escapadas). Las imágenes en `data:` (base64) apenas crecen al escaparse.
- **El editor no sabe si corre en la app de escritorio** (no hay preload ni IPC; `desktop/permissions.ts` solo concede notificaciones y escritura saneada del portapapeles).

## Objetivo

Desde el editor web (navegador o ventana de escritorio), abrir uno o varios archivos `.jav` del disco como documentos nuevos, igual que Archivo › Abrir… del escritorio: el documento importado queda activo y un aviso dice qué entró, qué valores se descartaron o por qué no se pudo.

Dos entradas: «Importar…» en el menú de documento de la barra superior, y soltar (o pegar como archivo) un `.jav` sobre el canvas.

Fuera de alcance (con motivo):
- **Herramienta MCP o RPC nuevo para agentes**: `importDocument` ya existe por `POST /api/rpc` y los agentes de grupo y de solo lectura siguen rechazados; no se amplía nada (D7).
- **Fusionar un `.jav` dentro del documento actual** (importar sus páginas o nodos): otra funcionalidad; esta solo crea documentos nuevos, como el escritorio.
- **Cambiar `desktop/main.ts`**: «Abrir…» del escritorio sigue igual (D6).
- **Borrar o deshacer la importación**: no existe borrar documentos en el editor; importar no pisa nada, así que no necesita deshacer ni confirmación (principio 4 de jav-app-ux).
- **Soltar archivos fuera del canvas** (Capas, Inspector, barra superior): hoy el navegador abre el archivo en la pestaña; es así también para imágenes y SVG. Se resuelve aparte.
- **Atajo ⌘O** (D5).
- **Bloquear la importación con agentes trabajando**: abrir un documento del menú tampoco se bloquea hoy; se mantiene la paridad.

## Decisiones tomadas

### D1 · Mensaje WS nuevo con respuesta: `doc:import` → `doc:imported`
- **Elegido**: un mensaje propio, copiado del patrón `fonts`/`fonts:result`:

```ts
// src/server/editor/messages.ts (aditivo a EditorMessage)
| { type: "doc:import"; ref: string; name: string; content: string }

// respuesta, solo a ese socket (nunca broadcast)
{ type: "doc:imported"; ref: string; ok: true; id: string; name: string; dropped: string[]; droppedCount: number }
{ type: "doc:imported"; ref: string; ok: false; error: string }
```
- El manejador construye los parámetros **campo a campo** y firma como la persona: `rpc.importDocument({ content, name, agent: USER })`. Nada de `...msg`: un `agent`, `docId`, `chat` o `group` del cliente no llega al RPC.
- Validación en el manejador, antes de llamar al RPC (todas responden `ok:false`, sin lanzar):
  - `content` no es string o está vacío → «el archivo está vacío».
  - `content.length > MAX_IMPORT_CHARS` (`24 * 1024 * 1024`) → «el archivo es demasiado grande (máx. 24 MB)» (defensa en profundidad: el WS ya corta a 25 MB y `DocStore` a 50 MB).
  - `name`: si no es string, «Importado»; si lo es, una línea (`/[\u0000-\u001f\u007f  ]/g` → espacio, recortado), ≤ 120 caracteres; vacío → «Importado». Es solo el nombre **de reserva**: `DocStore` usa el `name` del propio `.jav` si lo tiene.
- Respuesta OK: `name` = `(await store.get(id)).name`; `dropped` = los 50 primeros, cada uno en una línea y ≤ 120 caracteres; `droppedCount` = total. Así un `.jav` con miles de valores rotos no produce una respuesta enorme.
- Fallo del RPC (JSON inválido, esquema, disco, solo lectura…): `ok:false, error: err.message` **y no se relanza**. El editor muestra el error él mismo con el nombre del archivo (D4); relanzar daría un segundo aviso rojo genérico encima.
- **Por qué no reutilizar `create`**: no tiene respuesta, y el editor necesita saber qué archivo falló y qué valores se descartaron. **Por qué no `POST /api/rpc` desde el navegador**: el editor solo habla por WS (AGENTS.md); abrir el RPC HTTP al navegador sería un camino nuevo que proteger.

### D2 · Topes de tamaño: 20 MB por archivo antes de leer, 24 MB por mensaje
- **Archivo**: `MAX_JAV_FILE_BYTES = 20 * 1024 * 1024`, comprobado con `file.size` **antes de leer** nada. Es el mismo número que el escritorio (`MAX_IMPORT`): un documento que se abre en una app se abre en la otra.
- **Mensaje**: `MAX_IMPORT_MESSAGE_BYTES = 24 * 1024 * 1024`, medido sobre el mensaje ya serializado (`new TextEncoder().encode(json).byteLength`) justo antes de `send`. Por qué: el `.jav` viaja como string JSON y se escapa (comillas, `\`, saltos de línea); los documentos reales crecen ×1,07–×1,17, así que 20 MB caben con margen, pero uno patológico podría pasar de 25 MB, y pasarse de `maxPayload` **cierra el socket** (el editor se desconecta y reconecta, y la persona no sabe por qué). 1 MB de margen bajo los 25 MB cubre `type`, `ref` y `name`. Si se pasa: error «es demasiado grande para enviarlo al servidor (máx. 24 MB)» y no se envía nada.
- **Descartado**: base64 (×1,33 siempre: 20 MB → 26,7 MB, no cabe) o parsear y volver a serializar compacto en el navegador (duplica memoria y procesa el JSON hostil en el cliente sin necesidad; la validación es del servidor). **Descartado** subir `maxPayload`: afecta a todo el WS (lo usan agentes y fuentes) por una sola función.
- Memoria: un archivo de 20 MB ocupa a la vez el texto, el JSON y sus bytes (≈ 65 MB transitorios) en una sola importación; por eso los archivos van **de uno en uno** (D3).

### D3 · Varios archivos: uno detrás de otro, máximo 10 por gesto
- `MAX_JAV_FILES = 10` (como `MAX_SVG_FILES`): más es casi seguro un arrastre accidental de una carpeta → «Importa como mucho 10 documentos a la vez» y no entra ninguno.
- Cada archivo es su propio `doc:import`, en orden y esperando la respuesta del anterior. Un error no detiene a los demás. Cada importación activa su documento, así que al final queda activo **el último que entró**.
- Una sola importación a la vez en todo el editor: mientras dura, «Importar…» está deshabilitado y soltar otro `.jav` da «Espera a que termine la importación en curso».
- Tiempo máximo por archivo: 60 s sin respuesta → «el servidor no confirmó la importación a tiempo». Perder la conexión → «se perdió la conexión antes de confirmarlo; revisa la lista de documentos» (puede que el servidor sí lo guardara).

### D4 · Detección por contenido, no por extensión
- `looksLikeJav(head)`: sobre los primeros 4 KB (`file.slice(0, 4096).text()`), quitando BOM y espacios, el primer carácter es `{` **y** aparece `"format"` `:` `"jav"` (expresión acotada `/"format"\s*:\s*"jav"/` sobre esos 4 KB, sin riesgo de ReDoS). Todo `.jav` que escribe Jav empieza por `"format": "jav"` (`blankDocument`, kits, starter y `DocStore.write` conservan ese orden).
- **Soltar/pegar** (`insertDroppedFiles`): los `.jav` se separan **antes** que los SVG. Un `.jav` renombrado a `.txt` o sin extensión se importa; un PNG renombrado a `.jav` sigue siendo imagen.
- **Menú «Importar…»**: el selector sugiere `.jav` (`accept=".jav,application/json"`, que es solo una pista), pero se mira el contenido igual: lo que no parece `.jav` da «no es un documento .jav» sin enviarse.
- Un `.jav` escrito a mano con `format` más allá de los 4 KB: desde el menú da «no es un documento .jav»; es un caso raro y reversible (subir el tope de la cabecera es aditivo).
- Se quita un BOM inicial del texto antes de enviarlo (`JSON.parse` falla con BOM).

### D5 · Sin atajo de teclado (por ahora)
- **Por qué**: ⌘O en el navegador es «Abrir archivo» del propio navegador, y en el escritorio es Archivo › Abrir…, que ya importa por el camino nativo (con `O_NOFOLLOW`). Si el editor capturara ⌘O con `preventDefault`, en escritorio taparía su menú nativo con otro diálogo que hace lo mismo. «Importar…» se alcanza por teclado: Tab hasta «Documento: …», Enter, flechas, Enter.
- Reversible: añadir el atajo solo en navegador necesitaría saber si es escritorio, que hoy no se sabe (no hay preload); queda en «Preguntas abiertas».

### D6 · Convivencia con Archivo › Abrir… del escritorio
- El escritorio **no cambia**. En la ventana de escritorio también aparece «Importar…» del menú de documento (es el mismo editor) y soltar un `.jav` sobre el canvas también funciona: los dos caminos llaman al mismo `importDocument`, que valida y nunca pisa. Electron abre su diálogo nativo para `<input type="file">`; no hace falta ningún permiso nuevo en `desktop/permissions.ts`.
- Diferencias aceptadas: el escritorio avisa con diálogos nativos y lee del disco con `O_NOFOLLOW`; la web avisa con el aviso del editor y lee lo que el navegador le da (un `File` ya elegido por la persona; no hay rutas ni enlaces simbólicos en juego).

### D7 · Seguridad: el contenido es dato y no se amplía a los agentes
- El `.jav` es dato hostil: el editor no lo parsea ni lo interpreta (solo mira la cabecera); toda la validación es la del servidor (`JSON.parse` → `validateDocument`/`repairDocument` con `safe.ts`). Nombres y valores descartados que vuelven del servidor se muestran como texto en React (sin `dangerouslySetInnerHTML`), en una línea y acotados.
- Solo el editor puede mandar `doc:import`: el WS exige Host y Origin exactos del editor (`main.ts`); una página web cualquiera no abre el socket.
- Firma `USER` («Tú»): `refuseReadOnly` y `refuseDocuments` siguen en `rpc.importDocument` sin tocar; el Crítico de variantes y los agentes de grupo siguen rechazados por `POST /api/rpc` (`tests/server/agents/spawnSecurity.test.ts`, `tests/server/api/rpc.test.ts`). No se registra ninguna herramienta MCP ni se toca `toolsFor`.
- Límites **antes de leer**: `file.size` (20 MB) y número de archivos (10) antes de `file.text()`; cabecera de 4 KB para decidir; tope del mensaje antes de enviar; tope de `content` en el manejador; `DocStore` mantiene su tope de 50 MB.
- Rutas en disco: las pone `DocStore` (`slugify` + `ID_RE` + sin pisar), nunca el nombre del archivo del cliente.

## Experiencia

### Importar desde el menú
1. Clic en el nombre del documento (barra superior) → menú «Documentos»: la lista de siempre y, debajo de un separador, **«Importar…»** (icono `FileUp`).
2. «Importar…» cierra el menú y abre el selector de archivos del sistema (varios a la vez). Cancelar el selector no hace nada.
3. Por cada archivo elegido, en orden: se comprueba tamaño y cabecera, se lee, se envía y se espera la respuesta.
4. Si tarda más de 300 ms aparece el aviso «Importando «proyecto.jav»…» (con varios: «Importando 2 de 3: «proyecto.jav»…»). El mismo aviso se sustituye por el resultado.
5. Al terminar, el documento importado (el último, si eran varios) está activo: el canvas lo muestra, la barra superior dice su nombre y aparece en la lista del menú, marcado.

### Soltar o pegar un `.jav`
- Soltar uno o varios `.jav` sobre el canvas (o pegar archivos `.jav` copiados en el Finder/Explorador con ⌘V) hace lo mismo que el paso 3–5. Funciona con cualquier herramienta activa (no inserta nada en el canvas).
- Si en el mismo gesto van `.jav` **y** otros archivos (imágenes, SVG), solo se importan los `.jav`; los demás no entran y sale el aviso «Se ignoraron 2 archivos que no son .jav. Suéltalos por separado.» (info, 6 s). Por qué: insertar imágenes en el documento actual y acto seguido cambiar de documento haría que la persona no viera dónde fueron.

### Copy exacto
| Dónde | Texto |
|---|---|
| Ítem del menú | «Importar…» · `data-tip` «Abre archivos .jav como documentos nuevos» |
| Ítem deshabilitado (sin conexión) | `data-tip` «Sin conexión con el servidor Jav» |
| Ítem deshabilitado (importando) | `data-tip` «Ya se está importando un documento» |
| Progreso (> 300 ms) | «Importando «proyecto.jav»…» / «Importando 2 de 3: «proyecto.jav»…» |
| Éxito, uno | «Documento importado: «Proyecto Jav»» |
| Éxito con descartes, uno | «Documento importado: «Proyecto Jav» · 3 valores no válidos descartados» (1: «1 valor no válido descartado») |
| Éxito, varios | «3 documentos importados · abierto «Proyecto Jav»» (+ « · 5 valores no válidos descartados» si hay) |
| `tip` del aviso con descartes | «Valores descartados:» y una línea por valor (máx. 20), «y N más» si hay más; con varios documentos, una línea «Nombre: N valores descartados» por documento y después sus valores |
| Error, uno (aviso rojo) | «No se pudo importar «x.jav»: <motivo>» |
| Error, varios (aviso rojo) | «No se pudieron importar 2 archivos: «a.jav» (<motivo>) · «b.jav» (<motivo>)» |
| Demasiados | «Importa como mucho 10 documentos a la vez» |
| Ocupado | «Espera a que termine la importación en curso» |
| Ignorados al soltar | «Se ignoraron 2 archivos que no son .jav. Suéltalos por separado.» (1: «Se ignoró 1 archivo que no es .jav. Suéltalo por separado.») |

Motivos (`<motivo>`, en minúscula porque van tras los dos puntos):
| Caso | Motivo | ¿Se envía? |
|---|---|---|
| `file.size` > 20 MB | «pesa más de 20 MB» | No (ni se lee) |
| Cabecera no parece `.jav` (menú) | «no es un documento .jav» | No |
| `file.text()` falla | «no se pudo leer el archivo» | No |
| Mensaje > 24 MB | «es demasiado grande para enviarlo al servidor (máx. 24 MB)» | No |
| Sin conexión | «no hay conexión con el servidor» | No |
| JSON roto | «el archivo no es un documento Jav (JSON inválido)» (del servidor) | Sí |
| Esquema irreparable | el texto del servidor, p. ej. «proyecto: no es un documento Jav válido» | Sí |
| Sin respuesta en 60 s | «el servidor no confirmó la importación a tiempo» | Sí |
| Se cae el socket | «se perdió la conexión antes de confirmarlo; revisa la lista de documentos» | Sí |

Los avisos de éxito duran 4 s; con descartes, 8 s (hay que poder leer el `tip`); el de progreso no caduca (`duration: 0`) y lo sustituye el resultado (mismo `group: "jav-import"`). Si al final no entró ninguno, el aviso de progreso se cierra (`dismissToast`). Los errores van al aviso rojo de arriba (`showError`, `role="alert"`), uno solo al final con todos, porque `showError` muestra uno a la vez.

Accesibilidad: el ítem es `role="menuitem"` en el mismo menú (flechas, Inicio/Fin, Enter, Esc ya funcionan en `Popover`); deshabilitado con `aria-disabled="true"` + `data-tip` con el motivo, sin quitarlo del recorrido de flechas. El `<input type="file">` está oculto (`hidden`, `tabIndex={-1}`, `aria-hidden`), no es una parada de Tab. Los avisos se anuncian solos por la región `status` de `ToastLayer`; el error, por `role="alert"`.

## Estados

| Estado | Qué se ve |
|---|---|
| Menú, pocos documentos | Lista + separador `h-px bg-line my-1` + «Importar…». |
| Menú, muchos documentos (desbordado) | La lista hace scroll dentro de `max-h-[min(360px,60vh)] overflow-y-auto`; el separador y «Importar…» quedan siempre visibles debajo. Nombres largos, `truncate` + `data-tip` (como hoy). |
| Sin conexión | «Importar…» con `opacity-50`, `aria-disabled`, `data-tip` «Sin conexión con el servidor Jav». Soltar un `.jav` → error «no hay conexión con el servidor». |
| Importando (≤ 300 ms) | Nada nuevo (la respuesta suele llegar antes). |
| Importando (> 300 ms) | Aviso de progreso abajo; «Importar…» deshabilitado con «Ya se está importando un documento». |
| Éxito | Documento nuevo activo, aviso de éxito. |
| Éxito con descartes | Aviso con el recuento; `tip` con la lista. |
| Error | Aviso rojo; el documento activo no cambia (si fallan todos). |
| Mixto (unos sí, otros no) | Aviso de éxito con los que entraron y aviso rojo con los que no. |
| Ancho mínimo | El menú es `w-[260px] max-w-[calc(100vw-16px)]`; «Importar…» cabe sin truncar a 1024 px de ventana. Los avisos ya se limitan a `max-w-[min(480px,calc(100%-24px))]` con `truncate` y el texto completo en `tip`. |
| Reduced motion | Sin animaciones nuevas: el menú y los avisos usan las suyas, que ya respetan `motion-reduce`. |

## Diseño visual y movimiento

- **Ítem «Importar…»** (`TopBar.tsx`): `button role="menuitem"` `flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-fg hover:bg-field focus-visible:outline-offset-[-2px]` (las mismas medidas que las filas de documento), icono `FileUp` 14 `text-muted-hi` a la izquierda, texto `truncate`. Deshabilitado: `cursor-not-allowed opacity-50`, sin `hover:bg-field`, `onClick` que solo hace `preventDefault`.
- **Separador**: `<div role="separator" className="my-1 h-px bg-line" />`.
- **Lista**: envuelta en `<div className="flex max-h-[min(360px,60vh)] flex-col overflow-y-auto">`. Las filas no cambian.
- **Input oculto**: fuera del `Popover` (el contenido del Popover se desmonta al cerrar), dentro de `TopBar`: `<input ref type="file" accept=".jav,application/json" multiple hidden tabIndex={-1} aria-hidden="true" data-jav-import="jav" />`. `onChange` copia `input.files` a un array, vacía `input.value = ""` (así se puede elegir el mismo archivo otra vez) y llama a `importJavFiles(files, "menu")`. El clic del ítem: `close()` y luego `inputRef.current?.click()` en el mismo manejador (activación de usuario).
- **Avisos**: `pushToast` existente (`tone: "info"`, `group: "jav-import"`, `actions: []`, `tip` con la lista). Ninguna forma nueva.
- **Movimiento**: ninguno nuevo. El menú ya entra con `animate-pop-in origin-top-left` y sale al instante; los avisos con `animate-pop-in origin-bottom`; el hover del ítem, `transition-colors duration-150 motion-reduce:transition-none`. El canvas no anima nada al cambiar de documento.

## Técnico

### Servidor (T1, aditivo y acotado)
- `src/server/editor/messages.ts`: tipo `doc:import` en `EditorMessage`, constante `MAX_IMPORT_CHARS`, función pura `importNameOf(raw: unknown): string` (una línea, ≤ 120, «Importado»), función `droppedOf(list: string[]): { dropped: string[]; droppedCount: number }` y el `case "doc:import"` de D1. No toca `rpc.ts`, `documents.ts` ni `main.ts`.

### Editor (T2, T3)
- `src/editor/services/net.ts` (T2, aditivo): tipo de respuesta `doc:imported` en `ServerMessage`; `pendingImports` (mapa por `ref`, como `pendingFonts`) que también rechaza `rejectPending()`; su `case` en `onMessage`; y

```ts
export const MAX_IMPORT_MESSAGE_BYTES = 24 * 1024 * 1024;
export interface ImportedDocument { id: string; name: string; dropped: string[]; droppedCount: number }
/**
 * Un `.jav` ya leído → `doc:import`. Rechaza con un Error cuyo `message` es el motivo en minúscula
 * (tabla de «Experiencia»): sin conexión, mensaje > 24 MB (sin enviar), `ok:false` del servidor, 60 s, conexión perdida.
 */
export function importDocumentText(content: string, name: string): Promise<ImportedDocument>;
```
- `src/editor/state/importJav.ts` (T2, nuevo): lógica de D2–D4 y del copy. Funciones puras exportadas para pruebas:

```ts
export const MAX_JAV_FILES = 10;
export const MAX_JAV_FILE_BYTES = 20 * 1024 * 1024;
export const JAV_HEAD_BYTES = 4096;
export const IMPORT_TOAST_GROUP = "jav-import";
export function looksLikeJav(head: string): boolean;
/** «proyecto.jav» → «proyecto»; sin extensión, igual; una línea, ≤ 120; vacío → «Importado». */
export function javName(fileName: string): string;
/** Separa por cabecera (como `splitSvgFiles`); usa `FileLike` de importFiles.ts. */
export function splitJavFiles<F extends FileLike>(files: readonly F[]): Promise<{ javs: F[]; others: F[] }>;
export interface JavFailure { file: string; reason: string }
/** Mensaje y tip del aviso de éxito (o null si no entró ninguno), con duración 4000/8000. */
export function importSummary(done: readonly ImportedDocument[]): { message: string; tip?: string; duration: number } | null;
/** Texto del aviso rojo (o null sin errores). */
export function failureSummary(failures: readonly JavFailure[]): string | null;
export function ignoredMessage(count: number): string;
/** Estado «importando» para el menú (sin tocar store.ts). */
export function isImportingJav(): boolean;
export function onImportingJav(fn: () => void): () => void;
/**
 * Flujo completo de D3: topes, lectura de uno en uno, progreso a los 300 ms, `importDocumentText`, avisos.
 * `source: "menu"` da «no es un documento .jav» a lo que no lo parece; `"drop"` solo recibe los ya separados.
 */
export function importJavFiles(files: readonly File[], source: "menu" | "drop"): Promise<void>;
```
- `src/editor/state/importFiles.ts` (T2, aditivo): al principio de `insertDroppedFiles`, **antes** de mirar `doc`, `splitJavFiles(files)`; si hay `.jav`, `importJavFiles(javs, "drop")`, aviso de ignorados si quedaron otros, y `return`. Sin `.jav`, todo sigue exactamente igual (SVG y raster).
- `src/editor/app/TopBar.tsx` (T3): ítem, separador, scroll de la lista e input oculto de «Diseño visual». Lee `connected` (ya lo lee) e `isImportingJav`/`onImportingJav` con `useSyncExternalStore`.
- **No se tocan**: `store.ts`, `App.tsx`, `Canvas.tsx` (el pegado y el soltar ya pasan por `insertDroppedFiles`), `desktop/*`, `rpc.ts`, `documents.ts`, `main.ts`.

### Seguridad (jav-security)
- Checklist 1 (red): mensaje WS nuevo, solo por el WS del editor (Host + Origin exactos ya obligatorios); respuesta solo al socket que pregunta; no expone datos de otros documentos (solo id, nombre y descartes del recién creado).
- Checklist 3 (disco): la ruta la construye `DocStore` (`slugify`, `ID_RE`, sin pisar, escritura atómica tmp + rename); el nombre del cliente solo es de reserva y pasa por `importNameOf`.
- Checklist 6 (validación): `content` string acotado; `name` saneado; `ref` por `refOf`; nada de `...msg`. El servidor valida el documento entero con zod + `safe.ts`.
- Checklist 7 (agentes): firma «Tú»; `refuseReadOnly`/`refuseDocuments` intactos; sin herramienta MCP nueva; `toolsFor` sin cambios. Un agente no puede mandar `doc:import` (no tiene el WS).
- Riesgo residual (aceptado, igual que hoy con el escritorio): un `.jav` válido pero malicioso entra como documento; su contenido ya pasa por `safe.ts` al validarse y al pintarse/exportarse, y los agentes lo leen como dato.

### Rendimiento
- Lectura de un archivo cada vez; un `.jav` de 20 MB son ≈ 65 MB transitorios en el navegador. El servidor ya hace `JSON.parse` + validación del tamaño del escritorio. Lo mide `import-jav-menu` (ms hasta `doc:imported` del fixture grande en `report.json`, sin umbral).

### Riesgos
- **Orden documento / respuesta**: el hub puede mandar el documento nuevo antes o después de `doc:imported`. El aviso no depende del documento (usa `name` de la respuesta), así que el orden no importa.
- **Otras ventanas del editor**: `activate` cambia el documento activo para todas (como abrir uno del menú hoy).
- **`scripts/ui-shots.ts` comparte página entre estados**: cada estado de esta spec cambia el documento activo; su `after` debe volver al documento con el que empezó (`openDocument` por RPC) para no romper los estados siguientes. Los documentos importados quedan en la carpeta temporal de documentos del script (no hay borrar documentos); ningún estado existente depende de la lista.

## Tareas

Restricciones del entorno (obligatorias para todos los builders; cópialas tal cual):
- Solo cambios **ADITIVOS y acotados** (bloques nuevos, sin reordenar ni reformatear) en los archivos compartidos: `src/server/editor/messages.ts`, `src/editor/services/net.ts`, `src/editor/state/importFiles.ts`, `scripts/ui-shots.ts`, `AGENTS.md`, `TASKS.md`, `.claude/skills/*`. La lógica nueva va en módulos **NUEVOS**.
- Puertos solo 4800–4899 (`ui-shots --port 48xx`; para esta spec, `--port 4861`). No ejecutes la suite completa de `ui-shots`: solo `--states <los de esta spec> --port 4861 --out .factory/shots/spec024`.
- Pruebas `node:test` en `tests/` espejo de `src/`. `npm run typecheck && npm test` verdes al terminar cada tarea.
- Ningún archivo en dos tareas de la misma fase.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | security | Mensaje WS `doc:import` → `doc:imported` (D1, D7): validación, firma «Tú», campo a campo, `dropped` acotado, sin relanzar; pruebas. | `src/server/editor/messages.ts` (aditivo), `tests/server/editor/messages.import.test.ts` (nuevo) | — |
| T2 | ux | Cliente (D2–D4): `importDocumentText` y `pendingImports` en `net.ts`, módulo `importJav.ts` (topes, cabecera, lectura de uno en uno, progreso, avisos y copy), enganche en `insertDroppedFiles`; pruebas. | `src/editor/services/net.ts` (aditivo), `src/editor/state/importJav.ts` (nuevo), `src/editor/state/importFiles.ts` (aditivo), `tests/editor/state/importJav.test.ts` (nuevo), `tests/editor/state/importFiles.test.ts` (solo casos nuevos) | — (contrato de D1 y «Técnico») |
| T3 | ui | Menú de documento: separador, «Importar…» con estados deshabilitados, lista con scroll, input oculto (D5, «Diseño visual»). | `src/editor/app/TopBar.tsx` | — (importa `importJavFiles`, `isImportingJav`, `onImportingJav` del contrato; para compilar necesita T2 fusionada) |
| T4 | ui | Estados de `ui-shots` (abajo), revisión de capturas a 1024 px y reduced motion (corrige solo clases visuales de `TopBar.tsx` si hace falta) y documentación: AGENTS.md (mensaje `doc:import` en «Arquitectura»/«server/editor» y el tope de 20/24 MB en «Seguridad»), TASKS.md (3.5 marcado con su commit), skills jav-app-ux (patrón de importar documentos), jav-app-ui (ítem de acción en el menú de documento, lista con tope de alto), jav-security (fila de la tabla: `doc:import`). | `scripts/ui-shots.ts` (aditivo), `AGENTS.md` (aditivo), `TASKS.md` (aditivo), `.claude/skills/jav-app-ux/SKILL.md`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-security/SKILL.md` (aditivos), `src/editor/app/TopBar.tsx` (solo clases, fase B) | T1, T2, T3 |

**Fase A en paralelo: T1, T2, T3 · Fase B: T4.**

Notas del reparto:
- T1, T2 y T3 no comparten archivo. El protocolo (D1) y las firmas de `net.ts`/`importJav.ts` («Técnico») son el contrato: T2 no espera a T1 (sus pruebas son de funciones puras), y T3 solo importa tres nombres de `importJav.ts`. Si T3 termina antes que T2, deja el import escrito y comprueba `typecheck` cuando T2 esté fusionada.
- `TopBar.tsx` pasa de T3 (fase A) a T4 (fase B) solo para ajustes de clases tras ver capturas.
- `desktop/main.ts`, `rpc.ts`, `documents.ts`, `main.ts`, `store.ts`, `App.tsx` y `Canvas.tsx` no los toca nadie.

### Estados de `scripts/ui-shots.ts` (T4)
Fixtures `.jav` en línea en el script, construidos a partir de un documento mínimo y **validados en Node con `validateDocument`** (y el roto con `repairDocument`, para comprobar que descarta ≥ 1 valor) antes de usarlos. El archivo se entrega al input oculto `input[data-jav-import="jav"]` con un `DataTransfer` en la página (`input.files = dt.files` + evento `change`), y al canvas con el `drop23` de la spec 023. Registran los mensajes `doc:import` que salen por el socket (como `takeOps`) y las respuestas `doc:imported`. En `after`: cerrar avisos y alertas, y `openDocument` al documento con el que empezó el estado.
- `import-jav-menu`: abre «Documentos» (captura `-open` con «Importar…» bajo el separador), elige `importado.jav` (nombre interno «Importado desde la web») por el input: un solo `doc:import` con `name: "importado"`, el documento activo pasa a ser el nuevo (barra superior y `listDocuments`), aviso «Documento importado: «Importado desde la web»» (captura `-done`). Después, uno de ~9 MB (el fixture con una imagen `data:` grande): entra y apunta los ms hasta `doc:imported` en `report.json`.
- `import-jav-dropped`: suelta en el canvas `reparar.jav` (con valores no válidos: un color `url(javascript:…)` en un nodo y una variable con color inválido) + `copia.txt` (un `.jav` válido con otra extensión): dos `doc:import`, ningún lote `ops`, activo el último, aviso «2 documentos importados · abierto «…» · N valores no válidos descartados» con la lista en el `tip` (captura `-toast`). Después suelta `logo.svg` + `otro.jav`: solo se importa `otro.jav` y sale «Se ignoró 1 archivo que no es .jav. Suéltalo por separado.»; ningún lote «Importar SVG».
- `import-jav-error`: por el input, uno a uno, `roto.jav` (`{"format": "jav", "pages": [` truncado) → «No se pudo importar «roto.jav»: el archivo no es un documento Jav (JSON inválido)»; `grande.jav` de 20 MB + 1 byte → «… pesa más de 20 MB» **sin** `doc:import`; `foto.png` → «… no es un documento .jav» sin `doc:import`; once archivos a la vez → «Importa como mucho 10 documentos a la vez» sin `doc:import`. En todos, el documento activo no cambia (captura `-alert` del primero). Con el servidor sin conexión no se prueba aquí (lo cubren las pruebas de `importJav`).

### Pruebas mínimas (`node:test`)
- T1 (`messages.import.test.ts`, con un `rpc` falso que apunta sus parámetros, como `messages.test.ts`): llama a `importDocument` con exactamente `{ content, name, agent: "Tú" }` aunque el mensaje traiga `agent`, `docId`, `chat` o `group`; `name` con saltos de línea, ` `, 300 caracteres, vacío o no string; `content` no string, vacío y de `MAX_IMPORT_CHARS + 1` → `ok:false` sin llamar al RPC; respuesta OK con `name` del documento guardado, `dropped` recortado a 50 (y cada uno a 120, una línea) con `droppedCount` real; RPC que lanza → `doc:imported ok:false` con su mensaje, **un solo** mensaje enviado y el manejador no lanza; `ref` > 64 recortado. Y una prueba con `createRpc` real sobre un `DocStore` temporal: importar por el WS crea un documento nuevo, lo activa y no pisa uno con el mismo nombre.
- T2 (`importJav.test.ts`): `looksLikeJav` (BOM, espacios y saltos antes de `{`, `"format":"jav"` sin espacios y con espacios, `"format": "javx"`, JSON sin `format`, SVG, binario, cadena vacía); `javName`; `splitJavFiles` por contenido con `FileLike` (un `.jav` llamado `.txt` va a `javs`, un PNG llamado `.jav` a `others`); topes con `FileLike` cuyo `text()` lanza si se llama (20 MB + 1 nunca se lee, 11 archivos no lee ninguno); `importSummary` (uno, uno con 1 y con 3 descartes, varios, varios con descartes, `tip` con 20 + «y N más», duraciones) y `failureSummary`/`ignoredMessage` con el copy exacto. En `importFiles.test.ts`, solo casos nuevos: un gesto con `.jav` no llama a `insertImages` ni importa SVG.

## Criterios de aceptación
- [ ] En el navegador, «Documentos» › «Importar…» abre el selector; elegir un `.jav` válido crea un documento nuevo, lo deja activo y muestra «Documento importado: «Nombre»» (`import-jav-menu`).
- [ ] Elegir o soltar varios `.jav` los importa uno detrás de otro, deja activo el último y un solo aviso resume cuántos entraron y cuántos valores se descartaron, con la lista en el `tip` (`import-jav-dropped`).
- [ ] Soltar o pegar un `.jav` sobre el canvas lo importa aunque se llame `.txt`; un PNG renombrado a `.jav` sigue siendo una imagen; con otros archivos en el mismo gesto solo entran los `.jav`, con el aviso de ignorados.
- [ ] JSON roto, archivo de más de 20 MB, archivo que no es `.jav` y más de 10 archivos dan el error exacto de «Experiencia», no cambian el documento activo y los tres últimos no envían nada (`import-jav-error`).
- [ ] Ningún mensaje enviado por el editor supera 24 MB y el socket no se cierra al importar el fixture de ~9 MB.
- [ ] El servidor firma «Tú», ignora `agent`/`docId`/`chat`/`group` del mensaje, acota `name`, `content` y `dropped`, y nunca manda dos avisos por un fallo (`messages.import.test.ts`); `importDocument` sigue rechazando al Crítico de variantes y a los agentes de grupo (pruebas existentes de `spawnSecurity.test.ts` y `rpc.test.ts` sin cambios y verdes).
- [ ] Sin conexión o con una importación en curso, «Importar…» queda deshabilitado con el motivo en `data-tip`; es un `menuitem` alcanzable con flechas; el input oculto no es una parada de Tab.
- [ ] Con 30 documentos, la lista del menú hace scroll y «Importar…» sigue visible.
- [ ] Ninguna animación nueva; con reduced motion nada se mueve que no lo hiciera ya.
- [ ] En la app de escritorio, Archivo › Abrir… funciona igual que antes, y «Importar…» y soltar un `.jav` también funcionan.
- [ ] `npm run typecheck && npm test` verdes; `npx tsx scripts/ui-shots.ts --port 4861 --out .factory/shots/spec024 --states import-jav-menu,import-jav-dropped,import-jav-error` sale con 0.
- [ ] AGENTS.md, TASKS.md (3.5 con su commit) y las skills jav-app-ux, jav-app-ui y jav-security describen la importación web (solo bloques añadidos).

## Preguntas abiertas
Ninguna bloqueante. Reversibles (decididas arriba, se pueden revisar después sin migración):
1. **Atajo ⌘O en el navegador** (D5): necesitaría saber si el editor corre en escritorio (un preload mínimo o un parámetro de la URL que ponga `desktop/main.ts`); hoy no existe y no compensa abrir esa superficie solo por esto.
2. **Cabecera de 4 KB** para reconocer un `.jav` (D4): subirla o aceptar cualquier JSON desde el menú es aditivo.
3. **Soltar `.jav` junto con imágenes** (Experiencia): hoy se ignoran las imágenes; insertarlas antes en el documento actual sería aditivo si se pide.
