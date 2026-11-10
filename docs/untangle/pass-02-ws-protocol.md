# Pasada 2 · Protocolo WebSocket editor ↔ servidor

Alcance: `src/editor/services/net.ts` (1488 líneas), `src/server/editor/messages.ts` (944) y `hub.ts` (185), más los
`state/*` del editor que hablan por el socket. Inventario completo (tipos, sentidos, quién manda y quién responde):
~45 tipos editor → servidor y ~45 servidor → editor; ningún esquema compartido; cada lado declara su unión
(`EditorMessage` en el servidor, `ServerMessage` en el editor).

## Arreglos (cada uno encima de los problemas que resuelve)

- **C1 · Un solo registro de peticiones con `ref` en el editor** (`services/requests.ts`): pedir = mandar con un `ref`
  nuevo, guardar quién espera, un tiempo máximo y un texto para «se perdió la conexión»; la respuesta se empareja por
  `ref` y perder el socket rechaza todo lo pendiente desde un solo sitio.
  - `net.ts` repite el mecanismo 8 veces (`pendingShare` :73, `pendingHistory` :72, `pendingFonts` :214,
    `pendingImports` :299, `pendingDocuments` :356, `pendingWeb` :439, `pendingLibraries` :688, `pendingVariants`
    :1033), cada uno con su `settle…`, su temporizador y su generador de `ref` (`randomUUID` o `Math.random`).
  - `rejectPending` (:1123) tiene que nombrar cada mapa: un tipo de petición nuevo que no se añada ahí espera a su
    temporizador aunque el socket ya no exista.
- **C2 · Contrato del protocolo en `core/editorProtocol.ts`**: límites y listas que los dos lados tienen que cumplir.
  - 24 MB por mensaje de importar: `MAX_IMPORT_CHARS` (`messages.ts:305`) y `MAX_IMPORT_MESSAGE_BYTES` (`net.ts:284`),
    con dos textos «máx. 24 MB»; 25 MB del socket solo en `main.ts:279` y en comentarios.
  - 16 capturas pendientes: `MAX_PENDING` (`hub.ts:10`) y `pendingCaptures >= 16` (`net.ts:1390`).
  - 50 valores descartados (`messages.ts:308` y `net.ts:397`); 20 componentes de librería (`messages.ts:201` y
    `net.ts:725`).
  - Firma «Tú»: `USER` (`messages.ts:180`), `EDITOR_SIGNATURE` (`launcher.ts:144`) y el literal en `net.ts:1218`.
  - Listas cerradas copiadas: acciones de documentos, de cola, entregas, pasos de importar web, tipos de proceso de assets.
- **C3 · Validación de parámetros del WS con las piezas compartidas**: `messages.ts:186-188` copia `GROUP_ID`,
  `NODE_ID` y `RESERVED_IDS` de `core/agents/group.ts` (lo dice su comentario); `refOf` está dos veces
  (`messages.ts:183`, `agents/api/editorMessages.ts:18`).

## Hecho

- **C1**: `services/pendingRequests.ts` (`start`, `settle` por `ref` y familia, `data`, `rejectAll`) y `request()` en
  `net.ts` sustituyen los 8 mapas; `rejectPending` queda en `requests.rejectAll()` + capturas + aviso de assets.
  Mismos tiempos y textos por familia. `ref` = `crypto.randomUUID()` en todas; `doc:import` se serializa una vez con un
  hueco de 36 caracteres (`REF_SLOT`) que ocupa el `ref` real. `net.ts`: 1488 → 1340 líneas.
- **C2**: `core/editorProtocol.ts` (25 MiB, 24 MiB, 50 descartados, 16 capturas, `DOCUMENT_ACTIONS`, `DELIVERIES`,
  `QUEUE_ACTIONS`, `ASSET_PROCESS_KINDS`, `WEB_IMPORT_STEPS`, `refOf`); `EDITOR_SIGNATURE` en `core/agents/signature.ts`
  sustituye «Tú» en 12 sitios (servidor, editor y nombres reservados); componentes por «Usar» = `MAX_USE_UNITS` y
  archivos de fuente por mensaje = `MAX_FONTS` en los dos lados.
- **C3**: `isGroupId` exportado de `core/agents/group.ts`; `group.ts`, `variants.ts`, `messages.ts` y `agentsRpc.ts`
  usan `isNodeIdParam`/`isGroupId` en vez de sus copias de las expresiones regulares.

## Fuera de esta pasada (anotado)

- Campos que el servidor escribe y el editor nunca lee (`doc:managed.action`, `web:imported.code`,
  `library:done.removed`, `assets:status.error`…) y lecturas de campos que nadie escribe (`parseUnits` acepta tres
  formas de `units`): cambian lo que viaja; mejor con un esquema compartido por mensaje.
- Doble aviso: tras `agent:error` o `fonts:result` el servidor relanza y el editor recibe además un `error` genérico.
- Peticiones sin tiempo máximo ni rechazo al desconectar fuera de `net.ts` (`agent:send`, `agent:launch`, assets,
  ajustes de assets, proveedores por API): cada una con su ranura propia.
- El CLI (`server/cli/session.ts`) es un tercer cliente del mismo protocolo con su propio `refWaiters`.
