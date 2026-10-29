# 010 · Temas y alias de variables

Estado de partida (capturas `variables`, `inspector-frame`, `page-panel` tomadas en el arnés aislado):
- `doc.variables` es un mapa plano `nombre → { type, value, description? }`. Un `value` `"$otra"` se acepta en colores (lo deja pasar `isSafeColor`) pero `resolveColor` **no** lo encadena y lo pinta como falta (`MISSING_COLOR`); en números y textos un alias no valida.
- No hay temas: `resolveValue(doc, value)` no recibe contexto. `nodeStyle`, `exportHtml` y `exportReact` resuelven siempre al único valor.
- Las variables no se cambian con ops: entran por el RPC `setVariables` (MCP `jav_set_variables`, editor por WS `{ type: "variables" }`) y por `batch` con `variables` (solo editor). `DocStore.setVariables` aplica el parche.
- Panel Variables (`features/inspector/VariablesPanel.tsx`, 300 líneas): buscador + «+», grupos Colores/Medidas/Texto, fila `28px · nombre · 88px` con un solo valor. Panel derecho de 340 px (mín. 320, máx. 680).
- `themeCss` emite `@theme { … }` y `:root { … }` con un único valor por token.

## Objetivo
Que un documento tenga temas de verdad: cada variable puede valer distinto en cada modo (Claro/Oscuro, Móvil/Escritorio), una variable puede ser alias de otra (`$color.primary → $blue.600`), y cualquier frame o instancia elige su modo y lo hereda todo su contenido. Cambiar un frame a Oscuro repinta su subárbol en el canvas, en las capturas y en la exportación (HTML estático y React + `theme.css`).

Fuera de alcance:
- Tema por página (el fondo de página se resuelve siempre con los modos predeterminados) y tema en selección múltiple del Inspector.
- Variables que dependan de dos ejes a la vez (cada variable pertenece a un solo eje; ver Decisiones).
- Asociar un modo a una media query de ancho (Dispositivo → `@media (min-width)`): el eje Dispositivo se exporta con atributo `data-theme-dispositivo`.
- Indicador de tema en Capas o en la etiqueta del frame del canvas; menú contextual «Tema ›».
- Reordenar modos arrastrando (solo «Usar como predeterminado»).
- Migrar `pageStyles.ts` (colores en uso de la pestaña Diseño): sigue resolviendo con los modos predeterminados.

## Decisiones de modelo (tomadas; el usuario pidió no parar a preguntar)

### D1 · Ejes y modos en el documento
```ts
// core/model/types.ts
export interface ThemeMode { id: string; name: string }
/** Eje de tema («Modo», «Dispositivo»). El primer modo es el predeterminado. */
export interface ThemeAxis { id: string; name: string; modes: ThemeMode[] }
export type ThemeModes = Readonly<Record<string, string>>; // eje → modo, completo para todos los ejes

export interface JavDocument {
  …
  /** Ejes de tema (0–4). Ausente = documento sin temas (todos los documentos anteriores). */
  themes?: ThemeAxis[];
}
```
- Ids de eje y de modo: `^[a-z][a-z0-9-]{0,31}$` y no reservados (`isSafeThemeId` en `safe.ts`). Van tal cual a selectores CSS (`[data-theme-modo="oscuro"]`) y atributos JSX: por eso minúsculas ASCII.
- Nombres visibles: 1–32 caracteres tras recortar, sin control ni `< > { } \` \\` (`isSafeThemeName`). Únicos sin distinguir mayúsculas: ejes entre sí, modos dentro de su eje.
- Límites: 4 ejes, 1–8 modos por eje.
- **El primer modo es el predeterminado** (lo usan los frames sin tema, el fondo de página y `@theme` al exportar). No hay campo `default`: «Usar como predeterminado» mueve el modo al principio.
- Ids generados por el editor y los kits con `themeId(name, taken)` (núcleo): minúsculas, sin acentos (`Móvil` → `movil`), espacios → `-`, prefijo `m-` si empieza por número, sufijo `-2`, `-3` si está tomado.

### D2 · Valor por modo
```ts
export type VariableValue = string | number;
export interface Variable {
  type: "color" | "number" | "string";
  /** Valor (o alias) del primer modo de su eje; sin eje, el único valor. */
  value: VariableValue;
  description?: string;
  /** Id del eje. Sin eje la variable vale lo mismo en todos los temas. */
  axis?: string;
  /** Valores de los demás modos del eje (por id de modo). Un modo que falta hereda `value`. */
  values?: Record<string, VariableValue>;
}
```
- **Compatibilidad sin migración:** una variable antigua es una variable sin `axis` ni `values`; el documento sigue en `version: 2` y `themes` es opcional. Nada se reescribe al abrir.
- `values` exige `axis`; sus claves son modos del eje **distintos del primero** (el primero va en `value`). Máx. 7 claves.
- Una variable pertenece a un solo eje. Para que un color dependa de Modo y Dispositivo se usan dos variables y un alias (la de Modo apunta a la de Dispositivo). Evita la explosión combinatoria de columnas.

### D3 · Alias
- Un valor (en `value` o en `values[m]`) que cumple `^\$[\w.-]+$` es un alias, en los tres tipos. En `number` el valor puede ser número o `"$nombre"`; en `string` un texto con esa forma exacta siempre es alias.
- El destino debe existir y ser **del mismo tipo**; sin ciclos ni autorreferencias. Lo comprueba `setVariables` sobre el estado final del parche (se puede crear el destino en el mismo parche).
- Resolución: el alias se sigue con **los mismos modos activos** (si `$bg` en Oscuro apunta a `$gray.900`, y `$gray.900` tiene eje propio, se usa el modo de ese eje en el contexto). Profundidad máx. 8, con conjunto de visitados: ciclo, tipo distinto, destino inexistente o profundidad → `undefined` (en color, `MISSING_COLOR` como hoy).
- Borrar una variable a la que apuntan alias **se permite** (como borrar una que usan nodos) y devuelve `warnings`: «$color.primary apunta a $blue.600, que ya no existe». En el panel se ve como «Alias roto».

### D4 · Tema de un nodo
```ts
// NodeProps
/** Modo por eje para este nodo y su subárbol (`{ modo: "oscuro" }`). Los ejes que no da se heredan. */
theme?: Record<string, string>;
```
- Es una prop más (`propsShape.theme`): se cambia con `update` (`{ theme: { modo: "oscuro" } }`, `null` la quita), vale en `insert`/`replace` y en `overrides` de instancias. Los agentes la usan con `jav_batch_design`.
- Se permite en cualquier nodo (en un texto afecta a sus propias props); el Inspector solo la ofrece en frames e instancias.
- Ejes o modos inexistentes: error del lote (validado al final, como las `ref` de instancias). Al abrir un documento, `repairDocument` los descarta.
- Herencia: `modos(nodo) = predeterminados ⊕ theme de cada ancestro (raíz → nodo) ⊕ theme del nodo`. Instancias: el `theme` de la instancia se **combina por eje** con el de la raíz del componente (`{ ...comp.theme, ...inst.theme }`), no lo sustituye entero.
- Si se borra un eje o un modo, se quitan del `theme` de todos los nodos (y de sus `overrides`) en el mismo commit: los frames vuelven a heredar.

### D5 · Exportación
- **HTML** (`exportHtml`): estático; cada nodo se resuelve con sus modos efectivos, así que el HTML se ve igual que el canvas. Exportar un nodo suelto usa los modos que hereda en el documento (`modesAt`).
- **React** (`exportReact` + `themeCss`):
  - `@theme { … }` con los valores del primer modo de cada eje; un alias se emite como `var(--<token destino>)`.
  - Por cada modo que no es el primero, un bloque con selector `[data-theme-<eje>="<modo>"]` con las variables de ese eje que tienen valor propio en ese modo **y además todos los alias cuya cadena pasa por alguna de ellas, redeclarados como `var(…)`** (una custom property con `var()` se calcula donde se declara: sin redeclararla, un alias en `:root` no vería el cambio de un subárbol).
  - Modo oscuro detectado (id o nombre en `dark`, `oscuro`, `noche`, `night`, en el primer eje que lo tenga): su selector añade `.dark` (compatible con shadcn) y se emite además `@media (prefers-color-scheme: dark) { [data-theme-<eje>="auto"] { … } }` para quien quiera seguir al sistema poniendo `data-theme-modo="auto"`. No se activa solo: un proyecto claro no se oscurece por importar el tema.
  - El elemento raíz exportado y cada nodo con `theme` propio llevan `data-theme-<eje>="<modo>"` por cada eje cuyo modo efectivo difiere del de su padre (en la raíz, del predeterminado), y `className` con `dark` si es el modo oscuro detectado.
  - Cabecera del CSS: `/* Tokens de X · generado por Jav Design. Temas: Modo (Claro, Oscuro). Aplica un tema con data-theme-modo="oscuro" o la clase .dark; "auto" sigue al sistema. */` (con `commentSafe`).

## Experiencia

### A. Crear temas (pestaña Variables)
1. Documento sin temas: bajo la barra de búsqueda, bloque «Temas» (`mx-3 mt-3 rounded-xl border border-line p-3`): título «Temas» (12 px 600), texto «Da a cada variable un valor por tema: Claro, Oscuro…» (11.5 px `text-muted`) y botón secundario «Añadir claro y oscuro» (`h-7 rounded-md bg-field px-2.5 text-[12px] hover:bg-panel-hi`, icono `SunMoon` 13; `data-tip` «Crea el eje «Modo» con Claro y Oscuro y pasa a él los colores. Se puede deshacer»).
2. Pulsarlo hace **un** commit: eje `modo` «Modo» con `claro` «Claro» y `oscuro` «Oscuro», y todas las variables de color sin eje pasan a `axis: "modo"` (sin `values`: Oscuro hereda Claro, nada cambia a la vista). Sale la tabla con columnas Claro | Oscuro; las celdas de Oscuro se ven «heredadas».
3. Con temas, el bloque desaparece y queda al final de la lista el botón de texto «Añadir eje» (`Plus` 12, `h-7 px-2 text-[12px] text-muted hover:text-fg`) → crea «Eje 2» con «Modo 1», «Modo 2» y abre el diálogo de renombrar el eje. Con 4 ejes: deshabilitado, `data-tip` «Máximo 4 ejes».

### B. Tabla de variables
- Secciones en el orden de `doc.themes`, y al final «Sin tema». Cabecera de sección (`h-8 px-2`): nombre del eje (11.5 px 600 `text-fg`, `truncate`) + «2 modos» (`text-muted tabular-nums`) + botón «…» (`MoreHorizontal` 13, `size-6`, `aria-label` «Opciones del eje «Modo»», `aria-haspopup="menu"`). «Sin tema»: título «Sin tema» + número de variables, sin menú.
- Fila de columnas (solo en secciones de eje, `h-7`, 11 px 500 `text-muted`): «Nombre» y un botón por modo (`aria-haspopup="menu"`, `aria-label` «Opciones del modo «Oscuro»», texto truncado con `data-tip` del nombre completo). El primer modo lleva `data-tip` «Predeterminado: lo usan los frames sin tema» y un punto `size-1.5 rounded-full bg-accent-soft` antes del nombre (`aria-hidden`; el texto accesible añade «, predeterminado»). «Sin tema» tiene una sola columna «Valor».
- Dentro de cada sección, subgrupos Colores / Medidas / Texto como hoy (h3 11.5 px 600 + contador), solo si tienen filas.
- Fila: rejilla `grid-cols-[minmax(96px,1fr)_repeat(N,76px)] gap-x-2 px-2 py-1 rounded-lg hover:bg-field focus-within:bg-field`. Primera columna: nombre mono 12 `truncate` (`data-tip` `$nombre`) + acciones al pasar o con foco: «Copiar $x», «Cambiar tema de $x» (nuevo, `Layers2` 11), «Borrar $x» (como hoy); descripción debajo (11 px `text-muted`). Se quita la columna de muestra de 28 px: la muestra va dentro de cada celda.
- **Desbordado:** si `96 + N·(76+8) + 16` no cabe en el ancho de la sección, la sección hace `overflow-x-auto` y la primera columna pasa a `sticky left-0 z-[1] w-[120px] bg-panel` (con `group-hover:bg-field` para seguir el hover de la fila) y borde derecho `border-r border-line` solo cuando hay scroll (`scrollLeft > 0`). A 340 px caben 2 modos sin scroll; 3+ modos hacen scroll; a 680 px caben 6.
- Menú del eje (Popover `role="menu"`, `menuitem`): «Renombrar eje» (abre diálogo), «Añadir modo» (crea «Modo N» al final y abre su diálogo de renombrar; `aria-disabled` con 8 modos: «Máximo 8 modos por eje»), «Borrar eje» (texto `text-danger`, `data-tip` «Las variables se quedan con el valor de «Claro» y los frames vuelven a heredar. Se puede deshacer»). Sin confirmación: se deshace con ⌘Z.
- Menú del modo: «Renombrar modo», «Usar como predeterminado» (`aria-disabled` en el primero: «Ya es el predeterminado»), «Borrar modo» (`aria-disabled` si es el único: «Un eje necesita al menos un modo; borra el eje»; si es el primero, el segundo pasa a ser predeterminado y sus valores a `value`).
- Diálogo de renombrar (Popover `role="dialog"` con `label` «Renombrar eje»/«Renombrar modo», input `h-8` con el nombre seleccionado, Enter guarda, Esc cancela). Errores en 11 px `text-danger` bajo el campo: «El nombre no puede estar vacío», «Máximo 32 caracteres», «Sin < > { } ` \\», «Ya existe un eje «Modo»», «Ya existe un modo «Oscuro» en este eje». El id no cambia al renombrar.
- «Cambiar tema de $x» abre un menú `menuitemradio` con «Sin tema» y los ejes; elegir otro eje conserva `value` y descarta `values` (se deshace con ⌘Z).

### C. Celdas
Celda `h-7 rounded-md bg-field px-1.5 flex items-center gap-1.5 min-w-0` (`group-hover:bg-panel-hi`), con `aria-label` «$jav.ink en «Oscuro»» (en «Sin tema»: «Valor de $jav.ink»).
- **Color:** muestra `size-3.5 rounded-[4px] border border-line` con el color resuelto en ese modo (es un `label` con `input type="color"` como hoy: `aria-label` «Color de $jav.ink en «Oscuro»») + texto mono 11.5 (`#14131A`) editable.
- **Número:** texto mono 11.5 alineado a la derecha + «px» (`text-muted`), como hoy. **Texto:** mono 11.5 truncado.
- **Heredada** (modo sin valor propio): muestra el valor heredado en `text-muted` con `data-tip` «Hereda de «Claro»». Al editar, el campo empieza vacío con placeholder «Hereda».
- **Alias:** muestra resuelta + `→ blue.600` mono 11.5 `text-accent-soft` truncado; `data-tip` «Alias de $blue.600 · #2563EB». **Alias roto:** `Unlink` 12 `text-danger` + `$blue.600` en `text-danger`; `data-tip` «Alias roto: $blue.600 no existe».
- **Editar:** clic o Enter en la celda → input en el sitio (mismo tamaño, `focus:ring-2 focus:ring-accent/60`). Acepta un literal (`#RRGGBB`, número, texto) o `$nombre`. Enter o salir del campo guarda; Esc deshace la edición. Vaciar una celda que no es del primer modo y guardar → vuelve a heredar.
- **Autocompletar alias:** al escribir `$` sale un `listbox` (Popover anclado bajo la celda, `w-[220px]`, `aria-label` «Variables para alias») con hasta 8 variables **del mismo tipo** que coinciden con lo escrito, sin la propia ni las que crearían un ciclo. Opción `h-7`: muestra/`Hash` 12 + nombre mono 11.5 `truncate` + valor resuelto 11 px `text-muted` a la derecha. El input es `role="combobox"` con `aria-expanded`, `aria-controls`, `aria-activedescendant`; ↑/↓ mueven, Enter elige, Esc cierra la lista (otra Esc cancela la edición). Sin coincidencias: «Ninguna variable de color coincide» (11 px `text-muted`, no seleccionable).
- **Errores** (al guardar; el valor no se envía, el campo queda en `ring-danger/60` y el mensaje sale bajo la fila en 11 px `text-danger`, `role="alert"`, hasta el siguiente cambio): «Color en formato #RRGGBB o $variable», «Escribe un número o $variable», «Sin { } < > ` \\ ;», «$x no existe», «$x es un número, no un color» («un color», «un número», «un texto»), «Crearía un ciclo: $a → $b → $a», «Una variable no puede ser alias de sí misma», «El modo predeterminado necesita un valor».

### D. Nueva variable
El formulario actual gana, tras «Tipo», un `SelectInput` con `label` «Tema» y opciones «Sin tema» + ejes. Predeterminado: el primer eje si el tipo es Color y hay ejes; si no, «Sin tema». Con eje, el campo de valor lleva `aria-label` «Valor en «Claro»» y debajo «Los demás modos heredan este valor hasta que los cambies.» (11 px `text-muted`). El valor acepta también `$nombre` (mismas validaciones que las celdas).

### E. Tema en el Inspector
- Frame o instancia seleccionados (uno) y el documento tiene ejes: sección «Tema» justo después de la sección del nombre. Sin ejes, no aparece.
- Una fila por eje: `Field` con la etiqueta del eje (truncada, `data-tip` con el nombre completo) + `SelectInput` con `label` «Tema: Modo» y opciones «Heredado · Claro» (el modo que hereda, calculado con `modesAt` del padre) y cada modo. Heredado: texto del disparador en `text-muted`; explícito: `text-fg`.
- Elegir un modo → `update { theme: { …theme, modo: "oscuro" } }` (lote «Tema»); elegir «Heredado» quita ese eje (si queda vacío, `theme: null`).
- Acción de la sección (si hay algún eje explícito): `IconButton` «Quitar tema» (`Minus` 12) → `theme: null`.
- Dentro de una instancia (`inst/hijo`) funciona igual: se guarda como override (lo hace `update`).
- El canvas repinta el subárbol al instante (sin animación). Los `ColorInput` del Inspector muestran la muestra resuelta con los modos del nodo seleccionado.

### F. Agentes (MCP)
- `jav_set_variables` acepta `variables` (con `axis` y `values` opcionales) y `themes` (mapa `idEje → { name, modes: [{ id, name }] } | null`; la lista de modos es completa y ordenada; `null` borra el eje). Responde `{ ok, warnings }`. Descripción con ejemplo:
  `{"themes":{"modo":{"name":"Modo","modes":[{"id":"claro","name":"Claro"},{"id":"oscuro","name":"Oscuro"}]}},"variables":{"bg":{"type":"color","axis":"modo","value":"#FFFFFF","values":{"oscuro":"#0A0A0A"}},"color.primary":{"type":"color","value":"$blue.600"}}}`
- `jav_get_variables` devuelve `{ variables, themes }`; `jav_get_state` añade `themes: [{ id, name, modes: [{ id, name }] }]`.
- `jav_batch_design`: una línea nueva en la descripción y en `OPS_REFERENCE`: «theme {eje: modo} en un frame o instancia aplica ese modo a su subárbol (p. ej. {"op":"update","id":"pantalla","props":{"theme":{"modo":"oscuro"}}}); null lo quita».
- Guía nueva `jav_get_guidelines("themes")` (texto en Técnico · T12).

## Estados
| Estado | Qué se ve |
|---|---|
| Variables · sin temas | Bloque «Temas» con «Añadir claro y oscuro»; lista «Sin tema» como hoy (con columna «Valor»). |
| Variables · sin variables | Mensaje actual «Este documento no tiene variables todavía.»; el bloque «Temas» también se muestra (crea el eje aunque no haya colores). |
| Variables · Modo con 2 modos (340 px) | Sección «Modo · 2 modos» con columnas Claro · Oscuro sin scroll horizontal; nombres truncados con tooltip. |
| Variables · 3+ modos o 320 px | Scroll horizontal dentro de la sección, columna de nombre fija de 120 px con borde al desplazar; la página no desborda. |
| Variables · celda heredada | Valor en `text-muted`, tooltip «Hereda de «Claro»». |
| Variables · alias / alias roto | `→ blue.600` en `text-accent-soft` / `Unlink` + `$blue.600` en `text-danger`. |
| Variables · editando con `$` | Combobox con lista de hasta 8 variables del mismo tipo. |
| Variables · error de celda | Anillo de peligro y mensaje bajo la fila. |
| Variables · búsqueda sin resultados | «Nada coincide con «…».» (como hoy); secciones vacías ocultas. |
| Variables · 4 ejes / 8 modos | «Añadir eje» / «Añadir modo» deshabilitados con su motivo. |
| Inspector · frame sin tema | Sección «Tema» con «Heredado · Claro» en `text-muted`. |
| Inspector · frame en Oscuro | «Oscuro» en `text-fg`, acción «Quitar tema»; el canvas pinta el frame y todo su contenido en oscuro. |
| Inspector · hijo de frame oscuro | «Heredado · Oscuro». |
| Inspector · documento sin ejes | Sin sección «Tema». |
| Canvas · instancia dentro de frame oscuro | La instancia se pinta en oscuro salvo que su componente o ella fijen otro modo. |
| Sin conexión | Celdas y menús siguen editables; el envío falla con el error de siempre (`showError`). |
| Reduced motion | Popovers sin `pop-in`; nada más se anima. |

## Diseño visual y movimiento
- Tokens de jav-app-ui únicamente: `bg-panel`, `bg-panel-hi`, `bg-field`, `border-line`, `text-fg`, `text-muted`, `text-muted-hi` (sobre `bg-panel-hi`), `text-accent-soft`, `accent`, `danger`. Sin hex en componentes (los colores de las muestras son datos del documento, en `style`).
- Tipografía: 12 cuerpo, 11.5 mono de valores y nombres, 11 metadatos y errores. Pesos 400/500/600.
- Alturas: celdas e inputs `h-7`, filas ≥ 28 px, cabecera de sección `h-8`, botones de icono `size-6`.
- Primitivas: `Popover` (menús de eje/modo/tema con `menuitem`/`menuitemradio`; diálogo de renombrar con `role="dialog"`; lista del combobox), `SelectInput` (Inspector y «Tema» del formulario), `Field`, `Section`, `useDraft`. Nada de `<select>` nativo nuevo.
- Movimiento (jav-motion, sin tokens nuevos): popovers y listbox `animate-pop-in` con `origin-top-left` (abren hacia abajo); hover de filas y celdas `transition-colors duration-150`; el borde de la columna fija aparece sin transición; repintado del canvas al cambiar de tema **instantáneo** (no se anima contenido del canvas). Todo con `motion-reduce:animate-none` / `motion-reduce:transition-none`.

## Técnico

### Núcleo (`src/core`, puro)
- `model/types.ts`: `ThemeMode`, `ThemeAxis`, `ThemeModes`, `VariableValue`; `Variable.axis/values`; `NodeProps.theme`; `JavDocument.themes?`.
- `model/safe.ts`: `isSafeThemeId(v)` (`^[a-z][a-z0-9-]{0,31}$` y sin segmento reservado) e `isSafeThemeName(v)`.
- `model/schema.ts`:
  - `VariableSchema`: por tipo, `value` literal o alias (`varRef`); `axis` (`isSafeThemeId`), `values` (`z.record(themeId, mismo valor)`, máx. 7, claves no reservadas). Rechaza `values` sin `axis`. `.strict()` no: se mantiene el comportamiento de claves desconocidas actual.
  - `ThemeAxisSchema` / `ThemesSchema` (array 0–4, modos 1–8, ids y nombres únicos) y `ThemeAxisInputSchema` para el parche.
  - `propsShape.theme`: `z.record(themeId, themeId)` (máx. 4 claves). Vale en overrides automáticamente.
  - `validateDocument`: valida `themes`; cada variable con `axis` exige eje existente y claves de `values` válidas; nodos con `theme` a ejes/modos inexistentes → error con ruta. Alias rotos o ciclos **no** impiden abrir (se ven como falta).
  - `repairDocument`: `themes` inválido → se descarta entero (`dropped: "themes"`); eje o modo inválido → fuera; variable con `axis` desconocido o `values` inválido → se queda con `value` (`$x.axis`, `$x.values` en `dropped`), no se borra; `theme` de nodos/overrides con ejes o modos inexistentes → se quitan esas claves.
- `model/themes.ts` (nuevo):
  ```ts
  export const MAX_AXES = 4, MAX_MODES = 8, MAX_ALIAS_DEPTH = 8;
  export interface ThemeAxisInput { name: string; modes: ThemeMode[] }
  export interface VariablesPatch { variables?: Record<string, Variable | null>; themes?: Record<string, ThemeAxisInput | null> }
  export interface VariablesPatchResult { doc: JavDocument; warnings: string[]; summary: string; changedNodes: string[] }
  export function applyVariablesPatch(doc: JavDocument, patch: VariablesPatch): VariablesPatchResult; // clona; lanza JavValidationError
  export function aliasTarget(value: unknown): string | null;              // "$a.b" → "a.b"
  export function aliasProblem(variables: Record<string, Variable>, name: string, type: Variable["type"], target: string): string | null; // copy de C
  export function themeId(name: string, taken: Iterable<string>): string;
  export function isDarkMode(mode: ThemeMode): boolean;
  ```
  Orden de `applyVariablesPatch`: (1) ejes: alta/cambio/borrado; si cambia el primer modo de un eje, en cada variable del eje el valor del nuevo primero pasa a `value` y el antiguo `value` a `values[antiguoPrimero]` (si sigue existiendo); modos borrados → fuera de `values`; eje borrado → fuera `axis` y `values`; (2) variables (`null` borra); (3) validación del estado final de las variables tocadas (eje, claves de `values`, alias: existe, mismo tipo, sin ciclo —grafo con las aristas de todos los modos—); (4) `theme` de nodos y overrides que apuntaban a ejes/modos borrados → se quitan (ids en `changedNodes`); (5) `warnings` por alias que quedan rotos; (6) `summary`: «Variables: a, b» · «Temas: Modo (Claro, Oscuro)» · «Borrado el eje Dispositivo» (unidas con « · »). `doc.themes` vacío → se borra la clave.
  Mensajes (para agentes): `themes.modo: id de eje inválido: usa minúsculas, números y guiones (máx. 32), empezando por letra` · `themes: máximo 4 ejes` · `themes.modo.modes: entre 1 y 8 modos` · `$x.axis: el eje "y" no existe; ejes: modo, dispositivo` · `$x.values.claro: "claro" es el primer modo de «Modo»: su valor va en value` · `$x.values.sepia: el modo "sepia" no existe en «Modo»` · `$x: el alias $y no existe` · `$x: $y es de tipo number, no color` · `$x: alias circular: $x → $y → $x` · `$x: una variable no puede ser alias de sí misma`.
- `render/theme.ts` (nuevo): `defaultModes(doc)`, `applyTheme(doc, modes, theme?)` (ignora ejes/modos desconocidos; devuelve **el mismo objeto** si no cambia nada), `modesAt(doc, id)` (admite `inst/hijo`: recorre ancestros, instancia y raíz del componente), `modesKey(modes)` (cadena estable para memoizar).
- `render/resolve.ts`: `resolveValue(doc, value, modes = defaultModes(doc))` con modo por eje y cadena de alias (D3); `resolveColor(doc, value, modes?)` ya encadena alias (se quita el comentario «no se encadena»); `resolveNumber(doc, value, fallback = 0, modes?)`; `resolveVariable(doc, name, modes)` → `{ value?: VariableValue; chain: string[]; problem?: "missing" | "type" | "cycle" | "depth" }` para el panel. `INSTANCE_PROPS` incluye `theme` y `expandInstance` combina `theme` por eje (D4).
- `render/style.ts`: `nodeStyle(doc, node, parentLayout, modes?)` — `modes` son los **heredados**; aplica `node.theme` dentro (`applyTheme`) antes de resolver. `safeFont`/`safeSrc` reciben `modes?`.
- `operations/ops.ts`: al final del lote (junto a las `ref`), cada `theme` de nodos insertados/actualizados/reemplazados/duplicados y de `overrides` se valida contra `doc.themes`: `op[n]: theme: el documento no tiene temas; créalos con jav_set_variables (themes)` · `op[n]: theme: el eje "x" no existe; ejes: modo` · `op[n]: theme.modo: el modo "sepia" no existe en «Modo» (modos: claro, oscuro)`.
- `operations/documentDelta.ts`: `applyDelta` acepta `themes` ausente o array en la raíz (si no, «documento incremental inválido»). El diff de la raíz ya lo transporta.
- `export/exportHtml.ts`: `render` lleva `modes` (los del padre) y pasa a los hijos `applyTheme(doc, modes, concrete.theme)`; raíz de página = `defaultModes`, nodo suelto = modos del padre según `modesAt`. Fondo de página con predeterminados.
- `export/exportReact.ts`: `themeCss` según D5 (bloques por modo, redeclaración de alias, `.dark`, `@media … [data-theme-<eje>="auto"]`, alias numéricos `var(…)` en vez de `${value}px`); `Generator.node` añade `data-theme-*` (con `jsxAttr`) y `dark` en la clase donde cambia el modo; `componentSource` igual para `theme` de la raíz del componente. Selectores solo con ids validados; valores con `cssSafe`.
- `library/starter.ts`, `library/shadcn.ts`, `library/kits.ts`: `JAV_THEMES`/`SHADCN_THEMES` = `[{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }]`; colores con `axis: "modo"` y `values.oscuro`. `starterDocument`, `blankDocument` y `kitDocument` incluyen `themes`. `Kit.themes`; `importKit` devuelve `themes` (parche) = ejes del kit que faltan, o los modos del kit que le faltan a un eje con el mismo id (añadidos al final, hasta 8; los que no caben se quitan de los `values` del kit y van a `warnings`). Variables existentes no se pisan (como hoy).
  - Jav, Oscuro: `jav.ink` #F4F3EF · `jav.paper` #121117 · `jav.surface` #1C1B22 · `jav.violet` #8478FF · `jav.violet.soft` #2A2550 · `jav.coral` #FF8A5C · `jav.mint` #2BD49E · `jav.muted` #A09DAE · `jav.line` #2E2C36. (Comprobar AA: ink/paper, muted/surface ≥ 4.5:1.)
  - shadcn, Oscuro (neutral de shadcn/ui; **verificar con `ctx7` los valores actuales al implementar**): background #0A0A0A · foreground #FAFAFA · card #171717 · card-foreground #FAFAFA · primary #E5E5E5 · primary-foreground #171717 · secondary #262626 · secondary-foreground #FAFAFA · muted #262626 · muted-foreground #A1A1A1 · accent #262626 · accent-foreground #FAFAFA · destructive #FF6467 · border rgba(255,255,255,0.1) · input rgba(255,255,255,0.15) · ring #737373.

### Servidor (`src/server`)
- `api/rpc.ts`: `cleanVariables` valida cada variable con `parseVariable`; nuevo `cleanThemes` (`ThemeAxisInputSchema`, claves no reservadas). `setVariables({ variables?, themes? })` (al menos uno) → `applyVariablesPatch` dentro de `exclusive` → `store.commit(…, { summary, nodeIds: changedNodes })` → `{ ok: true, warnings }`. `batch` con `variables` usa también `applyVariablesPatch` (mismas reglas de alias). `getVariables` → `{ variables, themes: doc.themes ?? [] }`. `getState` añade `themes`. `importKit` aplica `kit.themes` + variables con `applyVariablesPatch` antes de las ops (un solo commit, como hoy).
- `storage/documents.ts`: `setVariables(id, patch, agent, themes?)` delega en `applyVariablesPatch` (firma compatible con `documentsCache.test.ts`) y devuelve `warnings`.
- `editor/messages.ts`: `{ type: "variables", variables?, themes? }` pasa `themes`.
- `mcp.ts`: esquema zod de `jav_set_variables` (`axis`, `values`, `themes`; `value` admite número o cadena), descripciones de `jav_set_variables`, `jav_get_variables`, `jav_batch_design`; `assertNoRemoteUrls` sobre `variables` **y** `values` (recorre el objeto entero: comprobar).
- `api/guidelines.ts`: `OPS_REFERENCE` con `theme`; línea de Variables («Alias: "$a" como valor de otra variable…»); tema nuevo `themes`:
  ```
  # Temas y alias
  - Ejes de tema en jav_set_variables.themes: {"modo":{"name":"Modo","modes":[{"id":"claro","name":"Claro"},{"id":"oscuro","name":"Oscuro"}]}}. El primer modo es el predeterminado.
  - Variable con tema: {"type":"color","axis":"modo","value":"#FFFFFF","values":{"oscuro":"#0A0A0A"}}. value es el primer modo; un modo sin valor hereda value.
  - Alias: el valor "$otra" apunta a otra variable del mismo tipo. Patrón: primitivas sin tema ($gray.50, $gray.900) y semánticas con tema que apuntan a ellas ($bg: claro "$gray.50", oscuro "$gray.900"). Usa las semánticas en los nodos.
  - Aplicar un tema: {"op":"update","id":"pantalla","props":{"theme":{"modo":"oscuro"}}}. Lo hereda todo el subárbol, también las instancias. null lo quita.
  - Para comparar, duplica la pantalla y pon la copia en oscuro; verifica las dos con jav_screenshot.
  - Kits jav y shadcn traen Claro y Oscuro. Antes de crear ejes, mira jav_get_variables (themes).
  ```
  y en `workflow` un punto: «Si el documento tiene temas, usa variables semánticas y comprueba la pantalla en cada modo».
- Seguridad (jav-security): ids de eje/modo con lista blanca antes de llegar a selectores CSS y atributos; nombres de eje/modo saneados y en comentarios con `commentSafe`; `Object.hasOwn` en `values`, `theme` y `themes` (claves `__proto__` rechazadas por zod y `notReserved`); alias con profundidad 8 y visitados (sin DoS por cadenas largas o ciclos); validación de ciclos O(V+E) sobre ≤ variables del documento; límites 4 ejes / 8 modos / 7 `values`. Sin endpoints nuevos ni mensajes WS nuevos (solo campos). El carril de seguridad revisa T1, T6, T7 y T12.
- Rendimiento: `NodeView` solo crea un `Provider` nuevo en nodos con `theme`; `applyTheme` conserva la identidad si no cambia nada y los modos predeterminados se memorizan por `modesKey`, así los `memo` no se rompen en cada render. `resolveValue` es O(profundidad ≤ 8). `themeCss` O(variables × modos).

### Editor (`src/editor`)
- `features/canvas/themeModes.tsx` (nuevo): `ThemeModesContext` (`ThemeModes | null`) y `useInheritedModes()` → contexto o `defaultModes(doc)` memoizado por `modesKey`.
- `features/canvas/NodeView.tsx`: lee los heredados, llama a `nodeStyle(doc, n, parentLayout, inherited)` y, si `n.theme`, envuelve los hijos en `ThemeModesContext.Provider` con `applyTheme(...)` (memo). `InstanceView` igual (la raíz expandida ya trae el `theme` combinado). `CaptureStage` y `ComponentGrid` no cambian (heredan el contexto o usan los predeterminados).
- `services/net.ts`: `setVariables(variables, themes?)` → `{ type: "variables", variables, themes }`.
- `features/inspector/VariablesPanel.tsx` (contenedor: buscador, bloque «Temas», secciones, «Añadir eje», formulario con «Tema»), `VariableTable.tsx` (nuevo: sección, cabeceras, filas, scroll y columna fija, acciones de fila), `VariableCell.tsx` (nuevo: celda, edición, combobox de alias), `ThemeMenus.tsx` (nuevo: menús de eje y modo, diálogo de renombrar), `variablesModel.ts` (nuevo, puro: `parseCellInput(type, raw)` → `{ value } | { error }`, `cellState(doc, name, modeId)` → `{ kind: "own" | "inherited" | "alias" | "broken", display, resolved, tip }`, `aliasSuggestions(doc, name, type, query)`, `addLightDarkPatch(doc)`, `newAxisPatch(doc)`, `renamePatch…`). Contrato entre T9 y T10:
  ```tsx
  <VariableCell name="jav.ink" variable={v} axis={axis /* ThemeAxis | null */} mode={mode /* ThemeMode | null: null = «Sin tema» */} />
  <AxisMenu axis={axis} />          // botón «…» + menú + diálogo
  <ModeHeader axis={axis} mode={mode} index={i} /> // botón de columna + menú + diálogo
  ```
- `features/inspector/ThemeSection.tsx` (nuevo) y `Inspector.tsx` (monta la sección tras la del nombre en frames e instancias; pasa `modes={modesAt(doc, id)}` a sus `ColorInput`). `ui/fields.tsx`: `ColorInput` acepta `modes?: ThemeModes` para la muestra.

## Tareas
Los roles de constructor son `ux`, `ui` y `motion`; el trabajo de núcleo y servidor lo hace `ui` (jav-ui-engineer, opus). `core/*`, `server/*`, `services/net.ts` y `ui/fields.tsx` están asignados a una sola tarea cada uno.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ui | Modelo: tipos de temas, `Variable.axis/values`, `NodeProps.theme`, validadores de ids/nombres, esquemas zod (variables con alias, ejes, `theme`), `validateDocument` y `repairDocument`; prueba de que un documento antiguo valida y no cambia | `src/core/model/types.ts`, `src/core/model/safe.ts`, `src/core/model/schema.ts`, `tests/core/model/schema.test.ts` (nuevo), `tests/core/model/safe.test.ts` | — |
| T2 | ui | `applyVariablesPatch` (ejes, cambio de predeterminado, borrados, alias, ciclos, limpieza de `theme` en nodos, avisos, resumen), `aliasTarget`, `aliasProblem`, `themeId`, `isDarkMode` | `src/core/model/themes.ts` (nuevo), `tests/core/model/themes.test.ts` (nuevo) | T1 |
| T3 | ui | Resolución por modo y alias, `render/theme.ts`, `nodeStyle` con modos, instancias combinan `theme` | `src/core/render/resolve.ts`, `src/core/render/theme.ts` (nuevo), `src/core/render/style.ts`, `tests/core/render/theme.test.ts` (nuevo), `tests/core/render/style.test.ts` | T1 |
| T4 | ui | Validación de `theme` al final del lote y raíz `themes` en deltas | `src/core/operations/ops.ts`, `src/core/operations/documentDelta.ts`, `tests/core/operations/ops.test.ts`, `tests/core/operations/documentDelta.test.ts` | T1 |
| T5 | ui | Kits Jav y shadcn con Claro/Oscuro, documentos nuevos con `themes`, `importKit` con parche de temas | `src/core/library/starter.ts`, `src/core/library/shadcn.ts`, `src/core/library/kits.ts`, `tests/core/library/kits.test.ts` | T1 |
| T6 | ui | Exportación: HTML con modos efectivos; `themeCss` con bloques por modo, alias redeclarados, `.dark` y `auto`; `data-theme-*` en TSX. Compilar de verdad con Vite + Tailwind v4 y comparar con `jav_screenshot` | `src/core/export/exportHtml.ts`, `src/core/export/exportReact.ts`, `tests/core/export/export.test.ts` | T3, T2 (`isDarkMode`) |
| T7 | ui | Servidor: `setVariables`/`batch`/`getVariables`/`getState`/`importKit` con temas, `DocStore.setVariables`, mensaje WS `variables` con `themes` | `src/server/api/rpc.ts`, `src/server/storage/documents.ts`, `src/server/editor/messages.ts`, `tests/server/api/rpc.test.ts`, `tests/server/storage/documentsCache.test.ts` | T2, T5 |
| T8 | ui | Canvas: contexto de modos heredados y repintado por subárbol | `src/editor/features/canvas/themeModes.tsx` (nuevo), `src/editor/features/canvas/NodeView.tsx` | T3 |
| T9 | ui | Panel Variables: contenedor, bloque «Temas», secciones por eje con columnas, scroll con columna fija, filas y acciones (incl. «Cambiar tema de $x»), «Añadir eje», formulario con «Tema»; `setVariables` con `themes` | `src/editor/features/inspector/VariablesPanel.tsx`, `src/editor/features/inspector/VariableTable.tsx` (nuevo), `src/editor/services/net.ts` | T2, T3 |
| T10 | ux | Celdas (propia, heredada, alias, roto), edición en el sitio, combobox de alias accesible, errores con copy exacto; menús de eje/modo y diálogo de renombrar; modelo puro con pruebas | `src/editor/features/inspector/VariableCell.tsx` (nuevo), `src/editor/features/inspector/ThemeMenus.tsx` (nuevo), `src/editor/features/inspector/variablesModel.ts` (nuevo), `tests/editor/features/inspector/variablesModel.test.ts` (nuevo) | T2, T3 |
| T11 | ux | Inspector: sección «Tema» (heredado/explícito, quitar), `ColorInput` con modos del nodo | `src/editor/features/inspector/ThemeSection.tsx` (nuevo), `src/editor/features/inspector/Inspector.tsx`, `src/editor/ui/fields.tsx` | T3 |
| T12 | ux | Agentes: esquema y descripciones MCP, `OPS_REFERENCE`, guía `themes` y línea en `workflow`; skill pública y AGENTS.md (convención «Valores `$nombre`… por modo; alias») | `src/server/mcp.ts`, `src/server/api/guidelines.ts`, `skills/jav-design/SKILL.md`, `AGENTS.md` | T2 (contrato del parche) |
| T13 | motion | Revisar movimiento: pop-in de menús/listbox/diálogos, hover de filas y celdas, nada animado en el canvas, reduced motion | (solo clases) `VariablesPanel.tsx`, `VariableTable.tsx`, `VariableCell.tsx`, `ThemeMenus.tsx`, `ThemeSection.tsx` | T9, T10, T11 |
| T14 | ui | Estados de ui-shots con comprobaciones (lista abajo); actualizar la línea de estados de jav-app-ui y documentar en jav-app-ux el patrón «Tabla de variables con temas» | `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md` | T6, T7, T8, T9, T10, T11 |

Fase A: T1 · Fase B en paralelo: T2, T3, T4, T5 · Fase C en paralelo: T6, T7, T8, T9, T10, T11, T12 · Fase D en paralelo: T13, T14.

(T9 y T10 comparten solo el contrato de props de arriba, no archivos: en la fase C compilan juntos. T12 depende del contrato de T2 y no toca código ejecutable más allá del esquema zod del MCP.)

### Pruebas (en `tests/`, `node:test`)
- `core/model/schema.test.ts` (T1): variable antigua `{type,value}` sigue validando y `repairDocument` no cambia nada en un documento sin temas (igualdad profunda); alias en número y texto; `values` sin `axis` rechazado; ids de eje/modo inválidos y `__proto__`; >4 ejes, 0 o >8 modos; `theme` con eje desconocido falla en `validateDocument` y `repairDocument` lo quita (también en overrides); variable con eje inexistente pierde `axis/values` pero conserva `value`.
- `core/model/themes.test.ts` (T2): crear eje y variables en el mismo parche; alias a variable creada en el mismo parche; ciclo `a→b→a` y autoalias con su mensaje; tipo distinto; destino inexistente; borrar variable aliada → warning; borrar modo limpia `values` y `theme` de nodos (y `changedNodes`); «Usar como predeterminado» intercambia `value`/`values`; borrar eje; `themeId("Móvil", ["movil"])` = `movil-2`; `isDarkMode`; el documento de entrada no se muta.
- `core/render/theme.test.ts` (T3): `defaultModes`; herencia frame → hijo → nieto; instancia combina `theme` por eje con la raíz del componente; `modesAt("inst/hijo")`; `resolveValue` por modo, heredado, alias encadenado con modos, ciclo/profundidad 9 → `undefined`; `nodeStyle(doc, frameOscuro…)` pinta el hijo con el valor oscuro; `applyTheme` conserva identidad.
- `core/operations/ops.test.ts` (T4): `update { theme }` válido; eje/modo inexistente → error con el mensaje; documento sin temas → mensaje que remite a `jav_set_variables`. `documentDelta.test.ts`: delta con `themes` ida y vuelta.
- `core/library/kits.test.ts` (T5): kits con `themes`; toda variable con `axis` apunta a un eje del kit; `values.oscuro` en todos los colores; contraste AA de ink/paper y muted/surface en Oscuro (función de luminancia en la prueba); `importKit` en documento sin temas devuelve el eje; en documento con «Modo» de otros modos añade los que faltan.
- `core/export/export.test.ts` (T6): **criterio «hecho cuando»**: documento con frame `theme: {modo: "oscuro"}` → `exportHtml` contiene el color oscuro en el hijo y el claro en un frame hermano; `themeCss` contiene `[data-theme-modo="oscuro"], .dark {` con los colores oscuros, el alias redeclarado como `var(--color-…)` en ese bloque y `@media (prefers-color-scheme: dark)` con `[data-theme-modo="auto"]`; `exportReact` del frame lleva `data-theme-modo="oscuro"` y `dark`; exportar un hijo de un frame oscuro lleva también el atributo; un nombre de modo con `*/` no rompe el comentario.
- `server/api/rpc.test.ts` (T7): `setVariables` con `themes` y alias; error de ciclo no cambia el documento; `warnings` al borrar destino; `getVariables` devuelve `themes`; `getState.themes`; `importKit` shadcn en documento sin temas crea el eje en el mismo commit (un `undo` lo revierte todo).
- `editor/features/inspector/variablesModel.test.ts` (T10): `parseCellInput` (hex, número, texto, `$alias`, errores con copy exacto); `cellState` (propio, heredado, alias, roto); `aliasSuggestions` excluye la propia y las que crean ciclo, máx. 8, mismo tipo; `addLightDarkPatch` pasa los colores sin eje al eje nuevo.

### Estados de `scripts/ui-shots.ts` (T14)
Cada uno siembra por RPC en el servidor aislado y comprueba con `expect`:
- `variables` (actualizar `about`): documento inicial ya con eje «Modo» → comprobar cabeceras de columna «Claro» y «Oscuro».
- `variables-themes-empty`: `setVariables { themes: { modo: null } }` → bloque «Temas» con botón «Añadir claro y oscuro».
- `variables-add-themes`: desde el anterior, clic en «Añadir claro y oscuro» → aparecen las columnas y `jav.ink` está en la sección «Modo».
- `variables-alias`: crea `blue.600` y `color.primary = "$blue.600"` y un alias roto → texto `→ blue.600` y un `Unlink` con tooltip «Alias roto…».
- `variables-cell-combobox`: edita la celda Oscuro de `jav.ink`, escribe `$jav.` → `role="listbox"` visible con ≤ 8 opciones.
- `variables-cell-error`: escribe `$jav.space.md` en una celda de color → mensaje «$jav.space.md es un número, no un color».
- `variables-modes-scroll`: añade modos «Sepia» y «Alto contraste» y estrecha el panel a 320 → la sección tiene `scrollWidth > clientWidth`, la columna de nombre es `sticky`, y `document.documentElement.scrollWidth <= innerWidth`.
- `variables-axis-menu`: menú «Opciones del eje «Modo»» abierto.
- `inspector-theme`: frame seleccionado → sección «Tema» con «Heredado · Claro».
- `inspector-theme-menu`: menú «Tema: Modo» abierto con «Oscuro».
- `theme-frame-dark` (criterio «hecho cuando»): `update { theme: { modo: "oscuro" } }` en `jav-dashboard` → `getComputedStyle` de un texto hijo da el `color` de `jav.ink` en Oscuro (rgb(244, 243, 239)) y un frame hermano sigue en claro; captura del frame.
- `theme-instance-dark`: instancia de `jav-button` dentro del frame oscuro → su fondo/texto resuelven en Oscuro.
- `inspector-theme-child`: hijo del frame oscuro seleccionado → «Heredado · Oscuro».

## Criterios de aceptación
- [ ] Documentos existentes abren igual: `validateDocument` sin errores y sin `dropped` en `documents/` copiados, y el JSON guardado no gana claves si no se toca nada (`schema.test.ts`).
- [ ] Variables con valor por modo y varios ejes; el primer modo es el predeterminado; un modo sin valor hereda. Alias en los tres tipos, encadenados y por modo; ciclos, autoalias y tipos distintos rechazados con el copy indicado.
- [ ] **Hecho cuando:** poner un frame en Oscuro desde el Inspector repinta todo su subárbol (incluidas instancias) en el canvas y en `jav_screenshot`, y `exportHtml` del frame y `exportReact` + `theme.css` compilado con Vite + Tailwind v4 se ven igual que la captura (comparación manual documentada en el informe de T6). Pruebas `export.test.ts` y estado `theme-frame-dark`.
- [ ] Panel Variables: columnas por modo, heredado/alias/roto distinguibles sin color (texto «→», icono `Unlink`), edición en el sitio con combobox accesible (teclado completo), scroll horizontal con columna fija a 320 px sin desbordar la página. Capturas `variables*` sin errores de JS.
- [ ] Inspector: sección «Tema» solo con ejes, «Heredado · X» correcto en hijos, «Quitar tema». Capturas `inspector-theme*`.
- [ ] MCP: `jav_set_variables` crea ejes y variables con tema y alias en una llamada; `jav_get_variables`/`jav_get_state` devuelven `themes`; `jav_batch_design` acepta `theme`; `jav_get_guidelines("themes")` existe. `npx tsx scripts/smoke-mcp.ts` sigue pasando.
- [ ] Kits Jav y shadcn (y documentos nuevos) traen Claro/Oscuro con AA en Oscuro; importar un kit en un documento con temas no pisa variables ni duplica ejes.
- [ ] Todo cambio de temas/variables es un solo commit y se deshace con ⌘Z.
- [ ] `npm run typecheck && npm test` limpios (incluye `architecture.test.ts`: `core/render/theme.ts` y `core/model/themes.ts` no importan nada fuera de `core`).
- [ ] Revisión de seguridad aprobada sobre selectores/atributos generados, claves reservadas y límites.
- [ ] Skills y AGENTS.md actualizados en el mismo cambio (T12, T14).

## Preguntas abiertas
Ninguna bloquea. Decisiones tomadas que se pueden revertir con poco coste:
1. **Un eje por variable** (D2). Alternativa descartada: matriz eje × modo por variable (columnas combinatorias, ilegible a 340 px). Si se necesita, otra spec.
2. **Predeterminado = primer modo**, sin campo `default` (D1). Se cambia con «Usar como predeterminado».
3. **«Añadir claro y oscuro» mueve todos los colores sin eje al eje nuevo** (A.2). Sin cambio visible porque Oscuro hereda; evita 50 clics. Si se prefiere no moverlos, se quita de `addLightDarkPatch`.
4. **`@media (prefers-color-scheme: dark)` solo con `data-theme-modo="auto"`** (D5), para no oscurecer proyectos claros al importar el tema. Si se quiere que siga al sistema por defecto, se cambia el selector a `:root:not([data-theme-modo])`.
5. **Borrar una variable aliada se permite con aviso** (D3), coherente con borrar una variable usada por nodos.
6. **Tema por página y en selección múltiple** quedan fuera; el fondo de página usa los modos predeterminados.
7. Los valores oscuros de shadcn se deben verificar contra su documentación actual (`ctx7`) al implementar T5; los de Jav son propuesta de diseño y los valida la prueba de contraste.
