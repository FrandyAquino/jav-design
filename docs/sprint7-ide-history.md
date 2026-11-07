# Sprint 7 · R1 en el IDE: historial y versiones duraderos por documento

Fecha: 2026-11-06, rama `sprint7-plataforma`, sin commits. Recibo de una corrección, **no** cierre del sprint.

## Defecto

`Session.start` copiaba el `.jav` a `$TMPDIR/jav-ide-*/docs/` y `DocStore(dir)` guardaba `.jav-history/` en esa misma
carpeta; `Session.dispose` la borraba. El TopBar del iframe sigue ofreciendo «Historial y versiones…», así que en el IDE
las versiones con nombre y deshacer/rehacer se perdían al cerrar y reabrir el archivo (contra R1).

## Diseño

```
<globalStorage de la extensión>/history/        0700
  <clave>/                                      0700   clave = sha256("jav-ide-history\0" + identidad)[0:32]
    owners/<token>.json                         0600   { hostPid, serverPid }: quién lo tiene abierto
    data/                                       0700   → JAV_IDE_HISTORY_DIR del servidor
      .jav-history/documento/…                         lo de siempre (`HistoryFiles`): índice, snap/, damaged/
```

- **Identidad** (`extension/src/durableHistory.ts · documentIdentity`): `file:` + ruta real (`realpath`, enlaces y `..`
  resueltos); otros esquemas, `uri.toString()` del IDE; `untitled:` no tiene (su nombre se reutiliza) y su historial
  solo dura la sesión. La clave es una huella: ningún nombre de carpeta, mensaje, registro ni dato del servidor contiene
  la ruta o el nombre del archivo del usuario. No se guarda la URI en ningún sitio.
- **Servidor** (`src/server/main.ts`): con `JAV_IDE_DOC` y un `JAV_IDE_HISTORY_DIR` absoluto,
  `new DocStore(docs, { historyParent, hostCopy: true })`. Sin `JAV_IDE_DOC`, `new DocStore(docs, {})`: la app, el
  escritorio y `npm start` no cambian. La variable solo la pone la extensión (`sessionEnv` no hereda `JAV_*` del host).
  Sin RPC, mensaje WS, herramienta MCP ni ruta nueva.
- **`DocStore`** (`src/server/storage/documents.ts`): `DocStoreOptions.historyParent` = carpeta que contiene
  `.jav-history/` (por defecto, la de documentos). `hostCopy` = el `.jav` de la carpeta es la copia que el host
  escribe al abrir y su contenido manda:
  - Un índice **pendiente** con el archivo = `prevHead` no es un corte (en el IDE el archivo del usuario solo cambia al
    guardar desde el IDE): se abre el archivo y `head` queda a un deshacer, con aviso `external`. Sin `hostCopy`, el
    caso de siempre (manda `head`).
  - Archivo dañado: no se abre (como un documento sin historial). Sin `hostCopy`, se abriría `head` con `recovered`,
    lo que dejaría en la pestaña un contenido que no es el del archivo y que «Guardar» escribiría encima.
  - Mismos datos con otros bytes (formato, CRLF): `sha256(docText(parse(archivo))) === head.hash` → sin aviso y con las
    pilas intactas.
  - Lo demás (`getVersioned`, la publicación con identidad, `.hold`, transacción pendiente/cerrada, topes, modos,
    `sweep`) es el código de siempre: `historyFiles.ts` no se tocó.
- **Sesión** (`extension/src/session.ts`): `Session.start(paths, text, signal, { historyKey })` reclama la carpeta,
  pasa `data/` como `JAV_IDE_HISTORY_DIR`, anota el pid del servidor al estar listo y la suelta en `dispose` **después**
  de que el proceso haya salido (si siguiera vivo, se queda como dueño). La carpeta temporal (copia del `.jav`,
  `.jav-state.json`, adjuntos, ajustes privados, skills, shares, exportaciones, modelos) se sigue borrando entera.
  `historyMode`: `durable` | `session` (sin clave) | `busy`. El registro sustituye la ruta de `data/` por `<historial>`.
- **Proveedor** (`extension/src/provider.ts`): calcula la clave con la `uri` del documento (también al restaurar un
  hot exit con `backupId`) y, si la sesión sale `busy`, avisa una vez: «ya está abierto en Jav Design en otra ventana.
  Aquí el historial y las versiones solo durarán mientras esté abierto…».

### Exclusión entre ventanas y procesos

Cada sesión escribe `owners/<token>.json` (temporal + `rename`, nombre aleatorio propio) y luego lista los demás:

| Otro dueño | Decisión |
|---|---|
| `serverPid` vivo (aunque el host haya caído: el servidor puede estar guardando) | ocupado |
| `hostPid` = este proceso y su token sigue abierto aquí | ocupado |
| `hostPid` = este proceso y su token ya no está abierto (un `dispose` cortado) | caducado → se borra |
| `hostPid` de otro proceso vivo (otra ventana, Cursor y VS Code a la vez) | ocupado |
| `hostPid` y `serverPid` muertos (IDE caído) | caducado → se borra |
| Ilegible y de menos de 60 s | ocupado (puede estar a medias) |
| Ilegible y viejo | caducado → se borra |

Ocupado → la sesión borra **su propio** dueño y abre con historial temporal (`busy`). Nunca se borra el dueño de una
sesión viva: los nombres son únicos, así que no hay «robo» de un candado recién creado. Dos sesiones que reclaman a la
vez se ven y ceden las dos (conservador: nunca dos escritores del mismo índice). Un pid caducado reutilizado por otro
proceso cuenta como vivo: falso «ocupado» (se abre en modo sesión con aviso), nunca corrupción. `EPERM` cuenta como vivo.

Varias vistas del mismo documento en una ventana siguen compartiendo una sesión (el IDE da un solo `CustomDocument`
por URI), así que no compiten.

### Durabilidad

Nada se copia en `dispose`: `DocStore` escribe el historial donde vive desde el primer commit. Crear, renombrar,
borrar y restaurar versiones escriben el índice con `fsync` antes de responder; los pasos de deshacer se escriben en el
guardado diferido del servidor y en el `flush` del apagado (SIGTERM o `disconnect` del IPC). Con el servidor muerto
de golpe (SIGKILL), las versiones ya están; los pasos del último intervalo de guardado se pierden igual que en la app.

### Retención y privacidad

Topes por documento los de siempre (100 pasos por pila, 64 MB de pasos, 50 manuales, 10 automáticas, 256 MB de
versiones, 3 copias dañadas). `sweep` borra en cada arranque los historiales de ids que no existen en la sesión (por
ejemplo, un documento creado por un agente dentro de la sesión). Sin secretos: solo instantáneas del documento, que
ya eran datos del usuario. Las carpetas del historial no están en la carpeta de documentos de la sesión, así que no
aparecen en `list()`.

## Comportamiento

| Caso | Resultado |
|---|---|
| Editar, versión, deshacer; cerrar; reabrir | Versiones, pilas y cursor de rehacer como se dejaron; restaurar y deshacer funcionan |
| Guardar como / duplicar en el explorador / mover | Otra URI → otra clave → historial propio (vacío si nunca se abrió) |
| Nuevo documento sin título | Solo historial de la sesión |
| Archivo editado fuera con la sesión cerrada | Se abre lo del disco, aviso `external`, deshacer vuelve a lo último de Jav, versiones intactas |
| Cerrar con «No guardar» y reabrir | El archivo (lo guardado) difiere de `head` (lo no guardado): aviso `external` y lo descartado queda a un deshacer |
| Hot exit (`backupId`) | Se abre la copia del IDE; si es el último estado de Jav, sin aviso y con las pilas |
| Misma URI en dos ventanas | La primera escribe el diario; la segunda, temporal y con aviso |
| IDE caído | El dueño queda caducado y la siguiente apertura lo recupera |

## Pruebas (todas en carpetas temporales; `HOME` temporal en la de servidor real)

- `tests/extension/durableHistory.test.ts` (8): clave estable sin ruta, identidad con enlaces y `untitled`,
  modos 0700/0600, soltar conserva datos, ocupado en el mismo host, otro host vivo / servidor vivo / ambos muertos,
  dueño ilegible reciente/viejo, dueño del mismo pid ya cerrado, carpeta sustituida por un enlace y clave inválida.
- `tests/server/storage/documents.ideHistory.test.ts` (8): sesiones con carpeta temporal nueva por apertura:
  versiones + deshacer/rehacer + restaurar tras borrar la carpeta, cambio externo, `prevHead` pendiente con `hostCopy`,
  mismo documento con otros bytes, copia dañada no abre, aislamiento entre documentos, permisos, y `DocStore` sin
  opciones sigue guardando junto a los documentos.
- `tests/extension/sessionHistory.test.ts` (5): **servidor real** (bundle compilado desde `src/server/main.ts`) y
  `Session` real con IPC: versión por WS `history:request`, ediciones por `replace`, undo/redo por WS; cerrar del
  todo y reabrir (versiones, rehacer, restaurar, deshacer); carpeta temporal borrada y solo `data/` + `owners/` en
  `globalStorage`; otra URI aislada y `untitled` temporal; misma URI a la vez (`busy`, la primera intacta, se vuelve a
  reclamar tras cerrar); cambio externo; SIGKILL del grupo del servidor + reapertura tipo hot exit con la versión.

```
npx tsx --test --test-timeout=120000 tests/extension/*.test.ts tests/server/ide/*.test.ts \
  tests/server/storage/documents*.test.ts tests/server/api/versionsRpc.test.ts tests/architecture.test.ts   # 129/129
npm run typecheck                                        # limpio
(cd extension && ../node_modules/.bin/tsc -p tsconfig.json --noEmit)   # limpio
```

Sin suite completa (la ejecuta el coordinador). Tras las pruebas: nada nuevo en `~/.jav-design`, ninguna carpeta
`jav-ide-*` ni proceso `server.mjs` restante.

## Límites y pendiente

- **Host real** (para quien posee `extension/test/suite.ts` y `scripts/smoke-extension.ts`): tras el paso 10 («Reabrir
  A»), crear una versión por WS (`history:request {action:"create", id:"documento", name}`), editar, cerrar todas las
  pestañas, comprobar que `<globalStorage>/history/<clave>/owners/` queda vacío y que existe
  `data/.jav-history/documento/index.json`, reabrir A y comprobar con `history:request {action:"view"}` la versión y
  con `{type:"redo"}`/`{type:"undo"}` las pilas. Ajustar la comprobación final del smoke: `globalStorage/history/` es
  estado duradero esperado (no una fuga); las carpetas `jav-ide-*` siguen sin quedar. Abrir A en una segunda ventana
  debería mostrar el aviso de «otra ventana» (no automatizado aquí).
- **Snapshots para compartir** en el IDE siguen en la carpeta temporal (`JAV_SHARES_DIR`) y se pierden al cerrar. No
  tiene sentido persistirlos: el enlace es `http://127.0.0.1:<puerto>/s/…` y el puerto de la sesión cambia en cada
  apertura, así que un enlace antiguo no funcionaría aunque el snapshot existiera. El texto actual
  (`SHARE_LOCAL_ONLY`: «mientras Jav esté en marcha») no promete persistencia, pero en el IDE convendría precisarlo
  (receta para el dueño de `src/core/export/share.ts` / `ShareDialog.tsx`: con `isIdeCanvas()`, «El enlace solo
  funciona mientras este documento esté abierto en el editor; descarga el HTML para conservarlo.»).
- **Adjuntos** (`attachment:`) siguen en la carpeta temporal (límite ya documentado en `sprint7-extension.md`): una
  versión restaurada que los use los verá rotos tras reabrir.
- Sin poda entre documentos: cada archivo abierto alguna vez conserva su carpeta (con los topes por documento) aunque
  se borre o mueva. No se guarda la URI, así que no se puede saber cuáles ya no existen; borrar el `globalStorage` de
  la extensión lo limpia todo.
- `realpath` no normaliza mayúsculas en volúmenes que no las distinguen: el mismo archivo abierto con otra
  capitalización sería otra clave (historial nuevo, nunca mezclado).
- Windows/Linux y remoto no probados (`process.kill(pid, 0)`, modos y `O_NOFOLLOW` se degradan como en `historyFiles`).
