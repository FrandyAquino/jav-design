# Pasada 3 · Almacenamiento (`DocStore`)

Alcance: `src/server/storage/` (`documents.ts` 1524 líneas, `historyFiles.ts`, `historyIndex.ts`, `libraries.ts`,
`attachments.ts`) y los RPC que lo usan (`documentRpc.ts`, `versionsRpc.ts`, `ide/bridge.ts`).

Mapa de cohesión: `DocStore` reúne siete grupos de estado (documento y página activos; caché de lectura; deshacer en
memoria; historial durable y versiones; canal de escritura con detección de cambios externos; actividad; ciclo de vida
de documentos). `docs` lo tocan seis grupos y las pilas de deshacer cinco; `removing`, `history`, `knownHash`,
`persisted`, `saveTimers`, `dirty`, `writes` y `metadata` cruzan tres o más. Partir la clase obliga antes a dar dueño
a esos campos; es código de durabilidad con muchas convenciones de orden (generaciones, borrar, transacción de
escritura en fases), así que esta pasada no la parte.

## Arreglos (cada uno encima de los problemas que resuelve)

- **D1 · Lectura acotada de archivos en un solo módulo (`storage/regularFile.ts`)**: `readCapped`/`readCappedSync`
  (sin seguir enlaces, sin bloquearse en un FIFO, con tope aunque el archivo crezca).
  - `documents.ts · readRegularText` y `historyFiles.ts · readCapped` eran el mismo bucle de 64 KiB; `attachments.ts ·
    readRegular` una tercera variante (sin `O_NONBLOCK`).
- **D2 · Un alta de documento (`DocStore.addNew`)**: id libre, `freshHistory`, escritura y deshacer completo.
  - `importDocument`, `duplicate` y `create` repetían la búsqueda de id y el deshacer; ninguno deshacía `freshHistory`.
  - `|| "documento"` en dos copias nunca se usaba (`slugify` ya devuelve «sin-titulo»).
- **D3 · Conservar un cambio externo en un sitio (`keepExternalVersion`)**: `preserveExternal` y `persistHistory`
  repetían instantánea + versión automática + copia en `damaged/` + aviso. La diferencia se mantiene a propósito
  (`reuseKept`): al publicar no se repite una versión con el mismo contenido; al guardar sí se añade, porque así queda
  la más reciente y un respaldo en la misma escritura no la puede expulsar (hallazgo de la revisión de seguridad).
- **D5 · Adjuntos comprobados al leer**: `load` exige que el sha256 de lo leído sea su id (antes, una lectura corta
  daba `null`; con `readCapped`, un archivo truncado fuera de Jav se habría servido como completo).
- **D4 · Reglas compartidas**:
  - Id de documento = archivo: `DOCUMENT_FILE_ID_RE` en `core/model/documentName.ts` en vez de tres copias
    (`documents.ts`, `historyFiles.ts`, `libraries.ts`).
  - `regularDocumentId(store, raw)` en vez de los dos `existing()` iguales de `documentRpc.ts` y `versionsRpc.ts`.
  - `MAX_LIBRARY_FILE_BYTES = MAX_DOCUMENT_FILE_BYTES`; `importDocument` usa la constante (había un 50 MB suelto).
  - `docText` exportado (la sesión IDE tenía `ideDocText`, idéntico); `SYSTEM_SIGNATURE` («Jav Design») en
    `core/agents/signature.ts` para versiones automáticas, reparaciones y la sesión IDE.
  - Comentario de `pushWarning` corregido (decía que no repetía el mismo tipo seguido; el código sí lo repite).

## Fuera de esta pasada (anotado)

- Partir `DocStore` por grupos (caché de lectura, historial durable, canal de escritura, ciclo de vida).
- Escritura atómica duplicada: `historyFiles.ts · writeFileDurable` y `attachments.ts` (sin `fsync`).
- `"Deshacer"` (texto de UI) decide entre deshacer y rehacer en `travel`.
- Los mismos mensajes de error repetidos en `documents.ts` («se está borrando», «documento activo»…).
- Topes de `historyIndex.ts` repetidos como `.slice` al construir entradas en `documents.ts`.
