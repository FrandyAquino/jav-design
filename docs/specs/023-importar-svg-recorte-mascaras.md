# 023 · Importar SVG, recortar imágenes y máscaras

Pedido: TASKS.md · Sprint 3 · 3.2 «Importar SVG e imágenes» (`core` `editor`): pegar o soltar SVG y convertirlo en vectores editables; recortar una imagen en el canvas; máscaras.

Modo autónomo: no hay persona. Las decisiones van en «Decisiones tomadas» con su porqué; no hay preguntas abiertas bloqueantes.

Estado de partida (código leído el 2026-10-31 sobre `43aaf8a`, rama `factory/task-20261031-2230`):
- **Vectores (spec 020)**: `path` con `paths: SubPath[]` + `viewBox` + `fillRule`, `polygon`/`star` paramétricos (`types.ts`); `parsePathData(d, limits)` (`core/model/path.ts:458`) ya entiende **todos** los comandos de `d` (M L H V C S Q T A Z, relativos; `A` → cúbicas ≤ 90°) con topes y errores en español; `pathD`/`pathBounds`/`viewBoxMap` y el alfabeto seguro `PATH_D_SAFE`; `rectPaths`/`ellipsePaths`/`vectorPaths`/`shapeOutline` (`shapes.ts`); límites en `core/model/vector.ts` (`MAX_PATH_POINTS` 5000, `MAX_SUBPATHS` 100, `MAX_COORD` 100 000, `MAX_PATH_DATA` 200 000); render en `core/render/vector.ts` (`clip-path: path(…)` + `<svg>` de bordes).
- **Imagen**: nodo `image` con `src` (`isSafeSrc`) y `fit: cover|contain|stretch` (`types.ts:208`). Canvas y HTML la pintan como `background-image` en `nodeStyle` (`core/render/style.ts:166-171`); React con `<img>` + `object-cover|contain|fill` (`exportReact.ts:770, 1071`). El Inspector tiene la sección «Imagen» con URL y `Segmented` «Ajuste de la imagen» (`Inspector.tsx:202-212`).
- **Pegar/soltar**: `useClipboard` en `app/App.tsx:207-257` (`paste`: archivos → `insertImages`; si no, `clipboardPayload` de Jav) y `onDrop` de `features/canvas/Canvas.tsx:637-648` (Librerías → `insertLibraryItem`; archivos → `insertImages`). `insertImages` (`state/actions.ts:478`) valida por magic bytes (`sniffImage`: PNG/JPG/WebP/GIF): hoy un `.svg` sale con el error «no es una imagen compatible».
- **Grupos (spec 016)**: `group` sin caja propia, hijos con x/y relativos, `normalizeGroups` al final de cada lote (`ops.ts:129`), `groupOps(doc, ids, bounds, kind)` (`core/operations/edit.ts:126`).
- **Edición de puntos**: `store.pathEdit` + `PathEditLayer` montada en `Overlay.tsx:194`, con su entrada por doble clic en captura (`usePathEditEntry`) y Enter en `App.tsx:183`. Es el patrón que copia el modo recorte.
- **Atajos**: ⌃⌘M / Ctrl+Alt+M están libres (no hay ningún atajo con M; `contextMenuModel.ts` usa ⌥⌘A/G/K/B, ⇧⌘G/H/L, ⌥⇧U/S/I/X, ⌘E).
- **`scripts/ui-shots.ts` no compila hoy**: la fusión `ea6bb2b` dejó el bloque «Spec 021 · agentes en paralelo (T12)» pegado dentro de una función (línea ≈ 6259: `ERROR: Expected ";" but found ":"`). Por eso esta spec no parte de capturas, sino del código. T7 lo arregla (ver Riesgos).

## Objetivo

1. **Importar SVG**: pegar texto SVG o pegar/soltar un archivo `.svg` en el canvas y obtener un frame con vectores editables (`path`, `rect`, `ellipse`, grupos), en un solo lote que un ⌘Z deshace. Un agente puede hacer lo mismo con `jav_import_svg`.
2. **Recortar imagen**: un modo recorte sobre el canvas (doble clic, Enter, Inspector o menú contextual) para elegir qué parte de la imagen se ve, con tiradores, Enter aplica y Esc cancela; canvas, HTML y React pintan igual.
3. **Máscaras**: «Usar como máscara» (⌃⌘M) sobre una selección: la capa de abajo recorta a las de encima dentro de un grupo; «Quitar máscara» la devuelve a capa normal.

Fuera de alcance (con motivo):
- **Texto SVG** (`<text>`, `<tspan>`), filtros, `<clipPath>`, `<mask>`, `<pattern>`, `<marker>`, animaciones SMIL y CSS: se ignoran con aviso. El texto SVG necesita métricas que no tenemos en `core`; el resto no tiene equivalente en el modelo.
- **Degradados SVG** (`linearGradient`/`radialGradient`): se importan como el color de su primera parada, con aviso. Pasarlos a `GradientPaint` exige mapear `gradientUnits` y `gradientTransform`; queda para otra spec.
- **Selectores CSS complejos** en `<style>`: solo `.clase`, `elemento` y listas con coma (ver D3).
- **Recorte de rellenos de imagen** (`ImagePaint` en `fill`) y de imágenes dentro de vectores: solo el nodo `image`. El editor de pintura ya tiene su «Ajuste».
- **Máscaras en frames y en auto layout directo**: la máscara vive siempre en un `group` (ver D8). Un grupo de máscara sí puede estar dentro de un auto layout (como cualquier grupo, spec 016).
- **Máscara de luminancia** y modos de máscara de Figma: geometría (contorno) para formas, alfa para imágenes.
- Exportar a SVG, editar el SVG original, mantener el vínculo con el archivo.

## Decisiones tomadas

### D1 · Parser SVG propio y puro en `core` (no `DOMParser`)
- **Elegido**: tokenizador XML propio, lineal y acotado (`core/model/svgXml.ts`) que produce un árbol intermedio `SvgElement`, y una conversión pura árbol → nodos Jav (`core/operations/svgImport.ts`). El editor solo lee el texto (portapapeles o `File.text()`) y llama a la conversión.
- **Por qué**: (1) el mismo código lo usa el servidor para `jav_import_svg` (no hay DOM en Node); (2) se prueba con `node:test` sin jsdom; (3) controlamos los límites antes de construir nada (bytes, elementos, profundidad, atributos), y no hay entidades externas ni DOCTYPE posibles: un `DOMParser` del navegador acepta entidades internas (billion laughs) y nos daría un DOM entero antes de poder contar; (4) `tests/architecture.test.ts` prohíbe DOM en `core`.
- **Descartado**: `DOMParser` en el editor + conversión en `core` sobre una estructura intermedia. Funciona, pero duplica el camino para el MCP y deja la defensa de tamaño al navegador.
- **Contrato** (T1):

```ts
// core/model/svgXml.ts
export interface SvgElement {
  /** Nombre local en minúsculas, sin prefijo de espacio de nombres (`svg:rect` → `rect`). */
  name: string;
  /** Atributos por nombre local (minúsculas salvo los de SVG con mayúsculas: viewBox, preserveAspectRatio…). Objeto sin prototipo. */
  attrs: Record<string, string>;
  children: SvgElement[];
  /** Texto (solo se guarda en <style> y <title>, con CDATA ya desenvuelto). */
  text?: string;
}
export const SVG_LIMITS = {
  maxBytes: 1_000_000,      // texto de entrada (UTF-16 length ≈ bytes en SVG ASCII; se mide con length)
  maxElements: 5000,        // elementos parseados en total
  maxDepth: 32,             // anidación
  maxAttrs: 64,             // por elemento
  maxAttrLength: 200_000,   // por valor (MAX_PATH_DATA)
} as const;
export class SvgImportError extends Error {}
/** Raíz `<svg>`; lanza SvgImportError con el texto de «Experiencia · Errores». */
export function parseSvgXml(text: string): SvgElement;
/** Detección barata para pegar/soltar: tras BOM, espacios, `<?xml …?>` y comentarios, el primer elemento es `<svg`. Mira como mucho 4 KB. */
export function looksLikeSvg(head: string): boolean;
```

Reglas del tokenizador: un solo recorrido por índice, sin expresiones regulares sobre el texto entero (ReDoS). Entidades solo las cinco predefinidas y numéricas (`&#…;`/`&#x…;`, rechazando las de control salvo tab/LF/CR). **`<!DOCTYPE` → error** (sea o no con subconjunto interno). `<!-- -->` y `<?…?>` se saltan. CDATA solo en `<style>`. Etiquetas mal cerradas → error con línea. Atributos repetidos: gana el primero. Claves `__proto__`, `constructor`, `prototype` se descartan (objeto `Object.create(null)`).

### D2 · Qué produce la conversión
```ts
// core/operations/svgImport.ts
export const MAX_SVG_NODES = 1000;     // nodos Jav creados (el lote admite 2000)
export const MAX_SVG_POINTS = 50_000;  // puntos sumando todos los trazados
export const MAX_SVG_USE_DEPTH = 4;
export interface SvgImportOptions { name?: string; x?: number; y?: number }
export interface SvgImportResult {
  /** Frame raíz listo para una op `insert` (sin ids: los pone applyOps). */
  node: NodeInput;
  /** Avisos en español, ya agrupados («2 textos no se importaron»), máx. 8. */
  warnings: string[];
  stats: { nodes: number; points: number; skipped: number };
}
export function svgToNode(text: string, options?: SvgImportOptions): SvgImportResult; // lanza SvgImportError
export function svgImportOp(text: string, options: SvgImportOptions, parent: string | null): { op: Op; warnings: string[] };
```

- **Raíz**: un `frame` con `name` = opción o `<title>` (`oneLine`, ≤ 60) o «SVG»; `clip: true` (un SVG recorta a su viewport); sin relleno; sin layout. Tamaño: `width`/`height` del `<svg>` si son px o sin unidad; si son `%`, `em` o faltan, los del `viewBox`; si tampoco, la caja del contenido; si no hay nada, 100 × 100. Tamaño final mín. 1, máx. `MAX_COORD`.
- **viewBox → frame**: matriz de `preserveAspectRatio` (por defecto `xMidYMid meet`; `none`, y los nueve `x…Y…` con `meet`/`slice`).
- **Formas**: cada `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon` se convierte en subtrayectos en coordenadas de usuario y se le aplica la **matriz acumulada** (CTM: `viewBox` × `transform` de cada `g`/`svg` anidado/`use` × el suyo). Una afín sobre una cúbica es exacta: se transforman punto y manejadores (manejadores con la parte lineal). Luego se calcula `pathBounds` y se emite un nodo `path` con `x/y/width/height` = caja (relativa al frame), `viewBox` = la caja y `paths` en esas coordenadas, redondeado con `roundTo2`. Caja con un eje 0 (línea horizontal/vertical): ese eje mide 1 y el `viewBox` 1, como hace la herramienta Línea.
- **Nativos cuando no se pierde nada**: `rect`, `circle` y `ellipse` cuya CTM es solo traslación + escala (sin giro ni sesgo, escala positiva) salen como `rect` (con `radius` si `rx`/`ry` escalados son iguales; si no, `path`) y `ellipse`. Así siguen siendo editables como en Figma. Con giro sin sesgo y escala uniforme, `rect`/`ellipse` + `rotation`. Cualquier otro caso → `path`.
- **`transform`**: `matrix`, `translate`, `scale`, `rotate(a [cx cy])`, `skewX`, `skewY`, encadenados con espacios o comas. Uno inválido → el elemento se ignora con aviso.
- **`g` → `group`** (nombre = `id` o `inkscape:label`/`data-name` con `oneLine`, ≤ 60; si no, «Grupo»); `opacity` del `g` → `opacity` del grupo. Un `g` sin nada dibujable se descarta; un `g` con un solo hijo y sin opacidad se aplana (no crea grupo). `svg` anidado = `g` con su propio `viewBox`/`x`/`y` (sin recorte, con aviso si recortaría).
- **`use`**: solo `href`/`xlink:href` que empiezan por `#` y apuntan a un elemento del mismo documento (incluido `symbol`); se clona con traslación `x`/`y`, máx. `MAX_SVG_USE_DEPTH` niveles y cada clon cuenta para `MAX_SVG_NODES` y `MAX_SVG_POINTS` (defensa contra expansiones exponenciales). Ciclos → se ignoran con aviso. Externos → ignorados.
- **`defs`, `symbol`** no se pintan por sí mismos (solo vía `use`).
- **`image`**: solo `href` `data:image/(png|jpeg|webp|gif);base64,…` que pase `isSafeSrc`, ≤ 3 MB (`MAX_CANVAS_IMAGE_BYTES`) y cuyos bytes reconozca `sniffImage` → nodo `image` (`fit` según `preserveAspectRatio`: `none` → `stretch`, `slice` → `cover`, resto → `contain`), solo si la CTM no tiene sesgo. Cualquier otra (`http:`, rutas, `data:image/svg+xml`) → ignorada con aviso. **Nunca se pide nada a la red.**
- **Ignorados con aviso**: `script`, `foreignObject`, `text`, `filter`, `clipPath`, `mask`, `pattern`, `marker`, `animate*`, `set`, `switch`, `a` (sus hijos sí se importan, sin enlace), `iframe`, `video`, `audio`, elementos desconocidos. Atributos `on*`, `href` de `a`, `style` con `url(` fuera de `#id`, `@import`: siempre se ignoran (no generan nada).
- **Estilo efectivo** (por orden de prioridad, como el navegador sin `!important`): `style=""` en línea > reglas de `<style>` (D3) > atributo de presentación > heredado del ancestro > inicial SVG (`fill: black`, `stroke: none`, `stroke-width: 1`). Propiedades soportadas: `fill`, `fill-opacity`, `fill-rule`, `stroke`, `stroke-opacity`, `stroke-width`, `stroke-linecap`, `stroke-linejoin`, `stroke-dasharray`, `opacity`, `display: none` y `visibility: hidden` (no se importan), `color` (para `currentColor`).
- **Mapeo**: `fill: none` → sin relleno; color → `fill` (hex, `rgb()/rgba()/hsl()`, nombres CSS; `currentColor` → `color` heredado o `#000000`), siempre pasando `isSafeColor` (inválido → aviso y sin relleno); `fill-opacity`/`stroke-opacity` se componen en el color como hex de 8 dígitos; `url(#grad)` → color de la primera parada (D-fuera de alcance) o sin relleno; `stroke` + `stroke-width × √|det CTM|` → `stroke: { color, width }` (en `rect`/`ellipse` con `align: "center"`, porque SVG centra el borde); `stroke-dasharray` distinto de `none` → `style: "dashed"`; `stroke-linecap`/`stroke-linejoin` → `strokeCap`/`strokeJoin` (solo `path`); `fill-rule: evenodd` → `fillRule: "evenodd"`; `opacity` del elemento → `opacity` del nodo.
- **Nombres de capa**: `id` del elemento si lo hay (`oneLine`, ≤ 60), si no el tipo en español que ya pone el editor (sin `name`).
- **Límites** (todo o nada salvo donde se dice): > `maxBytes`, > `maxElements`, > `maxDepth`, DOCTYPE o XML roto → error y no se inserta nada. Un trazado que supere `MAX_PATH_POINTS`/`MAX_SUBPATHS` o un `d` inválido → ese elemento se salta con aviso. Si al final hay > `MAX_SVG_NODES` nodos o > `MAX_SVG_POINTS` puntos → error. Si no queda nada dibujable → error «El SVG no tiene nada que importar».
- **Validación**: el resultado es un `NodeInput` que pasa por `applyOps` (zod + `safe.ts`), igual que cualquier lote. La conversión no confía en sí misma: colores con `isSafeColor`, `src` con `isSafeSrc`, nombres con `oneLine`. Coordenadas no finitas o > `MAX_COORD` → el elemento se salta.

### D3 · `<style>` acotado
Solo reglas `selector { prop: valor; … }` con selectores `.clase`, `elemento`, `elemento.clase` y listas separadas por coma; especificidad clase > elemento, y a igualdad, la última. Comentarios `/* */` fuera. Cualquier otro selector (descendiente, `>`, `:`, `[ ]`, `#id`, `*`), `@media`, `@import`, `@font-face` → se ignora la regla (un solo aviso «Se ignoraron reglas de estilo que no se admiten»). Máx. 500 reglas y 64 KB de CSS. Solo se leen las propiedades de D2 y sus valores pasan las mismas validaciones. **Por qué**: Illustrator exporta así (`.cls-1{fill:#e30613}`); sin esto, medio mundo de SVG saldría negro.

### D4 · Pegar y soltar en el editor
- **Dónde se engancha**: `App.tsx · useClipboard.onPaste` y `Canvas.tsx · onDrop` llaman a un módulo nuevo `editor/state/importFiles.ts`:
  - `insertDroppedFiles(files, at)`: separa SVG de raster **por contenido** (`looksLikeSvg` sobre los primeros 4 KB de `file.slice(…).text()`), nunca por extensión ni `File.type`. Los raster siguen yendo a `insertImages` tal cual. Los SVG van a `importSvgTexts`.
  - `importSvgTexts(items: { text, name }[], at)`: convierte en el editor (`svgToNode`) y manda **un lote** «Importar SVG» con una op `insert` por SVG (máx. 10 por gesto, ≤ 40 ops), colocados en fila desde `at` con 24 px de hueco como `insertImages`; selecciona los frames creados; herramienta Seleccionar.
- **Portapapeles, por orden**: (1) archivos → `insertDroppedFiles`; (2) payload de Jav (`CLIPBOARD_MIME`) → `paste` (sin cambios); (3) `image/svg+xml` o `text/plain` con `looksLikeSvg` → `importSvgTexts` con nombre «SVG» o su `<title>`. Copiar SVG desde Figma, Illustrator o un editor de código llega por (3).
- **Dónde va**: raíz de la página activa, en el punto de suelta (drop) o el centro de la vista (pegar), como las imágenes hoy. Con Interactuar activo no se pega (como hoy). Si un frame está seleccionado no se mete dentro: mismo comportamiento que soltar imágenes (descartado meterlo dentro: en un auto layout reordenaría la pantalla sin querer).
- **Peso**: un archivo > 1 MB no se lee entero (error directo).

### D5 · Herramienta MCP `jav_import_svg` (incluida)
- **Por qué sí**: un agente tiene el SVG de un icono o un logo y hoy tendría que traducirlo a mano a `paths`; la conversión ya existe en `core`. **Por qué es seguro**: no añade capacidad nueva; produce un `insert` que pasa por el **mismo** `batch` del RPC (zod, `zoneOf`, `readOnlyOf`, `groupDocOf`, firma, historial).
- Entrada: `{ svg: string (≤ 1 000 000), parentId?: string, x?: number, y?: number, name?: string (≤ 60), docId?: string }`. Salida: `{ id, name, width, height, nodes, warnings }`.
- RPC `importSvg` en un módulo nuevo `server/api/svgRpc.ts` (`createSvgRpc({ batch })`), que compone `svgImportOp` y llama al `batch` del RPC con la etiqueta «Importar SVG». Se registra en `rpc.ts` con un `...createSvgRpc(…)` (aditivo, como `createStyleRpc`).
- Permisos: entra en `DESIGN_TOOLS` de `core/agents/settings.ts` (escritura); **no** en `READ_TOOLS`. El Crítico, el plan y «Solo lectura» no la tienen; un agente de grupo sí (su zona la comprueba `batch`: con `parentId` fuera de su contenedor, rechazo con el texto de D4 de la spec 021). No va en `SPAWN_TOOLS`.

### D6 · Recorte: representación
```ts
// types.ts (aditivo)
/** Parte visible de la imagen en fracción de la imagen original (0–1). w, h ≥ 0.01; x + w ≤ 1; y + h ≤ 1. */
export interface ImageCrop { x: number; y: number; w: number; h: number }
// NodeProps (aditivo, al final)
/** Solo image: parte de la imagen que se ve, estirada a la caja. Con crop, `fit` no se aplica. Ausente = sin recorte. */
crop?: ImageCrop;
```
- Schema: `crop: z.object({ x, y, w, h }).strict()` con números finitos, rangos de arriba (`refine` con mensaje «crop: x, y, w y h van de 0 a 1, con w y h ≥ 0.01 y x + w ≤ 1, y + h ≤ 1») y solo en `image` (comprobación por tipo como `vectorPropProblem`: «"crop" solo vale en nodos image»). Se puede sobrescribir en instancias (va en `overrides` por el esquema común).
- **Por qué fracciones de la imagen**: no depende de la resolución ni del tamaño de la caja; redimensionar, Escala, restricciones y grupos siguen sin conocer el tipo (estiran la caja, como Figma estira el recorte). Con un recorte del mismo aspecto que la caja no hay deformación.
- **Por qué `fit` deja de aplicar**: el recorte ya decide qué se ve y cómo llena la caja; combinar los dos no tiene un significado claro. El Inspector lo dice (D9).
- Render (canvas y HTML, `nodeStyle`): `background-size: (100/w)% (100/h)%`, `background-position: (w < 1 ? x/(1−w)·100 : 0)% (h < 1 ? y/(1−h)·100 : 0)%`, `no-repeat`. React: `<div>` de la caja `relative overflow-hidden` con un `<img>` `absolute max-w-none` y `style={{ left: −x/w·100%, top: −y/h·100%, width: 100/w %, height: 100/h % }}` (datos en línea, no clases). Pura en `core/model/crop.ts`:

```ts
export const MIN_CROP = 0.01;
export function isValidCrop(c: unknown): c is ImageCrop;
export function cropBackground(c: ImageCrop): { size: string; position: string };      // CSS ya formateado (fmt de path.ts)
export function cropImgBox(c: ImageCrop): { left: number; top: number; width: number; height: number }; // en %
/** Rectángulo de la imagen completa relativo a la caja (px) y recorte inicial, según fit y tamaño natural. */
export function initialCrop(fit: ImageFit | undefined, crop: ImageCrop | undefined, box: { w: number; h: number }, natural: { w: number; h: number }): { image: Box; window: Box };
/** Del rectángulo de la imagen y la ventana (px, mismo sistema) al crop normalizado y redondeado a 1e-4. */
export function cropFromWindow(image: Box, window: Box): ImageCrop;
```
`initialCrop`: con `crop` → imagen = ventana escalada por `1/w, 1/h`; sin `crop` y `cover` → la parte que hoy se ve; `contain` → la imagen encajada (ventana = imagen); `stretch` → ventana = caja = imagen.

### D7 · Recorte: modo en el canvas
- Estado local `store.crop: CropState | null` (`{ id, image: Box, window: Box, natural, status: "loading" | "ready" | "error" }`, en coordenadas locales del nodo como `pathEdit`); `setCrop`. Cambiar selección, herramienta o página con el modo abierto **aplica** (como Figma y como «clic fuera»). Nada viaja al servidor hasta aplicar.
- Entrar: doble clic sobre la imagen seleccionada (captura, como `usePathEditEntry`), Enter con una imagen seleccionada, «Recortar» del Inspector o «Recortar imagen» del menú contextual. Requiere: una sola capa `image` con `src` resoluble, no bloqueada, no interna de una instancia. Si no, nada (atajo) o opción `aria-disabled` con el motivo (D10).
- Al entrar se carga la imagen (`new Image()` con la URL que da `safeSrc`) para el tamaño natural. «Cargando imagen…» solo si tarda > 300 ms; si falla, «No se pudo cargar la imagen para recortarla» y «Aplicar» deshabilitado.
- **Modelo «ventana sobre imagen fija»** (como Figma): los 8 tiradores mueven los bordes de la **ventana** (lo visible) dentro del rectángulo de la imagen, sin salirse; Mayús mantiene la proporción de la ventana, ⌥ desde el centro; arrastrar dentro de la ventana **mueve la imagen** debajo (la ventana se queda; la imagen no deja huecos). Flechas: mueven la imagen 1 px (Mayús 10). Mín. ventana 4 px de pantalla y `MIN_CROP`.
- Fuera de la ventana se ve la imagen completa atenuada; dentro, a opacidad completa.
- Aplicar (Enter, «Aplicar», clic fuera de la imagen, o cambiar selección/herramienta/página): **un lote «Recortar»** con `crop` y, si la capa es libre (`isFreeChild`), `x`, `y`, `width`, `height` de la ventana; en auto layout solo `crop`, `width`, `height` (la posición la da el flujo; la nota de la barra lo dice). Sin cambios → no se envía nada. Esc o «Cancelar»: descarta y sale. Esc con un tirador arrastrándose: cancela el gesto, no el modo.
- «Restablecer» (en la barra): ventana = imagen completa con la proporción natural, manteniendo el ancho actual; se aplica como todo lo demás (Enter).
- Capa girada o volteada: todo en coordenadas locales con la matriz de `orientedRect` (como `PathEditLayer`); nada salta.

### D8 · Máscara: representación
```ts
// NodeProps (aditivo, al final)
/** Solo rect, ellipse, path, polygon, star e image, y solo como primer hijo (el de ABAJO) de un group: recorta a sus hermanos. */
mask?: boolean;
```
- **La máscara es el primer hijo de un `group`** (el de abajo en Capas, el índice 0 en `children`), y recorta a **todos** los hermanos de encima. **Por qué**: es el modelo de Figma («Mask group»); un grupo ya no tiene caja propia ni layout (spec 016), así que el recorte se aplica en un solo elemento (el `div` del grupo) sin tocar auto layout ni el orden de pintura de los demás. **Descartado**: `mask` en cualquier hijo de cualquier contenedor recortando a los siguientes: obliga a envolver hermanos en el render (cambia el DOM y el flujo del auto layout) y a reproducir lo mismo en HTML y React.
- Esquema: `mask: z.boolean()`, solo en los seis tipos («"mask" solo vale en rect, ellipse, path, polygon, star e image»). `core/model/mask.ts · normalizeMasks(doc, changed, warnings)` se llama al final de cada lote en `applyOps` **antes** de `normalizeGroups`: quita `mask` (y avisa «La máscara «X» dejó de serlo: ya no es la capa de abajo de un grupo») de todo nodo que no sea el primer hijo de un `group`, y quita `mask` de los `overrides` («mask no se puede cambiar dentro de una instancia»). Reordenar la máscara, sacarla del grupo o desagrupar la deja como capa normal; ⌘Z lo devuelve.
- **Render** (`core/render/mask.ts`, puro, lo usan `nodeStyle` y `exportReact`):
  - El **hijo máscara** se pinta con `visibility: hidden` (sigue ocupando su sitio y midiéndose para la selección y `normalizeGroups`; su relleno, borde y efectos no se ven).
  - El **grupo** recibe:
    - forma (`rect`, `ellipse`, `path`, `polygon`, `star`): `clip-path: path(<evenodd,> "…")` con el contorno de `shapeOutline`/`vectorPaths` (rect con su `radius` por `rectPaths`) en coordenadas del grupo: traslación `x`/`y` del hijo y su rotación/volteo desde el centro (`nodeMatrix`). El `d` sale de `pathD` (alfabeto `PATH_D_SAFE`). Mismo valor en canvas, HTML y React.
    - imagen: `mask-image: url("…")` (y `-webkit-mask-image` en el HTML exportado) con `mask-size` = tamaño de la caja (o el de `cropImgBox` si tiene `crop`), `mask-position` = `x y`, `mask-repeat: no-repeat`, `mask-mode: alpha`. La URL sale de `safeSrc` y se escapa como `backgroundImage` hoy. Una imagen máscara girada o volteada usa su caja sin girar (nota en el Inspector).
  - Máscara oculta (`visible: false`): el grupo no recorta (como Figma: la máscara desactivada).
  - El grupo de máscara sigue midiendo la **unión** de sus hijos (`normalizeGroups` no cambia): la caja de selección del grupo puede ser mayor que lo visible. **Por qué**: cambiarlo tocaría `group.ts`, el hit-test y la exportación de grupos; documentado como limitación conocida.
- Exportación React: el grupo lleva `style={{ clipPath }}` o `style={{ maskImage, maskSize, maskPosition, maskRepeat }}` en línea (datos, no clases; como `vector()` hoy) y el hijo máscara la clase `invisible`.

### D9 · Máscara: acción
```ts
// core/operations/mask.ts
export const MASK_TYPES = ["rect", "ellipse", "path", "polygon", "star", "image"] as const;
export function isMaskable(node: JavNode): boolean;
/** Motivo por el que no se puede usar como máscara la selección, o null. Textos de «Experiencia». */
export function maskProblem(doc: JavDocument, ids: readonly string[]): string | null;
/** groupOps(…, "group") de la selección + update { mask: true } sobre el hijo de abajo; nombre del grupo «Grupo de máscara». */
export function maskOps(doc: JavDocument, ids: readonly string[], bounds: Record<string, Bounds>): Op[];
/** update { mask: null } sobre la máscara (id de la máscara o de su grupo). */
export function unmaskOps(doc: JavDocument, id: string): Op[];
/** Id del nodo máscara si `id` es una máscara o un grupo de máscara; si no, null. */
export function maskTarget(doc: JavDocument, id: string): string | null;
```
- «Usar como máscara»: ≥ 2 capas hermanas, la de abajo (menor índice) de un tipo de `MASK_TYPES`. Un solo lote «Usar como máscara»; queda seleccionado el grupo.
- Si la selección es **una** capa que ya es la de abajo de un grupo (y no es máscara) → la marca como máscara en un lote (sin crear grupo). **Por qué**: permite convertir un grupo ya hecho sin desagrupar.
- «Quitar máscara»: con la máscara o su grupo seleccionados; lote «Quitar máscara». El grupo se queda (desagrupar es ⇧⌘G).
- ⌃⌘M alterna: si `maskTarget` de la selección única existe → quita; si no → usa como máscara.

### D10 · Atajos
- **⌃⌘M** (`aria-keyshortcuts="Control+Meta+M"`; fuera de Mac **Ctrl+Alt+M**, `Control+Alt+M`): «Usar como máscara» / «Quitar máscara». Se detecta por `e.code === "KeyM"` (⌥ cambia `e.key` en Mac). No choca: no hay ningún atajo con M, y el ⌘M de minimizar de Electron exige solo ⌘ (los aceleradores comparan modificadores exactos).
- **Enter** con una imagen seleccionada: entra en recorte (como Enter en un vector entra a editar puntos). Dentro del modo: Enter aplica, Esc cancela.
- Diálogo «?» (`ShortcutsDialog.tsx`): en Edición, «Recortar imagen» Enter y «Usar como máscara» ⌃⌘M; sección nueva «Recortar» con «Mover la imagen» (arrastrar / flechas), «Mantener proporción» Mayús, «Desde el centro» ⌥, «Aplicar» Enter, «Cancelar» Esc.

### D11 · Orden en el menú contextual y en Capas
- Menú contextual (`buildMenu`): tras las opciones de vectores («Editar puntos», «Convertir en trazado», booleanas), en el mismo bloque: «Recortar imagen» (solo con una imagen; `keys: "Enter"`), «Usar como máscara» / «Quitar máscara» (`keys: "Control+Meta+M"`). Las que no aplican, `disabled` con el motivo (que pinta `aria-disabled` + `data-tip`).
- Capas: la fila de una máscara lleva el icono `SquareDashed` 12 en vez del de su tipo y el sufijo 11 px `text-muted` «Máscara»; el grupo de máscara, el icono `Group` de siempre.

## Experiencia

### Importar SVG
1. La persona copia un SVG (texto o archivo) y pulsa ⌘V con el canvas enfocado, o arrastra uno o varios `.svg` al lienzo.
2. Aparece en el punto de suelta (o en el centro de la vista) un frame con el nombre del archivo sin extensión («logo») o el `<title>` / «SVG», con sus formas como capas editables (Capas muestra `path`/rect/elipse/grupos con sus nombres). Queda seleccionado; ⌘Z lo quita entero.
3. Si se ignoró algo, aviso `info` 6 s: «SVG importado · 3 elementos no se importaron» con `tip` = la lista de avisos (una por línea, máx. 8), **sin** acción «Deshacer» (la pila de deshacer del servidor es global y podría deshacer antes el cambio de un agente; ⌘Z sigue funcionando como siempre). Sin avisos, no hay toast (la selección ya lo dice) y el `role="status"` de avisos anuncia «SVG importado».
4. Archivos raster mezclados en la misma suelta: siguen el camino de siempre (lote «Imagen»).

**Errores** (aviso rojo `showError`, nada se inserta):
- «No se pudo importar «logo.svg»: pesa más de 1 MB»
- «No se pudo importar «logo.svg»: tiene más de 5000 elementos»
- «No se pudo importar «logo.svg»: anida más de 32 niveles»
- «No se pudo importar «logo.svg»: el XML no es válido (línea 12: falta cerrar <g>)»
- «No se pudo importar «logo.svg»: usa DOCTYPE o entidades, que no se admiten»
- «No se pudo importar «logo.svg»: crearía 1240 capas (máx. 1000)»
- «No se pudo importar «logo.svg»: tiene 61 200 puntos (máx. 50 000)»
- «No se pudo importar «logo.svg»: no tiene nada que importar»
- Más de 10 SVG a la vez: «Suelta como mucho 10 SVG a la vez»
- Pegado sin nombre: «No se pudo importar el SVG: …»

**Avisos agrupados** (`warnings`): «N textos no se importaron», «N imágenes externas no se importaron», «N degradados se importaron como color sólido», «N elementos no compatibles se ignoraron (filter, clipPath…)», «Se ignoraron reglas de estilo que no se admiten», «N trazados superaban 5000 puntos y no se importaron», «Se ignoró un script», «Se ignoró contenido incrustado (foreignObject)».

### Recortar imagen
1. Doble clic sobre una imagen seleccionada, Enter, «Recortar» en el Inspector o «Recortar imagen» en el menú contextual.
2. La caja de selección se cambia por la **ventana de recorte** con 8 tiradores; fuera, la imagen completa atenuada. Arriba, la barra «Recortar imagen».
3. Tiradores = qué parte se ve; arrastrar dentro = mover la imagen; flechas = mover 1 px (Mayús 10). La píldora de medidas dice el tamaño de la ventana («320 × 180»).
4. Enter o «Aplicar» (o clic fuera de la imagen): lote «Recortar». Esc o «Cancelar»: todo como estaba.
5. Inspector de la imagen recortada: el `Segmented` «Ajuste de la imagen» se sustituye por la nota «Con recorte, el ajuste no se aplica.» y aparece «Quitar recorte» (lote «Quitar recorte»: `crop: null`).

Copy de la barra (`role="group"` `aria-label="Recortar imagen"`):
- Título «Recortar imagen» · pista «Arrastra los bordes para elegir qué se ve; arrastra dentro para mover la imagen.» (oculta bajo 520 px de canvas) · «Restablecer» (`data-tip` «Ver la imagen completa») · «Cancelar» (`aria-keyshortcuts="Escape"`) · «Aplicar» (`aria-keyshortcuts="Enter"`).
- En auto layout, la pista cambia a «En auto layout solo cambia el tamaño; la posición la da el flujo.».
- Cargando (> 300 ms): «Cargando imagen…» en lugar de la pista, «Aplicar» deshabilitado con `data-tip` «Cargando la imagen…».
- Error: «No se pudo cargar la imagen para recortarla» en `text-danger`, «Aplicar» deshabilitado con ese motivo.
- `role="status"` `sr-only`: al entrar «Recortando imagen. Enter aplica, Esc cancela.»; al aplicar «Recorte aplicado»; al cancelar «Recorte cancelado».

Motivos (Inspector y menú, `aria-disabled` + `data-tip`):
- «Añade una imagen primero» (sin `src` o no resoluble)
- «La capa está bloqueada»
- «Recorta la imagen en su componente» (interna de una instancia)

### Máscaras
1. La persona selecciona una forma o imagen y las capas que quiere recortar (la forma, debajo en Capas) y pulsa ⌃⌘M o «Usar como máscara» (menú contextual o botón del Inspector múltiple).
2. Se crea «Grupo de máscara» con la selección; la capa de abajo deja de verse y lo de encima solo se ve dentro de su forma (o donde su imagen es opaca). El grupo queda seleccionado; en Capas, la máscara lleva el icono discontinuo y «Máscara». Un ⌘Z lo deshace entero.
3. Mover o redimensionar la máscara (por Capas o con doble clic dentro del grupo) cambia lo que se ve al instante.
4. «Quitar máscara» (⌃⌘M de nuevo, menú o Inspector) la vuelve una capa normal y visible; el grupo se queda.

Motivos de «Usar como máscara» (`maskProblem`, en este orden):
- «Selecciona la forma de la máscara y las capas que debe recortar» (1 capa que no es la de abajo de un grupo, o ninguna)
- «No se puede dentro de una instancia»
- «Las capas deben estar en el mismo contenedor»
- «Hay capas bloqueadas en la selección»
- «La capa de abajo debe ser una forma o una imagen» (texto, frame, grupo, icono, instancia)
- Por atajo sin poder: aviso `info` «No se puede usar como máscara: <motivo>» (como las booleanas).

Inspector:
- Capa máscara (una seleccionada): sección «Máscara» tras «Posición y tamaño» con la nota 11 px `text-muted` «Recorta las capas de encima en «Grupo de máscara». Su relleno y su borde no se ven.» (imagen: «Usa la transparencia de la imagen.»; imagen girada: «… Se usa sin girar.») y el botón «Quitar máscara» (`aria-keyshortcuts="Control+Meta+M"`).
- Grupo de máscara: la misma sección con «Recorta con «Rectángulo».» y «Quitar máscara».
- Selección múltiple: botón «Usar como máscara» en `MultiInspector` bajo la fila «Combinar» (`aria-disabled` con el motivo).

## Estados

| Estado | Qué se ve |
|---|---|
| Documento antiguo (sin `crop` ni `mask`) | Idéntico: ni una clase ni un estilo nuevo en el canvas, HTML o React; ninguna op al seleccionar. |
| Pegar SVG vacío / sin dibujables | Aviso rojo «… no tiene nada que importar»; nada en el historial. |
| SVG grande (cerca de los topes) | Se importa en un lote; el canvas no se congela > 200 ms en la conversión (4000 elementos, 40 000 puntos medidos en `ui-shots`). |
| SVG hostil | `script`, `foreignObject`, `on*`, `href` externos, imágenes remotas e `image` SVG: nada de eso llega al documento; aviso con lo ignorado; ninguna petición de red. |
| Recorte · cargando | Ventana con la caja actual, sin imagen atenuada todavía; «Cargando imagen…» tras 300 ms. |
| Recorte · error | Barra con el error en rojo y «Aplicar» deshabilitado; Esc sale. |
| Recorte · lleno | Ventana + imagen atenuada + 8 tiradores + píldora. |
| Recorte · capa girada/volteada | La ventana y la imagen giran con la capa; los tiradores en las esquinas locales. |
| Recorte · sin conexión | Se puede ajustar; «Aplicar» deshabilitado con «Sin conexión: espera a que vuelva para aplicar» (como `PenBar`). |
| Recorte · canvas estrecho | A 400 px la pista desaparece; la barra no desborda (Restablecer pasa a icono `RotateCcw` con `aria-label`). |
| Máscara · forma / imagen | Contenido recortado por la forma o por el alfa; la máscara no se ve. |
| Máscara oculta | El grupo no recorta; la fila de Capas sigue diciendo «Máscara» con el ojo tachado. |
| Máscara perdida (reordenada) | Aviso de `normalizeMasks` en el informe del lote (agentes) y la capa vuelve a verse; ⌘Z la recupera. |
| Inspector a 320 px | Sección «Máscara» y la fila «Recortar / Quitar recorte» sin desbordar. |
| Reduced motion | Las barras entran sin animación; nada del canvas se anima nunca. |

## Diseño visual y movimiento

- **`CropBar`** (`features/canvas/CropBar.tsx`): mismo sitio y forma que `PenBar`/`InteractBar`: `absolute inset-x-0 top-3` (`top-11` sin conexión), `data-jav-ignore`, `role="group"`, `rounded-lg border border-line bg-panel/95 p-1 pl-2.5 shadow-2xl shadow-black/40 backdrop-blur`; icono `Crop` 13 `text-accent-soft` + «Recortar imagen» 12 px 500 + pista 11 px `text-muted` (`@container`, oculta bajo 520 px) + botones `h-7 px-2.5 text-[12px] font-medium hover:bg-panel-hi` («Restablecer», «Cancelar»); «Aplicar» es el primario de la barra `bg-accent text-white hover:bg-accent-hi` `rounded-md` (deshabilitado `disabled:opacity-40` + `data-tip`). Entra con `animate-fade-in motion-reduce:animate-none`, sale al instante; hover `transition-colors duration-150 motion-reduce:transition-none`; Aplicar con `active:scale-[0.97] transition-transform duration-100 motion-reduce:active:scale-100`.
- **`CropLayer`** (`features/canvas/CropLayer.tsx`, dentro del `Overlay`, sin transiciones): una caja local que gira con el nodo (la matriz de `orientedRect`). Imagen completa: `img` `pointer-events-none` con `opacity-40` en el rectángulo de la imagen; ventana: el mismo `img` recortado por `clip-path: inset(…)` a opacidad completa (sin re-renderizar el nodo real mientras se arrastra); borde de ventana `border-[1.5px] border-accent`; tiradores iguales que la selección (`size-2 rounded-[2px] border-[1.5px] border-accent bg-white`, `data-jav-handle="crop-<h>"`) y franjas de lado de 8 px; cursor por octante con `resizeCursor` (de `handleModel.ts`); dentro, `cursor-move`. Píldora de medidas la de siempre.
- **Inspector · Imagen**: tras URL y Ajuste, fila `flex gap-2`: «Recortar» `h-7 rounded-md bg-field px-2.5 text-[12px]` con `Crop` 13 (`aria-keyshortcuts="Enter"`; `disabled` con motivo) y, con recorte, «Quitar recorte» como botón de texto `text-[11px] text-accent-soft hover:underline` (como «Ver iconos Lucide»). Con recorte, la nota 11 px `text-muted` sustituye al `Segmented`.
- **Inspector · Máscara** (`features/inspector/MaskSection.tsx`): `Section` «Máscara», nota 11 px `text-muted leading-snug`, botón «Quitar máscara» `h-7 bg-field` con `SquareDashed` 13. En `MultiInspector`, botón «Usar como máscara» `h-7 bg-field` con `SquareDashed` 13, `aria-disabled` + `opacity-40 cursor-not-allowed` + `data-tip` del motivo.
- Capas: `SquareDashed` 12 y sufijo «Máscara» 11 px `text-muted` (`truncate` del nombre primero).
- Tokens: solo los existentes. Ningún hex nuevo. Ninguna animación nueva: `animate-fade-in` para la barra, nada en el canvas (jav-motion «Nada se anima en el canvas»).

## Técnico

### Núcleo (`src/core`, puro, sin DOM)
- `core/model/svgXml.ts` (nuevo, T1): tokenizador + árbol (D1).
- `core/model/svgGeometry.ts` (nuevo, T1): `type Affine = [a, b, c, d, e, f]`; `parseTransform(s)`, `multiplyAffine`, `applyAffine(paths, m)` (punto y manejadores), `affineKind(m)` (`"translate-scale" | "rotate-uniform" | "general"`), `viewBoxMatrix(viewBox, w, h, preserveAspectRatio)`, `shapeToPaths(el)` para rect (con `rx`/`ry` → cúbicas con `KAPPA`), circle, ellipse, line, polyline, polygon (`points` con un parser numérico lineal), y `parseLength(v)` (px/sin unidad; otras → null).
- `core/operations/svgImport.ts` (nuevo, T1): estilos (D2, D3), conversión, límites, avisos, `svgToNode`, `svgImportOp`.
- `core/model/types.ts` (T2, aditivo): `ImageCrop`, `crop?`, `mask?`.
- `core/model/schema.ts` (T2, aditivo): `crop` y `mask` al final de `propsShape`; una llamada a `cropMaskPropProblem(type, props)` junto a `vectorPropProblem` en `parseNode` y en la comprobación de `overrides` (líneas nuevas, sin reordenar).
- `core/model/crop.ts` (nuevo, T2): D6.
- `core/model/mask.ts` (nuevo, T2): `MASK_TYPES`, `isMaskable`, `maskOf(group)`, `cropMaskPropProblem`, `normalizeMasks`.
- `core/operations/mask.ts` (nuevo, T2): D9.
- `core/operations/ops.ts` (T2, aditivo): `normalizeMasks(doc, ctx.changed, ctx.warnings)` antes de `normalizeGroups` y `cropMaskPropProblem` en `update` (junto a `vectorPropProblem`).
- `core/render/mask.ts` (nuevo, T3): `maskGroupCss(doc, group, modes): Css | null` (clip-path o mask-*), `isMaskChild(node, parentLayout)`.
- `core/render/style.ts` (T3): rama de `crop` en el `src` del nodo image (forma simple y modo capas con `nodeLayers`), `visibility: hidden` del hijo máscara y `Object.assign(s, maskGroupCss(…))` en grupos.
- `core/export/exportHtml.ts` (T3): sale de `nodeStyle`; añadir `-webkit-mask-*` al CSS del grupo.
- `core/export/exportReact.ts` (T3): `<img>` recortado envuelto (D6), estilo en línea del grupo y `invisible` en el hijo máscara (D8). **Compílalo de verdad** (Vite/esbuild + Tailwind v4) y compara con el canvas (AGENTS.md).
- `core/agents/settings.ts` (T4): `jav_import_svg` en `DESIGN_TOOLS`.

### Servidor (aditivo y acotado)
- `server/api/svgRpc.ts` (nuevo, T4): `createSvgRpc({ batch })` → `importSvg(params, agent)`: valida `svg` (string ≤ 1 000 000), `parentId` (`NODE_ID`), `x`/`y` finitos, `name` (`oneLine`, ≤ 60), llama a `svgImportOp` y a `batch({ ops: [op], label: "Importar SVG", docId }, agent)`; devuelve `{ id, name, width, height, nodes, warnings }`. `SvgImportError` → error del RPC con su texto.
- `server/api/rpc.ts` (T4, aditivo): `...createSvgRpc({ batch: … })` junto a `createStyleRpc`.
- `server/mcp.ts` (T4, aditivo): `registerTool("jav_import_svg", …)` con zod (`svg: z.string().max(1_000_000)`), descripción en español («Convierte un SVG en un frame con vectores editables. Ignora scripts, imágenes externas y texto; devuelve avisos.»). Respeta `JAV_ALLOWED_TOOLS` como las demás.
- `server/api/guidelines.ts` (T4, aditivo): en la guía de vectores/imágenes, `crop` (fracciones, solo image, `fit` ignorado), `mask` (primer hijo de un group, tipos válidos, `normalizeMasks`) y `jav_import_svg` con sus límites.

### Editor
- `editor/state/importFiles.ts` (nuevo, T6): D4.
- `editor/state/maskActions.ts` (nuevo, T6): `toggleMask()` (mide `bounds` como `groupSelection`, llama a `maskOps`/`unmaskOps`, toast de motivo si no se puede), `canMask()`.
- `editor/state/cropActions.ts` (nuevo, T5): `enterCrop(id)`, `applyCrop()`, `cancelCrop()`, `resetCrop()`, `cropProblem(doc, id)`.
- `editor/features/canvas/cropModel.ts` (nuevo, T5, puro): arrastre de tiradores y de la imagen sobre `{ image, window }` con Mayús/⌥, topes, flechas; probado en `tests/editor/features/canvas/cropModel.test.ts`.
- `editor/features/canvas/CropLayer.tsx`, `CropBar.tsx` (nuevos, T5) + `useCropEntry` (doble clic en captura) en `CropLayer.tsx`.
- `editor/features/canvas/Overlay.tsx` (T5): monta `CropLayer`/`useCropEntry`; con `store.crop` no pinta caja ni tiradores de la imagen.
- `editor/state/store.ts` (T5, aditivo): `crop: CropState | null`, `setCrop`; `setSelection`/`setTool`/cambio de página llaman a `applyCrop` antes de cambiar (bloque nuevo; si tocar esos setters no es aditivo, `cropActions` se suscribe al store y aplica al detectar el cambio — **preferido**: suscripción, sin tocar los setters).
- `editor/app/App.tsx`: Enter → `enterCrop` (T5); ⌃⌘M y la rama SVG de `onPaste` (T6).
- `editor/features/canvas/Canvas.tsx` (T6): `onDrop` de archivos → `insertDroppedFiles`.
- `editor/features/canvas/contextMenuModel.ts` + `ContextMenu.tsx`: `"crop"` (T5) y `"mask"` (T6) en `MenuAction`, ítems y manejadores.
- `editor/features/inspector/Inspector.tsx`: fila de recorte en «Imagen» (T5); `MaskSection` montada (T6). `MultiInspector.tsx` (T6): botón «Usar como máscara».
- `editor/features/layers/LayersPanel.tsx` (T6): icono y sufijo de máscara.
- `editor/app/ShortcutsDialog.tsx`: entradas de recorte (T5) y máscara (T6).

### Seguridad (jav-security)
- **Parser**: sin DOCTYPE/entidades (billion laughs, XXE); topes antes de construir (bytes, elementos, profundidad, atributos, longitud de valor); recorrido lineal sin regex sobre el texto entero (ReDoS); `use` con profundidad máx. 4 y conteo de clones (expansión exponencial); objetos de atributos sin prototipo (`__proto__`).
- **Nada ejecutable llega al documento**: el SVG nunca se inserta como HTML ni como `src` de imagen; solo nodos Jav validados por zod y `safe.ts` en `applyOps`. `on*`, `script`, `foreignObject`, `a href`, `javascript:` → descartados en la conversión, y aunque se colaran no hay campo del modelo que los acepte.
- **Red**: ninguna petición. Solo `data:image/(png|jpeg|webp|gif)` validadas por `isSafeSrc` + `sniffImage`; `http(s)`, rutas y `data:image/svg+xml` se ignoran (un SVG dentro de un `<image>` podría traer su propio script en un navegador que lo cargara como documento).
- **CSS**: `clip-path` del grupo sale de `pathD` (`PATH_D_SAFE`); `mask-image` de `safeSrc` escapado igual que `backgroundImage`; `crop` son números validados → porcentajes formateados con `fmt`. En el TSX, valores en línea con `jsxAttr`/objeto de estilo, nunca concatenados en `className`.
- **MCP**: `jav_import_svg` no amplía capacidades (es un `insert` por `batch`): zonas (`zoneOf`), Crítico de solo lectura (`readOnlyOf`), documento del grupo (`groupDocOf`) y firma se aplican sin código nuevo; no está en `READ_TOOLS` ni en `SPAWN_TOOLS`. El texto del SVG es dato: nombres con `oneLine`, nunca instrucciones.
- **Prompt injection**: `<title>`, `id` y `data-name` acaban en nombres de capa que los agentes leen → `oneLine` + ≤ 60, como cualquier nombre.
- Pruebas de seguridad en `tests/core/operations/svgImport.security.test.ts` (T1) y `tests/server/api/svgRpc.test.ts` (T4).

### Rendimiento
- Conversión: O(n) en bytes + O(puntos); 1 MB de SVG típico < 150 ms en el editor (medido en el estado `svg-import-perf`).
- `maskGroupCss` se recalcula solo cuando cambia el grupo o su primer hijo (memo por identidad del nodo en `NodeView` a través de `nodeStyle`, que ya se memoiza).
- Modo recorte: el arrastre mueve solo la capa del `Overlay` (estado local del componente, `requestAnimationFrame`), sin `store.patches` ni re-render del nodo.

### Riesgos
- **`scripts/ui-shots.ts` roto en `master` de esta rama** (fusión `ea6bb2b`, línea ≈ 6259). **Ya reparado por el director** antes de la construcción (los estados 021/022 quedaron en `states021()`, expandida al final de `STATES`, y `KEEP_FOCUS`/`DIRTY` sin duplicar): T7 no vuelve a tocarlo. Va en un commit propio «ui-shots: repara la fusión de spec 021».
- `clip-path` en un grupo también recorta el hit-test de sus hijos (deseable). `mask-image` no: un clic en la parte transparente de una máscara de imagen selecciona igual (limitación aceptada, como un `rect` con relleno transparente).
- Electron/Chromium: `mask-image` sin prefijo desde Chromium 120 (Electron ≥ 28); el HTML exportado lleva también `-webkit-`.

## Tareas

Restricciones del entorno (obligatorias para todos los builders; cópialas tal cual):
- Hay otra sesión trabajando en paralelo en otra pista. En estos archivos compartidos solo se permiten cambios **ADITIVOS y acotados** (bloques nuevos, sin reordenar ni reformatear): `src/server/api/rpc.ts`, `src/server/mcp.ts`, `src/server/api/guidelines.ts`, `src/core/model/types.ts`, `src/core/model/schema.ts`, `src/editor/state/store.ts`, `src/editor/features/inspector/Inspector.tsx`, `src/editor/features/canvas/contextMenuModel.ts`, `scripts/ui-shots.ts`, `AGENTS.md`, `TASKS.md`, `.claude/skills/*`, `skills/jav-design/SKILL.md`. La lógica nueva va en módulos **NUEVOS**.
- Puertos solo 4800–4899 (`ui-shots --port 48xx`).
- Sin modelos de pago en pruebas (CLI simulados como en spec 021).
- Pruebas `node:test` en `tests/` espejo de `src/`. `npm run typecheck && npm test` verdes al terminar cada tarea.
- Ningún archivo en dos tareas de la misma fase.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | core | Parser SVG y conversión a nodos (D1–D3), límites, avisos y pruebas (incluidas las hostiles: DOCTYPE, entidades, `script`, `foreignObject`, `on*`, `use` exponencial y cíclico, imágenes remotas, `__proto__`, 1 MB + 1). | `src/core/model/svgXml.ts`, `src/core/model/svgGeometry.ts`, `src/core/operations/svgImport.ts`, `tests/core/model/svgXml.test.ts`, `tests/core/model/svgGeometry.test.ts`, `tests/core/operations/svgImport.test.ts`, `tests/core/operations/svgImport.security.test.ts`, `tests/fixtures/svg/*` (nuevos) | — |
| T2 | core | Modelo de recorte y máscara (D6, D8, D9): tipos, esquema, `crop.ts`, `mask.ts`, operaciones, `normalizeMasks` en `applyOps` y pruebas. | `src/core/model/types.ts` (aditivo), `src/core/model/schema.ts` (aditivo), `src/core/model/crop.ts`, `src/core/model/mask.ts`, `src/core/operations/mask.ts`, `src/core/operations/ops.ts` (aditivo), `tests/core/model/crop.test.ts`, `tests/core/model/mask.test.ts`, `tests/core/operations/mask.test.ts`, `tests/core/operations/ops.mask.test.ts` | — |
| T3 | core | Render y exportación de recorte y máscara (D6, D8) en canvas, HTML y React; TSX compilado de verdad en una prueba. | `src/core/render/mask.ts`, `src/core/render/style.ts`, `src/core/render/paint.ts` (solo si `nodeLayers` lo exige), `src/core/export/exportHtml.ts`, `src/core/export/exportReact.ts`, `tests/core/render/mask.test.ts`, `tests/core/render/style.crop.test.ts`, `tests/core/export/exportReact.mask.test.ts`, `tests/core/export/export.crop.test.ts` | T2 |
| T4 | security | `jav_import_svg` (D5) + guías y skill pública (crop, mask, importar). | `src/server/api/svgRpc.ts`, `src/server/api/rpc.ts` (aditivo), `src/server/mcp.ts` (aditivo), `src/server/api/guidelines.ts` (aditivo), `src/core/agents/settings.ts`, `skills/jav-design/SKILL.md` (aditivo), `tests/server/api/svgRpc.test.ts`, `tests/core/agents/settings.test.ts` (solo casos nuevos) | T1, T2 |
| T5 | ux | Modo recorte completo (D7): estado, modelo puro, capa, barra, entrada por doble clic/Enter/Inspector/menú, atajos en «?». | `src/editor/state/cropActions.ts`, `src/editor/features/canvas/cropModel.ts`, `src/editor/features/canvas/CropLayer.tsx`, `src/editor/features/canvas/CropBar.tsx`, `src/editor/features/canvas/Overlay.tsx`, `src/editor/state/store.ts` (aditivo), `src/editor/app/App.tsx`, `src/editor/features/canvas/contextMenuModel.ts` (aditivo), `src/editor/features/canvas/ContextMenu.tsx`, `src/editor/features/inspector/Inspector.tsx` (aditivo), `src/editor/app/ShortcutsDialog.tsx`, `tests/editor/features/canvas/cropModel.test.ts`, `tests/editor/state/cropActions.test.ts` | T2 (y T3 para verlo pintado) |
| T6 | ux | Pegar/soltar SVG (D4) y máscaras en el editor (D9–D11): acciones, atajo ⌃⌘M, menú, Inspector, Capas, «?». | `src/editor/state/importFiles.ts`, `src/editor/state/maskActions.ts`, `src/editor/features/inspector/MaskSection.tsx`, `src/editor/features/inspector/MultiInspector.tsx`, `src/editor/features/layers/LayersPanel.tsx`, `src/editor/app/App.tsx`, `src/editor/features/canvas/Canvas.tsx`, `src/editor/features/canvas/contextMenuModel.ts` (aditivo), `src/editor/features/canvas/ContextMenu.tsx`, `src/editor/features/inspector/Inspector.tsx` (aditivo), `src/editor/app/ShortcutsDialog.tsx`, `tests/editor/state/importFiles.test.ts`, `tests/editor/features/canvas/contextMenuModel.mask.test.ts` | T1, T2, T5 |
| T7 | ui | Estados de `ui-shots` (lista abajo), reparación mínima del archivo si sigue roto, y documentación: AGENTS.md (convenciones de crop/mask/importar SVG), TASKS.md (3.2 marcado con commit), skills jav-app-ui / jav-app-ux / jav-motion / jav-security. Revisa capturas a 320 px y con reduced motion y corrige solo clases visuales en los archivos de T5/T6 si hace falta. | `scripts/ui-shots.ts` (aditivo + reparación), `AGENTS.md` (aditivo), `TASKS.md` (aditivo), `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md`, `.claude/skills/jav-motion/SKILL.md`, `.claude/skills/jav-security/SKILL.md` (aditivos) | T3, T4, T5, T6 |

**Fase A en paralelo: T1, T2 · Fase B en paralelo: T3, T4, T5 · Fase C: T6 · Fase D: T7.**

Notas del reparto:
- `App.tsx`, `contextMenuModel.ts`, `ContextMenu.tsx`, `Inspector.tsx` y `ShortcutsDialog.tsx` pasan de T5 (fase B) a T6 (fase C): nunca en la misma fase.
- T3 y T5 son paralelos: T5 solo usa `core/model/crop.ts` (de T2) y pinta su propia capa; la imagen recortada «de verdad» en el canvas llega con T3. Las pruebas de T5 son del modelo puro.
- T4 no toca `core/operations/svgImport.ts` (de T1, fase A): solo lo importa.
- 7 tareas (una más que la orientación de ~6): T7 se separa porque `ui-shots.ts` necesita todo hecho y es, con diferencia, el archivo más grande; juntarla con T6 la haría > 300 líneas.

### Estados de `scripts/ui-shots.ts` (T7)
Siembran por RPC en y = 40000, registran las `ops` del socket y limpian al salir (como spec 020). Fixtures SVG en línea en el propio script.
- `svg-import` (pega un SVG de texto con path/rect/circle/g+transform/arco → frame seleccionado, Capas con sus tipos; `-layers.png`; ⌘Z lo quita entero: una sola op en el registro) y `svg-import-drop` (suelta un `.svg` y un `.png` a la vez: dos lotes, «Importar SVG» e «Imagen»).
- `svg-import-style` (Illustrator con `<style>` `.cls-1`, `fill-opacity`, `currentColor`, `evenodd`, degradado → sólido con aviso; color calculado en 5 puntos).
- `svg-import-hostile` (script, `onload`, `foreignObject`, `image` remota, `use` a externo, DOCTYPE en otro intento: ninguna petición de red registrada en la página, aviso con lo ignorado; el DOCTYPE da el error exacto).
- `svg-import-error` (XML roto → aviso rojo con línea).
- `svg-import-perf` (4000 elementos / 40 000 puntos: ms de conversión en `report.json`).
- `svg-agent` (`jav_import_svg` por `POST /api/rpc` con firma de agente: lote firmado, avisos devueltos; también rechazo de zona con una firma de grupo).
- `image-crop` (`-mode` con doble clic: ventana, imagen atenuada, barra; `-dragging` tirador con Mayús; `-move` arrastrar dentro; `-applied` tras Enter: un solo lote «Recortar» con `crop` y caja; `-cancel` Esc sin ops), `image-crop-rotated` (30° y volteada), `image-crop-autolayout` (pista de flujo; lote sin x/y), `image-crop-inspector` (nota y «Quitar recorte»), `image-crop-narrow` (canvas 400 px e Inspector 320 px), `image-crop-export` (HTML y TSX compilado frente al canvas: cajas ±1 px y color en 5 puntos).
- `mask-apply` (`-menu` menú contextual con «Usar como máscara» y motivos desactivados; `-applied` con ⌃⌘M: grupo, Capas con «Máscara», un lote; `-image` máscara de imagen con alfa; `-hidden` máscara oculta; `-remove` «Quitar máscara»), `mask-inspector` (sección en la máscara, en el grupo y botón en el múltiple, a 320 px), `mask-export` (HTML y TSX compilado frente al canvas, color en 5 puntos dentro y fuera de la forma), `mask-legacy` (documento sin máscaras: ni `clip-path` ni `visibility` nuevos).

### Pruebas mínimas (`node:test`)
- T1: cada comando de `d` y cada forma básica; `transform` encadenado (matrix/translate/scale/rotate con centro/skew) aplicado a puntos y manejadores; `viewBox` + `preserveAspectRatio` (meet/slice/none); rect con `rx` → `rect` con `radius`; rect girado → `path` o `rect` + `rotation` según D2; cascada de estilo (`style` > `<style>` > atributo > herencia); `currentColor`; `fill-opacity` → hex 8; `g` con opacidad → grupo, `g` de un hijo → aplanado; `use` interno, cíclico y exponencial (tope); cada límite de D1/D2 con su mensaje exacto; `looksLikeSvg`. Seguridad: lo de la tabla T1.
- T2: esquema (crop válido/ inválido/ en otro tipo; mask en tipos válidos e inválidos; en overrides se quita), `normalizeMasks` (reordenar, sacar del grupo, desagrupar), `maskProblem` en cada motivo y orden, `maskOps`/`unmaskOps` aplicados con `applyOps` en un lote y deshechos con un undo; `crop.ts` (ida y vuelta `cropFromWindow`∘`initialCrop`, bordes, `MIN_CROP`).
- T3: CSS de crop (identidad, esquinas, w = 1), `maskGroupCss` para rect con radio, elipse, path evenodd, girado y volteado, imagen (con y sin crop), máscara oculta; HTML exportado contiene `clip-path`/`-webkit-mask-image`; TSX compilado con esbuild sin errores y con estilo en línea, nunca en `className`.
- T4: `importSvg` firma, etiqueta y un solo commit; rechazo con `chat: true` no aplica (es herramienta de diseño) pero sí con firma del Crítico de variantes (`readOnlyOf`) y fuera de zona; límites del parámetro; `toolsFor` la concede en «design» y no en «read», plan ni Crítico.
- T5: `cropModel` (cada tirador, Mayús, ⌥, topes dentro de la imagen, mover imagen sin huecos, flechas, girada).
- T6: `importFiles` (separa SVG/raster por contenido, máx. 10, un lote), menú con motivos.

## Criterios de aceptación
- [ ] Pegar el texto de un SVG con `path` (con `A` relativos), `rect rx`, `circle`, `ellipse`, `line`, `polyline`, `polygon` y `g transform="rotate(30 50 50) scale(2)"` crea **un** frame con el nombre del `<title>` y vectores editables cuya caja coincide con el render del SVG en el navegador (±1 px, estado `svg-import`); un ⌘Z lo quita entero.
- [ ] Soltar `logo.svg` + `foto.png` crea el frame «logo» (lote «Importar SVG») y la imagen (lote «Imagen»); un `.svg` renombrado a `.png` se trata como SVG y un PNG renombrado a `.svg` como imagen.
- [ ] Ningún SVG hostil introduce `script`, manejadores, `foreignObject`, URLs remotas ni `data:image/svg+xml` en el documento ni provoca peticiones de red (`svg-import-hostile`, `svgImport.security.test.ts`); DOCTYPE/entidades dan el error exacto.
- [ ] Cada tope (1 MB, 5000 elementos, 32 niveles, 1000 capas, 50 000 puntos, `use` 4 niveles) rechaza con el mensaje de «Experiencia» y no inserta nada.
- [ ] `jav_import_svg` crea el frame en un lote firmado por el agente, devuelve avisos, respeta zonas y el Crítico de variantes no puede usarla; `toolsFor` solo la da con permisos de diseño.
- [ ] Doble clic / Enter / Inspector / menú abren el modo recorte; tiradores, Mayús, ⌥, mover imagen y flechas funcionan también con la capa girada 30° y volteada; Enter aplica en **un** lote «Recortar», Esc no envía nada (`image-crop*`).
- [ ] Una imagen recortada se ve igual en el canvas, el HTML y el React compilado (±1 px, color en 5 puntos, `image-crop-export`); con `crop`, `fit` no cambia nada y el Inspector lo dice.
- [ ] ⌃⌘M (Ctrl+Alt+M fuera de Mac) sobre «rect abajo + imagen y texto encima» crea «Grupo de máscara» en un lote y lo de encima solo se ve dentro del rect; otra vez ⌃⌘M lo quita; los motivos salen en el menú y por atajo (`mask-apply*`).
- [ ] Máscaras de elipse, path `evenodd`, estrella girada e imagen con alfa se ven igual en canvas, HTML y React compilado (`mask-export`).
- [ ] Reordenar la máscara fuera del índice 0 o desagrupar la convierte en capa normal con aviso; ⌘Z la recupera (`ops.mask.test.ts`).
- [ ] Documentos sin `crop` ni `mask` renderizan y exportan exactamente igual que antes (`mask-legacy`, pruebas de exportación existentes sin cambios).
- [ ] Nada en el canvas se anima; `CropBar` entra con `animate-fade-in motion-reduce:animate-none`; todo botón de solo icono tiene `aria-label` + `data-tip`; atajos en `aria-keyshortcuts` y en el diálogo «?».
- [ ] A 320 px de Inspector y 400 px de canvas nada desborda (`image-crop-narrow`, `mask-inspector`).
- [ ] `npm run typecheck && npm test` verdes; `npx tsx scripts/ui-shots.ts --port 48xx --states svg-import,svg-import-drop,svg-import-style,svg-import-hostile,svg-import-error,svg-import-perf,svg-agent,image-crop,image-crop-rotated,image-crop-autolayout,image-crop-inspector,image-crop-narrow,image-crop-export,mask-apply,mask-inspector,mask-export,mask-legacy` sale con 0.
- [ ] AGENTS.md, TASKS.md (3.2 con su commit), `guidelines.ts`, `skills/jav-design/SKILL.md` y las skills de `.claude/skills/` describen `crop`, `mask` y la importación de SVG (solo bloques añadidos).

## Preguntas abiertas
Ninguna bloqueante. Reversibles (decididas arriba, se pueden revisar después sin migración):
1. Degradados SVG como color sólido (D2): pasarlos a `GradientPaint` es aditivo.
2. Caja del grupo de máscara = unión de hijos (D8): pasar a la caja de la máscara cambiaría `normalizeGroups` y el hit-test.
3. `crop` solo en nodos `image` (D6): extenderlo a `ImagePaint` reutilizaría `crop.ts`.
