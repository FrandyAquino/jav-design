# 016 · Selección y grupos

Pedido: TASKS.md · Sprint 1 · 1.7 (`core` `editor`): selección por recuadro dentro de frames (⌘+arrastrar) y no solo en la raíz; tipo `group` real (sin layout propio: su caja es la unión de sus hijos y se recalcula) además de «Envolver en frame» (⌥⌘G), con ⌘G creando un `group`; seleccionar similares; edición de propiedades en selección múltiple desde el Inspector (valores «Mixto», un solo lote).

Estado de partida (código leído el 2026-10-30 en la rama `sprint1-select`, sobre `29433db`; spec 015 hecha en `2020e26`):
- Modelo: `NodeType = frame|rect|ellipse|text|image|icon|instance` (`types.ts`), `NODE_TYPES` (`schema.ts:206`), `ParentLayout = "root" | Layout`. `parseNodeInput` solo deja `children` a `frame`; `ops.ts · containerOf` solo acepta frames como padre («solo los frames contienen hijos»); `materialize` da `children: []` a los frames. `documentDelta.ts:68` repite la lista de tipos; `batchReport.ts:54` tiene etiquetas por tipo; `mcp.ts:184` (`jav_search_nodes`) un `z.enum` de tipos; `guidelines.ts:32` «Tipos de nodo: …».
- Libre = `isFreeChild` (`core/model/layout.ts`): un padre sin `layout` cuenta como libre. `parentLayoutOf(parent)` (`style.ts`) devuelve `parent.layout ?? "none"`; `NodeView.tsx:49` y `exportHtml.ts:87` pasan `n.layout ?? "none"` a los hijos sin llamarlo.
- Agrupar hoy (`edit.ts · groupOps(doc, ids, bounds, autoLayout)`): inserta un **frame** («Grupo» o «Auto layout») del tamaño de la AABB de la selección y mueve los hermanos dentro con x/y relativos (caja sin girar, `bounds[id].inner`); en auto layout con hijos en flujo crea un frame con el mismo layout. `ungroupOps` saca los hijos de un frame (rechaza otros tipos), compone rotación con `composeTransform`/`nodeMatrix` y borra el frame. `actions.ts · group(autoLayout)` / `ungroup()`; `App.tsx:109` ⌘G → `group(false)` (frame «Grupo»), ⇧⌘G → `ungroup()`; Mayús+A → `addAutoLayout()`. Menú contextual (`contextMenuModel.ts:95-97`): «Agrupar ⌘G», «Desagrupar ⇧⌘G» (frames con hijos), «Añadir/Envolver en auto layout». `ShortcutsDialog.tsx:47`: «Agrupar · desagrupar».
- Canvas (`Canvas.tsx`): `pick(doc, path, selection, deep)` trata los frames de primer nivel como contenedores (un clic en su contenido elige el hijo directo), mantiene el nivel de una selección ya hecha y con ⌘ elige el más profundo. El recuadro (`kind: "marquee"`) solo empieza si `path` está vacío (clic en el lienzo) y solo prueba `pageRoots` (`Canvas.tsx:442-452`). ⌘+pulsar sobre una capa = selección profunda y, si es libre, arrastre de mover. Doble clic baja un nivel por `path` (y entra a editar texto). `ContextMenu`, Overlay y `groupDrag.ts` (redimensionado de varias capas como bloque, `transformableIds`, `groupPatchesFor`) ya soportan selección múltiple.
- Redimensionado (spec 014/015): `transformDrag.startResize` guarda `constraints: constraintCtxOf(doc, id, el)` solo para frames con hijos libres; `resizePatch` escribe `width/height` del nodo y `childPatches` con `core/model/constraints.ts · constraintPatches(doc, frameId, from, to, sizeOf)` (que devuelve `{}` si no es frame). `constraintActions.ts · commitSize` hace lo mismo desde el Inspector.
- Inspector (`Inspector.tsx`, 248 l.): con ≥ 2 capas solo muestra «N capas seleccionadas», `AlignRow` y «Borrar selección». Con una: `NodeInspector` (nombre, tema, «Posición y tamaño», restricciones, auto layout, texto, icono, imagen, relleno, borde, apariencia, efectos, componente). Los campos llaman a `updateNode(id, props)` (`services/net.ts:76`, un `update`). «Mixto» ya existe como placeholder del radio (`AppearanceSection`). `fields.tsx`: `NumberInput` y `ColorInput` admiten `placeholder`; `SelectInput` y `Segmented` no tienen estado mixto.
- Capas (`LayersPanel.tsx`): `TypeIcon` por tipo; soltar «dentro» solo en frames (`dropPosition`). Nombres por tipo en `lib/doc.ts · NODE_TYPE_LABEL`.
- `scripts/ui-shots.ts` (5458 l.) con `STATES`, `seedRot`, `handleDrag`, `handlesOf`, `takeOps`, `zoomOf`; atajo ⌘G ya definido como tecla en la tabla de la línea ~1020.

No se ejecutó `ui-shots` para esta spec (escribe en `.factory/`, fuera del alcance de este agente); rutas y DOM tomados del código.

## Objetivo
Trabajar con selecciones como en Figma: elegir varias capas de dentro de un frame con un recuadro, agrupar sin convertir el grupo en un frame con tamaño propio (un `group` es solo un contenedor cuya caja sigue a sus hijos), seleccionar de un golpe todo lo que se parece a lo elegido y cambiar a la vez una propiedad de varias capas desde el Inspector, con un solo deshacer.

Fuera de alcance: grupos booleanos y máscaras; «Convertir grupo en frame» y viceversa (se hace con ⇧⌘G + ⌥⌘G); selección por lazo; recuadro que entra en instancias; edición múltiple de bordes, efectos, auto layout, imagen, icono y enlace (se editan capa a capa); cálculos en los campos («+10», «×2»); grupos como componente (`reusable` sigue siendo solo de frames); constraints de los hijos de un grupo (un grupo escala su contenido; no se exporta nada de esto).

## Decisiones (tomadas; el usuario pidió no parar a preguntar)

### D1 · Tipo `group` (modelo, esquema y validación)
- `NodeType` gana `"group"`; `NODE_TYPES`, `documentDelta.ts · nodeTypes`, `batchReport.ts` (etiqueta «grupo»), `mcp.ts` (`jav_search_nodes.type`) y `guidelines.ts` también. `ParentLayout` gana `"group"` (contexto de los hijos de un grupo).
- Un grupo **admite solo** (`GROUP_KEYS`, en `core/model/group.ts`, nuevo): `name`, `x`, `y`, `absolute`, `constraintX`, `constraintY`, `visible`, `locked`, `opacity`, `blendMode`, `rotation`, `flipX`, `flipY`, `theme`. Todo lo demás (`width`, `height`, `min*/max*`, `fill`, `stroke`, `shadow`, `radius`, `blur`, `backdropBlur`, `clip`, `layout`, `gap`, `padding`, `align`, `justify`, `wrap`, props de texto, `src`, `fit`, `icon`, `href`, `reusable`, `ref`, `overrides`) se rechaza.
  - `parseNodeInput` (insert, replace, `validateDocument`): `children` permitido en `frame` y `group`; con `type: "group"` y una clave fuera de `GROUP_KEYS` → `JavValidationError` «`<where>`: un grupo no admite "fill": su caja es la de sus hijos; usa un frame si necesitas fondo, borde, tamaño o auto layout». (`fill` = la primera clave no admitida, en el orden de `propsShape`.)
  - `update` (`ops.ts`, tras `locate`): si el nodo es `group` y `props` trae una clave no admitida con valor ≠ `null` → error con el mismo texto (con `null` se acepta: limpiar es inocuo).
  - `repairDocument`: en un `group`, borra las claves no admitidas y las anota en `dropped` (`g1.fill`).
  - `containerOf` (`ops.ts`) acepta `frame` y `group` («"x" es text; solo los frames y los grupos contienen hijos»); `materialize` da `children: []` a un grupo sin hijos (como a un frame). `pasteOps` acepta un grupo como destino (pega libre, con desplazamiento).
- Hijos de un grupo: siempre libres (`isFreeChild` ya devuelve `true`: el grupo no tiene `layout`); su `x/y` es relativo al origen del grupo; `absolute`, `constraintX/Y` no tienen efecto dentro de un grupo (se conservan). Un hijo con `width/height: "fill"` se pinta como `hug` (no hay caja que llenar); el Inspector no ofrece «Llenar» dentro de un grupo (D7) y `groupOps` convierte `fill` en el número medido.
- **Normalización al final de cada lote** (`normalizeGroups(doc, changed)` en `group.ts`, llamada por `applyOps` después de validar `ref` y `theme`): recorre todos los grupos del documento en post-orden (el más profundo primero):
  1. Grupo sin hijos → se borra (con su id en `changed`) y se añade un aviso `grupo "<nombre o id>" vacío: se borró` a `warnings` (sin error: así borrar o sacar el último hijo desde el editor funciona).
  2. Con hijos visibles (`visible !== false`): `d = (min x, min y)` de esos hijos (`x/y ?? 0`; caja sin girar, la misma que usa el layout CSS). Si `d ≠ (0,0)`: a **todos** los hijos `x -= d.x`, `y -= d.y`; al grupo, si es libre (`isFreeChild`) y no está girado ni volteado, `x += d.x`, `y += d.y`. Girado o volteado: `x/y += M·d + (M − I)·(c′ − c)` con `c`/`c′` = centro de la caja antes/después calculado con los anchos y altos numéricos de los hijos visibles; si algún hijo visible no tiene ambos números (texto hug, fill), se usa solo `M·d` (aproximado; ver Preguntas). Valores a 2 decimales. Sin hijos visibles, no se toca.
  3. Grupo en el flujo de un auto layout (no libre): solo se desplazan los hijos (su x/y no cuenta).
  - Los ids tocados se marcan en `changed`. Documentos sin grupos: la función no cambia nada (instantáneas intactas).
- Sin superficie de seguridad nueva: un tipo más en el `z.enum`, una lista blanca de claves y validación en `applyOps`/`repairDocument`/`validateDocument`.

### D2 · Render del grupo (canvas y HTML: `nodeStyle`)
El grupo es una rejilla de una sola celda donde cada hijo se coloca con márgenes: así el navegador calcula la unión de las cajas de los hijos (incluidos textos `hug`) sin medir nada en `core`.
- Grupo: lo de siempre para la caja (`position:absolute; left; top` si es libre; `position:relative; flex-shrink:0` en flujo; en otro grupo, como hijo de grupo), sin `width/height` de modelo y además `display:grid; width:max-content; height:max-content` (salvo `display:none` si está oculto). Opacidad, fusión, rotación y volteo como cualquier nodo (`transform` desde el centro de la unión). Ninguna pintura (aunque el documento trajera alguna, `nodeStyle` no la emite para `group`).
- Hijo de un grupo (`ctx === "group"`): `position:relative; grid-area:1 / 1; justify-self:start; align-self:start` y `margin-left: x` / `margin-top: y` solo si ≠ 0 (nunca `left/top`). `fill` → como `hug` (`fit-content`/`max-content`).
- `parentLayoutOf(parent)` devuelve `"group"` si `parent.type === "group"`. `NodeView.tsx` y `exportHtml.ts` pasan `parentLayoutOf(n)` a los hijos (hoy `n.layout ?? "none"`: mismo valor para frames).
- `defaultSize(group)` = `"hug"` (lo lee el Inspector).
- Canvas solamente (no en `nodeStyle`): el elemento del grupo lleva `pointer-events:none` y cada hijo directo `pointer-events:auto` (la propiedad se hereda). Un clic en el hueco entre hijos atraviesa el grupo, como en Figma.
- Export HTML: igual que el canvas (sale de `nodeStyle`), un `<div>` por grupo. Se exporta como div posicionado, **no se aplana**: conserva opacidad, fusión, rotación y volteo del conjunto.

### D3 · Export React (`exportReact.ts`)
- Grupo: `box()` de siempre (`absolute left-[…] top-[…]`, `shrink-0`, o lo de hijo de grupo) + `grid w-max h-max` (sin `relative` extra: el `position` lo pone `box`; en flujo, `relative`). `data-name` como los frames.
- Hijo de un grupo (`Context` `"group"`): `relative col-start-1 row-start-1 self-start justify-self-start` + `ml-[Npx]` / `mt-[Npx]` si ≠ 0; `fill` → `w-fit`/`w-max` como hug. Sin `absolute`/`left`/`top` ni `shrink-0`.
- Sin grupos, salida byte a byte igual (`tests/fixtures/export/legacy-exports.json` sin regenerar).

### D4 · Agrupar, envolver en frame y desagrupar (`edit.ts`)
- `groupOps(doc, ids, bounds, kind: "group" | "frame" | "autoLayout")` (antes `autoLayout: boolean`; `"frame"` = el `false` de hoy, `"autoLayout"` = el `true`). `"frame"` y `"autoLayout"` no cambian de comportamiento salvo el nombre del frame libre: «Frame» (antes «Grupo»; el nombre «Grupo» queda para el tipo nuevo).
- `kind: "group"`: inserta `{ type: "group", name: "Grupo" }` en el índice del primer elemento; mismos requisitos (hermanos, fuera de instancias).
  - Padre libre, o todos los elementos libres: `x/y` del grupo = esquina de la AABB de la selección (`bounds`) redondeada; si todos son `absolute` dentro de un auto layout, el grupo lleva `absolute: true` (como hoy).
  - Elementos en el flujo de un auto layout: el grupo entra en el flujo (sin x/y) en el índice del primero y los hijos conservan su colocación relativa medida (cada uno con `x/y` = `inner − min`): visualmente quedan donde estaban relativos entre sí, y el auto layout recoloca el bloque.
  - Cada hijo: `x/y` = caja sin girar (`inner`) − mínimo de la AABB, redondeado; `absolute: null` si lo traía; `width/height: "fill"` → número medido (`bounds[id].inner?.w ?? w`).
  - La normalización de D1 deja el hijo de arriba a la izquierda en 0 aunque la AABB de un hijo girado sobresalga.
- `ungroupOps(doc, id, childBounds)` acepta `group` además de `frame` (mensaje: «solo se pueden desagrupar frames y grupos»). Para un grupo, su caja (necesaria si está girado) sale de `childBounds[id]` (el editor ya la mide). Resto igual.

### D5 · Selección por recuadro dentro de frames (Canvas)
- Funciones puras en `canvas/marqueeModel.ts` (nuevo):
  - `marqueeScope(doc, path): string | null` — contenedor donde empieza el recuadro: recorre `path` del más profundo al menos profundo, salta ids internos de instancia (`a/b`) y la propia instancia, y devuelve el primer `frame` o `group` con hijos. Si el más profundo es un contenedor (pulsé en el fondo de una tarjeta), es él. `null` = la página.
  - `marqueeCandidates(doc, pageId, scope): JavNode[]` — hijos directos del ámbito (o raíces de la página) sin `locked`.
  - `hitIds(candidates, rectOf, r)` — los que intersecan `r` (rectángulos en pantalla; sin elemento o con 0×0, fuera).
- Flujo (herramienta Seleccionar o Escala):
  1. Clic en el lienzo vacío y arrastrar: como hoy (raíces de la página).
  2. **⌘ (Ctrl fuera de Mac) + pulsar sobre una capa**: si la capa profunda bajo el puntero ya está seleccionada, se arrastra (mover) como hoy. Si no, empieza un recuadro **pendiente** con `scope = marqueeScope(doc, path)`: si el puntero se mueve < 3 px de pantalla antes de soltar, al soltar se aplica la selección profunda de siempre (⌘clic, con Mayús alterna); si se mueve ≥ 3 px, es un recuadro que selecciona los hijos directos del ámbito que toca, en vivo. Con Mayús, suma a la selección previa (`base`).
  3. Mientras dura el recuadro con ámbito, el contenedor se marca con el contorno de hover (`setHover(scope)`) para que se vea dónde se está seleccionando; al soltar, `setHover(null)`.
- Sin ⌘, pulsar sobre un frame y arrastrar sigue moviéndolo (sin regresión). El recuadro no entra en instancias (D5 · `marqueeScope`).

### D6 · Grupos en el canvas
- Clic: sale solo de `pick` (sin cambios): un grupo de primer nivel no es contenedor, así que un clic en un hijo elige el grupo; dentro de un frame de primer nivel, el clic elige el hijo directo del frame (el grupo). Con un hijo del grupo seleccionado, un clic en otro hijo elige al hermano (regla de nivel de `pick`). ⌘clic elige el más profundo. Doble clic entra (baja un nivel; texto → edita). Esc (`selectParent`) vuelve al grupo.
- Mover: el grupo libre se mueve con x/y; un grupo en flujo se reordena. Un hijo se mueve con x/y relativos; al soltar, la normalización recoloca grupo e hijos (la vista no salta: el desplazamiento es el mismo en sentidos opuestos).
- Redimensionar un grupo (tiradores, una o varias capas, y W/H del Inspector): **escala su contenido**. `constraintPatches` gana `opts.scaleAll?: boolean` y acepta un `group` como `frameId` (con un grupo, `scaleAll` implícito): todos sus hijos con `scale/scale` (x e y × factor; ancho/alto × factor si son números; `hug` solo posición), recursivo en grupos y frames hijos (los frames hijos aplican sus propias constraints a sus hijos). El patch del grupo lleva solo `x/y` (nunca `width/height`). `constraintCtxOf` devuelve contexto también para grupos. `groupPatchesFor` (varias capas) hace lo mismo con los grupos de la selección.
- Escala (K, `scale.ts`): un grupo no recibe `width/height` (no los tiene); sus hijos se escalan como hoy (recursivo).
- Overlay: con un hijo de un grupo seleccionado (o con hover sobre él), se dibuja la caja del grupo con borde discontinuo de 1 px `border-accent/50` (la de Figma al «entrar» en un grupo). Sin otros cambios.
- Crear con F/R/O/T dentro del área de un grupo inserta en el frame que lo contiene (la búsqueda de padre sigue mirando solo frames).

### D7 · Inspector
**Grupo (una capa)**: título «Grupo». Secciones: nombre, «Tema» (`ThemeSection` también para grupos), «Posición y tamaño» (X/Y si es libre; W y H con `NumberInput` que muestra el tamaño medido y `title` «Cambiar el tamaño escala su contenido»; commit → `commitSize`, que con un grupo envía solo los patches de los hijos y `x/y`; `TransformRow`), «Restricciones» si aplica (regla de 015), «Apariencia» con opacidad y fusión (sin radio ni enlace). Sin «Relleno», «Borde», «Efectos», «Auto layout», «Componente», «Mín./máx.».
**Hijo de un grupo**: `SizeInput` sin la opción «Llenar» (prop nueva `noFill`); el resto igual.

**Selección múltiple** (≥ 2 capas, `MultiInspector.tsx`, nuevo; `Inspector.tsx` solo enruta):
- Cabecera: `Section` «N capas seleccionadas», debajo `text-[11px] text-muted` con el resumen por tipo en orden de aparición («2 rectángulos · 1 texto»; plurales: rectángulos, elipses, textos, imágenes, iconos, instancias, frames, grupos), `AlignRow` y «Borrar selección» (lo de hoy).
- «Posición y tamaño»: X e Y si todas son libres; W y H (`NumberInput`, valor = tamaño medido si es igual en todas, si no vacío con placeholder «Mixto»); «Rotación». Commit de W/H: número ≥ 1 para todas (frames con hijos libres siguen constraints, grupos escalan: `sizeOps` por capa).
- «Apariencia»: «Opacidad» (%), «Radio» si todas son frame/rect/image/instance (número común o «Mixto»; con radios por esquina distintos, «Mixto»), «Fusión» (`SelectInput` con placeholder «Mixto» si difieren).
- «Relleno»: si ninguna es texto, icono ni grupo: un `ColorInput` con el color si todas tienen el mismo relleno simple (cadena), si no vacío con placeholder «Mixto». Commit → `fill: <color>` en todas (sustituye las capas de relleno). Botón de texto «Quitar relleno» → `fill: null` en todas.
- «Texto»: si todas son texto: «Tamaño», «Peso» (`SelectInput` con los pesos de `TextSection`), «Color» y «Alineación» (`Segmented` izquierda/centro/derecha; sin ninguna marcada si difieren).
- Pie, `text-[11px] text-muted`: «Bordes, efectos y auto layout se editan capa a capa.»
- Valor común: se compara la prop **del modelo** de cada capa (`findResolved`, así cuentan los overrides) con `JSON.stringify` (`$a` = `$a`); ausente = valor por defecto del tipo (`opacity` 1, `blendMode` "normal", `rotation` 0, `textAlign` "left", `fontSize` 16, `fontWeight` 400).
- **Un lote**: `updateMany(ids, props, "Editar selección")` = un `update` por id con las mismas props (ids internos de instancia incluidos: `applyOps` los guarda como override) en un solo `sendOps`; W/H suma los patches de constraints/escala de cada capa. ⌘Z deshace todo de una vez. Vaciar un campo no envía nada.

### D8 · Seleccionar similares (`core/operations/similar.ts`, nuevo, puro)
`similarIds(doc, pageId, seeds): string[]` — en la página activa, todas las capas (cualquier profundidad, fuera de instancias) que coinciden con **alguna** semilla según su tipo, en orden de documento, semillas incluidas. Se excluyen capas bloqueadas u ocultas (o dentro de algo bloqueado u oculto). Criterio por tipo de la semilla:
| Semilla | Coincide con |
|---|---|
| `instance` | instancias con el mismo `ref` (mismo componente) |
| `text` | textos con el mismo `fontFamily`, `fontSize` y `fontWeight` (valores del modelo, por defecto Inter/16/400) |
| `icon` | iconos con el mismo `icon` |
| `image` | imágenes con el mismo `src` |
| `frame`, `rect`, `ellipse` | mismo tipo, mismo `fill`, mismos bordes (`strokesOf`) y mismo `radius` (JSON del modelo; ausente = ausente). Un frame componente (`reusable`) solo coincide con sí mismo |
| `group` | grupos con el mismo `name` |
Semillas internas de instancia (`a/b`) se ignoran.
- Editor: «Seleccionar similares» (⌥⌘A, por `e.code === "KeyA"`) en el menú contextual (sección de «Seleccionar contenedor») y en la tabla de atajos. Si no hay semillas válidas: toast «Elige capas que no estén dentro de una instancia.»; si el resultado es igual a la selección: toast «No hay más capas parecidas en esta página.»

### D9 · Atajos y menú
- ⌘G → `group("group")` (lote «Agrupar», selecciona el grupo nuevo). ⌥⌘G → `group("frame")` (lote «Envolver en frame»). ⇧⌘G → `ungroup()` (grupo o frame con hijos; lote «Desagrupar»). Mayús+A → sin cambios (`addAutoLayout` → `group("autoLayout")`). En `App.tsx` la rama ⌥⌘G va **antes** que la de ⌘G y se reconoce por `e.code === "KeyG"` (⌥ cambia `e.key` en Mac).
- Menú contextual: «Agrupar» `Meta+G`; «Envolver en frame» `Alt+Meta+G` (mismos `disabled` que Agrupar); «Desagrupar» `Shift+Meta+G` si es grupo o frame con hijos; «Seleccionar similares» `Alt+Meta+A` (deshabilitado si todo es interno de instancia: el `inside` de siempre).
- `ShortcutsDialog`: «Agrupar · desagrupar» ⌘G ⇧⌘G (igual), filas nuevas «Envolver en frame» ⌥⌘G, «Seleccionar similares» ⌥⌘A y «Recuadro dentro de un frame» ⌘ + arrastrar.

### D10 · Capas
- `TypeIcon`: `group` → `Group` de lucide-react (12 px, color de siempre). `NODE_TYPE_LABEL.group = "Grupo"`.
- Soltar «dentro» también en grupos (`dropPosition`). Al soltar dentro de un grupo, el `move` va seguido de un `update` con `x/y` = posición medida del nodo respecto al grupo (`rectIn` / zoom, redondeado) para que no salte; la normalización hace el resto.

### D11 · Agentes (guías y MCP)
- `guidelines.ts`: «Tipos de nodo: frame, group, rect, ellipse, text, image, icon, instance.» y una entrada: «group: contenedor sin caja propia: {"type":"group","name":"Logo","x":40,"y":40,"children":[…]} con hijos colocados con x/y relativos al grupo. Solo admite name, x, y, absolute, constraintX/Y, visible, locked, opacity, blendMode, rotation, flipX, flipY y theme; sin width/height/fill/layout: su caja es la unión de sus hijos y se recalcula sola al final de cada lote (el hijo más arriba a la izquierda queda en 0,0). Un grupo que se queda vacío se borra. Si necesitas fondo, padding, recorte o auto layout, usa un frame.» En el tema `layout`, una viñeta: «Agrupa piezas libres que se mueven juntas (un logo, una ilustración) con group; usa frame para tarjetas y secciones.»
- `mcp.ts`: `group` en el enum de `jav_search_nodes` y en la descripción de `jav_batch_design` una línea: «- type "group": contenedor sin tamaño propio (caja = unión de los hijos, x/y de los hijos relativos al grupo). Guía: jav_get_guidelines().»
- `skills/jav-design/SKILL.md`: la misma regla en una línea.

## Experiencia
1. Pantalla de 390×844 con una tarjeta. Mantengo ⌘ y arrastro desde dentro de la tarjeta: aparece el recuadro y el contorno de la tarjeta se resalta; se eligen el título y el botón que toca el recuadro, no la tarjeta ni la pantalla. Con ⌘ y sin mover, sigue siendo la selección profunda.
2. Con tres formas libres seleccionadas pulso ⌘G: en Capas aparece «Grupo» con su icono y las tres dentro; la caja azul envuelve justo las tres. Un clic en cualquiera elige el grupo; doble clic, la forma; Esc vuelve al grupo. Arrastro una forma fuera hacia la izquierda: el grupo crece con ella.
3. Arrastro el tirador de la esquina del grupo: las tres formas se escalan juntas. ⌘Z lo deshace en un paso. ⇧⌘G las devuelve a su padre en el mismo sitio.
4. ⌥⌘G con la selección la envuelve en un frame «Frame» del tamaño de la selección (lo de antes de ⌘G).
5. Selecciono una instancia de «Botón» y pulso ⌥⌘A: se seleccionan todas las instancias de «Botón» de la página. Con un texto de 14/400 elegido, todos los textos de 14/400 de la misma familia.
6. Con cinco tarjetas elegidas, el Inspector dice «5 capas seleccionadas · 5 frames». El Relleno dice «Mixto»; elijo un color y cambian las cinco; ⌘Z las devuelve a la vez. Radio muestra 12 porque coincide.

## Estados
- **Vacío**: recuadro con ámbito sin hijos que tocar → no cambia la selección (o la `base` con Mayús). Seleccionar similares sin coincidencias → toast. Lote que vacía un grupo → el grupo desaparece de Capas y del canvas.
- **Lleno/desbordado**: «N capas seleccionadas» con N grande; el resumen por tipo se trunca con `truncate` en una línea (`title` con el texto completo). Grupo con 300 hijos: normalización O(n) por lote (sin medir).
- **Mixto**: placeholder «Mixto» (`text-muted`), campo vacío; `SelectInput` con «Mixto» en el disparador; `Segmented` sin opción marcada.
- **Error**: agente que manda `fill` a un grupo → error del lote con el texto de D1 (nada se aplica). Agrupar elementos de padres distintos → el mensaje de siempre («para agrupar, los elementos deben tener el mismo padre»).
- **Anchos mínimos**: panel derecho a 320 px con selección múltiple → sin desbordar (`scrollWidth ≤ clientWidth`).
- **Reduced motion**: nada nuevo se anima en canvas; el contenido del `MultiInspector` entra con `animate-fade-in motion-reduce:animate-none` como el resto.

## Diseño visual y movimiento
- Inspector: primitivas de `ui/fields.tsx` (`Section`, `Grid`, `NumberInput`, `ColorInput`, `SelectInput`, `Segmented`); placeholder «Mixto» igual que el radio actual. Resumen y pie `text-[11px] text-muted`. «Quitar relleno» como botón de texto `text-[11px] text-accent-soft hover:underline`, `transition-colors duration-150 motion-reduce:transition-none`.
- Overlay: caja del grupo «entrado» con `border border-dashed border-accent/50` (1 px), sin animación. Recuadro de selección: el de siempre.
- Capas: icono `Group` 12 px.
- Sin transiciones nuevas en el canvas; el hover del ámbito del recuadro usa el contorno de hover existente.

## Técnico
- `core/model/group.ts` (nuevo): `GROUP_KEYS`, `isGroup`, `groupPropProblem(props): string | null` (primera clave no admitida), `normalizeGroups(doc, changed: Set<string>, warnings: string[])`.
- `core/model/{types,schema}.ts`, `core/operations/{ops,documentDelta,batchReport}.ts`: D1.
- `core/render/style.ts`, `core/export/{exportHtml,exportReact}.ts`: D2, D3.
- `core/operations/edit.ts`, `core/model/constraints.ts`, `core/operations/scale.ts`: D4, D6.
- `core/operations/similar.ts` (nuevo): D8.
- Editor: `canvas/marqueeModel.ts` (nuevo) + `Canvas.tsx` (D5); `NodeView.tsx`, `transformDrag.ts`, `groupDrag.ts`, `Overlay.tsx` (D2 canvas, D6); `inspector/MultiInspector.tsx`, `inspector/multiModel.ts` (nuevos), `Inspector.tsx`, `ui/fields.tsx`, `state/constraintActions.ts` (D7); `state/actions.ts`, `app/App.tsx`, `app/ShortcutsDialog.tsx`, `canvas/contextMenuModel.ts`, `canvas/ContextMenu.tsx` (D8, D9); `layers/LayersPanel.tsx`, `lib/doc.ts` (D10).
- Compatibilidad: documentos sin `group` → CSS, HTML y TSX byte a byte iguales (`legacy-styles.json`, `legacy-exports.json` sin regenerar); `normalizeGroups` no toca nada; `groupOps(…, "frame")` = el `false` de hoy salvo el nombre «Frame». Documentos antiguos con frames «Grupo» siguen siendo frames.
- Rendimiento: `normalizeGroups` recorre el documento una vez por lote (sin DOM). El recuadro con ámbito prueba solo hijos directos (≤ cientos de `getBoundingClientRect` por movimiento, como hoy en la raíz).
- Seguridad: nada nuevo de servidor, procesos ni disco; el tipo nuevo pasa por `propsShape`/`GROUP_KEYS` en `applyOps`, `validateDocument` y `repairDocument`.

## Tareas
Roles constructores `ui`, `ux`, `motion`. Máximo 4 por fase. Cada archivo tiene una sola tarea por fase. `Inspector.tsx`, `fields.tsx`, `constraintActions.ts` y `multiModel.ts` pasan de T4 (fase A) a T11 (fase C). `Canvas.tsx`: solo T3. Nadie toca `state/store.ts`, `services/net.ts`, `handleModel.ts`, `snap.ts`.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ui | Tipo `group`: tipos, `NODE_TYPES`, `children` en grupos, `GROUP_KEYS` en `parseNodeInput` y `repairDocument`, `group.ts` (`groupPropProblem`, `normalizeGroups`), `nodeTypes` del delta (D1) | `src/core/model/types.ts`, `src/core/model/schema.ts`, `src/core/model/group.ts` (nuevo), `src/core/operations/documentDelta.ts`, `tests/core/model/group.test.ts` (nuevo), `tests/core/model/schema.test.ts` | — |
| T2 | ux | Guías, MCP y skill pública para agentes (D11) | `src/server/api/guidelines.ts`, `src/server/mcp.ts`, `skills/jav-design/SKILL.md` | — |
| T3 | ui | Recuadro dentro de frames con ⌘ (D5): `marqueeModel.ts` y el flujo en Canvas (recuadro pendiente, ámbito, hover del ámbito) | `src/editor/features/canvas/marqueeModel.ts` (nuevo), `src/editor/features/canvas/Canvas.tsx`, `tests/editor/features/canvas/marqueeModel.test.ts` (nuevo) | — |
| T4 | ux | Inspector de selección múltiple sin grupos (D7 · selección múltiple): `multiModel.ts` (valor común, resumen, visibilidad de secciones, ops del lote), `MultiInspector.tsx`, enrutado en `Inspector.tsx`, `SelectInput` con `placeholder`, `sizeOps`/`updateMany` en `constraintActions.ts` | `src/editor/features/inspector/multiModel.ts` (nuevo), `src/editor/features/inspector/MultiInspector.tsx` (nuevo), `src/editor/features/inspector/Inspector.tsx`, `src/editor/ui/fields.tsx`, `src/editor/state/constraintActions.ts`, `tests/editor/features/inspector/multiModel.test.ts` (nuevo) | — |
| T5 | ui | Render y exportación del grupo (D2 sin la parte de canvas, D3); `parentLayoutOf` → `"group"`, `defaultSize` | `src/core/render/style.ts`, `src/core/export/exportHtml.ts`, `src/core/export/exportReact.ts`, `tests/core/render/style.test.ts`, `tests/core/export/exportReact.group.test.ts` (nuevo) | T1 |
| T6 | ui | `applyOps`: grupos como padre, `update` con claves no admitidas, `normalizeGroups` al final del lote, etiqueta «grupo» (D1) | `src/core/operations/ops.ts`, `src/core/operations/batchReport.ts`, `tests/core/operations/ops.group.test.ts` (nuevo) | T1 |
| T7 | ui | `groupOps(kind)`, `ungroupOps` de grupos, `pasteOps` en grupos (D4); `constraintPatches` con grupos y `scaleAll` (D6); `scale.ts` sin `width/height` en grupos | `src/core/operations/edit.ts`, `src/core/model/constraints.ts`, `src/core/operations/scale.ts`, `tests/core/operations/edit.test.ts`, `tests/core/model/constraints.test.ts`, `tests/core/operations/scale.test.ts` | T1 |
| T8 | ui | `similarIds` (D8) | `src/core/operations/similar.ts` (nuevo), `tests/core/operations/similar.test.ts` (nuevo) | T1 |
| T9 | ui | Grupos en el canvas (D2 canvas, D6): `pointer-events` y `parentLayoutOf` en `NodeView`, redimensionar grupos (una y varias capas) que escala hijos sin `width/height`, caja discontinua del grupo «entrado» | `src/editor/features/canvas/NodeView.tsx`, `src/editor/features/canvas/transformDrag.ts`, `src/editor/features/canvas/groupDrag.ts`, `src/editor/features/canvas/Overlay.tsx`, `tests/editor/features/canvas/groupDrag.test.ts` | T5, T7 |
| T10 | ux | Acciones y atajos (D8, D9): `group(kind)`, `ungroup` de grupos, `selectSimilar` con toasts, ⌘G/⌥⌘G/⇧⌘G/⌥⌘A, menú contextual, tabla de atajos | `src/editor/state/actions.ts`, `src/editor/app/App.tsx`, `src/editor/app/ShortcutsDialog.tsx`, `src/editor/features/canvas/contextMenuModel.ts`, `src/editor/features/canvas/ContextMenu.tsx`, `tests/editor/features/canvas/contextMenuModel.test.ts` | T7, T8 |
| T11 | ux | Inspector de grupo y de hijos de grupo; grupos en la selección múltiple (D7): secciones del grupo, W/H que escala, `SizeInput noFill`, `ThemeSection` en grupos, `commitSize`/`sizeOps` con grupos | `src/editor/features/inspector/Inspector.tsx`, `src/editor/features/inspector/AppearanceSection.tsx`, `src/editor/features/inspector/multiModel.ts`, `src/editor/features/inspector/MultiInspector.tsx`, `src/editor/ui/fields.tsx`, `src/editor/state/constraintActions.ts`, `tests/editor/features/inspector/multiModel.test.ts` | T4, T7 |
| T12 | ux | Capas (D10): icono, «Grupo», soltar dentro de un grupo con x/y medidos | `src/editor/features/layers/LayersPanel.tsx`, `src/editor/lib/doc.ts` | T1 |
| T13 | ui | Estados de ui-shots (abajo); skills jav-app-ui (Inspector múltiple, «Mixto», caja del grupo) y jav-app-ux (grupos, recuadro con ⌘, similares, atajos); AGENTS.md: una línea en Convenciones («Grupos: `type: "group"` sin caja propia (`core/model/group.ts`: `GROUP_KEYS`, `normalizeGroups` al final de cada lote); hijos con x/y relativos, render en rejilla de una celda. Spec 016.») | `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md`, `AGENTS.md` | T3, T9, T10, T11, T12 |
| T14 | motion | Revisión: `animate-fade-in motion-reduce:animate-none` en el contenido del `MultiInspector`; «Quitar relleno» con `transition-colors duration-150 motion-reduce:transition-none`; caja discontinua y recuadro sin transición | (solo clases) `MultiInspector.tsx`, `Overlay.tsx` | T9, T11 |

**Fase A en paralelo: T1, T2, T3, T4 · Fase B en paralelo: T5, T6, T7, T8 · Fase C en paralelo: T9, T10, T11, T12 · Fase D en paralelo: T13, T14.**

(T2 escribe guías a partir de D1/D11 sin depender del código. T3 y T4 no necesitan el tipo nuevo: el recuadro mira `frame` y, cuando exista, `group` comparando `type` con la lista `CONTAINER_TYPES = ["frame", "group"]` tipada como `string[]` hasta la fase B — sin `any`, ya compila con el tipo nuevo. T7 cambia la firma de `groupOps`; su único llamador del editor (`actions.ts`) lo actualiza T10 en la fase C: hasta entonces T7 deja un wrapper `groupOps(doc, ids, bounds, autoLayout: boolean | GroupKind)` que acepta ambos (`true` → `"autoLayout"`, `false` → `"frame"`) y T10 lo usa con el tipo nuevo. T12 solo necesita el tipo, por eso va en C con hueco libre. T14 toca archivos de T9/T11 en otra fase.)

### Pruebas (`node:test`, en `tests/`)
- `core/model/group.test.ts` (T1): `groupPropProblem` (admitidas → null; `fill`, `width`, `layout` → mensaje); `normalizeGroups`: min (−20, 10) → hijos desplazados y grupo +(−20, 10); hijos ocultos no cuentan pero se desplazan; sin hijos visibles no cambia; grupo vacío borrado con aviso y `changed`; anidados en post-orden (el interior primero); grupo en flujo de auto layout solo mueve hijos; grupo girado 90° con hijos numéricos: el punto visual de un hijo no se mueve (±0.01); documento sin grupos idéntico (`deepEqual`).
- `core/model/schema.test.ts` (T1): `{type:"group", children:[…]}` válido; `group` con `fill` o `width` rechazado con el texto de D1; `text` con `children` sigue rechazado; `repairDocument` quita `fill` de un grupo; `validateDocument` de un documento legacy sin cambios.
- `core/render/style.test.ts` (T5): instantánea legacy intacta; grupo libre → `position:absolute; left; top; display:grid; width:max-content; height:max-content`, sin `background` aunque traiga `fill` en crudo; hijo de grupo → `gridArea: "1 / 1"`, `marginLeft`/`marginTop` (ausentes si 0), sin `left/top`; `fill` en grupo → `fit-content`; grupo oculto → `display:none` sin `grid`; `exportHtml` de un grupo contiene `display:grid`.
- `core/export/exportReact.group.test.ts` (T5): grupo libre → `absolute left-[…] top-[…] grid w-max h-max`; hijo → `relative col-start-1 row-start-1 self-start justify-self-start ml-[12px]`; grupo en flex → `relative shrink-0 … grid`; `legacy-exports.json` intacta (`export.test.ts`).
- `core/operations/ops.group.test.ts` (T6): `insert` dentro de un grupo; `move` a un grupo; `update` de un grupo con `width: 10` → error del lote con el texto de D1 y documento sin cambios; con `width: null` → ok; lote que mueve el último hijo fuera → grupo borrado y aviso en `warnings`; normalización tras `update` de un hijo a x −30; `insert` en un `text` → «solo los frames y los grupos contienen hijos».
- `core/operations/edit.test.ts` (T7): pruebas actuales con `"frame"`/`"autoLayout"` (o el booleano) sin otros cambios salvo el nombre «Frame»; `"group"` en raíz (x/y del grupo = AABB, hijos relativos); en auto layout con hijos en flujo (grupo sin x/y, hijos con x/y medidos); con `absolute` en auto layout (grupo `absolute: true`); `fill` → número medido; `ungroupOps` de un grupo libre y de uno girado (centro visual conservado).
- `core/model/constraints.test.ts` (T7): `constraintPatches` de un grupo 200×100 → 400×100: hijos x×2, ancho×2, texto hug solo x; frame dentro de grupo aplica sus constraints a sus hijos; `scaleAll` en un frame ignora `constraintX` de los hijos; pruebas de 015 sin tocar.
- `core/operations/scale.test.ts` (T7): escalar un grupo ×2 → sin `width/height` en el grupo, hijos escalados.
- `core/operations/similar.test.ts` (T8): cada fila de la tabla de D8; semillas mezcladas (unión); ocultos/bloqueados fuera; otra página fuera; semillas `a/b` ignoradas; orden de documento.
- `editor/features/canvas/marqueeModel.test.ts` (T3): `marqueeScope` (fondo de tarjeta → tarjeta; rect en tarjeta → tarjeta; hijo de instancia → contenedor de la instancia; hoja en raíz → null; grupo → grupo); `marqueeCandidates` sin bloqueados; `hitIds` con rectángulos inyectados (intersecan, tocan borde, 0×0 fuera).
- `editor/features/inspector/multiModel.test.ts` (T4, amplía T11): `sharedValue` (igual, distinto → mixto, ausente = defecto); resumen «2 rectángulos · 1 texto» y plurales; visibilidad de secciones por combinación (X/Y solo si todas libres, Relleno no con texto/grupo, Texto solo textos, Radio solo tipos con radio); `updateManyOps(ids, {fill:"#fff"})` → un update por id (también `a/b`); vacío → sin ops. (T11): grupos sin Relleno; W de un grupo → patches de hijos y nada de `width` en el grupo.
- `editor/features/canvas/groupDrag.test.ts` (T9): `resizePatch` de un grupo con contexto inyectado → patch del grupo sin `width/height` + hijos escalados; `groupPatchesFor` con un grupo en la selección.
- `editor/features/canvas/contextMenuModel.test.ts` (T10): «Envolver en frame» con `Alt+Meta+G`; «Desagrupar» en grupo; «Seleccionar similares» con `Alt+Meta+A` y deshabilitado dentro de instancias.

### Estados de `scripts/ui-shots.ts` (T13)
Cada uno siembra por RPC, comprueba con `expect` y limpia (reutiliza `seedRot`, `handleDrag`, `handlesOf`, `takeOps`, `zoomOf`):
- `marquee-in-frame`: frame 600×400 con cuatro rects; ⌘+arrastrar desde el fondo del frame sobre dos → selección = esos dos; Mayús+⌘ suma un tercero; ⌘clic sin mover → selección profunda; arrastrar sin ⌘ el fondo del frame lo mueve (sin regresión).
- `marquee-nested`: tarjeta dentro de un frame; ⌘+arrastrar desde dentro de la tarjeta → solo hijos de la tarjeta; el contorno de hover marca la tarjeta durante el arrastre.
- `group-create`: tres rects libres, ⌘G → un lote «Agrupar» con `insert` `type: "group"`; Capas muestra «Grupo» con icono; la caja del grupo = unión de los tres (±1 px); clic en un hijo selecciona el grupo; doble clic, el hijo; Esc, el grupo; un clic en el hueco entre hijos no elige el grupo.
- `group-wrap-frame`: ⌥⌘G → `type: "frame"` llamado «Frame» del tamaño de la selección.
- `group-normalize`: hijo arrastrado 50 px a la izquierda del borde → tras soltar, `x` del grupo −50 y mínimo de los hijos = 0; los otros hijos no se mueven en pantalla (±1 px).
- `group-resize`: tirador `se` de un grupo (+100, +50) → hijos escalados, el grupo sigue sin `width/height` en el documento; ⌘Z en un paso.
- `group-ungroup`: ⇧⌘G de un grupo y de un grupo girado 30° → hijos en el mismo sitio (±1 px).
- `group-in-autolayout`: grupo dentro de un auto layout vertical ocupa la altura de la unión (el hermano de debajo empieza tras él).
- `group-export`: `jav_export_html` con `display:grid` en el grupo y `grid-area:1 / 1` en hijos; `exportReact` con `grid w-max h-max` y `col-start-1 row-start-1`; `jav_screenshot` del grupo igual al canvas.
- `group-inspector`: grupo seleccionado → sin «Relleno», «Borde», «Efectos», «Auto layout»; W/H con el tamaño medido; W ×2 escala los hijos en un lote; hijo de grupo sin «Llenar» en W.
- `group-agent`: RPC `batch` con `{type:"group", children:[…]}` válido; con `fill` → error con el texto de D1; `update` `width` a un grupo → error; lote que vacía un grupo → `warnings` con «vacío: se borró».
- `select-similar`: tres instancias de A, dos de B y textos 14/400 y 18/700; ⌥⌘A con una de A → las tres; con un texto 14/400 → los 14/400; sin más coincidencias → toast «No hay más capas parecidas en esta página.»
- `multi-inspector`: tres rects con rellenos distintos y radio 8 → Relleno «Mixto», Radio 8; elegir color → un lote «Editar selección» con tres `update`; ⌘Z revierte los tres; X «Mixto»; escribir X 40 → las tres a 40.
- `multi-inspector-text`: dos textos 14/18 → Tamaño «Mixto»; 16 → ambos 16; Alineación sin marcar si difieren.
- `multi-inspector-narrow`: panel derecho a 320 px con selección múltiple → sin desbordar (`scrollWidth ≤ clientWidth`), resumen truncado con `title`.

## Criterios de aceptación
- [ ] **Compatibilidad**: `legacy-styles.json` y `legacy-exports.json` sin regenerar; documentos sin grupos idénticos tras un lote; pruebas de 013/014/015 sin tocar (salvo el nombre «Frame» de `groupOps` libre).
- [ ] `group` en modelo, validación (insert/replace/update/documento/repair), canvas, HTML y React; caja = unión de hijos, recalculada al final de cada lote; grupos vacíos se borran con aviso.
- [ ] ⌘G crea `group`, ⌥⌘G envuelve en frame, ⇧⌘G desagrupa ambos sin mover nada; menú y tabla de atajos al día.
- [ ] Clic, doble clic, Esc, mover, redimensionar (escala), Escala y desagrupar de grupos como en D6.
- [ ] ⌘+arrastrar selecciona dentro del contenedor bajo el puntero; ⌘clic sigue siendo profundo; arrastre normal sin regresión.
- [ ] Seleccionar similares con los criterios de D8 (⌥⌘A y menú).
- [ ] Inspector múltiple con «Mixto», un solo lote por cambio y un solo ⌘Z.
- [ ] Agentes: guías, MCP y skill describen `group`; `jav_search_nodes` filtra por `group`.
- [ ] `npm run typecheck && npm test` limpios (incluido `architecture.test.ts`); estados de T13 sin errores de JS; `Inspector.tsx` ≤ ~260 líneas; `Canvas.tsx` crece ≤ ~40 líneas (lógica en `marqueeModel.ts`).
- [ ] TASKS.md 1.7 marcado con el commit; skills y AGENTS.md al día.

## Preguntas abiertas
Ninguna bloquea. Decisiones reversibles:
1. **La caja del grupo es la unión de las cajas sin girar de los hijos** (lo que calcula el layout CSS), no de las visuales: un hijo girado puede asomar fuera del recuadro del grupo. Figma usa las visuales; cambiarlo exigiría medir en `core`.
2. **Normalización de grupos girados con hijos sin tamaño numérico** (texto hug): compensa solo `M·d`; puede quedar un pequeño desplazamiento si cambia la extensión del grupo en el mismo lote.
3. **Redimensionar un grupo escala su contenido** (como Figma), y los textos `hug` solo se recolocan (no cambian de tamaño de letra).
4. **Grupos vacíos se borran solos** al final del lote con un aviso, en vez de dar error (así borrar el último hijo desde el editor funciona).
5. **Criterios de «similares»** (D8): instancia por componente, texto por familia/tamaño/peso, formas por relleno+borde+radio, grupos por nombre. Alternativa: un submenú con criterios («mismo relleno», «mismo componente»…).
6. **Recuadro con ámbito = hijos directos** del contenedor bajo el puntero (no nietos). Figma con ⌘ selecciona lo más profundo; aquí se prefiere el mismo nivel para que la selección sea agrupable y alineable.
7. **Edición múltiple limitada** a posición, tamaño, rotación, opacidad, radio, fusión, relleno simple y texto básico; bordes, efectos y auto layout siguen capa a capa.
8. **⌥⌘G nombra «Frame»** al frame envolvente (antes «Grupo»), para no confundirlo con el tipo nuevo.
