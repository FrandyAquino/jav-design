# 012 · Rellenos, bordes y efectos múltiples

Pedido: TASKS.md · Sprint 1 · 1.3.

Estado de partida (código leído el 2026-10-30):
- Modelo (`core/model/types.ts`): `fill?: string` (un color, un degradado CSS o `$variable`; `isSafeColor` ya admite `linear-|radial-|conic-gradient(…)` sin `url(`), `stroke?: { color, width: NumValue, sides? }` (siempre interior), `radius?: NumValue | [tl, tr, br, bl]`, `shadow?: { x, y, blur, spread?, color }` (una sola, exterior), `opacity`, `clip`. Imagen solo como nodo `image` con `src` y `fit: "cover" | "contain"`.
- Render (`core/render/style.ts` · `nodeStyle`): `fill` → `background` (no en texto ni icono; el texto usa `color ?? fill`). El borde y la sombra se pintan como `box-shadow` (borde = `inset 0 0 0 W C`, o una sombra `inset` por lado con `SIDE_OFFSET`). Imagen → `background-image: url("…")` + `background-size: fit`. Colores con `resolveColor` (modos de tema, `MISSING_COLOR` si falla).
- Instancias (`render/resolve.ts` · `INSTANCE_PROPS`) y `exportReact` (`INSTANCE_ROOT_PROPS`) copian `fill`, `stroke`, `radius`, `shadow`… a la raíz expandida.
- Exportación: `exportHtml` usa `nodeStyle` tal cual. `exportReact` (Builder): `bg-…` (token o `bg-[…]`), `inset-ring`/`inset-ring-N` + `inset-ring-<color>` para el borde completo, `inset-shadow-[…]` por lados, `shadow-[x_y_blur_spread_color]` (color de token como `var(--color-…)`), `rounded-{tl,tr,br,bl}-…`. `arb()` pasa por `cssSafe`, que **borra `url(`**: una imagen no puede ir en una clase arbitraria.
- Inspector (`Inspector.tsx`, 491 líneas): «Relleno» (un `ColorInput`), «Borde» (+/−, color, W, lados), «Apariencia» (un solo «Radio» —muestra `radius[0]` si es tupla—, «Opacidad», enlace del frame), «Sombra» (+/−, solo Y, Desenfoque y color; X y extensión no se pueden tocar). `ColorInput` (`ui/fields.tsx`) resuelve `$var` con los modos del nodo y tiene `<select>` nativo de variables.
- Agentes: `assertNoRemoteUrls` (`server/storage/exports.ts`) bloquea en sandbox cualquier string remota bajo una clave `src` o `value`, **a cualquier profundidad**. `resolveAttachmentSources` (`server/storage/attachments.ts`) sustituye `attachment:<id>` en cualquier clave `src` anidada (hasta 64 niveles). Las dos cosas valen ya para un `src` dentro de un relleno si la clave se llama `src`.
- Capturas (`services/screenshot.ts`): html-to-image (`toPng`) con `warnings` en el resultado. El canvas pinta con `NodeView` (`div` por nodo, `data-jav-id`) y admite previsualización local con `store.patches` (`setPatches`).
- `editor/lib/pageStyles.ts` (panel de página) recoge colores de `fill`, `color` y `stroke.color` y los sustituye por variables.

## Objetivo
Que una capa tenga la pintura de una herramienta de diseño seria: varios rellenos apilados (color, degradado lineal/radial/angular editable con paradas, imagen con rellenar/ajustar/estirar), cada uno con opacidad y modo de fusión; varios bordes con posición interior/centro/exterior y discontinuos; varias sombras (también interiores), desenfoque de capa y de fondo; modo de fusión del nodo; y en el Inspector, radio por esquina y sombra completa (X, Y, desenfoque, extensión). El canvas, las capturas, `exportHtml` y `exportReact` se ven igual, los colores aceptan `$variable` con temas y los documentos y agentes actuales siguen funcionando sin cambiar nada.

Fuera de alcance:
- Tiradores de degradado sobre el canvas (el editor visual vive en el Inspector). Degradados «diamante» y repetidos.
- Relleno, degradado o borde **en textos** (el texto sigue pintando con `color`; `textShadow` tampoco entra: una sombra en un texto sigue siendo la de su caja, como hoy).
- Bordes con degradado o imagen, discontinuos con patrón propio (largo de trazo/hueco), discontinuos por lados, más de un discontinuo por capa (ver D4).
- Recorte, rotación, filtros o ajustes de color (exposición, contraste…) de una imagen de relleno; mosaico (`tile`).
- Estilos de efecto/relleno con nombre reutilizables (tipo «Elevación 2» de Figma); se puede seguir usando `$variable` en cada color.
- Que la fusión de una capa raíz mezcle con el fondo de la página (ver D7).

## Decisiones (tomadas; el usuario pidió no parar a preguntar)

### D1 · Compatibilidad: se ensanchan las props existentes, sin migración
`fill`, `stroke` y `shadow` aceptan **la forma de siempre o una lista**. No hay props nuevas `fills`/`strokes`/`effects`.
- Por qué: (1) una sola fuente de verdad: con `fill` y `fills` a la vez habría que decidir quién gana, y el texto ya usa `fill` como color de reserva; (2) todos los documentos, kits (`jav`, `shadcn`, `starter`), guías y la memoria de los agentes usan las formas simples: siguen siendo válidas y **canónicas** cuando bastan; (3) los overrides de instancia, los deltas y `update` reemplazan la prop entera, así que una lista funciona sin código nuevo en `ops.ts`/`documentDelta.ts`; (4) `repairDocument` no cambia de forma: una prop inválida se descarta entera, como hoy.
- Sin migración: abrir un documento no reescribe nada. El Inspector escribe siempre la **forma más compacta** que represente el valor (`compactFill`, `compactStrokes`, `compactShadows`, D9): un solo color sólido sin opacidad ni fusión vuelve a ser `"#fff"`; un solo borde, un objeto; una sola sombra, un objeto.
- La lectura pasa siempre por normalizadores puros (`paintsOf`, `strokesOf`, `shadowsOf`, `stopsOf` en `core/model/paints.ts`): nadie más inspecciona la forma cruda.

### D2 · Modelo
```ts
// core/model/types.ts
export const BLEND_MODES = ["normal", "multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn",
  "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"] as const;
export type BlendMode = (typeof BLEND_MODES)[number];
export type ImageFit = "cover" | "contain" | "stretch";

interface PaintBase {
  /** 0–1. Ausente = 1. */
  opacity?: number;
  /** Ausente = "normal". */
  blendMode?: BlendMode;
  /** false = oculto (el ojo del Inspector). Ausente = visible. */
  visible?: boolean;
}
export interface SolidPaint extends PaintBase { type: "solid"; color: string }
/** Parada: color (`$variable`, hex, rgb…; nunca un degradado) en `position` 0–1. */
export interface GradientStop { color: string; position: number }
export interface GradientPaint extends PaintBase {
  type: "linear" | "radial" | "angular";
  /** 2–16. Un string es una parada sin posición: las de la lista se reparten a partes iguales (forma compacta). */
  stops: (string | GradientStop)[];
  /** Grados CSS (0 = hacia arriba, 90 = hacia la derecha). Lineal: dirección; angular: inicio. Ausente = 180 (lineal) / 0 (angular). */
  angle?: number;
  /** Centro en fracción de la caja (0–1). Radial y angular. Ausente = [0.5, 0.5]. */
  center?: [number, number];
  /** Radios de la elipse en fracción del ancho y del alto (0–4). Solo radial. Ausente = [0.5, 0.5] (toca los bordes). */
  size?: [number, number];
}
export interface ImagePaint extends PaintBase {
  type: "image";
  /** Como `src` de un nodo image (isSafeSrc): data:image en base64, http(s) o ruta relativa; agentes: data: o attachment:. */
  src: string;
  /** cover = Rellenar, contain = Ajustar, stretch = Estirar. Ausente = cover. */
  fit?: ImageFit;
}
export type Paint = SolidPaint | GradientPaint | ImagePaint;
/** Forma simple (color / degradado CSS / $variable), una capa o una lista. En listas, el índice 0 es la capa de ARRIBA. */
export type Fill = string | Paint | (string | Paint)[];

export type StrokeAlign = "inside" | "center" | "outside";
export type StrokeStyle = "solid" | "dashed" | "dotted";
export interface Stroke {
  color: string;
  width: NumValue;
  sides?: StrokeSide[];
  /** Ausente = "inside" (todos los bordes anteriores). */
  align?: StrokeAlign;
  /** Ausente = "solid". dashed/dotted: sin `sides` y como mucho uno por capa (D4). */
  style?: StrokeStyle;
  visible?: boolean;
}
export interface Shadow {
  x: number; y: number; blur: number; spread?: number; color: string;
  /** Sombra interior. Ausente = exterior. */
  inset?: boolean;
  visible?: boolean;
}

// NodeProps (cambios)
fill?: Fill;
stroke?: Stroke | Stroke[];
shadow?: Shadow | Shadow[];
/** Desenfoque de capa en px (0–250), o `$variable`. */
blur?: NumValue;
/** Desenfoque de fondo en px (0–250), o `$variable`: desenfoca lo que hay detrás (vidrio). */
backdropBlur?: NumValue;
/** Modo de fusión del nodo con lo que tiene debajo dentro de su página. Ausente = "normal". */
blendMode?: BlendMode;
fit?: ImageFit; // el nodo image gana "stretch"
```
- **Orden**: en las tres listas el primero es el de arriba (como el Inspector y como `background`/`box-shadow` en CSS). Ojo: es al revés que la API de plugins de Figma; las guías lo dicen.
- Límites (constantes en `core/model/paints.ts`): `MAX_FILLS = 8`, `MAX_IMAGE_FILLS = 4` por nodo, `MAX_STOPS = 16` (mín. 2), `MAX_STROKES = 4`, `MAX_SHADOWS = 8`, `MAX_BLUR = 250`. Lista vacía = inválida (para quitar: `null`).
- `angle` se guarda como venga (cualquier número finito) y se normaliza a [0, 360) al pintar; `position`, `opacity`, `center` en [0, 1]; `size` en (0, 4].
- Los colores de paradas y de pinturas sólidas en lista aceptan `$variable` (se resuelven con los modos del nodo, como siempre). Una parada no puede ser un degradado: `isSafeStopColor` (D8). Una sólida en lista **sí** puede ser un degradado CSS o una variable cuyo valor sea un degradado (compatibilidad con `fill: "linear-gradient(…)"` metido en una lista); entonces su `opacity` se ignora (no se puede mezclar un degradado arbitrario) y el Inspector lo avisa (E.2).
- Texto e icono: `fill` en lista u objeto no se pinta (el color de reserva del texto solo usa `fill` si es un string). El lote avisa (E). `stroke` sigue sin pintarse en texto e icono (como hoy). `shadow`, `blur`, `backdropBlur` y `blendMode` valen en cualquier tipo.
- Nodo `image`: su `src`/`fit` es la capa de **arriba**; los `fill` del nodo van debajo (hoy ya pinta `fill` debajo de la imagen).
- Instancias: `blendMode`, `blur` y `backdropBlur` entran en `INSTANCE_PROPS` (resolve.ts) e `INSTANCE_ROOT_PROPS` (exportReact).

### D3 · Pintura de rellenos: capas de `background`, y `div` de capa solo cuando hace falta
Función pura `fillCss(doc, node, modes, fmt)` (`core/render/paint.ts`) con dos modos:
1. **Fondo** (por defecto): una capa CSS por pintura visible, de arriba abajo, en `background` (más `backgroundBlendMode` si alguna no es `normal`):
   - sólida → `linear-gradient(C, C)` (un color no puede ser capa intermedia de `background`);
   - degradado → `linear-gradient(<a>deg, …)` · `radial-gradient(<w>% <h>% at <cx>% <cy>%, …)` · `conic-gradient(from <a>deg at <cx>% <cy>%, …)`, paradas `C <p>%` ordenadas por posición;
   - imagen → `url("…") center / cover no-repeat` · `center / contain no-repeat` · `center / 100% 100% no-repeat` (estirar);
   - opacidad < 1 de sólida o degradado → cada color pasa a `color-mix(in srgb, C <o·100>%, transparent)`. Exacto con cualquier color resuelto, también `$variable`.
   - Un `fill` string (forma simple) sigue saliendo como hoy: `background: <color>` sin `linear-gradient`. Así el CSS de los documentos actuales **no cambia ni un byte** (prueba).
2. **Capas** (solo si alguna imagen visible tiene `opacity < 1`, que `background` no puede expresar): `fillCss` devuelve `layers: Css[]` (de abajo arriba) y el nodo no lleva `background`. Cada capa es un `div` hijo, el primero del nodo: `position:absolute; inset:0; border-radius:inherit; pointer-events:none; background:<capa>; opacity:<o>; mix-blend-mode:<m>`. El nodo gana `isolation:isolate` para que la fusión de las capas se quede dentro. Los hijos del nodo van después en el DOM, así que se pintan encima (todos son `position` relativa o absoluta); las capas absolutas no cuentan en flex ni en `gap`.
- Por qué dos modos: el modo fondo deja HTML y TSX limpios (una propiedad o una clase) para el 99 % de los casos; el de capas solo aparece cuando no hay otra forma correcta.
- Fusión por capa: en modo fondo con `background-blend-mode` (mezcla con las capas de debajo del mismo nodo); en modo capas con `mix-blend-mode` dentro del grupo aislado. En los dos casos **solo mezcla con los rellenos de debajo del mismo nodo** (Figma también mezcla con lo que hay detrás; se acepta la diferencia y se documenta en la guía).

### D4 · Bordes: `box-shadow` para los continuos, `outline` para el discontinuo
`boxShadows(doc, node, modes, fmt)` devuelve, en orden, los bordes continuos visibles y luego las sombras visibles (los bordes quedan encima de las sombras). Con `W` el ancho resuelto (≤ 0 o no finito → se omite; uno por lado negativo → 0, como hoy):
- `inside`: lo de hoy (`inset 0 0 0 W C`, o una `inset` por lado con `SIDE_OFFSET`).
- `outside`: `0 0 0 W C`; por lado, una exterior desplazada: top `0 -W 0 0 C`, bottom `0 W 0 0 C`, left `-W 0 0 0 C`, right `W 0 0 0 C` (`OUTSIDE_OFFSET`).
- `center`: la interior con `W/2` más la exterior con `W/2` (también por lado).
- No ocupan espacio ni mueven el layout (como hoy). Siguen el radio de la capa.
- **Discontinuo/punteado** → `outlineCss`: `outline: W dashed|dotted C; outline-offset: -W (inside) | -W/2 (center) | 0 (outside)`. `outline` sigue al `border-radius` (Chrome ≥ 94, Safari ≥ 16.4, Electron actual) y no la recorta el `overflow` de la propia capa.
- Por qué estas restricciones (sin `sides` y uno por capa): CSS solo tiene un `outline` por elemento y siempre en los cuatro lados. Dibujarlo con `border` cambiaría el tamaño del contenido, y con un `div` superpuesto lo recortaría `clip`. Es lo que se usa de verdad (marcos de «soltar aquí», tarjetas de borrador); se valida con mensaje claro (D8).
- Diferencia conocida (se documenta): el borde continuo interior se pinta debajo de los hijos (como hoy); el discontinuo, encima. Figma pinta los bordes de un frame encima de los hijos.

### D5 · Efectos
- Sombras: `[inset ]X Y B S C`, en orden (la primera, encima). Las interiores se pintan sobre el fondo y bajo los hijos.
- `blur` → `filter: blur(Npx)`; `backdropBlur` → `backdrop-filter: blur(Npx)` y `-webkit-backdrop-filter` (Safari, en el HTML exportado). Valores fuera de 0–250 se ajustan al pintar; 0 no emite nada.
- `blendMode` → `mix-blend-mode`.
- El desenfoque de fondo solo se ve si la capa tiene algo translúcido encima (un relleno con opacidad < 1): la guía lo dice y el Inspector lo explica en el tip.

### D6 · Variables y temas
- Todo color nuevo (paradas, sólidas en lista, bordes, sombras) se resuelve con `resolveColor(doc, v, modes)` y cambia con el tema del subárbol, en canvas, captura y HTML.
- React: el formateador de color (`fmt`) del Builder escribe `var(--color-<slug>)` para tokens de color (como hoy en las sombras), así el TSX sigue al tema por CSS. Los números (`blur`, `backdropBlur`, ancho de borde) con `$variable` se escriben resueltos en los modos por defecto (como hoy el ancho del borde).
- `fmt: (value: string) => string` es un parámetro de las funciones de `paint.ts`: el canvas/HTML pasan `v => resolveColor(doc, v, modes)`, el exportador React su `colorValue`. Una sola implementación de la geometría para los tres destinos.

### D7 · Fusión y fondo de página
El fondo de la página no participa en la fusión: en el canvas el mundo ya es un contexto de apilamiento aislado (tiene `transform`) y el fondo de la página está fuera; `exportHtml` envuelve las raíces exportadas en un contenedor con `isolation:isolate` (y nada más), y el componente React exportado lleva `isolate` en su raíz si algún descendiente tiene `blendMode`. Así los tres destinos coinciden.

### D8 · Validación y seguridad
- `safe.ts`: `isSafeStopColor(v)` = `isSafeColor(v)` y sin `gradient(`. `isSafeSrc` no cambia (ya limita a 4,5 M caracteres).
- `schema.ts`: `paintSchema` (unión discriminada por `type`, `.strict()`), `fill = z.union([color, paint, z.array(z.union([color, paint])).min(1).max(MAX_FILLS)])` con `superRefine` (≤ 4 imágenes). `strokeSchema` gana `align`, `style`, `visible` y la regla «discontinuo sin `sides`»; `stroke = z.union([strokeSchema, z.array(strokeSchema).min(1).max(4)])` con «como mucho un discontinuo». `shadowSchema` gana `inset`, `visible`; `shadow = z.union([shadowSchema, z.array(shadowSchema).min(1).max(8)])`. `blur`, `backdropBlur`: `num` con literal en 0–250. `blendMode: z.enum(BLEND_MODES)`. `fit: z.enum(["cover", "contain", "stretch"])`.
- Mensajes (los ven los agentes):
  - «fill: máximo 8 capas» · «fill: máximo 4 imágenes» · «fill: la lista no puede estar vacía; para quitar el relleno usa fill: null»
  - «stops: entre 2 y 16 paradas» · «stops[n].color: una parada no puede ser un degradado» · «stops[n].position: entre 0 y 1»
  - «stroke: un borde discontinuo o punteado va en los cuatro lados (quita sides)» · «stroke: solo un borde discontinuo o punteado por capa» · «stroke: máximo 4 bordes»
  - «shadow: máximo 8 sombras» · «blur: entre 0 y 250 px» · «backdropBlur: entre 0 y 250 px»
  - `blendMode` inválido: «blendMode inválido: usa normal, multiply, screen, overlay, darken, lighten, color-dodge, color-burn, hard-light, soft-light, difference, exclusion, hue, saturation, color o luminosity».
- Imágenes de relleno: `src` con `isSafeSrc`. **La clave se llama `src` a propósito**: `assertNoRemoteUrls` ya bloquea URL remotas de agentes en sandbox y `resolveAttachmentSources` ya resuelve `attachment:<id>` a cualquier profundidad (pruebas nuevas lo fijan). La persona sí puede pegar una URL `https://` en el editor (la CSP ya permite `img-src http: https:`).
- Inyección: toda la geometría se construye con números redondeados (`px()`, `%` con 2 decimales) y colores validados; `url("…")` con `"` → `%22` como hoy; al exportar, `escapeHtml` (HTML) y `JSON.stringify` en `style={{…}}` (React). Nada de `arb()` con imágenes (`cssSafe` quita `url(`).
- `repairDocument`: sin cambios de lógica; una prop nueva o ampliada que no valida se descarta entera con su `dropped`.

### D9 · Formas compactas (agentes y escritura canónica)
- Lectura (`paintsOf`): `"#fff"` → `[{type:"solid", color:"#fff"}]`; un objeto → `[obj]`; una lista → cada string a sólida. `stopsOf`: `["#a", "#b", "#c"]` → posiciones 0, 0.5, 1; objetos tal cual; resultado ordenado por posición (estable).
- Escritura (`compactFill(paints)`): `[]` → `null`; una sola sólida visible sin `opacity`/`blendMode` → su `color` (string); si no, lista donde cada sólida «limpia» es un string y el resto objetos. Se quitan las claves en su valor neutro (`opacity: 1`, `blendMode: "normal"`, `visible: true`, `fit: "cover"`, `align: "inside"`, `style: "solid"`, `inset: false`, `angle` por defecto, `center: [0.5,0.5]`, `size: [0.5,0.5]`). `compactStrokes`/`compactShadows`: `[]` → `null`, uno → objeto, varios → lista.
- El Inspector nunca escribe paradas string: al editar un degradado las normaliza a objetos.

## Experiencia

### A. Sección «Relleno» (frame, rect, elipse, imagen, instancia; no texto ni icono)
`FillSection.tsx`. Cabecera «Relleno» con `IconButton` «Añadir relleno» (`Plus` 12). Sin relleno: solo la cabecera (como «Borde» hoy). Con 8: el botón queda `disabled` con `data-tip` «Máximo 8 rellenos».
- Añadir: inserta arriba una sólida `#D9D9D9` (si es el primer relleno y existe `$jav.surface`, esa variable). Lote «Relleno».
- Una fila por capa, de arriba abajo, `h-7`, `grid-cols-[12px_28px_minmax(0,1fr)_52px_24px_24px] gap-1.5`:
  1. Asa `GripVertical` 12 `text-muted` (visible al pasar o con foco en la fila; `aria-hidden`): arrastrar reordena. Teclado sobre la muestra: ⌥↑ «Subir relleno», ⌥↓ «Bajar relleno» (`aria-keyshortcuts="Alt+ArrowUp"`…). Se anuncia en una región `sr-only` `aria-live="polite"`: «Relleno movido a la posición 2 de 3».
  2. Muestra `size-7 rounded-md border border-line` pintada con la propia capa (`paintPreviewCss`), botón con `aria-label` «Editar relleno 1: #FFFFFF» / «Editar relleno 2: degradado lineal» / «Editar relleno 3: imagen», `aria-haspopup="dialog"`. Abre B.
  3. Valor: sólida → campo de texto mono 11.5 como `ColorInput` (`#FFFFFF`, `$jav.surface`; Enter guarda; inválido → no envía y queda `ring-2 ring-danger/60`); degradado → texto 12 «Lineal» · «Radial» · «Angular» (abre B al pulsar); imagen → «Imagen · Rellenar» / «Ajustar» / «Estirar»; degradado CSS de la forma simple → «Degradado CSS» (mono 11.5 `text-muted-hi`, `data-tip` con el CSS).
  4. Opacidad: campo `tabular-nums` con sufijo «%» `text-muted`, `aria-label` «Opacidad del relleno», 0–100 (se ajusta). 100 quita la clave.
  5. Ojo: `IconButton` «Ocultar relleno» (`Eye` 12) / «Mostrar relleno» (`EyeOff` 12). Oculta: muestra y valor con `opacity-50`.
  6. `IconButton` «Quitar relleno» (`Minus` 12). Quitar el último → `fill: null`.
- Un documento con `fill` string muestra una sola fila igual que hoy y **no se escribe nada al abrirlo**.

### B. Editor de pintura (`PaintPopover.tsx`)
`Popover` `role="dialog"` `label` «Relleno», `w-[264px]`, alineado a la izquierda de la muestra, `origin-top-left`.
- Cabecera `p-2 border-b border-line`: `Segmented` de iconos `label` «Tipo de relleno»: «Sólido» (`Square`), «Lineal» (`MoveDownRight`), «Radial» (`CircleDot`), «Angular» (`RotateCw`), «Imagen» (`Image`); cada opción con `title` = su nombre.
- Cambiar de tipo convierte en el mismo lote «Relleno»: sólida → degradado: paradas `[{color, position:0}, {color:"transparent", position:1}]`; degradado → sólida: color de la primera parada; degradado ↔ degradado: conserva paradas y ángulo; → imagen: muestra el cuerpo de imagen vacío **sin enviar nada** hasta que haya una imagen; imagen → otro: color `#D9D9D9`.
- **Sólido**: `ColorInput` (con `modes` del nodo; acepta `$var`) y `Field` «Opacidad» (%).
- **Degradado**: `GradientEditor` (C) y `Field` «Opacidad».
- **Imagen**: vista previa `h-[120px] w-full rounded-md bg-field` con la imagen y el ajuste elegidos (vacía: icono `ImagePlus` 16 `text-muted` + «Arrastra una imagen aquí» 11 px `text-muted`); botón secundario «Elegir imagen…» (`Upload` 13, `h-7`; `input type=file` `sr-only`, `accept="image/png,image/jpeg,image/gif,image/webp,image/avif"`); se puede soltar un archivo en la vista previa o pegar (⌘V con el foco en el diálogo). Campo `TextInput` placeholder «https://…» para una URL. `Segmented` `label` «Ajuste de la imagen»: «Rellenar» (tip «Cubre toda la capa; recorta lo que sobra»), «Ajustar» (tip «Se ve entera; puede dejar huecos»), «Estirar» (tip «Ocupa toda la capa deformándose»). `Field` «Opacidad».
  - El archivo se lee en el navegador, se valida con `sniffImage` (`core/model/imageInfo.ts`, magic bytes) y entra como `data:image/…;base64`. Errores (11 px `text-danger`, `role="alert"`, no se envía nada): «El archivo no es una imagen (PNG, JPEG, GIF, WebP o AVIF).» · «La imagen pesa más de 3 MB.» · «Dirección no válida: usa https://… o elige un archivo.» · «Esta capa ya tiene 4 imágenes.»
- **Degradado CSS** (forma simple heredada): cuerpo con `TextInput` mono con el CSS, la nota «Degradado escrito como CSS.» (11 px `text-muted`) y el botón «Convertir en editable» (`parseCssGradient`, D-Técnico). Si no se puede: botón `aria-disabled` con tip «No se puede convertir: edítalo como texto». Una sólida en lista cuyo valor es un degradado muestra además «La opacidad no se aplica a un degradado escrito como CSS.»
- Pie `p-2 border-t border-line`: `SelectInput` `label` «Modo de fusión» (lista F).
- Todos los cambios de un control → un `update` con el `fill` compacto entero, lote «Relleno». Arrastres (paradas, centro): vista previa local con `setPatches` y **un** lote al soltar.

### C. Editor de degradado (`GradientEditor.tsx`)
- Barra `h-6 rounded-md` con el degradado sobre un damero (`bg-field` + `bg-[conic-gradient(...)]` con tokens; ver Diseño). Encima, una asa por parada: `size-3.5 rounded-full border-2 border-fg shadow` rellena con su color, `role="slider"`, `aria-label` «Parada 2 de 3», `aria-valuemin=0` `aria-valuemax=100` `aria-valuenow`, `aria-valuetext` «35 %, #FF7A45». La seleccionada: `ring-2 ring-accent`. Una parada `$var` muestra el color resuelto en los modos del nodo.
- Ratón: arrastrar mueve (0–100, Mayús = pasos de 5 %); clic en la barra fuera de un asa añade una parada en esa posición con el color interpolado (si los vecinos se pueden resolver a sRGB; si alguno es `$var`, copia el de la izquierda) y la selecciona. Con 16 paradas no añade y la barra tiene `data-tip` «Máximo 16 paradas».
- Teclado en un asa: ←/→ 1 %, Mayús+←/→ 10 %, Inicio/Fin 0/100 %, Supr/Retroceso quita (si quedan > 2). Tab recorre asas y controles.
- Debajo, la parada seleccionada: `ColorInput` (con `modes`; acepta `$var`), `Field` «Posición» (%, 0–100) y `IconButton` «Quitar parada» (`Minus` 12; con 2 paradas `disabled` + tip «Un degradado necesita al menos 2 paradas»).
- Fila de geometría: lineal y angular → `Field` «Ángulo» (°, `tabular-nums`) + `IconButton` «Girar 90°» (`RotateCw` 12) + `IconButton` «Invertir paradas» (`ArrowLeftRight` 12). Radial → «Invertir paradas». Radial y angular → `Grid` «X» / «Y» (centro en %, tips «Centro horizontal», «Centro vertical»). Radial → `Grid` «Ancho» / «Alto» (% de la caja, tips «Radio horizontal», «Radio vertical»).

### D. Sección «Borde» (`StrokeSection.tsx`)
- Cabecera «Borde» con `IconButton` «Añadir borde» (`Plus` 12; con 4: `disabled` + tip «Máximo 4 bordes»). El primero: `{ color: "$jav.line" si existe, si no "#E7E4DC", width: 1 }` (como hoy). Los siguientes se añaden arriba con el mismo color.
- Un bloque por borde (separados por `border-t border-line/60 pt-2`):
  1. `ColorInput` + ojo «Ocultar borde»/«Mostrar borde» + «Quitar borde» (`Minus`).
  2. `Grid`: `NumberInput` «W» (title «Grosor del borde») · `SelectInput` `label` «Posición del borde»: «Interior», «Centro», «Exterior».
  3. `Grid`: `SelectInput` `label` «Estilo del borde»: «Continuo», «Discontinuo», «Punteado» · `ToggleGroup` «Lados del borde» (como hoy). Con estilo no continuo los lados quedan `aria-disabled` + `opacity-50` con tip «Los bordes discontinuos van en los cuatro lados»; elegir «Discontinuo» con lados los quita en el mismo lote. Si otro borde ya es discontinuo o punteado, esas dos opciones salen `aria-disabled` con tip «Solo un borde discontinuo por capa».
- Lote «Borde» con `compactStrokes`.

### E. Sección «Efectos» (`EffectsSection.tsx`, sustituye a «Sombra»)
- Cabecera «Efectos» con `IconButton` «Añadir efecto» (`Plus` 12): añade una sombra `{ x: 0, y: 8, blur: 24, spread: -6, color: "rgba(20,19,26,0.18)" }` (la de hoy) arriba. Con 8 sombras, desenfoque de capa y de fondo ya puestos: `disabled` + tip «No caben más efectos».
- Una fila por efecto: primero las sombras en su orden, luego «Desenfoque de capa», luego «Desenfoque de fondo». Cabecera de fila: `SelectInput` `label` «Tipo de efecto»: «Sombra», «Sombra interior», «Desenfoque de capa», «Desenfoque de fondo» (los desenfoques ya presentes salen `aria-disabled` con tip «Ya hay un desenfoque de capa» / «… de fondo») + ojo (solo sombras; en desenfoques un hueco `size-6` para alinear) + «Quitar efecto» (`Minus`).
  - Sombra / Sombra interior: `Grid` «X» (title «Desplazamiento horizontal»), «Y» («Desplazamiento vertical»), «Desenfoque» («Radio del desenfoque»), «Extensión» («Crece (+) o encoge (−) la sombra»); `ColorInput` con `modes`.
  - Desenfoques: `NumberInput` «Desenfoque» (title «Radio en px, de 0 a 250»; se ajusta al rango). Fondo: nota 11 px `text-muted` «Se ve a través de los rellenos translúcidos de esta capa.»
- Cambiar el tipo convierte en el mismo lote: sombra ↔ interior (`inset`), sombra → desenfoque (quita la sombra; `blur: 8` o `backdropBlur: 16`), desenfoque → sombra (la de por defecto).
- Lote «Efectos». Reordenar sombras: ⌥↑/⌥↓ sobre el selector de tipo, como en Relleno.

### F. «Apariencia» (`AppearanceSection.tsx`, extraída de `Inspector.tsx`)
- Fila 1 (`Grid`): «Radio» (si no es elipse, texto ni icono) + `IconButton` «Esquinas independientes» (`SquareRoundCorner` 12, `aria-pressed`) dentro del mismo `Field`; «Opacidad».
- Esquinas independientes (o `radius` tupla con valores distintos): `Grid` 2×2 con `NumberInput` «SI» (title «Esquina superior izquierda»), «SD» («Esquina superior derecha»), «II» («Esquina inferior izquierda»), «ID» («Esquina inferior derecha»), en ese orden visual; se guardan como `[tl, tr, br, bl]`. Aceptan `$variable`. Apagar el modo → `radius` = valor de «SI». Cuatro iguales al salir de un campo → se compacta a número.
- Fila 2: `SelectInput` `label` «Modo de fusión» con: «Normal», «Multiplicar», «Trama», «Superponer», «Oscurecer», «Aclarar», «Sobreexponer color», «Subexponer color», «Luz fuerte», «Luz suave», «Diferencia», «Exclusión», «Tono», «Saturación», «Color», «Luminosidad» (mismo orden que `BLEND_MODES`; la misma lista en el pie de B). «Normal» quita la clave.
- Fila 3: enlace del frame (`LinkField`, como hoy).

### G. Canvas y capturas
- Lo pinta `NodeView` con `nodeStyle`; en modo capas (D3) añade los `div` de capa (`aria-hidden`, `data-jav-paint`) como primeros hijos. La selección y el hit-test no cambian (las capas no tienen `data-jav-id` y no reciben puntero).
- Arrastres del Inspector (paradas, centro): previsualización con `patches`, sin lotes intermedios.
- Capturas (`jav_screenshot`, ui-shots): html-to-image. Si el sondeo de T2 demuestra que `backdrop-filter` (o cualquier otra propiedad nueva) no sale en `toPng`, la captura añade a `warnings` «el desenfoque de fondo no se ve en las capturas; en el editor y al exportar sí» cuando la región contiene un nodo con `backdropBlur`.

### H. Agentes (MCP)
- `OPS_REFERENCE` (sustituye las líneas de `fill`, `stroke` y `shadow`):
  ```
  fill: color, $variable o degradado CSS (forma simple); o capas: un objeto o una lista (la primera, ARRIBA):
    {"type":"solid","color":"$jav.violet","opacity":0.5}
    {"type":"linear","angle":135,"stops":["$jav.violet","#ff7a45"]}  (stops: colores repartidos, o {"color","position" 0–1}; 2–16)
    {"type":"radial","center":[0.5,0.3],"size":[0.6,0.6],"stops":[...]} · {"type":"angular","angle":0,"stops":[...]}
    {"type":"image","src":"attachment:<id>" o data:image…,"fit":"cover"|"contain"|"stretch"}
    Cada capa admite opacity 0–1, blendMode y visible:false. Máx. 8 capas (4 imágenes). En textos usa color, no fill.
  stroke: {color,width,sides?,align?:"inside"|"center"|"outside",style?:"solid"|"dashed"|"dotted"} o lista (máx. 4).
    Por defecto interior y continuo. Discontinuo: sin sides y uno por capa.
  shadow: {x,y,blur,spread?,color,inset?} o lista (máx. 8; inset:true = sombra interior).
  blur (desenfoque de capa, px), backdropBlur (desenfoque de fondo, px; necesita un fill translúcido), blendMode
  (normal|multiply|screen|overlay|darken|lighten|color-dodge|color-burn|hard-light|soft-light|difference|exclusion|hue|saturation|color|luminosity).
  Quitar: fill/stroke/shadow/blur/backdropBlur/blendMode: null. Guía: jav_get_guidelines("effects").
  ```
- Tema nuevo `jav_get_guidelines("effects")`:
  ```
  # Rellenos, bordes y efectos en Jav
  - Empieza simple: fill "$jav.surface", stroke {"color":"$jav.line","width":1}, shadow {...}. Usa capas solo cuando aporten.
  - Orden: en fill, stroke y shadow la primera de la lista es la de arriba.
  - Degradados con tokens: {"type":"linear","angle":135,"stops":["$jav.violet","$jav.orange"]}. Cambian con el tema.
  - Imagen con texto encima: fill [{"type":"linear","angle":180,"stops":["rgba(0,0,0,0)","rgba(0,0,0,0.6)"]},{"type":"image","src":"attachment:<id>"}].
  - Vidrio: fill {"type":"solid","color":"#ffffff","opacity":0.12}, backdropBlur 24, stroke {"color":"rgba(255,255,255,0.24)","width":1}. Sin fill translúcido el desenfoque de fondo no se ve.
  - Elevación: dos sombras (una corta y nítida, otra larga y suave): [{"x":0,"y":1,"blur":2,"color":"rgba(20,19,26,0.08)"},{"x":0,"y":12,"blur":32,"spread":-8,"color":"rgba(20,19,26,0.18)"}].
  - Foco o selección sin mover el layout: stroke {"align":"outside","width":2,"color":"$jav.violet"}.
  - Zona de soltar: stroke {"style":"dashed","width":1.5,"color":"$jav.line"}.
  - blendMode y la fusión por capa solo mezclan dentro de la página (no con el fondo del lienzo). Úsalos con mesura; verifica con jav_screenshot.
  - Agentes del chat: imágenes solo data:image o attachment:<id>; las URL remotas se rechazan.
  ```
- En `workflow`, punto nuevo: «Rellenos, bordes y efectos múltiples: jav_get_guidelines("effects")».
- Aviso del lote (`warnings`) si un `text` o `icon` creado o cambiado recibe `fill` como objeto o lista: `op[n] · «Título»: un texto se pinta con color; fill con capas no se ve`.
- `jav_get_nodes` devuelve las props tal cual (también las formas compactas).

## Estados
| Estado | Qué se ve |
|---|---|
| Relleno · sin relleno | Solo la cabecera «Relleno» con «Añadir relleno». |
| Relleno · simple (documento antiguo) | Una fila con el color; abrir el documento no envía nada. |
| Relleno · varias capas | Una fila por capa, la de arriba primero; asas al pasar. |
| Relleno · capa oculta | Muestra y valor al 50 %; ojo tachado; el canvas no la pinta. |
| Relleno · 8 capas | «Añadir relleno» deshabilitado con «Máximo 8 rellenos». |
| Relleno · degradado CSS heredado | Fila «Degradado CSS»; B con el CSS y «Convertir en editable». |
| Pintura · imagen vacía | Vista previa con «Arrastra una imagen aquí»; nada se envía. |
| Pintura · imagen con error | Mensaje bajo la vista previa; nada se envía. |
| Degradado · 2 paradas | «Quitar parada» deshabilitado con su motivo. |
| Degradado · 16 paradas | Clic en la barra no añade; tip «Máximo 16 paradas». |
| Degradado · parada `$var` | Asa con el color resuelto en el tema del nodo; el campo muestra `$jav.violet`. |
| Borde · discontinuo | Lados deshabilitados con motivo; el canvas pinta `outline`. |
| Borde · segundo discontinuo | Opciones «Discontinuo»/«Punteado» deshabilitadas con «Solo un borde discontinuo por capa». |
| Efectos · vacío | Solo la cabecera «Efectos» con «Añadir efecto». |
| Efectos · todo puesto | 8 sombras + 2 desenfoques; «Añadir efecto» deshabilitado. |
| Apariencia · esquinas | Cuatro campos SI/SD/II/ID; el botón de esquinas `aria-pressed="true"`. |
| Instancia (`inst/hijo`) | Igual; se guarda como override. Raíz de instancia: `blendMode`/`blur`/`backdropBlur` como override de la raíz. |
| Selección múltiple | Sin cambios (el Inspector múltiple no edita estas secciones). |
| 320 px | Filas sin scroll horizontal; el valor de la fila se trunca con tooltip; popovers `w-[264px]` caben (`max-w-[calc(100vw-16px)]`). |
| Sin conexión con el servidor | Controles editables; el envío falla con `showError` como siempre; las vistas previas locales se descartan. |
| Reduced motion | Popovers sin `pop-in`; asas sin transición; nada más se anima. |

## Diseño visual y movimiento
- Tokens de jav-app-ui: `bg-panel`, `bg-panel-hi`, `bg-field`, `border-line`, `text-fg`, `text-muted`, `text-muted-hi`, `text-accent-soft`, `accent`, `danger`. Sin hex en componentes; los colores de las pinturas van en `style` (son datos).
- Damero de transparencia (muestras, barra de degradado, vista previa de imagen): dos tokens nuevos en `@theme` de `styles.css`, `--color-checker-a` (#2a2a33, = `panel-hi`) y `--color-checker-b` (#222229, = `field`), en una utilidad `.bg-checker` (`repeating-conic-gradient(var(--color-checker-a) 0 25%, var(--color-checker-b) 0 50%) 0 0 / 8px 8px`). Justificación: un relleno translúcido sin damero no se distingue de uno opaco más oscuro.
- Tipografía del chrome: 12 controles, 11.5 mono de valores (`#FFFFFF`, `$var`), 11 errores/notas. Alturas: filas y campos `h-7`, botones de icono `size-6`, iconos 12–13, asas `size-3.5`.
- Primitivas: `Section`, `Grid`, `Field`, `NumberInput`, `ColorInput`, `Segmented`, `SelectInput`, `ToggleGroup`, `Switch`, `TextInput`, `Popover` (`role="dialog"`). Ningún `<select>` nativo nuevo.
- Movimiento (jav-motion, sin tokens nuevos): `animate-pop-in origin-top-left` en `PaintPopover`; hover de filas y botones `transition-colors duration-150`; asas sin transición al arrastrar (siguen al puntero) y `transition-[left] duration-150` solo al moverlas con teclado; reordenar filas sin animación; cambios en el canvas instantáneos. Todo con `motion-reduce:animate-none` / `motion-reduce:transition-none`.

## Técnico

### Núcleo (`src/core`, puro)
- `model/types.ts`: D2.
- `model/safe.ts`: `isSafeStopColor`.
- `model/schema.ts`: D8. `propsShape` amplía `fill`, `stroke`, `shadow`, `fit`; añade `blur`, `backdropBlur`, `blendMode`. Exporta `BLEND_MESSAGE`.
- `model/paints.ts` (nuevo):
  ```ts
  export const MAX_FILLS = 8, MAX_IMAGE_FILLS = 4, MAX_STOPS = 16, MAX_STROKES = 4, MAX_SHADOWS = 8, MAX_BLUR = 250;
  export function paintsOf(fill: Fill | undefined): Paint[];
  export function stopsOf(p: GradientPaint): GradientStop[];               // reparte strings, ordena estable
  export function strokesOf(stroke: NodeProps["stroke"]): Stroke[];
  export function shadowsOf(shadow: NodeProps["shadow"]): Shadow[];
  export function compactFill(paints: Paint[]): Fill | null;               // D9
  export function compactStrokes(strokes: Stroke[]): Stroke | Stroke[] | null;
  export function compactShadows(shadows: Shadow[]): Shadow | Shadow[] | null;
  export function isCssGradient(color: string): boolean;                  // /gradient\(/i
  /** Cada color usado (fill, paradas, bordes, sombras, color) con su ruta, para pageStyles y búsquedas. */
  export function colorUses(node: NodeProps): { prop: "fill" | "stroke" | "shadow" | "color"; path: (string | number)[]; value: string }[];
  export function replaceColor<T>(value: T, from: string, to: string): T; // copia profunda cambiando ese literal
  ```
- `render/paint.ts` (nuevo):
  ```ts
  export type ColorFormat = (value: string) => string;
  export interface FillCss { background?: string; backgroundBlendMode?: string; layers?: Css[]; isolate?: boolean }
  export function fillCss(doc: JavDocument, node: JavNode, modes: ThemeModes | undefined, fmt: ColorFormat): FillCss;  // D3 (incluye src del nodo image arriba)
  export function paintLayerCss(paint: Paint, fmt: ColorFormat, srcOk: (s: string) => string | undefined): string | null;
  export function gradientCss(p: GradientPaint, fmt: ColorFormat, opacity?: number): string;
  export function paintPreviewCss(doc: JavDocument, paint: Paint, modes?: ThemeModes): string;  // muestra del Inspector
  export function boxShadows(doc: JavDocument, node: JavNode, modes: ThemeModes | undefined, fmt: ColorFormat): string[];  // D4 + D5
  export function outlineCss(doc: JavDocument, node: JavNode, modes: ThemeModes | undefined, fmt: ColorFormat): Css | null;
  export function effectCss(doc: JavDocument, node: JavNode, modes?: ThemeModes): Css;   // filter, backdropFilter, WebkitBackdropFilter, mixBlendMode
  export const OUTSIDE_OFFSET: Record<StrokeSide, (w: string, m: string) => [string, string]>;
  ```
- `render/style.ts`: `nodeStyle` usa `fillCss` (string → `background` como hoy), `boxShadows`, `outlineCss`, `effectCss`; `isolation:isolate` si `FillCss.isolate`; el texto toma `fill` de reserva solo si es string; `fit: "stretch"` → `background-size: 100% 100%`. Exporta `nodeLayers(doc, node, parentLayout, modes): Css[] | null` (lo usan NodeView, exportHtml y exportReact). `strokeShadows`, `withSides`, `strokeSides`, `SIDE_OFFSET` siguen exportadas (compatibilidad del Inspector y de exportReact).
- `render/resolve.ts`: `INSTANCE_PROPS` + `blendMode`, `blur`, `backdropBlur`.
- `export/exportHtml.ts`: capas como primeros hijos (`<div aria-hidden="true" style="…">`); contenedor de raíces con `isolation:isolate` (D7). `-webkit-backdrop-filter` ya viene de `nodeStyle`.
- `export/exportReact.ts` (Builder):
  - Relleno: string → como hoy. Un solo degradado visible, sin opacidad ni fusión → `bg-[<gradientCss con fmt=colorValue>]` (con `arb`). Cualquier otro caso (varias capas, imágenes, opacidad o fusión por capa) → `style={{ background: "…", backgroundBlendMode: "…" }}` con `JSON.stringify` (los tokens como `var(--color-…)`). Modo capas → `<div aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit]" style={{…}} />` primeros hijos y `isolate` en el nodo.
  - Bordes y sombras: si solo hay un borde continuo interior visible → como hoy (`inset-ring…`/`inset-shadow-[…]`) y las sombras en `shadow-[a,b,…]`. Si no → **todo** en una sola `shadow-[…]` con la lista de `boxShadows` (fmt = `colorValue`). Discontinuo: `outline-dashed|outline-dotted`, ancho `outline-<n>` o `outline-[length:Npx]`, `outline-offset-[…]`/`-outline-offset-N`, color con `this.color("outline", c)`.
  - `blur-[Npx]`, `backdrop-blur-[Npx]`, `mix-blend-<modo>`, `object-fill` (imagen estirada), `isolate` en la raíz exportada si algún descendiente tiene `blendMode` (D7). `INSTANCE_ROOT_PROPS` + `blendMode`, `blur`, `backdropBlur`.
  - Comprobar con `ctx7` al implementar: `outline-offset` negativo, `outline-[length:…]`/`outline-[color:…]`, `backdrop-blur-[…]` (y si emite `-webkit-`), `mix-blend-*`, `shadow-[…]` con `inset_` y varias sombras en Tailwind v4. Compilar de verdad con Vite + Tailwind v4 y comparar con `jav_screenshot` (AGENTS.md).

### Servidor
- `api/rpc.ts` (`batch`): aviso de D-H para `fill` con capas en `text`/`icon`. Nada más cambia: validación en `schema.ts`, imágenes por `src` (sandbox y adjuntos ya cubiertos).
- `api/guidelines.ts`: `OPS_REFERENCE`, tema `effects`, punto en `workflow` (H).
- `mcp.ts`: la descripción de `jav_batch_design` menciona capas, bordes y efectos en una línea; `jav_get_guidelines` lista `effects`. `assertNoRemoteUrls` no cambia.
- Seguridad (jav-security): sin superficie nueva en servidor; las imágenes de relleno siguen las reglas de `src` (sandbox sin remotas, `attachment:` con topes de 3 MB/12 MB por lote, `isSafeSrc`); el CSS se construye con números y colores validados y se escapa al exportar; `JSON.stringify` en `style` de React. El carril de seguridad revisa T1, T4, T6 y T8.
- Rendimiento: `filter`/`backdrop-filter` son caros en el canvas; no se limita su número (8 sombras + 2 desenfoques por capa como máximo por esquema). `fillCss` y `boxShadows` son O(capas) y se llaman en el render de cada `NodeView` como hoy `nodeStyle`. Las imágenes de relleno viven en el documento como las de los nodos image (`cloneDocumentData` no las duplica).

### Editor
- `features/inspector/`: `FillSection.tsx`, `PaintPopover.tsx`, `GradientEditor.tsx`, `StrokeSection.tsx`, `EffectsSection.tsx`, `AppearanceSection.tsx` (todas nuevas) y modelos puros:
  - `paintModel.ts`: `fillRows(node, doc, modes)` (etiqueta, `aria-label`, preview), `addPaint`, `removePaint`, `movePaint(i, delta)`, `togglePaint`, `setPaintOpacity`, `convertPaint(paint, type)`, `imageError(file | url, count)` con el copy de B, `BLEND_LABELS` (F).
  - `gradientModel.ts`: `addStopAt(stops, pos, resolve)`, `interpolateColor(a, b, t)` (hex/rgb; `null` si no se puede), `moveStop`, `removeStop`, `stepFor(key, shift)`, `rotate90`, `reverseStops`, `parseCssGradient(css): GradientPaint | null` (lineal con `Ndeg`/`to <lado>` y radial simple; paradas con `%` o sin posición).
  - `strokeModel.ts`: patches de posición, estilo (quita `sides`), lados, `dashedTaken(strokes, i)`.
  - `effectsModel.ts`: `effectRows(node)` (sombras + desenfoques), `changeEffectType(node, row, type)` → patch con `shadow`/`blur`/`backdropBlur`, `addEffect`, límites y motivos de deshabilitado.
  - `appearanceModel.ts`: `cornersOf(radius)`, `radiusPatch(corners)` (compacta 4 iguales), `independent(radius)`.
  - Contratos: `<PaintPopover paint={Paint | null} index={number} modes={ThemeModes} onChange={(p: Paint, opts?: { preview?: boolean }) => void} />` y `<GradientEditor paint={GradientPaint} modes={ThemeModes} onChange={(p: GradientPaint, opts?: { preview?: boolean }) => void} />`. `preview: true` → `setPatches` (sin lote); sin él → lote.
- `Inspector.tsx`: monta `FillSection`, `StrokeSection`, `AppearanceSection`, `EffectsSection` y borra las secciones antiguas; queda por debajo de ~300 líneas. Imagen: `Segmented` «Ajuste de la imagen» con «Rellenar» / «Ajustar» / «Estirar».
- `features/canvas/NodeView.tsx`: capas de `nodeLayers` como primeros hijos (`aria-hidden`, `data-jav-paint`), también en imágenes y elipses.
- `services/screenshot.ts`: aviso de G si T2 lo pide.
- `lib/pageStyles.ts`: colores de `colorUses` (paradas, bordes en lista, sombras); `replaceColorOps` con `replaceColor` sobre la prop entera; `ColorProp` gana `"shadow"`.
- `styles.css`: tokens y `.bg-checker` (Diseño).

## Tareas
Los roles constructores son `ui`, `ux` y `motion`; núcleo y servidor los hace `ui`. `core/*`, `server/*`, `Inspector.tsx`, `NodeView.tsx`, `styles.css`, `scripts/ui-shots.ts` tienen una sola tarea dueña por fase.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ui | Modelo: tipos de D2, `isSafeStopColor`, esquemas y mensajes de D8, `paints.ts` (normalizadores, compactadores, `colorUses`, `replaceColor`). Documentos antiguos validan y `repairDocument` no los toca | `src/core/model/types.ts`, `src/core/model/safe.ts`, `src/core/model/schema.ts`, `src/core/model/paints.ts` (nuevo), `tests/core/model/schema.test.ts`, `tests/core/model/safe.test.ts`, `tests/core/model/paints.test.ts` (nuevo) | — |
| T2 | security | Sondeo de capturas: estado `fx-capture-probe` que monta un DOM de prueba (backdrop-filter, filter blur, mix-blend-mode, background-blend-mode, outline discontinuo con offset negativo, conic-gradient, color-mix) y compara píxeles de `toPng` con la captura CDP; informe con qué sale y qué no (lo usa T9) | `scripts/ui-shots.ts` | — |
| T3 | ux | `AppearanceSection.tsx` extraída: radio por esquina (SI/SD/II/ID, compactado), opacidad, enlace; `appearanceModel.ts`; montaje en `Inspector.tsx` | `src/editor/features/inspector/AppearanceSection.tsx` (nuevo), `src/editor/features/inspector/appearanceModel.ts` (nuevo), `src/editor/features/inspector/Inspector.tsx`, `tests/editor/features/inspector/appearanceModel.test.ts` (nuevo) | — |
| T4 | ui | Render: `paint.ts` (D3–D6), `nodeStyle` con capas/bordes/efectos/fusión, `nodeLayers`, `fit: stretch`, `INSTANCE_PROPS`. CSS de documentos antiguos idéntico | `src/core/render/paint.ts` (nuevo), `src/core/render/style.ts`, `src/core/render/resolve.ts`, `tests/core/render/paint.test.ts` (nuevo), `tests/core/render/style.test.ts` | T1 |
| T5 | ux | Modelos puros del Inspector: `paintModel`, `gradientModel` (con `parseCssGradient`), `strokeModel`, `effectsModel` | `src/editor/features/inspector/paintModel.ts`, `gradientModel.ts`, `strokeModel.ts`, `effectsModel.ts` (nuevos), `tests/editor/features/inspector/{paintModel,gradientModel,strokeModel,effectsModel}.test.ts` (nuevos) | T1 |
| T6 | ui | Servidor: aviso de `fill` con capas en texto/icono; pruebas de `src` anidado en rellenos (sandbox rechaza remotas; `attachment:` se resuelve; topes) | `src/server/api/rpc.ts`, `tests/server/api/rpc.test.ts`, `tests/server/storage/exports.test.ts`, `tests/server/storage/attachments.test.ts` | T1 |
| T7 | ui | `pageStyles.ts` con `colorUses`/`replaceColor` (paradas, bordes en lista, sombras) | `src/editor/lib/pageStyles.ts`, `tests/editor/pageStyles.test.ts` | T1 |
| T8 | ui | Exportación HTML y React (D3–D7 en «Técnico»). Compilar con Vite + Tailwind v4 y comparar con `jav_screenshot`; informe con la comparación | `src/core/export/exportHtml.ts`, `src/core/export/exportReact.ts`, `tests/core/export/export.test.ts` | T4 |
| T9 | ui | Canvas: capas en `NodeView`; aviso de capturas según T2; tokens `checker-*` y `.bg-checker` | `src/editor/features/canvas/NodeView.tsx`, `src/editor/services/screenshot.ts`, `src/editor/styles.css` | T2, T4 |
| T10 | ux | `FillSection` (A) y `PaintPopover` (B): filas, reordenar con ratón y ⌥↑/↓, ojo, opacidad, conversión de tipo, imagen (archivo, soltar, pegar, URL, ajuste), degradado CSS heredado, fusión, previsualización con `setPatches` | `src/editor/features/inspector/FillSection.tsx` (nuevo), `src/editor/features/inspector/PaintPopover.tsx` (nuevo) | T4, T5; contrato de T11 |
| T11 | ux | `GradientEditor` (C): barra, asas `slider` con ratón y teclado, añadir/quitar/invertir, ángulo, centro, tamaño | `src/editor/features/inspector/GradientEditor.tsx` (nuevo) | T4, T5 |
| T12 | ux | `StrokeSection` (D), `EffectsSection` (E), modo de fusión en `AppearanceSection` (F), montaje de todo en `Inspector.tsx` (quita «Relleno», «Borde», «Sombra» antiguos; ajuste de imagen con «Estirar») | `src/editor/features/inspector/StrokeSection.tsx` (nuevo), `src/editor/features/inspector/EffectsSection.tsx` (nuevo), `src/editor/features/inspector/AppearanceSection.tsx`, `src/editor/features/inspector/Inspector.tsx` | T3, T4, T5; contrato de T10 (`<FillSection id node modes />`) |
| T13 | ux | Agentes: `OPS_REFERENCE`, guía `effects`, punto en `workflow`, descripciones MCP; skill pública; AGENTS.md (convención: «fill/stroke/shadow aceptan forma simple o lista; lee con paints.ts») | `src/server/api/guidelines.ts`, `src/server/mcp.ts`, `skills/jav-design/SKILL.md`, `AGENTS.md` | T6, T8 |
| T14 | motion | Revisar movimiento: pop-in del editor de pintura, hover de filas, asas (sin transición al arrastrar, 150 ms con teclado), reduced motion | (solo clases) `FillSection.tsx`, `PaintPopover.tsx`, `GradientEditor.tsx`, `StrokeSection.tsx`, `EffectsSection.tsx`, `AppearanceSection.tsx` | T10, T11, T12 |
| T15 | ui | Estados de ui-shots (abajo) con comprobaciones; retirar o convertir `fx-capture-probe` en prueba fija; actualizar jav-app-ui (secciones del Inspector, «Efectos», damero, editor de pintura) y jav-app-ux (patrón «Lista de capas de pintura») | `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md` | T8, T9, T10, T11, T12 |

**Fase A en paralelo: T1, T2, T3 · Fase B en paralelo: T4, T5, T6, T7 · Fase C en paralelo: T8, T9, T10, T11, T12 · Fase D en paralelo: T13, T14, T15.**

(T3 no necesita el modelo nuevo: `radius` ya admite tuplas. T2 es un sondeo sobre DOM crudo, sin modelo. T10 y T11 solo comparten el contrato `<GradientEditor>`; T10 y T12 el contrato `<FillSection>` que T12 monta. `Inspector.tsx` y `AppearanceSection.tsx` pasan de T3 (fase A) a T12 (fase C). `scripts/ui-shots.ts` pasa de T2 (fase A) a T15 (fase D).)

### Pruebas (en `tests/`, `node:test`)
- `core/model/schema.test.ts` (T1): **compatibilidad**: los documentos de `tests/fixtures` y los kits (`jav`, `shadcn`, `starter`) validan y `repairDocument` no cambia nada (igualdad profunda); `fill: "linear-gradient(…)"` sigue válido. Formas nuevas válidas: objeto, lista mixta string/objeto, paradas string y objeto, imagen `data:`, `stroke` en lista con `align`/`style`, `shadow` en lista con `inset`, `blur`/`backdropBlur` número y `$var`, `blendMode`, `fit: "stretch"`. Inválidas con su mensaje: lista vacía, 9 capas, 5 imágenes, 1 y 17 paradas, parada con degradado, `position` 1.5, `opacity` -0.1, `type` desconocido, clave de más (`.strict()`), `src` `javascript:`, discontinuo con `sides`, dos discontinuos, 5 bordes, 9 sombras, `blur` 251, `blendMode: "plus-lighter"`, `__proto__` dentro de una capa. `repairDocument` con una capa mala descarta el `fill` entero con `dropped` `nodo.fill`.
- `core/model/safe.test.ts` (T1): `isSafeStopColor` acepta hex/rgb/oklch/`$var`/`transparent` y rechaza `linear-gradient(…)` y `url(`.
- `core/model/paints.test.ts` (T1): `paintsOf` de string/objeto/lista/undefined; `stopsOf` reparte y ordena estable; `compactFill` (una sólida limpia → string; neutros fuera; `[]` → null; lista con sólidas limpias como string); `compactStrokes`/`compactShadows`; `colorUses` encuentra paradas, bordes y sombras con su ruta; `replaceColor` no muta la entrada.
- `core/render/paint.test.ts` y `style.test.ts` (T4): **criterio «hecho cuando»**: `nodeStyle` de un documento antiguo (fill string, stroke y shadow objeto) da exactamente el mismo CSS que antes (instantánea tomada antes del cambio). CSS exacto de: sólida con opacidad (`color-mix(in srgb, #ff0000 50%, transparent)`), lineal 135°, radial con centro y tamaño, angular con `from`, imagen en los tres ajustes, `background-blend-mode` en orden, capa oculta omitida, paradas `$var` resueltas por modo (tema oscuro cambia el color), modo capas solo con imagen de opacidad < 1 (+ `isolation`), bordes interior/centro/exterior con y sin lados, discontinuo → `outline` con offset −W, −W/2, 0; orden bordes antes que sombras; sombra `inset`; `filter`, `backdrop-filter` + `-webkit-`, `mix-blend-mode`; `blur` 300 → 250; ancho de borde `$var`; texto con `fill` en lista no cambia de color; instancia con `blendMode` override.
- `core/export/export.test.ts` (T8): **criterio «hecho cuando»**: tarjeta con 3 rellenos (imagen, degradado `$jav.violet`→`#ff7a45`, sólida 40 %), borde exterior 2 px, borde discontinuo interior, dos sombras + una interior, `backdropBlur: 24`, `blendMode: "multiply"` → `exportHtml` contiene esas capas en `background` en orden, `box-shadow` en orden, `outline:…dashed`, `backdrop-filter:blur(24px)`, `-webkit-backdrop-filter`, `mix-blend-mode:multiply` y el contenedor `isolation:isolate`; el TSX lleva `style={{ background: … var(--color-jav-violet) … }}` sin `url(` en ninguna clase, `shadow-[…]` con la lista completa, `outline-dashed`, `backdrop-blur-[24px]`, `mix-blend-multiply`, `isolate`. Un solo degradado → `bg-[linear-gradient(…)]`. Modo capas → `<div aria-hidden` primeros hijos en HTML y TSX. Documento antiguo → salida HTML y TSX idéntica a la de antes (instantánea).
- `server/api/rpc.test.ts` (T6): lote con formas compactas (`fill` lista, `stroke` lista, `shadow` con `inset`, `blur`) aplica y `getNodes` lo devuelve tal cual; `fill` en lista sobre un texto → aviso con el copy de H; `undo` revierte. `server/storage/exports.test.ts`: `findRemoteUrl` encuentra `https://…` en `ops[0].node.fill[1].src` y en un override; `data:image` no. `server/storage/attachments.test.ts`: `attachment:<id>` dentro de `fill[0].src` y de `overrides.x.fill.src` se resuelve; los topes cuentan cada aparición.
- `editor/pageStyles.test.ts` (T7): colores de paradas, bordes en lista y sombras aparecen con sus usos; reemplazar por variable reescribe solo ese literal en toda la prop.
- `editor/features/inspector/*Model.test.ts` (T3, T5): esquinas (compactar 4 iguales, apagar → SI); filas y etiquetas de relleno; mover/ocultar/quitar con compactación; conversión entre tipos (sólida → `[color, transparent]`); errores de imagen con su copy; `interpolateColor` hex↔rgb y `null` con `$var`; `addStopAt` ordena y respeta 16; `stepFor`; `parseCssGradient` de `linear-gradient(135deg, #a 0%, #b 100%)`, `to right`, radial simple y `null` con algo raro; `strokeModel` quita `sides` al pasar a discontinuo y `dashedTaken`; `effectsModel` filas en orden, conversión sombra ↔ desenfoque, motivos de deshabilitado.

### Estados de `scripts/ui-shots.ts` (T15)
Cada estado siembra por RPC un frame con lo que necesita y lo borra al salir; comprueba con `expect`:
- `inspector-fills`: rect con 3 rellenos → tres filas en orden («Editar relleno 1: imagen», «… 2: degradado lineal», «… 3: #FF0000»), opacidad «40» en la tercera; el nodo del canvas tiene 3 capas en `backgroundImage`.
- `fill-legacy`: documento con `fill` string, `stroke` y `shadow` objeto → una fila en cada sección, X y Extensión visibles en «Efectos», y **ningún** mensaje `ops` enviado tras seleccionar (registro del socket).
- `fill-reorder`: ⌥↓ sobre la primera muestra → el orden del `fill` cambia y se anuncia «Relleno movido a la posición 2 de 3».
- `paint-solid`: abrir B en una sólida → `role="dialog"` «Relleno», «Tipo de relleno» con «Sólido» marcado, foco dentro.
- `paint-gradient`: cambiar a «Lineal» → `fill` con 2 paradas; la barra tiene 2 `role="slider"`; →/Mayús+→ mueve la parada seleccionada 1/10 %; clic en la barra añade una tercera; Supr la quita; «Ángulo» 90 → `backgroundImage` contiene `90deg`.
- `paint-gradient-var`: parada `$jav.violet` en un frame con `theme {modo:"oscuro"}` → el color del asa y del canvas es el valor oscuro.
- `paint-image`: subir un PNG (bytes en base64 creados en la página) → `fill` con `type:"image"` y `src` `data:image/png`; «Estirar» → `backgroundSize` contiene `100% 100%`; un `falsa.png` con bytes de texto → «El archivo no es una imagen (PNG, JPEG, GIF, WebP o AVIF).» y nada enviado.
- `paint-image-opacity`: imagen al 50 % → existen `[data-jav-paint]` hijos del nodo y el nodo tiene `isolation: isolate`.
- `inspector-strokes`: añadir un segundo borde, «Exterior» y «Discontinuo» → `outlineStyle` `dashed`, `outlineOffset` `0px`, `boxShadow` con una sombra no `inset`; los lados de ese borde `aria-disabled`.
- `inspector-effects`: «Añadir efecto» ×2, el segundo «Sombra interior», añadir «Desenfoque de capa» 8 y «Desenfoque de fondo» 16 → `filter: blur(8px)`, `backdropFilter: blur(16px)`, `boxShadow` con `inset`; con los dos desenfoques puestos esas opciones salen `aria-disabled`.
- `inspector-shadow-full`: una sombra → campos «X», «Y», «Desenfoque», «Extensión» y color; X=4 → `boxShadow` empieza por `rgba(…) 4px` (forma computada).
- `inspector-radius-corners`: «Esquinas independientes» → cuatro campos; SI=24 → `borderTopLeftRadius` `24px` y `radius` tupla; los cuatro a 8 → `radius: 8`.
- `inspector-blend`: «Modo de fusión» → «Multiplicar» → `mixBlendMode` `multiply`; «Normal» quita la clave.
- `inspector-fx-narrow`: 320 px con las cuatro secciones llenas → `scrollWidth <= clientWidth` en el panel y en el popover abierto.
- `fx-screenshot`: RPC `screenshot` de la tarjeta de `export.test.ts` → imagen sin errores de JS; `warnings` según T2.

## Criterios de aceptación
- [ ] Documentos y kits existentes abren igual: sin `dropped`, sin ops al seleccionar, y CSS/HTML/TSX idénticos para las formas simples (`schema.test.ts`, `style.test.ts`, `export.test.ts`, estado `fill-legacy`).
- [ ] **Hecho cuando:** desde el Inspector se apilan una imagen, un degradado con paradas editadas a mano (una con `$variable`) y una sólida translúcida, con un borde exterior, uno discontinuo, dos sombras y desenfoque de fondo; el canvas, `jav_screenshot` (o su aviso), `exportHtml` y `exportReact` compilado con Vite + Tailwind v4 se ven igual (comparación documentada en el informe de T8), y cambiar el tema del frame cambia la parada `$variable` en los tres.
- [ ] Radio por esquina y sombra completa (X, Y, Desenfoque, Extensión, interior) editables en el Inspector.
- [ ] Editor de degradado accesible: asas `slider` con teclado completo, añadir/quitar/invertir, ángulo, centro y tamaño; popovers con `role="dialog"` y nombre.
- [ ] Agentes: `jav_batch_design` acepta las formas compactas de H con mensajes claros al fallar; en sandbox una imagen de relleno remota se rechaza y `attachment:` funciona; `jav_get_guidelines("effects")` existe; `npx tsx scripts/smoke-mcp.ts` sigue pasando.
- [ ] `npm run typecheck && npm test` limpios (incluye `architecture.test.ts`: `paints.ts` y `paint.ts` no importan nada fuera de `core`). `Inspector.tsx` < 300 líneas.
- [ ] Capturas de los estados de T15 sin errores de JS.
- [ ] Revisión de seguridad aprobada (esquemas de capas, `src` anidado, CSS generado, `style` en React).
- [ ] TASKS.md 1.3 marcado con el commit; skills, AGENTS.md y guías al día (T13, T15).

## Preguntas abiertas
Ninguna bloquea. Decisiones reversibles con poco coste:
1. **Ampliar `fill`/`stroke`/`shadow` en vez de props nuevas** (D1). Si se prefiere `fills[]`, `compactFill` y `paintsOf` aíslan el cambio a `paints.ts` y al esquema.
2. **Sin migración**: los documentos solo cambian de forma cuando la persona o un agente edita esa prop (D1, D9).
3. **Discontinuo con `outline`**: uno por capa y sin lados (D4). Lados o patrones propios exigirían un `div` superpuesto o SVG; queda para otra spec.
4. **Fusión por capa solo dentro del nodo y fusión del nodo solo dentro de la página** (D3, D7). Igualar del todo a Figma necesitaría componer la página entera.
5. **Desenfoques como números en el nodo** (`blur`, `backdropBlur`) y no como efectos en lista: por eso no tienen ojo (E). Más simple para agentes y CSS; si se pide ocultarlos, pasar a `{ radius, visible }` es compatible (union).
6. **Imágenes de relleno dentro del documento** (como los nodos image), con tope de 4 por capa; un almacén por hash queda para la spec que lo haga también con los nodos image.
7. **Nombres de modos de fusión** en español (Photoshop/Figma ES): «Trama» para *screen*, «Sobreexponer/Subexponer color» para *dodge/burn*.
8. **Etiquetas de esquina «SI/SD/II/ID»**: jav-app-ui prohíbe glifos en `Field`; si se prefieren iconos de esquina, cambiar la regla de la skill en T15.
9. Comprobar con `ctx7`/documentación al implementar T8: utilidades de Tailwind v4 de `outline`, `backdrop-blur`, `mix-blend-*` y `shadow-[…]` con `inset`.
