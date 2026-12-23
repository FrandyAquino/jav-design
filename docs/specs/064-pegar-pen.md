# 064 · Pegar desde Pen

Pedido: pegar con ⌘V en Jav un frame copiado en Pen (pen.dev) y que se vea igual que en Pen, al píxel hasta donde lo permite otro motor de render.

Fuente de verdad del formato: especificación oficial `.pen` 2.26 (copia local fuera de git en `.factory/pen/schema-2.26.ts` y `.factory/pen/the-pen-format.txt`). No se copia texto ni código de ella. Los tipos propios que producen los lectores están en `src/core/pen/penTypes.ts`; la forma de los nodos se lee campo a campo, no se tipa.

Estado de partida (commit `daeeac6`): `core/pen/penClipboard.ts` lee el `<span data-pen-node-clipboard="BASE64">`, y `core/pen/penConvert.ts` convertía todo en un solo archivo. El pegado reutiliza el flujo de Figma (`state/importFig.ts · pasteFigma` con `PasteSource`), que hace un lote, ids nuevos, selección y avisos. Con esta spec la conversión queda repartida en módulos, cubre la tabla de abajo y corre en un worker; las imágenes se cargan después del pegado desde una carpeta que elige la persona.

## Hechos del portapapeles

| Hecho | Cómo se sabe |
|---|---|
| `text/html` con `<span data-pen-node-clipboard="…">`: base64 de un JSON `{ source, localData, remoteData: { nodes } }`. | Copia real |
| `remoteData.nodes` son las raíces copiadas, con las instancias ya expandidas (ids con `/`). `localData` es una lista de ids. Algunas versiones incluyen `remoteData.variables`. Los temas son opcionales. | Copia real |
| Las imágenes son `url` relativas al `.pen` o `file://` de la máquina de quien copió. Los bytes no viajan. | Copia real y especificación |
| Tipos vistos en el caso real: frame, rectangle, text, icon (solo lucide), path, ellipse, group. | Copia real |

## Objetivo

1. Al pulsar ⌘V con capas de Pen, se crean en la página activa en **un** lote y **un** `insert` que se deshace con un solo ⌘Z.
2. Lo que se pega se ve como en Pen: posiciones, tamaños, auto layout, pinturas, bordes, sombras, textos e iconos. Lo que no se puede traducir genera un aviso agrupado y nunca un error.
3. Imágenes: si la persona elige la carpeta del `.pen`, se ven las imágenes de verdad. Si no la elige, quedan marcadores grises.

Se conserva la marca de componente de los frames con `reusable: true`. Las instancias expandidas no incluyen necesariamente el vínculo con su definición. No se ejecuta código de Pen ni se añade una herramienta MCP.

## Decisiones

- **D1 · Módulos con contrato.** `penConvert.ts` es un orquestador fino: recorre el árbol, aplica los topes, elige el tipo y fusiona lo que le devuelven los módulos. Cada módulo es puro, lee el nodo crudo con los lectores de `penShared.ts`, devuelve props de Jav y nunca escribe en el nodo de salida ni recorre hijos. Imita la estructura de `core/figma/fig*.ts`.
- **D2 · Dato hostil.** Nada se lee con `as`. Se usan `isObj`/`num`/`str`, y si la propiedad puede ser `$variable`, `penNum`/`penStr`/`penBool`/`penColor`/`penValue`. `num` acota todo número a ±1e7 (`PEN_MAX_ABS`) antes de redondear, así un 1e308 no llega a `Infinity`. Los topes son 64 niveles y 10.000 capas de entrada y de salida (`PEN_CONVERT_LIMITS`), texto de 20 000 caracteres, cadenas de tamaño de 64 caracteres, tamaños y espaciados ≤ 100 000, trazo ≤ 1000 px, sombra con desenfoque ≤ 1000 px y desplazamiento ±10 000 (`PEN_STROKE_LIMITS`), desenfoques ≤ 250, `letterSpacing` ±1000, y en las variables 4000 entradas, 64 valores, 32 ejes y alias de profundidad 8 (`PEN_VAR_LIMITS`). Lo que el servidor rechazaría se omite o se sustituye **antes** con aviso, para que una sola capa no tumbe el pegado entero: trazados con coordenadas fuera de ±100 000 (`MAX_COORD`) y nombres de icono que no pasan `isSafeIdent`. No se aplican expresiones regulares con backtracking a texto grande, y los colores pasan por `isSafeColor`.
- **D3 · Variables.** `PenCtx.vars` es opcional (`readPenVariables(doc.variables, doc.themes)`). Se usa la tabla de `remoteData` cuando existe. La conversión resuelve cada referencia localmente. El texto literal que empieza por un dólar se conserva si no coincide con una variable declarada. Con tabla, gana la **última** entrada cuyo tema se cumple. Los modos activos son los predeterminados (el primer valor de cada eje) combinados con el `theme` del nodo y de sus antepasados (`withTheme`).
- **D4 · Orden de capas.** Pen pinta en orden de documento, con el último arriba. En Jav el índice 0 es el de arriba, así que la lista se invierte. Para escribir varias capas se usan `compactFill`/`compactStrokes`/`compactShadows` y sus `MAX_*`.
- **D5 · Transformación.** Pen gira en sentido antihorario alrededor de la esquina superior izquierda. Jav gira en sentido horario alrededor del centro de la caja sin girar. `penTransform` convierte el ángulo y recoloca x/y teniendo en cuenta también los reflejos cuando la caja es numérica: tamaños fijos, texto `fixed-width-height` y frames que abrazan a hijos de tamaño numérico (`penHugMeasure` los mide; el frame sigue siendo `hug`). Si el tamaño depende de un texto automático, se avisa «posición aproximada». En un hijo de auto layout (no absoluto) Jav ignora x/y: no se escriben y se avisa, porque el giro queda centrado en su hueco.
- **D6 · Sin red.** Las `url` de imágenes nunca se piden. Solo se emparejan con los archivos que la persona eligió.
- **D7 · Worker.** La conversión corre en el worker de Figma (`services/figWorker.ts` + `figClient.ts`, `kind: "pen-paste"`): un worker por trabajo, sin store, socket ni red, y se mata a los 60 s. El trabajo puro está en `services/penPaste.ts · runPenPasteJob` (lee el HTML, convierte, lista las `url` de imágenes y comprueba que el `insert` cabe en 24 MB). El hilo principal solo lee el `text/html` del evento y lo envía. La familia de cada texto se busca en el catálogo una vez por pegado (`PenCtx.memo`).
- **D8 · Imágenes en un segundo lote.** Los bytes no viajan y la carpeta se elige después de pegar, así que las imágenes entran en otro lote, «Imágenes de Pen»: deshacer las imágenes es un ⌘Z y deshacer el pegado, otro. El árbol se reconvierte con las imágenes (la conversión es determinista) y solo se actualizan las capas que siguen como se pegaron.

## Tabla Pen → Jav

Estado: **fiel**, **aprox.** (aproximado, con aviso si se nota) o **no** (no soportado, con aviso). `PEN-TODO(<módulo>)` marca en el código lo que falta.

| Pen | Jav | Estado | Módulo |
|---|---|---|---|
| `frame` (layout por defecto horizontal) / `variants` | `frame` | fiel | penLayout |
| `layout` none/horizontal/vertical, `gap`, `padding` (1/2/4), `justifyContent`, `alignItems` | `layout`, `gap`, `padding`, `justify`, `align` | fiel | penLayout |
| `width`/`height` número · `fill_container` en flujo | número · `fill` | fiel | penLayout |
| `fill_container(N)` fuera de flujo o absoluto | `N` | fiel | penLayout |
| `fit_content`, `fit_content(N)` | `hug`; el respaldo si ningún hijo cuenta; suma calculada si algún hijo llena | fiel (aprox. si un hijo que llena tiene hermanos de tamaño desconocido) | penLayout |
| `x`/`y` (solo en nodos libres) · `layoutPosition: absolute` | `x`/`y` · `absolute` | fiel | penLayout |
| `clip` | `clip: true` | fiel | penLayout |
| `group` | `group` | fiel | penConvert |
| efectos de `group` | se pierden (un grupo de Jav no pinta) | no (aviso) | penConvert |
| `rectangle` + `cornerRadius` (1/4) | `rect` + `radius` | fiel | penGeometry |
| `ellipse` | `ellipse` | fiel | penGeometry |
| `ellipse` con `innerRadius`/`startAngle`/`sweepAngle` | `path` exacto en caja 100 × 100 | fiel | penGeometry |
| `polygon` (`polygonCount`, `cornerRadius`) | `polygon` regular con el vértice arriba | fiel (por confirmar contra Pen) | penGeometry |
| `path` `geometry`, `fillRule`, `viewBox` | `path` con el `viewBox` dado o la caja ajustada | fiel | penGeometry |
| `strokeLinecap`/`strokeLinejoin` | `strokeCap`/`strokeJoin` | fiel | penGeometry |
| `icon` lucide · Material Outlined · phosphor (+ `effect`) | `icon` + `iconSet` (+ sombras y desenfoques) | fiel | penGeometry/penConvert |
| `icon` feather · Material Rounded/Sharp · `weight` | lucide / Outlined 400 | aprox. | penGeometry |
| `rotation` | `rotation` = −θ con x/y recolocados (D5) | fiel con caja conocida; aprox. en auto layout o tamaño automático | penGeometry/penConvert |
| `flipX`/`flipY` | `flipX`/`flipY` | fiel | penGeometry |
| `opacity`, `enabled` | `opacity`, `visible` | fiel | penConvert |
| `theme` del nodo | modos para resolver variables | fiel | penShared |
| Relleno color / lista, `opacity`/`blendMode` por capa | `fill` (lista invertida) | fiel (linearBurn/linearDodge aprox.) | penPaints |
| Degradado lineal `rotation`, `center`, `size.height` | `linear` con ángulo y paradas para la caja resuelta | fiel (aprox. con giro no recto en caja automática) | penPaints |
| Degradado radial `center`/`size` | `center`, `size`/2 | fiel (giro no recto de una elipse: aprox.) | penPaints |
| Degradado angular | `angular` con `from` horario | fiel (se ignora `size`) | penPaints |
| Imagen `url`, `mode` | marcador gris; con carpeta, capa `image` + `fit` | fiel | penPaints |
| Imagen con `transform` (recorte) en un `rectangle` | nodo `image` + `crop` | fiel (contain con otra proporción: aprox.) | penPaints/penGeometry |
| `mesh_gradient` | color medio | aprox. | penPaints |
| `shader` | un fondo sencillo admite `<id>.background.png` sin hijos. El resto se omite con aviso | aprox. | penStaticAsset |
| `stroke` con varios rellenos | un borde por relleno, mismo grosor | fiel (degradado o imagen: color plano, aprox.) | penStroke |
| `strokeWidth` uniforme o por lado (los lados que faltan valen 0) | `Stroke` con `sides`, uno por ancho | fiel | penStroke |
| `strokeAlignment` inner/center/outer (ausente = center) | inside/center/outside | fiel (trazados y polígonos: siempre centrado, aprox.) | penStroke |
| `strokeDash` | `style: dashed` (3w 2w) o `dotted` | aprox. | penStroke |
| Sombra inner/outer, `offset`, `blur`, `color` | `shadow` (`inset`) | fiel | penStroke |
| `blendMode` de la sombra | se pinta normal | no (aviso) | penStroke |
| `blur`, `background_blur` | `blur`, `backdropBlur` (≤ 250) | fiel | penStroke |
| `text` `content` (texto o tramos) | `text` (≤ 20 000; los tramos se unen) | fiel (tramos: aprox.) | penText |
| `fontFamily` | catálogo de Google (`figFont`) o Inter con aviso | fiel/aprox. | penText |
| `fontSize`, `fontWeight` (número/nombre), `fontStyle`, `letterSpacing` (px) | igual | fiel | penText |
| `lineHeight` · sin `lineHeight` | igual (multiplicador) · el interlineado propio de la fuente (tabla medida, 1,2 de respaldo) | fiel (por confirmar contra Pen) | penText |
| relleno del texto | color de la capa de arriba; sin capa que pinte, transparente; degradado, color medio con aviso | fiel / aprox. | penText |
| `textAlign` left/center/right · `justify` | igual · left | fiel · aprox. | penText |
| `textAlignVertical` | `verticalAlign` | fiel | penText |
| `underline`/`strikethrough` | `textDecoration` (los dos: subrayado) | fiel / aprox. | penText |
| `textGrowth` auto/fixed-width/fixed-width-height | `hug`×`hug` / ancho×`hug` / ancho×alto | fiel | penText |
| `href` | `href` si es seguro | fiel | penText |
| Trazo y efectos del texto | se omiten | no (aviso) | penText |
| `note` | frame `note: true` con su texto | fiel | penText |
| `script` con id simple y dimensiones | rectángulo con el PNG de la capa (`<id>.png`) o marcador si falta | aprox. | penStaticAsset |
| `ref`, `browser` | se omiten con aviso | no | penConvert |

## Imágenes

- **Entrada.** Si el pegado trae rellenos `image`, el aviso ofrece «Elegir carpeta de imágenes» (`state/importPen.ts`). La carpeta se elige con `showDirectoryPicker()` en modo lectura y, si no existe (Firefox, Safari), con un `<input type=file webkitdirectory>` oculto (`penDirFromFiles` lo convierte en el mismo `PenDirHandle`). Una guarda impide abrir dos selectores con un doble clic. La carpeta la elige la persona y Jav nunca lee rutas por su cuenta.
- **Emparejar.** Se compara por **nombre de archivo**: el último segmento de la `url` de Pen, sin `?`/`#`, decodificado y comparado sin distinguir mayúsculas (`penImageName`). Se busca en la carpeta y en sus subcarpetas, en anchura, hasta 4 niveles y 2000 entradas (`PEN_FOLDER_LIMITS`). Con varios archivos del mismo nombre gana el cuya ruta comparte más carpetas finales con la `url` (`./images/a.png` prefiere `images/a.png`) y, a igualdad, el menos profundo. Solo se lee el ganador.
- **Comprobar.** Cada archivo se acepta solo si mide 32 MB o menos sin leerlo. Después se lee y `prepareImage` (`sniffImage`) decide el tipo por los bytes, nunca por la extensión (PNG, JPEG, WebP, GIF; nunca SVG). Las de más de 3 MB se recomprimen o se rechazan. Se pasan a `data:` con un tope total de 16 M caracteres, y cada uso descuenta de `PenImages.budget`.
- **Aplicar.** El worker reconvierte con las imágenes y `planPenImageUpdates` compara el árbol pegado (con sus ids) con el nuevo: un `update` por capa que gana imagen (`fill`, o `src`/`fit`/`crop` en nodos `image`; en estos se quita el marcador gris del `fill` para que no asome detrás de una imagen con transparencia). Una capa borrada o con el relleno cambiado desde el pegado no se toca y se cuenta en el resumen. Si la persona cambió de documento, no se aplica nada.
- **Contrato.** `PenImages.get(url)` → `{ src, width, height } | null` (en `penShared.ts`). `penPaint` lo usa y nunca lee archivos.

## Banco de píxeles

- `scripts/pen-fixture.ts <nombre>` guarda `.factory/pen-fixtures/<nombre>/clip.html`. La persona exporta el mismo frame desde Pen a 1x como `ref.png`. Todo esto queda fuera de git porque son diseños reales.
- `scripts/check-pen-paste.ts [--case x] [--port 48xx]` compila el editor en una carpeta temporal, arranca el servidor y Chrome aislados (`scripts/benchmark/harness.ts`), dispara un `paste` con el HTML, carga la carpeta `images/` del caso si la hay, exporta la capa a 1x (`jav.png`) y, si existe `ref.png`, compara. Informa del porcentaje de píxeles distintos (umbral por canal 16) y guarda un PNG de diferencias en `.factory/pen-fixtures/<nombre>/diff.png`. Sale con 1 si se supera el umbral del caso (`budget.json`, por defecto 2 %).
- Las pruebas de `tests/` usan solo datos sintéticos.

## Seguridad

- Solo el editor dispone de `pen:paste` y `pen:images`. El servidor fija la firma y construye las operaciones. Los ids, la página, las fuentes de imagen, el árbol y el tamaño final se validan antes de confirmar. Se mantienen los topes públicos de 40 operaciones y 2.000 creaciones.
- El servidor confirma con `pen:result`. Perder la respuesta nunca inicia otro pegado. La carpeta usa una revisión explícita y actualiza solo las capas de la raíz. Con más de 40 imágenes el servidor reconstruye esa raíz sobre su copia vigente para un solo Deshacer.
- El HTML se recorre con `indexOf`, sin DOM ni regex. Los topes se aplican antes de decodificar: 32 M caracteres de HTML y 24 MB de JSON (`PEN_CLIPBOARD_LIMITS`). `source` y `localData` se ignoran.
- Nombres, textos y urls son datos: `oneLine` en los nombres, las urls nunca se resuelven ni se abren, y los avisos que muestran texto de Pen lo recortan con `oneLine`.
- Las imágenes vienen solo de la carpeta elegida, se comprueban por contenido y respetan los topes de arriba. No se siguen enlaces simbólicos (el `FileSystemHandle` no los expone; con `webkitdirectory` se ignoran los archivos que no son regulares).

## Archivos

| Archivo | Qué hace |
|---|---|
| `src/core/pen/penClipboard.ts` | Detecta y lee el portapapeles (`indexOf`, topes, base64). |
| `src/core/pen/penConvert.ts` | Orquestador: tipos, topes, giro con la caja resuelta, avisos de giro y de efectos de grupo. |
| `src/core/pen/penLimits.ts`, `penStaticAsset.ts` | Presupuestos y nombres de PNG opcionales. |
| `src/server/editor/penMessages.ts` | Pegado e imágenes mediante operaciones validadas en el servidor. |
| `src/core/pen/penShared.ts` | Lectores seguros, `PenCtx` (avisos, topes, variables, tema, imágenes, memo de fuentes). |
| `src/core/pen/penTypes.ts` | Tipos que producen los lectores (layout, tamaños, variables). |
| `src/core/pen/penLayout.ts` | Tamaños fit/fill, auto layout, posición, `penHugMeasure`. |
| `src/core/pen/penPaints.ts` | Rellenos, degradados, imágenes y paso de `rectangle` recortado a `image`. |
| `src/core/pen/penStroke.ts` | Trazo y efectos, con topes. |
| `src/core/pen/penGeometry.ts` | Radios, trazados, arcos, polígonos, recorte de imagen, iconos y giro. |
| `src/core/pen/penText.ts` | Textos (familia, interlineado de la fuente, color) y notas. |
| `src/editor/services/penPaste.ts` | Trabajo del worker (`runPenPasteJob`), nombres de archivo, `url` de imágenes. |
| `src/editor/services/figWorker.ts` / `figClient.ts` | Worker compartido con Figma (`kind: "pen-paste"`). |
| `src/editor/state/importPen.ts` | Pegado, aviso con «Elegir carpeta de imágenes», selectores y lote de imágenes. |
| `src/editor/state/penImages.ts` | Leer la carpeta, `penDirFromFiles`, plan de actualizaciones y resumen. |
| `scripts/pen-fixture.ts`, `scripts/check-pen-paste.ts` | Banco de píxeles (casos fuera de git). |

Contratos principales:

```ts
// penShared.ts
createPenCtx(warn: (m: string) => void, opts?: { vars?: PenVarTable | null; images?: PenImages | null }): PenCtx
withTheme(ctx: PenCtx, rawTheme: unknown): PenCtx
readPenVariables(variables: unknown, themes: unknown): PenVarTable | null
penValue(v: unknown, ctx: PenCtx): unknown
penNum / penStr / penBool / penColor (v: unknown, ctx: PenCtx) => number | string | boolean | string | undefined
// penPaints.ts / penStroke.ts
penPaint(p: unknown, ctx: PenCtx, box?: { w: number; h: number }): string | Paint | undefined
penPaintProps(raw: PenObj, ctx: PenCtx, size?: { w?: unknown; h?: unknown }): PenPaintProps
penStrokes(raw: PenObj, ctx: PenCtx): Stroke[] | undefined
penEffects(raw: PenObj, ctx: PenCtx): Pick<NodeInput, "shadow" | "blur" | "backdropBlur">
// penGeometry.ts
penPath(raw: PenObj, ctx: PenCtx): PenPathProps | null
penIcon(raw: PenObj, ctx: PenCtx): PenIconProps
penTransform(raw: PenObj, box: { x: number; y: number; w: number; h: number } | null, ctx: PenCtx): PenTransformProps & { x?: number; y?: number }
// penLayout.ts
penFrameLayout(raw: PenObj, w: Size | undefined, h: Size | undefined, ctx: PenCtx): PenFrameLayoutProps
penHugMeasure(raw: PenObj, out: Pick<NodeInput, "layout" | "padding" | "gap">, ctx: PenCtx): { w?: number; h?: number }
// penText.ts
penTextProps(raw: PenObj, w: Size | undefined, h: Size | undefined, ctx: PenCtx): PenTextProps
// penConvert.ts
penToPasteNode(roots: readonly unknown[], at: { x: number; y: number }, opts?: PenConvertOptions): { node: NodeInput; warnings: string[] }
```

## Pendiente

- En los casos sin `ref.png` solo se comprueba el render. Hay que confirmar contra Pen el interlineado por defecto (en `admin-ajustes`, un overlay absoluto colocado sobre un campo queda ~7 px por encima del campo, lo que apuntaría a un interlineado menor que el `normal` de Inter Tight), `strokeAlignment` ausente = center, el sentido del angular, el polígono y los volteos.
- `justify` no existe en Jav; el trazo de los textos y la fusión por sombra tampoco.

## Criterios de aceptación

- `npm run typecheck` y `npx tsx --test tests/core/pen/*.test.ts tests/editor/state/importPen.test.ts tests/editor/state/penImages.test.ts tests/editor/services/penPaste.test.ts` pasan en verde.
- Cada `PEN-TODO` resuelto tiene su prueba sintética.
- El caso `admin-ajustes` queda dentro del umbral del banco y su captura, revisada a ojo, no muestra diferencias de layout.
- Un pegado da un solo ⌘Z y los avisos salen agrupados, sin repetirse.
