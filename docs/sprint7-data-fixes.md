# Sprint 7 · correcciones de datos S7-R1, R2, R3 y R5

Fecha: 2026-11-06. Rama `sprint7-plataforma` (árbol de trabajo, sin commits). Hallazgos de `docs/sprint7-review.md`.
No se tocaron R4/R6/R7 (Gemini, stdin de la CLI, culling), `main.ts`, el router, el build, `TASKS.md`,
`documents/.attachments/` ni `extension/test/suite.ts`. Este documento es un recibo de las correcciones, **no** el cierre del sprint.

## Resumen

| Hallazgo | Estado | Prueba que lo demuestra (falla con el código anterior) |
| --- | --- | --- |
| S7-R1 · P1 cambio externo durante el guardado | Corregido, con límite residual documentado | `documents.history.test.ts` · 5 pruebas `S7-R1:` |
| S7-R2 · P2 `prevHead` tras un guardado completo | Corregido | `documents.history.test.ts` · 2 pruebas `S7-R2:` + la de corte real reescrita |
| S7-R3 · P1 recarga externa del IDE contra una edición | Corregido en puente y proveedor; falta el paso en el host real (receta abajo) | `bridge.test.ts` · 4 `S7-R3:`; `tests/extension/provider.test.ts` · 5 |
| S7-R5 · P2 conversación API guardada que no se vuelve a abrir | Corregido | `conversations.test.ts` · 5; `runtime.test.ts` · 4 `S7-R5:` |

Las cuatro reproducciones de `/tmp` del revisor (`jav-sprint7-review-repro.mts`, `-prevhead-repro.mts`,
`-bridge-race.mts`, `-ide-repro.mjs`) ahora fallan en la aserción que fijaba el defecto (por ejemplo:
`actual: 'UNSAVED USER EDIT', expected: 'External'`, `actual: 'Base', expected: 'Internal'`), es decir, el
comportamiento defectuoso ya no se produce. La parte Gemini de `review-repro` es de R4 (padre) y no se llega a ejecutar.

## S7-R1 · publicar el `.jav` comprobando su identidad después de preparar el historial

**Archivos:** `src/server/storage/historyFiles.ts` (`publish`, `holds`, `readHold`, `dropHold`, `statSig`, `writeTemp`),
`src/server/storage/documents.ts` (`write`, `publishDoc`, `preserveExternal`, `keepDisplaced`, `closeTransaction`,
`persistHistory` devuelve `PreparedHistory`, `externalChange` con firma y `valid`, `adoptHolds`).

Antes la única comprobación externa era al empezar `persistHistory`; con el historial bien guardado, `writeDocFile`
publicaba sin volver a mirar. Ahora `persistHistory` devuelve la identidad que espera sustituir (`expected` = lo último
leído/escrito, o el cambio externo que ya conservó) y `HistoryFiles.publish` la comprueba **después** de escribir
instantáneas e índice:

1. Temporal con el texto nuevo, sincronizado.
2. Enlace duro del `.jav` actual en la carpeta privada del historial (`<12 hex>.hold`, carpeta sincronizada): el inodo
   que se va a desplazar sigue existiendo tras el `rename`.
3. Identidad del inodo apartado contra `expected` (inodo, tamaño y `mtime`; si no cuadran, huella sha256 del contenido).
   Distinto → `conflict` sin tocar el archivo.
4. El nombre sigue siendo ese inodo (`lstat`) → `rename`.
5. Si el inodo apartado cambió entre (3) y (5) (escritor en sitio), se devuelve `displaced` con su copia `.hold`.

`publishDoc` actúa así:

- **Conflicto** (cambio que llegó mientras se preparaba): se conserva como versión automática «Cambio externo sin guardar
  en Jav» + aviso `external` (dañado → copia en `damaged/`), se reescribe el índice pendiente y se reintenta **una sola
  vez** con la nueva identidad. Solo se comprime el texto externo (no se vuelven a comprimir la cabeza ni los pasos).
  Si vuelve a cambiar, **no se sobrescribe**: el guardado falla con «cambió fuera de Jav mientras se guardaba; no se
  sobrescribe», el archivo externo se queda en disco y, al reabrir, se abre con aviso y deshacer vuelve a lo de Jav.
  No hay bucle: el siguiente intento solo llega con el siguiente guardado (commit o `flush`).
- **Desplazado** (hueco final): se conserva desde la copia `.hold` y se escribe el índice antes de borrar la copia.
  Si algo falla, la copia se queda; al abrir, `adoptHolds` la convierte en versión (o la descarta si su huella es
  conocida: archivo, `head`, `prevHead`, versiones) y reescribe el índice antes de borrarla.
- **Sin historial** (`tx` nulo, el historial falló): cualquier cambio externo válido impide sobrescribir (como antes) y
  un conflicto en la publicación también.

Cambio de comportamiento deliberado: un `.jav` sustituido por fuera por algo que no se puede leer para compararlo
(regular pero mayor que el tope de 50 MB) ya no se sobrescribe; antes se pisaba. Un `.jav` externo dañado (JSON roto)
se sigue sustituyendo, pero ahora antes se guarda una copia en `damaged/` (máx. 3).

**Límite residual (no es exclusión mutua):** un escritor externo que **sustituye el nombre** (su propio `rename`) en el
intervalo entre la última comprobación `lstat` del paso (4) y el `rename` de Jav no queda apartado, y su contenido se
pierde. Node no expone `RENAME_EXCHANGE` (Linux) ni `renamex_np(RENAME_SWAP)` (macOS). Ese intervalo es de unas pocas
llamadas al sistema; los escritores en sitio sí quedan cubiertos por el inodo apartado. Sin enlaces duros (otro volumen,
sistema de archivos sin soporte, carpeta de historial ausente) solo se hace la comprobación (3) sobre el propio archivo.
La identidad sin leer usa inodo + tamaño + `mtime` (sin `ctime`, porque enlazar/desenlazar lo cambia): un reescritor en
sitio que conserve tamaño y `mtime` exactos no se detecta sin leer; la firma completa con `ctime` se sigue usando en
`externalChange` al empezar cada guardado.

## S7-R2 · transacción pendiente/cerrada en el índice

**Archivos:** `historyIndex.ts` (`pending: true` opcional, doc de las dos fases), `documents.ts` (`persistHistory`,
`closeTransaction`, `loadDocument`).

- Fase 1: índice con `pending: true` y `prevHead` (lo que tiene el archivo) solo si el `.jav` va a cambiar; si ya es
  `head`, el índice se escribe cerrado directamente.
- Fase 2: tras `rename` + `sync` de la carpeta del `.jav`, índice **cerrado** (sin `pending` ni `prevHead`), con las
  versiones que se hayan añadido al publicar.
- Al abrir, solo un índice **pendiente** cuyo `prevHead` coincide con el archivo es un corte (manda `head`). Con el
  índice cerrado, los bytes anteriores restaurados desde fuera (Git, copia, otro editor) se abren como cambio externo:
  aviso `external` y deshacer vuelve a lo que tenía Jav.
- **Compatibilidad:** índices de esta misma rama escritos antes del cambio (con `prevHead` y sin `pending`) son
  ambiguos y se tratan como cambio externo. Es la opción segura: el archivo se abre y `head` queda en deshacer, no se
  pierde ninguno de los dos estados. El esquema sigue en `version: 1`, así que ningún índice existente se aparta.
- Si cerrar la transacción falla, el `.jav` ya está bien escrito; se registra en la consola y el índice queda pendiente
  hasta el siguiente guardado (en ese intervalo, una restauración externa exacta de `prevHead` volvería a verse como corte).

La prueba «corte entre el índice y el documento» se mantiene con sus mismas aserciones, pero ahora simula un corte real
(`beforeReplace` lanza tras escribir el índice pendiente) en lugar de restaurar los bytes tras un guardado completo, que
era precisamente el caso de R2.

## S7-R3 · recarga externa del IDE con revisión comprobada bajo el candado

**Archivos:** `src/server/ide/bridge.ts`, `extension/src/session.ts`, `extension/src/provider.ts`.

Puente:
- `replace` admite `expectedRevision` (validación estricta: cadena `[A-Za-z0-9_-]{1,64}`) y rechaza claves de más.
- Bajo el candado del documento: si el texto ya es igual → `{changed:false}`; si `reason:"external"` llega sin
  revisión → error «una recarga externa necesita la revisión esperada» (nunca sustituye); si la revisión no es la
  actual → `{changed:false, stale:true, revision}` sin tocar nada. Con `DocStore` se confirma con `commitIf` (misma
  instancia en el mismo tick), así que tampoco se cuela un escritor que no tome el candado.
- `own: true` solo para el evento cuyo `next` es exactamente el documento que confirmó el puente (identidad, no una
  bandera): otro commit intercalado sale `own: false`.
- Revertir (`reason:"revert"`) es una orden explícita y puede ir sin revisión: descarta lo no guardado.

Proveedor (`JavDocument`):
- Los avisos del vigilante se encolan en serie; cada aviso invalida a los anteriores (solo se aplica el contenido más
  reciente) y un guardado propio en curso o reciente descarta la lectura (`beginWrite`/`endWrite`, contador de escrituras).
- Con el documento limpio pide la revisión al servidor (`status`). El IPC es ordenado: al llegar la respuesta ya se
  procesaron todos los `changed` anteriores, así que `dirty` está al día. Luego `replace(text, "external", revision)`.
- `stale` → se conserva lo vivo, se marca sucio (evento al host: pestaña sucia) y se avisa una vez («cambió en disco y
  aquí hay cambios sin guardar…»). Tras una recarga correcta, sucio = hubo un cambio con revisión posterior a la del
  `replace`. Los eventos `own` nunca limpian el sucio.
- Guardar y revertir calculan el sucio con la revisión de la instantánea / del commit de revertir: lo editado después
  sigue sucio (antes revertir lo limpiaba siempre).
- Un `ready` de una vista que ya se cerró (o que se cierra mientras se autorizan los orígenes) no autoriza ni carga
  nada, y su error de `postMessage` no queda como promesa rechazada.

Pruebas: `bridge.test.ts` (puente real + `createDocLocks`; también con `DocStore` real) y
`tests/extension/provider.test.ts`, que empaqueta `extension/src/provider.ts` con esbuild y un módulo `vscode`
simulado y lo conecta a la clase `Session` real (con un hijo simulado: IPC asíncrono y ordenado) y al puente, los
candados y `DocStore` reales. Cubren: edición de otra vista mientras la recarga espera el candado (sigue viva, sucio,
aviso, evento al host), recarga limpia, lecturas viejas descartadas con un solo `replace`, guardado con edición
concurrente y eco del propio guardado, y revertir. Comprobado que la de la carrera, la de lecturas viejas y la de
guardado fallan con el proveedor anterior, y las cuatro `S7-R3:` del puente con el puente anterior.

`extension/test/suite.ts` sigue compatible: su llamada `a.session.replace("{no es json", "external")` falla por
«JSON inválido» antes de mirar la revisión, y el paso 8 (cambio externo con A limpio) usa el vigilante, que ahora manda
la revisión.

### Receta para QA en el host real (suite.ts, propiedad de QA)

Tras el paso 7 (A y B limpios) y antes del 8:

1. `const rev = (await a.session.status()).revision;`
2. Editar A desde su segunda vista por el WS del editor (como el paso 6 hace con `ide-b`) y esperar
   `a.dirty && tabFor(uriA).some((t) => t.isDirty)`.
3. `const r = await a.session.replace(<texto externo distinto>, "external", rev)` → `r.stale === true`,
   `r.changed === false`, y `(await a.session.snapshot()).text` sigue conteniendo la edición del paso 2.
4. `await assert.rejects(a.session.replace(<texto distinto>, "external"), /revisión esperada/)`.
5. Con A sucio, escribir el `.jav` desde fuera: la instantánea no cambia, `a.dirty` sigue `true` y la pestaña sucia
   (el aviso es `showWarningMessage`; si el arnés no lo intercepta, basta con las otras dos comprobaciones).
6. Revertir A → limpio; luego el paso 8 actual (recarga sin ensuciar) debe seguir pasando.

## S7-R5 · un único presupuesto para guardar y leer conversaciones API

**Archivos:** `src/server/agents/api/conversations.ts`, `src/server/agents/api/runtime.ts`.

Almacén:
- `MAX_STORED_BYTES` = 16 MiB serializados, el mismo para `save` y `load` (archivos y memoria). `save` rechaza con
  `ConversationError("too-big")` **antes** de tocar el disco (el archivo anterior queda intacto); un fallo de disco da
  `ConversationError("write")` y su detalle va al registro sin la ruta de la carpeta.
- `load`: `null` solo si no existe; `corrupt` (JSON roto, forma inválida, enlace, no regular), `too-big` o
  `unreadable` como `ConversationError` con mensajes sin rutas. Un encargo con otra forma ya no se descarta en silencio
  (podía dejar una llamada sin su resultado): la conversación entera es inválida.
- `boundConversation` sigue quitando solo encargos enteros (objetivo 8 MiB); nada recorta bloques opacos ni separa
  llamadas de resultados.

Runtime:
- Conversación que existe pero no se puede abrir → error explícito («…está dañada…» / «…demasiado grande…»), sin
  sesión nueva, sin eventos y sin llamar al proveedor. Ausente sigue empezando una nueva.
- `API_LIMITS.turnBytes` = 15 MiB (1 MiB bajo el archivo): se comprueba antes de cada petición al modelo y antes de
  ejecutar las herramientas de una respuesta. Al tope no se pide otra respuesta ni se ejecuta nada más (las llamadas
  pendientes se cierran como canceladas, bien formadas).
- Guardar va **fuera** de `finally`. Si el encargo entero no cabe (una ronda de capturas puede pasar de 15 a 18 MiB
  dentro de los 24 MiB de petición), se conserva la conversación anterior con una nota en texto (lo pedido,
  herramientas ejecutadas con ✓/✗ y lo último dicho; ≤ 8000 caracteres, máx. 3 notas) que se antepone al siguiente
  mensaje y luego se vacía. Error para la persona: `turnNotSaved` (las herramientas ya aplicadas están en el documento).
- Fallo de disco al guardar → error `saveFailed` aunque el turno haya ido bien (no se simula una continuación).
  Con otro error delante, se conserva primero: `«original» · «fallo al guardar»`. Al cancelar, el mensaje sigue siendo
  exactamente `cancelado`; el fallo de guardado va en `ApiTurnError.persistence` y al registro del servidor.
- No se estima uso (sin cambios en `usage`).

Pruebas: `conversations.test.ts` (archivos reales en temporal: 17 MiB rechazado con el anterior intacto, 15 MiB
ida y vuelta, ausente/dañada/forma/notas/enorme/enlace, fallo de disco sin rutas, memoria con el mismo presupuesto) y
`runtime.test.ts` (encargo de 3 capturas de 6 MiB con archivos reales: error explícito, 2 peticiones y no 3,
conversación anterior + nota y continuación con la nota; llamadas no ejecutadas al tope; fallo de disco con éxito,
cancelación y HTTP 401; dañada/enorme sin sesión nueva). Se conservó intacta la prueba Gemini que añadió el padre.

## Comandos ejecutados

```sh
node --import tsx --test tests/server/storage/documents.history.test.ts      # 27 pasan, 0 fallan
node --import tsx --test tests/server/ide/bridge.test.ts                     # 11 pasan, 0 fallan
node --import tsx --test tests/extension/provider.test.ts                    # 5 pasan, 0 fallan
node --import tsx --test tests/server/agents/api/conversations.test.ts tests/server/agents/api/runtime.test.ts  # 17 pasan
# Todas las pruebas que importan DocStore, el puente, conversaciones o el runtime + tests/extension + tests/server/storage:
node --import tsx --test $(grep -rl "storage/documents.ts\|ide/bridge\|api/conversations\|api/runtime" tests) tests/extension/*.test.ts tests/server/storage/*.test.ts   # 591 pasan, 0 fallan
node --import tsx --test tests/architecture.test.ts                          # 6 pasan
npm run typecheck                                                            # sin errores
(cd extension && npx tsc -p tsconfig.json)                                   # sin errores (incluye test/suite.ts)
```

Pruebas de mutación (no forman parte de la suite): se ejecutaron las pruebas nuevas contra copias en `/tmp` del código
anterior a estos cambios; fallan las de carrera/serie/guardado del proveedor, las cuatro `S7-R3:` del puente y las
`S7-R5:` del almacén y del runtime, salvo la ida y vuelta de 15 MiB (prueba de compatibilidad, también pasaba antes).
Las de recarga limpia y revertir del proveedor son de comportamiento y también pasaban antes. No se ejecutó `npm test` completo (por indicación), ni ui-shots, ni el host de
VS Code/Cursor, ni proveedores reales.

## Pendiente para el integrador

- `docs/sprint7-history.md` (no es de esta unidad) describe todavía `prevHead` sin la fase de cierre; conviene
  actualizar su sección de orden de escritura con la de este documento.
- Paso del host real de R3 según la receta de arriba (QA es dueño de `extension/test/suite.ts`).
- El runner muestra `err.message` de los turnos API; `ApiTurnError.persistence` (fallo de guardado al cancelar) solo
  llega al registro del servidor. Si se quiere enseñar en el chat, hay que añadirlo en el runner (no es de esta unidad).
