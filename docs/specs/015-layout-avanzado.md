# 015 · Layout avanzado

Pedido: TASKS.md · Sprint 1 · 1.6 (`core` `editor` `export`): posición absoluta dentro de un auto layout, `justify: space-around` y `align: baseline`, mín./máx. de ancho y alto, constraints al redimensionar el padre en frames libres, y el bug del export React (frame libre dentro de otro libre con `absolute` y `relative` a la vez).

Estado de partida (código leído el 2026-10-30 en la rama `sprint1-layout`, sobre `00c2fa9`; spec 014 hecha en `2ab5335`):
- Modelo (`core/model/types.ts`, `schema.ts · propsShape`): `Layout = "none" | "horizontal" | "vertical"`, `Align = start|center|end|stretch`, `Justify = start|center|end|between`, `width/height: Size` (`number ≥ 0 | "fill" | "hug"`, sin variables). `x/y` solo cuentan si el padre es la raíz o un frame `layout: "none"`; en auto layout se guardan pero se ignoran. `repairDocument` limpia props inválidas con `propsShape` (las props nuevas quedan cubiertas solas).
- Render (`core/render/style.ts · nodeStyle`, lo comparten canvas y export HTML): `absolute = parentLayout ∈ {root, none}` → `position:absolute; left; top`; si no, `position:relative; flex-shrink:0`. Todo frame queda posicionado (bloque contenedor de sus hijos absolutos). `fill` depende del padre: `flex:1 1 0px; min-width:0` en el eje principal, `align-self:stretch` en el cruzado, `100%` en libre. Mapas `ALIGN` y `JUSTIFY`. Rotación con `transform` (spec 013). Instantánea byte a byte en `tests/fixtures/render/legacy-styles.json` (`style.test.ts`, `schema.test.ts`, `export.test.ts`).
- Export React (`core/export/exportReact.ts`): `Builder.box(node, ctx)` pone `absolute left-[…] top-[…]` si `ctx ∈ {root, none}`, `shrink-0` en flex, `relative` en `standalone`; `Builder.intrinsic(node)` pone **siempre** `relative` a un frame `layout: "none"` → **bug**: un frame libre dentro de un libre (o de la raíz) lleva `absolute … relative` en el mismo `className`; en Tailwind v4 gana `relative` y la caja se desplaza respecto al HTML. Lo mismo pasa en la llamada a un componente cuya raíz es libre colocada en un padre libre (`componentSource` mete `relative` en la raíz y la llamada pasa `absolute`). Instantánea `tests/fixtures/export/legacy-exports.json` (`tsx:f1` tiene un frame libre dentro de un flex: `shrink-0 w-[100px] h-[100px] relative bg-…`; ese caso no tiene el bug y no debe cambiar).
- Instancias: `core/render/resolve.ts · INSTANCE_PROPS` (props de la instancia que pisan la raíz del componente); `exportReact · INSTANCE_ROOT_PROPS` (si la instancia trae alguna, no es una llamada `<Comp />`); la llamada usa `sized = { ...comp, x, y, width, height }` de la instancia.
- «¿Es libre?» se decide en varios sitios con `parentLayoutOf(parent) ∈ {root, none}`: `editor/lib/doc.ts · isAbsolute` (lo usan Canvas mover, `actions.ts` nudge, Overlay/`visibleHandles`, `transformDrag.startResize`, `groupDrag.startGroupResize`, Inspector X/Y), `core/operations/edit.ts` (`alignBlocker`, `groupOps`, `ungroupOps`), `core/operations/flip.ts · targetOf`, `core/library/catalog.ts · placeIn` (comentario: «en auto layout todos los hijos están en flujo»), `Canvas.reorderTarget`.
- Redimensionado (spec 014): `core/model/transform.ts · resizeBox(start, t, handle, delta, { absolute, keepRatio, fromCenter })` (mínimo 1 px, enteros). `transformDrag.resizePatch` y `groupDrag.groupPatchesFor`/`transformPreview` devuelven `patches: Record<id, props>`; `Canvas.onPointerUp` convierte **todos** los patches en un lote «Redimensionar» (añadir patches de hijos no toca `Canvas`). Los hijos de un frame redimensionado no se mueven (spec 014 · fuera de alcance → esta spec).
- Inspector: `Inspector.tsx` (236 l.) · «Posición y tamaño» (X/Y si `isAbsolute`, `SizeInput` W/H con `updateNode`, `TransformRow`); `AutoLayoutSection.tsx` (79 l.) con `SelectInput` «Alinear: …» / «Justif.: …»; `AlignRow.tsx` (alinear/distribuir, usa `alignBlocker`). Primitivas en `ui/fields.tsx`: `Section`, `Grid`, `NumberInput`, `SizeInput`, `SelectInput`, `Segmented`, `Switch`.
- Escala (spec 014 · `core/operations/scale.ts`): escala tamaños, radios, bordes…; no conoce min/max.
- Agentes: `server/api/guidelines.ts` (props comunes y tema `layout`: «x/y solo cuentan en la raíz o dentro de frames con layout "none"»), `server/mcp.ts` (descripción de `jav_batch_design`), `skills/jav-design/SKILL.md` (misma regla).
- `scripts/ui-shots.ts` (4831 l.) con utilidades de 013/014: `seedRot`, `handleDrag`, `handlesOf`, `fxNode`, `takeOps`, `reset14`, `canvasTransitions`, `zoomOf`.

No se ejecutó `ui-shots` para esta spec (escribe en `.factory/`, fuera del alcance de este agente); rutas y DOM tomados del código.

## Objetivo
Que los layouts se comporten como en Figma: sacar un hijo del flujo de un auto layout y colocarlo con X/Y (insignias, botones flotantes, decoraciones); dos repartos nuevos (`justify: "around"`, `align: "baseline"`); límites de tamaño (mín./máx. de ancho y alto), sobre todo para hijos `fill`/`hug`; y restricciones (constraints) que deciden qué hacen los hijos de un frame cuando lo redimensionas en el editor. Además, el export React de frames libres anidados sale igual que el HTML.

Fuera de alcance: constraints en la exportación (el HTML/React siguen con `left/top/width/height` en px; las constraints son de edición, como el redimensionado de Figma); constraints dentro de instancias (redimensionar una instancia no recoloca su contenido interno, como hoy); que `applyOps`/MCP apliquen constraints al cambiar `width`/`height` (los agentes escriben las posiciones que quieren); `justify: "evenly"`; constraints dibujadas en el canvas; indicador de «absoluta» en el panel Capas; agrupar/desagrupar hijos absolutos con reglas propias (`groupOps`/`ungroupOps` sin cambios); variables (`$…`) en mín./máx.

## Decisiones (tomadas; el usuario pidió no parar a preguntar)

### D1 · Props nuevas (modelo y esquema)
```ts
// types.ts
export type Align = "start" | "center" | "end" | "stretch" | "baseline";
export type Justify = "start" | "center" | "end" | "between" | "around";
export type ConstraintX = "left" | "right" | "center" | "stretch" | "scale";
export type ConstraintY = "top" | "bottom" | "center" | "stretch" | "scale";
// NodeProps
/** Fuera del flujo del auto layout del padre: se coloca con x/y como en un frame libre. Solo cuenta si el padre tiene auto layout. Ausente = en el flujo. */
absolute?: boolean;
/** Qué hace la capa al redimensionar su frame desde el editor. Solo cuenta si es libre (padre frame sin layout, o `absolute`). Ausente = "left" / "top". */
constraintX?: ConstraintX;
constraintY?: ConstraintY;
/** Límites de tamaño en px (número ≥ 0). Ausente = sin límite. */
minWidth?: number; maxWidth?: number; minHeight?: number; maxHeight?: number;
```
- `propsShape`: `absolute: z.boolean()`, `constraintX: z.enum([...])`, `constraintY: z.enum([...])`, `minWidth/maxWidth/minHeight/maxHeight: z.number().nonnegative()`; `align` y `justify` amplían el enum. Todo opcional, `null` borra (como el resto). Valen en `overrides` (mismo `propsShape`).
- Forma canónica: `absolute: false`, `constraintX: "left"`, `constraintY: "top"` se escriben como `null` desde el editor (no se guardan). Los agentes pueden mandarlos; son equivalentes.
- `min > max` es válido en el modelo (gana el mínimo, como en CSS). El Inspector lo evita (D5).
- Documentos existentes: no traen ninguna de estas props → CSS, HTML y TSX byte a byte iguales (instantáneas actuales sin regenerar), con la única excepción deliberada del bug de D4.

### D2 · «Libre» en un solo sitio (`core/model/layout.ts`, nuevo)
```ts
/** ¿Se coloca con x/y? Raíz, hijo de frame sin layout, o `absolute` dentro de un auto layout. */
export function isFreeChild(node: JavNode, parent: JavNode | null): boolean;
/** Contexto de layout efectivo para pintar el nodo: un hijo `absolute` de un auto layout se pinta como en un frame libre ("none"). */
export function effectiveParentLayout(node: JavNode, parentLayout: ParentLayout): ParentLayout;
/** Hijos que siguen constraints al cambiar el tamaño de `frame`: todos si no tiene layout; si tiene, solo los `absolute`. */
export function freeChildren(frame: JavNode): JavNode[];
/** Recorta un tamaño a [minX, maxX] del nodo (gana el mínimo si min > max). */
export function clampSize(node: Pick<NodeProps, "minWidth" | "maxWidth" | "minHeight" | "maxHeight">, axis: "width" | "height", v: number): number;
export function sizeLimits(node): { minW?: number; maxW?: number; minH?: number; maxH?: number };
export const CONSTRAINTS_X: readonly ConstraintX[]; export const CONSTRAINTS_Y: readonly ConstraintY[];
```
Todos los sitios del «Estado de partida» pasan a usar `isFreeChild` (o `effectiveParentLayout`): `isAbsolute`, `alignBlocker`/`alignTargets` (se pueden alinear hijos absolutos de un mismo auto layout; si alguno está en el flujo, el aviso de siempre), `flip.ts · targetOf` (hermanos absolutos reflejan su posición como en un frame libre), `catalog.ts · placeIn` y `Canvas.reorderTarget` (saltan los hijos absolutos al calcular el índice y la línea de inserción; se borra el comentario «no existen hijos absolutos»). `groupOps`/`ungroupOps` sin cambios.

### D3 · Render (`nodeStyle`, canvas y HTML)
- `const ctx = effectiveParentLayout(node, parentLayout)` y todo `nodeStyle` usa `ctx` en vez de `parentLayout`: un hijo `absolute` de un auto layout sale `position:absolute; left; top` (sin `flex-shrink`), y `fill` = `100%` (como en un frame libre). El padre ya está posicionado (relative/absolute), así que es su bloque contenedor; la pila (orden de pintado) sigue el orden de los hijos, como hoy.
- Un auto layout `hug` cuyos hijos son todos absolutos mide solo su padding (CSS); es lo esperado (Figma igual).
- `ALIGN.baseline = "baseline"`, `JUSTIFY.around = "space-around"`. En un auto layout vertical, `baseline` lo resuelve el navegador como `start` (CSS); el Inspector no lo ofrece en vertical (D5).
- Límites: si el nodo trae `minWidth` → `minWidth: px(v)` (se escribe **después** del `minWidth: 0` de `fill`, así lo pisa), `maxWidth`, `minHeight`, `maxHeight`. Solo si existen (CSS de siempre sin ellos).
- Texto `width: "hug"` con `maxWidth`: `whiteSpace: "pre-wrap"` en vez de `"pre"` (crece hasta el máximo y luego salta de línea, como Figma). Sin `maxWidth`, igual que hoy.
- Instancias: `resolve.ts · INSTANCE_PROPS` gana `absolute`, `constraintX`, `constraintY`, `minWidth`, `maxWidth`, `minHeight`, `maxHeight`. Además `expandInstance` **no hereda** de la raíz del componente `absolute`, `constraintX` ni `constraintY` (describen su sitio en *su* padre, no el de la instancia): se borran de la raíz clonada antes de aplicar las de la instancia. Mín./máx. sí se heredan (son del componente).

### D4 · Export React
- **Bug**: `Builder.intrinsic(node, positioned)` recibe si `box` ya dio `absolute`; con `positioned` no pone `relative`. En `Generator.node`: `const box = this.b.box(node, ctx); [...box, ...this.b.intrinsic(node, box.includes("absolute")), …]`. Orden de clases idéntico al de hoy en los casos sin bug (`tsx:f1` no cambia).
- Componentes: `componentSource` construye la raíz con `intrinsic(comp, true)` (sin `relative`); la llamada (`node()` rama de instancia) añade `relative` al final de su `box` si no lleva `absolute` ni `relative` **y** la raíz del componente lo necesita (frame `layout: "none"`, capas de relleno — la regla actual —, o algún hijo `absolute`). `defaults` (`box(comp, "standalone")`) ya trae `relative`. Cambio de salida solo en documentos con componentes de raíz libre (antes estaban mal en padres libres).
- Hijo `absolute` en flex: `box(node, ctx)` usa `effectiveParentLayout` → `absolute left-[…] top-[…]` y `fill` → `w-full`/`h-full`; sin `shrink-0`.
- Auto layout con algún hijo `absolute` (directo): `intrinsic` añade `relative` antes de `flex` si no está `positioned` (sin hijos absolutos, nada cambia).
- `justify: "around"` → `justify-around`; `align: "baseline"` → `items-baseline` (salen solas con el código actual al ampliar el enum; prueba que lo fije).
- Límites en `box` (tras `w-…`/`h-…`): `min-w-[Npx]`, `max-w-[Npx]`, `min-h-[Npx]`, `max-h-[Npx]`; con `fill` en el eje principal, `min-w-0` se sustituye por `min-w-[Npx]` si hay `minWidth`. Texto `hug` con `maxWidth`: `whitespace-pre-wrap`.
- Llamada a componente: `sized` gana `absolute: node.absolute` (nunca el del componente) y cada límite `node.minWidth ?? comp.minWidth` (ídem `maxWidth`, `minHeight`, `maxHeight`). `INSTANCE_ROOT_PROPS` no cambia (son props de caja, se resuelven en la llamada).
- La raíz exportada (`standalone`) ignora `absolute` (ya ignora x/y).

### D5 · Inspector
- **Posición absoluta** (en «Posición y tamaño», encima de X/Y): `Switch` «Posición absoluta», `tip` «Fuera del flujo del auto layout: se coloca con X e Y y no empuja a las demás capas». Visible solo si el padre es un frame con auto layout y la capa no es interna de una instancia.
  - Activar: un lote «Posición absoluta» con `{ absolute: true, x, y }` donde `x/y` = `offsetLeft/offsetTop` del elemento (caja sin girar dentro del padre, redondeado): la capa no salta; sus hermanas se recolocan.
  - Desactivar: `{ absolute: null, x: null, y: null }` (vuelve al flujo en su posición de la lista).
  - Con `absolute`, aparecen X/Y (porque `isAbsolute` pasa a true) y la sección «Restricciones».
- **Mín./máx.** (fila `SizeLimitsRow` bajo W/H): si el nodo no tiene ninguno, un botón de texto «+ Mín./máx.» (`text-[11px] text-accent-soft`, `aria-expanded`); al pulsarlo o si ya hay alguno, una `Grid` 2×2 de `NumberInput`: «Mín. W», «Máx. W», «Mín. H», «Máx. H», placeholder «—», `title` «Vacío = sin límite». Commit con `limitsPatch(node, key, value)` (puro): vacío → `null`; negativo o no numérico → no envía; `$var` → no envía (no se admiten); si el mínimo nuevo supera al máximo, el máximo pasa a valer el mínimo en el mismo `update` (y al revés). Visible para cualquier capa salvo internas de instancia (allí también valen como override: se muestran igual; `updateNode` ya escribe override).
- **Restricciones** (sección nueva `ConstraintsSection`, tras «Posición y tamaño»): visible si la capa es libre **y** su padre es un frame (no en la raíz de la página) y no es interna de una instancia. `title` de sección «Restricciones». Dos `SelectInput` en una `Grid`:
  - «Horizontal»: «Izquierda», «Derecha», «Izquierda y derecha», «Centro», «Escalar».
  - «Vertical»: «Arriba», «Abajo», «Arriba y abajo», «Centro», «Escalar».
  - Debajo, `text-[11px] text-muted`: «Al redimensionar el frame en el editor.» (las constraints no se exportan).
  - Elegir el valor por defecto escribe `null`.
- **W/H del Inspector con constraints**: si el nodo es un frame con hijos libres y el valor nuevo es un número, el commit pasa por `commitSize(id, axis, value)` (`state/constraintActions.ts`): mide el tamaño actual, calcula `constraintPatches` y envía un lote «Redimensionar» con el `update` del frame y de los hijos. En los demás casos, `updateNode` como hoy. El número se recorta con `clampSize` (D7) antes de enviar.
- **Auto layout**: `SelectInput` «Justificar» añade «Justif.: alrededor» (tras «separar»); «Alinear» añade «Alinear: línea base» solo con `layout: "horizontal"` (en vertical solo aparece si el valor actual ya es `baseline`, para que el disparador muestre su texto). Opciones en `autoLayoutOptions.ts` (puro).

### D6 · Constraints (`core/model/constraints.ts`, nuevo, puro)
```ts
export interface Size2 { w: number; h: number }
/** Caja sin girar del hijo antes → después, sin redondear. Un eje con tamaño no numérico no cambia de tamaño. */
export function constrainBox(box: Box, cx: ConstraintX, cy: ConstraintY, from: Size2, to: Size2, sized: { w: boolean; h: boolean }): Box;
/**
 * Patches de los descendientes de `frameId` cuando su caja pasa de `from` a `to` (frame excluido). Recursivo: un
 * hijo frame que cambia de tamaño propaga a sus hijos libres. `sizeOf(id)` = tamaño medido (offsetWidth/Height);
 * si da null se usan width/height numéricos y, si no los hay, el hijo se salta.
 */
export function constraintPatches(doc: JavDocument, frameId: string, from: Size2, to: Size2, sizeOf: (id: string) => Size2 | null): Record<string, Partial<NodeProps>>;
```
Reglas por eje (horizontal; vertical igual con top/bottom), `P = from.w`, `P' = to.w`, `Δ = P' − P`, hijo `x`, `w`:
| Constraint | `x'` | `w'` |
|---|---|---|
| `left` (por defecto) | `x` | `w` |
| `right` | `x + Δ` | `w` |
| `center` | `x + Δ/2` | `w` |
| `stretch` | `x` | `w + Δ` (mantiene el margen derecho) |
| `scale` | `x · P'/P` | `w · P'/P` (con `P = 0`, como `left`) |
- Solo se escribe el tamaño si ese eje del hijo es un número (`hug`/`fill` se conservan: `stretch` se comporta como `left` y `scale` solo escala `x`). El tamaño resultante se recorta con `clampSize` del hijo (con el recorte, `stretch` mantiene el borde izquierdo) y nunca baja de 1.
- Hijos girados: se usa la caja sin girar (`x/y/width/height`): `right`/`center` mantienen la distancia del centro al borde, así que su posición visual es exacta; `scale` escala la caja sin girar (aproximado, como Figma).
- Redondeo: 2 decimales (`center` puede dar .5). Las cuentas parten **siempre del estado del inicio del arrastre** (no se acumulan entre movimientos: sin deriva).
- Solo salen las claves que cambian (`x` si cambia, `width` si cambia…). Hijos bloqueados u ocultos también siguen las constraints (son contenido del frame); instancias hijas sí (su `width/height/x/y`), pero no su contenido interno.
- Recursión: un hijo `frame` cuyo tamaño cambia (stretch/scale) aplica `constraintPatches` a sus propios hijos libres con su `from/to`; auto layouts recolocan su flujo solos y solo propagan a sus `absolute`.
- **Dónde se aplica**: arrastre de redimensionado de una capa (D7), redimensionado múltiple (cada capa frame de la selección), W/H del Inspector (D5). **No** en: Escala (escala el contenido), `applyOps`/MCP, alinear/distribuir, voltear, auto layout `hug` que cambia de tamaño por su contenido, redimensionar una instancia (su contenido es del componente).

### D7 · Canvas: arrastres con constraints y límites
- `resizeBox` gana `opts.limits?: { minW?, maxW?, minH?, maxH? }` (en `transform.ts`): el tamaño se recorta **antes** de calcular la posición del ancla, así el borde opuesto no se mueve al chocar con un límite. Sin `limits`, salida idéntica (pruebas de 013/014 sin tocar). Con Mayús, el recorte puede romper la proporción (se acepta, Figma igual).
- `startResize` guarda `limits` (`sizeLimits(node)`) y, si el nodo es un frame con hijos libres, un contexto de constraints: `{ from: {w, h} (offset), sizes: Record<id, Size2> }` medido una vez al empezar (`measureSubtree(id)` de `lib/dom.ts`). `resizePatch` devuelve el patch del nodo + `constraintPatches(doc0, id, from, to, sizes)` con `to` = tamaño del patch (o el de inicio en el eje no tocado). `doc0` = documento al empezar.
- `groupPatchesFor`: cada capa frame con hijos libres añade sus patches de constraints igual (contexto medido en `startGroupResize`); `width/height` de cada capa con `clampSize` (sin corrección de ancla; el centro manda, aproximado).
- `transformPreview` ya devuelve `patches` por id y `Canvas.onPointerUp` los envía en un lote: **Canvas no cambia** para esto. Sí cambia `Canvas.reorderTarget` (salta hijos `absolute`, D2): un hunk.
- Escala (`scale.ts`): `minWidth/maxWidth/minHeight/maxHeight` × f como los tamaños (2 decimales); constraints no se tocan.

### D8 · Agentes (guías y MCP)
- `guidelines.ts` · props comunes: «x, y (en la raíz, en frames con layout "none" o con absolute:true dentro de un auto layout)», `absolute`, `minWidth/maxWidth/minHeight/maxHeight`, `constraintX/constraintY` («solo actúan cuando la persona redimensiona el frame en el editor; no cambian lo que haces tú con update»); Frame: `align (start|center|end|stretch|baseline)`, `justify (start|center|end|between|around)`.
- Tema `layout`: tres viñetas nuevas: hijo absoluto en auto layout (`{"type":"frame","name":"Insignia","absolute":true,"x":220,"y":-8,…}` dentro de una tarjeta vertical), `maxWidth` para textos y columnas («width "fill" + maxWidth 640 para una columna de lectura»), `align "baseline"` para filas de textos de distinto tamaño; y constraints («en composiciones libres pon constraintX "right" a lo que va pegado a la derecha»).
- `mcp.ts` (`jav_batch_design`): una línea: «- absolute:true saca un hijo del flujo de un auto layout (se coloca con x/y); minWidth/maxWidth/minHeight/maxHeight limitan el tamaño; justify "around" y align "baseline"; constraintX/constraintY solo afectan al redimensionar en el editor. Guía: jav_get_guidelines("layout").»
- `skills/jav-design/SKILL.md`: la línea de «x/y solo en la raíz…» añade «o con `absolute: true` dentro de un auto layout».
- Sin superficie de seguridad nueva: todo son enums y números validados por `propsShape` en `applyOps` y en `repairDocument`.

## Experiencia
1. Tarjeta vertical con título, texto y botón. Selecciono un icono «Nuevo» dentro y activo «Posición absoluta»: no se mueve, pero el texto de debajo sube a ocupar su hueco. Aparecen X/Y y los 8 tiradores; lo arrastro a la esquina superior derecha (imanes como en un frame libre). Al exportar a HTML o React está en el mismo sitio.
2. En la sección «Restricciones» del icono elijo «Derecha» y «Arriba». (En una tarjeta libre:) redimensiono la tarjeta por su borde derecho: el icono se queda pegado a la derecha; un fondo con «Izquierda y derecha» se estira; un logo con «Centro» sigue centrado. ⌘Z lo deshace todo de una vez.
3. Escribo 480 en el W del Inspector de la tarjeta libre: sus hijos siguen sus restricciones igual que con el ratón.
4. Una fila horizontal con un precio grande y una etiqueta pequeña: «Alinear: línea base» las alinea por la base del texto. «Justif.: alrededor» reparte el espacio alrededor de los botones.
5. Una columna `fill` en una pantalla ancha: pulso «+ Mín./máx.», pongo «Máx. W» 640 y deja de crecer a partir de ahí. Si pongo «Mín. W» 800, «Máx. W» pasa a 800.
6. Exporto a React una ilustración (frame libre con otros frames libres dentro): las cajas están donde en el canvas.

## Estados
- **Documento antiguo**: nada cambia (instantáneas). Sin «Restricciones» visibles salvo en hijos libres de un frame (con valores «Izquierda»/«Arriba»).
- **Hijo de auto layout en flujo**: switch «Posición absoluta» apagado; sin X/Y; tiradores `e`, `s`, `se` (spec 014); sin «Restricciones».
- **Hijo absoluto**: switch encendido; X/Y; 8 tiradores; mover con imanes; «Restricciones».
- **Auto layout con todos los hijos absolutos y `hug`**: mide solo el padding (los hijos sobresalen; se ven si no recorta).
- **Raíz de página**: sin switch ni «Restricciones» (no hay padre).
- **Interno de instancia**: sin switch ni «Restricciones»; «Mín./máx.» como override.
- **Bloqueada**: el Inspector sigue editable (como hoy); el canvas no la redimensiona.
- **Mín./máx. vacíos**: solo «+ Mín./máx.»; con alguno, la rejilla entera; min > max corregido al escribir.
- **Constraints con hijos `hug`/`fill`**: solo cambia la posición (D6).
- **Frame con 300 hijos libres**: arrastre fluido (las patches se recalculan desde el inicio; estado `constraints-perf`).
- **Panel estrecho (320 px)**: «Restricciones» (dos selects) y la rejilla 2×2 caben sin desbordar (los `SelectInput` tienen `min-w-[150px]` en el menú, no en el disparador).
- **Reduced motion**: nada nuevo se anima salvo la aparición de la rejilla (D9), que se quita.

## Diseño visual y movimiento
- Solo primitivas existentes de `ui/fields.tsx`: `Section` («Restricciones»), `Grid`, `SelectInput`, `NumberInput`, `Switch`. Sin colores ni tamaños nuevos; nota en `text-[11px] leading-snug text-muted` (como `AlignRow`).
- Botón «+ Mín./máx.»: `self-start rounded-sm text-[11px] text-accent-soft hover:underline` (como «Ver iconos Lucide»); desaparece al pulsarlo, así que sin `aria-expanded`/`aria-controls`: el foco pasa a «Mín. W».
- Movimiento (jav-motion): la rejilla de mín./máx. entra con `animate-fade-in motion-reduce:animate-none` (token existente). Nada más: canvas, tiradores y recolocación de hijos son instantáneos.

## Técnico

### Núcleo (`src/core`, puro)
- `model/types.ts`, `model/schema.ts` (T1): D1.
- `model/layout.ts` (T1, nuevo): D2.
- `render/resolve.ts` (T1): `INSTANCE_PROPS` + no heredar `absolute`/`constraint*` de la raíz del componente (D3).
- `model/constraints.ts` (T4, nuevo): D6. `model/transform.ts` (T4): `ResizeOptions.limits` (D7).
- `render/style.ts` (T5): D3.
- `export/exportReact.ts` (T2 el bug, T6 lo demás, fases distintas): D4. `export/exportHtml.ts` no cambia (usa `nodeStyle`); T5 añade una prueba de HTML.
- `operations/edit.ts`, `operations/flip.ts`, `library/catalog.ts`, `operations/scale.ts` (T7): D2 y D7 (escala de límites).
- Arquitectura: `layout.ts` y `constraints.ts` solo importan de `core/model` (`tree.ts`, `types.ts`); `architecture.test.ts` lo vigila.

### Editor
- `lib/doc.ts` (T7): `isAbsolute` con `isFreeChild`. `lib/dom.ts` (T7): `measureSubtree(rootId): Record<string, Size2>` (offsetWidth/Height de cada descendiente con `nodeEl`; los internos de instancia no).
- `features/canvas/transformDrag.ts`, `groupDrag.ts` (T9): D7. Contrato: `ResizeDrag` gana `limits` y `constraints: { doc: JavDocument; from: Size2; sizes: Record<string, Size2> } | null`; `GroupResizeDrag.items[].constraints` igual.
- `features/canvas/Canvas.tsx` (T9): un hunk en `reorderTarget` (saltar `absolute`). No debe crecer más de 3 líneas.
- `features/inspector/layoutChildModel.ts` (T8, nuevo, puro): `CONSTRAINT_X_OPTIONS`, `CONSTRAINT_Y_OPTIONS` (copy de D5), `constraintPatch(axis, value)` (default → `null`), `limitsPatch(node, key, raw)`, `absolutePatch(on, offset)`, `showAbsoluteSwitch(doc, id)`, `showConstraints(doc, id)`.
- `features/inspector/ConstraintsSection.tsx`, `SizeLimitsRow.tsx` (T8, nuevos); `Inspector.tsx` (T8): montar ambos + switch + W/H por `commitSize`. `Inspector.tsx` no debe pasar de ~260 líneas (la lógica vive en los nuevos).
- `state/constraintActions.ts` (T8, nuevo): `commitSize(id, axis, value)` y `setAbsolute(id, on)` (mide `offsetLeft/Top`, `sendOps(…, "Posición absoluta")`).
- `features/inspector/autoLayoutOptions.ts` (T10, nuevo, puro) y `AutoLayoutSection.tsx` (T10): D5 · auto layout.

### Rendimiento
- `constraintPatches` es O(descendientes libres) por movimiento; con `sizes` medidos al empezar no toca el DOM durante el arrastre. Estado `constraints-perf` con 300 hijos (umbral orientativo < 8 ms por paso de cálculo).

## Tareas
Roles constructores `ui`, `ux`, `motion`; el núcleo lo hace `ui`. Máximo 4 por fase. Cada archivo tiene una sola tarea por fase; `exportReact.ts` pasa de T2 (fase A) a T6 (fase B). Nadie toca `state/store.ts`, `services/net.ts`, `Overlay.tsx`, `handleModel.ts`, `snap.ts`, `App.tsx`.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ui | Modelo: tipos y esquema nuevos (D1), `layout.ts` (D2), `INSTANCE_PROPS` y no heredar `absolute`/`constraint*` (D3) | `src/core/model/types.ts`, `src/core/model/schema.ts`, `src/core/model/layout.ts` (nuevo), `src/core/render/resolve.ts`, `tests/core/model/layout.test.ts` (nuevo), `tests/core/model/schema.test.ts` | — |
| T2 | ui | Bug del export React: `intrinsic(node, positioned)` y raíz de componente sin `relative` (D4, solo el bug) | `src/core/export/exportReact.ts`, `tests/core/export/exportReact.position.test.ts` (nuevo) | — |
| T3 | ux | Guías y descripción MCP para agentes (D8) | `src/server/api/guidelines.ts`, `src/server/mcp.ts` (solo la línea nueva), `skills/jav-design/SKILL.md` | — |
| T4 | ui | `constraints.ts` (D6) y `ResizeOptions.limits` en `resizeBox` (D7) | `src/core/model/constraints.ts` (nuevo), `src/core/model/transform.ts`, `tests/core/model/constraints.test.ts` (nuevo), `tests/core/model/transform.test.ts` | T1 |
| T5 | ui | Render: hijo absoluto en flujo, `around`, `baseline`, límites, texto hug con máximo (D3) | `src/core/render/style.ts`, `tests/core/render/style.test.ts` | T1 |
| T6 | ui | Export React de lo nuevo: absoluto en flex, `relative` en auto layout con absolutos, límites, `justify-around`/`items-baseline`, llamada a componente (D4) | `src/core/export/exportReact.ts`, `tests/core/export/exportReact.position.test.ts` | T1, T2 |
| T7 | ui | «Libre» en todas partes (D2), escala de límites (D7), `isAbsolute`, `measureSubtree` | `src/core/operations/edit.ts`, `src/core/operations/flip.ts`, `src/core/library/catalog.ts`, `src/core/operations/scale.ts`, `src/editor/lib/doc.ts`, `src/editor/lib/dom.ts`, `tests/core/operations/edit.test.ts`, `tests/core/operations/flip.test.ts`, `tests/core/operations/scale.test.ts`, `tests/core/library/catalog.test.ts` | T1 |
| T8 | ux | Inspector: switch «Posición absoluta», «Restricciones», «Mín./máx.», W/H con constraints (D5) | `src/editor/features/inspector/layoutChildModel.ts` (nuevo), `src/editor/features/inspector/ConstraintsSection.tsx` (nuevo), `src/editor/features/inspector/SizeLimitsRow.tsx` (nuevo), `src/editor/features/inspector/Inspector.tsx`, `src/editor/state/constraintActions.ts` (nuevo), `tests/editor/features/inspector/layoutChildModel.test.ts` (nuevo) | T4, T7 |
| T9 | ui | Canvas: constraints y límites en redimensionar (una y varias capas), `reorderTarget` sin absolutos (D7) | `src/editor/features/canvas/transformDrag.ts`, `src/editor/features/canvas/groupDrag.ts`, `src/editor/features/canvas/Canvas.tsx` (un hunk), `tests/editor/features/canvas/groupDrag.test.ts` | T4, T7 |
| T10 | ux | Auto layout: «Justif.: alrededor», «Alinear: línea base» solo en horizontal (D5) | `src/editor/features/inspector/autoLayoutOptions.ts` (nuevo), `src/editor/features/inspector/AutoLayoutSection.tsx`, `tests/editor/features/inspector/autoLayoutOptions.test.ts` (nuevo) | T1 |
| T11 | ui | Estados de ui-shots (abajo); skills jav-app-ui (Restricciones, Mín./máx.) y jav-app-ux (posición absoluta, constraints); AGENTS.md: una línea en Convenciones («Libre = `isFreeChild` (`core/model/layout.ts`): raíz, frame sin layout o `absolute` en auto layout. Constraints: `core/model/constraints.ts`, solo en el editor. Spec 015.») | `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md`, `AGENTS.md` | T5, T6, T8, T9, T10 |
| T12 | motion | Revisión: solo `animate-fade-in motion-reduce:animate-none` en la rejilla; sin transiciones nuevas en canvas; hover de 150 ms del botón «+ Mín./máx.» con `motion-reduce:transition-none` | (solo clases) `SizeLimitsRow.tsx`, `ConstraintsSection.tsx` | T8 |

**Fase A en paralelo: T1, T2, T3 · Fase B en paralelo: T4, T5, T6, T7 · Fase C en paralelo: T8, T9, T10 · Fase D en paralelo: T11, T12.**

(T2 solo arregla el bug sin tipos nuevos para poder ir en la fase A; T6 retoma `exportReact.ts` y su archivo de pruebas en la fase B. T7 es dueña de `lib/doc.ts` y `lib/dom.ts` en la fase B para que T8 y T9 no compartan nada en la C. `Canvas.tsx`: solo T9, un hunk. `Inspector.tsx`: solo T8. T12 toca archivos de T8 en otra fase.)

### Pruebas (`node:test`, en `tests/`)
- `core/model/layout.test.ts` (T1): `isFreeChild` (raíz, frame libre, auto layout en flujo, `absolute` en auto layout, `absolute` en frame libre = libre, `absolute` en la raíz = libre); `effectiveParentLayout`; `freeChildren` (libre → todos; auto layout → solo `absolute`); `clampSize` (sin límites, min, max, min > max → min).
- `core/model/schema.test.ts` (T1): las props nuevas validan y `null` borra; `align: "baseline"`, `justify: "around"`; rechaza `minWidth: -1`, `"$x"`, `constraintX: "top"`; `repairDocument` quita valores inválidos; documento legacy sin cambios (prueba existente). `expandInstance` (en `layout.test.ts`): la raíz no hereda `absolute`/`constraintX` del componente pero sí `maxWidth`; la instancia con `absolute` lo conserva.
- `core/export/exportReact.position.test.ts` (T2): frame libre dentro de libre → `className` con `absolute` y **sin** `relative`; frame libre dentro de flex → `relative` (como `tsx:f1`); componente de raíz libre llamado en padre libre → llamada con `absolute`, raíz del componente sin `relative`; en padre flex → llamada con `relative`; instantánea legacy (`export.test.ts`) intacta. (T6 añade): hijo `absolute` en flex → `absolute left-[…] top-[…]` sin `shrink-0`, padre con `relative` antes de `flex`; sin hijos absolutos el padre no cambia; `fill` absoluto → `w-full`; `justify-around`, `items-baseline`; `min-w-[120px] max-w-[640px]`; `fill` + `minWidth` → sin `min-w-0`; texto hug + `maxWidth` → `whitespace-pre-wrap`; instancia `absolute` en flex → llamada `absolute`.
- `core/model/constraints.test.ts` (T4): tabla D6 por constraint y eje (padre 400×300 → 500×360); `stretch`/`scale` con `hug` (solo posición); recorte con `maxWidth` en `stretch`; girado 90° con `right` (centro a la misma distancia del borde); recursión (hijo frame `stretch` con nieto `right`); auto layout → solo hijos `absolute`; `sizeOf` null sin números → saltado; claves que no cambian no salen; `P = 0` con `scale`; redondeo a 2 decimales; frame excluido.
- `core/model/transform.test.ts` (T4): pruebas de 013/014 sin tocar; `limits`: `e` con `maxW` 250 desde 200 (+100) → 250; `w` con `minW` 150 (−80) → ancho 150 y `x` = borde derecho − 150 (el derecho no se mueve); Alt con límite mantiene el centro.
- `core/render/style.test.ts` (T5): instantánea legacy intacta; hijo `absolute` en horizontal → `position:absolute; left; top`, sin `flexShrink`; `fill` → `100%`; `alignItems: "baseline"`, `justifyContent: "space-around"`; límites (y `fill` + `minWidth` pisa `minWidth: 0`); texto hug + `maxWidth` → `pre-wrap`; `exportHtml` de un auto layout con un hijo absoluto contiene `position:absolute;left:…`.
- `core/operations/*.test.ts` (T7): `alignBlocker` acepta dos `absolute` del mismo auto layout y rechaza mezcla con uno en flujo; `flip` refleja posiciones de hermanos absolutos; `placeIn` salta un hijo absoluto (índice y línea); `scale` × 2 de `minWidth` 100 → 200.
- `editor/features/inspector/layoutChildModel.test.ts` (T8): opciones y copy exactos; `constraintPatch("x", "left")` → `{constraintX: null}`; `limitsPatch` (vacío → null, «-5»/«abc»/«$a» → nada, min > max sube el máx., max < min baja el mín.); `absolutePatch(true, {x: 12.4, y: 8})` → `{absolute: true, x: 12, y: 8}`, `false` → nulls; `showConstraints`/`showAbsoluteSwitch` por caso de «Estados».
- `editor/features/canvas/groupDrag.test.ts` (T9): partes puras con contexto de constraints inyectado: `resizePatch` de un frame con un hijo `right` → patch del hijo; con límites; `groupPatchesFor` con una capa frame → patches de sus hijos.
- `editor/features/inspector/autoLayoutOptions.test.ts` (T10): horizontal incluye «Alinear: línea base»; vertical no, salvo valor actual `baseline`; «Justif.: alrededor» siempre.

### Estados de `scripts/ui-shots.ts` (T11)
Cada uno siembra por RPC, comprueba con `expect` y limpia (reutiliza `seedRot`, `handleDrag`, `handlesOf`, `fxNode`, `takeOps`, `reset14`, `canvasTransitions`):
- `layout-absolute`: tarjeta vertical con tres hijos; activar «Posición absoluta» en el 2.º → su caja en pantalla no cambia (±1 px), el 3.º sube; lote «Posición absoluta» con `absolute`, `x`, `y`; X/Y visibles; 8 tiradores; arrastrarlo escribe `x/y`; desactivar → vuelve al flujo y `x/y` desaparecen.
- `layout-absolute-export`: el mismo documento: `jav_export_html` con `position:absolute` en el hijo; `exportReact` con `absolute left-[…]` en el hijo y `relative` en la tarjeta.
- `layout-justify-align`: fila horizontal: «Justif.: alrededor» → `justify-content: space-around` computado; «Alinear: línea base» con textos de 32 y 14 px → bases (`getBoundingClientRect().bottom` menos descendente, o `alignItems` computado = `baseline`); en vertical la opción no está.
- `layout-min-max`: hijo `fill` en fila de 800 con «Máx. W» 300 → mide 300; «+ Mín./máx.» muestra la rejilla; «Mín. W» 400 → «Máx. W» pasa a 400 en el mismo lote; texto hug con «Máx. W» 120 salta de línea.
- `constraints-resize`: frame libre 400×300 con cinco hijos (izquierda, derecha, centro, izquierda y derecha, escalar; y lo mismo en vertical); arrastre `se` (+100, +60) → posiciones y tamaños de la tabla D6 (±1); un lote «Redimensionar» con 6 `update`; ⌘Z deshace todo.
- `constraints-inspector`: W 500 en el Inspector del frame → hijos como en la tabla; sección «Restricciones» con «Derecha» elegido muestra «Derecha»; elegir «Izquierda» envía `constraintX: null`.
- `constraints-nested`: hijo frame «Izquierda y derecha» con un nieto «Derecha» → el nieto sigue pegado a la derecha del hijo.
- `constraints-limits`: hijo `stretch` con `maxWidth` → no pasa del máximo; redimensionar un frame con `minWidth` por `w` → el borde derecho no se mueve.
- `constraints-perf`: frame libre con 300 hijos `right`, 20 pasos de arrastre → sin errores de JS, tiempo medio por paso en el informe.
- `export-react-nested-free`: ilustración (frame libre con dos frames libres anidados) → ningún `className` con `absolute` y `relative` a la vez.
- `inspector-layout-narrow`: panel derecho a 320 px con un hijo absoluto seleccionado → «Posición absoluta», «Restricciones» y la rejilla sin desbordar (`scrollWidth ≤ clientWidth`).

## Criterios de aceptación
- [ ] **Compatibilidad**: instantáneas `legacy-styles.json` y `legacy-exports.json` sin regenerar; pruebas de 013/014 sin tocar.
- [ ] Bug del export React arreglado (frame libre en libre y componente de raíz libre), con prueba de regresión.
- [ ] Hijo `absolute` en auto layout: canvas, HTML y React coinciden; mover, tiradores, alinear y nudge funcionan como en un frame libre; reordenar e insertar desde Librerías lo saltan.
- [ ] `justify: "around"` y `align: "baseline"` en modelo, canvas, HTML, React e Inspector.
- [ ] Mín./máx.: modelo, render, React, Inspector con corrección min/max, redimensionado que respeta límites sin mover el borde opuesto, Escala los escala.
- [ ] Constraints: cinco por eje, al arrastrar (una o varias capas) y al escribir W/H; recursivas; un lote; deshacer de una vez; agentes informados de que solo actúan en el editor.
- [ ] `npm run typecheck && npm test` limpios (incluido `architecture.test.ts`).
- [ ] Estados de T11 sin errores de JS; `Canvas.tsx` crece ≤ 3 líneas; `Inspector.tsx` ≤ ~260 líneas.
- [ ] TASKS.md 1.6 marcado con el commit; guías, skills y AGENTS.md al día.

## Preguntas abiertas
Ninguna bloquea. Decisiones reversibles:
1. **Constraints solo en el editor** (no en `applyOps`/MCP ni en la exportación). Alternativa: una op `resize` con constraints para agentes, o CSS `right`/`%` en el export.
2. **«Izquierda y derecha» / «Arriba y abajo»** (`stretch`) incluidos aunque el pedido nombraba cuatro: es la constraint más usada de Figma y cuesta una fila de la tabla.
3. **Nombre de la prop `absolute: boolean`** (Figma: `layoutPositioning: "ABSOLUTE"`). Corto y como `clip`/`locked`.
4. **`baseline` no se ofrece en vertical** (CSS lo trata como `start`).
5. **Texto hug con `maxWidth` pasa a `pre-wrap`** para partir líneas al llegar al máximo (como Figma); sin `maxWidth`, igual que hoy.
6. **Las instancias no heredan `absolute`/`constraint*` de la raíz del componente** (sí `x/y`, como hoy).
7. **Redimensionado múltiple con límites**: se recorta el tamaño sin corregir el ancla (aproximado); el individual sí la corrige.
8. **Constraints redondean a 2 decimales** (el redimensionado del propio nodo sigue en enteros).
