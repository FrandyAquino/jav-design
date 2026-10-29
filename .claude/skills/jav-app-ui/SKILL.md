---
name: jav-app-ui
description: Sistema visual de la interfaz de Jav Design (el editor en src/editor, no los diseños del canvas) — tokens, escala tipográfica, espaciado, radios, alturas de controles, primitivas reutilizables y reglas de calidad. Úsalo al construir, cambiar o revisar cualquier pantalla, panel, menú o control del editor.
user-invocable: false
---

# UI de Jav Design (chrome del editor)

Estética: herramienta profesional oscura, densa pero respirable, precisa. Referentes: Figma, Linear, Pencil. Nada decorativo: cada píxel de color comunica estado o jerarquía.

## Tokens (src/editor/styles.css → clases Tailwind)
| Uso | Token / clase |
|---|---|
| Fondo de la app | `bg-canvas` #101014 |
| Lienzo de diseño | `--color-stage` #2e2e35 con puntos `--color-stage-dot` #3c3c45 (se ocultan si la cuadrícula baja de 8 px). Texto sobre el lienzo: `text-muted-hi` (muted no llega a AA) |
| Scroll | pulgar #44444f (hover #5a5a67), pista transparente: distinto del panel y del lienzo |
| Paneles | `bg-panel` #17171c · elevado/hover/activo `bg-panel-hi` #2a2a33 |
| Campos | `bg-field` #222229 |
| Bordes y divisores | `border-line` #2a2a32 (1 px, nunca más gruesos) |
| Texto | `text-fg` principal · `text-muted` secundario · `text-muted-hi` secundario sobre `bg-panel-hi` |
| Acción / selección / foco | `accent` #0362F3 (azul de marca): fondo de primario, selección, herramienta activa, bordes de selección y anillo de foco. Una acción primaria por zona |
| Hover del primario | `accent-hi` #1A6CF5: `hover:bg-accent-hi` en botones `bg-accent` (nunca `hover:brightness-110` ni `hover:bg-accent/90`) |
| Texto/icono de selección o enlace | `accent-soft` #6AA3FF: texto pequeño seleccionado, chips de id, enlaces, `Check` de la opción activa |
| Componentes Jav | `component` #b98cff · agentes externos `agent` #ff7a45 |
| Estados | `ok` #1fb98a · `danger` #ff5a6a |
| Roles del chat | `role-ui` violeta #A78BFA · `role-ux` turquesa #2DD4BF · `role-critic` ámbar #F5B042 |

### Texto sobre fondos de color (contraste)
- `accent` como texto sobre panel da 3,4:1: vale para bordes, anillos y fondos, **no** para texto ni iconos pequeños. Usa `text-accent-soft` (7,1:1 sobre panel, 6,3:1 sobre `bg-accent/15`).
- Texto blanco solo sobre `bg-accent` (5,2:1) o `bg-accent-hi` (4,7:1).
- Sobre `bg-agent` o `bg-component` el texto es `text-canvas` (7,3:1 y 7,5:1); blanco ahí no llega a AA (2,5:1 sobre component).
- Selección suave en listas: `bg-accent/15` (no `/18` ni otras opacidades) + `text-fg` o `text-accent-soft`.

Nunca escribas hex sueltos en componentes: si falta un color, añade el token en `@theme` y justifícalo.

## Marca (src/editor/public/brand)
- Iconos "J": `icon-dark-{16,32,64,180,192,512}.png` (fondo oscuro, uso por defecto en el editor) e `icon-light-*` (para superficies o pestañas oscuras donde el oscuro no contrasta).
- Wordmark "Jav": `wordmark-light.png` (letras blancas, sobre fondos oscuros) y `wordmark-dark.png` (letras grafito, sobre fondos claros).
- Azul de marca ≈ #0362F3. Muéstralo siempre a 1× o 2× de un tamaño de archivo existente; no estires PNG pequeños.

## Tipografía (Inter Variable)
- Escala: **11** (mínimo absoluto: metadatos, chips) · **11.5** (mono de valores) · **12** (cuerpo de panel, controles) · **12.5–13** (mensajes, títulos de sección) · **15** (título de estado vacío). Nada por debajo de 11 px.
- Pesos: 400 cuerpo, 500 controles/labels activos, 600 títulos de sección. No uses 700 en el chrome.
- `tabular-nums` en números que cambian (zoom, medidas, contadores). `font-mono` solo para ids, hex, tokens `$var` y teclas en texto corrido.
- Tecla dentro de una frase: `<kbd className="rounded border border-line px-1 font-mono text-[11px] text-muted-hi">F</kbd>` (AA sobre `bg-panel`/`bg-canvas`).

## Espaciado, tamaños y forma
- Escala 4/8: 2, 4, 6, 8, 10, 12, 16, 20, 24. Padding de panel `px-3`/`px-4`; secciones `py-3.5` con `border-b border-line`.
- Alturas: barras de panel `h-10` (pestañas) / `h-11` (sub-cabeceras); controles `h-7` (densos, inspector) u `h-8` (barras, buscador, píldoras); filas de lista ≥ 28 px.
- Radios: `rounded-md` controles · `rounded-lg` filas/botones de icono · `rounded-xl` menús y tarjetas · `rounded-full` píldoras, chips y botón de envío · `rounded-[22px]` solo el compositor del chat.
- Iconos lucide: 12 (en filas densas), 13–15 (botones), 16–17 (acciones principales). Mismo color que el texto que acompañan.

## Primitivas (reutiliza antes de crear)
- `ui/Popover.tsx`: menús accesibles (aria, foco, flechas, Esc en captura, `anchored`, `side`, `role`). Por defecto `role="menu"`: opciones con `role="menuitem" | "menuitemradio" | "menuitemcheckbox"`. Si el popover contiene un formulario (crear documento, renombrar), usa `role="dialog"` con `label`: el disparador lleva `aria-haspopup="dialog"`, las flechas no se interceptan y Tab recorre los campos. Nunca un `<select>` nativo en el chrome cuando hay que mostrar más que texto: usa Popover con `menuitemradio`.
- Opción no disponible en un menú: `aria-disabled="true"` (no `disabled`, para que siga recorriéndose con flechas y muestre su tooltip), `opacity-50 cursor-not-allowed`, `data-tip` con el motivo; activarla no hace nada.
- `ui/Tooltip.tsx`: capa global de tooltips (`<TooltipLayer />`, montada una vez en `app/App.tsx`, portal a `body`, delegación de eventos). No envuelvas nada: basta con atributos.
  - Texto: **siempre `data-tip="…"`; nunca `title` en el chrome** (saldría el nativo duplicado). Condicional: `data-tip={motivo ?? undefined}`. Sin `data-tip`, un botón de solo icono usa su `aria-label`. La capa solo lee atributos: nunca escribe `title` ni `aria-label`. Si topa con un `title` (componente no migrado, p. ej. `AgentPresence`), no lo toca y no muestra el suyo: queda el nativo.
  - Nombre accesible propio e independiente del tooltip: todo botón de solo icono lleva `aria-label`; un indicador sin texto (punto de conexión) lleva `role="img"` + `aria-label`. La capa enlaza el texto como `aria-describedby` en el elemento enfocado solo si añade algo a su nombre (compara sin puntuación ni mayúsculas).
  - Atajo: `aria-keyshortcuts="Shift+Meta+Z"` → chip «⇧⌘Z» (en Windows/Linux «Ctrl+Mayús+Z»). Nunca el atajo entre paréntesis en el texto. Atajos que solo valen en contexto (Enter en un campo): `data-tip-key="↵"`, no `aria-keyshortcuts`.
  - Botones que pueden estar `disabled`: `data-tip` con el motivo. Chromium (Chrome y Electron) sí emite `pointerover` en un `disabled`, así que el tooltip sale (comprobado en `tip-e2e`); no hace falta envolverlo. Opciones de menú no disponibles: `aria-disabled`, no `disabled`.
  - Atajos en el texto, no: «Borrar $x. Se puede deshacer», no «Se deshace con ⌘Z» (el chip es solo para el atajo del propio control).
  - Opciones: `data-tip-side="bottom"` (arriba por defecto; si no cabe, al contrario), `data-tip-off` para excluir un elemento y sus hijos. Nunca sale sobre `[data-jav-id]` (contenido del lienzo), al enfocar campos de texto, al recorrer un menú con flechas (salvo opción no disponible o texto truncado), ni si el texto visible ya dice lo mismo (salvo truncado o con atajo).
  - Estilo: `bg-panel-hi` con borde `muted/20`, texto 12 px `text-fg`, chip `kbd` 11 px `text-muted-hi` con borde, `rounded-md`, máx. 240 px con salto de línea, 8 px del elemento y 8 px de margen al viewport.
  - Regla: **todo botón de solo icono lleva tooltip** (`data-tip` + `aria-label`) y, si tiene atajo, `aria-keyshortcuts`. Textos cortos en sentence case: verbo + objeto («Nuevo documento», «Ajustar a pantalla»); el estado va tras un punto («Siguiendo al agente. Clic para dejar de seguir»).
  - `hideTooltip(el?)` lo oculta desde código (Popover lo llama al abrir y al devolver el foco al disparador).
- `ui/Toast.tsx` + `state/toasts.ts`: avisos genéricos (no saben de borrados). `<ToastLayer />` va una vez dentro de `<main>` tras `<Toolbar />`: `absolute bottom-16 left-1/2 -translate-x-1/2 z-30`, columna `gap-2`, el más nuevo abajo, contenedor `pointer-events-none` y cada aviso `pointer-events-auto`. Se usan desde código: `pushToast({ message, tone: "info" | "confirm", actions, duration, group?, hint?, announce?, tip?, onClose? })` → id; `dismissToast(id)`; `toastInGroup(group)`.
  - Reglas: máx. 3 (sale el más antiguo); mismo `group` (o `id`) sustituye; `onClose` se llama una vez al salir por cualquier motivo (cerrar, caducar, acción, sustitución). Una acción cierra el aviso tras ejecutarse. `duration` en ms (0 = no caduca); el plazo se pausa con el puntero encima o el foco dentro (un `setTimeout` con el resto, nunca `setInterval`).
  - Accesibilidad: región `role="region" aria-label="Avisos"` con un `role="status" aria-live="polite"` `sr-only` siempre montado que lee `announce ?? message` del último. Nunca roba el foco; se alcanza con Tab tras el canvas. Acción con atajo: `keyshortcuts: "Meta+Z"` → `aria-keyshortcuts` + `data-tip` (chip ⌘Z). Esc en captura solo si hay un aviso `confirm` (lo cierra y consume el evento); si no, Esc sigue a quien le toque.
  - Forma (copia la del aviso de error de arriba): `rounded-lg border border-line bg-panel py-1.5 pr-1.5 pl-3 text-[12px] shadow-xl max-w-[min(480px,calc(100%-24px))]`, texto `truncate` (completo en `tip`), `hint` 11 px `text-muted` con teclas entre acentos graves pintadas como `<kbd>`. Acción `h-7 px-2.5 font-medium text-accent-soft hover:bg-panel-hi`; cerrar `size-6` `X` 13 «Cerrar aviso». `confirm`: `border-danger/40`, sin cerrar, acción `tone: "danger"` `bg-danger text-canvas` (blanco no llega a AA) y las demás `text-fg`. Entra con `animate-pop-in origin-bottom`, sale al instante. Errores del servidor: siguen en el aviso rojo de arriba (`showError`, `role="alert"`).
- `ui/ResizeHandle.tsx`: `usePanelWidth(key, inicial, min, max)` + `<ResizeHandle>` para paneles laterales.
- `ui/fields.tsx`: `Section`, `Grid`, `Field`, `TextInput`, `TextArea`, `NumberInput`, `SizeInput`, `ColorInput`, `Segmented`, `ToggleGroup`, `SelectInput`, `Switch`, `useDraft`.
  - `Section`: si `children` está vacío no pinta el cuerpo ni su margen (queda solo la cabecera con su acción: «Borde» o «Sombra» sin valor). Inspector, tras «Borde»: «Apariencia» (Radio, Opacidad; sin acción) y «Sombra» (`+`/`−` en la cabecera; con sombra Y, Desenfoque y color). No existe «Efectos».
  - `Field`: etiqueta `min-w-4` (no `w-4`): una letra (X, W, T, LH) o una palabra visible («Gap», «Padding», «Radio», «Opacidad»), nunca glifos («↔», «|o|», «%»). La explicación va en `title` (sale como `data-tip`).
  - `Segmented`: una opción, `radiogroup` + `radio`/`aria-checked`, una parada de Tab y flechas; pásale `label`. Las opciones pueden ser icono 12 + texto 11 px (dirección: «Libre», «Horizontal», «Vertical»); solo icono → `title` como nombre.
  - `ToggleGroup`: conmutadores de icono con selección múltiple, `aria-pressed`; `requiredTitle` impide apagar el último.
  - `SelectInput({ label, value, options, onChange })`: `label` obligatorio (nombre del menú: «Alinear», «Justificar», «Peso de la fuente»). Disparador con aspecto de campo (texto truncado + chevron 12, `aria-expanded:border-accent`) y `Popover` `role="menu"` `align="left"` (`w-full min-w-[150px]`) con opciones `menuitemradio` `h-7`, activa `bg-panel-hi` + `Check` 12 `text-accent-soft`. Elegir cierra; Esc cierra sin cambiar. Úsalo en vez de `<select>` (quedan nativos solo los de `SizeInput` y variables de `ColorInput`, pendientes).
  - `Switch({ label, checked, onChange, tip })`: on/off booleano; **nunca casillas nativas** en el chrome. Toda la fila es un `<button role="switch" aria-checked>` `h-7`, texto `text-muted hover:text-fg` a la izquierda (`truncate`) y pista `h-4 w-7` a la derecha (apagada `bg-field ring-1 ring-inset ring-line`, hover `ring-muted/40`; encendida `bg-accent`), bolita `size-3` `bg-muted-hi` → `translate-x-3 bg-white` (150 ms `ease-jav-out`). La fila es `-mx-1.5 px-1.5 self-stretch` para que el anillo de foco no pegue al texto ni a la pista. Es un `button` nativo: Espacio/Enter lo activan sin código propio porque el lienzo no intercepta Espacio cuando el destino es `button`, `[role=switch]`, `[role^=menuitem]`, `[role=radio]`, `[role=tab]`, `[role=option]`, `a[href]` o `summary` (solo panea sobre el lienzo y destinos no activables). Nombre accesible = texto visible; `tip` explica qué hace.
- `features/agent/markdown.ts` (puro, probado en `tests/editor/features/agent/markdown.test.ts`): `parseMarkdown(text)` → bloques `code` (``` sin interpretar), `id` (párrafo que es solo un id → chip), `heading` (`#`–`###` → `<p>` `font-semibold`), `para` (líneas con `<br>`) y `list` (`-`/`*`/`•` → `ul`; `1.`/`1)` → `ol` con `start` si ≠ 1). Las listas se detectan por línea, también sin línea en blanco tras una introducción; una línea con 2+ espacios continúa el ítem; cambiar viñeta↔número abre otra lista. `parseCritique(text)` → `verdict`, `structured` y `segments` (texto y hallazgos en su orden). Hallazgo = línea numerada o viñeta cuya severidad es `[alta]`/`[media]`/`[baja]`; la forma `alta:` solo cuenta en ítems numerados, así «- Media: 5 px» no es hallazgo (sin distinguir mayúsculas); `structured` con ≥ 1 severidad o ≥ 2 numerados que sean casi todo el mensaje. `AgentChat` solo mapea a JSX (`inline()`, chips): no crea enlaces ni usa `dangerouslySetInnerHTML`.
- Estado global en `state/store.ts` (zustand). Selectores de zustand deben devolver valores estables (strings, ids, objetos ya existentes): nunca construyas objetos nuevos dentro del selector (provoca bucles de render, error React #185).

## Estados de interacción (todos los controles)
- hover: `hover:bg-field` o `hover:bg-panel-hi` + `hover:text-fg`.
- foco de teclado: anillo global (`@layer base`, 2 px accent). No lo quites; si un control lo dibuja distinto, usa `focus-visible:` explícito. Dentro de menús y listas con fondo, un solo anillo interior: `focus-visible:outline-offset-[-2px]`.
- activo/seleccionado: `bg-panel-hi text-fg` o acento suave `bg-accent/15 text-accent-soft`.
- deshabilitado: `disabled:opacity-40` + `cursor-not-allowed`, y `data-tip` que explique por qué.
- Acciones solo-hover (borrar, copiar) también visibles con `focus-visible:opacity-100`.

## Calidad mínima antes de entregar
- Contraste AA: `text-muted` sobre `bg-panel`/`bg-field` sí; sobre `bg-panel-hi` usa `text-muted-hi`. Texto de acento pequeño: `text-accent-soft`. Ver "Texto sobre fondos de color".
- Nada se corta ni desborda a los anchos mínimos (capas 200, panel derecho 320: un solo ancho `usePanelWidth("right", 340, 320, 680)` para Diseño, Variables y Agente, así cambiar de pestaña no mueve el canvas): `min-w-0` + `truncate` en filas flex, `data-tip` con el texto completo (la capa solo lo muestra si de verdad está cortado).
- Copy en español, frases cortas, verbos concretos ("Exportar React", no "Aceptar"). Tooltips: texto «Deshacer» + `aria-keyshortcuts="Meta+Z"` (el chip ⌘Z lo pone la capa), nunca "Deshacer (⌘Z)".
- Verifica con capturas reales: `npx tsx scripts/ui-shots.ts --states <estados>` y mira los PNG. Estados del Inspector: `inspector-frame` (switches, Gap/Padding, dirección), `inspector-frame-lower` (Apariencia, Sombra vacía, Reutilizable), `inspector-select-menu`; chat: `agent-markdown`, `agent-markdown-away`; vacíos: `canvas-empty`, `canvas-empty-agent`, `canvas-empty-created`.
