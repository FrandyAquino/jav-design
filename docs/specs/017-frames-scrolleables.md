# 017 · Frames con scroll y modo Interactuar

Pedido: «Nivel A», inspirado en Pen (pencil.dev): frames que hacen scroll de verdad, un modo para usar el contenido del canvas (scroll y enlaces) sin seleccionar, control en el Inspector, exportación HTML/React y soporte para agentes (MCP, guías y capturas). En Pen los frames de diseño no hacen scroll (motor WASM/WebGL) y solo su nodo `browser` (`<webview>`) lo hace, guardando `scrollX/scrollY` en el nodo; Jav pinta los frames como DOM/CSS reales, así que puede hacer scroll real en sus propios frames.

Estado de partida (código leído el 2026-10-30 en `master`, `29433db`):
- **Modelo**: `NodeProps.clip?: boolean` (`core/model/types.ts`), `propsShape.clip: z.boolean()` (`core/model/schema.ts`). `repairDocument` limpia props inválidas con `propsShape`. Los kits (`core/library/**`) escriben `clip: true` en cientos de nodos.
- **Lectores de `clip`** (únicos sitios que miran la forma cruda): `core/render/style.ts:100` (`if (node.clip) s.overflow = "hidden"`, lo comparten canvas y `exportHtml.ts`), `core/export/exportReact.ts:655` (`overflow-hidden` en `Builder.intrinsic`), `editor/features/inspector/AutoLayoutSection.tsx:47` (`Switch` «Recortar contenido», `commit({ clip: v || null })`). Listas de claves: `core/render/resolve.ts · INSTANCE_PROPS`, `exportReact.ts · INSTANCE_ROOT_PROPS`, `core/operations/batchReport.ts · PROP_NAMES` («el recorte»). Instantáneas: `tests/fixtures/render/legacy-styles.json` (tiene `clip: true`), `tests/fixtures/export/legacy-exports.json`.
- **Rueda** (`features/canvas/Canvas.tsx` 150–170, 677 líneas): listener no pasivo en el viewport, siempre `preventDefault`; ⌘/Ctrl (y pellizco, que llega con `ctrlKey`) = zoom hacia el cursor; sin modificador = pan (`camera.x - deltaX`, `camera.y - deltaY`). No hay ningún `scrollTop`/`scrollLeft` en el canvas.
- **Herramientas**: `state/store.ts · Tool = "select" | "frame" | "rect" | "ellipse" | "text" | "scale" | "hand"`; `Toolbar.tsx · TOOLS` (V F R O T K H); `app/App.tsx · TOOL_KEYS` y `useShortcuts`; Esc con herramienta ≠ select → `setTool("select")`; `app/ShortcutsDialog.tsx · GROUPS`. Teclas libres sin modificador: **I**, E, L, M, N, U, W, X, Y, Z (P reservada para la Pluma de `TASKS.md` 3.1).
- **Puntero** (`Canvas.onPointerDown`): botón central, Espacio o Mano → pan; tiradores; Seleccionar/Escala → selección/mover/recuadro; otras herramientas → crear. La creación calcula el origen del padre con `getBoundingClientRect` (líneas 350–357) y `lib/dom.ts · measure` (alinear, distribuir) y `libraries/insert.ts · rectOf` (insertar desde Librerías) igual: **ninguno descuenta el scroll** del padre.
- **Enlaces**: `NodeView` pone `data-jav-href` en textos y frames con `href`; el canvas nunca navega (spec 011 · D6). `isSafeHref`: `https://`, `mailto:`, `tel:`, `#ancla`, `/ruta`. Escritorio: `setWindowOpenHandler` y `will-navigate` solo abren `https` fuera (`desktop/main.ts:236–244`).
- **Overlay** (`Overlay.tsx`) se re-mide con `observeCanvas.ts` (ResizeObserver, MutationObserver, store, fuentes): **no escucha `scroll`**. Pastilla de medidas `W × H` bajo la selección; `ScaleBar.tsx` arriba al centro con Escala.
- **Capturas** (`services/screenshot.ts`): `captureNode`, `captureRegion`, `capturePage`, `captureViewport` y `captureSelection` **clonan** el DOM (`cloneNode` / html-to-image), así que un clon siempre sale con el scroll a 0. `MAX_SIDE` 4000. RPC `screenshot` (`server/api/rpc.ts:509`) y `jav_screenshot` (`server/mcp.ts:336`) con `id`, `page`, `scale`, `context`.
- **Capas de pintura** (spec 012 · D3, `nodeLayers`): `div` `position:absolute; inset:0` como primeros hijos cuando hay una imagen con opacidad < 1. Dentro de un contenedor con scroll, esos `div` se desplazan con el contenido.

Capturas de partida: `npx tsx scripts/ui-shots.ts --states design,inspector-frame --port 4611` → `.factory/shots/20261031-005716/` (sin errores de JS). En `inspector-frame` el `Switch` «Recortar contenido» cierra la sección «Auto layout».

## Objetivo
Que un frame pueda hacer scroll vertical, horizontal o en los dos ejes como en una web real: en el canvas (probándolo sin salir del editor), en la exportación HTML y React, y en las capturas de los agentes. Una persona diseña listas largas, pantallas móviles con cabecera y barra fijas por estructura (cabecera + cuerpo con scroll + barra) y carruseles, y los prueba con la herramienta **Interactuar (I)**, donde el puntero usa el contenido (scroll y enlaces) en vez de seleccionarlo.

Fuera de alcance (no-objetivos):
- **Nivel B**: nodo `browser`/`iframe`/`webview` con web viva.
- **Nivel C**: prototipado (clic → navegar entre frames, transiciones, estados hover/pressed en el modelo).
- **Hijos fijos o sticky al hacer scroll** («Fijar posición al hacer scroll» de Figma): fase posterior (Preguntas abiertas · 1). Hoy se consigue con estructura (cabecera fuera del cuerpo con scroll); las guías lo enseñan.
- Posición de scroll guardada en el documento (`scrollX/scrollY`): no se persiste (D2).
- Scroll suave, inercia propia, «pull to refresh», snap de scroll (`scroll-snap`), barras de scroll personalizadas.
- `overflow` en nodos que no son frame (rect, texto, imagen): el modelo lo acepta pero el render solo lo aplica a frames (D1).

## Decisiones (tomadas; las reversibles están en Preguntas abiertas)

### D1 · Modelo: `overflow` con `clip` como forma antigua
```ts
// core/model/types.ts
export type Overflow = "visible" | "hidden" | "scroll-x" | "scroll-y" | "scroll";
// NodeProps
/** Qué pasa con el contenido que sobresale de un frame. Si está, manda sobre `clip`. Ausente = `clip ? "hidden" : "visible"`. Léelo con `overflowOf`. */
overflow?: Overflow;
```
- `"scroll"` = los dos ejes (como el atajo de CSS). `"visible"` existe solo para poder anular un `clip`/`overflow` heredado del componente en una instancia; el editor no lo escribe en nodos normales.
- `propsShape.overflow = z.enum(["visible", "hidden", "scroll-x", "scroll-y", "scroll"])` (opcional, `null` borra; vale en `overrides`). `clip: z.boolean()` sigue igual, válido y canónico.
- **Precedencia**: `overflow` (si existe) > `clip: true` > visible. `clip: false` sin `overflow` = visible.
- **Forma canónica al escribir** (patrón de `paints.ts`): recortar se guarda como `clip: true` (los documentos y kits actuales no cambian y los lectores antiguos lo entienden); el scroll como `overflow`; visible borra ambas. Sin migración.
- Módulo nuevo `core/model/overflow.ts` (puro, solo importa de `core/model`): **nadie más inspecciona `clip` ni `overflow` crudos**.
```ts
export const OVERFLOWS: readonly Overflow[];                    // orden del Inspector: visible, hidden, scroll-y, scroll-x, scroll
export function overflowOf(node: Pick<NodeProps, "overflow" | "clip"> & { type?: NodeType }): Overflow;
// En un nodo que no es frame (ni instancia), los modos de scroll se leen como "hidden".
export type ScrollAxis = "x" | "y" | "both";
export function scrollAxisOf(node): ScrollAxis | null;           // null si no hace scroll
export function clipsContent(node): boolean;                     // hidden o cualquier scroll
/**
 * Patch para pasar a `mode`. `inherited` = lo que valdría sin las props propias (raíz del componente en una
 * instancia, nodo del componente en un override); por defecto "visible".
 * visible → { overflow: null, clip: null } (o { overflow: "visible" } si inherited ≠ visible)
 * hidden  → { clip: true, overflow: null } (o { overflow: "hidden" } si inherited es un scroll)
 * scroll* → { overflow: mode, clip: null }
 */
export function overflowPatch(mode: Overflow, inherited?: Overflow): { overflow: Overflow | null; clip: true | null };
```
- `resolve.ts · INSTANCE_PROPS` y `exportReact.ts · INSTANCE_ROOT_PROPS` ganan `"overflow"`. `batchReport.ts · PROP_NAMES.overflow = "el scroll"` (y `clip` sigue «el recorte»).
- Prueba de guardia en `tests/core/model/overflow.test.ts`: busca `\.clip\b` y `\.overflow\b` sobre nodos en `src/` (sin `core/library/`) y falla si aparecen fuera de `overflow.ts` (lista de excepciones vacía).

### D2 · La posición de scroll no se guarda en el documento
Vive en el DOM (`scrollTop`/`scrollLeft` del elemento del frame), ni en el `.jav` ni en el store:
- Cada tick de rueda sería un lote: ruido en el historial (⌘Z desharía scrolls), deltas a todos los editores y conflictos entre dos personas mirando el mismo frame.
- Los agentes y la exportación deben ver un estado determinista (el inicio, como al abrir la web); con posición guardada la captura dependería de lo último que tocó alguien.
- Pen la guarda en `browser` porque es una web viva cuyo estado no se puede reconstruir; un frame de Jav sí.
Consecuencias: React conserva el elemento entre renders (mismo `key`), así que el scroll sobrevive a ediciones, ⌘Z y deltas de agentes; se pierde al cambiar de página o recargar (vuelve a 0). Salir de Interactuar **no** lo reinicia (la persona desplaza hasta un elemento, pulsa V y lo edita).

### D3 · Render (`nodeStyle`, canvas y HTML)
Sustituye `if (node.clip) s.overflow = "hidden"` por `overflowOf(node)` (solo frames e instancias para los modos de scroll):
| Modo | CSS |
|---|---|
| `visible` | nada (como hoy) |
| `hidden` | `overflow: hidden` (byte a byte igual que hoy) |
| `scroll-y` | `overflowX: "hidden"`, `overflowY: "auto"`, `scrollbarWidth: "thin"` |
| `scroll-x` | `overflowX: "auto"`, `overflowY: "hidden"`, `scrollbarWidth: "thin"` |
| `scroll` | `overflow: "auto"`, `scrollbarWidth: "thin"` |
- `auto` y no `scroll`: la barra solo aparece si hay algo que desplazar. `thin` en canvas, HTML y React por igual (barras discretas y mismo layout en los tres). Sin `overscroll-behavior` en la exportación (la web decide; en el canvas la rueda la gobierna D5).
- Un eje `hug` en la dirección del scroll crece con el contenido y nunca desplaza (CSS); el Inspector lo avisa (D7).
- Los hijos `absolute` (spec 015) y los de un frame libre se desplazan con el contenido y cuentan para el área desplazable (el frame es su bloque contenedor).
- **Limitación conocida**: las capas de `nodeLayers` (imagen con opacidad < 1 en el relleno del propio frame con scroll) se desplazan con el contenido. Se avisa en el Inspector (D7); el arreglo es la estructura de dos capas de la fase de sticky (Preguntas abiertas · 1).
- `NodeView` añade `data-jav-scroll="x" | "y" | "both"` a los frames con scroll (lo usan la rueda, las teclas y las capturas). Las instancias lo reciben por su raíz expandida.

### D4 · Herramienta Interactuar (I)
- `Tool` gana `"interact"`. Botón en la barra tras «Escala» y antes de «Mano»: icono `Pointer` (lucide) 16, `aria-label`/`data-tip` «Interactuar», `aria-keyshortcuts="I"`, `aria-pressed`. Tecla **I** en `TOOL_KEYS`. Esc vuelve a Seleccionar (regla actual). `setTool("interact")` limpia `hover`.
- **Puntero**: arrastrar con el botón principal mueve el lienzo (como la Mano; cursor `default`, `grabbing` al arrastrar). Un clic sin moverse más de 3 px de pantalla sobre `[data-jav-href]` activa el enlace (D6). Sobre una barra de scroll nativa (punto fuera de `clientWidth`/`clientHeight` del frame, a escala de zoom) no se captura el puntero: la barra se arrastra sola. Botón central y Espacio, como siempre. Doble clic y menú contextual no hacen nada.
- **Selección**: se conserva pero no se pinta (ni caja, ni tiradores, ni hover, ni pastilla). Las etiquetas de frames y la presencia de agentes sí se ven (transparencia de agentes). Al volver a V reaparece.
- **Teclado en Interactuar**: solo valen Esc, «?», las teclas de herramienta, ⌘Z/⇧⌘Z/⌘Y, zoom (⌘+, ⌘−, ⌘0, ⇧1, ⇧2), Re Pág/Av Pág (páginas), ⌘\ y ⌘C. Todo lo que edita la selección invisible se ignora sin aviso (Supr, Enter, F2, ⌘D, ⌘G, ⇧A, ⇧H/⇧V, ⌘]/[, ⇧⌘H/L, ⌥⌘K/B, ⌘A, ⌘X, ⌘V, menú contextual por teclado). Flechas: desplazan el **frame activo** (el último que recibió rueda o, si no, el más interno con scroll bajo el puntero) 40 px de contenido, Mayús 400 px; sin frame activo no hacen nada (nunca mueven capas).
- **Barra «Interactuar»** (`InteractBar`, arriba al centro como `ScaleBar`, D8): dice en qué modo estás y cómo salir.
- Hover: el modelo no tiene estados hover; en Interactuar solo cambia el cursor a `pointer` sobre `[data-jav-href]` (regla CSS bajo `[data-jav-interact]`).

### D5 · Rueda: quién recibe cada gesto (`features/canvas/wheelModel.ts`, puro)
```ts
export interface Scroller { id: string; axis: ScrollAxis; left: number; top: number; maxLeft: number; maxTop: number }
export interface WheelInput {
  mode: "design" | "interact"; zoomKey: boolean /* ⌘ o Ctrl (incl. pellizco) */; alt: boolean; shift: boolean;
  dx: number; dy: number /* px, ya normalizados */; zoom: number;
  chain: Scroller[] /* frames con scroll bajo el puntero, de dentro afuera */;
  latch: { id: string; at: number } | null; now: number;
}
export type WheelPlan =
  | { kind: "zoom" } | { kind: "pan"; dx: number; dy: number }
  | { kind: "scroll"; id: string; left: number; top: number } | { kind: "none" };
export const LATCH_MS = 150;
export function normalizeDelta(e: { deltaX: number; deltaY: number; deltaMode: number }, shift: boolean): { dx: number; dy: number };
export function wheelPlan(i: WheelInput): { plan: WheelPlan; latch: { id: string; at: number } | null };
```
Reglas, en orden:
1. `zoomKey` → zoom hacia el cursor (como hoy), en cualquier modo, también sobre un frame con scroll.
2. Puede hacer scroll si `mode === "interact"` **o** `alt` (⌥ + rueda en diseño: «mirar» un frame sin cambiar de herramienta). Si no → pan (como hoy).
3. **Enganche**: si hay `latch` con `now − at < LATCH_MS` y ese frame sigue en `chain`, el gesto es suyo: se desplaza ese frame (recortado a sus límites) y, si ya está en el borde, `none` (no se pasa al lienzo a mitad de gesto: equivale a `overscroll-behavior: contain` durante la inercia del trackpad).
4. Sin enganche: el primer frame de `chain` que pueda moverse en la dirección del delta (eje permitido y no en el borde) recibe el gesto y queda enganchado. Si ninguno puede → pan del lienzo (encadenamiento al canvas solo al **empezar** un gesto).
5. Desplazamiento = delta ÷ `zoom` (el contenido sigue a los dedos a cualquier zoom), redondeado a 2 decimales y recortado a `[0, max]`. `deltaMode` 1 (líneas) × 16 y 2 (páginas) × 800. Mayús sin `deltaX` convierte `deltaY` en horizontal (ratones en Windows; en macOS ya llega como `deltaX`).
6. Siempre `preventDefault` (el navegador nunca desplaza nada por su cuenta: todo pasa por `scrollTo`, `behavior: "instant"`).
- Un frame girado se desplaza en sus ejes locales (se acepta; nota en las guías no hace falta).

### D6 · Enlaces en Interactuar
- `linkAction(href)` (puro, `features/canvas/interactModel.ts`): revalida con `isSafeHref`; `https:` (comprobado con `new URL`) → `{ kind: "open", url, label: host + ruta (máx. 40 car.) }`; el resto (`#`, `/`, `mailto:`, `tel:`) → `{ kind: "copy", href }`.
- `open`: aviso `pushToast({ message: "Enlace a «{label}»", actions: [{ label: "Abrir" }], group: "interact-link", duration: 6000 })`; «Abrir» hace `window.open(url, "_blank", "noopener,noreferrer")` (en escritorio lo abre el navegador del sistema por `setWindowOpenHandler`). Nunca se abre sin ese segundo clic: el enlace lo pudo escribir un agente leyendo un documento.
- `copy`: aviso «Este enlace funciona en la exportación: «{href}»» (truncado a 60, completo en `tip`) con «Copiar enlace» (`navigator.clipboard.writeText`).
- El canvas nunca navega (spec 011 · D6 se mantiene).

### D7 · Inspector: «Desbordamiento»
En `AutoLayoutSection`, el `Switch` «Recortar contenido» se sustituye por un `SelectInput`:
- `label="Desbordar"` (nombre accesible «Desbordar: scroll vertical»; el prefijo va en cada opción como en «Justificar: centro»), opciones en este orden: «Desbordar: sin recortar» (`visible`), «Desbordar: recortar contenido» (`hidden`), «Desbordar: scroll vertical» (`scroll-y`), «Desbordar: scroll horizontal» (`scroll-x`), «Desbordar: scroll en ambos ejes» (`scroll`, `short` «Desbordar: scroll en ambos»). Opciones y notas en `features/inspector/overflowOptions.ts` (puro).
- Elegir envía `sendOps([{ op: "update", id, props: overflowPatch(mode, inherited) }], "Desbordamiento")`; `inherited` = valor del componente si el nodo es interno de una instancia (lo calcula `overflowOptions.inheritedOverflow(doc, id)` con `expandInstance` sin el override), si no `"visible"`. Abrir la sección no escribe nada (documento con `clip: true` → «Recortar contenido»).
- Notas bajo el selector (`text-[11px] leading-snug text-muted`, una sola, la primera que aplique):
  1. Scroll con el eje en «Ajustar» (`hug`): «Con alto «Ajustar», el frame crece con su contenido y no hace scroll.» / «Con ancho «Ajustar», …» / «Con ancho y alto «Ajustar», …».
  2. Scroll con relleno en modo capas: «Las imágenes con opacidad del relleno se desplazan con el contenido.»
  3. Cualquier scroll: «Pruébalo con <kbd>I</kbd> (Interactuar) o con <kbd>⌥</kbd> + rueda.» (`Alt` fuera de Mac; `kbd` de jav-app-ui).

### D8 · Indicadores en el canvas
- **Interactuar**: `InteractBar` (`absolute inset-x-0 top-3`, centrada, `data-jav-ignore`, `role="group"` `aria-label="Interactuar"`): icono `Pointer` 13 + «Interactuar» (12 px 500) + pista 11 px `text-muted` «La rueda desplaza los frames con scroll» (oculta bajo 420 px de canvas, `@container`) + botón «Salir» (`h-7 px-2.5`, `aria-keyshortcuts="Escape"`, `data-tip` «Volver a Seleccionar»). Un `role="status"` `sr-only` anuncia al entrar: «Modo Interactuar. La rueda desplaza los frames con scroll; Esc para salir.»
- **Diseño**: con un solo frame con scroll seleccionado, la pastilla de medidas dice «390 × 844 · Scroll vertical» (o «· Scroll horizontal», «· Scroll»). Mientras se rota o escala, la pastilla de siempre.
- **Revelar al seleccionar**: si la selección cambia a una capa tapada por el recorte de un ancestro con scroll (p. ej. elegida en Capas), cada ancestro con scroll se desplaza lo mínimo para mostrarla (`nearest`, instantáneo; nunca mueve la cámara). Si ya se ve, nada.
- El Overlay se re-mide al hacer scroll dentro del mundo (`scroll` en captura, pasivo, en `observeCanvas`).

### D9 · Posiciones dentro de un frame desplazado
Las coordenadas `x/y` de los hijos son del contenido, no de la vista:
- Crear con F/R/O/T dentro de un frame desplazado: el origen del padre descuenta `scrollLeft/scrollTop` (Canvas).
- `lib/dom.ts · measure` (alinear, distribuir) suma el scroll del padre a `x/y` (y a `inner`).
- Insertar desde Librerías: `catalog.ts · Rect` gana `scrollX?`/`scrollY?` opcionales y `placeIn` los suma en padres libres; `libraries/insert.ts · rectOf` los rellena con `scrollLeft/scrollTop`.
- Mover, redimensionar, imanes y reordenar trabajan con deltas o cajas visuales: no cambian.

### D10 · Capturas (`jav_screenshot`) y exportación
- Las capturas muestran **siempre** los frames con el scroll al principio (como al abrir la exportación), aunque la persona los tenga desplazados: es lo que ya hacen los clones y es determinista.
- Opción nueva `expand?: boolean` (MCP zod, `rpc.ts` la reenvía solo si es booleano, `ScreenshotRequest` en servidor y editor): con `id` y `context` 0, en el clon cada frame con scroll del nodo pasa a `overflow: visible` en sus ejes y crece hasta su `scrollWidth/scrollHeight`; sus ancestros dentro del nodo capturado pasan de tamaño fijo o `flex: 1 1 0` a `auto` con `min-*` = tamaño medido, para que el navegador recoloque lo demás; el tamaño de la imagen se mide tras el relayout. Tope: 20 000 px de canvas por eje (lo que pase, se corta y se avisa); `MAX_SIDE` sigue reduciendo la escala. La lógica de qué elementos y qué estilos (`expandPatches`) es pura en `services/scrollExpand.ts`.
- Avisos nuevos (`captureWarnings.ts`), en el texto del MCP como `Aviso: …`:
  - `scrollHiddenWarning(id, px)`: «el frame "{id}" tiene {px} px de contenido con scroll que no salen en la captura; repite con expand: true para verlo entero» (uno por frame, máx. 3 y «…y N más»; solo sin `expand`). Usa el id (validado), nunca el nombre.
  - `EXPAND_IGNORED`: «expand solo se aplica con id y context 0; se ignoró».
  - `EXPAND_CAPPED`: «el contenido desplegado pasaba de 20000 px y se cortó».
- Capturas del chat (`captureViewport`, `captureSelection`): también salen con scroll 0 (limitación; Preguntas abiertas · 4).
- **HTML**: sale solo de `nodeStyle` (D3); `exportHtml.ts` no cambia.
- **React + Tailwind v4** (`Builder.intrinsic`): `hidden` → `overflow-hidden` (igual que hoy); `scroll-y` → `overflow-x-hidden overflow-y-auto [scrollbar-width:thin]`; `scroll-x` → `overflow-x-auto overflow-y-hidden [scrollbar-width:thin]`; `scroll` → `overflow-auto [scrollbar-width:thin]`. Compilar de verdad (Vite/`@tailwindcss/node`) y comparar con el canvas (regla de AGENTS.md).

### D11 · Agentes
- `guidelines.ts` · props comunes: `clip` → «clip (= overflow "hidden"), overflow ("hidden" | "scroll-y" | "scroll-x" | "scroll"; solo frames; manda sobre clip)». Pantallas (línea 120): añadir «; contenido más alto que la pantalla: un cuerpo con overflow "scroll-y" (ver layout)».
- Tema `layout`, viñetas nuevas:
  - «Scroll: un frame de alto fijo o "fill" con overflow "scroll-y" desplaza su contenido (en el editor con la herramienta Interactuar y en la exportación). Con height "hug" crece y no hay nada que desplazar.»
  - «Pantalla con cabecera y barra fijas: raíz vertical de tamaño fijo con clip true → cabecera → cuerpo con width "fill", height "fill" y overflow "scroll-y" → barra inferior. No hay hijos "fijos al hacer scroll": se consigue con esta estructura.»
  - «Carrusel: fila horizontal con width "fill", overflow "scroll-x" y gap; los hijos con ancho fijo.»
  - «jav_screenshot muestra los frames con scroll en su inicio; con expand: true (id y context 0) despliega su contenido entero.»
- `mcp.ts` · `jav_batch_design`, una línea: «- overflow "scroll-y" | "scroll-x" | "scroll" hace scroll en un frame de tamaño fijo; "hidden" recorta (igual que clip: true). Guía: jav_get_guidelines("layout").» · `jav_screenshot`: descripción + «Los frames con scroll salen en su posición inicial; expand: true (con id y sin context) despliega su contenido.»; `expand: z.boolean().optional().describe("Despliega los frames con scroll del nodo para ver su contenido entero (solo con id y context 0)")`.
- `skills/jav-design/SKILL.md`: una línea en las reglas de layout con el patrón cabecera + cuerpo `scroll-y` + barra.

## Experiencia
1. Tengo una pantalla 390 × 844 con 30 filas que se salen por abajo. Selecciono el frame «Lista» (vertical, `fill`) y en «Auto layout» → «Desbordamiento» elijo «Scroll vertical». La lista se recorta; la nota dice «Pruébalo con I (Interactuar) o con ⌥ + rueda.» La pastilla bajo la selección: «358 × 640 · Scroll vertical».
2. Con ⌥ + rueda sobre la lista, la lista se desplaza; sin ⌥, la rueda mueve el lienzo como siempre.
3. Pulso **I**. Arriba aparece «Interactuar · La rueda desplaza los frames con scroll · Salir». La selección desaparece. La rueda sobre la lista la desplaza al ritmo de los dedos; al llegar al final el gesto se queda quieto; un gesto nuevo fuera de la lista (o en su borde) mueve el lienzo. ⌘ + rueda hace zoom aunque esté encima.
4. Clic en «Ver precios» (texto con `href`): aviso «Enlace a «jav.design/precios»» con «Abrir». Clic en un `#faq`: «Este enlace funciona en la exportación: «#faq»» con «Copiar enlace».
5. Las flechas desplazan la última lista que toqué. Esc → Seleccionar; la lista sigue desplazada y la selección vuelve. Elijo en Capas la fila 28, que estaba oculta: la lista se desplaza lo justo para enseñarla.
6. Exporto a HTML y a React: la lista hace scroll en el navegador con la misma barra fina.
7. Un agente pide `jav_screenshot` de la pantalla: sale arriba del todo y con «Aviso: el frame "lista" tiene 1240 px de contenido con scroll…». Repite con `expand: true` y ve la lista entera.

Atajos nuevos: **I** Interactuar · **⌥ + rueda** scroll de un frame en diseño · flechas (en Interactuar) scroll del frame activo.

## Estados
- **Documento antiguo** (`clip: true`/sin nada): mismo CSS, HTML y TSX byte a byte; el Inspector muestra «Recortar contenido» / «Sin recortar» sin enviar nada.
- **Scroll sin contenido que desplazar**: sin barra (`auto`); Interactuar pasa la rueda al lienzo.
- **Scroll con eje «Ajustar»**: nota 1 de D7; nunca desplaza.
- **Frames con scroll anidados** (carrusel horizontal dentro de una lista vertical): la rueda horizontal mueve el carrusel, la vertical la lista (regla 4 de D5).
- **Frame en el borde al empezar el gesto**: el gesto va al siguiente con scroll o al lienzo.
- **Interactuar sin frames con scroll**: la rueda y el arrastre mueven el lienzo; clic en enlaces sigue funcionando.
- **Instancia de un componente con scroll**: hace scroll; dentro de una instancia «Desbordamiento» escribe override.
- **Bloqueada u oculta**: un frame bloqueado sí hace scroll en Interactuar (es contenido); oculto no se pinta.
- **Girado**: scroll en sus ejes locales.
- **Relleno con capas**: nota 2 de D7 (limitación conocida).
- **Cambio de página o recarga**: scroll a 0 (D2).
- **Sin conexión**: Interactuar y el scroll funcionan (todo local); el Inspector se comporta como el resto de campos.
- **Panel derecho a 320 px**: el selector y las notas caben sin desbordar (`SelectInput` con `short`).
- **Canvas estrecho**: `InteractBar` bajo 420 px oculta la pista y queda «Interactuar · Salir»; la barra de herramientas gana un botón (8 → `size-8` + gap; comprobar a 400 px de canvas que no se corta).
- **Reduced motion**: el scroll siempre es instantáneo; `InteractBar` sin animación de entrada; ningún desplazamiento animado al revelar.
- **Captura de un frame enorme con `expand`**: corte a 20 000 px con aviso.

## Diseño visual y movimiento
- Solo tokens y primitivas existentes: `SelectInput` (`ui/fields.tsx`), `kbd` de jav-app-ui, `pushToast` (`ui/Toast.tsx`), barra flotante con la misma forma que `ScaleBar`: `rounded-lg border border-line bg-panel/95 p-1 pl-2 shadow-2xl shadow-black/40 backdrop-blur`. Botón «Salir»: `h-7 rounded-md px-2.5 text-[12px] font-medium text-fg hover:bg-panel-hi transition-colors duration-150 motion-reduce:transition-none`.
- Botón de la barra de herramientas: el mismo de todas (`size-8`, activo `bg-accent text-white`).
- Barras de scroll del contenido: `scrollbar-width: thin` con el color del sistema (son del diseño, no del chrome: nada de tokens de la app).
- Movimiento (jav-motion): `InteractBar` entra con `animate-fade-in motion-reduce:animate-none` y sale al instante. **Nada se anima en el canvas**: el scroll sigue a la rueda 1:1 sin `smooth` (regla dura: nada durante pan/zoom/arrastre), revelar es instantáneo, la pastilla cambia sin transición.

## Técnico

### Núcleo (`src/core`, puro)
- `model/types.ts`, `model/schema.ts`, `model/overflow.ts` (nuevo), `render/resolve.ts`, `operations/batchReport.ts` (T1): D1.
- `render/style.ts` (T6): D3. `export/exportHtml.ts`: sin cambios.
- `export/exportReact.ts` (T7): D10.
- `library/catalog.ts` (T9): `Rect.scrollX/scrollY` en `placeIn` (D9).
- Arquitectura: `overflow.ts` solo importa de `core/model`; `architecture.test.ts` lo vigila.

### Servidor
- `api/guidelines.ts` (T2), `mcp.ts` y `api/rpc.ts` (T3): D11 y `expand` (D10). `rpc.ts`: `expand: p.expand === true` en el payload solo con `id` y `context` 0 (si no, `false` y el editor añade `EXPAND_IGNORED`).

### Editor
- `state/store.ts` (T4): `Tool` + `"interact"`; `setTool` limpia `hover` al entrar en Interactuar.
- `features/canvas/Toolbar.tsx`, `app/ShortcutsDialog.tsx`, `app/App.tsx` (T4): botón, «Interactuar» (I) y «Desplazar un frame sin salir de diseño» (⌥ rueda) en el diálogo, `TOOL_KEYS.i`, filtro de teclas (`features/canvas/interactKeys.ts`, puro: `allowedInInteract(e)`), `useClipboard` ignora cortar/pegar en Interactuar.
- `features/canvas/wheelModel.ts` (T5, nuevo, puro): D5.
- `features/canvas/NodeView.tsx` + `editor/styles.css` (T6): `data-jav-scroll`; regla `[data-jav-interact] [data-jav-href] { cursor: pointer }`.
- `features/inspector/overflowOptions.ts` (nuevo, puro) + `AutoLayoutSection.tsx` (T8): D7.
- `lib/dom.ts`, `features/libraries/insert.ts` (T9): D9.
- `features/canvas/Canvas.tsx` (T10): sustituye el efecto de rueda por `useCanvasWheel(viewportRef)` (nuevo `useCanvasWheel.ts`: lee la cadena de `[data-jav-scroll]` bajo el puntero con `elementFromPoint`, aplica `wheelPlan`, guarda el enganche y el «frame activo» en `interactActions`); ramas de Interactuar en `onPointerDown`/`onPointerUp`/`onContextMenu` (pan, clic → enlace, barras nativas); `data-jav-interact` en el viewport; origen de creación con scroll (D9). **Canvas.tsx no crece más de 10 líneas netas.** `features/canvas/interactModel.ts` (nuevo, puro): `linkAction`, `onScrollbar(rect, clientSize, zoom, point)`, `CLICK_SLOP = 3`. `state/interactActions.ts` (nuevo): `openCanvasLink`, `activeScroller`, `scrollActiveBy(dx, dy)`. `app/App.tsx`: flechas en Interactuar → `scrollActiveBy` (antes del filtro de T4).
- `features/canvas/Overlay.tsx`, `observeCanvas.ts`, `InteractBar.tsx` (nuevo), `useRevealSelection.ts` (nuevo), `revealModel.ts` (nuevo, puro: `revealScroll(container, target, scroll) → { left, top } | null`) (T11): D4 (selección oculta), D8. `Overlay` monta `<InteractBar />` con Interactuar y llama a `useRevealSelection()`: Canvas no los toca.
- `services/screenshot.ts`, `services/captureWarnings.ts`, `services/scrollExpand.ts` (nuevo) (T12): D10.

### Seguridad (jav-security)
- Sin endpoints ni mensajes WS nuevos; `expand` es un booleano validado en zod (MCP) y en `rpc.ts`; `overflow` es un enum en `propsShape` (RPC, WS y `repairDocument`).
- Enlaces: el canvas no navega; solo `https:` revalidado (`isSafeHref` + `new URL`) y tras un clic explícito en «Abrir»; `noopener,noreferrer`; en escritorio sigue el filtro `https` de `setWindowOpenHandler`. `mailto:`/`tel:`/rutas solo se copian. El `href` es dato de documento (posible inyección): nunca se interpola en HTML (`pushToast` pinta texto).
- Capturas con `expand`: tope de 20 000 px por eje antes de `toPng` (evita agotar memoria con un frame de 10⁶ px) y `MAX_SIDE` 4000 tras escalar. Los avisos usan ids (validados por `ID_RE`/zod), no nombres.
- Agentes del chat: sin herramientas ni permisos nuevos.

### Rendimiento
- Rueda: una consulta `elementFromPoint` + `closest` por evento y un `scrollTo`; el Overlay se re-mide como mucho una vez por frame (rAF ya coalescido). Estado `scroll-perf` con 500 hijos en la lista: sin tirones (medida de ms por evento en `report.json`, orientativo < 2 ms).
- `scrollbar-width: thin` y `overflow: auto` no cambian nada en frames sin scroll.

## Tareas
Roles constructores `ui`, `ux`, `motion`, revisión `security`; el núcleo lo hace `ui`. Cada archivo tiene una sola tarea por fase. `App.tsx` pasa de T4 (fase A) a T10 (fase C). Nadie más toca `state/store.ts` (T4), `styles.css` (T6), `Canvas.tsx` (T10), `Overlay.tsx` (T11).

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ui | Modelo `overflow`, lectores/escritores únicos, listas de claves (D1) | `src/core/model/types.ts`, `src/core/model/schema.ts`, `src/core/model/overflow.ts` (nuevo), `src/core/render/resolve.ts`, `src/core/operations/batchReport.ts`, `tests/core/model/overflow.test.ts` (nuevo), `tests/core/model/schema.test.ts` | — |
| T2 | ux | Guías para agentes y skill pública (D11) | `src/server/api/guidelines.ts`, `skills/jav-design/SKILL.md` | — |
| T3 | ui | Protocolo de captura `expand` y descripciones MCP (D10, D11) | `src/server/mcp.ts`, `src/server/api/rpc.ts`, `tests/server/api/rpc.test.ts` (solo casos de `expand`) | — |
| T4 | ux | Herramienta Interactuar: estado, barra, atajo I, diálogo de atajos, filtro de teclas y portapapeles (D4) | `src/editor/state/store.ts`, `src/editor/features/canvas/Toolbar.tsx`, `src/editor/app/ShortcutsDialog.tsx`, `src/editor/app/App.tsx`, `src/editor/features/canvas/interactKeys.ts` (nuevo), `tests/editor/features/canvas/interactKeys.test.ts` (nuevo) | — |
| T5 | ui | Modelo de la rueda: enganche, cadena, zoom, normalización (D5) | `src/editor/features/canvas/wheelModel.ts` (nuevo), `tests/editor/features/canvas/wheelModel.test.ts` (nuevo) | — |
| T9 | ui | Coordenadas de contenido en frames desplazados: medir, insertar desde Librerías (D9) | `src/core/library/catalog.ts`, `src/editor/lib/dom.ts`, `src/editor/features/libraries/insert.ts`, `tests/core/library/catalog.test.ts` | — |
| T6 | ui | Render: CSS por modo, `data-jav-scroll`, cursor de enlaces (D3, D4) | `src/core/render/style.ts`, `src/editor/features/canvas/NodeView.tsx`, `src/editor/styles.css`, `tests/core/render/style.test.ts`, `tests/core/export/export.test.ts` (solo un caso HTML nuevo) | T1 |
| T7 | ui | Export React: clases de overflow e instancias (D10) | `src/core/export/exportReact.ts`, `tests/core/export/exportReact.overflow.test.ts` (nuevo) | T1 |
| T8 | ux | Inspector «Desbordamiento» con notas y override (D7) | `src/editor/features/inspector/overflowOptions.ts` (nuevo), `src/editor/features/inspector/AutoLayoutSection.tsx`, `tests/editor/features/inspector/overflowOptions.test.ts` (nuevo) | T1 |
| T10 | ui | Canvas: rueda con `wheelModel`, puntero y enlaces en Interactuar, flechas, origen de creación con scroll (D4–D6, D9) | `src/editor/features/canvas/Canvas.tsx`, `src/editor/features/canvas/useCanvasWheel.ts` (nuevo), `src/editor/features/canvas/interactModel.ts` (nuevo), `src/editor/state/interactActions.ts` (nuevo), `src/editor/app/App.tsx` (solo flechas en Interactuar), `tests/editor/features/canvas/interactModel.test.ts` (nuevo) | T4, T5, T6 |
| T11 | ui | Overlay en Interactuar, pastilla «· Scroll vertical», `InteractBar`, revelar al seleccionar, re-medir con scroll (D4, D8) | `src/editor/features/canvas/Overlay.tsx`, `src/editor/features/canvas/observeCanvas.ts`, `src/editor/features/canvas/InteractBar.tsx` (nuevo), `src/editor/features/canvas/useRevealSelection.ts` (nuevo), `src/editor/features/canvas/revealModel.ts` (nuevo), `tests/editor/features/canvas/observeCanvas.test.ts`, `tests/editor/features/canvas/revealModel.test.ts` (nuevo) | T1, T4, T6 |
| T12 | ui | Capturas: `expand`, avisos de contenido oculto y tope (D10) | `src/editor/services/screenshot.ts`, `src/editor/services/captureWarnings.ts`, `src/editor/services/scrollExpand.ts` (nuevo), `tests/editor/services/captureWarnings.test.ts`, `tests/editor/services/scrollExpand.test.ts` (nuevo) | T3, T6 |
| T13 | motion | Revisión: `InteractBar` con `animate-fade-in motion-reduce:animate-none`, salida instantánea; ningún `smooth`/transición en scroll, revelar ni canvas; hover 150 ms con `motion-reduce:transition-none` | (solo clases) `src/editor/features/canvas/InteractBar.tsx`, `src/editor/features/canvas/Toolbar.tsx` | T4, T11 |
| T14 | security | Revisión con el checklist de jav-security: enlaces (D6), `expand` (tope, validación), `overflow` en `propsShape`/`repairDocument`; informe con veredicto, sin editar | (solo lectura) | T3, T10, T12 |
| T15 | ui | Estados de `ui-shots` (abajo); skills jav-app-ui (Desbordamiento, `InteractBar`, pastilla), jav-app-ux (Interactuar, rueda, enlaces, revelar), jav-motion (scroll sin animación); AGENTS.md: línea en Convenciones («Desbordamiento = `overflowOf` (`core/model/overflow.ts`); `clip: true` es la forma canónica de recortar; el scroll no se guarda en el documento. Spec 017.»); TASKS.md: entrada hecha con el commit | `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md`, `.claude/skills/jav-motion/SKILL.md`, `AGENTS.md`, `TASKS.md` | T6–T12 |

**Fase A en paralelo: T1, T2, T3, T4, T5, T9 · Fase B en paralelo: T6, T7, T8 · Fase C en paralelo: T10, T11, T12 · Fase D en paralelo: T13, T14, T15.**

(T4 deja en `App.tsx` el filtro de Interactuar con las flechas bloqueadas; T10 las conecta a `scrollActiveBy` en la fase C. T11 no toca `Canvas.tsx`: monta `InteractBar` y `useRevealSelection` desde `Overlay`. `interactActions.ts` es de T10; T11 no lo importa. T13 solo cambia clases en archivos de T4/T11, en otra fase.)

### Pruebas (`node:test`, en `tests/`)
- `core/model/overflow.test.ts` (T1): `overflowOf` (ausente, `clip: true`, `clip: false`, `overflow` gana a `clip`, scroll en un rect → `hidden`); `scrollAxisOf`; `overflowPatch` para cada modo con `inherited` visible, hidden y scroll; guardia de lectores crudos (D1).
- `core/model/schema.test.ts` (T1): `overflow` válido y `null` borra; rechaza `"auto"`; `repairDocument` quita un valor inválido; vale en `overrides`; documento legacy intacto.
- `core/render/style.test.ts` (T6): instantánea legacy intacta; CSS de la tabla D3 por modo; `overflow` gana a `clip`; texto con `overflow: "scroll-y"` → `overflow: hidden`. `export.test.ts` (T6): `exportHtml` de una lista `scroll-y` contiene `overflow-y:auto;scrollbar-width:thin`.
- `core/export/exportReact.overflow.test.ts` (T7): clases por modo; `clip: true` → `overflow-hidden` (sin cambios); instancia con `overflow` → no es llamada simple (`INSTANCE_ROOT_PROPS`); `legacy-exports.json` intacta.
- `core/library/catalog.test.ts` (T9): `placeIn` en un padre libre con `scrollY: 300` coloca el nodo 300 px más abajo en `y`; sin `scrollX/Y`, igual que hoy.
- `editor/features/canvas/wheelModel.test.ts` (T5): las seis reglas de D5 (zoom gana; diseño sin ⌥ → pan; ⌥ → scroll; enganche dentro y fuera de `LATCH_MS`; borde enganchado → `none`; borde al empezar → siguiente de la cadena o pan; eje no permitido; ÷ zoom y recorte; `deltaMode` 1 y 2; Mayús sin `deltaX`).
- `editor/features/canvas/interactKeys.test.ts` (T4): permitidas y bloqueadas de D4 (incl. ⌘C sí, ⌘X/⌘V no, flechas bloqueadas).
- `editor/features/canvas/interactModel.test.ts` (T10): `linkAction` (https → open con etiqueta truncada; `#`, `/`, `mailto:`, `tel:` → copy; `javascript:` o inválido → null); `onScrollbar` a zoom 1 y 0.5.
- `editor/features/canvas/revealModel.test.ts` (T11): visible → null; debajo/encima/izquierda → desplazamiento mínimo; más grande que la vista → alinea el inicio. `observeCanvas.test.ts`: un evento `scroll` en el mundo invalida una vez por frame.
- `editor/features/inspector/overflowOptions.test.ts` (T8): opciones y copy exactos (incl. `short`); nota que aplica por caso (hug en y, en x, en ambos; capas; scroll normal; sin scroll → ninguna).
- `editor/services/scrollExpand.test.ts` y `captureWarnings.test.ts` (T12): `expandPatches` (scroller raíz; cuerpo `fill` en raíz fija; scroller libre en frame libre; anidados), tope 20 000; textos de avisos y límite de 3.
- `server/api/rpc.test.ts` (T3): `expand` solo pasa como `true` con `id` y `context` 0; `"yes"` → `false`.

### Estados de `scripts/ui-shots.ts` (T15)
Cada uno siembra por RPC lejos del documento (y = 40000), registra las `ops` del socket y limpia (reutiliza `fxNode`, `takeOps`, `reset14`, `canvasTransitions`, `zoomOf`):
- `scroll-legacy`: frame con `clip: true` → `overflow: hidden` computado, ninguna op al seleccionar, Inspector «Recortar contenido».
- `scroll-inspector` (+ `-menu`, `-hug`): elegir «Scroll vertical» → un lote «Desbordamiento» con `{ overflow: "scroll-y", clip: null }`; «Recortar contenido» → `{ clip: true, overflow: null }`; nota de «Ajustar» con alto `hug`.
- `scroll-design-wheel`: rueda sobre la lista → la cámara se mueve y `scrollTop` no; ⌥ + rueda → `scrollTop` cambia y la cámara no; pastilla «· Scroll vertical».
- `scroll-interact` (+ `-bar`): I → `InteractBar` visible, sin caja de selección; rueda → `scrollTop` = delta ÷ zoom; hasta el final y seguir dentro de 150 ms → ni scroll ni pan; gesto nuevo tras 200 ms → pan; ⌘ + rueda → zoom; flechas → 40 px; Esc → Seleccionar con la selección y el `scrollTop` intactos.
- `scroll-nested`: carrusel `scroll-x` dentro de lista `scroll-y`: rueda horizontal mueve el carrusel, vertical la lista.
- `scroll-link`: clic en `https` → aviso «Enlace a «…»» y ninguna navegación (`location.href` igual); `#faq` → «Copiar enlace»; arrastre de 10 px sobre el enlace → pan, sin aviso.
- `scroll-reveal`: elegir en Capas una fila tapada → `scrollTop` mínimo y la caja de selección encima del elemento (±1 px).
- `scroll-positions`: con la lista desplazada 300 px, dibujar un rectángulo en un frame libre con scroll → `y` de contenido correcto; alinear dos hijos → `y` correctas; insertar desde Librerías → dentro de la vista.
- `scroll-export`: `exportHtml` y `exportReact` (Tailwind v4 compilado con `@tailwindcss/node`) en dos iframes: `overflow-y` computado `auto`, `scrollHeight`/`clientHeight` iguales al canvas (±1 px).
- `scroll-screenshot` (+ `-rpc`, `-expand`): sin `expand` → imagen del tamaño del frame y aviso con px ocultos; `expand: true` → alto = contenido (±1 px); con `context: 40` → `EXPAND_IGNORED`; frame de 30 000 px → `EXPAND_CAPPED`.
- `scroll-perf`: lista de 500 hijos, 60 eventos de rueda en Interactuar → sin errores de JS, ms por evento en `report.json`.
- `scroll-narrow`: panel derecho a 320 px (Desbordamiento + nota sin desbordar) y canvas de 400 px (barra de herramientas e `InteractBar` sin cortarse).

## Criterios de aceptación
- [ ] **Compatibilidad**: `legacy-styles.json` y `legacy-exports.json` sin regenerar; documentos y kits con `clip: true` idénticos; abrir el Inspector no envía ops.
- [ ] `overflow` en modelo, esquema, overrides, instancias y `repairDocument`; precedencia `overflow` > `clip`; solo `overflow.ts` lee la forma cruda (prueba de guardia).
- [ ] Canvas, HTML y React hacen scroll con el mismo CSS (tabla D3), comprobado compilando Tailwind v4 (`scroll-export`).
- [ ] Interactuar (I): sin selección visible, rueda con enganche y encadenamiento al lienzo solo al empezar el gesto, ⌘ + rueda = zoom, flechas, enlaces con aviso y sin navegar, Esc vuelve con selección y scroll intactos.
- [ ] En diseño la rueda sigue siendo pan; ⌥ + rueda desplaza un frame.
- [ ] Crear, alinear e insertar dentro de un frame desplazado escriben coordenadas de contenido.
- [ ] `jav_screenshot` con scroll al inicio, aviso de contenido oculto y `expand: true` con tope; guías y skill pública al día.
- [ ] Reduced motion: sin animación en `InteractBar`; ningún scroll animado.
- [ ] `npm run typecheck && npm test` limpios (incluido `architecture.test.ts`); estados de T15 sin errores de JS; `Canvas.tsx` crece ≤ 10 líneas netas.
- [ ] T14 con `VEREDICTO: APROBADO`.

## Preguntas abiertas
Ninguna bloquea el arranque; todas tienen decisión por defecto en la spec.
1. **Hijos fijos/sticky al hacer scroll** (Figma «Fijar posición al hacer scroll»). Recomendación: **fase posterior (spec 017)**. Un hijo «fijo» dentro de un contenedor con scroll no se puede hacer con CSS sobre un solo elemento: necesita pintar el frame en dos capas (marco con relleno/borde/radio + desplazable interior con layout y padding), cambio que toca `NodeView`, `nodeStyle`, la exportación HTML/React, las capturas y el hit-test, y que de paso arregla la limitación de `nodeLayers` (D3). `sticky` (cabeceras de sección) sí es una línea de CSS en auto layout, pero conviene diseñarlo junto con «fijo» (prop `scrollBehavior: "fixed" | "sticky"`, relación con `absolute`/`isFreeChild` y constraints de la spec 015). Mientras, la estructura cabecera + cuerpo con scroll + barra cubre las pantallas típicas.
2. **Tecla de Interactuar: I.** Libre hoy; en Figma I es el cuentagotas (Jav no lo tiene). P queda para la Pluma (`TASKS.md` 3.1). Alternativa: ⇧Espacio o sin atajo.
3. **⌥ + rueda en diseño** para desplazar un frame sin cambiar de herramienta. Recomendación: sí (barato y no choca: ⌥ + rueda no hace nada hoy). Alternativa: solo en Interactuar.
4. **Capturas del chat** («Adjuntar captura», selección) salen con scroll 0 aunque la persona vea la lista desplazada. Recomendación: aceptarlo en esta spec (los clones no conservan el scroll) y, si molesta, emular el desplazamiento en el clon con `translate` del contenido en una tarea aparte.
5. **Enlaces https con un segundo clic («Abrir»)** en vez de abrirlos directamente. Recomendación: mantener el segundo clic: el `href` puede venir de un agente que leyó contenido no fiable.
6. **Nombre `overflow` con valores `scroll-x`/`scroll-y`/`scroll`** (el pedido sugería `both`; `scroll` sigue el atajo de CSS y se lee igual en las guías). Alternativa: `"both"`.
7. **`scrollbar-width: thin` también en la exportación** (mismo layout que el canvas). Alternativa: barras del sistema en la exportación y `thin` solo en el canvas.
