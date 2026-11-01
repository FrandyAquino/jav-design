# 030 · Slots de componentes

Pedido: TASKS.md · Sprint 5 · 5.1 «Slots» (`core` `editor`), pista B · Componentes: marcar un frame vacío de un componente como slot («Convertir en slot», menú contextual + Inspector); la instancia rellena el slot con su propio contenido; el slot declara componentes sugeridos que el editor ofrece para insertar; indicador visual del slot en el canvas; exportación HTML y React coherente; agentes por `jav_batch_design` y las guías.

Numeración: 030 (fijada por el encargo). Worktree `~/.jav-design/factory/20261031-2232`, rama `factory/task-20261031-2232`. Modo autónomo: sin persona; las decisiones están abajo, sin preguntas bloqueantes.

Trabajo en paralelo con otra pista: `src/server/api/rpc.ts`, `src/server/mcp.ts`, `src/server/api/guidelines.ts`, `src/core/model/types.ts`, `src/core/model/schema.ts`, `src/editor/state/store.ts`, `src/editor/features/inspector/Inspector.tsx`, `src/editor/features/canvas/contextMenuModel.ts`, `scripts/ui-shots.ts`, `AGENTS.md`, `TASKS.md`, `.claude/skills/*` y `skills/jav-design/SKILL.md` solo reciben cambios **aditivos y acotados** (líneas nuevas, una clave más en un objeto, un `import` y un montaje). La lógica nueva va en módulos nuevos. `store.ts` no se toca.

Estado de partida (código leído el 2026-10-31 sobre `43aaf8a`):
- Instancia = `type: "instance"`, `ref`, `overrides: Record<idInterno, Partial<NodeProps>>`. `expandInstance` (`core/render/resolve.ts`) clona el componente con ids `instancia/idOriginal`, aplica props de raíz (`INSTANCE_PROPS`) y overrides, y expande instancias anidadas. Hoy **ninguna instancia tiene `children`**: `parseNode` (`schema.ts:399`) solo deja `children` a frame y group, y `containerOf` (`ops.ts:286`) rechaza cualquier padre que no sea frame o group.
- Selección por DOM: `idPath` (`lib/dom.ts`) sube por `[data-jav-id]`; `pick` (`Canvas.tsx:53`) elige según la selección y `parentIdOf` (padre en el DOM). Los ids con `/` se tratan como internos de instancia en el menú contextual (`inside`), en `clickTarget` y en `alignBlocker`.
- `exportReact` ya genera componentes: `spec()` saca props de texto, `callable()` decide si una instancia es una llamada `<Card title="…" />` y `componentSource()` escribe la función. `exportHtml` expande cada instancia con `expandInstance` y recorre lo expandido (las instancias anidadas también).
- **`scripts/ui-shots.ts` no compila en `HEAD`** (`6260:21: Expected ";" but found ":"`: el bloque de estados de la spec 021 quedó dentro de una función tras la fusión `ea6bb2b`). Por eso no hay capturas de partida; ver Riesgos.

## Objetivo
Que un componente tenga huecos que cada instancia rellena con lo suyo (una tarjeta con cuerpo libre, un diálogo con acciones propias, una lista con filas), sin desvincular la instancia ni duplicar componentes por cada variación. El contenido de un slot son capas normales: se seleccionan, se editan, se borran y se deshacen como cualquier otra, y llegan igual a la exportación y a los agentes.

Fuera de alcance (con motivo):
- **Contenido por defecto en el slot del componente.** Un slot es un frame vacío en el componente (D2): sin contenido por defecto no hay que decidir cuándo se sustituye ni exportar `children ?? …`. Se puede añadir después sin migración.
- **Rellenar slots de instancias anidadas desde fuera** (`card/inner/slot`): el contenido vive como hijo real de una instancia real. Una instancia anidada se rellena en el componente que la contiene.
- **Límites por slot** (mínimo/máximo de hijos, tipos permitidos): `suggested` solo **sugiere**, no restringe.
- **Pegar dentro de un slot vacío seleccionado** (⌘V con `inst/slot` seleccionado): se pega donde hoy. Pegar con **contenido** de un slot seleccionado sí cae en su slot (lo da `parentIdOf`, ver D6).
- **Variantes y props de componente** (5.2) e intercambio de instancia.
- Atajo de teclado para «Convertir en slot»: es una acción poco frecuente; va en el menú contextual y en el Inspector.

## Decisiones tomadas

### D1 · Modelo de datos (`types.ts`, `schema.ts`; aditivo)
```ts
// types.ts · en NodeProps (T1)
/** Solo frames dentro de un componente (spec 030): el frame es un hueco que rellena cada instancia. */
slot?: SlotDef;
/** Solo hijos directos de una instancia: id del frame slot (del componente) donde se pinta. */
slotOf?: string;

export interface SlotDef {
  /** Ids de componentes (reusable) que el editor ofrece para insertar; máx. 8, sin repetir, nunca el propio. */
  suggested?: string[];
}
```
- **Por qué `slot: {}` y no `slot: true` + `slotSuggested`:** una sola clave en `propsShape`, en `update` (`slot: null` lo quita) y en los parches; el objeto deja sitio a límites futuros sin claves nuevas sueltas.
- **El contenido del slot son hijos reales de la instancia** (`instance.children`), cada uno con `slotOf`. Así `walk`/`locate`, ids únicos (`collectIds`), clonado, `duplicate`/`repeat`, `delete`, deshacer, puntos de control (`revert.ts`), zonas de agentes (`zones.ts`: el contenido de una instancia de su zona está dentro de la zona) y el borrado con «Deshacer» del aviso funcionan sin cambios, y el contenido conserva **sus ids reales** (no `inst/…`): se edita con `update` normal, no con overrides.
- `schema.ts` (aditivo): `slot: z.object({ suggested: z.array(nodeId("id de componente inválido")).max(MAX_SLOT_SUGGESTED, "máximo 8 componentes sugeridos").optional() }).strict()` y `slotOf: nodeId("slotOf inválido")` en `propsShape`; `parseNode` deja `children` también a `instance` (mensaje nuevo: `solo los frames, los grupos y las instancias pueden tener children`); `slot` y `slotOf` **no** entran en `OverridePatchSchema` (se excluyen como `overrides`). `repairDocument` borra un `slot`/`slotOf` inválido al cargar sin impedir abrir.
- Orden: `instance.children` es una lista plana; el orden dentro de un slot es el de los hijos con ese `slotOf`.

### D2 · Reglas (puras en `core/model/slots.ts`, aplicadas al final de cada lote)
Un slot válido es un `frame` con `slot`, **descendiente estricto** de un componente (`reusable: true`; el dueño es el ancestro `reusable` más cercano), que no es él mismo `reusable`, que no está dentro de otro slot y que **no tiene hijos**. Los slots de un componente son los suyos en orden de documento, sin entrar en componentes anidados (estos tienen los suyos).

`applyOps` llama a `checkSlots(doc, ctx.marked)` tras `checkOverrideTypes` y antes de `normalizeVectors`. Un problema que afecta a un nodo tocado en el lote es **error** (`JavOpError` con su op); uno que el lote causa sin tocarlo directamente (borrar o quitar un slot que tenía contenido, cambiar `ref`) es **aviso**. Mensajes exactos (agentes; llevan ids porque los agentes trabajan con ids):

| Caso | Tipo | Texto |
|---|---|---|
| `slot` en algo que no es frame | error | `slot: solo un frame puede ser slot (tipo "<tipo>")` |
| `slot` fuera de un componente o en su raíz | error | `slot: «<nombre>» no está dentro de un componente; un slot es un frame de dentro de un frame con "reusable": true` |
| slot dentro de otro slot | error | `slot: «<nombre>» está dentro del slot «<otro>»; no se anidan slots` |
| hijos en un slot del componente | error | `«<slot>» es un slot: déjalo vacío; su contenido lo pone cada instancia (insert con parent "<idInstancia>/<idSlot>")` |
| `suggested` con algo que no es componente | error | `slot.suggested: "<id>" no es un componente (reusable: true)` |
| `suggested` con el propio componente | error | `slot.suggested: un slot no puede sugerir su propio componente («<nombre>»)` |
| hijo de instancia sin slot válido (tocado) | error | `«<nombre>» está dentro de la instancia «<inst>» sin un slot válido; usa parent "<inst>/<slot>" (slots: <ids>)` · sin slots: `«<comp>» no tiene slots: sus instancias no admiten contenido propio` |
| `slotOf` fuera de una instancia | aviso | `slotOf ignorado en «<nombre>»: no está dentro de una instancia` (se borra) |
| contenido huérfano (su slot ya no existe) | aviso | `«<inst>» tiene <n> capas en un slot que ya no existe ("<idSlot>"): no se ven; muévelas o bórralas` |
| slot vacío con un eje `hug` | aviso | `«<slot>» es un slot con <ancho/alto> "hug": vacío mide 0 en el componente y en las instancias sin contenido; dale un tamaño fijo o "fill"` |

El contenido huérfano **se conserva** (no se borra ni se pinta): es recuperable con ⌘Z, volviendo a crear el slot o moviéndolo. Lo avisan el lote, Capas y el Inspector.

### D3 · Lotes: `parent: "<instancia>/<slot>"` (`ops.ts`, sin herramientas MCP nuevas)
- `insert`, `move`, `duplicate` y `repeat` aceptan como `parent` la forma **`"<idInstancia>/<idSlot>"`** (también `"@alias/<idSlot>"`): el nodo se coloca en `instance.children` con `slotOf = idSlot`. `index` es la posición **dentro de ese slot** (0 = primero del slot); se traduce a índice plano con `flatSlotIndex`. Es el mismo id que ve el agente en `jav_get_nodes` con `resolveInstances` y que tiene el frame slot en el canvas (`data-jav-id`), así que «insertar en lo que veo» funciona tal cual.
- `parent: "<idInstancia>"` a secas: vale si el nodo trae un `slotOf` válido (reinsertar de un aviso o de `revert`, que guardan las props) o si el componente tiene **un solo slot** (se pone ese). Con varios y sin `slotOf`: error `«<inst>» tiene varios slots; usa parent "<inst>/<slot>" (slots: body, footer)`. `index` con el id a secas es plano (como hoy).
- `"<a>/<b>/<c>"` (slot de una instancia anidada): error `solo se rellenan los slots del componente de la instancia; los de una instancia anidada se rellenan en su componente`.
- `move` a un contenedor que no es instancia **borra `slotOf`** sin aviso (sacar contenido de un slot); `move` entre slots de la misma instancia lo cambia. `update { slotOf: "footer" }` también vale (se valida al final).
- `boolean` sobre contenido de un slot: el resultado hereda el `slotOf` del operando de arriba. `delete` del slot o `update { slot: null }`: aviso de huérfanos (D2).
- `replace` de una instancia sin `children` en el nodo nuevo descarta su contenido (como cualquier `replace`).
- Desvincular (`detachOps`, `edit.ts`): la copia **conserva los ids reales** del contenido (no los regenera) y quita `slot` y `slotOf` de todo el subárbol; el contenido huérfano no pasa a la copia.
- `edit.ts` (agrupar, envolver en frame/auto layout, desagrupar, ordenar): si las capas son contenido de un slot, el padre de las ops es `containerRefOf(doc, id)` (= `"<inst>/<slot>"`) y `arrangeOps` ordena **dentro del slot**. Capas de slots distintos → `groupOps`/`alignBlocker` devuelven «Elige capas del mismo slot».
- `scale.ts`: escalar una instancia escala también su contenido (son nodos reales: se recorren `instance.children` con las reglas de siempre).
- `catalog.ts` (`dropTarget`/`clickTarget`): soltar o insertar desde Librerías sobre un slot de una instancia (`inst/slot` en el `idPath`) devuelve `parent: "inst/slot"` con `index` del slot (auto layout) o x/y relativos al frame slot (libre). Sobre un slot del **componente** no se inserta (sigue al contenedor de fuera).

### D4 · Render: `expandInstance` coloca el contenido (`resolve.ts`)
Tras clonar, expandir anidadas y aplicar overrides (orden actual), para cada slot del componente con contenido, los `children` del frame slot clonado (`inst/slot`) pasan a ser los hijos de la instancia con ese `slotOf`, **las mismas referencias del documento** (solo lectura: `expandInstance` nunca muta el documento ni los nodos de contenido; una prueba congela el documento). Se colocan al final para que ni `expandNested` ni los overrides los toquen. El contenido no se prefija: en el canvas su `data-jav-id` es su id real. Huérfanos: no se colocan. El frame slot clonado conserva `slot` (lo lee el canvas para el indicador).
- Consecuencias, sin código nuevo: `NodeView` pinta el contenido dentro del frame slot con el `parentLayout` del slot y los modos de tema de su cadena; `exportHtml` lo exporta en su sitio (su `render` ya expande instancias en cualquier nivel); `findResolved` de un id de contenido lo encuentra con `locate`.
- `modesAt` (`theme.ts`): para un nodo de contenido, los modos heredados son los de `slotHostId(doc, id)` (`inst/slot`, que recorre instancia ⊕ componente ⊕ ancestros del slot), igual que se pintan.
- **Padre de layout:** `layoutParentOf(doc, id)` devuelve el frame slot expandido para el contenido (si no, el padre real de `locate`). Lo usan quienes deciden «¿libre o en flujo?»: `isAbsolute` (`lib/doc.ts`), `showAbsoluteSwitch`/`showConstraints` (`layoutChildModel.ts`), `alignBlocker`/`alignOps` (`edit.ts`), `placeIn` (`catalog.ts`). x/y del contenido son relativos al frame slot (como se pinta).

### D5 · Exportación React (`exportReact.ts`)
- `spec(compId)` añade `slotProps: Map<idSlot, prop>`: con **un** slot, `children`; con varios, `camel(nombre ?? id)` válido como identificador (`/^[A-Za-z_$][\w$]*$/`), sin chocar con props de texto, `className` ni `children` ni palabras reservadas (sufijo `Slot`, luego `2`, `3`…). Tipo `ReactNode`; si algún componente exportado tiene slots, la cabecera lleva `import type { ReactNode } from "react";`.
- `componentSource`: el frame slot se escribe con sus clases y dentro `{children}` / `{cuerpo}` (nunca vacío autocerrado).
- Llamada (`callable` sigue igual: solo textos en overrides y sin props de raíz): el contenido va como hijos (`<Card title="…">…</Card>`) o como prop JSX (`acciones={<>…</>}`), generado con `this.node(k, parentLayoutOf(frameSlot), …)` y los modos de su slot. Un slot sin contenido no pasa la prop.
- Instancia no llamable (overrides en otros hijos, tema propio…): sale expandida, con el contenido ya colocado por `expandInstance`. Huérfanos: no se exportan.
- `exportReact(doc, idDeContenido)` usa `modesAt(doc, slotHostId)` como modos heredados. HTML: sin cambios de código; `fonts.ts` incluye las familias del contenido (prueba).

### D6 · Selección y canvas
- **Clic y doble clic:** clic en el contenido de un slot elige la instancia (como hoy, es la capa de fuera); **doble clic** elige directamente la capa de contenido de primer nivel bajo el puntero (salta los internos `inst/…` entre la instancia y el contenido); dentro del contenido se baja como en cualquier frame. Clic en la zona vacía de un slot con la instancia seleccionada elige el frame slot interno (`inst/slot`) y el Inspector muestra ese slot. Lógica pura en `canvas/slotPick.ts` (`collapseSlotPath(doc, path)`), usada por `pick`.
- Hermanos: con contenido seleccionado, un clic en otro contenido del mismo slot lo elige (su padre en el DOM es `inst/slot`, como hoy con `parentIdOf`).
- Arrastrar para reordenar dentro de un slot con auto layout → `move` con `parent: "inst/slot"` e índice del slot. Mover libre, tiradores, imanes y Escala sobre contenido: como cualquier capa (sus x/y son del frame slot).
- `isAbsolute(doc, id)` mira `layoutParentOf` (D4).

### D7 · Indicador del slot en el canvas (`canvas/SlotOverlay.tsx`, chrome, no contenido)
- `NodeView` marca el `div` de un frame con `slot` con `data-jav-slot="<idSlot>"` y, si no tiene hijos, `data-jav-slot-empty=""`. Nada más cambia en el nodo (ni estilo ni tamaño): canvas, capturas (`jav_screenshot`) y exportación son idénticos con o sin slots.
- `SlotOverlay` (montado por `Overlay`, `aria-hidden`, `pointer-events-none`, `data-jav-ignore`) mide los `[data-jav-slot]` de la página visible con `orientedRect` (como `GroupZoneOutlines`) y pinta:
  - **Slot vacío** (en el componente y en instancias sin contenido): caja `border border-dashed border-component/70 bg-component/10 rounded-[2px]` encima del frame; si en pantalla mide ≥ 72 × 24 px, etiqueta centrada `SquareDashed` 12 + nombre del slot en 11 px 500 `text-component` (`truncate`, máx. el ancho de la caja − 8 px). Entre 24 × 16 y 72 × 24, solo la caja. Más pequeño, nada.
  - **Slot con contenido:** nada, salvo con la instancia (o algo de dentro) seleccionada o con hover: contorno `border border-dashed border-component/50` sin etiqueta.
  - Con la herramienta Interactuar, ni cajas ni contornos.
- Sin transiciones ni animaciones (es canvas, jav-motion). Tope: los 200 primeros slots de la página; se recalcula con la cámara, el documento y la página (`observeCanvas`), nunca en cada `pointermove`.

### D8 · Inspector: sección «Slot» / «Slots» (`inspector/SlotSection.tsx`)
Se monta una vez en `Inspector.tsx`, justo tras `ThemeSection` (una línea aditiva); decide sola si se pinta (lógica en `slotSectionModel.ts`). Cuatro casos:
1. **Frame dentro de un componente, sin slot** (no la raíz): sección «Slot» con el botón «Convertir en slot» (`h-7 bg-field`, `SquareDashed` 13) y la nota 11 px `text-muted` «Cada instancia pondrá aquí su propio contenido.». Si `slotProblem` da motivo, el botón va `aria-disabled` + `opacity-40 cursor-not-allowed` con el motivo en `data-tip` y la nota. Fuera de componentes, la sección no aparece.
2. **Frame slot del componente:** sección «Slot» con acción «Quitar slot» (`IconButton` `Minus` 12). Cuerpo: nota «Las instancias rellenan «Cuerpo» con su contenido.»; «Componentes sugeridos» (11 px 500 `text-muted`); una fila `h-7` por sugerido (`Component` 12 `text-component` · nombre 12 px `truncate` + `data-tip` · `X` 12 `size-6` «Quitar «Botón» de sugeridos»); sin sugeridos, «Sin sugeridos: las instancias pueden insertar cualquier componente.»; al pie «Añadir sugerido» (texto `text-[11px] text-accent-soft hover:underline`, como «+ Mín./máx.») que abre un `Popover role="menu"` `align="left"` `w-[240px] max-h-[280px] overflow-y-auto` con los componentes del documento (sin el propio ni los ya sugeridos; `menuitem` `h-7`, `Component` 12 + nombre + página 11 px `text-muted`). Con 8: deshabilitado con «Máximo 8 sugeridos». Sin más componentes: deshabilitado con «No hay más componentes en el documento».
3. **Instancia cuyo componente tiene slots:** sección «Slots», una fila `h-8` por slot: nombre 12 px `truncate` · estado 11 px `text-muted tabular-nums` («Vacío» / «1 capa» / «3 capas») · botón «Insertar» (`h-6 px-2 text-[11px]`, `Plus` 12, `aria-label` «Insertar en «Cuerpo»», `aria-haspopup="menu"`). El menú (`Popover role="menu"` `align="right"` `w-[240px] max-h-[280px] overflow-y-auto origin-top-right`): grupo «Sugeridos» (si hay) y grupo «Todos los componentes» (el resto, sin el componente de la instancia); cabeceras de grupo 11 px 600 `text-muted`. Elegir → un lote «Insertar en slot» (`insert` con `parent: "inst/slot"`, `{ type: "instance", ref }`), selecciona lo insertado; Esc cierra sin nada. Sin componentes: «Insertar» `aria-disabled` con «No hay componentes en el documento». Huérfanos: fila final con `AlertTriangle` 12 `text-danger` + «3 capas fuera de slot» (`data-tip` «Su slot ya no existe en el componente: no se ven. Muévelas o bórralas») y botón «Seleccionar» (`h-6 text-[11px]`).
4. **Frame slot interno seleccionado** (`inst/slot`): la misma fila del caso 3, solo para ese slot, en una sección «Slot «Cuerpo»».
- Lotes: «Convertir en slot» = `update { slot: {} }` y, si el frame está vacío con algún eje `hug`, ese eje pasa a su medida (mín. 48) en el mismo lote; «Quitar slot» = `update { slot: null }` (si alguna instancia tiene contenido en él, el botón sigue enfocable, `aria-disabled`, con «<n> instancias tienen contenido en «Cuerpo»; vacíalas antes»); sugeridos = `update { slot: { suggested } }` lote «Sugeridos del slot». Todo con `sendOps` y ⌘Z.
- `inheritedModes.ts` usa `slotHostId` para el contenido (muestras de color con los modos del slot).

### D9 · Menú contextual (aditivo en `contextMenuModel.ts`, lógica en `canvas/slotMenu.ts`)
- `MenuAction` gana `"makeSlot" | "removeSlot"`. En la sección de componente: frame dentro de un componente sin slot → «Convertir en slot» (desactivada con el motivo de `slotProblem`); frame slot → «Quitar slot» (desactivada con el mismo motivo que en el Inspector). Fuera de componentes, no aparece. Sin atajo.
- `ContextMenu.tsx` (`RUN`) llama a `convertToSlot()` / `removeSlot()` de `state/slotActions.ts`.
- Con contenido de un slot seleccionado, Copiar, Cortar, Duplicar, Borrar, Agrupar, etc. funcionan (ids reales, no `inside`).

### D10 · Capas (`layers/LayersPanel.tsx`, lógica en `layers/slotLayers.ts`)
- Una instancia con contenido tiene chevron y muestra su contenido como hijos (orden de `instance.children`). Si el componente tiene ≥ 2 slots, cada fila de contenido lleva a la derecha el nombre del slot en 11 px `text-muted` `max-w-[72px] truncate` (`data-tip` «En el slot «Cuerpo»»; nombre accesible «…, en el slot Cuerpo»). Huérfano: `AlertTriangle` 12 `text-danger` tras el nombre, fila al 60 % y `data-tip` «Su slot ya no existe: no se ve. Muévela o bórrala»; nombre accesible «…, fuera de slot».
- Soltar: «dentro» de una instancia solo si su componente tiene un slot (→ `parent: "inst/slot"`); con varios o ninguno, la instancia solo acepta antes/después (como un nodo sin hijos). Antes/después de una fila de contenido → `move` con `parent: "inst/<slotOf de la fila>"` e índice del slot. Sacar contenido a otro frame: `move` normal (el servidor borra `slotOf`). Un grupo en un slot sigue midiendo x/y como hoy.

### D11 · Agentes (guías y MCP; sin herramientas nuevas)
- `jav_get_state` → `components[]` gana `slots: [{ id, name, suggested }]` solo si el componente tiene alguno (aditivo en `rpc.ts`).
- `jav_batch_design` (`mcp.ts`, una línea en la descripción): «Slots: un frame de un componente con slot:{} (o {"suggested":["id"]}) es un hueco que rellena cada instancia: insert con parent "<instancia>/<slot>"; el contenido son capas normales con sus ids. Guía: jav_get_guidelines("components").»
- `guidelines.ts`: una línea en `OPS_REFERENCE` tras la de Componentes y un bloque «Slots» al final de `components` (texto en Técnico · Servidor). `skills/jav-design/SKILL.md`: dos líneas en la parte de componentes.
- Seguridad: nada nuevo que lance procesos ni toque disco; ver Técnico.

## Experiencia
1. **Crear el slot.** En el componente «Tarjeta», la persona selecciona el frame vacío «Cuerpo» (dentro del componente). Clic derecho → «Convertir en slot», o Inspector → «Slot» → «Convertir en slot». Un lote «Convertir en slot». En el canvas, «Cuerpo» se ve con la caja discontinua violeta y la etiqueta «Cuerpo», en el componente y en todas sus instancias (vacías). ⌘Z lo deshace.
2. **Sugerir componentes.** Con «Cuerpo» seleccionado, Inspector → «Añadir sugerido» → «Fila de lista». La lista muestra «Fila de lista» con su X.
3. **Rellenar en una instancia.** La persona selecciona la instancia «Tarjeta» en una pantalla. El Inspector muestra «Slots» → «Cuerpo · Vacío · Insertar». «Insertar» abre el menú: «Sugeridos: Fila de lista» y «Todos los componentes». Elige «Fila de lista»: aparece dentro del cuerpo de esa instancia (un lote «Insertar en slot», queda seleccionada). Otra vez → «Cuerpo · 2 capas».
   - Alternativas: con la instancia seleccionada, clic en el cuerpo vacío → se selecciona el slot interno y su Inspector ofrece «Insertar»; arrastrar un componente desde Librerías al cuerpo; en Capas, arrastrar una capa «dentro» de la instancia (si tiene un solo slot) o junto a una fila de contenido.
4. **Editar el contenido.** Doble clic en una fila dentro del cuerpo la selecciona (capa real: Inspector normal, Copiar, Borrar, ⌘D…). Esc sube a la instancia.
5. **Cambiar el componente.** Si se cambia el padding de «Cuerpo» en el componente, todas las instancias recolocan su contenido. Si se borra «Cuerpo», el lote avisa; en Capas las filas de contenido salen con el aviso «fuera de slot» y en el Inspector de la instancia «2 capas fuera de slot · Seleccionar». ⌘Z lo devuelve.
6. **Exportar.** «Copiar como React» de la pantalla: `export function Tarjeta({ titulo = "…", children, className = "…" }: { …; children?: ReactNode; … })` con `{children}` en el cuerpo, y en la pantalla `<Tarjeta titulo="…">…</Tarjeta>`. HTML: el contenido en su sitio.
7. **Agente.** `jav_get_state` muestra `slots` en «Tarjeta»; el agente inserta con `{"op":"insert","parent":"card1/card-body","node":{"type":"instance","ref":"list-row"}}`.

Copy exacto (editor):
- Menú: «Convertir en slot», «Quitar slot».
- Inspector: «Slot», «Slots», «Slot «Cuerpo»», «Convertir en slot», «Cada instancia pondrá aquí su propio contenido.», «Las instancias rellenan «Cuerpo» con su contenido.», «Componentes sugeridos», «Sin sugeridos: las instancias pueden insertar cualquier componente.», «Añadir sugerido», «Quitar «Botón» de sugeridos», «Vacío», «1 capa», «N capas», «Insertar», «Insertar en «Cuerpo»», «Sugeridos», «Todos los componentes», «N capas fuera de slot», «Seleccionar», «Quitar slot».
- Lotes (historial): «Convertir en slot», «Quitar slot», «Sugeridos del slot», «Insertar en slot».
- Motivos (`slotProblem` y otros, en `data-tip` y nota): «Solo un frame puede ser slot» · «El componente entero no puede ser slot: elige un frame de dentro» · «Solo un frame dentro de un componente puede ser slot» · «Vacía el frame: el contenido del slot lo pone cada instancia» · «Ya está dentro del slot «X»» · «Está dentro de una instancia: hazlo en el componente principal» · «Máximo 8 sugeridos» · «No hay más componentes en el documento» · «No hay componentes en el documento» · «N instancias tienen contenido en «Cuerpo»; vacíalas antes» · «Elige capas del mismo slot».
- Capas: «En el slot «Cuerpo»», «Su slot ya no existe: no se ve. Muévela o bórrala».

Teclado: el menú «Insertar» y «Añadir sugerido» son `Popover role="menu"` (flechas, Inicio/Fin, Enter, Esc devuelve el foco al disparador). Sin atajos nuevos (no cambia `ShortcutsDialog`).

## Estados
- **Documento sin slots (todos los actuales):** idéntico a hoy: ningún `data-jav-slot`, ninguna op al seleccionar, ninguna sección «Slot» fuera de frames de componentes, instancias sin chevron en Capas.
- **Slot vacío** (componente o instancia): caja discontinua + etiqueta (D7). Pequeño en pantalla: solo la caja o nada.
- **Slot con contenido:** se ve el contenido; contorno solo con la instancia seleccionada o con hover.
- **Huérfanos:** no se pintan; avisados en el lote, Capas (icono + texto) e Inspector (fila con «Seleccionar»).
- **Componente borrado:** la instancia muestra el aviso de siempre («Componente "x" no encontrado»); su contenido sigue en Capas como huérfano.
- **Sin componentes en el documento:** «Insertar» y «Añadir sugerido» deshabilitados con motivo.
- **Desbordado:** muchos slots (fila por slot, la sección crece; los menús hacen scroll a 280 px); nombres largos truncados con `data-tip`; 8 sugeridos (botón deshabilitado).
- **Anchos mínimos:** Inspector a 320 px sin scroll horizontal (nombre `truncate`, estado y botón `shrink-0`); Capas a 200 px (chip del slot se recorta antes que el nombre: `max-w-[72px]` y desaparece bajo 220 px de panel con `@container`).
- **Sin conexión:** los botones de lote siguen la regla de siempre (`sendOps` encola/rechaza igual que el resto del Inspector).
- **Interactuar (I):** sin indicadores.
- **Reduced motion:** nada se anima salvo los popovers estándar (`motion-reduce:animate-none`).

## Diseño visual y movimiento
- Color de componente para todo lo del slot: `component` (#b98cff), ya en `@theme`; sin hex ni tokens nuevos. Caja vacía `border-component/70 bg-component/10`, contorno con contenido `border-component/50`, etiqueta `text-component` 11 px 500 (sobre el lienzo; la etiqueta lleva fondo `bg-canvas/80 px-1 rounded-sm` para AA sobre cualquier diseño).
- Icono del slot: `SquareDashed` (lucide-react) 12/13 px.
- Primitivas: `Section`, `IconButton`, `Popover role="menu"`, `data-tip`, `aria-disabled`; filas `h-7`/`h-8`; botón «Insertar» `h-6` (chrome denso ≥ 24 px).
- Movimiento (jav-motion): popovers `animate-pop-in` con `origin-top-left` («Añadir sugerido», `align="left"`) y `origin-top-right` («Insertar», `align="right"`), `motion-reduce:animate-none`, salida instantánea; hover de filas y botones `transition-colors duration-150 motion-reduce:transition-none`. **Nada se anima en el canvas** (cajas, contornos, etiquetas): aparecen y desaparecen.

## Técnico

### Núcleo (`src/core`, puro) · T1
Módulo nuevo `src/core/model/slots.ts` con este contrato (firmas exactas; T2–T5 programan contra él):
```ts
import type { JavDocument, JavNode } from "./types.ts";
export const MAX_SLOT_SUGGESTED = 8;
export interface SlotInfo { id: string; name: string; suggested: string[] }
/** ¿Es un frame marcado como slot? (no comprueba que sea válido). */
export function isSlotFrame(node: JavNode | null | undefined): boolean;
/** Componente (ancestro reusable más cercano, estricto) dueño del frame `id`, o null. */
export function slotOwner(doc: JavDocument, id: string): JavNode | null;
/** Slots válidos del componente en orden de documento (sin entrar en componentes anidados). [] si no es componente. */
export function slotsOf(doc: JavDocument, compId: string): SlotInfo[];
/** Contenido de la instancia por slot válido (en orden) y lo que no tiene slot válido. */
export function slotContent(doc: JavDocument, inst: JavNode): { bySlot: Map<string, JavNode[]>; orphans: JavNode[] };
/** "inst/slot" (o "@alias" ya resuelto) → instancia y slot si es un slot válido de su componente; si no, null. */
export function parseSlotRef(doc: JavDocument, ref: string): { inst: JavNode; slot: SlotInfo } | null;
/** Para contenido de un slot: id del frame slot expandido ("inst/slot"); para lo demás, null. */
export function slotHostId(doc: JavDocument, id: string): string | null;
/** Contenedor de un nodo para ops: "inst/slot" si es contenido de un slot; si no, el id del padre (null en la raíz). */
export function containerRefOf(doc: JavDocument, id: string): string | null;
/** Padre de layout: el frame slot expandido para el contenido; si no, el padre real (null en la raíz). */
export function layoutParentOf(doc: JavDocument, id: string): JavNode | null;
/** Por qué `id` no puede pasar a ser slot (copy de UI de «Experiencia»), o null. */
export function slotProblem(doc: JavDocument, id: string): string | null;
/** Índice en `children` (plano) para la posición `index` dentro del slot; sin índice o fuera de rango, tras el último del slot (o al final). */
export function flatSlotIndex(children: readonly JavNode[], slotId: string, index?: number): number;
/** Instancias con contenido en el slot `slotId` del componente `compId` (para «Quitar slot»). */
export function instancesFilling(doc: JavDocument, compId: string, slotId: string): number;
/** Reglas de D2 para lo tocado (`touched`: id → índice de op); errores con su op, avisos sueltos. */
export function checkSlots(doc: JavDocument, touched: ReadonlyMap<string, number>): { errors: { opIndex: number; message: string }[]; warnings: string[] };
```
- `types.ts`/`schema.ts` (D1, aditivo). `ops.ts`: `containerOf` acepta instancias y `inst/slot` (D3), `materialize`/`move`/`duplicate`/`repeat`/`boolean` ponen o borran `slotOf`, `checkSlots` al final. `resolve.ts` (D4), `theme.ts · modesAt` (D4), `edit.ts` (detach, agrupar, desagrupar, ordenar, alinear; D3/D4), `scale.ts` (contenido), `catalog.ts` (D3).
- **Lo que asumía que una instancia no tiene hijos** (revisado; lo que no está aquí funciona sin cambios porque el contenido son nodos reales):

  | Sitio | Hoy | Con slots |
  |---|---|---|
  | `schema.ts · parseNode` | `children` solo en frame/group | también `instance` (T1) |
  | `ops.ts · containerOf` | rechaza instancias | instancia e `inst/slot` (T1) |
  | `ops.ts · materialize` | `children = []` solo frame/group | igual (una instancia sin contenido no lleva `children`) |
  | `resolve.ts · expandInstance` | ignora `inst.children` | los coloca en su slot (T1) |
  | `theme.ts · modesAt` / `inspector/inheritedModes.ts` | padre real | `slotHostId` (T1 / T4) |
  | `edit.ts · detachOps` | `withoutIds(expanded)` | conserva ids del contenido, quita `slot`/`slotOf` (T1) |
  | `edit.ts` agrupar/desagrupar/ordenar/alinear, `catalog.ts`, `lib/doc.ts · isAbsolute`, `layoutChildModel.ts` | padre real de `locate` | `containerRefOf` / `layoutParentOf` (T1 / T3 / T4) |
  | `scale.ts` (línea 315) | no entra en instancias | escala también `instance.children` (T1) |
  | `exportReact.ts · callable/componentSource` | sin hijos | props `children`/de slot (T2) |
  | `Canvas.tsx · pick` | baja por internos `inst/…` | `collapseSlotPath` (T3) |
  | `LayersPanel.tsx` (`dropPosition`, `drop`) | «dentro» solo frame/group | instancia de un slot; antes/después con `inst/slot` (T5) |
  | `similar.ts` (línea 68) | no entra en instancias | **sin cambio**: «Seleccionar similares» no busca dentro del contenido de slots (limitación anotada) |
  | `exportHtml.ts`, `fonts.ts`, `zones.ts`, `revert.ts`, `deletion.ts`, `collectIds`, `walk`, `normalizeGroups` | — | sin cambio (contenido = nodos reales); pruebas en T1/T2 |

### Servidor y exportación · T2
- `exportReact.ts` (D5). `fonts.ts`: solo si la prueba de familias del contenido falla.
- `rpc.ts` (aditivo, una línea en el `map` de `getState`): `...(slots.length ? { slots } : {})` con `slotsOf(doc, c.id)`.
- `mcp.ts` (aditivo): la línea de D11 en la descripción de `jav_batch_design`.
- `guidelines.ts` (aditivo). En `OPS_REFERENCE`, tras «Componentes: …»: `Slots: un frame vacío dentro de un componente con "slot": {} (o {"suggested":["idComponente"]}) es un hueco que rellena cada instancia; insert/move con parent "<idInstancia>/<idSlot>" (index dentro del slot). El contenido son capas normales con sus ids (slotOf lo pone el servidor). Guía: jav_get_guidelines("components").` En `components`, al final:
  ```
  Slots
  - Un slot es un frame vacío dentro de un componente con "slot": {}; "suggested" lista ids de componentes que encajan (máx. 8).
    {"op":"update","id":"card-body","props":{"slot":{"suggested":["list-row"]}}}. Quitar: "slot": null.
  - Rellenar en una instancia: {"op":"insert","parent":"card1/card-body","node":{"type":"instance","ref":"list-row"}}.
    El contenido son capas normales de la instancia, con sus ids: edítalas con update por su id (no con overrides).
  - jav_get_state → components[].slots dice qué slots hay. Deja el slot vacío en el componente (con tamaño fijo o "fill").
  - Si borras un slot o cambias el ref de la instancia, su contenido queda oculto (warnings): muévelo o bórralo.
  ```
- `AGENTS.md` (aditivo): en «Convenciones», una viñeta «Slots (spec 030): frame de componente con `slot` (`SlotDef`); contenido = hijos reales de la instancia con `slotOf`, colocados por `expandInstance`; reglas, padre de layout y contenedor en `core/model/slots.ts` (`checkSlots`, `layoutParentOf`, `containerRefOf`); ops con `parent: "inst/slot"`.» y en el árbol de `core/model` la mención de `slots.ts`. `skills/jav-design/SKILL.md`: dos líneas (qué es un slot y cómo se rellena).

### Editor · T3, T4, T5
- T3 canvas: `NodeView.tsx` (atributos D7), `canvas/SlotOverlay.tsx` + `canvas/slotOverlayModel.ts` (qué pintar por caja: vacío/lleno/nada, etiqueta sí/no, tope 200), `Overlay.tsx` (montarlo), `canvas/slotPick.ts` + `Canvas.tsx` (D6), `lib/doc.ts` (`isAbsolute` con `layoutParentOf`).
- T4 Inspector y menú: `inspector/SlotSection.tsx` + `inspector/slotSectionModel.ts` (caso, filas, motivos, opciones de menú), `state/slotActions.ts` (`convertToSlot`, `removeSlot`, `setSuggested`, `insertIntoSlot`; con `sendOps`, nombres de lote de «Experiencia»), `Inspector.tsx` (import + montaje, 2 líneas), `contextMenuModel.ts` (2 acciones + `...slotItems(doc, node)`, aditivo), `canvas/slotMenu.ts` (`slotItems`), `ContextMenu.tsx` (2 entradas de `RUN`), `inspector/inheritedModes.ts`, `inspector/layoutChildModel.ts`.
- T5 Capas, capturas y skills del editor: `layers/LayersPanel.tsx` + `layers/slotLayers.ts` (D10), estados de `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md`, `.claude/skills/jav-motion/SKILL.md` (una línea: slots sin animación en el canvas), `TASKS.md` (marcar 5.1 con su commit).

### Seguridad (jav-security)
- Sin endpoints, mensajes WS, procesos ni escritura a disco nuevos. Todo entra por `applyOps` (zod + `checkSlots`), con los límites de siempre (40 ops, 2000 nodos creados por lote).
- `slot.suggested` y `slotOf`: ids con `nodeId` (sin `__proto__`/`constructor`/`prototype`: `assertSafeKey` en `parseSlotRef`); `suggested` máx. 8; los nombres que salen en errores y avisos van entre «» y recortados (`oneLine`), nunca como instrucciones.
- **Zonas de agentes en grupo:** el contenido de una instancia es descendiente de la instancia; `zoneViolations` compara antes/después: un agente con zona puede rellenar slots de instancias dentro de su zona y no fuera; cambiar `slot` en un componente fuera de su zona se rechaza como cualquier otro cambio. Prueba en T1 (`ops.slots.test.ts` vía `zoneViolations`).
- Exportación React: nombres de prop derivados de nombres de frame → `camel` + identificador validado + palabras reservadas evitadas; el contenido sale por `this.node` (mismo escape: `jsxText`, `jsxAttr`, `cleanClass`). HTML: `escapeHtml` de siempre.
- Recursión: el contenido es finito (nodos reales; el slot del componente no tiene contenido por defecto), `expandInstance` mantiene su tope de profundidad 8 y un slot no puede sugerir su propio componente. Una instancia de A dentro del slot de otra instancia de A se pinta con el tope de siempre.
- Documento manipulado: `repairDocument` limpia `slot`/`slotOf` inválidos; `expandInstance` ignora `slotOf` que no son slots válidos (huérfanos).

### Rendimiento
- `slotsOf` recorre el componente; `expandInstance` agrupa los hijos en O(n). `checkSlots` hace un `walk` del documento por lote (como `checkThemes`); objetivo < 5 ms con 10 000 nodos (prueba con tope holgado en `slots.test.ts`).
- `SlotOverlay`: `querySelectorAll('[data-jav-slot]')` limitado a la página visible y 200 cajas, recalculado en cambios de cámara/documento/página, no por puntero.

### Riesgos
- **`scripts/ui-shots.ts` roto en `HEAD`** (línea 6260). Si al empezar T5 sigue roto, la otra pista puede estar arreglándolo: T5 hace `git fetch`/mira `master` antes; si nadie lo arregló, aplica el arreglo mínimo (cerrar la función y devolver los estados de la 021 a `STATES`) en un commit propio «ui-shots: arregla la fusión de la 021» y lo avisa en su informe. Hasta entonces nadie puede ver capturas.
- Archivos compartidos: los cambios de T1/T2/T4/T5 en ellos son líneas añadidas; si hay conflicto con la otra pista, se reaplican a mano (nada se reescribe).
- `Canvas.tsx` y `LayersPanel.tsx` pasan de 400 líneas: la lógica nueva va en `slotPick.ts` / `slotLayers.ts` y los componentes solo la llaman.

## Tareas
| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ui | Núcleo: modelo, reglas, ops con `inst/slot`, `expandInstance`, modos, edición, Escala, Librerías (D1–D4) | `src/core/model/slots.ts` (nuevo), `src/core/model/types.ts`*, `src/core/model/schema.ts`*, `src/core/operations/ops.ts`, `src/core/render/resolve.ts`, `src/core/render/theme.ts`, `src/core/operations/edit.ts`, `src/core/operations/scale.ts`, `src/core/library/catalog.ts`, `tests/core/model/slots.test.ts`, `tests/core/operations/ops.slots.test.ts`, `tests/core/render/resolve.slots.test.ts`, `tests/core/operations/edit.slots.test.ts`, `tests/core/library/catalog.slots.test.ts` | — |
| T2 | ui | Exportación React/HTML, `getState`, MCP, guías y docs para agentes (D5, D11) | `src/core/export/exportReact.ts`, `src/core/export/fonts.ts`, `src/server/api/rpc.ts`*, `src/server/mcp.ts`*, `src/server/api/guidelines.ts`*, `skills/jav-design/SKILL.md`*, `AGENTS.md`*, `tests/core/export/exportReact.slots.test.ts`, `tests/core/export/export.slots.test.ts`, `tests/server/api/rpc.slots.test.ts` | contrato de `slots.ts` (fijado arriba); verificación final tras T1 |
| T3 | ui | Canvas: atributos del slot, indicador, selección con doble clic, reordenar, `isAbsolute` (D4, D6, D7) | `src/editor/features/canvas/NodeView.tsx`, `src/editor/features/canvas/SlotOverlay.tsx` (nuevo), `src/editor/features/canvas/slotOverlayModel.ts` (nuevo), `src/editor/features/canvas/Overlay.tsx`, `src/editor/features/canvas/slotPick.ts` (nuevo), `src/editor/features/canvas/Canvas.tsx`, `src/editor/lib/doc.ts`, `tests/editor/features/canvas/slotOverlayModel.test.ts`, `tests/editor/features/canvas/slotPick.test.ts`, `tests/editor/lib/doc.test.ts` | T1 |
| T4 | ux | Inspector «Slot»/«Slots», acciones, menú contextual, modos y layout del contenido (D8, D9) | `src/editor/features/inspector/SlotSection.tsx` (nuevo), `src/editor/features/inspector/slotSectionModel.ts` (nuevo), `src/editor/state/slotActions.ts` (nuevo), `src/editor/features/inspector/Inspector.tsx`*, `src/editor/features/canvas/contextMenuModel.ts`*, `src/editor/features/canvas/slotMenu.ts` (nuevo), `src/editor/features/canvas/ContextMenu.tsx`, `src/editor/features/inspector/inheritedModes.ts`, `src/editor/features/inspector/layoutChildModel.ts`, `tests/editor/features/inspector/slotSectionModel.test.ts`, `tests/editor/features/canvas/slotMenu.test.ts` | T1 |
| T5 | ui | Capas con contenido de slots y soltar; estados de `ui-shots`; skills del editor y TASKS (D10) | `src/editor/features/layers/LayersPanel.tsx`, `src/editor/features/layers/slotLayers.ts` (nuevo), `scripts/ui-shots.ts`*, `.claude/skills/jav-app-ui/SKILL.md`*, `.claude/skills/jav-app-ux/SKILL.md`*, `.claude/skills/jav-motion/SKILL.md`*, `TASKS.md`*, `tests/editor/features/layers/slotLayers.test.ts` | T1 (capturas: tras T3 y T4) |

\* Compartido con la otra pista: solo cambios aditivos y acotados.

**Fase A en paralelo: T1, T2** (T2 programa contra el contrato de `slots.ts` y las reglas de D3–D5; corre typecheck y pruebas cuando T1 esté fusionado). **Fase B en paralelo: T3, T4, T5** (T5 escribe sus estados en paralelo y los ejecuta cuando T3 y T4 estén fusionados). Ningún archivo está en dos tareas.

### Pruebas (`node:test`, rutas espejo en `tests/`)
- **T1 · `slots.test.ts`:** `slotsOf` en orden y sin entrar en componentes anidados; `slotOwner`; cada motivo de `slotProblem`; `parseSlotRef` (válido, slot de otro componente, `a/b/c`, `__proto__`); `slotContent` con huérfanos; `slotHostId`, `containerRefOf`, `layoutParentOf`; `flatSlotIndex` (inicio, medio, fuera de rango, slot sin contenido); `instancesFilling`; `checkSlots` en 10 000 nodos < 50 ms.
- **T1 · `ops.slots.test.ts`:** cada fila de la tabla de D2 (error o aviso, texto exacto); `insert` con `inst/slot` (pone `slotOf`, id real, `index` del slot); `inst` a secas con uno y con dos slots; `move` dentro, entre slots y fuera (borra `slotOf`); `duplicate`/`repeat` de una instancia con contenido (ids nuevos, `slotOf` copiado); `boolean` de contenido hereda `slotOf`; borrar el slot → aviso de huérfanos y contenido conservado; reinsertar con `parent: inst` + `slotOf` (aviso «Deshacer» y `revert`); `parseNodeInput` acepta `children` en instancias y rechaza `slot` en overrides; `repairDocument` limpia `slot`/`slotOf` inválidos; zona de agente: rellenar dentro de su zona vale, fuera se rechaza (`zoneViolations`).
- **T1 · `resolve.slots.test.ts`:** contenido en su slot con las mismas referencias y sin mutar el documento (`structuredClone` antes/después y `Object.freeze` profundo); huérfanos fuera; instancia dentro del contenido; componente A con una instancia de B que rellena el slot de B; overrides del componente no tocan el contenido; `modesAt` del contenido = modos del slot con tema en el componente.
- **T1 · `edit.slots.test.ts`:** `detachOps` conserva ids del contenido y quita `slot`/`slotOf`; `groupOps`/`ungroupOps` en un slot usan `inst/slot`; `arrangeOps` ordena dentro del slot; «Elige capas del mismo slot»; `alignBlocker` con un slot libre vs en auto layout; Escala de una instancia escala su contenido.
- **T1 · `catalog.slots.test.ts`:** `dropTarget` sobre un slot de instancia (libre y auto layout) → `parent: "inst/slot"` + x/y o índice; sobre un slot del componente → contenedor de fuera.
- **T2 · `exportReact.slots.test.ts`:** un slot → `children?: ReactNode`, `{children}` y llamada con hijos; dos slots → props con nombre, choque con prop de texto (`Slot`), nombre inválido o reservado; slot vacío sin prop; instancia no llamable expandida con su contenido; `import type { ReactNode }` solo si hace falta; el TSX compila con `esbuild.transform` (loader `tsx`).
- **T2 · `export.slots.test.ts`:** HTML con el contenido dentro del frame slot, huérfanos fuera, familias del contenido en `documentGoogleHref`.
- **T2 · `rpc.slots.test.ts`:** `getState` con `slots` solo en componentes con slots; `batch` con `parent: "inst/slot"` por RPC; `getGuidelines("components")` contiene «Slots».
- **T3 · `slotOverlayModel.test.ts`, `slotPick.test.ts`, `doc.test.ts`** (casos nuevos de `isAbsolute`). **T4 · `slotSectionModel.test.ts`** (los cuatro casos, motivos, menú Sugeridos/Todos, «Quitar slot» bloqueado) y **`slotMenu.test.ts`**. **T5 · `slotLayers.test.ts`** (filas, chip solo con ≥ 2 slots, huérfanos, destino de soltar).

### Estados de `scripts/ui-shots.ts` (T5; siembran por RPC en y = 40000 un componente «Tarjeta» con slots «Cuerpo» y «Acciones», dos instancias y «Fila de lista», registran las `ops` del socket y limpian; ejecutar con `--port 4931`)
- `slot-legacy`: documento inicial sin slots: ningún `[data-jav-slot]`, ninguna op al seleccionar 2 instancias, sin sección «Slot».
- `slot-convert`: menú contextual sobre «Cuerpo» → «Convertir en slot» → un lote; caja discontinua y etiqueta en el componente y en las instancias; `-disabled` con el motivo sobre un frame con hijos.
- `slot-inspector-component`: sección «Slot» con 1 sugerido y el menú «Añadir sugerido» abierto (`-narrow` a 320 px).
- `slot-instance-insert`: Inspector «Slots» de una instancia, menú «Insertar» abierto (Sugeridos / Todos); elegir → contenido en su sitio, un lote «Insertar en slot», seleccionado; ⌘Z lo quita (`-after`).
- `slot-select`: clic en el contenido elige la instancia; doble clic elige el contenido (id sin `/`); clic en un slot vacío con la instancia seleccionada elige `inst/slot` y su Inspector.
- `slot-layers`: Capas con contenido, chip de slot y arrastre entre slots (`move` con `inst/slot`).
- `slot-orphan`: borrar «Acciones» en el componente → aviso del lote, huérfano en Capas e Inspector; ⌘Z.
- `slot-export`: `exportHtml` y `exportReact` (Tailwind v4 compilado, como `vector-export`) frente al canvas, cajas ±1 px (`-render`).
- `slot-agent`: RPC `batch` con `parent: "inst/slot"` y `getState` con `slots`; `jav_screenshot` sin indicadores (`-rpc`).

## Criterios de aceptación
- [ ] `npm run typecheck && npm test` limpios, incluido `tests/architecture.test.ts` (`slots.ts` en `core` sin dependencias fuera de `core`).
- [ ] Un documento sin slots se abre, se pinta, se exporta y responde a `getState` igual que antes (pruebas existentes en verde; `slot-legacy`).
- [ ] «Convertir en slot» y «Quitar slot» desde el menú contextual y el Inspector: un lote cada uno, deshacible con un ⌘Z; desactivados con el motivo exacto cuando no aplican.
- [ ] Insertar un sugerido desde «Slots» de una instancia lo pinta dentro del slot de **esa** instancia y no de las demás; el nodo insertado tiene su id real, `slotOf` y queda seleccionado.
- [ ] El contenido de un slot se selecciona con doble clic, se edita con el Inspector normal y se copia, duplica y borra como cualquier capa; Esc sube a la instancia.
- [ ] Cambiar el layout o el padding del slot en el componente recoloca el contenido de todas las instancias.
- [ ] Borrar un slot con contenido: aviso en el lote; contenido conservado, no pintado, señalado en Capas e Inspector; ⌘Z lo devuelve.
- [ ] El indicador del slot vacío se ve en el componente y en instancias vacías, no sale en `jav_screenshot`, en la exportación ni en Interactuar, y no tiene transiciones.
- [ ] React exportado: `children` (o props con nombre) de tipo `ReactNode` en el componente y el contenido en la llamada; compila; HTML y React coinciden con el canvas ±1 px (`slot-export`).
- [ ] Un agente puede descubrir slots (`jav_get_state`) y rellenarlos con `insert` `parent: "inst/slot"`; los errores de D2 llegan con el texto exacto; la guía `components` explica slots.
- [ ] Inspector a 320 px y Capas a 200 px sin desbordes (`slot-inspector-component-narrow`).
- [ ] `AGENTS.md`, las skills (`jav-design`, `jav-app-ui`, `jav-app-ux`, `jav-motion`) y `TASKS.md` (5.1 marcado con su commit) actualizados.

## Preguntas abiertas
Ninguna bloqueante. Reversibles más adelante sin migración: contenido por defecto en el slot del componente; límites por slot; pegar dentro de un slot vacío seleccionado; «Seleccionar similares» dentro del contenido de slots.
