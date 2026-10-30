# 011 · Tipografía completa

Estado de partida (código leído el 2026-10-29):
- `NodeProps` de texto: `text`, `fontSize`, `fontWeight`, `fontFamily`, `color`, `lineHeight`, `letterSpacing`, `textAlign` (`left|center|right`). `fontFamily` se valida con `isSafeFont` (`^[A-Za-z0-9 ._-]{1,64}$` o `$var`). No hay cursiva, decoración, mayúsculas, alineación vertical, enlace ni límite de líneas.
- `nodeStyle` (`core/render/style.ts`) pinta el texto con `font-family: "<familia>", "Inter Variable", system-ui, sans-serif`. Tamaño: `width: "hug"` → `max-content` + `white-space: pre`; con ancho → `pre-wrap`. El modo de tamaño **ya está en el modelo** (`width`/`height` = `hug` | número | `fill`), solo falta una forma de elegirlo.
- El editor solo tiene Inter (`@fontsource-variable/inter`). Cualquier otra familia se ve solo si está instalada en el sistema. No se cargan fuentes remotas.
- CSP del editor (`server/http/static.ts`): `font-src 'self' data:`, `style-src 'self' 'unsafe-inline'`, `connect-src 'self' http: https: ws://…`.
- Agentes del chat en sandbox: `assertNoRemoteUrls` (`server/storage/exports.ts`) bloquea URL remotas en `src` y `value`, porque el editor las cargaría (canal de exfiltración).
- Imágenes: se guardan dentro del documento como `data:image/…;base64`; los adjuntos del chat se detectan por magic bytes (`core/model/imageInfo.ts`).
- Exportación: `exportHtml` siempre enlaza Inter de Google Fonts; `exportReact` pone `font-['Familia']` arbitrario y no declara ninguna fuente.
- Inspector: la sección «Texto» está dentro de `Inspector.tsx` (508 líneas) con área de texto, T, peso (lista fija 300–800), LH, LS, alineación y color.
- Capturas (`services/screenshot.ts`) con html-to-image: incrustan solo las fuentes declaradas en hojas de estilo del mismo origen (`<link>`/`<style>`), no las añadidas con `document.fonts.add`.

## Objetivo
Que el texto de Jav tenga la tipografía de una herramienta de diseño seria: elegir cualquier familia de Google Fonts desde el Inspector (con búsqueda, aunque no haya red), subir fuentes propias que viajan dentro del documento, cursiva, subrayado, tachado, mayúsculas, alineación vertical, enlace, modo de tamaño (ancho automático, alto automático, fijo) y truncado por líneas. El canvas, las capturas, `exportHtml` y `exportReact` se ven igual.

Fuera de alcance:
- Estilos de texto con nombre (tipo «H1») y estilos mixtos dentro de un mismo texto (rangos con otra fuente o peso).
- Ejes variables aparte de `wght` (`opsz`, `wdth`, `slnt`), OpenType features (`liga`, `tnum`) y versalitas.
- Enlaces en instancias, rects, imágenes e iconos (solo texto y frame). Que el enlace navegue dentro del canvas.
- Fuentes del sistema en el selector (no se enumeran: una familia escrita a mano que no esté en Google ni en el documento se sigue aceptando y se avisa).
- Que los agentes suban fuentes propias (solo la persona desde el editor; ver D5).
- Truncado por altura sin límite de líneas (con alto fijo y sin «Truncar», el texto desborda como hoy).

## Decisiones (tomadas; el usuario pidió no parar a preguntar)

### D1 · Props nuevas de texto (nombres CSS, que los agentes ya conocen)
```ts
// core/model/types.ts · NodeProps
fontStyle?: "normal" | "italic";
textDecoration?: "none" | "underline" | "line-through";
textTransform?: "none" | "uppercase" | "lowercase" | "capitalize";
/** Alineación vertical dentro de un texto con alto fijo o `fill`. Con alto `hug` no tiene efecto. */
verticalAlign?: "top" | "middle" | "bottom";
/** Máximo de líneas visibles (1–20); el resto se corta con «…». */
maxLines?: number;
/** Enlace al exportar (texto y frame). En el canvas no navega. */
href?: string;
```
- Ausente = valor neutro (`normal`, `none`, `top`, sin límite). El Inspector guarda `null` (quita la clave) al volver al neutro: los documentos no ganan claves.
- `href` solo tiene efecto en `text` y `frame`; en otros tipos se valida igual pero se ignora al pintar y exportar (no rompe lotes de agentes).
- **Cursiva entra aunque el pedido no la nombre**: sin ella el catálogo de Google (que trae estilos italic) y las fuentes propias italic no se pueden usar. Coste pequeño.

### D2 · Modo de tamaño: derivado, sin prop nueva
`width`/`height` ya lo codifican. Función pura `textSizing(node)`:
- `width === "hug"` y `height === "hug"` (o ausentes) → `"auto-width"`.
- `width` número o `fill` y `height === "hug"` → `"auto-height"`.
- Cualquier otro caso → `"fixed"`.

`textSizingPatch(node, mode, measured: { w: number; h: number })`:
- `auto-width` → `{ width: null, height: null }` (por defecto `hug`).
- `auto-height` → `{ width: <número actual, o round(measured.w) si era hug; fill se conserva>, height: null }`.
- `fixed` → `{ width: <número actual o round(measured.w); fill se conserva>, height: round(measured.h) }`.
Evita dos fuentes de verdad, y los documentos y lotes de agentes antiguos ya tienen el modo correcto.

### D3 · Truncado y alineación vertical: un solo modelo de render
- `verticalAlign` ≠ `top` y alto distinto de `hug` → el contenedor del texto pasa a `display:flex; flex-direction:column; justify-content:center|flex-end`.
- `maxLines` → el texto va dentro de un `<span>` interior con `display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:N; overflow:hidden`. El contenedor añade `overflow:hidden` si su alto es fijo.
- Función pura `textClampStyle(node): Css | null` en `style.ts`. El canvas, `exportHtml` y `exportReact` envuelven el texto en el `<span>` si no es `null`. Mientras se edita el texto en el canvas no hay `<span>` ni recorte (se ve entero, como en Figma).
- En `auto-width` se puede guardar `maxLines`, pero el Inspector no lo ofrece (solo cortaría saltos de línea explícitos).

### D4 · Google Fonts: catálogo embebido + proxy local con caché (CSP sin cambios)
- **Catálogo offline**: `scripts/gen-google-fonts.ts` descarga los metadatos públicos de Google Fonts (al implementar, comprobar el endpoint actual; candidato `https://fonts.google.com/metadata/fonts`, sin clave) y genera `src/core/render/googleFonts.gen.ts` (como `lucideIcons.gen.ts`, versionado en git): tuplas `[family, category, weightsMask, flags]`, ~1.700 familias, ≤ 90 KB. Con eso la búsqueda funciona sin red y el servidor sabe qué familias son de Google sin preguntar a nadie. Se regenera a mano (una línea en la tabla de comandos de AGENTS.md).
- **Carga bajo demanda por el servidor local**: el editor nunca pide nada a `fonts.googleapis.com`. Pide `GET /api/fonts/google/<slug>.css` al servidor; este descarga la hoja `css2` de Google (solo para familias del catálogo), **la reconstruye** desde campos validados, reescribe cada `src` a `/api/fonts/google/files/<sha256-32>.woff2` y sirve los woff2 bajo demanda, guardándolos en caché en disco.
- **Por qué proxy y no abrir la CSP a Google**:
  1. Offline-first: lo descargado una vez se sigue viendo sin red, también en el escritorio.
  2. Capturas: html-to-image solo puede leer las reglas de hojas del mismo origen. Con `<link>` a googleapis las capturas de `jav_screenshot` saldrían con la fuente de reserva.
  3. Privacidad y exfiltración: el navegador no le habla a terceros. El servidor solo pide familias del catálogo (conjunto finito y conocido): un agente con prompt injection no puede codificar datos en una URL, y por eso `fontFamily` no entra en `assertNoRemoteUrls`.
  4. La CSP del editor **no cambia**: `font-src 'self' data:` y `style-src 'self' 'unsafe-inline'` ya cubren `/api/fonts/...` y las fuentes propias en `data:`.
- Hoja por familia: todos los pesos del catálogo (en fuentes variables, rango `wght@min..max`), normal e italic si existe, `display=swap`. Los subconjuntos `unicode-range` hacen que el navegador baje solo lo que usa.
- Vista previa en el selector: `GET /api/fonts/google/<slug>.css?preview=1` → `css2?family=…&text=<nombre de la familia>` (unos pocos KB por familia). El texto lo pone el servidor, nunca el cliente.
- Sin red y sin caché → 503 JSON `{ ok: false, reason: "offline" }`. El editor pinta con la fuente de reserva, avisa en el Inspector y lo reintenta al volver `online` y cada 60 s mientras quede alguna pendiente.
- `JAV_FONTS_OFFLINE=1` desactiva la red (pruebas y ui-shots). `JAV_FONTS_CACHE_DIR` cambia la caché (por defecto `~/.jav-design/fonts`).

### D5 · Fuentes propias: dentro del documento, solo las sube la persona
```ts
// core/model/types.ts
export type FontFormat = "ttf" | "otf" | "woff" | "woff2";
export interface DocumentFont {
  family: string;            // isSafeFont, sin "$"
  weight: number;            // entero 1–1000
  style: "normal" | "italic";
  format: FontFormat;        // detectado por magic bytes, nunca el que diga el cliente
  data: string;              // base64 sin prefijo data:
  file?: string;             // nombre original saneado (≤ 80, sin / \ ni control)
}
export interface JavDocument { …; /** Archivos de fuente propios por id (`f-<12 hex>`). Ausente = ninguno. */ fonts?: Record<string, DocumentFont> }
```
- **En el documento y no en un almacén aparte**: el `.jav` sigue siendo portable (como las imágenes `data:image`), deshacer funciona con un solo commit, y la exportación HTML/React queda autocontenida con `@font-face { src: url(data:…) }`. Es un **registro** y no un array: el delta de la raíz (`documentDelta.ts`) solo manda la fuente que cambia.
- Límites: 4 MB por archivo, 16 archivos y 24 MB en total por documento. Sin `.ttc`/`.otc`.
- Id `f-` + 12 hex de SHA-256 de los bytes: subir el mismo archivo dos veces no lo duplica.
- Validación por **magic bytes** (`sniffFont`, puro): TTF `00 01 00 00` o `true`, OTF `OTTO`, WOFF `wOFF`, WOFF2 `wOF2`. `ttcf` → error propio. La extensión del archivo tiene que coincidir con el formato detectado. En TTF/OTF se leen las tablas `name` (familia: nameID 16, si no 1) y `OS/2` (`usWeightClass`, `fsSelection` bit 0 = cursiva) para proponer valores. En WOFF/WOFF2 (tablas comprimidas) la familia sale del nombre del archivo y el peso es 400. El parser tiene límites (≤ 64 tablas, offsets dentro del buffer), nunca lanza ni entra en bucle, y devuelve `null` si algo no cuadra.
- `(family, weight, style)` únicos dentro del documento. Una familia propia **tapa** a la de Google con el mismo nombre (gana el documento).
- **Los agentes no suben fuentes** (no hay herramienta MCP): un archivo de fuente pasa por el parser del navegador, y no vale la pena abrir esa superficie a contenido controlado por un agente. Los agentes sí ven las fuentes propias y las usan por nombre de familia.
- Entrada por WebSocket (solo el editor puede abrirlo): mensaje `{ type: "fonts", add?, remove? }` → RPC `setFonts`. El RPC existe en `createRpc`, pero `mcp.ts` no lo expone. Un archivo de 4 MB en base64 cabe holgado en `maxPayload` 25 MB.
- Quitar una familia que usan textos se permite, con aviso: «3 textos usan «Acme Sans»: se verán con la fuente de reserva». Se deshace con ⌘Z.

### D6 · Enlaces
- `isSafeHref` (en `safe.ts`, ≤ 2.000 caracteres): `^https?://[^\s"'`<>\\{}]+$` · `^mailto:[^\s"'`<>\\{}]+$` · `^tel:[+\d\s().-]{3,32}$` · `^#[\w-]{1,64}$` · `^/(?!/)[\w./~%?=&#-]*$`. Nada de `javascript:`, `data:`, `//host` ni comillas.
- En sandbox, **`href` remoto se permite**: el editor no carga ni navega a un `href` (el canvas pinta un `div` con `data-jav-href`, nunca `<a>`), así que no es un canal de exfiltración. Una prueba lo garantiza.
- Exportación: texto con `href` → `<a>` en vez de `<p>`/`<div>`; frame con `href` → `<a>` con las mismas clases (`display` igual). `http(s)` añade `target="_blank" rel="noopener noreferrer"`. Un nodo con `href` dentro de otro con `href` se exporta sin enlace (`<a>` anidado no es HTML válido) y en `exportReact` lleva el comentario `{/* enlace omitido: dentro de otro enlace */}`.

### D7 · Exportación
- **HTML**: `<link>` de Google Fonts con las familias de Google **usadas en lo exportado** y sus pesos/estilos usados (`css2?family=Roboto:ital,wght@0,400;0,700;1,400&family=…&display=swap`), además del Inter de siempre. `<style>` con un `@font-face` por archivo propio usado (`src:url(data:font/woff2;base64,…) format("woff2"); font-weight; font-style; font-display:swap`). El HTML se ve igual que el canvas.
- **React + Tailwind v4**:
  - `@theme` gana `--font-<slug>: "Roboto", ui-sans-serif, system-ui, sans-serif;` por cada familia usada en el documento (Google, propia o del sistema) → clase `font-<slug>`. El slug choca con `sans|serif|mono|thin|extralight|light|normal|medium|semibold|bold|extrabold|black` y con slugs de `--font-weight-*` → se añade el sufijo `-font`. La familia por defecto (Inter) no emite token.
  - `theme.css` empieza (tras la cabecera) con los `@font-face` de las fuentes propias del documento en `data:` (válido en cualquier posición del CSS).
  - Google: no se mete `@import url()` en `theme.css` (se importa después de `tailwindcss` y un `@import` tardío se descarta). `ReactExport` gana `fonts: { googleHref: string | null }`. La cabecera del CSS dice «Fuentes de Google: añade <link rel="stylesheet" href="…"> en index.html», y `jav_export_react` lo repite en su respuesta.
  - Clases: `italic`, `underline`, `line-through`, `uppercase`, `lowercase`, `capitalize`, `flex flex-col justify-center|justify-end` (alineación vertical), `<span className="line-clamp-N">` (comprobar con `ctx7` que `line-clamp-<n>` acepta cualquier entero en v4; si no, `line-clamp-[N]`).
- Comprobar con `ctx7` al implementar: sintaxis actual de `css2` y la del namespace `--font-*` en Tailwind v4.

## Experiencia

### A. Sección «Texto» del Inspector (texto seleccionado)
Orden (todo en `TextSection.tsx`):
1. Área de texto (como hoy).
2. **Fuente**: disparador a todo el ancho, con aspecto de campo (`inputClass`, `h-7`): nombre de la familia pintado en la UI (Inter 12) + etiqueta pequeña a la derecha («Google», «Propia», «Sistema», o `$var` en mono si es variable) + `ChevronDown` 12. `aria-label` «Fuente: Roboto», `aria-haspopup="dialog"`. Abre el selector (B).
3. Debajo, solo si aplica, una línea de estado (11 px, `role="status"`):
   - Cargando más de 300 ms: «Cargando «Lobster»…» (`text-muted`).
   - Sin conexión: icono `WifiOff` 12 + «Sin conexión: «Lobster» se ve con la fuente de reserva hasta que se pueda descargar.» (`text-muted-hi`).
   - Desconocida: ««Helvetica Neue» no está en Google Fonts ni en el documento: solo se verá si está instalada.» (`text-muted-hi`).
   - Propia que se quitó: «Falta «Acme Sans»: se quitó del documento. Elige otra o vuelve a subirla.» (`text-danger`).
4. Rejilla 2×2 (como hoy): «T» tamaño, **Peso** (`SelectInput` con `label` «Peso de la fuente»; opciones = pesos disponibles de la familia: catálogo, archivos propios o 100–900 si es del sistema; texto «400 · Normal»; nombres 100 Fina, 200 Extraligera, 300 Ligera, 400 Normal, 500 Media, 600 Seminegrita, 700 Negrita, 800 Extranegrita, 900 Ultranegrita; un peso guardado que la familia no tiene sale como «700 · Negrita (sintética)»), «LH», «LS».
5. Fila de estilo: `ToggleGroup` `label` «Estilo del texto» con «Cursiva» (`Italic`), «Subrayado» (`Underline`), «Tachado» (`Strikethrough`). Subrayado y tachado se excluyen (activar uno apaga el otro). La cursiva sale `aria-disabled` con tip ««Roboto Mono» no tiene cursiva en este documento» si la familia es propia o de Google y no tiene italic. A su derecha, `Segmented` `label` «Mayúsculas y minúsculas»: «Sin cambio» (`Minus`), «MAYÚSCULAS» (`CaseUpper`), «minúsculas» (`CaseLower`), «Tipo Título» (`CaseSensitive`), con iconos (`title` = el nombre).
6. Alineación horizontal (`Segmented` como hoy) y **vertical** (`Segmented` `label` «Alineación vertical»: «Arriba» `AlignVerticalJustifyStart`, «Centro» `AlignVerticalJustifyCenter`, «Abajo» `AlignVerticalJustifyEnd`), en una fila de dos columnas. Con alto `hug` la vertical sale con `opacity-50`, sus botones `aria-disabled` y tip «Solo con alto fijo: elige «Fijo» en Tamaño».
7. **Tamaño**: `Segmented` `label` «Tamaño del texto»: «Ancho automático» (`MoveHorizontal`, tip «Crece a lo ancho; una línea por párrafo»), «Alto automático» (`MoveVertical`, tip «Ancho fijo; crece hacia abajo»), «Fijo» (`Square`, tip «Ancho y alto fijos»). Cambiar → `textSizingPatch` con las medidas del DOM, en un solo lote «Tamaño del texto». Los campos W/H de «Posición y tamaño» se actualizan.
8. **Truncar** (oculto en ancho automático): `Switch` «Truncar con …» (tip «Corta el texto con puntos suspensivos al llegar al máximo de líneas»). Al encenderlo se pone `maxLines` = las líneas que caben (`floor(alto / (tamaño × interlineado))`, mín. 1; en alto automático, 2). Encendido: `NumberInput` `label` «Líneas» (`aria-label` «Máximo de líneas», 1–20, se ajusta al rango).
9. **Enlace**: `Field` «Enlace» con `TextInput` (placeholder «https://… o #seccion», icono `Link` 12). Al guardar uno inválido no se envía, el campo queda en `ring-danger/60` y debajo sale «Usa https://, mailto:, tel:, #ancla o una ruta que empiece por /» (11 px `text-danger`, `role="alert"`). Con enlace: `IconButton` «Quitar enlace» (`Link2Off` 12) y la nota «El enlace se usa al exportar; en el canvas no navega.» (11 px `text-muted`).
10. Color (como hoy).

En un **frame** seleccionado: en «Apariencia», tras la opacidad, el mismo campo «Enlace» (componente `LinkField` compartido).

Dentro de una instancia (`inst/hijo`) todo funciona igual y se guarda como override.

### B. Selector de fuente (`FontPicker`)
- `Popover` `role="dialog"` `label` «Elegir fuente», `w-[280px]`, alineado a la izquierda del disparador, alto máx. `min(440px, 70vh)`.
- Arriba: input de búsqueda `role="combobox"` (`aria-label` «Buscar fuentes», placeholder «Buscar fuentes», `aria-controls` de la lista, `aria-activedescendant`), con foco al abrir. Debajo, `Segmented` `label` «Origen»: «Todas» · «Documento» · «Google»; y `SelectInput` `label` «Categoría»: «Todas las categorías», «Sans serif», «Serif», «Display», «Manuscrita», «Monoespaciada».
- Lista `role="listbox"` con grupos (`role="group"` + `aria-label`, cabecera 11 px 600 `text-muted`):
  1. «En este documento»: familias que ya usan los textos (cualquier origen) y las propias.
  2. «Fuentes propias»: familias subidas; cada fila tiene a la derecha un botón «…» (`aria-label` «Opciones de «Acme Sans»») con un menú: «Quitar del documento» (`text-danger`; tip «3 textos la usan: se verán con la de reserva. Se puede deshacer»).
  3. «Google Fonts · 1.712» (número con `tabular-nums`).
- Fila `h-8` (`role="option"`, `aria-selected`): nombre de la familia a 13 px **pintado con su propia fuente** si la vista previa está cargada (si no, en Inter, sin saltos: la fila no cambia de alto) + a la derecha la categoría corta (11 px `text-muted`: «Sans», «Serif», «Display», «Manuscrita», «Mono»). La familia actual lleva `Check` 12 `text-accent-soft`.
- Lista **virtualizada** (solo se montan las filas visibles ± 8). Las vistas previas se piden para las filas visibles, con 120 ms de retardo al desplazar, máx. 6 a la vez.
- Teclado: ↑/↓ mueven, Re Pág/Av Pág saltan 8, Inicio/Fin, Enter elige y cierra, Esc cierra sin cambiar. Pasar el ratón o el foco **no** cambia el texto del canvas (sin vista previa en vivo: evita lotes fantasma).
- Elegir → `update { fontFamily }` (lote «Fuente»). Si el peso actual no existe en la familia nueva, en el mismo lote se pone el más cercano disponible.
- Búsqueda: sin acentos ni mayúsculas. Primero coincidencias por prefijo, luego por palabra, luego por subcadena; en Google, como desempate, el orden de popularidad del catálogo.
- Vacío: «Ninguna fuente coincide con «xyz».» (12 px `text-muted`, centrado, `role="status"`).
- Sin conexión: bajo la cabecera de Google, «Sin conexión: las fuentes que no estén descargadas se verán con la de reserva.» (11 px `text-muted`, icono `WifiOff` 12). La lista sigue entera (el catálogo va embebido).
- Pie (`border-t border-line p-2`): botón secundario «Subir fuente…» (`Upload` 13, `h-7`, tip «TTF, OTF, WOFF o WOFF2 de hasta 4 MB. Se guarda dentro del documento»). Abre el selector de archivos (`accept=".ttf,.otf,.woff,.woff2"`, varios a la vez).

### C. Subir fuente (`FontUploadDialog`)
- Tras elegir archivos, el selector se sustituye por el diálogo (`Popover` `role="dialog"` `label` «Nueva fuente», mismo ancla). Un bloque por archivo (máx. 16): nombre del archivo (11 px mono `text-muted`, truncado), vista previa «Aa Bb Cc 123» a 20 px en la fuente (cargada desde el `data:` local), «Familia» (`TextInput`, propuesto por `sniffFont` o por el nombre del archivo sin `-Bold`, `_Italic`…), «Peso» (`SelectInput` 100–900, propuesto) y `Switch` «Cursiva».
- Botones: «Cancelar» (secundario) y «Añadir fuente» / «Añadir 3 fuentes» (primario `bg-accent`). Un solo commit para todos («Fuentes: Acme Sans»). Mientras se envía, el botón muestra «Añadiendo…» y queda deshabilitado.
- Errores por archivo (11 px `text-danger`, `role="alert"`, el archivo no se envía; los demás sí):
  - «El archivo no es una fuente válida (TTF, OTF, WOFF o WOFF2).»
  - «Las colecciones (.ttc) no se admiten: exporta cada estilo por separado.»
  - «La extensión no coincide con el contenido del archivo.»
  - «La fuente pesa más de 4 MB.»
  - «Familia: solo letras, números, espacios, puntos, _ y - (máx. 64).»
  - «Ya existe «Acme Sans» 400 normal en este documento.»
- Errores globales (sobre los botones): «Este documento ya tiene 16 archivos de fuente; quita alguno antes.» · «Las fuentes del documento superarían 24 MB.» · error del servidor con `showError` como siempre.
- Al terminar vuelve al selector con la familia nueva seleccionada en «Fuentes propias» y, si hay un texto seleccionado, se le aplica (mismo lote no: un segundo lote «Fuente»).

### D. Canvas
- El texto se repinta cuando llega la fuente (sin animación). Overlay y medidas se recalculan solos (`observeCanvas` usa `ResizeObserver`).
- Con `maxLines`: «…» al final de la última línea. Al editar con doble clic se ve el texto entero; al salir vuelve el recorte.
- Con `href`: el canvas no lo distingue visualmente (fuera de alcance), y nunca hay `<a>`.
- Capturas (`jav_screenshot`, ui-shots): antes de pintar se espera `document.fonts.load` de cada familia/peso/estilo usados en la región, como máximo 3 s. Pasado ese tiempo se captura con la reserva.

### E. Agentes (MCP)
- `jav_batch_design`: descripción y `OPS_REFERENCE` con una línea: «Texto: fontFamily (Google Fonts por nombre exacto, p. ej. "Playfair Display", o una fuente propia del documento), fontStyle "italic", textDecoration "underline"|"line-through", textTransform "uppercase"|"lowercase"|"capitalize", verticalAlign "top"|"middle"|"bottom" (con alto fijo), maxLines 1–20 (trunca con …), href "https://…" (texto o frame; se usa al exportar). Ancho automático: width/height "hug"; alto automático: width número o "fill" y height "hug"; fijo: los dos números.»
- Aviso en `warnings` del lote si un texto creado o cambiado usa una familia que no es de Google, del documento ni Inter: `op[n] · la fuente «Robotto» no está en Google Fonts ni en el documento; ¿quisiste decir «Roboto»?` (sugerencia por distancia de edición ≤ 2, si la hay).
- Herramienta nueva de solo lectura `jav_list_fonts({ query?, category?, limit? = 20, máx. 50 })` → `{ document: [{ family, source: "propia"|"google"|"sistema", weights, italic, uses }], google: [{ family, category, weights, italic }], googleTotal }`. Entra en `READ_TOOLS`.
- `jav_get_state` añade `fonts: [{ family, weights, italic }]` (solo las propias, sin `data`). `jav_get_nodes` y los deltas **nunca** devuelven `data` de fuentes.
- Guía nueva `jav_get_guidelines("typography")` (texto en Técnico · T9) y, en `workflow`, el punto «Elige fuentes con jav_list_fonts; máximo dos familias por diseño».

## Estados
| Estado | Qué se ve |
|---|---|
| Inspector · texto Inter (por defecto) | Disparador «Inter» + etiqueta «Google»; sin línea de estado; truncar oculto (ancho automático). |
| Inspector · Google cargando | «Cargando «Lobster»…» solo si tarda más de 300 ms; el canvas muestra la reserva. |
| Inspector · sin conexión | Línea `WifiOff` con el copy de A.3; el canvas pinta con la reserva; se reintenta al volver la red. |
| Inspector · familia desconocida | Etiqueta «Sistema» y aviso de A.3. |
| Inspector · propia quitada | Aviso en `text-danger`; el canvas pinta con la reserva. |
| Inspector · alto automático | Vertical deshabilitada con su motivo; «Truncar con …» visible. |
| Inspector · fijo + truncar | Vertical activa; «Líneas» con el valor; el canvas corta con «…». |
| Inspector · enlace inválido | Anillo de peligro y mensaje bajo el campo; nada se envía. |
| Inspector · 320 px | Todas las filas caben sin scroll horizontal; Segmented de iconos sin texto; los nombres largos de fuente se truncan con tooltip. |
| Selector · abierto | Búsqueda con foco, grupos, fila actual con check, vistas previas en su fuente. |
| Selector · buscando | Lista filtrada con el ranking de B; contador de Google actualizado («Google Fonts · 12»). |
| Selector · sin resultados | «Ninguna fuente coincide con «xyz».» |
| Selector · sin conexión | Nota bajo «Google Fonts»; filas en Inter salvo las que estén en caché. |
| Selector · documento sin propias | El grupo «Fuentes propias» no aparece; el pie «Subir fuente…» sí. |
| Subida · propuesta | Diálogo con familia/peso/cursiva propuestos y vista previa. |
| Subida · error | Mensaje por archivo; «Añadir» solo cuenta los válidos (deshabilitado si ninguno lo es). |
| Subida · límite | Mensaje global de 16 archivos / 24 MB. |
| Canvas · cargando fuente | Reserva → fuente real sin animación; el overlay se ajusta. |
| Capturas | Esperan a las fuentes (≤ 3 s). |
| Sin conexión con el servidor | Controles editables; el envío falla con `showError` como siempre. |
| Reduced motion | Popovers sin `pop-in`; nada más se anima. |

## Diseño visual y movimiento
- Tokens de jav-app-ui únicamente: `bg-panel`, `bg-panel-hi`, `bg-field`, `border-line`, `text-fg`, `text-muted`, `text-muted-hi`, `text-accent-soft`, `accent`, `danger`. Sin hex en componentes. La fuente de las vistas previas va en `style={{ fontFamily }}` (es un dato, no un token).
- Tipografía del chrome: 12 controles, 11.5 mono de valores, 11 metadatos/estado/errores, cabeceras de grupo 11 px 600. Vistas previas del selector a 13 px, del diálogo a 20 px (son contenido, no chrome).
- Alturas: campos y Segmented `h-7`, filas del selector `h-8`, botones de icono `size-6`, iconos 12–13.
- Primitivas: `Popover` (selector y diálogo: `role="dialog"`; menú de fuente propia: `menuitem`), `Segmented`, `ToggleGroup`, `SelectInput`, `Switch`, `Field`, `TextInput`, `NumberInput`, `Section`, `useDraft`. Ningún `<select>` nativo; el input de archivo es `sr-only` y se activa desde el botón.
- Movimiento (jav-motion, sin tokens nuevos): `animate-pop-in` con `origin-top-left` en el selector, el diálogo y el menú; hover de filas `transition-colors duration-150`; paso selector → diálogo sin animación de contenido (cambia el contenido del mismo popover); cambio de fuente en el canvas **instantáneo**. Todo con `motion-reduce:animate-none` / `motion-reduce:transition-none`.

## Técnico

### Núcleo (`src/core`, puro)
- `model/types.ts`: props de D1, `FontFormat`, `DocumentFont`, `JavDocument.fonts?`.
- `model/safe.ts`: `isSafeHref(v)` (D6); `isSafeFontFile(name)` (nombre de archivo saneado). `isSafeFont` no cambia.
- `model/schema.ts`: `propsShape` gana `fontStyle`, `textDecoration`, `textTransform`, `verticalAlign` (enums), `maxLines` (`z.number().int().min(1).max(20)`) y `href` (`isSafeHref`, mensaje «href inválido: usa https://, mailto:, tel:, #ancla o una ruta que empiece por /»). `FontSchema` (`.strict()`: family `isSafeFont` sin `$`, weight entero 1–1000, style, format, `data` base64 `^[A-Za-z0-9+/]+={0,2}$` con longitud ≤ ceil(4 MB/3)·4, `file?`). `FontsSchema` = registro `^f-[a-f0-9]{12}$` → `FontSchema` (claves reservadas rechazadas con `noReservedKeys`, máx. 16). `validateDocument`: valida `fonts`, total ≤ 24 MB, `(family, weight, style)` únicos y magic bytes de cada uno (`sniffFontHead` sobre los primeros 16 caracteres base64). `repairDocument`: fuente inválida → fuera (`dropped: "fuente f-…"`); prop nueva inválida → fuera, como cualquier otra.
- `model/fontInfo.ts` (nuevo):
  ```ts
  export const MAX_FONT_BYTES = 4 * 1024 * 1024, MAX_FONTS = 16, MAX_FONTS_TOTAL_BYTES = 24 * 1024 * 1024;
  export interface FontInfo { format: FontFormat; family?: string; weight?: number; italic?: boolean }
  export type FontSniffError = "invalid" | "collection";
  export function sniffFont(bytes: Uint8Array): FontInfo | FontSniffError; // nunca lanza
  export function sniffFontHead(base64: string): FontFormat | FontSniffError; // solo magic bytes
  export function decodeBase64(b64: string, maxBytes: number): Uint8Array | null; // decodificador propio, sin atob/Buffer
  export function encodeBase64(bytes: Uint8Array): string;
  export function familyFromFileName(name: string): { family: string; weight?: number; italic?: boolean }; // "AcmeSans-BoldItalic.woff2" → Acme Sans, 700, cursiva
  export const FONT_MIME: Record<FontFormat, string>; // font/ttf, font/otf, font/woff, font/woff2
  ```
- `model/fontsPatch.ts` (nuevo):
  ```ts
  export interface FontInput { family: string; weight: number; style: "normal" | "italic"; file: string; data: string }
  export interface FontsPatch { add?: FontInput[]; remove?: string[] }
  export interface FontsPatchResult { doc: JavDocument; ids: string[]; warnings: string[]; summary: string }
  export function applyFontsPatch(doc: JavDocument, patch: FontsPatch, idsFor: (input: FontInput) => string): FontsPatchResult; // clona; lanza JavValidationError
  export function fontUses(doc: JavDocument, family: string): string[]; // ids de textos (también overrides y $variables resueltas)
  ```
  (El hash se inyecta para que el núcleo no dependa de `crypto`.) Mensajes en el copy de C; `summary`: «Fuentes: Acme Sans (400, 700)» · «Quitada la fuente Acme Sans». Un `fonts` vacío borra la clave.
- `operations/documentDelta.ts`: `applyDelta` acepta `fonts` ausente u objeto en la raíz (si no, «documento incremental inválido»).
- `render/googleFonts.gen.ts` (generado) y `render/googleFonts.ts` (nuevo):
  ```ts
  export type FontCategory = "sans-serif" | "serif" | "display" | "handwriting" | "monospace";
  export interface GoogleFont { family: string; slug: string; category: FontCategory; weights: number[]; italic: boolean; variable: boolean; rank: number }
  export function googleFont(family: string): GoogleFont | undefined;          // exacto, sin distinguir mayúsculas
  export function googleFontBySlug(slug: string): GoogleFont | undefined;
  export function fontSlug(family: string): string;                            // "Noto Sans JP" → "noto-sans-jp"
  export function searchGoogleFonts(query: string, category?: FontCategory, limit?: number): GoogleFont[];
  export function css2Url(entries: { font: GoogleFont; weights?: number[]; italic?: boolean }[], opts?: { text?: string }): string;
  export function closestFamily(family: string): string | undefined;         // distancia ≤ 2
  export const GOOGLE_FONT_COUNT: number;
  ```
  El generador falla si dos slugs chocan.
- `render/typography.ts` (nuevo): `textSizing`, `textSizingPatch` (D2); `fontSource(doc, family): "default" | "document" | "google" | "system"`; `usedFonts(doc, rootIds?)` → `Map<family, { weights: Set<number>; italic: boolean }>` (resuelve `$var` con modos, recorre instancias expandidas); `availableWeights(doc, family)`; `WEIGHT_NAMES`.
- `render/style.ts`: en `type === "text"`: `fontStyle`, `textDecorationLine`, `textTransform`, alineación vertical (D3) y `overflow:hidden` con alto fijo y `maxLines`. `textClampStyle(node)` exportada. `safeFont` no cambia. `style.ts` **no** importa el catálogo (el chunk principal del editor no lo carga).

### Servidor (`src/server`)
- `storage/fontCache.ts` (nuevo) · `class GoogleFontCache { constructor(opts: { dir: string; offline: boolean; fetch?: typeof fetch; quotaBytes?: number; now?: () => number }) ; css(slug: string, preview: boolean): Promise<{ css: string } | { reason: "offline" | "not-found" | "error" }>; file(id: string): Promise<Buffer | null> }`.
  - Solo slugs del catálogo; sin eso, `not-found` sin tocar la red.
  - Peticiones solo a `https://fonts.googleapis.com/css2?…` (construida con `css2Url`) y a URL de woff2 que cumplan `^https://fonts\.gstatic\.com/[A-Za-z0-9/_.-]+\.woff2$`. `redirect: "error"`, tiempo máx. 8 s, User-Agent de Chrome actual (para recibir woff2), cuerpo CSS ≤ 512 KB, woff2 ≤ 4 MB (y `wOF2` por magic bytes).
  - Se **reconstruye** la hoja: de cada `@font-face` solo se toman `font-family` (debe ser la familia pedida), `font-style` (`normal|italic`), `font-weight` (`\d{1,4}( \d{1,4})?`), `font-stretch` (`\d{1,3}%`), `unicode-range` (`^U\+[0-9A-F?, U+-]+$`) y la URL de woff2; se emite con `font-display: swap` y `src: url(/api/fonts/google/files/<id>.woff2) format("woff2")`. Un bloque que no cuadra se descarta.
  - Disco: `<dir>/css/<slug>[.preview].css`, `<dir>/files/<id>.woff2` (`id` = 32 hex de SHA-256 de la URL de origen) y `<dir>/files/<id>.url` (origen para bajarlo bajo demanda). Carpetas 0700, archivos 0600, escritura atómica (tmp + rename), `O_NOFOLLOW`, como `attachments.ts`. La hoja se refresca si tiene más de 30 días y hay red (si falla, se sirve la vieja). Cuota 300 MB: al pasarla se borran los woff2 menos usados (por `atime`/`mtime`).
- `http/fonts.ts` (nuevo): `GET|HEAD /api/fonts/google/<slug>.css[?preview=1]` (`slug` `^[a-z0-9-]{1,64}$` sobre la ruta cruda) → `text/css; charset=utf-8`, `cache-control: no-cache`; error → 503/404 JSON `{ ok: false, reason }`. `GET|HEAD /api/fonts/google/files/<32hex>.woff2` → `font/woff2`, `cache-control: public, max-age=31536000, immutable`, `cross-origin-resource-policy: same-origin`, `x-content-type-options: nosniff`. Cualquier otro método → 404. Solo Host permitido (ya lo hace el router).
- `http/router.ts`: ruta `/api/fonts/`; `Deps.fonts: GoogleFontCache`. `http/static.ts`: **la CSP no cambia** (comentario con el porqué de D4); el MIME `.woff2` ya existe.
- `main.ts`: crea `GoogleFontCache({ dir: process.env.JAV_FONTS_CACHE_DIR ?? join(homedir(), ".jav-design", "fonts"), offline: process.env.JAV_FONTS_OFFLINE === "1" })` y la pasa al router.
- `api/rpc.ts`: `setFonts({ add?, remove?, agent })`: decodifica cada `data` con `Buffer`, `sniffFont`, comprueba la extensión de `file` contra el formato, los límites y la familia, calcula el id (`sha256`) y aplica `applyFontsPatch` dentro de `exclusive` → `store.commit(…, { summary })` → `{ ok, ids, warnings }`. `getState.fonts` (sin `data`). `listFonts({ query?, category?, limit? })`. `batch`: avisos de familia desconocida (E). `getNodes`/`searchNodes` no exponen `doc.fonts`.
- `editor/messages.ts`: `{ type: "fonts", add?, remove? }` → `rpc.setFonts({ …, agent: USER })`.
- `mcp.ts`: herramienta `jav_list_fonts`; descripción de `jav_batch_design` (E); `jav_export_react` añade a su respuesta la línea del `<link>` de Google si `fonts.googleHref`. **No** hay herramienta para `setFonts`. `assertNoRemoteUrls` no cambia (`href` permitido, D6). `core/agents/settings.ts`: `jav_list_fonts` en `READ_TOOLS`.
- `api/guidelines.ts`: `OPS_REFERENCE` (línea de E), tema `typography`:
  ```
  # Tipografía en Jav
  - Fuentes: cualquier familia de Google Fonts por su nombre exacto (fontFamily: "Playfair Display") o una propia del documento (jav_get_state → fonts). Búscalas con jav_list_fonts({query, category}). Máximo dos familias por diseño: una para títulos y otra para texto.
  - Pesos: usa los que tiene la familia (jav_list_fonts → weights); si no existe, el navegador lo simula y se ve peor.
  - Estilo: fontStyle "italic", textDecoration "underline" | "line-through", textTransform "uppercase" (etiquetas cortas con letterSpacing 0.5–1), "capitalize".
  - Tamaño del texto: títulos y etiquetas con width/height "hug" (ancho automático); párrafos con width "fill" o un número y height "hug" (alto automático); fijo solo si el diseño lo exige.
  - Truncado: maxLines 1–3 con un ancho fijo o fill (tarjetas, listas). verticalAlign "middle" centra el texto en un alto fijo.
  - Enlaces: href en textos o frames ("https://…", "mailto:…", "#seccion"); se exporta como <a>.
  - Verifica con jav_screenshot: si la fuente no carga (sin red), la captura usa la de reserva; dilo en tu informe en vez de cambiar de fuente.
  ```
- Seguridad (jav-security): sin URL de cliente hacia afuera (solo slugs del catálogo); hoja reconstruida desde campos con lista blanca; hosts fijos y `redirect: "error"`; topes de tamaño y tiempo; caché con permisos y sin seguir enlaces; ids de ruta con regex sobre la ruta cruda; fuentes propias por magic bytes, extensión coherente, límites y solo desde el WS del editor; nunca `data` de fuentes hacia los agentes; `href` con lista blanca de esquemas y `rel="noopener noreferrer"`; familia y nombres de archivo saneados antes de entrar en CSS (`"${family}"` con `isSafeFont`) y en comentarios (`commentSafe`). El carril de seguridad revisa T1, T2, T6, T8 y T7.
- Rendimiento: el catálogo solo lo cargan el servidor y el chunk diferido del selector; la lista va virtualizada; `usedFonts` se memoiza por documento; las fuentes propias se inyectan en una sola `<style>` que solo se regenera si cambia `doc.fonts` (identidad del registro); los deltas no reenvían fuentes que no cambian.

### Editor (`src/editor`)
- `services/fonts.ts` (nuevo, contrato para T11/T12):
  ```ts
  export type FontStatus = "ready" | "loading" | "offline" | "missing" | "unknown" | "default";
  export function useFontStatus(family: string | undefined): FontStatus;
  export function ensureGoogleFont(slug: string): void;            // fetch del CSS → <style data-jav-font="slug">
  export function ensurePreview(slug: string): Promise<boolean>;   // ?preview=1; true si se cargó
  export function syncDocumentFonts(doc: JavDocument): void;       // <style id="jav-doc-fonts"> con @font-face data: + Google usadas
  export function waitForFonts(root: HTMLElement, timeoutMs?: number): Promise<void>;
  ```
  Las hojas se traen con `fetch` (para conocer el estado), se insertan como `<style>` (html-to-image las lee) y se reintentan con `online` y cada 60 s. El catálogo se importa con `import()` (solo si el documento usa familias que no son Inter ni propias).
- `lib/fontFaces.ts` (nuevo, puro): `documentFontFaceCss(fonts)` y `googleSlugsToLoad(doc, isGoogle)`. Con pruebas.
- `features/canvas/DocumentFonts.tsx` (nuevo): componente sin UI que llama a `syncDocumentFonts` al cambiar `doc`. Lo monta `Canvas.tsx`.
- `features/canvas/NodeView.tsx`: texto con `<span style={textClampStyle}>` si hay `maxLines` (no al editar); `data-jav-href` si hay `href` (nunca `<a>`).
- `services/screenshot.ts`: `await waitForFonts(root, 3000)` antes de `toPng` (las tres capturas).
- `services/net.ts`: `addFonts(inputs: FontInput[])` y `removeFonts(ids: string[])` → mensaje `fonts`; devuelven la promesa del resultado (`ids`, `warnings`) como `setVariables`.
- `features/inspector/TextSection.tsx`, `textSectionModel.ts` (puro: `weightOptions`, `toggleDecoration`, `fitLines`, `hrefError`, `statusLine`), `LinkField.tsx`; `Inspector.tsx` monta `TextSection` y `LinkField` en Apariencia del frame.
- `features/inspector/FontPicker.tsx`, `FontUploadDialog.tsx`, `fontPickerModel.ts` (puro: `buildFontList(doc, catalog, query, origin, category)` → grupos con filas; `rankMatch`; `windowRows(scrollTop, rowH, viewH, total, overscan)`; `proposeUpload(fileName, info)`; `uploadError(...)` con el copy de C). Contrato T11 ↔ T12:
  ```tsx
  <FontPicker value={node.fontFamily /* string | undefined, puede ser $var */} weight={resolvedWeight} onChange={(family: string, weight?: number) => void} />
  ```

## Tareas
Los roles de constructor son `ux`, `ui` y `motion`; el trabajo de núcleo y servidor lo hace `ui` (jav-ui-engineer). `core/*`, `server/*`, `services/net.ts`, `services/fonts.ts`, `Canvas.tsx` e `Inspector.tsx` tienen una sola tarea dueña cada uno.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ui | Modelo: props de D1, `DocumentFont`/`fonts`, `isSafeHref`, esquemas (props, `FontsSchema`), `validateDocument`/`repairDocument` con fuentes; un documento antiguo valida y no cambia | `src/core/model/types.ts`, `src/core/model/safe.ts`, `src/core/model/schema.ts`, `tests/core/model/schema.test.ts`, `tests/core/model/safe.test.ts` | — |
| T2 | ui | `fontInfo.ts`: magic bytes, `name`/`OS/2`, base64 propio, nombre de archivo → familia/peso; parser robusto | `src/core/model/fontInfo.ts` (nuevo), `tests/core/model/fontInfo.test.ts` (nuevo), `tests/fixtures/fonts/` (nuevo: TTF/OTF mínimos generados en la prueba o copiados de OFL) | — |
| T3 | ui | Catálogo de Google: generador, `googleFonts.gen.ts`, `googleFonts.ts` (búsqueda, slug, `css2Url`, `closestFamily`) | `scripts/gen-google-fonts.ts` (nuevo), `src/core/render/googleFonts.gen.ts` (nuevo), `src/core/render/googleFonts.ts` (nuevo), `tests/core/render/googleFonts.test.ts` (nuevo) | — |
| T4 | ui | Render: CSS de las props nuevas, `textClampStyle`, `typography.ts` (`textSizing`, `textSizingPatch`, `fontSource`, `usedFonts`, `availableWeights`) | `src/core/render/style.ts`, `src/core/render/typography.ts` (nuevo), `tests/core/render/style.test.ts`, `tests/core/render/typography.test.ts` (nuevo) | T1, T3 |
| T5 | ui | `applyFontsPatch`, `fontUses`; raíz `fonts` en deltas | `src/core/model/fontsPatch.ts` (nuevo), `src/core/operations/documentDelta.ts`, `tests/core/model/fontsPatch.test.ts` (nuevo), `tests/core/operations/documentDelta.test.ts` | T1, T2 |
| T6 | security | Proxy y caché de Google Fonts, rutas `/api/fonts/…`, composición en `main.ts`; CSP sin cambios con comentario | `src/server/storage/fontCache.ts` (nuevo), `src/server/http/fonts.ts` (nuevo), `src/server/http/router.ts`, `src/server/http/static.ts`, `src/server/main.ts`, `tests/server/storage/fontCache.test.ts` (nuevo), `tests/server/http/fonts.test.ts` (nuevo) | T3 |
| T7 | ui | Exportación: `<link>` y `@font-face` en HTML, `<a href>`, `<span>` de recorte, alineación vertical; React: tokens `--font-*`, `@font-face`, `fonts.googleHref`, clases Tailwind de D7. Compilar con Vite + Tailwind v4 y comparar con `jav_screenshot` | `src/core/export/exportHtml.ts`, `src/core/export/exportReact.ts`, `tests/core/export/export.test.ts` | T4, T5 |
| T8 | ui | Servidor: `setFonts`, `getState.fonts`, `listFonts`, avisos de familia en `batch`, mensaje WS `fonts` | `src/server/api/rpc.ts`, `src/server/editor/messages.ts`, `tests/server/api/rpc.test.ts` | T4, T5 |
| T10 | ui | Canvas y carga de fuentes: `services/fonts.ts`, `lib/fontFaces.ts`, `DocumentFonts.tsx`, montaje en `Canvas.tsx`, `NodeView` (span de recorte, `data-jav-href`), espera de fuentes en capturas | `src/editor/services/fonts.ts` (nuevo), `src/editor/lib/fontFaces.ts` (nuevo), `src/editor/features/canvas/DocumentFonts.tsx` (nuevo), `src/editor/features/canvas/Canvas.tsx`, `src/editor/features/canvas/NodeView.tsx`, `src/editor/services/screenshot.ts`, `tests/editor/lib/fontFaces.test.ts` (nuevo) | T4, T6 (contrato de rutas) |
| T11 | ux | Inspector: `TextSection` (A.1–A.10), `LinkField` (texto y frame), modelo puro, montaje en `Inspector.tsx` | `src/editor/features/inspector/TextSection.tsx` (nuevo), `src/editor/features/inspector/LinkField.tsx` (nuevo), `src/editor/features/inspector/textSectionModel.ts` (nuevo), `src/editor/features/inspector/Inspector.tsx`, `tests/editor/features/inspector/textSectionModel.test.ts` (nuevo) | T4; contratos de T10 y T12 |
| T12 | ux | Selector y subida: `FontPicker` (combobox, grupos, virtualización, vistas previas, teclado), `FontUploadDialog`, modelo puro, `addFonts`/`removeFonts` | `src/editor/features/inspector/FontPicker.tsx` (nuevo), `src/editor/features/inspector/FontUploadDialog.tsx` (nuevo), `src/editor/features/inspector/fontPickerModel.ts` (nuevo), `src/editor/services/net.ts`, `tests/editor/features/inspector/fontPickerModel.test.ts` (nuevo) | T2, T3, T5; contrato de T10 |
| T9 | ux | Agentes: `jav_list_fonts`, descripciones MCP, `READ_TOOLS`, `OPS_REFERENCE`, guía `typography` y punto en `workflow`; skill pública; AGENTS.md (comando del generador, convención de fuentes, `JAV_FONTS_*`) | `src/server/mcp.ts`, `src/server/api/guidelines.ts`, `src/core/agents/settings.ts`, `skills/jav-design/SKILL.md`, `AGENTS.md`, `tests/core/agents/settings.test.ts` | T8 |
| T13 | motion | Revisar movimiento: pop-in del selector/diálogo/menú, hover de filas, nada animado al cambiar de fuente, reduced motion | (solo clases) `TextSection.tsx`, `LinkField.tsx`, `FontPicker.tsx`, `FontUploadDialog.tsx` | T11, T12 |
| T14 | ui | Estados de ui-shots con comprobaciones (abajo), servidor de capturas con `JAV_FONTS_OFFLINE=1` y caché sembrada; actualizar las líneas de estados de jav-app-ui y el patrón «Selector de fuente» en jav-app-ux | `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md` | T7, T8, T10, T11, T12 |

**Fase A en paralelo: T1, T2, T3 · Fase B en paralelo: T4, T5, T6 · Fase C en paralelo: T7, T8, T10, T11, T12 · Fase D en paralelo: T9, T13, T14.**

(T11 y T12 comparten solo el contrato `<FontPicker>`, y los dos usan el contrato de `services/fonts.ts` de T10: en la fase C compilan juntos. T6 solo necesita el catálogo de T3, no los tipos de T1. T9 va en la fase D porque describe lo que T8 ya implementó.)

### Pruebas (en `tests/`, `node:test`)
- `core/model/schema.test.ts` (T1): un documento sin las props nuevas valida, y `repairDocument` no cambia nada (igualdad profunda); cada prop nueva válida e inválida (`maxLines` 0/21/1.5, `textDecoration: "blink"`); `href`: válidos (https, mailto, tel, #ancla, /ruta) e inválidos (`javascript:alert(1)`, `JaVaScRiPt:`, `data:text/html,…`, `//evil.com`, con comillas, > 2.000); `fonts`: clave `__proto__` rechazada, id inválido, base64 inválido, magic bytes PNG → error, 17 archivos, total > 24 MB, `(family, weight, style)` repetido; `repairDocument` descarta solo la fuente mala.
- `core/model/fontInfo.test.ts` (T2): las cuatro firmas; `ttcf` → `"collection"`; PNG/vacío/truncado → `"invalid"`; un TTF mínimo construido en la prueba con tablas `name` (nameID 1 y 16) y `OS/2` (peso 700, cursiva) → `{ format: "ttf", family, weight: 700, italic: true }`; offsets fuera del buffer y 10.000 tablas → `"invalid"` sin lanzar; ida y vuelta base64; `decodeBase64` respeta `maxBytes`; `familyFromFileName("AcmeSans-BoldItalic.woff2")`.
- `core/render/googleFonts.test.ts` (T3): `googleFont("roboto")` sin distinguir mayúsculas; slugs únicos; `searchGoogleFonts("play")` pone las de prefijo primero; filtro por categoría; `css2Url` con pesos, italic y `text` bien codificados (`+` para espacios, `;` ordenados); `closestFamily("Robotto") === "Roboto"`.
- `core/render/style.test.ts` y `typography.test.ts` (T4): CSS de cada prop; vertical solo con alto fijo o fill; `textClampStyle` null sin `maxLines`; `overflow:hidden` con alto fijo + `maxLines`; `textSizing` en los tres modos y casos raros (`hug` × número → fijo); `textSizingPatch` desde cada modo hacia los demás (conserva `fill`); `usedFonts` recorre instancias y `$variables`; `availableWeights` de Google, propia y sistema.
- `core/model/fontsPatch.test.ts` (T5): añadir dos pesos de una familia en un parche; duplicado → error con copy; límites; quitar una usada → aviso con el número de textos; quitar la última → la clave `fonts` desaparece; la entrada no se muta. `documentDelta.test.ts`: añadir una fuente produce un cambio de raíz solo en `fonts.<id>` (no reenvía las demás); ida y vuelta.
- `server/storage/fontCache.test.ts` (T6, con `fetch` falso y carpeta temporal): slug fuera del catálogo → `not-found` sin llamar a `fetch`; hoja reconstruida (descarta `@import`, `url(` de otro host, `font-family` ajena, propiedades fuera de lista blanca); URL reescritas a `/api/fonts/google/files/<id>.woff2`; woff2 > 4 MB o sin `wOF2` → error y nada en disco; offline sin caché → `offline`; offline con caché → sirve; hoja vieja (> 30 días) con red caída → sirve la vieja; `redirect: "error"` pasado a `fetch`; permisos 0600; un enlace simbólico en la caché no se sigue; la cuota borra lo menos usado. `server/http/fonts.test.ts`: cabeceras exactas, 404 con `..`, `%2e%2e` y slugs con mayúsculas, `HEAD` sin cuerpo, `POST` → 404.
- `core/export/export.test.ts` (T7): **criterio «hecho cuando»**: documento con un texto en «Playfair Display» 700 cursiva subrayado en mayúsculas, otro con una fuente propia, un frame con `href` y un texto con `maxLines: 2` y `verticalAlign: "middle"` → `exportHtml` contiene el `<link>` de `css2` con `Playfair+Display:ital,wght@1,700`, un `@font-face` con `data:font/woff2;base64,`, `<a href="https://…" target="_blank" rel="noopener noreferrer"`, el `<span>` con `-webkit-line-clamp:2` y `justify-content:center`; `themeCss` contiene `--font-playfair-display:` y el `@font-face`; el TSX lleva `font-playfair-display italic underline uppercase`, `line-clamp-2` y `<a`; `fonts.googleHref` correcto; un enlace anidado se omite con su comentario; familia del sistema → token sin `<link>`; el slug `bold` → `bold-font`.
- `server/api/rpc.test.ts` (T8): `setFonts` con un woff2 real (Inter de `node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2`) → id `f-…`, `getState.fonts` sin `data`; `.ttf` con bytes woff2 → «La extensión no coincide…»; PNG → «no es una fuente válida»; un `undo` revierte el commit; `batch` con `fontFamily: "Robotto"` → aviso con sugerencia; `getNodes` no devuelve `fonts`.
- `core/agents/settings.test.ts` (T9): `jav_list_fonts` en `READ_TOOLS` (y por tanto en crítico y plan).
- `editor/lib/fontFaces.test.ts` (T10): CSS de `@font-face` por fuente propia (comillas solo alrededor de familias validadas); qué slugs de Google se cargan (sin Inter, sin propias, sin las del sistema).
- `editor/features/inspector/textSectionModel.test.ts` (T11): opciones de peso (disponibles + actual «sintética»); subrayado ↔ tachado excluyentes; `fitLines`; `hrefError` con el copy; línea de estado por cada `FontStatus`.
- `editor/features/inspector/fontPickerModel.test.ts` (T12): grupos y orden; filtro por origen y categoría; ranking; `windowRows` en los bordes; `proposeUpload` desde `sniffFont` y desde el nombre; cada error de C con su copy.

### Estados de `scripts/ui-shots.ts` (T14)
El servidor de capturas arranca con `JAV_FONTS_OFFLINE=1` y `JAV_FONTS_CACHE_DIR=<tmp>`. La caché se siembra antes de arrancar con la hoja `css/roboto.css` (reconstruida, apuntando a `files/<id>.woff2`) y `css/roboto.preview.css`, y con el archivo copiado del Inter latin de `node_modules`: «Roboto» queda «descargada» de forma determinista y cualquier otra de Google, «sin conexión». Cada estado siembra por RPC un frame con textos y lo borra al salir, y comprueba con `expect`:
- `inspector-text`: texto seleccionado → existen «Fuente: Inter», «Peso de la fuente», «Estilo del texto», «Mayúsculas y minúsculas», «Alineación vertical» (deshabilitada), «Tamaño del texto» con «Ancho automático» marcado y «Enlace»; «Truncar con …» no existe.
- `inspector-text-narrow`: el mismo a 320 px → `scrollWidth <= clientWidth` en el panel y en la página.
- `font-picker`: abrir el selector → `role="dialog"` «Elegir fuente», foco en «Buscar fuentes», grupo «Google Fonts · N» con N > 1.000, la fila actual con `aria-selected="true"`.
- `font-picker-search`: escribir «robo» → la primera opción de Google es «Roboto»; su nombre se pinta con `font-family` que contiene «Roboto» (vista previa en caché).
- `font-picker-empty`: «zzzz» → «Ninguna fuente coincide con «zzzz».»
- `font-google-applied` (criterio «hecho cuando»): Enter sobre «Roboto» → `getComputedStyle(texto).fontFamily` empieza por `"Roboto"`, `document.fonts.check('16px Roboto')` es `true`, existe `<style data-jav-font="roboto">` y no hay ninguna petición a `googleapis.com`/`gstatic.com` (registro de red de CDP).
- `font-offline`: aplicar «Lobster» por RPC → línea de estado con «Sin conexión: «Lobster»…» y nota de sin conexión en el selector.
- `font-unknown`: `fontFamily: "Helvetica Neue"` → etiqueta «Sistema» y aviso.
- `font-upload`: subir el woff2 de Inter como `AcmeSans-Bold.woff2` (un `File` creado en la página con los bytes en base64) → diálogo «Nueva fuente» con «Acme Sans» y «700 · Negrita»; «Añadir fuente» → grupo «Fuentes propias» con «Acme Sans»; `getState.fonts` la incluye.
- `font-upload-error`: un PNG llamado `falsa.ttf` → «El archivo no es una fuente válida (TTF, OTF, WOFF o WOFF2).» y «Añadir fuente» deshabilitado.
- `text-style`: cursiva + subrayado + MAYÚSCULAS desde el Inspector → `fontStyle` `italic`, `textDecorationLine` `underline` y `textTransform` `uppercase` en el estilo calculado; los toggles con `aria-pressed="true"`; al activar «Tachado», «Subrayado» pasa a `false`.
- `text-sizing`: «Alto automático» → el nodo tiene `width` numérico y sin `height`; con un texto largo, `offsetHeight` crece. «Fijo» → los dos numéricos.
- `text-truncate`: fijo de 240×48 con texto largo, «Truncar con …» y 2 líneas → hay un `span` con `-webkit-line-clamp: 2` y `scrollHeight > clientHeight`; captura del texto.
- `text-vertical-middle`: fijo 240×120, «Centro» → el centro del `span`/texto queda a ±1 px del centro del nodo.
- `text-link`: `href` inválido `javascript:alert(1)` → mensaje de error y el documento no cambia; `https://jav.design` → «Quitar enlace» visible, el nodo del canvas tiene `data-jav-href` y en el canvas no hay ningún `a[href]`.
- `font-screenshot`: `jav_screenshot` (RPC `screenshot`) de un frame con Roboto → la imagen se genera sin errores de JS y el estilo incrustado del clon contiene `/api/fonts/google/files/`.

## Criterios de aceptación
- [ ] Documentos existentes abren igual: sin `dropped` en los de `documents/` copiados y sin claves nuevas si no se toca nada (`schema.test.ts`).
- [ ] **Hecho cuando:** desde el Inspector se elige «Roboto» buscando «robo», el canvas la pinta, `jav_screenshot` la incluye y el navegador no habla con Google (estado `font-google-applied`); sin red y sin caché, el texto se ve con la reserva y el Inspector lo explica (`font-offline`).
- [ ] Fuentes propias TTF/OTF/WOFF/WOFF2 suben validadas por magic bytes, con límites y errores con el copy de C; viajan en el `.jav`; quitarlas avisa y se deshace con ⌘Z.
- [ ] Cursiva, subrayado, tachado, mayúsculas, alineación vertical, enlace, modo de tamaño y truncado se ven igual en el canvas, en `exportHtml` y en `exportReact` compilado con Vite + Tailwind v4 (comparación manual documentada en el informe de T7). Pruebas `export.test.ts`.
- [ ] La CSP del editor no cambia; el proxy solo pide familias del catálogo a los dos hosts fijos (`fontCache.test.ts`).
- [ ] Selector accesible: combobox + listbox con teclado completo, grupos con nombre, estados vacío/sin conexión; Inspector sin desbordar a 320 px. Capturas `inspector-text*`, `font-*`, `text-*` sin errores de JS.
- [ ] MCP: `jav_batch_design` acepta las props nuevas y avisa de familias desconocidas; `jav_list_fonts` existe y es de solo lectura; `jav_get_guidelines("typography")`; `npx tsx scripts/smoke-mcp.ts` sigue pasando.
- [ ] `npm run typecheck && npm test` limpios (incluye `architecture.test.ts`: los módulos nuevos de `core` no importan nada fuera de `core`; `style.ts` no importa el catálogo).
- [ ] Revisión de seguridad aprobada (proxy, caché, subida de fuentes, `href`).
- [ ] Skills, AGENTS.md y la tabla de comandos actualizados en el mismo cambio (T9, T14).

## Preguntas abiertas
Ninguna bloquea. Decisiones que se pueden revertir con poco coste:
1. **Proxy local en vez de abrir la CSP a Google** (D4). Si se prefiere no tener red en el servidor, la alternativa es `style-src`/`font-src` con `https://fonts.googleapis.com https://fonts.gstatic.com`, pero se pierden las capturas con la fuente y el uso sin red.
2. **Fuentes propias dentro del `.jav`** (D5) y no en una carpeta aparte: el documento pesa más (hasta 24 MB de fuentes), pero es portable y se deshace en un solo commit. Si molesta el tamaño, otra spec puede pasar a un almacén por hash con `font:<id>`.
3. **Los agentes no suben fuentes** (D5). Se puede abrir más adelante con una herramienta que solo acepte archivos de `~/.jav-design/fonts-inbox`.
4. **Modo de tamaño derivado de `width`/`height`** (D2), sin prop `textResize`.
5. **Cursiva incluida** aunque el pedido no la nombra (D1).
6. **`href` remoto permitido a agentes en sandbox** (D6), porque el canvas nunca lo carga ni navega.
7. **Endpoint de metadatos de Google y sintaxis de `css2`, de `--font-*` y de `line-clamp` en Tailwind v4**: comprobarlos con `ctx7`/la documentación al implementar T3 y T7.
8. Número T9 fuera de orden en la tabla: va en la fase D porque depende de T8 (se mantuvo la numeración por áreas).
