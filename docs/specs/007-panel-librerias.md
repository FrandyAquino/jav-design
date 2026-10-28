# 007 · Panel de Librerías

## Objetivo
Hoy, para reutilizar un componente o poner un icono hay que pedírselo a un agente o duplicar a mano. El panel Librerías (como Assets de Figma o las librerías de pen.dev) deja explorar componentes del documento, kits e iconos de Lucide y colocarlos en el canvas con un clic o arrastrando.

Fuera de alcance: librerías compartidas entre documentos, publicar componentes, editar componentes desde el panel, iconos que no sean Lucide, cambios en `src/server/**` o en el formato `.jav`, tocar `AgentChat.tsx`/`AgentSettings.tsx`.

## Experiencia
1. La cabecera de la columna izquierda pasa a ser un `role="tablist" aria-label="Panel izquierdo"` con dos pestañas: **Capas** | **Librerías**. Se recuerda la última en `localStorage["jav.leftTab"]` (`"layers"` | `"libraries"`, por defecto `"layers"`). ←/→ cambian de pestaña con el foco en ella. "Capas" queda idéntica (el contador de capas sigue a la derecha, solo en esa pestaña).
2. Librerías: buscador fijo arriba y tres secciones plegables (estado recordado en `localStorage["jav.libraries.open"]`, todas abiertas por defecto):
   - **Componentes** (contador; `title="Componentes de este documento"`). Cabeceras de sección `sticky top-0 z-10 bg-panel`. Tarjetas con miniatura real + nombre (`title` con el nombre completo).
   - **Kits** (contador). Una fila por kit de `KITS`: nombre, descripción (2 líneas, `line-clamp-2`, `title` completa) y botón.
   - **Iconos** (contador de resultados). Rejilla de iconos de Lucide.
3. **Clic, Enter o Espacio** sobre un componente o icono inserta:
   - Componente: `{ type: "instance", ref, name: <nombre del componente> }`. Icono: `{ type: "icon", icon: <kebab>, name: <kebab>, width: 24, height: 24 }`.
   - Destino (`clickTarget`): si hay un solo nodo seleccionado y es un frame → dentro; si es otro tipo de nodo → en su frame padre, justo después de él; si no → raíz. En frame libre o raíz se centra en el centro visible del canvas (si ese punto cae fuera del frame destino, en el centro del frame). En auto layout, al final (o tras el nodo seleccionado).
   - El nodo nuevo queda seleccionado; el foco se queda en el panel (se puede seguir insertando con Enter). Intent de las ops: `"Insertar componente"` / `"Insertar icono"`. ⌘Z lo deshace.
4. **Arrastrar** una tarjeta o icono al canvas: el frame bajo el puntero se resalta (hover del canvas) y, si es auto layout, aparece la línea de inserción existente (`dropLine`). Al soltar (`dropTarget`): frame libre → en el punto, centrado en el puntero; auto layout → hijo en la posición de inserción; fuera de frames → raíz en el punto. Soltar fuera del canvas no hace nada.
5. **Kits:** botón **"Añadir al documento"** → `importKit(kit.id, false)` (solo componentes y variables, sin demo). Si el kit ya está (`kitInDocument`): botón deshabilitado **"En el documento"** con `title="Este kit ya está en el documento"`. Mientras se espera la respuesta: **"Añadiendo…"** deshabilitado; vuelve al estado derivado cuando llega el `doc` (o a "Añadir al documento" si llega `error`, que ya muestra el aviso global).
6. **Buscador:** `placeholder="Buscar en librerías"`, `aria-label="Buscar en librerías"`, icono `Search` 13, botón `X` "Borrar búsqueda" cuando hay texto. Filtra las tres secciones a la vez (`matchesQuery`: sin mayúsculas ni tildes, cada palabra debe aparecer; "arrow right" encuentra `arrow-right`). Esc con texto lo borra; Esc sin texto devuelve el foco al canvas (no cierra nada más). ↓ desde el buscador lleva el foco a la primera opción visible.
7. **Teclado en rejillas** (componentes e iconos): cada sección es `role="listbox"` (`aria-label="Componentes"` / `"Iconos"`, `aria-orientation` omitido) con tabindex itinerante (una parada de Tab por sección). ←/→/↑/↓ navegan en 2D según las columnas reales (leídas de `getComputedStyle(grid).gridTemplateColumns`), Inicio/Fin, Enter/Espacio insertan. Opciones `role="option"` con `aria-label="Insertar «Jav/Button»"` / `"Insertar icono arrow-right"` sin `aria-selected` (no hay selección persistente). Estas teclas hacen `stopPropagation` para no disparar atajos globales.

## Estados
- **Componentes vacío (documento sin `reusable`):** texto 12 `text-muted` "Este documento aún no tiene componentes." + botón secundario **"Añadir el kit Jav"** (`importKit("jav", false)`; si el kit Jav ya está pero no hay componentes, el botón no aparece).
- **Sin documento / sin conexión:** el panel se muestra igual pero los botones de insertar/añadir quedan `disabled` con `title="Sin conexión con Jav"` (no se pierde nada: `sendOps` no envía sin socket).
- **Búsqueda sin resultados en una sección:** la sección muestra "Sin coincidencias" (11, `text-muted`). **Sin resultados en ninguna:** las tres se sustituyen por un bloque centrado "Nada coincide con «{q}»" (13, `text-fg`) + "Prueba con otro nombre o en inglés para iconos." (12, `text-muted`).
- **Iconos cargando:** la lista se carga con `import()` dinámico al abrir la sección por primera vez; mientras, "Cargando iconos…" (11, `text-muted`). Si falla: "No se pudieron cargar los iconos." + botón "Reintentar".
- **Desbordado:** iconos paginados de 96 en 96: botón "Mostrar más ({n} restantes)" al final (se reinicia a 96 al cambiar la búsqueda). Nombres largos con `truncate` + `title`.
- **Ancho mínimo 200 px:** tarjetas de componente en una columna (`grid-cols-[repeat(auto-fill,minmax(96px,1fr))]`: 2 columnas a 240 px de panel, 1 a 200 px); rejilla de iconos sigue con celdas de 32 px; descripción de kit a 2 líneas, botón a ancho completo bajo ella.
- **Reduced motion:** sin cambios visibles (solo el fade de entrada del panel, que se desactiva).

## Diseño visual y movimiento
- Pestañas: copia literal del patrón de `Inspector.tsx` (`flex h-10 items-center gap-1 border-b border-line px-1.5`; botones `h-7 rounded-md px-2.5 text-[12px] font-medium`, activo `bg-panel-hi text-fg`, inactivo `text-muted hover:bg-field hover:text-fg`, `transition-colors duration-150`).
- Buscador: `h-8 rounded-md bg-field text-[12px]` dentro de `px-3 py-2 border-b border-line`.
- Cabecera de sección: botón de ancho completo `h-8 px-3 text-[12px] font-semibold text-fg`, `ChevronRight` 11 que rota 90° (`transition-transform duration-150 ease-jav-out motion-reduce:transition-none`, como en capas), contador `text-[11px] text-muted tabular-nums` a la derecha, `aria-expanded` + `aria-controls`.
- Tarjeta de componente: `rounded-lg border border-line bg-canvas` con área de miniatura `h-[72px]` centrada sobre `bg-white` (los kits traen texto oscuro) y nombre `text-[11px] text-muted truncate px-2 py-1.5`. Hover `hover:border-panel-hi hover:bg-panel-hi/40`; foco `focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-[-2px]` (el anillo global no cubre `role="option"`). Icono `Component` 12 `text-component` junto al nombre.
- Miniatura: `<NodeView node={{ ...componente, x: 0, y: 0 }} parentLayout="root" />` dentro de un contenedor `inert aria-hidden data-jav-thumb` con `pointer-events-none`, escalado con `transform: scale(s)` y `transformOrigin: "top left"`, `s = clamp(min(1, 88/w, 72/h), 0.15, 1)` usando `offsetWidth/offsetHeight` del nodo renderizado (no dependen del transform). El lienzo interno mide `node.width`/`node.height` si son numéricos (si no, 320 × 240) para que los `fill_container` no midan miles de px. Se memoiza por contenido (`JSON.stringify(node)`), no por identidad.
- Celda de icono: `size-8 grid place-items-center rounded-md text-muted hover:bg-field hover:text-fg`, icono 16 (mismo mapa `Lucide` que `NodeView`), `title` con el nombre kebab. Rejilla `grid-cols-[repeat(auto-fill,minmax(32px,1fr))] gap-1 px-3`.
- Kit: nombre 12 `font-medium text-fg`, descripción 11 `text-muted line-clamp-2`; botón `h-7 rounded-md px-2.5 text-[12px] bg-field hover:bg-panel-hi`; deshabilitado `disabled:opacity-40 cursor-not-allowed` con `Check` 12 `text-accent-soft` + "En el documento". Una sola acción primaria (`bg-accent`) en el panel: ninguna; todo es secundario.
- Arrastre: `dataTransfer.effectAllowed = "copy"`, `setDragImage` con la propia tarjeta/celda. Sin animaciones nuevas en el canvas.
- Contenido de la pestaña al cambiar: `animate-fade-in motion-reduce:animate-none`. Nada más se anima.

## Técnico
### Núcleo puro (nuevo `src/core/library.ts`, pruebas en `src/core/library.test.ts`)
Coordenadas "mundo" = unidades del canvas sin zoom (las de `toWorld` en `Canvas.tsx`).
```ts
export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
export interface InsertionTarget {
  parent: string | null;   // null = raíz
  index?: number;          // solo en auto layout (undefined = al final)
  x?: number; y?: number;  // solo en frame libre/raíz, relativos al padre, redondeados
  marker?: Rect;           // línea de inserción en mundo (w=0 u h=0), solo auto layout
}
/** ¿Puede `parentId` recibir una instancia de `ref`? false si no es frame, si está dentro de una instancia (id con "/"), o si crearía un ciclo (parentId está dentro de `ref` o de un componente que `ref` usa transitivamente). */
export function canContain(doc: JavDocument, parentId: string, ref?: string): boolean;
/** Destino al soltar: el frame más profundo de `path` (salida de `idPath`) que `canContain`; si ninguno, raíz. */
export function dropTarget(doc: JavDocument, path: string[], point: Point, size: { w: number; h: number }, rectOf: (id: string) => Rect | null, ref?: string): InsertionTarget;
/** Destino al hacer clic: frame seleccionado → dentro; nodo no frame → su padre, tras él; si no, raíz en `center`. */
export function clickTarget(doc: JavDocument, selection: string[], center: Point, size: { w: number; h: number }, rectOf: (id: string) => Rect | null, ref?: string): InsertionTarget;
/** Búsqueda sin mayúsculas ni tildes; todas las palabras (separadas por espacio, "-", "_" o "/") deben aparecer. Query vacía = true. */
export function matchesQuery(text: string, query: string): boolean;
/** El kit ya está si algún id de `kit.kit` existe en el documento (lo mismo que hace fallar `importKit`). */
export function kitInDocument(doc: JavDocument, kitId: string): boolean;
```
- El índice en auto layout replica `reorderTarget` de `Canvas.tsx`: primer hijo visible cuyo centro (eje `horizontal` → x, `vertical` → y) supera el punto.
- Pruebas mínimas: raíz; frame libre (x/y relativos y centrados); auto layout horizontal y vertical (índice y marker); nodo dentro de instancia descartado; ciclo directo (soltar instancia de C dentro de C) y transitivo (A usa B; instancia de A dentro de B) devuelven el ancestro válido o raíz; `clickTarget` con selección vacía, frame, hijo de auto layout (index = posición + 1) y punto fuera del frame; `matchesQuery` con tildes y "arrow right"; `kitInDocument` con el documento inicial (Jav sí, shadcn no).
- Reutiliza `locate`, `walk`, `components` (`tree.ts`) y `kitById`/`KITS` (`kits/index.ts`). No importa `lucideIcons.gen.ts`.

### Editor
- `src/editor/lib/libraryInsert.ts` (nuevo):
  ```ts
  export const LIBRARY_MIME = "application/x-jav-library";
  export type LibraryItem = { kind: "component"; ref: string; name: string } | { kind: "icon"; icon: string };
  export function setLibraryDrag(e: React.DragEvent, item: LibraryItem): void; // setData(LIBRARY_MIME, JSON) + effectAllowed "copy"
  export function readLibraryDrag(e: React.DragEvent): LibraryItem | null;     // valida la forma (kind, strings ≤ 200)
  export function insertLibraryItem(item: LibraryItem, at?: { clientX: number; clientY: number }): void;
  ```
  `insertLibraryItem`: tamaño = `nodeEl(ref)` medido / `camera.zoom` (respaldo 120×48; iconos 24×24); viewport = `worldEl()!.parentElement`; con `at` usa `idPath(document.elementFromPoint(...))` + `dropTarget`, sin `at` usa el centro del viewport + `clickTarget`. `rectOf` desde `getBoundingClientRect` convertido a mundo. Id con `newId(collectIds(doc))`; un solo `sendOps([{ op: "insert", parent, index, node }], intent)`; `setSelection([id])`. Errores con `showError` (patrón `attempt` de `actions.ts`).
- `Canvas.tsx`: en `onDragOver`, si `types` incluye `LIBRARY_MIME` → `preventDefault`, `dropEffect = "copy"`, calcula `dropTarget` con un tamaño provisional (24×24; `getData` no está disponible en dragover) solo para `setHover(parent)` y `setDropLine(marker en pantalla)`; `onDragLeave` (saliendo del viewport) y `onDrop` limpian ambos. `onDrop` con `readLibraryDrag` → `insertLibraryItem(item, { clientX, clientY })`; el camino actual de imágenes (`insertImages`) se mantiene intacto.
- `LayersPanel.tsx`: el contenido actual del árbol pasa a renderizarse solo con la pestaña Capas (el árbol, `useTreeFocus` y `ResizeHandle` no cambian; el `ResizeHandle` y el ancho siguen en el `aside` común). Librerías renderiza `<LibrariesPanel />`.
- Miniaturas: `NodeView` emite `data-jav-id`; las consultas del canvas ya se limitan a `[data-jav-world]` (`nodeEl`, `screenshot.ts`), así que las miniaturas no interfieren. No usar `document.querySelector('[data-jav-id…]')` sin acotar en código nuevo.
- Iconos: `LUCIDE_ICONS` se carga con `import("../../../core/lucideIcons.gen.ts")` para no engordar el bundle inicial (40 KB; `icons.ts` pide que el editor no lo importe estáticamente).
- Sin cambios en `store.ts`, `net.ts`, `styles.css`, `src/server/**`.

### Seguridad y rendimiento
- Sin mensajes WS ni endpoints nuevos; todo va por `sendOps` → `applyOps` (zod). El `LIBRARY_MIME` puede venir de otra pestaña/ventana: `readLibraryDrag` valida forma y longitud, y el resultado pasa igualmente por zod (`isSafeIdent` en `ref`, iconos con `iconKey`).
- Rendimiento: como mucho 96 iconos montados por página; miniaturas memoizadas por nodo (se re-renderizan solo si cambia ese componente o el doc); el filtrado de iconos con `useMemo` sobre `[lista, query]`.

## Tareas
| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ux | Núcleo puro `library.ts` con las firmas de arriba + pruebas; estados de capturas `libraries` (pestaña Librerías con el documento inicial), `libraries-icons` (búsqueda "arrow", sección Iconos visible), `libraries-narrow` (panel a 200 px, restaurado después), `libraries-noresults` (búsqueda "zzzz"); añadidos al final de `STATES` y dejando la pestaña en Capas al terminar | `src/core/library.ts`, `src/core/library.test.ts`, `scripts/ui-shots.ts` | — |
| T2 | ui | Pestañas en la columna izquierda + `LibrariesPanel` (buscador, secciones plegables, componentes con miniatura y teclado 2D, kits, estados vacíos/sin resultados, fade de pestaña) | `src/editor/components/LayersPanel.tsx`, `src/editor/components/libraries/LibrariesPanel.tsx`, `src/editor/components/libraries/ComponentGrid.tsx`, `src/editor/components/libraries/KitList.tsx` | — (usa contratos de T1, T3, T4) |
| T3 | ui | `IconGrid`: carga diferida, filtrado, paginación de 96, rejilla con teclado 2D, clic/arrastre. Contrato: `export function IconGrid(props: { query: string; onCount: (n: number \| null) => void }): JSX.Element` (`null` mientras carga) | `src/editor/components/libraries/IconGrid.tsx` | — (usa contratos de T1, T4) |
| T4 | ux | `libraryInsert.ts` (insertar por clic y por soltar, validación del payload) + integración de dragover/drop en el canvas con hover y línea de inserción | `src/editor/lib/libraryInsert.ts`, `src/editor/components/Canvas.tsx` | — (usa contrato de T1) |

Fase A en paralelo: T1, T2, T3, T4. Los contratos (firmas de `library.ts`, `libraryInsert.ts` e `IconGrid`) están fijados aquí: cada tarea programa contra ellos sin esperar; `typecheck`/`build` completos se validan al integrar. La navegación 2D por teclado se duplica a propósito en `ComponentGrid` e `IconGrid` (≈ 20 líneas) para no compartir archivo.

## Criterios de aceptación
- [ ] `npm run typecheck`, `npm test` (incluye `src/core/library.test.ts`) y `npm run build` limpios.
- [ ] `npx tsx scripts/ui-shots.ts --states design,libraries,libraries-icons,libraries-narrow,libraries-noresults` sin errores de JS; `design` sigue mostrando Capas igual que antes.
- [ ] Captura `libraries`: tres secciones; las miniaturas de Jav/Button, Jav/Badge, Jav/StatCard y Encabezado se reconocen; Jav Kit "En el documento" deshabilitado y shadcn/ui "Añadir al documento".
- [ ] Captura `libraries-narrow`: a 200 px nada se corta ni desborda; tarjetas en una columna.
- [ ] Clic en un componente con `jav-dashboard` seleccionado inserta una instancia dentro, la selecciona y ⌘Z la quita. Arrastrar un icono a `Contenido` (auto layout) lo inserta en la posición de la línea.
- [ ] Soltar una instancia de un componente dentro de sí mismo no crea un ciclo (va al ancestro válido o a la raíz).
- [ ] Solo con teclado: Tab a la pestaña, → a Librerías, Tab al buscador, ↓ a la primera tarjeta, flechas, Enter inserta; foco visible en todo momento.
- [ ] La pestaña elegida se recuerda tras recargar.

## Preguntas abiertas
Ninguna bloquea. Decisiones tomadas que el usuario puede revertir:
1. "Añadir al documento" importa el kit **sin** su demo (`includeDemo=false`). ¿Debería traer también la pantalla de ejemplo?
2. Iconos paginados (96 + "Mostrar más") en vez de virtualización: más simple y accesible; si se quiere scroll infinito, es un cambio local a `IconGrid.tsx`.
3. Los componentes de kits aún no añadidos no se pueden arrastrar directamente (primero "Añadir al documento"). ¿Se quiere en el futuro "arrastrar desde el kit" (importa el kit e inserta la instancia en un paso)?
