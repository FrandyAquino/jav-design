# 013 · Rotación y voltear

Pedido: TASKS.md · Sprint 1 · 1.4.

Estado de partida (código leído el 2026-10-30, sobre `3d308d9`):
- Modelo (`core/model/types.ts`, `schema.ts` · `propsShape`): no hay rotación ni escala. `x`/`y` son la esquina superior izquierda de la caja en el padre (solo en frames libres y raíces); `width`/`height` son `Size`. Los overrides de instancias aceptan cualquier prop de `propsShape` (`OverridePatchSchema`), así que una prop nueva vale también como override sin más código.
- Render (`core/render/style.ts` · `nodeStyle`): en padre `root`/`none` → `position:absolute; left; top`; en auto layout → `position:relative; flex-shrink:0` y el flujo decide la posición. Nadie emite `transform` hoy. `NodeView.tsx` pinta `nodeStyle` tal cual (no necesita cambios).
- Instancias: `render/resolve.ts · INSTANCE_PROPS` copia a la raíz expandida; `exportReact.ts · INSTANCE_ROOT_PROPS` decide si la instancia sale como llamada (`callable`).
- Exportación: `exportHtml` usa `nodeStyle`; `exportReact` (Builder) separa `box()` (posición/tamaño según el padre) e `intrinsic()` (clases propias). Tailwind instalado: **4.3.3**. En v4 `rotate-*` escribe la propiedad CSS `rotate` (no `transform`; `rotate-45` → `45deg`, `-rotate-45`, `rotate-[12.5deg]`) y `-scale-x-100` escribe `--tw-scale-x: calc(100% * -1)` + `scale: var(--tw-scale-x) var(--tw-scale-y)` (comprobado en `node_modules/tailwindcss/dist/lib.js` y con ctx7 `/tailwindlabs/tailwindcss.com`). Las propiedades individuales se componen como `translate · rotate · scale · transform`: `rotate: R; scale: sx sy` ≡ `transform: rotate(R) scale(sx, sy)`, ambas con `transform-origin` en el centro por defecto.
- Canvas (`features/canvas/`): `Overlay.tsx` mide con `rectIn` (= `getBoundingClientRect`, caja alineada a los ejes) la selección, el hover, el flash de agentes y las etiquetas; pinta tiradores `nw/ne/sw/se` (o solo `se` en auto layout) como `div` sueltos y la píldora «W × H» con `r.w / zoom`. `Canvas.tsx` (676 líneas) maneja `move` (con imanes sobre `worldRectOf` = AABB), `resize` (`el.offsetWidth/Height`, delta del mundo directo a `width/height`, ajusta `x/y` en `w/n`), `marquee` (AABB), `create`, `reorder`. Hit-test por `document.elementFromPoint` + `idPath` (respeta transformaciones).
- `editor/lib/dom.ts`: `localBounds`/`boundsOf` = AABB relativo al padre (`getBoundingClientRect`), en unidades de canvas. Los usan `AlignRow.tsx` (alinear/distribuir), y `state/actions.ts` (copiar, agrupar, envolver en auto layout, desagrupar). `alignOps`/`distributeOps` (`core/operations/edit.ts`) mueven por **delta** (`node.x + (destino − box.x)`): siguen bien con cajas visuales. `groupOps` usa `box.x − minX` como nueva `x` del hijo y el pegado usa `bounds` para colocar: con una caja rotada (AABB ≠ caja sin rotar) se desplazarían.
- `services/screenshot.ts`: `zoomOf(el)` = `getBoundingClientRect().width / offsetWidth` (un nodo rotado da un zoom falso) y `captureNode`/`captureWithContext` usan `offsetWidth/Height` (recortarían un nodo rotado).
- Atajos: `app/App.tsx · useShortcuts` (cadena `if/else`). Hoy **⇧H selecciona la Mano y ⇧V la Selección**, porque `TOOL_KEYS` no excluye Mayús; ⌘⇧H es ocultar. **`App.tsx`, `state/actions.ts`, `core/operations/edit.ts`, `services/net.ts` y `canvas/AgentPresence.tsx` tienen cambios sin commit de otra sesión**: no hay registro de atajos aparte, así que la tarea que añade ⇧H/⇧V toca `App.tsx` con un único hunk (ver T9) y ninguna tarea toca `actions.ts`, `net.ts` ni `AgentPresence.tsx`.
- Menú contextual: `contextMenuModel.ts · buildMenu` + `ContextMenu.tsx` (despacha a `state/actions.ts`); diálogo de atajos `app/ShortcutsDialog.tsx`.
- Servidor: `api/rpc.ts · findSpace` usa `x + width` del modelo; `api/guidelines.ts · OPS_REFERENCE` lista las props; `mcp.ts` describe `jav_batch_design`.

No se ejecutó `ui-shots` para esta spec (escribe en `.factory/`, fuera del alcance de este agente); las rutas y el DOM se tomaron del código.

## Objetivo
Girar cualquier capa un ángulo libre y voltearla en horizontal o vertical, desde el canvas (tirador, Mayús = pasos de 15°), desde el Inspector (campo y dos botones), con ⇧H / ⇧V y desde el menú contextual; y que la exportación HTML y React se vea igual que el canvas. La rotación y el volteo **no cambian el layout**: son solo `transform` sobre la caja ya colocada, con el origen en el centro.

Fuera de alcance: rotar una selección múltiple con el tirador alrededor de un centro común (el campo del Inspector tampoco existe con varias capas, como hoy); escala libre (`scale` ≠ ±1, va con la herramienta Escala de 1.5); rotación en 3D; `transform-origin` configurable; rotar con `$variable`; caja de selección múltiple orientada; imanes al rotar o al redimensionar (1.5); que las cajas de auto layout tengan en cuenta la caja rotada (CSS no lo hace, como Figma con «absolute»: el hueco que ocupa en el flujo es el de la caja sin rotar).

## Decisiones (tomadas; el usuario pidió no parar a preguntar)

### D1 · Modelo: `rotation` en grados + `flipX`/`flipY` booleanos
```ts
// NodeProps
/** Grados en el sentido de las agujas del reloj (convención CSS), alrededor del centro de la caja. Ausente = 0. */
rotation?: number;
/** Volteo horizontal (espejo respecto al eje vertical de la caja). Ausente = false. */
flipX?: boolean;
/** Volteo vertical. Ausente = false. */
flipY?: boolean;
```
- Transformación del nodo, en sus coordenadas locales: **`M = R(rotation) · S(flipX ? −1 : 1, flipY ? −1 : 1)`** con origen en el centro de la caja. CSS: `transform: rotate(Rdeg) scale(sx, sy)` (se omiten las partes neutras).
- `x`/`y`/`width`/`height` siguen siendo la caja **sin transformar** (lo que CSS coloca con `left/top/width/height`). Así el layout, los auto layout, la exportación y los agentes no cambian de significado, y rotar es solo un número.
- Por qué volteo como booleanos y no dentro de `rotation`/una escala:
  - Un volteo no es una rotación (cambia la orientación: el texto sale en espejo); no se puede expresar con un ángulo.
  - Una escala `scaleX: -1` abriría la puerta a escalas libres que no queremos aún (1.5 «Escala» escala tamaño, texto y radios, no un `transform`) y a valores sin sentido (`0`, `−0.3`).
  - Booleanos: idempotentes, legibles por agentes (`flipX: true`), canónicos (ausente = no volteado), sin anchos negativos, y se mapean 1:1 a Tailwind (`-scale-x-100`).
  - `flipX && flipY` ≡ `rotation + 180` sin volteo. **No se canonicaliza**: se guarda lo que hizo la persona (⇧H dos veces vuelve exactamente al original).
- Convención de signo: CSS/Tailwind (positivo = horario). Figma muestra el ángulo al revés; lo anotamos en la guía de agentes y en el `data-tip` del campo para evitar confusiones.
- Sin `$variable` en `rotation`: no hay tokens de ángulo en los kits y complicaría el export; si se pide, `NumValue` es compatible (union).

### D2 · Esquema y forma canónica
- `rotation: z.number().finite().min(-360, ROTATION_MESSAGE).max(360, ROTATION_MESSAGE)`; `ROTATION_MESSAGE = "rotation inválido: grados entre -360 y 360 (positivo = sentido horario)"`. `flipX`/`flipY`: `z.boolean()`. Valen en nodos, `update` (con `null` = quitar) y overrides.
- Lo que escribe el editor siempre está normalizado: `normalizeRotation(r)` → `(−180, 180]`, redondeado a 2 decimales; `0` (o `−0`, `360`) → la clave se quita (`rotation: null`). `flipX: false` → `null`. Los agentes pueden escribir cualquier valor válido; no se migra ni se repara nada.
- `repairDocument`: un `rotation` fuera de rango o no finito se descarta con `dropped` `nodo.rotation` (lo da el esquema como cualquier prop).

### D3 · Render (`nodeStyle`) y compatibilidad
- `transformCss(node): string | undefined` (en `core/model/transform.ts`, pura): `rotate(30deg)`, `scale(-1, 1)`, `rotate(-12.5deg) scale(1, -1)`… `undefined` si `rotation` es 0/ausente/no finito y no hay volteo. `nodeStyle` añade `s.transform` **solo** si hay valor, al final (tras `effectCss`), en todos los tipos (también `text`, `icon`, `image`, `ellipse`).
- No se emite `transform-origin` (el valor por defecto de CSS ya es el centro). Documentos sin rotación ni volteo: **CSS, HTML y TSX byte a byte idénticos** (criterio con instantánea).
- Un nodo `visible: false` no cambia (sigue `display:none`). `clip` del padre recorta al hijo rotado como en CSS.

### D4 · Exportación
- HTML: sale sola por `nodeStyle` (`transform:rotate(30deg) scale(-1, 1)`).
- React (Builder.`intrinsic`, son clases propias del nodo y no de su sitio): `rotationClass(r)`: entero → `rotate-30` / `-rotate-30`; decimal → `rotate-[12.5deg]` / `-rotate-[12.5deg]` (con `arb`); volteo → `-scale-x-100`, `-scale-y-100` o, ambos, `-scale-100`. Equivalencia con el HTML: ver «Estado de partida» (orden `rotate · scale`).
- Instancias: `rotation`, `flipX`, `flipY` se añaden a `INSTANCE_PROPS` (la instancia sustituye a la rotación de la raíz del componente, como `opacity`) y a `INSTANCE_ROOT_PROPS` (una instancia girada o volteada sale expandida, no como llamada: la llamada solo lleva `box()`). Los hijos de instancias se giran con overrides (`instancia/hijo` → `overrides`), sin código nuevo.
- La raíz exportada en React (`standalone`) conserva su rotación: el componente se ve girado dentro de su propia caja, igual que en el canvas.
- Comprobar al implementar (T4) compilando de verdad con Vite + Tailwind v4 y `jav_screenshot` (AGENTS.md): `rotate-[…]` negativo, `-scale-100`, y que `rotate` + `scale` juntos dan lo mismo que el `transform` del HTML.

### D5 · Canvas: caja de selección orientada (gira con el nodo)
- Decisión: la caja de selección, el hover y los tiradores **giran con el nodo** (como Figma), no una AABB. Con AABB, los tiradores de esquina no estarían sobre las esquinas y redimensionar sería incomprensible.
- Medida: `orientedRect(el, container, zoom)` en `lib/dom.ts` → `{ cx, cy, w, h, m: [a, b, c, d] }` en px de pantalla: centro = centro del `getBoundingClientRect` (el centro de la caja se conserva con cualquier rotación/volteo en torno al centro, también acumulados), `w/h = offsetWidth/Height · zoom`, `m` = parte lineal acumulada de los `transform` computados del nodo y sus ancestros con `data-jav-id` hasta `[data-jav-world]` (normalizada: sin el zoom), con `DOMMatrixReadOnly`. Sin transformaciones en la cadena, `m = [1, 0, 0, 1]` y el resultado coincide con `rectIn`.
- `Overlay` pinta cada caja (selección, hover, flash) como un `div` en `left: cx − w/2; top: cy − h/2; width: w; height: h; transform: matrix(a, b, c, d, 0, 0)`; los tiradores son hijos de la caja de selección única (giran con ella). Las etiquetas de los frames raíz y la píldora de medidas no giran (texto legible): la etiqueta sigue sobre el AABB; la píldora va bajo el AABB y muestra **la caja sin rotar** (`w/zoom × h/zoom`) — y `R°` mientras se rota (D6).
- Selección múltiple: una caja orientada por nodo (como hoy, una por nodo). La caja de imanes y el recuadro de selección siguen con AABB (`worldRectOf`), que es la caja visual: correcto para alinear y para imanes al mover (Figma hace lo mismo).
- `AgentPresence.tsx` (cambios sin commit de otra sesión) no se toca: el contorno del agente sobre un nodo rotado queda como AABB. Anotado en Preguntas abiertas.

### D6 · Tirador de rotación
- Zonas de rotación invisibles **fuera de cada esquina** de la caja de selección única (como Figma): `size-4` (16 px), desplazadas 2 px hacia fuera de la esquina (cubren el exterior, no el tirador de redimensionado), `data-jav-handle="rotate-nw|ne|sw|se"`, `pointer-events-auto`. Cursor propio de rotación (SVG en `data:`, 20 × 20, flecha curva de 2 px blanca con contorno negro, punto caliente en el centro) girado según la esquina y el ángulo actual (se generan 8 variantes por octante en `handleModel.ts`), con reserva `crosshair`. CSP: `img-src` ya permite `data:`.
- Aparecen con un solo nodo seleccionado, no bloqueado, sin editar texto, **también en hijos de auto layout** y en hijos de instancias (escriben override). En raíces y frames libres conviven con los cuatro tiradores de esquina; en auto layout con el `se`.
- Arrastre: `angle0 = atan2(p0 − C)` con `C` = centro en pantalla; en cada movimiento `rotation = R0 + s · (atan2(p − C) − angle0)` en grados, donde `s = −1` si la cadena de ancestros está volteada (determinante < 0) y `+1` si no. Sin Mayús: redondeo a **1°**; con **Mayús: múltiplos de 15°** del valor absoluto (`snapRotation`). Normalizado a (−180, 180]. Vista previa con `setPatches` (sin lote); al soltar, un lote **«Rotar»** con `rotation` (o `null` si queda en 0). Un clic sin mover (< 2 px) no envía nada.
- Durante el arrastre la píldora muestra el ángulo («30°», `tabular-nums`) en vez de «W × H», y el cursor se mantiene (clase en el viewport mientras dura).
- Esc durante el arrastre: fuera de alcance (ningún arrastre lo cancela hoy).

### D7 · Redimensionar un nodo rotado o volteado
- Los tiradores de esquina están en las esquinas **locales** de la caja (hijos de la caja orientada): `nw` es la esquina local superior izquierda aunque en pantalla esté en otro sitio.
- `Canvas` convierte el delta del puntero (mundo) a coordenadas del padre con la inversa de la matriz lineal acumulada de los ancestros (`orientedRect(parent).m`), y `resizeRotated` (pura, `core/model/transform.ts`) hace el resto: delta local `d' = M⁻¹·d`; `w' = max(1, w ± d'x)`, `h' = max(1, h ± d'y)` según el lado; la esquina local opuesta queda fija en el padre (`C' = P_opuesta − M·(opuesta' − mitad')`, `x' = C'x − w'/2`, `y' = C'y − h'/2`), redondeado a enteros. Con `rotation = 0` y sin volteo da exactamente lo de hoy (prueba). En auto layout solo cambian `width/height` (el flujo coloca la caja).
- Cursor de cada tirador según su ángulo en pantalla (`resizeCursor(handle, m)` → `nwse-resize | nesw-resize | ns-resize | ew-resize` por octante).

### D8 · Voltear (⇧H / ⇧V) en ejes de pantalla
- ⇧H voltea en horizontal **tal como se ve** (eje vertical de la pantalla), igual que Figma: para un nodo con `M = R(r)·S`, `S(−1,1)·R(r)·S = R(−r)·S(−1,1)·S`. Así que **voltear en horizontal = alternar `flipX` y cambiar el signo de `rotation`**; ⇧V = alternar `flipY` y cambiar el signo de `rotation`. Sin rotación, solo alterna el booleano. (Si un ancestro está girado, el eje es el del padre; aceptado.)
- Selección múltiple de hermanos libres (raíces o frame sin layout, mismo padre): además se reflejan las posiciones respecto al centro de la AABB común (`x' = x + (2·cx − (box.x + box.w)) − box.x`, por delta, como `moveOps`). Capas en auto layout, de padres distintos o dentro de instancias: cada una se voltea en su sitio. Bloqueadas: se saltan (como mover). Si no queda nada que voltear, no se envía nada.
- Un lote: **«Voltear en horizontal»** / **«Voltear en vertical»**; se deshace con ⌘Z de una vez.

### D9 · Operaciones que usan cajas medidas
- `boundsOf` sigue devolviendo la **AABB visual** (lo que necesitan alinear, distribuir e imanes) y añade, solo si el nodo tiene `rotation`/`flipX`/`flipY` o algún ancestro transformado, `inner: { x, y, w, h }` = caja sin transformar en coordenadas del padre (`x = cx − offsetWidth/2`, con el centro del AABB). `Bounds` (en `edit.ts`) gana `inner?: Bounds`.
- `groupOps` / envolver en auto layout: la `x/y` nueva del hijo libre sale de `inner ?? box` (no de la AABB). La caja del grupo usa la AABB (envuelve lo visible). Un hijo rotado conserva su rotación.
- `ungroupOps` de un frame girado o volteado: compone la transformación (`composeTransform(padre, hijo)`: `rotation = Rp + (detp < 0 ? −Rh : Rh)`, `flipX = fxp ⊕ fxh`, `flipY = fyp ⊕ fyh`) y recoloca cada hijo para que su centro visual no se mueva (`centro' = centroPadre + Mp·(centroHijo − mitadPadre)`; luego `x = cx − w/2`). Sin transformación en el frame, exactamente lo de hoy.
- Pegar con `bounds` (copiado desde auto layout): usa `inner ?? box`.
- `alignOps`/`distributeOps`: sin cambios (delta sobre la caja visual).

### D10 · Agentes (MCP)
- `OPS_REFERENCE`: «rotation (grados, −360…360, positivo = horario, alrededor del centro; no cambia el layout), flipX, flipY (espejo; `null` quita)».
- Guía `workflow`: «x/y/width/height son la caja sin girar; la rotación y el volteo se aplican encima, desde el centro. Para voltear como en Figma, cambia también el signo de rotation.»
- `findSpace`: las raíces giradas cuentan con su AABB (`rotatedAabb(w, h, rotation)`), para no proponer un hueco que se solape.
- `jav_get_nodes` devuelve las props tal cual (sin cambios).

## Experiencia

### A. Canvas
1. Selecciono una capa. Al acercar el puntero justo fuera de una esquina, el cursor cambia a rotar.
2. Arrastro: la capa gira en vivo alrededor de su centro; la píldora bajo la selección dice «23°». Con Mayús salta de 15 en 15 («15°», «30°»…). Suelto: queda girada; ⌘Z la devuelve.
3. La caja de selección, el hover y los tiradores giran con la capa. Redimensionar desde una esquina mantiene fija la esquina opuesta aunque la capa esté girada o volteada.
4. Mover, imanes, alinear y el recuadro de selección usan la caja visual (lo que se ve).

### B. Inspector · «Posición y tamaño»
Tras W/H, una fila nueva (`TransformRow.tsx`), para cualquier capa con una sola seleccionada (también en auto layout y dentro de instancias):
- `Field` «Rotación» (`data-tip` «Grados, en el sentido de las agujas del reloj. Mayús al arrastrar el tirador: pasos de 15°»): campo numérico propio (`useDraft`), muestra `0°` sin rotación y `-12.5°` con decimales; acepta «45», «45°», «-30», «400» (→ normaliza a 40). Texto inválido («abc», vacío) → vuelve al valor anterior sin enviar nada. Enter o salir confirma (lote «Rotar»); ↑/↓ suman ±1°, Mayús+↑/↓ ±15° (preventDefault: no llegan al canvas).
- Dos botones de icono `size-6` a la derecha, en un `role="group"` «Voltear»: `FlipHorizontal2` 13 «Voltear en horizontal» (`aria-keyshortcuts="Shift+H"`) y `FlipVertical2` 13 «Voltear en vertical» (`aria-keyshortcuts="Shift+V"`), con `aria-pressed` = `flipX` / `flipY` (activo `bg-accent/15 text-accent-soft`, como «Esquinas independientes»). Llaman a `flipSelection(axis)` (mismo lote y reglas que el atajo).
- Fila: `grid grid-cols-[minmax(0,1fr)_auto] gap-2 items-center`.

### C. Atajos y menú
- **⇧H** «Voltear en horizontal», **⇧V** «Voltear en vertical» con una o varias capas seleccionadas (sin selección no hacen nada y no cambian de herramienta). Sin selección, ⇧H/⇧V tampoco cambian de herramienta: H y V sin Mayús siguen siendo Mano y Selección.
- Menú contextual de capa, en el grupo de «Agrupar»/«Auto layout», tras ellos: «Voltear en horizontal» `Shift+H`, «Voltear en vertical» `Shift+V`. Deshabilitadas con motivo si todo lo elegido está bloqueado: «Las capas bloqueadas no se pueden voltear».
- Diálogo de atajos («?»), grupo de edición de capas: «Voltear en horizontal · vertical» → `Shift+H`, `Shift+V`; y en el de canvas: «Rotar en pasos de 15°» → «⇧ al arrastrar la esquina».

### D. Copy (exacto)
- Lotes (historial/actividad): «Rotar», «Voltear en horizontal», «Voltear en vertical».
- Aviso `aria-live` (`announce` del toast o el `status` del Inspector) tras voltear con el atajo: «Volteada en horizontal» / «Volteada en vertical» (con varias: «3 capas volteadas en horizontal»). Con el botón del Inspector no se anuncia (ya lo dice `aria-pressed`).
- Error del esquema (agentes): `ROTATION_MESSAGE`.

## Estados
- **Sin rotación (todos los documentos actuales):** nada cambia; ni CSS, ni export, ni ops al seleccionar. Campo «Rotación» en `0°`, botones sin pulsar.
- **Rotado:** caja orientada; píldora con medidas sin rotar.
- **Volteado:** el contenido se ve en espejo (también el texto); el botón correspondiente `aria-pressed="true"`.
- **Rotando:** píldora «N°»; cursor de rotación fijo; sin imanes; sin transición.
- **Bloqueado:** caja sin tiradores ni zonas de rotación; ⇧H/⇧V lo saltan; el Inspector sigue permitiendo editar (como hoy con X/Y).
- **Hijo de auto layout:** rotación y volteo permitidos; tirador `se` + zonas de rotación; su hueco en el flujo no cambia.
- **Dentro de una instancia:** rotación y volteo como override; nota existente «los cambios se guardan como override».
- **Ancestro girado:** caja y tiradores con la orientación acumulada; el arrastre de rotación y de redimensionado siguen el puntero.
- **Panel estrecho (320 px):** la fila Rotación + dos botones cabe sin scroll horizontal.
- **Valor raro de un agente (rotation 400 no válido → rechazado; 300 válido):** el Inspector muestra `-60°` (normalizado para mostrar) pero no escribe nada hasta que la persona edita.
- **Reduced motion:** nada se anima (no hay animaciones nuevas).

## Diseño visual y movimiento
- Primitivas de jav-app-ui: `Section` «Posición y tamaño», `Field` (etiqueta palabra «Rotación», sin glifos), botones de icono `size-6` con icono 13, `aria-label` + `data-tip` + `aria-keyshortcuts`, activos `bg-accent/15 text-accent-soft`, hover `hover:bg-panel-hi hover:text-fg transition-colors duration-150 motion-reduce:transition-none`. Nada de `title`.
- Overlay: caja de selección `border-[1.5px] border-accent` (componente: `border-component`) como hoy, con `transform: matrix(…)` y `transform-origin: center`; tiradores como hoy (`size-2 rounded-[2px] border-[1.5px] border-accent bg-white`), colocados por esquina local (`-4px`) dentro de la caja. Zonas de rotación sin pintura.
- Movimiento (jav-motion): **ninguna animación nueva**. La caja y los tiradores siguen al nodo sin transición (es canvas); el flash de agentes conserva `.jav-flash` y gira con la caja. Rotar y voltear en el canvas son instantáneos (nada de animar el `transform` del nodo: es contenido del canvas).

## Técnico

### Núcleo (`src/core`, puro)
- `model/types.ts`: D1.
- `model/schema.ts`: D2 (`rotation`, `flipX`, `flipY` en `propsShape`; `ROTATION_MESSAGE` exportado).
- `model/transform.ts` (nuevo, sin DOM):
  ```ts
  export type Mat2 = [a: number, b: number, c: number, d: number];   // columnas como DOMMatrix (a b / c d)
  export const ROTATION_SNAP = 15;
  export function normalizeRotation(deg: number): number;            // (−180, 180], 2 decimales; −0 → 0
  export function snapRotation(deg: number, shift: boolean): number; // 1° o 15°, normalizado
  export function nodeMatrix(n: { rotation?: number; flipX?: boolean; flipY?: boolean }): Mat2;
  export function multiply(m: Mat2, n: Mat2): Mat2;
  export function invert(m: Mat2): Mat2;
  export function apply(m: Mat2, p: { x: number; y: number }): { x: number; y: number };
  export function isFlipped(m: Mat2): boolean;                       // det < 0
  export function transformCss(n: { rotation?: number; flipX?: boolean; flipY?: boolean }): string | undefined;
  export function rotatedAabb(w: number, h: number, rotation: number): { w: number; h: number };
  export function composeTransform(parent: TransformProps, child: TransformProps): TransformProps; // D9
  export function flipPatch(n: TransformProps, axis: "x" | "y"): { rotation: number | null; flipX?: true | null; flipY?: true | null };
  export type Corner = "nw" | "ne" | "sw" | "se";
  export function resizeRotated(start: { x: number; y: number; w: number; h: number }, t: TransformProps, corner: Corner, delta: { x: number; y: number }, absolute: boolean): { x?: number; y?: number; width: number; height: number };
  ```
- `render/style.ts`: `s.transform = transformCss(node)` al final si hay valor (D3).
- `render/resolve.ts`: `INSTANCE_PROPS` + `rotation`, `flipX`, `flipY`.
- `export/exportReact.ts`: D4 en `intrinsic` + `INSTANCE_ROOT_PROPS`. `exportHtml.ts` no cambia (solo pruebas).
- `operations/edit.ts` (tiene cambios sin commit de otra sesión: tocar solo `Bounds`, `groupOps`, `ungroupOps` y el uso de `bounds` al pegar; no reformatear; al hacer commit, `git add -p` solo de los hunks propios): D9.
- `operations/flip.ts` (nuevo): `flipOps(doc, ids, bounds, axis): Op[]` (D8; usa `flipPatch` y la AABB común; ids con `/` → `update` del override; bloqueados fuera).

### Servidor
- `api/rpc.ts · findSpace`: ancho de raíces giradas con `rotatedAabb` (y su `x` desplazada al centro: `x + w/2 − aabb.w/2`).
- `api/guidelines.ts`, `mcp.ts`: D10. Seguridad (jav-security): sin superficie nueva; `rotation` es un número acotado y finito y `flipX/flipY` booleanos validados por zod; el CSS se construye con números (`toFixed`), sin cadenas del usuario; las clases Tailwind pasan por `arb`. No hace falta carril de seguridad aparte (lo revisa el revisor de código en T1/T4).
- Rendimiento: un `transform` por nodo girado no fuerza layout. `orientedRect` lee `getComputedStyle` de los ancestros solo para la selección, el hover y los flashes (pocos nodos) dentro del `observeCanvas` ya existente; se puede saltar la subida si ningún nodo del documento tiene rotación/volteo (`hasTransforms(doc)` memo por revisión).

### Editor
- `lib/dom.ts`: `orientedRect(el, container, zoom)` y `linearMatrixOf(el)` (D5); `boundsOf` añade `inner` (D9); tipo `OrientedRect`.
- `features/canvas/handleModel.ts` (nuevo, puro): `resizeCursor(handle, m)`, `rotateCursor(corner, m)` (data-URL por octante), `handlePosition(corner, w, h)`, `rotationFromDrag(r0, angle0, angle, flippedParent, shift)`.
- `features/canvas/Overlay.tsx`: cajas orientadas, tiradores dentro de la caja, zonas `rotate-*`, píldora con medidas sin rotar o ángulo (lee `rotating` por prop).
- `features/canvas/Canvas.tsx`: arrastre `rotate` (D6) y `resize` con `resizeRotated` (D7). Si supera ~700 líneas, extraer los manejadores de transformación a `features/canvas/transformDrag.ts` (misma tarea).
- `features/inspector/TransformRow.tsx` (nuevo) + `rotationInput.ts` (nuevo, puro: `parseRotation("45°") → 45`, `formatRotation(-12.5) → "-12.5°"`, `stepRotation(v, key, shift)`); montaje en `Inspector.tsx`.
- `state/transformActions.ts` (nuevo): `flipSelection(axis)` (mide con `boundsOf`, `flipOps`, `sendOps(…, "Voltear en horizontal")`, anuncio) — así no se toca `actions.ts` (cambios sin commit de otra sesión).
- `app/App.tsx`: **un solo hunk**: import de `flipSelection` y una rama `else if (!mod && !e.altKey && e.shiftKey && (e.code === "KeyH" || e.code === "KeyV"))` **antes** de la de `TOOL_KEYS` (con `preventDefault`; sin selección, `return` sin cambiar de herramienta). Nada más en ese archivo.
- `app/ShortcutsDialog.tsx`, `features/canvas/contextMenuModel.ts` (acciones `flipH`/`flipV`), `features/canvas/ContextMenu.tsx` (despacho a `flipSelection`).
- `services/screenshot.ts`: `zoomOf` con el zoom de la cámara/mundo (no con la caja del nodo); `captureNode` y `captureWithContext` de un nodo girado capturan su AABB (`rotatedAabb` de `offsetWidth/Height` con la matriz acumulada) con el clon centrado; sin transformación, idéntico a hoy.

## Tareas
Roles constructores `ui`, `ux`, `motion`; núcleo y servidor los hace `ui`. Máximo 4 tareas por fase. `core/*`, `server/*`, `Inspector.tsx`, `Canvas.tsx`, `Overlay.tsx`, `App.tsx`, `dom.ts`, `scripts/ui-shots.ts` tienen una sola tarea dueña por fase. Nadie toca `state/actions.ts`, `services/net.ts` ni `canvas/AgentPresence.tsx`.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ui | Modelo: D1–D2 (`rotation`, `flipX`, `flipY`, `ROTATION_MESSAGE`) y `transform.ts` completo (normalizar, snap, matrices, `transformCss`, `rotatedAabb`, `composeTransform`, `flipPatch`, `resizeRotated`) | `src/core/model/types.ts`, `src/core/model/schema.ts`, `src/core/model/transform.ts` (nuevo), `tests/core/model/schema.test.ts`, `tests/core/model/transform.test.ts` (nuevo) | — |
| T2 | ui | DOM: `orientedRect`, `linearMatrixOf`, `boundsOf` con `inner` (tipo local `MeasuredBounds`; T5 añade `inner` a `Bounds` con la misma forma) | `src/editor/lib/dom.ts`, `tests/editor/lib/dom.test.ts` (nuevo; matrices con un `getComputedStyle` simulado) | — |
| T3 | ui | Capturas: `zoomOf` desde la cámara; nodo girado capturado por su AABB con el clon centrado; sin transformación, igual | `src/editor/services/screenshot.ts`, `tests/editor/services/captureWarnings.test.ts` (solo si cambia algo de avisos) | — |
| T4 | ui | Render y exportación: `transform` en `nodeStyle`, `INSTANCE_PROPS`, clases Tailwind e `INSTANCE_ROOT_PROPS` (D3–D4). Compilar con Vite + Tailwind v4, comparar con `jav_screenshot` y adjuntar la comparación al informe | `src/core/render/style.ts`, `src/core/render/resolve.ts`, `src/core/export/exportReact.ts`, `tests/core/render/style.test.ts`, `tests/core/export/export.test.ts` | T1 |
| T5 | ui | Operaciones: `Bounds.inner`, `groupOps`/`ungroupOps`/pegar (D9), `flip.ts` (D8) y `flipSelection` con anuncio | `src/core/operations/edit.ts` (solo hunks propios), `src/core/operations/flip.ts` (nuevo), `src/editor/state/transformActions.ts` (nuevo), `tests/core/operations/edit.test.ts`, `tests/core/operations/flip.test.ts` (nuevo) | T1 |
| T6 | ui | Servidor y agentes: `findSpace` con AABB, `OPS_REFERENCE`, guía `workflow`, descripción MCP, skill pública, AGENTS.md (convención «rotation/flip: caja sin girar + transform desde el centro; voltear = alternar flip y cambiar el signo de rotation») | `src/server/api/rpc.ts`, `src/server/api/guidelines.ts`, `src/server/mcp.ts`, `skills/jav-design/SKILL.md`, `AGENTS.md`, `tests/server/api/rpc.test.ts` | T1 |
| T7 | ux | Inspector: `TransformRow` (B) con `rotationInput.ts`; botones de volteo con `flipSelection` (contrato de T5: `flipSelection(axis: "x" \| "y", opts?: { announce?: boolean }): void`); montaje en `Inspector.tsx` tras W/H | `src/editor/features/inspector/TransformRow.tsx` (nuevo), `src/editor/features/inspector/rotationInput.ts` (nuevo), `src/editor/features/inspector/Inspector.tsx`, `tests/editor/features/inspector/rotationInput.test.ts` (nuevo) | T1; contrato de T5 |
| T8 | ux | Canvas: cajas orientadas, tiradores en esquinas locales, zonas y arrastre de rotación (D6), redimensionar girado (D7), píldora; `handleModel.ts` | `src/editor/features/canvas/Overlay.tsx`, `src/editor/features/canvas/Canvas.tsx`, `src/editor/features/canvas/handleModel.ts` (nuevo), `src/editor/features/canvas/transformDrag.ts` (nuevo, si hace falta), `tests/editor/features/canvas/handleModel.test.ts` (nuevo) | T1, T2 |
| T9 | ux | Atajos y menú: ⇧H/⇧V en `App.tsx` (un hunk, antes de `TOOL_KEYS`), diálogo de atajos, opciones del menú contextual con motivo de deshabilitado | `src/editor/app/App.tsx` (solo ese hunk), `src/editor/app/ShortcutsDialog.tsx`, `src/editor/features/canvas/contextMenuModel.ts`, `src/editor/features/canvas/ContextMenu.tsx`, `tests/editor/features/canvas/contextMenuModel.test.ts` | T5 |
| T10 | ui | Estados de ui-shots (abajo) con comprobaciones; actualizar jav-app-ui (fila «Rotación» + volteo, caja orientada, zonas de rotación) y jav-app-ux (⇧H/⇧V, rotación con Mayús, «La caja de selección gira con la capa») | `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md` | T3, T4, T7, T8, T9 |
| T11 | motion | Revisión: sin transiciones en caja, tiradores ni `transform` del nodo; hover de los botones 150 ms con `motion-reduce`; el flash de agentes gira bien | (solo clases) `TransformRow.tsx`, `Overlay.tsx` | T7, T8 |

**Fase A en paralelo: T1, T2, T3 · Fase B en paralelo: T4, T5, T6, T7 · Fase C en paralelo: T8, T9 · Fase D en paralelo: T10, T11.**

(T2 y T3 no necesitan el modelo: trabajan sobre el DOM y `transform` computado. T7 y T5 comparten solo el contrato de `flipSelection`; T7 puede compilar con un stub local hasta que T5 termine, pero se integra cuando T5 está hecho. `Inspector.tsx` es solo de T7; `Overlay.tsx` pasa de T8 (fase C) a T11 (fase D); `edit.ts` lo toca solo T5 y respetando los cambios ajenos sin commit; `App.tsx` solo T9 con un hunk.)

### Pruebas (en `tests/`, `node:test`)
- `core/model/schema.test.ts` (T1): `rotation` 0, 45, −12.5, 360, −360 válidos; 361, NaN, `Infinity`, `"45"`, `"$var"` inválidos con `ROTATION_MESSAGE`; `flipX: "yes"` inválido; `update` con `rotation: null` quita la clave; overrides `{ "btn-label": { rotation: 90, flipX: true } }` válidos; **compatibilidad**: fixtures y kits validan y `repairDocument` no cambia nada.
- `core/model/transform.test.ts` (T1): `normalizeRotation` (190 → −170, −180 → 180, 360 → 0, −0 → 0, 12.345 → 12.35); `snapRotation(22, true)` → 15, `(23, true)` → 30, `(22.4, false)` → 22; `transformCss` de cada combinación y `undefined` sin nada; `rotatedAabb(100, 50, 90)` → 50×100 y 45° ≈ 106.07×106.07; `flipPatch` (`{rotation: 30}` + x → `{rotation: −30, flipX: true}`; `{flipX: true}` + x → `{rotation: null, flipX: null}`); `composeTransform` (padre 30 + hijo 10 → 40; padre volteado X + hijo 10 → −10 con `flipX`; dos volteos X se anulan); **`resizeRotated` con rotación 0 y sin volteo = la fórmula actual de `Canvas` en las 4 esquinas** (tabla de casos), con 90° la esquina opuesta queda fija (comprobado aplicando la matriz), con `flipX` también, y `absolute: false` no devuelve `x/y`.
- `core/render/style.test.ts` (T4): **instantánea**: el CSS de todos los nodos de los kits y fixtures es idéntico al de antes del cambio (sin clave `transform`); `rotation: 30` → `transform: "rotate(30deg)"`; `flipX` → `scale(-1, 1)`; ambos + rotación → `rotate(-12.5deg) scale(-1, -1)`; `rotation: 0` sin volteo → sin `transform`; texto e icono girados también; una instancia con `rotation` lo aplica a la raíz expandida; un override `flipY` en un hijo.
- `core/export/export.test.ts` (T4): **instantánea**: HTML y TSX de un documento sin rotación idénticos a los de antes; tarjeta con raíz `rotation: 15`, hijo texto `rotation: -12.5`, icono `flipX`, rect `flipX + flipY` → HTML con esos `transform`; TSX con `rotate-15`, `-rotate-[12.5deg]`, `-scale-x-100`, `-scale-100`; instancia girada sale expandida (no llamada); instancia sin rotación de un componente girado conserva la rotación de la raíz.
- `core/operations/edit.test.ts` (T5): agrupar un hijo rotado con `inner` conserva su posición visual (`x` del hijo = `inner.x − minX`), la caja del grupo envuelve la AABB; desagrupar un frame `rotation: 90` compone (hijo 0° → 90°) y el centro visual del hijo no se mueve (tolerancia 0.5 px); sin rotación, mismas ops que antes; pegar con `inner`.
- `core/operations/flip.test.ts` (T5): uno en su sitio (`flipX` alterna y `rotation` cambia de signo); dos hermanos libres se reflejan respecto al centro común; mezcla auto layout + libre; id de instancia `inst/hijo` → update de override; bloqueado fuera; nada que voltear → `[]`.
- `editor/lib/dom.test.ts` (T2): `linearMatrixOf` multiplica las matrices de una cadena falsa; sin transformaciones = identidad; `orientedRect` con un `getBoundingClientRect`/`offsetWidth` falsos da centro y medidas; `boundsOf` añade `inner` solo con transformación. (Si el DOM simulado resulta frágil, la parte numérica va a `handleModel`/`transform.ts` y aquí queda lo mínimo.)
- `editor/features/canvas/handleModel.test.ts` (T8): `resizeCursor` por octantes (0°, 45°, 90°, volteado); `rotationFromDrag` con Mayús y con padre volteado; `handlePosition`.
- `editor/features/inspector/rotationInput.test.ts` (T7): `parseRotation` («45», «45°», « -30 », «400» → 40, «abc» → null, «» → null); `formatRotation`; `stepRotation` ±1/±15 normalizado.
- `editor/features/canvas/contextMenuModel.test.ts` (T9): las dos opciones con sus atajos; deshabilitadas con el motivo si todo está bloqueado.
- `server/api/rpc.test.ts` (T6): lote con `rotation`/`flipX` aplica y `getNodes` lo devuelve; `rotation: 400` falla con `ROTATION_MESSAGE`; `findSpace` deja hueco tras una raíz de 100×400 girada 90°.

### Estados de `scripts/ui-shots.ts` (T10)
Cada estado siembra por RPC lo que necesita y lo borra al salir; comprueba con `expect`:
- `rotate-legacy`: documento sin rotación → ningún nodo del canvas con `transform` distinto de `none`; seleccionar no envía `ops` (registro del socket); la caja de selección no lleva `transform` (o `matrix(1, 0, 0, 1, 0, 0)`).
- `rotate-inspector`: rect seleccionado → campo «Rotación» `0°`; escribir «30» + Enter → `transform` computado del nodo = `matrix(0.866…, 0.5, −0.5, 0.866…, 0, 0)`, `rotation: 30` en el documento y la caja de selección con la misma matriz; ↑ con Mayús → `45°`.
- `rotate-handle`: arrastrar (eventos de puntero) desde la zona `rotate-ne` 90° alrededor del centro con Mayús → `rotation` múltiplo de 15; durante el arrastre la píldora dice «N°».
- `rotate-resize`: rect 200×100 girado 90° → arrastrar el tirador `se` +40 px en pantalla hacia abajo → cambia `width` (no `height`) y la esquina `nw` local no se mueve (medida antes/después, ±1 px).
- `flip-shortcut`: ⇧H con un texto seleccionado → `flipX: true`, la herramienta sigue en Selección (no Mano), anuncio «Volteada en horizontal»; ⇧V → `flipY`; ⌘Z → deshace solo el último; sin selección, ⇧H no cambia de herramienta.
- `flip-multi`: dos rects libres seleccionados → ⇧H refleja sus posiciones (intercambian lado) y ambos `flipX: true`.
- `flip-inspector`: botones «Voltear en horizontal/vertical» con `aria-pressed` correcto y `aria-keyshortcuts`; menú contextual con las dos opciones y sus chips.
- `rotate-autolayout`: hijo de un auto layout girado 45° → los hermanos no se mueven (posiciones antes/después iguales); tiradores `se` + 4 zonas de rotación presentes.
- `rotate-instance`: hijo de instancia girado desde el Inspector → `overrides` con `rotation`; la nota de override visible.
- `rotate-screenshot`: RPC `screenshot` de un frame girado 30° → sin errores de JS, dimensiones ≈ AABB (`rotatedAabb`), no recortado.
- `rotate-narrow`: panel derecho a 320 px → la fila Rotación + botones sin `scrollWidth > clientWidth`.

## Criterios de aceptación
- [ ] **Compatibilidad:** documentos y kits existentes producen CSS, HTML y TSX byte a byte idénticos (instantáneas de `style.test.ts` y `export.test.ts`), validan sin `dropped` y no envían ops al seleccionar (estado `rotate-legacy`).
- [ ] **Hecho cuando:** giro una tarjeta 30° con el tirador (Mayús en pasos de 15°), volteo un icono con ⇧H y un texto con ⇧V, y el canvas, `jav_screenshot`, `exportHtml` y `exportReact` compilado con Vite + Tailwind v4 se ven igual (comparación documentada en el informe de T4); ⌘Z deshace cada paso.
- [ ] Campo «Rotación» y botones de volteo en el Inspector, con teclado completo y nombres accesibles; ⇧H/⇧V en el diálogo de atajos y en el menú contextual.
- [ ] Redimensionar un nodo girado/volteado mantiene la esquina opuesta; con rotación 0, el comportamiento es exactamente el de antes (prueba de `resizeRotated`).
- [ ] La rotación no mueve a los hermanos de un auto layout.
- [ ] Agrupar y desagrupar capas giradas conserva su posición visual.
- [ ] Agentes: `jav_batch_design` acepta `rotation`/`flipX`/`flipY` (también en overrides) con mensaje claro al fallar; la guía lo explica; `npx tsx scripts/smoke-mcp.ts` sigue pasando.
- [ ] `npm run typecheck && npm test` limpios (incluye `architecture.test.ts`: `transform.ts` y `flip.ts` no importan nada fuera de `core`; `handleModel.ts` y `rotationInput.ts` sin React).
- [ ] Capturas de los estados de T10 sin errores de JS.
- [ ] Los cambios ajenos sin commit de `App.tsx`, `edit.ts`, `actions.ts`, `net.ts` y `AgentPresence.tsx` siguen intactos; los commits solo llevan hunks de esta spec.
- [ ] TASKS.md 1.4 marcado con el commit; skills, AGENTS.md y guías al día (T6, T10).

## Preguntas abiertas
Ninguna bloquea. Decisiones reversibles con poco coste:
1. **Volteo como `flipX`/`flipY` y no como escala** (D1). Si 1.5 trae escala libre, `scale` se añade aparte y `flip*` siguen siendo su signo.
2. **Signo CSS (horario positivo)**, al revés que Figma (D1). Cambiarlo solo en la interfaz es un `−` en `rotationInput.ts`; el modelo no cambia.
3. **Voltear en ejes de pantalla** (cambia el signo de la rotación, como Figma) (D8). La alternativa (ejes locales) sería solo alternar el booleano.
4. **Rotación entera sin Mayús** (1°) en el tirador; el campo admite decimales. Si se prefiere continuo, quitar el redondeo en `rotationFromDrag`.
5. **Sin rotación de selección múltiple con el tirador** ni campo en multiselección: va con 1.7 (edición de propiedades en selección múltiple).
6. **Contorno del agente (`AgentPresence.tsx`) sigue en AABB** sobre nodos girados: ese archivo tiene cambios sin commit de otra sesión; se alinea con la caja orientada en una tarea posterior usando `orientedRect`.
7. **Hueco en auto layout = caja sin girar** (CSS). Un hijo girado puede solaparse con sus hermanos; es lo esperado y se documenta en la guía de agentes.
8. Comprobar con `ctx7` y compilando al implementar T4: `-rotate-[…]` con decimales, `-scale-100` y la composición `rotate`+`scale` frente a `transform` en el navegador del editor (Chromium/Electron).
