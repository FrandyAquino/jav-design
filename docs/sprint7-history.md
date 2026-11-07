# Sprint 7 · Requisito 1: historial persistente y versiones con nombre

Estado: implementado y probado **dentro de los archivos de esta unidad**. Falta conectarlo en los archivos compartidos
(receta abajo). Esto no cierra el Sprint 7.

Actualización del coordinador: conexión realizada en `main.ts`, `messages.ts`, `net.ts` y `TopBar.tsx`;
undo/redo cargan el documento dentro del candado, y `.jav-history` queda excluido de Git.
La receta se conserva como descripción del contrato. Un ciclo de inicialización detectado al integrar se corrigió
conectando el transporte desde `connect()`. Pruebas de estado e integración WS: 8/8; typecheck limpio.
La primera ejecución conjunta dio 27 pruebas correctas y un fallo de inicialización, corregido en la repetición.
Pendientes: capturas y revisión integrada; no se considera cerrado el requisito.

## Qué hace

- **Deshacer/rehacer sobrevive a reinicios**, con el cursor de rehacer donde se dejó (100 pasos por pila, como antes).
- **Versiones con nombre**: crear, listar, renombrar, borrar y restaurar. Solo por el WS del editor (firmado «Tú»),
  nunca por `POST /api/rpc` ni MCP, sin acceso a rutas.
- **Restaurar** = un solo commit deshacible, dentro del candado del documento. Antes guarda **en disco** el estado actual
  como versión automática «Antes de restaurar «X»»; si eso falla, no restaura nada. Exige la revisión que vio la persona
  (`headRevision`): una petición antigua se rechaza sin tocar nada. Se rechaza con trabajo en curso (`inUse`, el mismo
  guardia que borrar documentos).
- **Recuperación**: archivo `.jav` dañado → se sigue listando, se abre la última versión buena con aviso visible
  (`recovered`) y se guarda aparte una copia del archivo dañado. Índice dañado o enlazado → se aparta, historial nuevo y
  aviso (`history-reset`). Paso ilegible → se salta con aviso (`step-lost`). Los avisos se guardan y la persona los
  descarta («Entendido»).
- **Cambios externos** (nunca se pisan en silencio): con el servidor apagado, el archivo cambiado y válido se abre tal
  cual y deshacer vuelve a lo anterior (aviso `external`); con el documento abierto, antes de guardar encima el cambio
  externo se conserva como versión automática (aviso `external`).
- **Documentos**: renombrar conserva historial y versiones; duplicar, importar y crear empiezan limpios (también tras
  reiniciar); borrar elimina el historial después de drenar las escrituras en cola; `init` borra historiales huérfanos
  (un borrado cortado a medias), así un id reutilizado nunca hereda nada.

## Diseño de almacenamiento

`documents/.jav-history/<id>/` (carpetas 0700, archivos 0600, nada sigue enlaces simbólicos):

| Archivo | Contenido |
|---|---|
| `index.json` | `head` (huella sha256 del texto del `.jav`, nombre, fecha), `prevHead`, pilas `undo`/`redo` (huella, bytes, firma, resumen, fecha), versiones y avisos. Validado con zod (`historyIndex.ts`); tope de 4 MB. |
| `snap/<sha256>.json.gz` | Instantáneas **completas** comprimidas, inmutables y direccionadas por contenido (deduplicadas). Se comprueba la huella al leer; topes antes y después de descomprimir (`maxFileBytes`). |
| `damaged/*.jav` | Últimas 3 copias de archivos dañados sustituidos. |
| `../<id>.reset-<fecha>/` | Último historial apartado por índice dañado. |

**Por qué instantáneas completas y no deltas:** el historial en memoria ya son instantáneas (estructura compartida), así
que no se toca; una instantánea se lee sola (no hay cadenas que reconstruir ni un delta roto que arrastre a los
siguientes), y gzip + deduplicación por contenido abarata pasos repetidos (deshacer/rehacer/versiones del mismo estado).
`documentDelta` no se usa.

**Orden de escritura (consistencia ante cortes):** instantáneas que falten → índice `pending` con `head`/`prevHead`
→ publicación y sincronización de `<id>.jav` → índice cerrado, sin `pending` ni `prevHead`. Solo un índice pendiente
permite interpretar `prevHead` como un corte. Tras un guardado cerrado, restaurar esos mismos bytes desde fuera
se reconoce como cambio externo. La publicación revalida el archivo y conserva su inodo desplazado mediante
`.hold`; ver los casos de carrera, recuperación y límites exactos en `sprint7-data-fixes.md`.

**Escritura atómica** (`writeFileDurable`): temporal único (`O_EXCL`, `O_NOFOLLOW`), `FileHandle.sync()`, `rename`,
`sync` de la carpeta (en Windows abrir una carpeta falla y se omite). La documentación de Node (v24, `fs`) documenta
`filehandle.sync()` (fsync) pero **no garantiza** que `rename` sea atómico ni duradero ante un corte de luz; el `sync` de
la carpeta es la práctica habitual en POSIX, no una garantía de Node. Los guardados del `.jav` también pasan ahora por
esta función (antes: `writeFile` + `rename` con temporal fijo por pid).

**Topes:** 100 pasos por pila; 64 MB comprimidos para las instantáneas de los pasos. Se guardan primero los pasos más
cercanos al estado actual (alternando deshacer y rehacer); los que no caben quedan solo en memoria en esa sesión (no se
re-serializan en cada guardado) y no sobreviven a un reinicio. Versiones: 50 manuales (al tope se **rechaza** crear, nunca
se desaloja ninguna), 10 automáticas (se desalojan las automáticas más antiguas; nunca la que se está restaurando),
256 MB en total. Constantes en `src/core/model/history.ts`; `DocStore.historyMaxBytes` y `DocStore.versionLimits` se
pueden bajar en pruebas.

**Contratos que se mantienen:** `commit`, `commitIf` (comprobar y aplicar en el mismo tick), `undo`/`redo` **síncronos**
(si el paso solo está en disco y la precarga asíncrona no llegó, se lee en el acto con `readSnapshotSync`), eventos
`change`/`committed`/`activity`/`page`/`removed`/`documents`, candados, puntos de control y los contratos de borrar,
renombrar, duplicar e importar. Nuevo evento `"history"` (`docId`) tras cada escritura del historial o aviso.

## Archivos

- `src/core/model/history.ts`: contratos, topes, textos, `planVersionAdd`, `versionNameProblem`, `parseHistoryView`.
- `src/server/storage/historyIndex.ts` (esquema zod), `historyFiles.ts` (disco, escritura duradera, limpieza).
- `src/server/storage/documents.ts`: carga con historial y recuperación, escritura serializada con historial,
  `headRevision`, `historyView`, `createVersion`/`renameVersion`/`deleteVersion`/`dismissWarning`/`restoreVersion`.
- `src/server/api/versionsRpc.ts`: `createVersionsRpc({store, exclusive, inUse})` y `handleVersionRequest`.
- `src/editor/state/history.ts`: estado externo del diálogo y `setHistoryTransport` (red inyectada).
- `src/editor/features/history/HistoryDialog.tsx`, `VersionRow.tsx`: diálogo modal accesible.
- Pruebas: `tests/core/model/history.test.ts`, `tests/server/storage/documents.history.test.ts`,
  `tests/server/api/versionsRpc.test.ts`, `tests/editor/state/history.test.ts`.

## Receta de integración (archivos compartidos, para quien los posee)

### 1. `src/server/main.ts`

```ts
import { createVersionsRpc } from "./api/versionsRpc.ts";

// Reutiliza el mismo guardia que `documents` (sácalo a una constante y pásalo a los dos):
const busyOf = (id: string) =>
  documentBusyReason({
    id,
    active: store.active,
    threads: agents.list(),
    isBusy: (threadId) => agents.isBusy(threadId),
    assetDocs: assetJobs.views().map((v) => v.docId),
    webBusy: webImporter.busy(),
  });
const documents = createDocumentRpc({ store, exclusive: docLocks, inUse: busyOf });
const versions = createVersionsRpc({ store, exclusive: docLocks, inUse: busyOf });
const onEditorMessage = createEditorMessageHandler({ /* …lo de siempre… */, documents, versions });

// Difusión sin contenido: el editor recarga el diálogo si está abierto en ese documento.
store.on("history", (docId: string) => hub.broadcast({ type: "history:changed", docId }));
```

### 2. `src/server/editor/messages.ts`

```ts
import { handleVersionRequest, type VersionsRpc } from "../api/versionsRpc.ts";

// EditorMessage:
| { type: "history:request"; ref: string; action: unknown; id: unknown; versionId?: unknown; name?: unknown; revision?: unknown; warningId?: unknown }

// Deps:
/** Historial y versiones (Sprint 7). Sin él, `history:request` responde «no disponible». */
versions?: VersionsRpc;

// En el switch (campo a campo: firma, `docId` o `agent` del cliente nunca llegan):
case "history:request": {
  const m = msg as unknown as Record<string, unknown>;
  const body = versions
    ? await handleVersionRequest(versions, { action: m.action, id: m.id, versionId: m.versionId, name: m.name, revision: m.revision, warningId: m.warningId })
    : { ok: false, error: "El historial no está disponible en este servidor." };
  ws.send(JSON.stringify({ type: "history:result", ref: refOf(m.ref), ...body }));
  return;
}
```

### 3. `src/editor/services/net.ts`

```ts
import { historyChanged, setHistoryTransport, type HistoryRequest } from "../state/history.ts";

const HISTORY_TIMEOUT_MS = 30_000; // restaurar escribe una versión completa con fsync
const pendingHistory = new Map<string, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

function settleHistory(ref: string, result: { ok: true; value: Record<string, unknown> } | { ok: false; error: Error }) {
  const p = pendingHistory.get(ref);
  if (!p) return;
  pendingHistory.delete(ref);
  clearTimeout(p.timer);
  if (result.ok) p.resolve(result.value);
  else p.reject(result.error);
}

export function requestHistory(req: HistoryRequest): Promise<Record<string, unknown>> {
  const ws = socket;
  if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Sin conexión con el servidor Jav"));
  const ref = Math.random().toString(36).slice(2);
  return new Promise((resolve, reject) => {
    pendingHistory.set(ref, { resolve, reject, timer: setTimeout(() => settleHistory(ref, { ok: false, error: new Error("El servidor no respondió a tiempo.") }), HISTORY_TIMEOUT_MS) });
    ws.send(JSON.stringify({ type: "history:request", ref, ...req }));
  });
}
setHistoryTransport(requestHistory);

// En el switch de mensajes:
case "history:result":
  settleHistory(String(msg.ref), { ok: true, value: msg as Record<string, unknown> });
  return;
case "history:changed":
  if (typeof msg.docId === "string") historyChanged(msg.docId);
  return;
// Al cerrar el socket: rechaza los pendientes con «Sin conexión…» (como los demás `pending*`).
```

(`state/history.ts` no importa `services/`: no hay ciclo.)

### 4. `src/editor/app/TopBar.tsx` (o `App.tsx`)

```tsx
import { HistoryDialog } from "../features/history/HistoryDialog.tsx";
import { openHistory } from "../state/history.ts";

// Un botón o una entrada del menú «Documentos»:
<button type="button" onClick={(e) => openHistory(e.currentTarget)}>Historial y versiones…</button>
// Montar una vez (fuera de Popovers que se desmontan):
<HistoryDialog />
```

Opcional: entrada en la paleta de comandos (`commandCatalog.ts`) que llame a `openHistory()`.

### 5. Otros cambios compartidos recomendados

- **`.gitignore`**: añadir `documents/.jav-history/` (si no, el historial de los documentos de la carpeta aparece en git).
- **`src/server/api/rpc.ts` (`undo`/`redo`)**: `store.undo` es síncrono y devuelve `false` si el documento no está en
  memoria (como antes). Para que un agente pueda deshacer en un documento no abierto tras un reinicio, cargar antes
  dentro del candado: `exclusive(id, async () => { refuseHistory(agent, id); await store.get(id); return store.undo(id, agent); })`.
- **`AGENTS.md`**: añadir las líneas de `storage/history*.ts`, `api/versionsRpc.ts`, `features/history/` y
  `state/history.ts`, y el mensaje WS `history:request` → `history:result` / difusión `history:changed`.
- **`.claude/skills/jav-security`**: versiones solo por WS del editor, carpeta privada sin enlaces, topes de lectura.

## Pruebas y resultados

Comandos ejecutados (carpetas temporales, nunca `documents/`):

```
npx tsx --test --test-timeout=30000 tests/server/storage/documents.history.test.ts   # 20/20
npx tsx --test tests/core/model/history.test.ts                                      # 5/5
npx tsx --test --test-timeout=30000 tests/server/api/versionsRpc.test.ts             # 6/6
npx tsx --test tests/editor/state/history.test.ts                                    # 7/7
npx tsx --test --test-timeout=30000 tests/server/storage/*.test.ts tests/server/agents/checkpoints.test.ts \
  tests/server/api/*.test.ts tests/core/operations/ops.vector.test.ts tests/core/operations/svgImport.test.ts  # 349/349 (antes de añadir las nuevas)
npm run typecheck   # sin errores en los archivos de esta unidad (ver abajo)
```

Cubren: deshacer/rehacer y cursor tras reinicio (dos veces), commit tras deshacer vacía rehacer en disco, tope de pasos
(120 → 100), tope de bytes (pasos cercanos primero, solo-memoria en la sesión, tope reducido sin pasos rotos),
archivo dañado (se lista, recupera, aviso, copia apartada, reescritura; sin historial sigue fallando), cambio externo con
servidor apagado y con documento abierto (versión automática), corte entre índice y documento (`prevHead`), índice
dañado (apartado + aviso persistente), instantánea dañada (`step-lost`), enlaces simbólicos (índice y carpeta), borrar con
guardado y versión en vuelo + limpieza de huérfanos, duplicar/importar independientes tras reinicio, renombrar conserva
historial, versiones CRUD + tope manual sin desalojo + nombres inválidos, restaurar (un commit, copia previa en disco sin
flush, deshacer, revisión antigua), fallo de la copia previa sin cambios, tope de automáticas sin desalojar la que se
restaura, `commitIf` síncrono con historial cargado de disco, permisos 0700/0600; RPC: firma «Tú», guardia `inUse` con
`documentBusyReason`, revisión antigua, candado compartido con un lote, ids inválidos, errores saneados; editor: apertura,
respuestas tardías, validación sin red, revisión enviada, recarga tras `stale`, una acción a la vez, renombrar sin
cambios, sin conexión, respuestas sin forma.

Resultado de la suite completa: ver la sección «Suite completa» al final.

## Limitaciones conocidas

- `undo`/`redo` de un documento **no cargado** devuelve `false` (contrato síncrono; ver la receta de `rpc.ts`).
- Un documento abierto con historial guardado queda en memoria (la regla de desalojo no cambia: con pasos, no se desaloja).
- Documentos con muchas imágenes embebidas: cada paso es una instantánea completa; con el tope de 64 MB sobreviven menos
  pasos al reinicio (en la sesión siguen los 100).
- Detectar cambios externos con el documento abierto usa la firma de `lstat` (inode, tamaño, mtime, ctime) antes de leer;
  un cambio que no altere ninguno de los cuatro no se ve.
- Si la carpeta del historial no se puede escribir (o es un enlace), el documento se sigue guardando sin historial (se
  avisa en la consola del servidor); al volver a abrirlo con historial previo se verá como cambio externo. Si además el
  archivo cambió fuera, no se sobrescribe.
- Sacar un `.jav` de la carpeta y reiniciar borra su historial (`init` limpia huérfanos).
- La revisión es por proceso: tras reiniciar el servidor, un diálogo abierto recibe `stale` y se recarga.
- Sin vista previa ni comparación de versiones; sin herramientas MCP para versiones (decisión: gestión del editor).
- No se ha comprobado en Windows (rutas, `O_NOFOLLOW`, permisos y `sync` de carpetas se degradan sin fallar).
- UI sin capturas de `ui-shots` todavía: necesita el montaje en `TopBar` (receta 4) para poder capturarla.

## Suite completa

`npx tsx --test --test-timeout=60000 "tests/**/*.test.ts"` (2026-11-06, árbol compartido con otros agentes trabajando):
**3497/3498**. El único fallo es ajeno a esta unidad: `tests/core/model/overflow.test.ts` › «guardia: clip y overflow
crudos…» señala `src/editor/features/canvas/cullMeasure.ts:56` (archivo nuevo de otra tarea del sprint).
`npm run typecheck`: los únicos errores están en `tests/editor/features/layers/layerWindow.test.ts` (otra tarea); ninguno
en los archivos de esta unidad.
