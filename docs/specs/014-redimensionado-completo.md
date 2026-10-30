# 014 · Redimensionado completo

Pedido: TASKS.md · Sprint 1 · 1.5 (`editor`): tiradores en los lados, Mayús = proporción, Alt = desde el centro, redimensionar una selección múltiple, herramienta Escala (K) que escala también texto, bordes y radios, e imanes al redimensionar.

Estado de partida (código leído el 2026-10-30, sobre `53e32d9`; rotación de la spec 013 hecha en `5f89030`):
- Modelo: no cambia. `width/height` son `Size` (`number | "fill" | "hug"`); `x/y` solo en raíces y frames libres. `lineHeight` es un **multiplicador** (no se escala); `letterSpacing`, `fontSize`, `gap`, `padding`, `radius`, `stroke.width`, `blur`, `backdropBlur` son `NumValue` (número o `$variable`); `shadow` = `{x, y, blur, spread?}` numéricos (simple o lista: leer con `shadowsOf`/`strokesOf`, escribir con `compactShadows`/`compactStrokes`, `core/model/paints.ts`). `size` en el esquema: `nonnegative`; `blur` ≤ `MAX_BLUR`.
- `core/model/transform.ts`: `resizeRotated(start, t, corner, delta, absolute)` solo esquinas, sin modificadores; devuelve siempre `width` y `height` (redondeo a enteros, mínimo 1) y, si `absolute`, `x/y`. Con matriz identidad usa la fórmula histórica del Canvas (`x = x + w − w'`).
- `features/canvas/transformDrag.ts` (109 l.): `startResize` (solo nodos de `locate`, no internos de instancias; `w/h` = `offsetWidth/Height`; `toParent` = inversa de la matriz de los ancestros) y `resizePatch`. `handleModel.ts` (87 l.): `CORNERS`, `resizeCursor(corner, m)` por octante, `handlePosition`, zonas de rotación.
- `Canvas.tsx` (678 l., por encima del límite de ~400 de AGENTS.md): `snapTargets` + `snap` (imanes solo al **mover**: bordes y centros de hermanos visibles y del padre, `SNAP_PX = 6 / zoom`, ⌘/Ctrl los desactiva, `state.snap` los apaga), arrastres `move/resize/rotate/create/marquee/reorder`. Redimensionar envía **siempre** `width` y `height` numéricos (un hijo `hug`/`fill` pasa a fijo en los dos ejes, también un texto `hug`). El tirador solo se usa con **una** capa seleccionada (`state.selection.length === 1`). `state.tool !== "select"` entra en el arrastre `create` (cualquier herramienta nueva tiene que excluirse ahí).
- `Overlay.tsx` (202 l.): cajas orientadas (`OrientedBox`), tiradores `nw/ne/sw/se` (o solo `se` en auto layout), zonas `rotate-*`; con varias capas, una caja por capa y sin tiradores; píldora «W × H» o «N°».
- `lib/dom.ts`: `boundsOf` (AABB visual + `inner` sin girar), `orientedRect`, `linearMatrixOf`.
- Herramientas: `store.ts · Tool = "select" | "frame" | "rect" | "ellipse" | "text" | "hand"` (`store.ts` sin cambios ajenos); `Toolbar.tsx · TOOLS`; atajos en `App.tsx · TOOL_KEYS` (`k` libre; ⌘⌥K = crear componente, rama anterior con `mod`). **`App.tsx` tiene cambios sin commit de otra sesión** (también `edit.ts`, `actions.ts`, `net.ts`, `AgentPresence.tsx`, `desktop/main.ts`, agentes): solo T6 toca `App.tsx`, con un hunk; nadie toca los otros.
- Instancias: `expandInstance` clona con ids `instancia/idOriginal` y aplica `overrides[clave]` con clave = id sin el prefijo (también para instancias anidadas: `anidada/hijo`). Overrides validados con `propsShape`.
- Avisos: `pushToast` (`state/toasts.ts`), como `flipSelection` en `state/transformActions.ts`.
- `scripts/ui-shots.ts` ya tiene utilidades de la spec 013 (`seedRot`, `resizeDrag`, `rotGeom`, `cornerOf`, `fxNode`, `fxOps`, `toastInfo`).

No se ejecutó `ui-shots` para esta spec (escribe en `.factory/`, fuera del alcance de este agente); las rutas y el DOM se tomaron del código.

## Objetivo
Redimensionar como en Figma: ocho tiradores (esquinas + lados), Mayús mantiene la proporción, Alt redimensiona desde el centro, la selección múltiple se redimensiona como un bloque, los bordes que se arrastran se imantan a hermanos y padre, y una herramienta **Escala (K)** que escala el contenido entero (texto, bordes, radios, sombras, espaciados, hijos) además de la caja. Con rotación 0 y sin modificadores, el arrastre de una esquina hace exactamente lo de hoy.

Fuera de alcance: constraints de hijos al redimensionar un frame libre (1.6; los hijos no se mueven, como hoy); voltear al cruzar el borde opuesto (se para en 1 px, como hoy); rotar una selección múltiple; redimensionar por teclado; campos W/H de selección múltiple en el Inspector (1.7); Esc para cancelar un arrastre; cambios en el modelo, el esquema, la exportación, el servidor o el MCP (no hay props nuevas).

## Decisiones (tomadas; el usuario pidió no parar a preguntar)

### D1 · Tiradores
- `Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w"` (en `core/model/transform.ts`; `Corner` sigue existiendo como subconjunto).
- **Esquinas**: cuadrados visibles como hoy (`size-2`, en la esquina local). **Lados**: franjas invisibles de 8 px de grosor centradas en el borde, entre las esquinas (dejan 4 px libres a cada extremo para el cuadrado), `data-jav-handle="n|e|s|w"`, cursor `ns-resize`/`ew-resize` girado por octante (`resizeCursor(handle, m)` acepta lados). Se pintan **debajo** de los cuadrados y de las zonas de rotación (orden en el DOM: lados → zonas → esquinas).
- Una franja de lado solo aparece si ese borde mide ≥ 24 px en pantalla (en cajas diminutas taparía el cuerpo y no se podría mover la capa); las esquinas siempre.
- Qué tiradores se ven (`visibleHandles` en `handleModel.ts`, puro):
  | Caso | Tiradores |
  |---|---|
  | Una capa libre (raíz o frame sin layout), no bloqueada | 8 |
  | Una capa en auto layout | `e`, `s`, `se` (los bordes de inicio los fija el flujo) |
  | Hijo de instancia (`inst/hijo`) | ninguno de redimensionado (hoy se pinta `se` pero `startResize` lo ignora: se corrige); zonas de rotación sí (spec 013) |
  | Bloqueada | ninguno |
  | Varias capas (≥ 2 no bloqueadas) | 8 sobre la caja común, sin zonas de rotación |
  | Herramienta Escala | los mismos que arriba, sin zonas de rotación |
  | Editando texto | ninguno |

### D2 · Qué escribe un redimensionado (hug/fill → fijo, texto)
- **Solo se escriben los ejes que cambia el tirador**: `e/w` → `width` (+`x` si se mueve), `n/s` → `height` (+`y`), esquinas → ambos. Con Mayús (D3) un lado cambia también el otro eje.
- Un eje escrito pasa a número fijo aunque fuera `hug` o `fill` (como Figma: tocar el ancho de un hijo «Llenar» lo vuelve fijo). El eje no tocado conserva su modo. Así un texto `hug` arrastrado por `e` queda con ancho fijo y alto `hug` (se ajusta en varias líneas: «ancho fijo, alto automático»); por una esquina, fijo en los dos.
- Frame con auto layout y `hug`: el eje arrastrado pasa a fijo; sus hijos se recolocan solos.
- Instancia (raíz): escribe `width/height` en la instancia (ya es prop de instancia). Internos: no se redimensionan desde el canvas (como hoy).
- Lote: «Redimensionar» (uno o varios nodos, un solo lote).

### D3 · Modificadores (se leen en cada movimiento y también al pulsar/soltar la tecla sin mover el puntero)
- **Mayús = proporción** con la relación `w/h` del inicio:
  - Esquina: manda el eje con mayor cambio relativo (`|Δw/w|` vs `|Δh/h|`); el otro sale de la relación. El ancla sigue siendo la esquina opuesta.
  - Lado: el otro eje cambia en proporción **centrado en su eje** (arrastrar `e` con Mayús: crece el alto por igual arriba y abajo), como Figma.
  - Nodos con `w` o `h` < 1 al empezar: Mayús se ignora (no hay relación).
- **Alt = desde el centro**: el borde opuesto se mueve lo mismo en sentido contrario (el tamaño cambia el doble) y el centro queda fijo, también girado. En auto layout Alt se ignora (el flujo coloca la caja).
- **Mayús + Alt**: las dos cosas.
- **⌘/Ctrl**: sin imanes (igual que al mover).
- Mínimo 1 px por eje, sin cruzar el borde opuesto (como hoy). Redondeo a enteros (como hoy).
- Implementación: `Canvas` guarda el último puntero del arrastre y, con `keydown`/`keyup` de `Shift`/`Alt`/`Meta`/`Control` mientras hay un arrastre de redimensionado o escala, recalcula la vista previa. Alt en el arrastre hace `preventDefault` (evita el menú de ventana de Windows/Linux).

### D4 · `resizeBox` (pura) y compatibilidad
```ts
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export interface ResizeOptions { absolute: boolean; keepRatio?: boolean; fromCenter?: boolean }
/** Delta en coordenadas del padre. Devuelve solo los ejes tocados (D2). */
export function resizeBox(
  start: { x: number; y: number; w: number; h: number },
  t: TransformProps,
  handle: Handle,
  delta: { x: number; y: number },
  opts: ResizeOptions,
): { x?: number; y?: number; width?: number; height?: number };
```
- Cuentas en el sistema local del nodo: `d' = M⁻¹·d`; componente `x` solo si el tirador tiene `e/w`, `y` solo si tiene `n/s`. Sin Alt: el ancla es el punto opuesto (esquina opuesta para esquinas; centro del lado opuesto para lados) y se mantiene fija en el padre con `C' = P_ancla − M·(ancla' − mitad')`. Con Alt: ancla = centro. Con matriz identidad y sin Alt ni Mayús, la fórmula histórica (`x = round(x + w − w')`) para no mover nada por redondeo.
- `resizeRotated` se queda como envoltorio (`resizeBox(…, corner, …, { absolute })` con `width` y `height` siempre presentes): las pruebas de la spec 013 siguen pasando sin tocarlas.
- `ResizeDrag.handle` pasa de `Corner` a `Handle`.

### D5 · Imanes al redimensionar
- Solo con **una capa sin transformación en toda la cadena** (`linearMatrixOf` identidad: ni ella ni sus ancestros girados/volteados) o con **una selección múltiple** (la caja común siempre está alineada a los ejes). Con rotación, sin imanes (como Figma). Respeta `state.snap` y ⌘/Ctrl.
- Objetivos: los mismos que al mover (bordes y centros de los hermanos visibles y del padre, misma regla de «un solo padre»; con padres distintos, sin imanes). Se extraen de `Canvas` a `features/canvas/snap.ts` sin cambiar el comportamiento de mover.
- Qué se imanta: el o los **bordes que mueve el tirador** (`e` → borde derecho; `nw` → izquierdo y superior). Con Alt, el borde arrastrado se imanta y el opuesto lo refleja. Con Mayús en una esquina, solo se imanta el eje que manda (D3) y el otro sale de la proporción; con Mayús en un lado, solo ese borde. Umbral `6 px / zoom`, el objetivo más cercano gana; guías con el mismo `Guide` y color (`bg-agent`) que al mover.
- `snapResize(box, edges, targets, limit) → { box, guides }` en coordenadas del mundo; `Canvas` convierte el borde imantado a un delta y vuelve a llamar a `resizeBox` (así el ancla y el redondeo son los mismos).

### D6 · Selección múltiple
- **Caja común** = unión de las AABB visuales (`worldRectOf`) de las capas seleccionadas **no bloqueadas** que no sean internos de instancias. Se pinta una caja de selección más (borde `border-accent` 1.5 px, sin `transform`) sobre las cajas individuales, con los 8 tiradores, y la píldora muestra «W × H» de la caja común. Las capas bloqueadas siguen con su caja pero no cuentan ni se redimensionan.
- Arrastre: `resizeBox` sobre la caja común (identidad, `absolute: true`) con los mismos modificadores e imanes → caja nueva → factores `sx = W'/W`, `sy = H'/H` y el mapeo afín `p' = O' + (p − O)·(sx, sy)`.
- Para cada capa (`groupResizeRect`, pura, en `transform.ts`):
  - **Centro** visual mapeado con el afín; se lleva al padre con `toParent` (inversa de la matriz de los ancestros, como `startResize`): `Δcentro_padre = toParent·(c' − c)`.
  - **Tamaño** en ejes locales: con `A` = matriz acumulada (ancestros · propia), `w' = w·|diag(sx, sy)·A·(1,0)|`, `h' = h·|diag(sx, sy)·A·(0,1)|`. Sin rotación es `w·sx`, `h·sy`; a 90° intercambia; a otros ángulos es la longitud del eje local estirado (nunca se deforma: la rotación se conserva, la caja visual se aproxima — como Figma).
  - Libre (`absolute`): `x' = x + Δcentro.x + (w − w')/2`, ídem `y`, redondeado. En auto layout: solo `width/height` (el flujo coloca); D2 se aplica por eje: un eje cuyo factor es exactamente 1 no se escribe (arrastrar `e` no toca `height` de nadie).
  - Texto: igual que una caja (D2): `width` (y `height` si cambia) a fijo; **no** cambia `fontSize` (eso es Escala).
- Los hijos de las capas no se tocan (sin constraints, 1.6).
- Un lote «Redimensionar» con un `update` por capa. Clic sin mover (< 2 px): nada.

### D7 · Herramienta Escala (K)
- `Tool` gana `"scale"`. Atajo **K**; botón en la barra de herramientas tras «Texto» y antes de «Mano»: icono `Scaling` (lucide), «Escala», `data-tip` «Escala (K)». Esc vuelve a Seleccionar (como el resto). Tras escalar, la herramienta **sigue en Escala** (como Figma); un clic en vacío deselecciona.
- Con Escala activa, el canvas se comporta como Seleccionar (clic elige, arrastrar mueve, recuadro selecciona), pero los tiradores **escalan** en vez de redimensionar y no hay zonas de rotación. `Canvas` no debe entrar en el arrastre `create` con `"scale"`.
- Escalar es **siempre proporcional** (un factor `f`): esquina → manda el eje con mayor cambio relativo; lado → el factor de ese eje, con el otro eje centrado (como Mayús en D3). Ancla: lo opuesto al tirador; con **Alt, el centro**. Imanes como D5 (solo el eje que manda). `f` entre 0.01 y 100, redondeado a 0.0001 durante el arrastre.
- **Qué escala** (`core/operations/scale.ts`, puro), para cada capa elegida y **todos sus descendientes**:
  | Prop | Regla |
  |---|---|
  | `width`, `height` | número × f; `hug`/`fill` se conservan (el contenido escalado manda) |
  | `x`, `y` | capas elegidas libres: mapeo desde el ancla (centro de `inner ?? box` × f, como D6); descendientes en frames libres: `x·f`, `y·f`; en auto layout no tienen |
  | `fontSize`, `letterSpacing` | × f |
  | `lineHeight` | **no** (es multiplicador) |
  | `radius` (número o 4 valores) | × f |
  | `stroke[].width` (cada capa) | × f |
  | `shadow[]` `x`, `y`, `blur`, `spread` | × f |
  | `blur`, `backdropBlur` | × f, recortado a `MAX_BLUR` |
  | `gap`, `padding` (todas las formas) | × f |
  | `rotation`, `flip*`, colores, opacidad, `maxLines`, degradados (fracciones), `clip`, `src` | no |
  | Instancia (raíz) | `width/height` (y `x/y`) en la instancia; su contenido escalado se escribe en **`overrides`** (clave = id interno sin el prefijo, también anidados), fusionado con los overrides existentes |
  | Componente principal (`reusable`) | se escala como un frame; sus instancias cambian por herencia (salvo lo que tengan en overrides) |
- Valores `$variable`: se resuelven con los modos activos del nodo (`resolveNumber` + `modesAt`) y se escriben como número escalado: **la capa se desvincula de esa variable**. El aviso lo dice (D9). (Alternativa descartada: no escalarlos, que deja el diseño roto a medias.)
- Redondeo: 2 decimales en todo lo escalado (Figma conserva decimales; un 150 % de 13 px es 19.5). Mínimos: tamaños ≥ 0.01, `fontSize` > 0; lo que el esquema rechace no se escribe.
- Bloqueadas: las capas elegidas bloqueadas se saltan; los descendientes bloqueados de una capa escalada **sí** se escalan (son su contenido).
- Vista previa: `setPatches` con las mismas props que el lote (incluidos `overrides`). Un lote «Escalar».
- **Campo numérico** (accesible sin ratón): con Escala activa aparece sobre la barra de herramientas una barra pequeña `ScaleBar` con un `Field` «Escala» (`%`): escribir «150», «150 %» o «1.5x» y Enter escala la selección desde la **esquina superior izquierda** de la caja común (ancla nw); el campo vuelve a «100 %». ↑/↓ ±1, Mayús ±10 (no aplica hasta Enter). Inválido («abc», «0», vacío) → vuelve a «100 %» sin enviar nada. Sin selección: el campo deshabilitado con el texto «Selecciona capas para escalar».

### D8 · Rotación y escala/redimensionado
- Una capa girada en solitario: tiradores en sus esquinas y lados locales (spec 013 · D7), modificadores en ejes locales.
- Escala de una capa girada: factor uniforme, la rotación no cambia y el centro se mapea desde el ancla; exacto.
- Selección múltiple con capas giradas: D6 (la caja común es la AABB visual; la rotación de cada capa se conserva).

### D9 · Copy (exacto)
- Lotes: «Redimensionar», «Escalar».
- Píldora: «W × H» (una capa: caja sin girar; varias: caja común) durante redimensionar; durante escalar «150 %» (entero o con 1 decimal, `tabular-nums`).
- Aviso tras escalar (toast `info`, grupo `scale`, 2400 ms): «Escalado al 150 %»; si se desvinculó alguna variable: «Escalado al 150 % · 3 valores de variables pasan a fijos». Con el arrastre y con el campo.
- Barra de herramientas: «Escala» (`aria-label`), `data-tip` «Escala (K)», `aria-keyshortcuts="K"`.
- `ScaleBar`: `role="group"` `aria-label="Escala"`; campo con etiqueta visible «Escala», `data-tip` «Porcentaje desde la esquina superior izquierda. Enter aplica»; vacío: «Selecciona capas para escalar».
- Diálogo de atajos: en «Herramientas», fila «Escala» → `K`; en «Edición», «Redimensionar con proporción · desde el centro» → «⇧ al arrastrar un tirador», «⌥ al arrastrar un tirador» (en Windows/Linux «Alt …»); la fila existente «Sin imanes al arrastrar» sigue valiendo (ahora también al redimensionar).

## Experiencia
1. Selecciono un rectángulo libre: veo cuatro cuadrados en las esquinas y, al pasar por un borde, el cursor `ew-resize`/`ns-resize`. Arrastro el borde derecho: solo cambia el ancho; el borde se imanta al borde de un hermano y aparece la guía. Con ⌘ no se imanta.
2. Arrastro una esquina con Mayús: crece en proporción. Pulso Alt sin soltar: pasa a crecer desde el centro al momento.
3. Selecciono un texto que se ajusta al contenido y arrastro su borde derecho: el texto pasa a ancho fijo y se parte en líneas; su alto sigue automático.
4. Un hijo «Llenar» de un auto layout: arrastro su tirador `e` y pasa a ancho fijo (el Inspector lo muestra como número); su alto «Llenar» sigue igual.
5. Selecciono tres capas: una caja común con 8 tiradores; arrastro la esquina `se`: las tres se estiran y se recolocan en proporción dentro de la caja; ⌘Z lo deshace de una vez.
6. Pulso K: la herramienta Escala. Arrastro la esquina de una tarjeta: todo crece junto (texto, bordes, radios, sombras, espaciados); la píldora dice «150 %»; aviso «Escalado al 150 %». También puedo escribir «50» en el campo «Escala» y Enter.

## Estados
- **Sin modificadores, esquina, rotación 0 (todo lo existente):** idéntico a hoy (prueba de `resizeRotated`/`resizeBox` y estado `resize-legacy`), con una diferencia deliberada: un nodo `hug`/`fill` arrastrado por una esquina sigue quedando fijo en los dos ejes (igual que hoy).
- **Arrastrando un lado:** cambia solo un eje; guía si se imanta.
- **Mayús / Alt / ambos:** se ve el resultado en vivo al pulsar o soltar la tecla.
- **Rotado:** tiradores de lado en los bordes locales; sin imanes.
- **Auto layout:** `e`, `s`, `se`; Alt ignorado; los hermanos se recolocan.
- **Varias capas:** caja común + 8 tiradores; píldora con la caja común; bloqueadas fuera.
- **Todas bloqueadas / internos de instancia:** sin tiradores de redimensionado.
- **Caja diminuta (< 24 px en pantalla):** solo las esquinas.
- **Escala sin selección:** campo deshabilitado «Selecciona capas para escalar»; tiradores ninguno.
- **Escalando:** píldora «N %», sin zonas de rotación.
- **Variables desvinculadas:** aviso con el recuento.
- **Panel/ventana estrecha:** `ScaleBar` cabe en 320 px de ancho de canvas (campo de 72 px).
- **Reduced motion:** nada nuevo se anima.

## Diseño visual y movimiento
- Caja común: misma clase que la selección (`border-[1.5px] border-accent`; `border-component` si todas son componentes/instancias). Cuadrados como hoy (`size-2 rounded-[2px] border-[1.5px] border-accent bg-white`). Franjas de lado sin pintura (`pointer-events-auto`, `aria-hidden`).
- Guías: las de mover (`bg-agent`, 1 px).
- Barra de herramientas: botón Escala idéntico a los demás (`Toolbar.tsx`), icono `Scaling` 16.
- `ScaleBar`: `data-jav-ignore`, `pointer-events-auto`, encima de la barra de herramientas (`bottom-16`, centrada), `rounded-lg border border-line bg-panel/95 p-1 shadow-2xl shadow-black/40 backdrop-blur` (como la barra), `Field` de `ui/fields` con input `w-[72px] tabular-nums` y sufijo «%». Entrada con `animate-fade-in motion-reduce:animate-none` (token existente). Sin otras animaciones.
- Movimiento (jav-motion): ninguno en caja, tiradores, guías ni nodos (es canvas, instantáneo).

## Técnico

### Núcleo (`src/core`, puro)
- `model/transform.ts` (T1): `Handle`, `HANDLES`, `ResizeOptions`, `resizeBox` (D4), `resizeRotated` como envoltorio, `groupResizeRect(item, groupStart, groupEnd)` (D6) y `localAxisScale(A, sx, sy)`. Exporta también `resizeAnchor(handle, fromCenter)` si ayuda a las pruebas.
- `operations/scale.ts` (T2, nuevo): 
  ```ts
  export interface ScaleResult { ops: Op[]; detached: number }
  export function scaleNodeProps(doc: JavDocument, node: JavNode, f: number, modes: ThemeModes): { props: Partial<NodeProps>; detached: number };
  export function scaleOps(doc: JavDocument, ids: string[], bounds: Record<string, Bounds & { inner?: Bounds }>, anchor: { x: number; y: number } /* mundo */, f: number, toLocal: (id: string, worldDelta: {x:number;y:number}) => {x:number;y:number}): ScaleResult;
  export const SCALE_MIN = 0.01, SCALE_MAX = 100;
  ```
  `scaleOps` recorre descendientes (un `update` por nodo del documento con props escaladas; instancias → `overrides` fusionados), salta elegidas bloqueadas e ids con `/` (internos). Usa `strokesOf/shadowsOf` + `compactStrokes/compactShadows`. No toca `edit.ts`. `toLocal` lo pasa el editor (mide matrices); en pruebas, identidad.
- Sin cambios en esquema, render, exportación ni servidor: no hay superficie de seguridad nueva (todo son números validados por el esquema existente en `applyOps`).

### Editor
- `features/canvas/snap.ts` (T3, nuevo, puro): `SnapTargets`, `snapTargetsFrom(rects)`, `snapMove(box, dx, dy, targets, limit)` → `{dx, dy, guides}` (las guías en mundo; `Canvas` las pasa a pantalla), `snapResize(box, edges: {x?: "min"|"max"; y?: "min"|"max"}, targets, limit, mirror?)` → `{box, guides}`. La recogida de rectángulos (DOM) se queda en `Canvas`.
- `features/canvas/handleModel.ts` (T4): `HANDLES` (8), `resizeCursor(handle: Handle, m)` con lados, `handlePosition` para esquinas, `sideHandleRect(side, w, h)` (franja de 8 px, 4 px libres por extremo, `null` si el borde < 24 px), `visibleHandles({ absolute, internal, locked, multi, tool, editingText })`.
- `features/canvas/transformDrag.ts` (T5): `ResizeDrag.handle: Handle`, `resizePatch(d, world, mods)`; `startGroupResize`/`groupResizePatches` y `startScale`/`scalePreview` en `features/canvas/groupDrag.ts` (nuevo, T5) para no pasar de ~250 líneas. Contrato para T9:
  ```ts
  type Mods = { shift: boolean; alt: boolean; noSnap: boolean };
  resizePatch(d: ResizeDrag, world: Point, mods: Mods, snap?: (box: WorldRect, edges) => {box, guides}): { patch: Partial<NodeProps>; guides: WorldGuide[] };
  startGroupResize(doc, ids, handle, world): GroupResizeDrag | null;  // ids no bloqueados
  groupResizePatches(d, world, mods, snap?): { patches: Record<string, Partial<NodeProps>>; box: WorldRect; guides: WorldGuide[] };
  startScale(doc, ids, handle, world): ScaleDrag | null;
  scalePreview(d, world, mods, snap?): { patches: Record<string, Partial<NodeProps>>; factor: number; guides: WorldGuide[] };
  scaleCommit(d): ScaleResult;   // ops del lote «Escalar»
  ```
- `state/store.ts` (T6): `Tool` + `"scale"` (una línea). `features/canvas/Toolbar.tsx` (T6): botón. `app/App.tsx` (T6): **un hunk**: `k: "scale"` en `TOOL_KEYS`. `app/ShortcutsDialog.tsx` (T6): filas de D9.
- `state/scaleActions.ts` (T7, nuevo): `scaleSelection(factor)` (mide con `boundsOf`, ancla nw de la caja común, `scaleOps`, `sendOps(…, "Escalar")`, aviso) y `scaleMessage(pct, detached)`. `features/canvas/ScaleBar.tsx` (T7, nuevo) + `features/canvas/scaleInput.ts` (T7, nuevo, puro: `parseScale("150 %") → 1.5`, `"1.5x" → 1.5`, `"abc"|"0"|"" → null`, `formatScale(1.5) → "150 %"`, `stepScale`). El montaje de `ScaleBar` lo hace T9 en `Canvas.tsx`.
- `features/canvas/Overlay.tsx` (T8): 8 tiradores con `visibleHandles`, franjas de lado, caja común con tiradores en multiselección, sin zonas con Escala, píldora «W × H» / «N°» / «N %» (nueva prop `scaling?: number | null`), corrección de internos de instancia.
- `features/canvas/Canvas.tsx` (T9): usa `snap.ts` (borra `snapTargets`/`snap` locales; mover idéntico), arrastres `resize` (8 tiradores + modificadores + imanes), `group-resize`, `scale`; recalcula con teclas (D3); `tool === "scale"` se comporta como `select` salvo en tiradores; monta `ScaleBar`; pasa `scaling` a `Overlay`. Debe bajar de 678 líneas o, como mucho, quedar igual (el código nuevo vive en `transformDrag.ts`/`groupDrag.ts`/`snap.ts`).
- Rendimiento: la vista previa de Escala de un frame grande genera patches para todos sus descendientes en cada movimiento: `scalePreview` precalcula la lista de nodos y sus valores resueltos en `startScale` y solo multiplica; un `requestAnimationFrame` por movimiento (ya lo da el evento). Medir con un frame de 300 nodos (estado `scale-perf`).

## Tareas
Roles constructores `ui`, `ux`, `motion`; el núcleo lo hace `ui`. Máximo 4 por fase. `core/model/transform.ts`, `core/operations/scale.ts`, `state/store.ts`, `App.tsx`, `Canvas.tsx`, `Overlay.tsx`, `scripts/ui-shots.ts` tienen una sola tarea dueña. Nadie toca `edit.ts`, `actions.ts`, `net.ts`, `AgentPresence.tsx` ni `lib/dom.ts`.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ui | `Handle`, `resizeBox` con lados, Mayús y Alt (D3–D4), `resizeRotated` envoltorio, `groupResizeRect` y `localAxisScale` (D6) | `src/core/model/transform.ts`, `tests/core/model/transform.test.ts` | — |
| T2 | ui | `scale.ts`: props escalables (tabla D7), descendientes, overrides de instancias, variables desvinculadas, límites, redondeo | `src/core/operations/scale.ts` (nuevo), `tests/core/operations/scale.test.ts` (nuevo) | — |
| T3 | ui | `snap.ts`: extraer el imán de mover sin cambiarlo y añadir `snapResize` (D5) | `src/editor/features/canvas/snap.ts` (nuevo), `tests/editor/features/canvas/snap.test.ts` (nuevo) | — |
| T4 | ux | `handleModel.ts`: 8 tiradores, franjas de lado (≥ 24 px), cursores de lado por octante, `visibleHandles` (tabla D1) | `src/editor/features/canvas/handleModel.ts`, `tests/editor/features/canvas/handleModel.test.ts` | — |
| T5 | ui | Arrastres: `resizePatch` con modificadores e imán inyectado; `groupDrag.ts` con redimensionado múltiple y escala (contrato de arriba) | `src/editor/features/canvas/transformDrag.ts`, `src/editor/features/canvas/groupDrag.ts` (nuevo), `tests/editor/features/canvas/groupDrag.test.ts` (nuevo; solo partes puras) | T1, T2 |
| T6 | ux | Herramienta Escala: `Tool` + `"scale"`, botón en la barra, `K` en `TOOL_KEYS` (un hunk en `App.tsx`), filas del diálogo de atajos (D9) | `src/editor/state/store.ts` (solo el tipo), `src/editor/features/canvas/Toolbar.tsx`, `src/editor/app/App.tsx` (solo ese hunk), `src/editor/app/ShortcutsDialog.tsx` | — |
| T7 | ux | Campo de escala: `ScaleBar`, `scaleInput.ts`, `scaleSelection` con aviso (D7, D9) | `src/editor/features/canvas/ScaleBar.tsx` (nuevo), `src/editor/features/canvas/scaleInput.ts` (nuevo), `src/editor/state/scaleActions.ts` (nuevo), `tests/editor/features/canvas/scaleInput.test.ts` (nuevo), `tests/editor/state/scaleActions.test.ts` (nuevo; `scaleMessage`) | T2, T6 |
| T8 | ux | Overlay: 8 tiradores, franjas, caja común con tiradores, sin zonas en Escala, píldora «N %», sin tiradores en internos de instancia | `src/editor/features/canvas/Overlay.tsx` | T4, T6 |
| T9 | ui | Canvas: usar `snap.ts`, arrastres resize/group-resize/scale con modificadores y teclas en vivo, Escala como Seleccionar, montar `ScaleBar`, pasar `scaling` | `src/editor/features/canvas/Canvas.tsx` | T3, T5, T6, T7 (contrato de T8: `data-jav-handle` = `Handle`, prop `scaling`) |
| T10 | ui | Estados de ui-shots (abajo); skills jav-app-ui (caja común, franjas, ScaleBar) y jav-app-ux (modificadores, K, imanes al redimensionar); AGENTS.md: una línea en Convenciones («Escala: `core/operations/scale.ts`; redimensionar escribe solo los ejes tocados y los pasa a fijos») | `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md`, `AGENTS.md` | T8, T9 |
| T11 | motion | Revisión: sin transiciones en caja, tiradores, guías ni nodos; `ScaleBar` con `animate-fade-in` + `motion-reduce` y hover de 150 ms | (solo clases) `ScaleBar.tsx`, `Overlay.tsx` | T8, T9 |

**Fase A en paralelo: T1, T2, T3, T4 · Fase B en paralelo: T5, T6 · Fase C en paralelo: T7, T8 · Fase D: T9 · Fase E en paralelo: T10, T11.**

(T7 necesita `Tool` de T6 para mostrarse solo con Escala; T8 lee `tool` del store. T9 es la única que toca `Canvas.tsx` y va sola porque integra todo. `Overlay.tsx` pasa de T8 a T11 en fases distintas; `ScaleBar.tsx` de T7 a T11. `App.tsx`: solo T6, un hunk, `git add -p` al hacer commit; los cambios ajenos sin commit quedan intactos.)

### Pruebas (`node:test`, en `tests/`)
- `core/model/transform.test.ts` (T1): **compatibilidad**: tabla de la spec 013 para `resizeRotated` sin tocar y `resizeBox` con esquina, sin modificadores y rotación 0 = misma salida; lados: `e` +30 → solo `width` (y sin `x`); `w` +30 → `width` −30 y `x` +30; `n` → `height` e `y`; Mayús en esquina (gana el eje de mayor cambio relativo; 200×100 `se` (+50, +10) → 300×150); Mayús en lado `e` (+100 sobre 200×100 → 300×150 con `y` −25); Alt en `e` +20 → `width` +40 y `x` −20; Mayús+Alt; mínimo 1 px; girado 90° con lado `e`: cambia `width` y el lado opuesto queda fijo (aplicando la matriz); con `flipX`; `absolute: false` sin `x/y`; `groupResizeRect`: dos cajas en una común escalada ×2 en x → posiciones y anchos ×2, alto igual y sin `height` si `sy = 1`; capa a 90° intercambia factores; a 45° usa `localAxisScale`.
- `core/operations/scale.test.ts` (T2): rect con `radius` 8, `stroke` 2, `shadow` {0,4,12,2} × 1.5 → 12, 3, {0,6,18,3}; radio de 4 valores; lista de bordes y sombras (formas compactas iguales a la entrada salvo números); texto `fontSize` 16, `letterSpacing` 0.5, `lineHeight` 1.4 × 2 → 32, 1, 1.4; `width: "hug"` y `"fill"` se conservan; frame auto layout con `gap` y `padding` [8, 16] escalados; descendientes en frame libre con `x/y` × f; `blur` recortado a `MAX_BLUR`; `$variable` resuelta con modos → número y `detached` cuenta; instancia → `overrides` con claves internas (también anidadas) fusionadas con las existentes; elegida bloqueada → sin ops; descendiente bloqueado → escalado; ids con `/` ignorados; f = 1 → `[]`; todas las ops pasan `applyOps` (validación del esquema) sobre un kit real.
- `editor/features/canvas/snap.test.ts` (T3): `snapMove` da lo mismo que el código actual de `Canvas` en una tabla de casos (copiada antes de borrarlo); `snapResize` imanta solo el borde movido, respeta el umbral, elige el más cercano, refleja con `mirror`; guías.
- `editor/features/canvas/handleModel.test.ts` (T4): `resizeCursor` de lados a 0°, 45°, 90° y volteado; `sideHandleRect` (posición, 4 px libres, `null` < 24 px); `visibleHandles` cubre cada fila de la tabla D1; las pruebas de esquina de la spec 013 siguen pasando.
- `editor/features/canvas/groupDrag.test.ts` (T5): las partes puras (caja → patches de un grupo de dos capas con un `toParent` identidad y uno girado; factor de escala por esquina/lado con y sin Alt; `scalePreview` con valores precalculados).
- `editor/features/canvas/scaleInput.test.ts` (T7): `parseScale` («150», «150 %», « 50% », «1.5x» → 1.5, «0», «-20», «abc», «» → null; > 10000 % → null), `formatScale` (1 → «100 %», 1.255 → «125.5 %»), `stepScale` (±1, ±10, mínimo 1 %).
- `editor/state/scaleActions.test.ts` (T7): `scaleMessage(1.5, 0)` → «Escalado al 150 %»; con 3 → «Escalado al 150 % · 3 valores de variables pasan a fijos»; con 1 → «· 1 valor de variable pasa a fijo».

### Estados de `scripts/ui-shots.ts` (T10)
Cada uno siembra por RPC, comprueba con `expect` y limpia (reutiliza `seedRot`, `resizeDrag`, `fxNode`, `fxOps`, `toastInfo`):
- `resize-legacy`: rect libre 200×100 sin rotar, arrastre `se` (+40, +20) → 240×120 y `x/y` iguales que con el código anterior; arrastre `nw` mueve `x/y`; hay 8 tiradores (4 cuadrados + 4 franjas).
- `resize-sides`: `e` +30 → solo `width` en el lote (ops del socket); `n` −20 → `height` e `y`; cursor `ew-resize` en `e`; caja de 16 px → sin franjas.
- `resize-modifiers`: Mayús en `se` mantiene 2:1; Alt en `e` mantiene el centro (±1 px); pulsar Alt durante el arrastre sin mover cambia la vista previa.
- `resize-snap`: dos rects separados; arrastrar `e` de uno a 3 px del borde del otro → guía visible y borde alineado; con ⌘ no; girado 30° → sin guía.
- `resize-text-hug`: texto `hug` por `e` → `width` número y `height` ausente/`hug`; en varias líneas.
- `resize-fill-child`: hijo `fill` de auto layout por `e` → `width` número, `height` sin tocar; tiradores `e`, `s`, `se` solamente.
- `resize-multi`: tres rects → caja común con 8 tiradores; `se` ×2 → posiciones y tamaños escalados respecto a la caja; uno bloqueado no cambia; ⌘Z deshace todo de una vez.
- `scale-tool`: K → botón «Escala» pulsado; tarjeta (frame con texto 16 px, `radius` 12, borde 1, sombra, `padding` 16) escalada ×2 por la esquina → 32 px, 24, 2, sombra doble, `padding` 32; píldora «200 %» durante el arrastre; aviso «Escalado al 200 %»; sin zonas de rotación; Esc → Seleccionar.
- `scale-field`: `ScaleBar` visible con Escala; «50» + Enter → todo a la mitad desde la esquina nw (x/y de la caja común iguales); «abc» → nada enviado; sin selección, campo deshabilitado con «Selecciona capas para escalar».
- `scale-instance`: instancia de un botón del kit ×1.5 → `width/height` de la instancia y `overrides` del texto con `fontSize` escalado; el componente principal no cambia.
- `scale-variables`: capa con `radius: "$..."` escalada → número y aviso con el recuento.
- `scale-perf`: frame con 300 hijos, arrastre de escala de 20 pasos → sin errores de JS y tiempo medio por paso registrado en el informe (umbral orientativo < 16 ms).
- `scale-narrow`: viewport del canvas de 320 px → `ScaleBar` sin desbordar.

## Criterios de aceptación
- [ ] **Compatibilidad:** arrastrar una esquina sin modificadores en una capa sin rotar da exactamente lo de antes (pruebas de T1 y estado `resize-legacy`); mover con imanes da lo mismo que antes (prueba de T3).
- [ ] Lados en las cuatro direcciones, también girados; solo se escriben los ejes tocados; hug/fill del eje tocado pasa a fijo; texto `hug` por un lado → ancho fijo y alto automático.
- [ ] Mayús, Alt y Mayús+Alt funcionan y responden al pulsar la tecla sin mover el puntero.
- [ ] Imanes al redimensionar (una capa sin transformación o selección múltiple), con guías y ⌘ para desactivarlos.
- [ ] Selección múltiple: caja común con 8 tiradores, un lote, bloqueadas fuera, giradas conservan su rotación.
- [ ] Escala (K): botón, atajo, diálogo de atajos; escala las props de la tabla D7 (también en hijos e instancias), conserva `lineHeight` y `hug/fill`; campo numérico accesible; aviso con variables desvinculadas.
- [ ] `npm run typecheck && npm test` limpios (incluido `architecture.test.ts`: `scale.ts` y `transform.ts` sin nada fuera de `core`; `snap.ts`, `handleModel.ts`, `scaleInput.ts` sin React).
- [ ] Estados de T10 sin errores de JS; `Canvas.tsx` no crece.
- [ ] Cambios ajenos sin commit de `App.tsx` y del resto intactos; commits solo con hunks de esta spec.
- [ ] TASKS.md 1.5 marcado con el commit; skills y AGENTS.md al día.

## Preguntas abiertas
Ninguna bloquea. Decisiones reversibles:
1. **Escala desvincula variables** (resuelve `$var` y escribe el número). Alternativa: no escalar valores con variable; cambia una rama en `scaleNodeProps`.
2. **Escala conserva `hug`/`fill`** en vez de convertirlos a fijos (el contenido escalado manda). Figma fija tamaños en algunos casos.
3. **Escala redondea a 2 decimales**, el redimensionado a enteros (como hoy).
4. **Auto layout: solo `e`, `s`, `se` y Alt ignorado.** Figma permite los 8; aquí los bordes de inicio no se moverían como se espera.
5. **Sin volteo al cruzar el borde opuesto** (mínimo 1 px, como hoy).
6. **Multiselección con capas giradas**: tamaño por eje local estirado (`localAxisScale`), sin deformar; la caja visual resultante es aproximada (como Figma).
7. **Ancla del campo de escala**: esquina superior izquierda fija; un selector de ancla (9 puntos) puede añadirse en `ScaleBar` después.
8. **Contorno de agentes (`AgentPresence.tsx`)** sin cambios (cambios ajenos sin commit), como en la spec 013.
