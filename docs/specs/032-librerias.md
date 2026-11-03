# 032 · Librerías compartidas

Pedido: TASKS.md · Sprint 5 · 5.3 «Librerías compartidas» (`core` `server` `editor`): convertir un documento en librería y usarla desde otros documentos; propagar cambios del origen y reconectar si se mueve; resolver conflictos de variables al pegar entre documentos. Superficie sensible (lectura de otros documentos del disco, rutas, actualización en vivo): **revisión de seguridad obligatoria** (sección «Seguridad»).

Se construye sobre `master` tras fusionar la 031 (variantes y propiedades). Modo de construcción **rápido**: typecheck + pruebas espejo, una ronda de correcciones, `ui-shots` solo con los estados `library-*` al final. Seis tareas con archivos disjuntos.

Estado de partida (código leído el 2026-11-03 en `sprint5/variantes`, con la 031 sin commit):
- Documentos: `.jav` planos en `JAV_DOCS_DIR` (`DocStore`, `server/storage/documents.ts`, 493 líneas). Id = nombre de archivo con `ID_RE = /^[a-z0-9][a-z0-9-]*$/` antes de construir la ruta; `readDocument` hace `readFile` (sigue enlaces simbólicos y no acota tamaño) y valida con `validateDocument` / `repairDocument`; `list()` lee y valida cada archivo con caché por firma (`ino:size:mtime:ctime`); LRU de 8 documentos limpios en memoria; escritura atómica tmp + rename. `importDocument` acota a 50 MB.
- Kits (`core/library/kits.ts`): **copian** nodos y variables al documento (`importKit`: ops `insert` + `applyVariablesPatch` con `mergeKitThemes`/`fitVariable`); ids fijos y prefijados por kit (`sh-…`), por eso dos documentos con el mismo kit comparten ids de componente. No hay vínculo vivo con ningún origen.
- Pegar (`state/actions.ts · paste` → `core/operations/edit.ts · pasteOps`): el portapapeles (`ClipboardPayload` `jav-design/nodes@1`) lleva solo `nodes` y `bounds`; `withoutIds` quita ids y `reusable`. **Entre documentos:** una instancia cuyo componente no existe en el destino hace fallar el lote entero (`componente "x" no existe`, `applyOps` valida `ref` al final); un `theme` con un eje que no existe también falla (`checkThemes`); un `$nombre` que no existe en el destino queda sin resolver en silencio, y uno que existe con otro valor toma el del destino sin aviso.
- El WS `ops` ya admite `variables` y `themes` en el mismo lote (un commit, un ⌘Z); `services/net.ts · sendOps` solo reenvía `variables`.
- `locked: true` en un nodo: el canvas no lo selecciona ni lo mueve (solo editor).
- Los agentes ya pueden **leer** cualquier documento con `docId` (`getState`, `getNodes`); escribir en otro documento lo impide `assertGroupDoc` solo a los de grupo.
- Archivos grandes (solo cambios aditivos): `ops.ts` (~990), `rpc.ts` (926), `net.ts` (925), `mcp.ts` (776), `PagesPanel.tsx` (~700), `actions.ts` (564), `guidelines.ts` (549), `schema.ts` (1169), `ui-shots.ts` (~14 000).

## Objetivo
Que la persona marque un documento como **librería** («Kit Marca») y, desde cualquier otro documento de su carpeta, use sus componentes (también conjuntos de variantes con sus propiedades, spec 031) con sus variables; que cuando el origen cambia, el documento que la usa lo sepa en vivo y se actualice con un clic (un ⌘Z), y que si el archivo del origen se renombra o se mueve dentro de la carpeta, el vínculo se recupere solo (o a mano si hay dudas). Al pegar capas de otro documento, las variables que chocan se resuelven con una elección explícita en vez de romperse en silencio. Un agente hace lo mismo por MCP con los mismos controles.

Fuera de alcance (con motivo):
- **Librerías fuera de `JAV_DOCS_DIR`, en red o de un equipo** (Figma Teams): Jav es local; leer rutas arbitrarias es la superficie que esta spec evita.
- **Actualización automática sin confirmar** de documentos que usan la librería: escribir N documentos en cada guardado del origen es un DoS y rompe la expectativa de deshacer; el aviso es en vivo y actualizar es un clic (D7).
- **Paso de «Publicar cambios» con versiones e historial de publicaciones**: un único usuario local; lo guardado en el origen está disponible al instante (D6). Reversible sin migración (campo `rev` futuro).
- **Editar en el consumidor un componente de la librería** («detach» parcial, cambios locales en la copia): las copias son de solo lectura; se personalizan con overrides y propiedades en las instancias, como siempre.
- **Pegar manteniendo el vínculo de librería si el destino no la usa todavía:** se pega desvinculado (D11); vincular es el panel.
- **Miniaturas** de componentes de librerías aún no usadas: la lista muestra nombres (sin pedir sus nodos al editor).
- **Fuentes al pegar**: el portapapeles no lleva archivos de fuente (aviso de siempre con Inter); en librerías sí viajan (D9).

## Decisiones tomadas

### D1 · Librería = documento normal con `library`; usar = copia vinculada en una página oculta
- **Publicar** pone `doc.library = { id, name, publishedAt }` (`id` = `lib-` + 10 [a-z0-9] aleatorios del servidor, identidad estable que no depende del nombre de archivo). Publicables («unidades»): cada componente suelto y cada conjunto de variantes de sus páginas normales (no de sus propias páginas de librería), en orden de páginas y capas.
- **Usar** una unidad en otro documento copia la unidad y sus dependencias (cierre, D3) a una **página oculta** del consumidor (`page.library = <id de la librería>`, nombre «Librería · Kit Marca»), con ids prefijados y la marca `libraryRef` en cada raíz copiada; el consumidor guarda el vínculo en `doc.libraries[]`. Las instancias son instancias de siempre (`ref` a la copia local).
- **Por qué copia y no referencia viva:** `expandInstance`, slots, variantes, exportación HTML/React, capturas, zonas, `revert` y `applyOps` siguen funcionando sin leer otro archivo; el documento se abre, exporta y comparte sin su librería; una actualización lee **exactamente un** documento (el origen) y nunca de forma transitiva, así que los ciclos librería→librería no existen por construcción (D8). Es lo que ya hacen los kits, más un vínculo.
- **Por qué una página oculta:** `locate`/`walk` encuentran las copias (las `ref` se validan como siempre) y actualizar es sustituir una página entera de forma atómica. El panel Páginas no la muestra; `jav_get_state` sí (con `library`).

### D2 · Modelo (aditivo en `types.ts`/`schema.ts`; documentos actuales válidos sin migración)
```ts
// types.ts (T1)
/** Spec 032 · el documento está publicado como librería. */
export interface LibraryInfo { id: string; name: string; publishedAt: string }
/** Spec 032 · qué hacer con una variable que ya existe con otro valor. */
export type VariableConflictMode = "keep" | "replace" | "rename";
/** Spec 032 · librería que usa este documento. */
export interface LibraryLink {
  /** `LibraryInfo.id` del origen: identidad estable (reconectar = encontrarlo por este id). */
  id: string;
  /** Documento donde se encontró la última vez (pista; si cambia, se reconecta). */
  docId: string;
  /** Nombre del origen al último sync (para pintarlo sin leer el origen). */
  name: string;
  /** Prefijo de los ids de las copias, elegido libre al vincular: /^l[a-z0-9]{4}_$/. */
  prefix: string;
  /** Página oculta con las copias. */
  page: string;
  /** Política para variables que chocan (D9). */
  variables: VariableConflictMode;
  /** Variables que trajo esta librería (se actualizan con ella). ≤ 500. */
  owned?: string[];
  /** Con "rename": nombre en el origen → nombre aquí. ≤ 500. */
  renamed?: Record<string, string>;
  syncedAt: string;
}
/** Spec 032 · solo en las raíces de una página de librería: de dónde viene la copia. */
export interface LibraryRef { lib: string; id: string; hash: string }

// JavDocument gana:  library?: LibraryInfo;  libraries?: LibraryLink[];
// JavPage gana:      library?: string;          // id de la librería cuyas copias guarda
// NodeProps gana:    libraryRef?: LibraryRef;
```
- `schema.ts` (aditivo, mensajes en español): `LibraryInfoSchema` (`id` `LIBRARY_ID`, `name` una línea 1–120 con `isSafeText`, `publishedAt` ISO ≤ 40), `LibraryLinkSchema` estricto (`prefix` `LINK_PREFIX`, `page` id de página, `owned`/`renamed` con `VARIABLE_NAME` y `noReservedKeys`, topes), `libraries` ≤ `MAX_LINKS` (10) sin `id` ni `prefix` ni `page` repetidos; `page.library` `LIBRARY_ID`; `libraryRef` estricto (`lib` `LIBRARY_ID`, `id` id de nodo, `hash` `/^[0-9a-f]{16}$/`). `libraryRef` **no** entra en `OverridePatchSchema` (como `slot`).
- `validateDocument` comprueba los tres campos de documento/página; `repairDocument` (`repairLibraries`, en `core/library/shared.ts`, llamado tras `repairComponentModel`) descarta lo inválido: `library` inválido → fuera; vínculos inválidos o repetidos → fuera; `page.library` inválido → fuera; `libraryRef` fuera de una raíz de página de librería → fuera. Lo estructural (vínculo sin página, página sin vínculo) se **conserva** y se ve como estado `broken`/`orphan` (D7).

### D3 · Cierre, ids y hash (puro, `core/library/shared.ts`)
- **Cierre de una unidad:** la unidad (componente o conjunto con todas sus variantes) más, transitivamente, cada unidad a la que apunta por `ref` de una instancia, `default`/`preferred` de una propiedad de intercambio o un valor de intercambio en `propValues` (031). Variables: las `$nombre` que aparecen en cualquier valor del cierre más sus alias en cadena; ejes: los de esas variables y los `theme` de los nodos; fuentes: las de `doc.fonts` cuya familia usa un `fontFamily` del cierre.
- **Topes (antes de copiar, `LibraryError` con el texto exacto):** ≤ 5000 nodos por sync (`MAX_SYNC_NODES`), ≤ 16 M caracteres de `src` `data:` por sync (`MAX_SYNC_IMAGE_CHARS`), ≤ 500 variables (`MAX_SYNC_VARIABLES`), ≤ 20 unidades por «Usar» (`MAX_USE_UNITS`), ≤ 200 unidades listadas (`MAX_UNITS_LISTED`), ≤ 10 librerías por documento (`MAX_LINKS`), ids copiados ≤ 128 caracteres.
- **Ids:** cada id del cierre `x` pasa a `prefix + x` en la copia. Se reescriben **todos** los campos que llevan ids (`ID_FIELDS`, lista exportada y probada): `id`, `ref`, claves de `overrides` (cada segmento `a/b` del cierre), `slotOf`, `componentProps[].default` y `preferred` (intercambio), valores de intercambio de `propValues`. Los `bind` (ids de propiedad) y `variant` (ids de eje) no son ids de nodo y no cambian. El prefijo se elige al vincular sin que ningún id del consumidor empiece por él; si después alguien crea un nodo con un id copiado (imposible por la UI, posible a mano), la sincronización falla con `el id "<id>" ya existe en este documento; renómbralo para actualizar «<librería>»`.
- **Hash:** `unitHash(doc, unitId)` = FNV-1a de 64 bits (16 hex) del JSON del nodo origen de la unidad + las definiciones de las variables de su cierre (en orden de nombre). Se guarda en `libraryRef.hash` al copiar; «hay cambios» = hash del origen ≠ hash guardado. Sin dependencia nueva ni `crypto` (core es puro).
- **Copias bloqueadas:** las raíces copiadas llevan `locked: true` (el canvas no las arrastra) y `libraryRef`.

### D4 · Copias de solo lectura en `applyOps` (una llamada en `ops.ts`)
Tras las comprobaciones de la 031, `applyOps` llama a `libraryLockProblem(source, doc, ctx.marked, ctx.entries)` y rechaza el lote con su op si:
- algo tocado (`marked`) está en una página de librería después del lote o estaba antes (borrar, mover, actualizar, insertar dentro): `«<nombre>» es de la librería «<librería>»: edítalo en su documento de origen`;
- una op de página (`renamePage`, `updatePage`, `movePage`, `duplicatePage`, `deletePage`) apunta a una página de librería, o un `addPage`/`updatePage` intenta poner `library`: `la página «<nombre>» guarda la librería «<librería>»: no se puede cambiar a mano`.
- Las ediciones de librería (D5) **no** pasan por `applyOps` (40 ops no bastan para sustituir una página): son transformaciones puras que acaban en `validateSynced` (refs, ciclos, slots, conjuntos y propiedades de todo lo copiado) y se confirman con `store.commit`. Las instancias que usan copias siguen siendo editables (overrides, `setInstance`) porque viven en páginas normales.
- `duplicate` de una copia a otra página **sí** vale: la copia nueva pierde `reusable` en la raíz como siempre, no es de la librería y no se marca en la página de librería.

### D5 · Acciones (puras en `core/library/sync.ts`, un commit cada una)
| Acción | Qué hace | Lote (resumen) |
|---|---|---|
| Publicar | `doc.library = {id nuevo, name: doc.name, publishedAt}`. Si otro documento de la carpeta ya tiene ese `id` (copia del archivo), siempre id nuevo. | «Publicar como librería» |
| Dejar de compartir | quita `doc.library`. Los consumidores conservan sus copias (estado `unpublished`). | «Dejar de compartir la librería» |
| Usar | vincula si no lo estaba (prefijo, página oculta), copia las unidades pedidas y su cierre que falten, trae variables/ejes/fuentes (D9). | «Usar «Botón» de «Kit Marca»» |
| Actualizar | para cada copia con hash distinto (o dependencia nueva del cierre): la sustituye por la versión actual, conservando ids (mismo prefijo); unidades que ya no existen en el origen se **conservan** con aviso (`«Tarjeta» ya no está en «Kit Marca»: se conserva la última versión`); variables poseídas se actualizan. | «Actualizar «Kit Marca»» |
| Reconectar | a otro documento librería elegido (manual): empareja copias por `libraryRef.id` y, si no, por nombre + tipo; cambia `link.id`/`docId`/`name`, rehace hashes y actualiza; las que no casan se conservan con aviso. | «Reconectar «Kit Marca»» |
| Quitar | sin instancias que usen sus copias: borra la página y el vínculo. Con instancias: la página pasa a normal y visible «Componentes de «Kit Marca»» (sin `library`, `libraryRef` ni `locked`) y se quita el vínculo. | «Quitar «Kit Marca»» |
- Un documento no puede usar su propia librería: `Un documento no puede usar su propia librería`.
- Cada acción se deshace con un ⌘Z (snapshot del `DocStore`).

### D6 · Sin paso de publicar cambios: lo guardado en el origen está disponible
«Hay cambios» se calcula comparando hashes (D3), no con un número de versión: el origen no necesita «Publicar cambios» y el consumidor decide cuándo actualizar. **Por qué:** Jav es de una persona en su equipo; un segundo botón de publicar sería ceremonia sin control añadido. Si se quisiera después, un `rev` en `LibraryInfo` es aditivo.

### D7 · Estado de un vínculo y propagación en vivo
`libraryStatus(consumer, source | null, linkId)` → `LinkStatus`:
| `state` | Cuándo | Texto en el panel |
|---|---|---|
| `ok` | origen encontrado y todos los hashes iguales | «Al día» |
| `outdated` | algún hash distinto o una unidad borrada | «Hay cambios · N componentes» |
| `moved` | el `docId` guardado ya no es la librería, pero hay **un único** documento con ese `id` (se reconecta solo al actualizar o al pedir el estado, sin escribir hasta la siguiente acción) | «Al día» / «Hay cambios…» (como `ok`/`outdated`; `docId` nuevo en la respuesta) |
| `ambiguous` | dos o más documentos con ese `id` | «Hay 2 documentos con esta librería: elige cuál» + «Reconectar…» |
| `missing` | ningún documento con ese `id` | «No se encuentra «Kit Marca»» + «Reconectar…» y «Quitar» |
| `unpublished` | el `docId` existe pero ya no es librería | ««Kit Marca» dejó de compartirse» + «Reconectar…» y «Quitar» |
| `broken` | el vínculo no tiene su página (p. ej. tras deshacer un encargo de agente) | «Faltan sus componentes» + «Actualizar» (la recrea) |
- **En vivo:** el servidor, tras un `change` de un documento con `library`, emite a los editores `library:changed { id, docId }` con antirrebote de 1,5 s por librería (como mucho un aviso pendiente por librería); el mensaje no lleva contenido. El editor, si su documento vincula ese `id`, vuelve a pedir el estado (antirrebote 500 ms). El consumidor **nunca** se escribe solo.
- **Reconectar solo** solo con un candidato único; con dos o más, nunca (un `.jav` copiado o importado no puede «secuestrar» el vínculo, ver Seguridad S5).

### D8 · Librerías que usan librerías
Una librería puede usar otra (tiene sus propias páginas de librería). Al usarla, las copias de **su** página de librería que estén en el cierre viajan como parte de ella (con el prefijo del nuevo vínculo, otra capa de prefijo), no como un vínculo nuevo: el consumidor solo depende del origen que eligió. Actualizar lee solo ese origen. Si el origen actualiza su copia de la otra librería, el hash cambia y el consumidor ve «Hay cambios». No hay recorrido transitivo de documentos, así que A→B→A no recursa.

### D9 · Variables, ejes y fuentes que viajan (`core/library/variableMerge.ts`, compartido con pegar)
`mergeVariables(target, source, names, mode, link?)` decide, por cada variable del cierre:
- no existe en el destino → se añade (encajada en los ejes con `mergeKitThemes`/`fitVariable` de `kits.ts`); con vínculo, pasa a `owned`.
- existe y es igual (`sameVariable`, tras encajar) → nada.
- es de `owned` (la trajo esta librería) → se actualiza siempre (propagación).
- existe con otro valor → **conflicto**, según `mode`: `keep` (usar la de este documento, por defecto) · `replace` (reemplazar por la copiada; con vínculo pasa a `owned`) · `rename` (mantener las dos: la copiada se llama `<nombre>-2`, `-3`… libre y válido con `VARIABLE_NAME`; se reescriben sus referencias en lo copiado con `renameVariableRefs`; con vínculo se guarda en `renamed`).
- Ejes: los que faltan se añaden si caben (`MAX_AXES`, `MAX_MODES`); si no, aviso de `mergeKitThemes` y los `theme` de nodos con ese eje se quitan de la copia con aviso `«<nodo>»: el eje «<eje>» no cabe en este documento; se usa su modo predeterminado`.
- Fuentes (solo librerías): las de `doc.fonts` del origen que use el cierre y falten en el destino se copian por su id (`f-<hex>`), dentro de `fontsProblem` (`MAX_FONTS`, bytes); si no caben: aviso `La fuente «<familia>» no cabe en este documento: se usa Inter`. La copia la hace el servidor desde el disco del usuario; nunca viaja a un agente.
- La política de una librería se fija en «Usar» (si hay conflictos, el panel pregunta con el mismo diálogo que pegar) y se guarda en `link.variables`; «Actualizar» la reutiliza sin volver a preguntar.

### D10 · Pegar entre documentos (`core/operations/pastePlan.ts`)
- `copyPayload` (editor) añade al portapapeles, **solo si hay algo que añadir**: `source { docId, name, libraryId? }`, `variables` (las del cierre de lo copiado, ≤ 500), `themes` (sus ejes), `components` (nodos de los componentes que usan las instancias copiadas y no están en lo copiado, cierre ≤ 2000 nodos; más → se omiten) y `libraryRefs` (componente → `{lib, id}` si es copia de librería o si el documento origen es librería). Todo opcional: un portapapeles de versiones anteriores pega como hoy.
- `planPaste(doc, docId, payload, parentId, offset, mode)`:
  - **Mismo documento** (`source.docId === docId`) o sin `source`: devuelve exactamente `pasteOps` de hoy (sin variables), prueba de no regresión.
  - Variables: `mergeVariables` sin vínculo → parche de variables/ejes y `conflicts`.
  - Instancias: si el destino tiene un componente con el mismo id → se queda (dos documentos con el mismo kit comparten ids); si no, si `libraryRefs` apunta a una copia del destino (mismo `lib` e `id` original) → `ref` a esa copia; si no, se **desvinculan** expandiéndolas con los `components` del portapapeles (misma copia que «Desvincular instancia») con aviso `<n> instancias se desvincularon: su componente no está en este documento`; si tampoco están en el portapapeles → error `«<capa>» usa el componente «<nombre>», que no está en este documento ni en lo copiado`.
  - `theme` con eje que no cabe: se quita con aviso (D9).
- Un solo lote «Pegar» con `ops` + `variables` + `themes` por el WS `ops` de siempre (`applyOps` + zod + `applyVariablesPatch`): el servidor vuelve a validar todo; el portapapeles es dato hostil.
- **Diálogo de conflictos** solo si `conflicts.length > 0` y el documento origen es otro (copy en Experiencia). Sin conflictos, pega directo como hoy.

### D11 · Agentes (paridad; tres herramientas MCP nuevas)
| Herramienta | RPC | Permisos |
|---|---|---|
| `jav_list_libraries` `{ library? }` | `listLibraries` | `READ_TOOLS` (también Crítico y plan): librerías de la carpeta (id, nombre, documento, nº de unidades, `duplicate`), si este documento es librería, vínculos con su `LinkStatus`; con `library`, sus unidades (id, nombre, tipo, nº de variantes; ≤ 200). Sin nodos, variables ni fuentes. |
| `jav_library` `{ action, library?, components?, to?, variables? }` | `library` | diseño (`DESIGN_TOOLS`); fuera de grupos (`GROUP_DENIED`); `refuseReadOnly`; `assertGroupDoc`; con zona → rechazo. `action`: `publish`, `unpublish`, `use`, `update`, `reconnect`, `remove`. Devuelve resumen, `added: [{ original, id, name }]` (ids locales para usar en `jav_batch_design`), `updated`, `kept`, `warnings`, `conflicts` (solo nombres). |
| `jav_copy_nodes` `{ from, ids, parent?, page?, variables? }` | `copyNodes` | diseño; también en grupo (va por `batch`: zona, «variables solo nuevas» ⇒ `replace` se rechaza en zona); `refuseReadOnly`. ≤ 20 ids. Sin `variables`, `keep`; la respuesta lista `conflicts` para repetir con `replace`/`rename`. |
- Mismos controles que la persona: todo pasa por `refuseReadOnly`, `assertGroupDoc`, `zoneOf`, firma y presencia; con `JAV_EXPORT_SANDBOX` y sin `JAV_ALLOW_REMOTE`, el MCP manda `noRemote: true` y el RPC rechaza un `use`/`update`/`reconnect`/`copyNodes` cuyo resultado añadiría `src` o valores `http(s):` (`assertNoRemoteUrls` sobre lo nuevo). Ninguna herramienta toca la red.
- `jav_get_state` (aditivo): `libraries: [{ id, name, state, outdated }]` solo si hay vínculos; `library: { id, name }` si el documento es librería; en `components[]`, `library: { id, name }` y `readOnly: true` en las copias; en `pages[]`, `library: id` en las ocultas.
- Guía nueva `jav_get_guidelines("libraries")` y una línea en `OPS_REFERENCE` (texto en T4).

### D12 · Editor
- **Panel Librerías** (`LibrariesPanel.tsx`): sección nueva «Librerías compartidas» entre «Componentes» y «Kits» (`SharedLibraries.tsx`, lógica en `sharedLibrariesModel.ts`). Las copias ya usadas aparecen además en «Componentes» como cualquier componente (se insertan y arrastran igual).
- **Páginas** (`PagesPanel.tsx`): filtra las páginas con `library` (no se ven ni se cuentan).
- **Menú contextual** (`contextMenuModel.ts`): sobre una instancia de una copia, «Ir al componente principal» `aria-disabled` con `data-tip` «Es de la librería «Kit Marca»: edítalo en su documento» y entrada nueva «Abrir librería de origen» (abre el documento origen con `openDocument` si está `ok`/`outdated`/`moved`).
- **Pegar** (`state/actions.ts`): `copyPayload` con extras (D10) y `paste` con `planPaste`; con conflictos abre `PasteConflictDialog` (montado una vez en `App.tsx`).

## Experiencia
1. **Publicar.** En «Kit Marca», panel Librerías → sección «Librerías compartidas» → bloque «Este documento»: «Publica sus componentes para usarlos en otros documentos.» + botón «Publicar como librería». Tras el lote: «Librería publicada · 12 componentes» con acción de texto «Dejar de compartir» (confirma en el mismo botón: primer clic «¿Dejar de compartir?», segundo clic ejecuta; Esc o perder foco cancela).
2. **Usar.** En «App», la sección lista «Disponibles» (otros documentos publicados): fila con nombre «Kit Marca», 11 px `text-muted` «12 componentes», chevron para desplegar sus unidades. Desplegada: filas `h-7` con icono `Component` 12 (o `Boxes` si es conjunto) `text-component`, nombre y botón «Insertar» (texto 11 px `text-accent-soft`). «Insertar» → lote «Usar «Botón» de «Kit Marca»» y, después, «Insertar componente» en el centro de la vista (`insertLibraryItem`); se selecciona la instancia. Si hay variables que chocan, antes sale el diálogo de conflictos (título «Variables con el mismo nombre») y la elección queda para esa librería.
3. **En uso.** «Kit Marca» pasa a «En este documento»: estado «Al día» (`Check` 12 `text-ok`). Sus componentes salen en «Componentes». Arrastrar una copia en el canvas no es posible (bloqueada); intentar editarla por otras vías da el error de D4.
4. **Cambios.** Alguien cambia el botón en «Kit Marca» (otra pestaña o un agente). En «App», en ≤ 2 s la fila muestra «Hay cambios · 1 componente» con punto `bg-accent` 6 px y botón «Actualizar» (`h-7 bg-field`); la pestaña Librerías del panel lleva el mismo punto. «Actualizar» → un lote «Actualizar «Kit Marca»», toast ««Kit Marca» actualizada · 1 componente» con «Deshacer» (`Meta+Z`).
5. **Se movió.** Se renombra `kit-marca.jav` a `marca-2026.jav`: el estado sigue «Al día» (reconexión automática con un único candidato; el `docId` se guarda en la siguiente acción). Si se borra: «No se encuentra «Kit Marca»» en `text-danger` 11 px, con «Reconectar…» (menú `Popover role="menu"` con las librerías disponibles; ninguna → opción `aria-disabled` «No hay otras librerías en la carpeta») y «Quitar» (confirmación en dos clics como «Dejar de compartir»; texto «¿Quitar? Sus 3 componentes quedan en «Componentes de «Kit Marca»»» si hay instancias).
6. **Pegar con conflicto.** Copia una tarjeta en «Kit Marca» (⌘C), ⌘V en «App», donde `$color.primary` vale otra cosa → diálogo. Elige «Mantener las dos» → «Pegar»: un lote «Pegar», la tarjeta usa `$color.primary-2`.
7. **Agente.** `jav_list_libraries` → `jav_library {action:"use", library:"Kit Marca", components:["Botón"]}` → `added[0].id` → `jav_batch_design` inserta `{"type":"instance","ref":"<id>"}`; `jav_copy_nodes {from:"kit-marca", ids:["card"], variables:"rename"}`.

Copy exacto (editor):
- Sección y bloques: «Librerías compartidas» · «Este documento» · «En este documento» · «Disponibles».
- Botones y acciones: «Publicar como librería» · «Dejar de compartir» / «¿Dejar de compartir?» · «Insertar» · «Actualizar» · «Reconectar…» · «Quitar» / «¿Quitar?» · «Abrir librería de origen».
- Notas: «Publica sus componentes para usarlos en otros documentos.» · «Librería publicada · N componentes» (1: «1 componente») · «N componentes» · «Al día» · «Hay cambios · N componentes» · «No se encuentra «X»» · ««X» dejó de compartirse» · «Hay 2 documentos con esta librería: elige cuál» · «Faltan sus componentes» · «Actualizando…» · «No hay librerías en la carpeta. Publica un documento para usar sus componentes en otros.» · «Este documento es una librería: sus componentes se usan desde otros documentos.» (en «Disponibles» no sale él mismo).
- Motivos (`aria-disabled` + `data-tip`): «Sin conexión con Jav» · «Ya está en este documento» (en «Insertar» nunca: inserta otra instancia) · «Máximo 10 librerías por documento» · «Un documento no puede usar su propia librería» · «No hay otras librerías en la carpeta» · «Es de la librería «X»: edítalo en su documento».
- Toasts: ««X» actualizada · N componentes» (+ «Deshacer») · «Usando «Botón» de «X»» · avisos del lote como siempre.
- Diálogo de pegar: título «Variables con el mismo nombre»; descripción «N variables de «Origen» ya existen en este documento con otro valor.» (1: «1 variable…»); lista (máx. 6 filas visibles, resto «y N más») de `$nombre` en `font-mono` + «Aquí» muestra/valor · «Copiada» muestra/valor; `Segmented` vertical (radiogroup) «Qué hacer»: «Usar las de este documento» (por defecto) · «Reemplazar por las copiadas» · «Mantener las dos» con nota 11 px «Las copiadas se renombran: $color.primary-2»; pie «Cancelar» y primario «Pegar».

Teclado: el diálogo atrapa el foco (primer radio), ↑/↓ cambian la opción, Enter = «Pegar», Esc = «Cancelar» (no pega nada). Filas de la sección: chevron con `aria-expanded`; «Insertar» con Enter/Espacio. Sin atajos nuevos.

## Estados
- **Sin librerías en la carpeta y documento no publicado:** bloque «Este documento» con «Publicar como librería» y la nota vacía de «Disponibles».
- **Cargando** (primera petición del estado): 3 filas esqueleto `h-7 bg-field/60 rounded-md`, sin animación (ver Diseño).
- **Error al listar** (servidor): «No se pudo leer la carpeta de documentos.» 11 px `text-danger` + «Reintentar».
- **Documento es librería:** «Este documento es una librería…» + estado publicado; puede además usar otras.
- **Vínculos en cada estado de D7** con su texto y acciones; `outdated` primero en la lista, luego `missing`/`ambiguous`/`unpublished`/`broken`, luego `ok`.
- **Muchas librerías o unidades:** lista con `max-h-[320px] overflow-y-auto` por librería desplegada; nombres `truncate` con `data-tip`; > 200 unidades → nota «Se muestran 200 de N».
- **Tope de 10 vínculos:** «Insertar» de librerías no vinculadas `aria-disabled` con «Máximo 10 librerías por documento».
- **Actualizando:** botón «Actualizar» con `aria-busy` y texto «Actualizando…»; una acción por librería a la vez.
- **Sin conexión:** botones `disabled` con «Sin conexión con Jav».
- **Error de una acción:** toast de error de siempre con el texto del servidor (D4, D3, D5).
- **Diálogo de pegar desbordado:** nombres largos `truncate` con `data-tip`; a 360 px de ventana sin scroll horizontal.
- **Anchos mínimos:** panel Librerías a 240 px sin desbordes (estado, botón y nombre en una fila con `min-w-0`; bajo 260 px el estado pasa a una línea propia con `@container`).
- **Reduced motion:** nada se anima salvo `animate-pop-in` del menú y del diálogo con `motion-reduce:animate-none`.

## Diseño visual y movimiento
- Tokens existentes, sin nuevos: `component` para iconos de unidades, `ok` («Al día»), `accent` (punto de cambios, primario «Pegar»), `danger` (missing), `text-muted` metadatos 11 px, filas `h-7`/`h-8`, `rounded-md`, `border-line`.
- Iconos lucide: `Library` 13 (cabecera de la sección), `Component`/`Boxes` 12, `Check` 12, `RefreshCw` 12 (Actualizar), `Link2Off` 12 (missing/unpublished), `ChevronRight` 11 (desplegar, rota 90° con `transition-transform duration-150 ease-jav-out motion-reduce:transition-none`), `ExternalLink` 12 («Abrir librería de origen»).
- Diálogo: forma de `WebImportDialog` (spec 025): `fixed inset-0 z-50 grid place-items-center bg-black/50 p-4`, caja `w-[min(440px,100%)] rounded-xl border border-line bg-panel shadow-2xl shadow-black/50`, `role="dialog" aria-modal aria-labelledby aria-describedby`, cabecera `h-12 border-b px-4` (13 px 600 + X `size-7` «Cerrar»), cuerpo `p-4 gap-3`, pie `border-t p-3` con «Cancelar» `bg-field` y «Pegar» `bg-accent hover:bg-accent-hi text-white`. Muestras de color `size-4 rounded-sm bg-checker` + color resuelto en el modo predeterminado; valores no color en `font-mono text-[11.5px]`.
- Movimiento (jav-motion): entrada del diálogo y del menú `animate-pop-in` (`origin-top-right` en el menú `align="right"`), salida instantánea; hover `transition-colors duration-150 motion-reduce:transition-none`. **Nada se anima en el canvas** al actualizar: el nodo se repinta. Esqueletos sin pulso (opacidad fija 60 %).

## Técnico

### Contrato de tipos y funciones (firmas exactas; las tareas programan contra esto)
**Publica T1** — tipos de D2 en `src/core/model/types.ts` y:
```ts
// src/core/library/shared.ts (nuevo, puro)
import type { JavDocument, JavNode, JavPage, LibraryLink, Variable } from "../model/types.ts";
import type { OpEntry } from "../operations/batchReport.ts";
export const LIBRARY_ID: RegExp;          // /^lib-[a-z0-9]{10}$/
export const LINK_PREFIX: RegExp;         // /^l[a-z0-9]{4}_$/
export const MAX_LINKS = 10;
export const MAX_USE_UNITS = 20;
export const MAX_UNITS_LISTED = 200;
export const MAX_SYNC_NODES = 5000;
export const MAX_SYNC_IMAGE_CHARS = 16_000_000;
export const MAX_SYNC_VARIABLES = 500;
/** Error con texto para la persona o el agente (español, sin rutas). */
export class LibraryError extends Error {}
export interface LibraryUnit { id: string; name: string; kind: "component" | "set"; page: string; nodes: number; variants?: number }
export interface UnitClosure { roots: JavNode[]; ids: Set<string>; variables: string[]; axes: string[]; fonts: string[]; nodes: number; imageChars: number }
export const ID_FIELDS: readonly string[];
export function isLibraryPage(page: JavPage | undefined): boolean;
export function libraryPages(doc: JavDocument): JavPage[];
/** Página de librería que contiene `nodeId`, o null. */
export function libraryPageOf(doc: JavDocument, nodeId: string): JavPage | null;
export function linkOf(doc: JavDocument, libraryId: string): LibraryLink | null;
/** D1: unidades publicables (componentes sueltos y conjuntos fuera de páginas de librería), en orden. */
export function libraryUnits(doc: JavDocument): LibraryUnit[];
/** Unidad por id o por nombre (sin distinguir mayúsculas ni tildes); null si no hay o es ambiguo. */
export function findUnit(doc: JavDocument, idOrName: string): LibraryUnit | null;
/** D3: cierre de las unidades; lanza LibraryError al pasar un tope. */
export function unitClosure(doc: JavDocument, unitIds: readonly string[]): UnitClosure;
/** `$nombre` usados en `nodes` más alias en cadena dentro de `variables`. */
export function referencedVariables(nodes: readonly JavNode[], variables: Record<string, Variable>): string[];
export function contentHash(text: string): string;            // FNV-1a 64 bits, 16 hex
export function unitHash(doc: JavDocument, unitId: string): string;
/** Copia profunda con `prefix` en todos los ID_FIELDS cuyo id está en `ids`. */
export function prefixIds(node: JavNode, prefix: string, ids: ReadonlySet<string>): JavNode;
/** D4: primer problema del lote con páginas de librería, o null. */
export function libraryLockProblem(before: JavDocument, after: JavDocument, touched: ReadonlyMap<string, number>, entries: readonly OpEntry[]): { opIndex: number; message: string } | null;
/** D2: lo llama repairDocument tras repairComponentModel. */
export function repairLibraries(doc: JavDocument, dropped: string[]): void;
```
**Publica T2:**
```ts
// src/core/library/variableMerge.ts (nuevo, puro)
import type { JavDocument, LibraryLink, ThemeAxis, Variable, VariableConflictMode } from "../model/types.ts";
import type { ThemeAxisInput } from "../model/themes.ts";
export interface VariableConflict { name: string; here: Variable; copied: Variable; renameTo: string }
export interface VariableMerge {
  variables: Record<string, Variable>;          // parche para applyVariablesPatch (sin null)
  themes: Record<string, ThemeAxisInput>;
  conflicts: VariableConflict[];
  /** nombre en el origen → nombre en el destino (solo los renombrados en esta pasada o en `link.renamed`). */
  renamed: Map<string, string>;
  owned: string[];                              // con vínculo: nuevo `owned`
  droppedAxes: string[];
  warnings: string[];
}
export function sameVariable(a: Variable, b: Variable): boolean;
export function mergeVariables(target: JavDocument, source: { variables: Record<string, Variable>; themes: ThemeAxis[] }, names: readonly string[], mode: VariableConflictMode, link?: Pick<LibraryLink, "owned" | "renamed">): VariableMerge;
/** Copia de `value` con cada cadena exacta "$viejo" → "$nuevo". */
export function renameVariableRefs<T>(value: T, map: ReadonlyMap<string, string>): T;

// src/core/library/sync.ts (nuevo, puro)
import type { JavDocument, LibraryInfo, VariableConflictMode } from "../model/types.ts";
import type { VariableConflict } from "./variableMerge.ts";
export interface LibrarySource { docId: string; doc: JavDocument }      // ya validado por DocStore
export type LinkState = "ok" | "outdated" | "moved" | "ambiguous" | "missing" | "unpublished" | "broken";
export interface LinkStatus { id: string; name: string; docId: string; state: LinkState; outdated: { id: string; name: string }[]; removed: { id: string; name: string }[]; units: number }
export interface SyncPlan {
  doc: JavDocument;                 // documento nuevo (clonado), listo para commit
  changed: string[];                // ids para la actividad
  added: { original: string; id: string; name: string }[];
  updated: string[]; kept: string[]; removed: string[];
  conflicts: VariableConflict[];
  warnings: string[];
  summary: string;                  // texto del lote (Experiencia)
}
export function planPublish(doc: JavDocument, info: LibraryInfo | null): JavDocument;
/** Lanza LibraryError (propia librería, tope de vínculos, unidad desconocida, topes de D3). */
export function planUse(consumer: JavDocument, source: LibrarySource, units: readonly string[], opts: { prefix: string; pageId: string; mode?: VariableConflictMode; now: string }): SyncPlan;
export function planUpdate(consumer: JavDocument, source: LibrarySource, libraryId: string, opts: { now: string }): SyncPlan;
export function planRelink(consumer: JavDocument, libraryId: string, source: LibrarySource, opts: { now: string }): SyncPlan;
export function planUnlink(consumer: JavDocument, libraryId: string): SyncPlan;
/** `candidates`: documentos de la carpeta con ese id de librería (los resuelve el servidor). */
export function libraryStatus(consumer: JavDocument, libraryId: string, found: { kind: "one"; source: LibrarySource } | { kind: "many" | "none" | "unpublished" }): LinkStatus;
/** Refs, ciclos, slots, conjuntos y propiedades de lo copiado; lanza LibraryError. */
export function validateSynced(doc: JavDocument): void;

// src/core/operations/pastePlan.ts (nuevo, puro)
import type { ClipboardPayload } from "./edit.ts";
import type { Op } from "./ops.ts";
export const MAX_PASTE_VARIABLES = 500;
export const MAX_PASTE_COMPONENT_NODES = 2000;
export interface ClipboardSource { docId: string; name: string; libraryId?: string }
export interface PastePlan { ops: Op[]; variables?: Record<string, Variable>; themes?: Record<string, ThemeAxisInput>; conflicts: VariableConflict[]; warnings: string[]; detached: number; remapped: number }
/** Campos opcionales nuevos del portapapeles para `nodes` copiados de `doc` (vacío si no hay nada que añadir). */
export function clipboardExtras(doc: JavDocument, docId: string, nodes: readonly JavNode[]): Partial<Pick<ClipboardPayload, "source" | "variables" | "themes" | "components" | "libraryRefs">>;
export function planPaste(doc: JavDocument, docId: string, payload: ClipboardPayload, parentId: string | null, offset: number, mode: VariableConflictMode): PastePlan;

// src/core/operations/edit.ts · ClipboardPayload gana (opcionales, aditivo):
//   source?: ClipboardSource; variables?: Record<string, Variable>; themes?: ThemeAxis[];
//   components?: JavNode[]; libraryRefs?: Record<string, { lib: string; id: string }>;
```
**Publica T3** (servidor):
```ts
// src/server/storage/libraries.ts (nuevo)
export const MAX_LIBRARY_FILE_BYTES = 50 * 1024 * 1024;
export interface LibraryEntry { id: string; docId: string; name: string; units: number; updatedAt: string; duplicate: boolean }
export class LibraryIndex {
  constructor(store: DocStore);
  /** Librerías de la carpeta: solo archivos regulares (lstat, sin enlaces), ≤ tope, `library` válido. */
  list(): Promise<LibraryEntry[]>;
  /** Para un vínculo: `docId` si sigue siendo esa librería; si no, búsqueda por id (uno / varios / ninguno / dejó de compartirse). */
  find(link: { id: string; docId: string }): Promise<{ kind: "one"; source: LibrarySource } | { kind: "many" | "none" | "unpublished" }>;
  /** Hash por unidad con caché por instancia de documento (WeakMap). */
  hashes(doc: JavDocument): Map<string, string>;
}
// src/server/storage/documents.ts · DocInfo gana `library?: { id: string; name: string }`;
//   DocStore gana `fileInfo(id): Promise<{ regular: boolean; size: number } | null>` (lstat, ID_RE).
//   importDocument quita `library` del documento importado (D5/S5).
// src/server/api/libraryRpc.ts (nuevo)
export interface LibraryRpcDeps {
  store: DocStore; index: LibraryIndex;
  docId: (p: Params) => string;
  exclusive: <T>(id: string, fn: () => Promise<T> | T) => Promise<T>;
  batch: (p: Params) => Promise<unknown>;
  zoneOf: (agent: string, docId: string) => Zone | null;
  assertGroupDoc: (agent: string, docId: string) => Promise<void>;
  readOnlyOf: (agent: string) => boolean;
  randomId: (alphabet: string, length: number) => string;   // main.ts: crypto.randomBytes
}
export const LIBRARY_ZONE_MESSAGE: (agent: string) => string;
export function createLibraryRpc(deps: LibraryRpcDeps): { listLibraries(p: Params): Promise<unknown>; library(p: Params): Promise<unknown>; copyNodes(p: Params): Promise<unknown> };
```
`createRpc` la compone (`...createLibraryRpc({...})`) como `createStyleRpc`; `RpcOptions` gana `libraries?: LibraryIndex` y `randomId?` (sin ellos, `createRpc` crea un índice propio y usa `Math.random`, para las pruebas que ya existen).

**Publica T4:** WS del editor (`server/editor/messages.ts`):
- `library:list { ref, library? }` → `library:list { ref, ok, self, available, links, units? }` | `{ ref, ok: false, error }` (solo a ese socket).
- `library:action { ref, action, library?, components?, to?, variables? }` → `library:done { ref, ok, summary, added, updated, kept, warnings, conflicts? }` | `{ ref, ok: false, error, conflicts? }`. Campo a campo, firmado «Tú».
- Difusión `library:changed { id, docId }` (main.ts, antirrebote 1,5 s).

**Publica T5** (editor): `services/net.ts` · `listLibraries(library?: string): Promise<LibrariesReply>`, `libraryAction(input: LibraryActionInput): Promise<LibraryDone>`, `onLibraryChanged(cb: (id: string) => void): () => void`, `sendOpsPatch(ops: Op[], intent: string, patch: { variables?: Record<string, Variable>; themes?: Record<string, ThemeAxisInput> }): void` (T6 la usa para pegar). Tipos de respuesta en `state/libraries.ts` (`LibrariesReply`, `LibraryActionInput`, `LibraryDone`, espejo de lo de T4).

**Publica T5 (también):** `state/pasteConflicts.ts` · `askPasteConflict(input: { source: string; conflicts: VariableConflict[] }): Promise<VariableConflictMode | null>` (null = cancelar) y `PasteConflictDialog` montado una vez en `App.tsx`. Lo usan «Usar» con conflictos (T5) y pegar (T6).

### Núcleo · T1, T2
- T1: tipos, esquema y reparación (D2), `shared.ts` (D1, D3, D4), una línea en `ops.ts` tras las comprobaciones de la 031 (`const lock = libraryLockProblem(source, doc, ctx.marked, ctx.entries); if (lock) throw new JavOpError(lock.opIndex, lock.message);`).
- T2: `variableMerge.ts`, `sync.ts`, `pastePlan.ts`, campos opcionales de `ClipboardPayload` en `edit.ts`. `planPaste` reutiliza `pasteOps` y, para desvincular, la copia desvinculada de `detachOps` sobre un documento temporal con `payload.components` (sin tocar `edit.ts` más que la interfaz).

### Servidor · T3, T4
- T3: `LibraryIndex` (D7, S1–S6), `DocInfo.library` y `fileInfo` en `DocStore`, `importDocument` sin `library`, `libraryRpc.ts` (todas las acciones: `refuseReadOnly` primera línea; `assertGroupDoc`; zona → `LIBRARY_ZONE_MESSAGE` en `library`; lectura del origen **fuera** de la cola del consumidor y plan **dentro** de `exclusive(consumidor)` releyendo el consumidor; `noRemote`; un `store.commit` firmado; `copyNodes` construye el portapapeles con `clipboardExtras` sobre el origen y entra por `deps.batch` con `intent` «Copiar de «<origen>»»), `rpc.ts` (componer + `getState` aditivo de D11, como `slotsEntry`/`variantsState`).
- T4: `mcp.ts` (tres herramientas; `noRemote` si `blockRemote()`), `core/agents/settings.ts` (`READ_TOOLS` + `jav_list_libraries`; `DESIGN_TOOLS` + `jav_library`, `jav_copy_nodes`; `GROUP_DENIED` + `jav_library`), `guidelines.ts` (tema `libraries`, línea de `OPS_REFERENCE`), `skills/jav-design/SKILL.md`, `server/editor/messages.ts` (D11 WS), `main.ts` (índice, `randomId`, difusión con antirrebote), `AGENTS.md`, `.claude/skills/jav-security/SKILL.md` (sección «Librerías compartidas (spec 032)» + fila en la tabla).
- Guía `libraries` (T4, texto):
  ```
  Librerías compartidas
  - Un documento publicado (jav_library {"action":"publish"}) comparte sus componentes y conjuntos de variantes con los demás de la carpeta.
  - jav_list_libraries → librerías, vínculos y su estado (ok, outdated, missing…); con {"library":"…"} sus componentes.
  - Usar: jav_library {"action":"use","library":"Kit Marca","components":["Botón"]} → added[].id son ids locales: insértalos con
    {"op":"insert","node":{"type":"instance","ref":"<id>"}}. Las copias viven en una página oculta y son de solo lectura:
    personaliza con overrides y setInstance en la instancia.
  - Cambios del origen: jav_library {"action":"update","library":"…"} (un commit). Si se movió y hay dudas: "reconnect" con "to".
  - Variables que chocan: "variables": "keep" (por defecto) | "replace" | "rename" (las copiadas pasan a $nombre-2).
  - Copiar capas de otro documento: jav_copy_nodes {"from":"<docId>","ids":["…"],"variables":"rename"}; la respuesta lista los conflictos.
  - En paralelo (grupo) no puedes usar jav_library; sí jav_copy_nodes dentro de tu zona (solo variables nuevas).
  ```
  `OPS_REFERENCE`, tras la línea de variantes: `Librerías: las copias de componentes de una librería están en páginas ocultas (pages[].library) y son de solo lectura; úsalas con instancias (ref) y cámbialas con jav_library. Guía: jav_get_guidelines("libraries").`

### Editor · T5, T6
- T5: `services/net.ts` (mensajes de T4, `sendOpsPatch`, pendientes por `ref` y limpieza al desconectar como `pendingImports`), `state/libraries.ts` (store externo con `useSyncExternalStore`: respuesta, carga, error, acción en curso por librería, antirrebote de `library:changed` 500 ms y refresco al cambiar de documento), `features/libraries/SharedLibraries.tsx` + `sharedLibrariesModel.ts` (filas, orden y textos de D7/Experiencia; puro), `LibrariesPanel.tsx` (monta la sección; punto de cambios en la cabecera de la sección), `features/layers/PagesPanel.tsx` (filtra `library`), `features/canvas/contextMenuModel.ts` (D12).
- T5 además: `state/pasteConflicts.ts`, `features/libraries/PasteConflictDialog.tsx` y `app/App.tsx` (una línea: montar el diálogo).
- T6: `state/actions.ts` (`copyPayload` con `clipboardExtras`; `paste` con `planPaste`, `askPasteConflict` y `sendOpsPatch`; selección de lo pegado como hoy), estados de `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui`, `jav-app-ux`, `jav-motion` (una línea cada una), `TASKS.md` (5.3 marcado con su commit).

### Seguridad (jav-security; revisión obligatoria)
Modelo de amenazas: atacante = un `.jav` hostil en la carpeta (descargado, importado, copiado), una página web que intenta hablar con el servidor, o un agente engañado por contenido de un documento. Controles:
- **S1 · Rutas y path traversal.** Nunca se construye una ruta desde un nombre de librería, un `docId` de un vínculo o un parámetro del cliente sin `ID_RE` (`DocStore.path`); `library`/`to`/`from` se resuelven contra `store.list()` (ids de la carpeta), nunca como ruta. Ningún componente de ruta sale de `LibraryLink` (su `docId` también pasa por `ID_RE` en `LibraryLinkSchema`). Sin lectura fuera de `JAV_DOCS_DIR`: no hay rutas absolutas ni relativas en el modelo.
- **S2 · Enlaces simbólicos y no regulares.** `LibraryIndex` y `copyNodes` solo leen documentos cuyo `fileInfo` es archivo regular (`lstat`, no se sigue el enlace) y ≤ 50 MB **antes** de leerlo; un `x.jav` enlace a `~/.ssh/…` o a otro sitio no se lista ni se lee como librería ni como origen de copia (prueba). (Endurecimiento conocido fuera de alcance: `DocStore.readDocument` de documentos normales sigue con `readFile`; se anota en riesgos.)
- **S3 · Documento librería hostil o enorme.** El origen pasa por `validateDocument`/`repairDocument` de `DocStore` como cualquier documento; el resultado del plan por `validateSynced` (refs, ciclos de componentes, slots, conjuntos y propiedades) y los topes de D3 antes de copiar. Nombres de librería y de unidades son datos: una línea, ≤ 60 en mensajes (`clip`/`oneLine`) y entre «»; nunca instrucciones ni identificadores. Claves con `noReservedKeys`, lecturas con `Object.hasOwn`. `contentHash` es lineal y acotado por los topes.
- **S4 · Ciclos librería→librería.** Imposibles por construcción (D8: una acción lee un solo documento, sin recorrido transitivo); ciclos de componentes dentro de lo copiado los rechaza `validateSynced` (`componentCycles`) y `expandInstance` mantiene su cadena, profundidad 8 y 20 000 nodos.
- **S5 · Suplantación de librería.** Reconectar solo con **un** candidato; `ambiguous` nunca elige; `importDocument` (024/026) quita `library` del documento importado; «Publicar» siempre da id nuevo si el actual lo comparte otro archivo. Un `.jav` copiado a mano con el mismo id produce `ambiguous`, no un secuestro silencioso.
- **S6 · Ids que chocan.** Prefijo libre elegido al vincular; ids copiados ≤ 128; colisión posterior → error explícito, nunca pisar un nodo del consumidor. `libraryRef` solo en raíces de páginas de librería (repair lo quita de otros sitios).
- **S7 · Qué viaja.** Variables y ejes por `applyVariablesPatch` (alias, ciclos, ejes, `isSafe*`); fuentes solo de `doc.fonts` del origen, dentro de `fontsProblem`, copiadas por el servidor y **nunca** en respuestas a agentes ni al editor salvo el documento (como hoy); imágenes solo como las `src` ya validadas del origen (`data:` raster) dentro de `MAX_SYNC_IMAGE_CHARS`; adjuntos: no hay `attachment:` en documentos guardados (se resuelven antes de `applyOps`), y `resolveAttachmentSources` no se aplica a copias. Portapapeles = dato hostil: `planPaste` no confía en él (topes, tipos) y el servidor revalida el lote entero.
- **S8 · Nada de red.** Ninguna acción hace peticiones; `src`/variables `http(s):` del origen se copian como cadenas (el editor las pinta como en el origen) salvo para agentes en sandbox sin `JAV_ALLOW_REMOTE`, donde el RPC rechaza (`noRemote`) con `La librería trae imágenes o valores remotos y este agente no puede añadir URLs remotas`.
- **S9 · DoS por actualización en vivo.** El consumidor nunca se escribe solo; `library:changed` sin contenido, antirrebote 1,5 s por librería y como mucho uno pendiente; el estado se calcula solo cuando lo pide un editor con ese documento abierto, con caché de hashes por instancia de documento; una acción por librería a la vez en el editor y en la cola `exclusive` del consumidor en el servidor. `list()` reutiliza la caché por firma de `DocStore`.
- **S10 · Agentes y permisos.** `jav_list_libraries` en `READ_TOOLS` (solo nombres, ids y recuentos: nada que no dé ya `jav_list_documents` + `getState`); `jav_library` y `jav_copy_nodes` en diseño, nunca en Crítico, plan ni nivel `read`; `jav_library` en `GROUP_DENIED` **y** rechazado en el RPC con zona (`LIBRARY_ZONE_MESSAGE`) y con firma de grupo en otro documento (`assertGroupDoc`); `copyNodes` por `batch` (zona, «variables solo nuevas», solo lectura, firma). `refuseReadOnly` primera línea de `library` y `copyNodes`. WS: parámetros campo a campo y firmado «Tú» (`agent`, `docId`, `chat`, `group` del cliente nunca llegan). Ninguna herramienta lanza procesos ni escribe fuera de `documents/`.
- **S11 · Prompt injection.** Nombres, textos y valores del origen son datos que pueden llegar al contexto de un agente (como cualquier documento); la defensa son los permisos (S10), no las instrucciones.
- Pruebas de seguridad: `tests/server/storage/libraries.test.ts` (enlace simbólico, archivo > tope, `library` inválido, duplicados → `ambiguous`, documento fuera de la carpeta inalcanzable por id), `tests/server/api/libraryRpc.test.ts` (Crítico, zona, grupo en otro documento, `noRemote`, ids con `../`, `__proto__` como acción o librería), `tests/core/library/shared.test.ts` (lock, topes, prefijos), `tests/core/operations/pastePlan.test.ts` (portapapeles hostil).

### Rendimiento
- `libraryUnits`/`unitClosure`: un `walk` del origen; `unitHash` con caché `WeakMap<JavDocument, Map>` en `LibraryIndex`. Estado de un vínculo: O(copias del vínculo) sin tocar el resto del consumidor.
- `libraryLockProblem` en cada lote: O(|marked|) con un mapa nodo→página de librería calculado solo si el documento tiene páginas de librería (atajo: sin `libraries` ni páginas con `library`, coste cero). Prueba: 10 000 nodos < 50 ms.
- Sync: `validateSynced` solo sobre la página de librería y las instancias que la usan; ≤ 5000 nodos por acción. Objetivo < 200 ms para 2000 nodos (prueba con tope holgado de 1 s).
- `planPaste` en el mismo documento: misma salida y coste que `pasteOps` (prueba de igualdad).

### Riesgos
- **Ids iguales entre documentos = mismo componente** al pegar (D10): dos documentos con un componente `card` distinto pegan con el del destino. Es lo que hace hoy con los kits y lo predecible; documentado en la guía.
- **Deshacer por encargo (022) de un agente que usó una librería** restaura nodos pero no `doc.libraries` (no es unidad del punto de control): puede dejar un vínculo sin página o una página sin vínculo → estados `broken`/orphan con acción, nunca un documento inválido. Sin cambios en `revert.ts`.
- **`DocStore.readDocument` sigue enlaces** para documentos normales (fuera de alcance; esta spec no lo empeora y `LibraryIndex` no los sigue). Endurecimiento propuesto para otra spec.
- **Archivos grandes** (`ops.ts`, `rpc.ts`, `net.ts`, `mcp.ts`, `PagesPanel.tsx`, `actions.ts`, `schema.ts`, `ui-shots.ts`): solo cambios aditivos; la lógica en módulos nuevos.
- **Nombre «librería»** ya se usa para el panel de kits («Librerías», `features/libraries/`, `LIBRARY_MIME`): los módulos nuevos usan `shared`/`sync`/`LibraryLink`; la sección dice «Librerías compartidas».

## Tareas
| Id | Rol | Qué | Archivos propios (exclusivos) | Prohibidos | Depende de | Terminado cuando |
|---|---|---|---|---|---|---|
| T1 | ui | Modelo, esquema, reparación, unidades, cierre, ids, hash y bloqueo (D1–D4) | `src/core/model/types.ts`, `src/core/model/schema.ts`, `src/core/library/shared.ts` (nuevo), `src/core/operations/ops.ts` (una llamada), `tests/core/library/shared.test.ts`, `tests/core/model/schema.libraries.test.ts`, `tests/core/operations/ops.libraries.test.ts` | `src/server`, `src/editor`, `edit.ts`, `kits.ts` | — (publica el contrato) | Contrato T1 tal cual; documentos actuales validan y reparan sin cambios; pruebas verdes |
| T2 | ui | Variables que viajan, acciones de librería y pegar entre documentos (D5–D10) | `src/core/library/variableMerge.ts`, `src/core/library/sync.ts`, `src/core/operations/pastePlan.ts` (nuevos), `src/core/operations/edit.ts` (solo campos opcionales de `ClipboardPayload`), `tests/core/library/variableMerge.test.ts`, `tests/core/library/sync.test.ts`, `tests/core/operations/pastePlan.test.ts` | `types.ts`, `schema.ts`, `ops.ts`, `kits.ts` (solo lo importa), `src/server`, `src/editor` | contrato T1 (verifica tras fusionar T1) | Cada acción de D5 y `planPaste` probados con textos exactos; mismo documento = `pasteOps` idéntico |
| T3 | security | Índice de librerías, DocStore, RPC de librerías y `getState` (D7, D11, S1–S10) | `src/server/storage/libraries.ts` (nuevo), `src/server/storage/documents.ts`, `src/server/api/libraryRpc.ts` (nuevo), `src/server/api/rpc.ts`, `tests/server/storage/libraries.test.ts`, `tests/server/storage/documents.library.test.ts`, `tests/server/api/libraryRpc.test.ts` | `mcp.ts`, `messages.ts`, `main.ts`, `src/core`, `src/editor` | T1, T2 | Pruebas de seguridad de S1–S10 verdes; `getState` sin campos nuevos en documentos sin librerías |
| T4 | ui | MCP, permisos, guías, skill pública, WS del editor, difusión, AGENTS y skill de seguridad (D7 en vivo, D11) | `src/server/mcp.ts`, `src/core/agents/settings.ts`, `src/server/api/guidelines.ts`, `skills/jav-design/SKILL.md`, `src/server/editor/messages.ts`, `src/server/main.ts`, `AGENTS.md`, `.claude/skills/jav-security/SKILL.md`, `tests/server/editor/messages.library.test.ts`, `tests/server/api/guidelines.library.test.ts`, `tests/core/agents/settings.library.test.ts` | `rpc.ts`, `libraryRpc.ts`, `documents.ts`, `src/editor`, resto de `src/core` | T3 (nombres de métodos del contrato) | `toolsFor` correcto por rol/nivel/grupo; WS campo a campo «Tú»; `library:changed` con antirrebote; guía `libraries` existe |
| T5 | ux | Panel «Librerías compartidas», estado en vivo, páginas ocultas y menú (D7, D12) | `src/editor/services/net.ts`, `src/editor/state/libraries.ts` (nuevo), `src/editor/features/libraries/SharedLibraries.tsx` (nuevo), `src/editor/features/libraries/sharedLibrariesModel.ts` (nuevo), `src/editor/features/libraries/LibrariesPanel.tsx`, `src/editor/features/layers/PagesPanel.tsx`, `src/editor/features/canvas/contextMenuModel.ts`, `src/editor/state/pasteConflicts.ts` (nuevo), `src/editor/features/libraries/PasteConflictDialog.tsx` (nuevo), `src/editor/app/App.tsx` (una línea), `tests/editor/features/libraries/sharedLibrariesModel.test.ts`, `tests/editor/state/libraries.test.ts`, `tests/editor/state/pasteConflicts.test.ts`, `tests/editor/features/canvas/contextMenu.library.test.ts` | `actions.ts`, archivos de T6, `src/core`, `src/server` | T1, T2 (modelo); mensajes de T4 (contrato) | Publicar, usar + insertar, actualizar, reconectar y quitar: un lote cada uno; estados de D7 con su copy; página oculta en Páginas; diálogo de conflictos con teclado de Experiencia |
| T6 | ux | Pegar entre documentos, estados de `ui-shots`, skills del editor y TASKS (D10) | `src/editor/state/actions.ts`, `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md`, `.claude/skills/jav-motion/SKILL.md`, `TASKS.md`, `tests/editor/state/actions.paste.test.ts` | `net.ts`, `pasteConflicts.ts`, `PasteConflictDialog.tsx` (solo los usa), archivos de T5, `src/core`, `src/server` | T2; T5 (`sendOpsPatch`, `askPasteConflict`); T3–T5 para ejecutar los estados | Pegar mismo documento igual que hoy; otro documento con conflictos → diálogo y un lote; todos los `library-*` pasan sin errores de JS |

**Fase A en paralelo: T1, T2** (T2 programa contra el contrato de T1; T1 se fusiona primero). **Fase B en paralelo: T3, T5** (T5 programa contra los mensajes del contrato de T4). **Fase C en paralelo: T4, T6** (T6 ejecuta `ui-shots` cuando T3–T5 estén fusionados). Archivos compartidos con un único dueño: `types.ts`, `schema.ts`, `ops.ts` (T1) · `edit.ts` (T2) · `documents.ts`, `rpc.ts` (T3) · `mcp.ts`, `settings.ts`, `guidelines.ts`, `messages.ts`, `main.ts`, `AGENTS.md`, `skills/jav-design/SKILL.md`, `jav-security` (T4) · `net.ts`, `LibrariesPanel.tsx`, `PagesPanel.tsx`, `contextMenuModel.ts`, `App.tsx` (T5) · `actions.ts`, `ui-shots.ts`, skills del editor, `TASKS.md` (T6).

### Pruebas (`node:test`, rutas espejo)
- **T1 · `shared.test.ts`:** `libraryUnits` (sueltos y conjuntos, fuera de páginas de librería, orden); `findUnit` por id y nombre (tildes, ambiguo → null); `unitClosure` (ref, intercambio `default`/`preferred`/`propValues`, conjunto entero, alias de variables, ejes, fuentes; cada tope con su texto); `prefixIds` en cada campo de `ID_FIELDS` (fixture 030 + 031) y nada más; `contentHash` estable y `unitHash` cambia con el nodo y con una variable usada, no con una ajena; `libraryLockProblem` (update, delete, move, insert dentro, op de página, `addPage` con `library`; `duplicate` a otra página vale); `repairLibraries`; 10 000 nodos < 50 ms.
- **T1 · `schema.libraries.test.ts`:** `LIBRARY_ID`, `LINK_PREFIX`, vínculos repetidos, > 10 vínculos, `__proto__` en `renamed`, `libraryRef` en overrides rechazado; documento inicial sin cambios.
- **T1 · `ops.libraries.test.ts`:** los textos de D4 desde `applyOps`; instancias de copias editables (override, `setInstance`).
- **T2 · `variableMerge.test.ts`:** las cuatro ramas de D9 con `keep`/`replace`/`rename` (sufijo libre, `VARIABLE_NAME`), `owned` se actualiza siempre, `renamed` persistente, ejes que no caben → `droppedAxes` y aviso, `renameVariableRefs` profundo (pintura en capas, overrides) sin tocar cadenas parecidas (`$color.primaryX`).
- **T2 · `sync.test.ts`:** `planUse` (prefijo, página oculta con nombre, `locked`, `libraryRef` con hash, `added`, propia librería rechazada, tope de 10), `planUpdate` (solo lo cambiado, ids conservados, unidad borrada conservada con aviso, dependencia nueva traída, overrides de instancias del consumidor intactos), `planRelink` (por id original y por nombre+tipo, avisos), `planUnlink` (sin y con instancias), `libraryStatus` en los siete estados, `validateSynced` (ciclo y ref rota rechazados), librería que usa librería (D8) sin recursión; 2000 nodos < 1 s.
- **T2 · `pastePlan.test.ts`:** mismo documento = `pasteOps` (igualdad profunda); sin `source` = hoy; variables nuevas, iguales y en conflicto por modo; instancia con mismo id, remapeada por `libraryRefs`, desvinculada con `components`, error sin ellos; `theme` que no cabe; portapapeles hostil (tipos erróneos, `__proto__`, > 500 variables, componentes > 2000 nodos) no lanza nada que no sea un error con texto.
- **T3 · `libraries.test.ts`, `documents.library.test.ts`, `libraryRpc.test.ts`:** S1–S10 (ver Seguridad); `list` con caché; `find` en sus cuatro resultados; `importDocument` quita `library`; cada acción un commit con su resumen y deshacer; `copyNodes` por `batch` (zona, conflicto en `replace` dentro de zona rechazado); `getState` con `libraries`, `library`, `components[].library/readOnly`, `pages[].library` solo cuando aplica.
- **T4 · `messages.library.test.ts`:** `library:list`/`library:action` campo a campo con firma «Tú» (un `agent`/`docId`/`group` del cliente se ignora), respuesta solo al socket; `library:changed` con antirrebote (reloj falso: 5 cambios en 1 s → 1 aviso). **`settings.library.test.ts`:** `toolsFor` (Crítico/plan/`read` solo `jav_list_libraries`; grupo sin `jav_library`). **`guidelines.library.test.ts`:** tema `libraries` y línea de `OPS_REFERENCE`; descripción de las tres herramientas en `mcp.ts` (lectura como texto).
- **T5 · `sharedLibrariesModel.test.ts`, `libraries.test.ts`, `pasteConflicts.test.ts`, `contextMenu.library.test.ts`:** filas y orden por estado, textos exactos (singular/plural), motivos de bloqueo, antirrebote de `library:changed` y solo si el documento vincula ese id; `askPasteConflict` resuelve con el modo elegido o `null` al cancelar, y una segunda petición con una abierta sustituye a la anterior (la primera resuelve `null`); menú: «Ir al componente principal» bloqueado y «Abrir librería de origen» según estado.
- **T6 · `actions.paste.test.ts`:** sin conflictos no pregunta; cancelar no envía nada; cada modo envía un lote con `ops` + parche; portapapeles antiguo y mismo documento pegan como hoy.

### Estados de `scripts/ui-shots.ts` (T6; documentos sembrados por RPC en una carpeta aislada con prefijo `shot-lib`, registran las `ops`/mensajes del socket y limpian; `--port 4941`)
- `library-panel-empty`: sin librerías: bloque «Este documento» y nota vacía de «Disponibles»; `-narrow` con el panel a 240 px.
- `library-publish`: «Publicar como librería» → un lote, «Librería publicada · N componentes»; `-unshare` con «¿Dejar de compartir?».
- `library-use`: en otro documento, «Kit Marca» desplegado con sus unidades; «Insertar» → lotes «Usar…» + «Insertar componente», instancia seleccionada en el canvas; Páginas sin la página oculta (`-pages`).
- `library-update`: cambio del origen por RPC → en ≤ 2 s «Hay cambios · 1 componente» y punto; «Actualizar» → un lote, canvas repintado (`-after`); ⌘Z (`-undo`).
- `library-moved`: renombrar el archivo del origen → «Al día» sin intervención; borrarlo → «No se encuentra…» con «Reconectar…» abierto (`-missing`); dos copias del origen → «Hay 2 documentos…» (`-ambiguous`).
- `library-locked`: intento de mover una copia por RPC → error con el texto de D4; el canvas no la arrastra.
- `library-paste-conflict`: copiar en el origen y pegar en el consumidor con `$color.primary` distinto → diálogo; `-rename` → lote con `$color.primary-2`; `-narrow` a 360 px.
- `library-agent`: por RPC firmado por un agente: `listLibraries`, `library use`, `batch` con la instancia, `copyNodes` con `rename`; firmado por un Crítico → rechazo; agente de grupo con `library` → rechazo de zona.
- `library-hostile`: un `x.jav` enlace simbólico a un archivo fuera de la carpeta y un `.jav` > 50 MB no aparecen en «Disponibles»; un origen con nombres de 5000 caracteres y `</script>` se pinta recortado y escapado; cero peticiones fuera del servidor propio.

## Criterios de aceptación
- [ ] `npm run typecheck && npm test` limpios, incluido `tests/architecture.test.ts` (módulos nuevos de `core` sin Node/DOM/React).
- [ ] Un documento sin librerías se abre, pinta, pega, exporta y responde a `getState` como antes (pruebas de no regresión de `planPaste`, `getState` y esquema).
- [ ] Publicar, usar, actualizar, reconectar, quitar y dejar de compartir: un lote cada uno, deshacible con un ⌘Z, con el resumen exacto.
- [ ] Las copias son de solo lectura en `applyOps` (textos de D4) y sus instancias siguen siendo editables (overrides, variantes y propiedades de la 031).
- [ ] Un cambio guardado en el origen se ve como «Hay cambios» en el consumidor abierto en ≤ 2 s sin escribir el consumidor; actualizar trae solo lo cambiado y conserva los overrides de las instancias.
- [ ] Renombrar el archivo del origen no rompe el vínculo; borrarlo o duplicarlo da `missing`/`ambiguous` con «Reconectar…»; nunca se reconecta solo con dos candidatos.
- [ ] Pegar entre documentos con variables en conflicto pregunta; cada opción da el resultado de D9 en un lote; pegar en el mismo documento es idéntico a hoy.
- [ ] Un agente hace todo lo anterior por `jav_list_libraries`, `jav_library` y `jav_copy_nodes` con los mismos controles: Crítico y plan solo leen; grupo sin `jav_library` (MCP y RPC) y `copyNodes` dentro de su zona; sandbox sin URLs remotas; nada de red.
- [ ] Pruebas de seguridad de S1–S10 verdes; `library-hostile` sin peticiones externas.
- [ ] Panel a 240 px y diálogo a 360 px sin desbordes (`library-panel-empty-narrow`, `library-paste-conflict-narrow`).
- [ ] Guías (`libraries`, `OPS_REFERENCE`), `skills/jav-design/SKILL.md`, `AGENTS.md`, skills `jav-security`, `jav-app-ui`, `jav-app-ux`, `jav-motion` y `TASKS.md` (5.3 con su commit) actualizados.

## Preguntas abiertas
Ninguna bloqueante. Decididas y reversibles sin migración: sin paso de «Publicar cambios» (D6, `rev` aditivo si hace falta); sin actualización automática; política de variables por librería con `keep` por defecto; pegar desvinculado si el destino no usa la librería; endurecer `DocStore.readDocument` contra enlaces simbólicos en otra spec.
