---
name: jav-app-ui
description: Sistema visual de la interfaz de Jav Design (el editor en src/editor, no los diseños del canvas) — tokens, escala tipográfica, espaciado, radios, alturas de controles, primitivas reutilizables y reglas de calidad. Úsalo al construir, cambiar o revisar cualquier pantalla, panel, menú o control del editor.
user-invocable: false
---

# UI de Jav Design (chrome del editor)

## Fuentes vigentes para el refactor de escritorio

Lee `DESIGN.md`, `docs/design/specialists.md`, [jav-arc-ui](../jav-arc-ui/SKILL.md) y la [procedencia Arc](../../../src/editor/ui/arc/PROVENANCE.md). La fuente implementada es `src/editor/design-system/arc-foundation.css` y `arc-bridge.css`, junto a las primitivas reales de `src/editor/ui/arc/` y sus fachadas Jav. Las recetas por spec están en `references/` y son históricas: conserva sus contratos funcionales y escenarios, pero no copies sus hex, clases, radios o tiempos si difieren de Arc vigente. No reintroduzcas `layerStack`, diálogos paralelos ni CSS de demos retiradas.

Estética: la de Arc integrada en el chrome (superficies neutras, densidad de herramienta profesional, cada color comunica estado o jerarquía). El movimiento usa `src/editor/ui/arc/motion-tokens.ts` (tabla canónica) y `ui/useReducedMotion.ts`; los detalles operativos están en `docs/sprints/arc-chrome.md`.

Preserva el logo Jav, todas las funciones y la tipografía de los documentos. El catálogo `core/library/arc` contiene nodos para diseños; no es la biblioteca React del chrome. Las fuentes Pro permanecen en el producto final, fuera de kits/exportaciones/MCP de componentes.

## Tokens semánticos vigentes

Foundation contiene los temas; bridge adapta densidad, marca y aliases Jav. Consume tokens del componente y evita hex o sobrescrituras locales. Esta tabla describe relaciones, no una paleta congelada:

| Uso | Fuente/alias |
|---|---|
| Superficies | `--surface` → `--color-panel`; `--surface-muted` → `--color-panel-hi` y `--color-field` |
| Texto | `--foreground` → `--color-fg`; `--text-muted` → `--color-muted` |
| Divisores | `--border` → `--color-line` |
| Control y selección | `--control-on` → `--color-accent`; `--accent` → `--color-accent-soft` |
| Geometría | `--control-height-*`, `--radius-control/panel/surface` en bridge |
| Lienzo y estado | Tokens Jav específicos de canvas, componentes, agentes y estados; no reasignarlos para decorar el chrome |

### Contraste y estados

Mide colores calculados en ambos temas y acentos, con fondo real y composición alfa. No reutilices ratios históricos de otra paleta. Texto normal requiere 4.5:1, texto grande 3:1; límites/estados visuales esenciales, 3:1 según WCAG aplicable. Foco debe ser visible y no quedar tapado; selección, error y estado no dependen solo del color. Comprueba disabled, hover, selected y focus con contenido real.

Si falta un token, amplía la fuente central con una función semántica explícita. No conviertas todos los paneles en tarjetas ni todas las acciones en botones primarios.

## Marca (src/editor/public/brand)
- Logo (carpetas coral/naranja con la «J» grafito): `jav-design-{16,32,64,128,180,256,512}.png`, generados desde `assets/brand/jav-design-logo-source.png` (proceso en `assets/brand/README.md`). Es multicolor con alfa: no lo recolorees, no le pongas fondo ni lo estires; usa 1× o 2× de un tamaño existente. La interfaz pequeña usa 64 px.
- `icon-dark-*`/`icon-light-*` son el mismo logo con nombres antiguos, solo por compatibilidad; no los uses en código nuevo. Ya no hay wordmark «Jav» ni azul de marca.

## Tipografía del chrome

- `--font-body`: **Google Sans Flex**, con Inter Variable y system-ui como fallback. Reutiliza la fuente distribuida y los tokens; no cambia las fuentes de nodos/documentos ni su exportación.
- Texto de campo actual: `--text-field` 13 px. Usa la escala semántica implementada para títulos, cuerpo y metadata; no comprimas todo a 11 px para ganar espacio.
- Pesos habituales: 400 cuerpo, 500 controles, 600 títulos. `tabular-nums` en medidas/contadores; mono solo para código, IDs, hex y teclas.
- Verifica carga real de la fuente, truncado, zoom de texto y nombres largos. El nombre CSS no acredita que el archivo cargó ni que sea idéntico a una versión concreta de Gemini.

## Espaciado, tamaños y forma

- Usa la escala central de espaciado y CSS Modules; no acumules overrides para conservar recetas antiguas.
- Alturas actuales de control en bridge: small 28, medium 34, large 40 px; puntero grueso eleva small/medium a 36/40 px. El área interactiva y la separación deben cumplir el criterio de tamaño de objetivo aplicable; no confundir icono con hit target.
- Radios de control/panel/superficie: 8/12/16 px mediante tokens. No recrear el compositor de 22 px ni redondear cada fila por una receta histórica.
- Iconos Lucide consistentes y ópticamente alineados; tamaño según contexto del control. Etiqueta accesible para acciones de solo icono.

## Primitivas (reutiliza antes de crear)
- `ui/Popover.tsx`: fachada Jav sobre Arc/Radix con portales, `anchored`, `side`, callbacks y roles compatibles. Menús usan `menuitem`, `menuitemradio` o `menuitemcheckbox`; formularios usan `role="dialog"` y `label`, con disparador `aria-haspopup="dialog"`. Los menús se portalan al modal activo cuando corresponde. Obtén el disparador mediante `popoverTriggerOf(element)`, que usa ID estable; no mediante siblings/parent DOM. La pila histórica `layerStack.ts` fue retirada. Verifica Escape del overlay más interno, restauración del foco y reapertura durante salida, sin añadir listeners globales paralelos.
- `ui/EditorDialog.tsx`: fachada común para presencia, foco y Escape. Declara título/descripción, foco inicial y retorno, cancelación y política de busy. Conserva identidad del documento/objeto y borrador ante errores; cerrar no confirma una mutación.
- `ui/arc/`: Button, Tabs, SearchField y otras primitivas reales. Usa su API local; los bloques Pro conservados son CSS adaptado a lógica Jav, no pantallas demo completas. Reutiliza `ui/fields.tsx` para borradores/confirmación del inspector y `ui/useReducedMotion.ts` para SO más preferencia Jav.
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
- `ui/panelControls.ts`: `panelField` (select, textarea e input nativos), `panelButton` (`data-primary` y `data-quiet`) y `panelLabel` para secciones con borrador propio. No escribas clases sueltas para esos controles. Los archivos se eligen con `ui/FileField.tsx`.
  - `Section`: si `children` está vacío no pinta el cuerpo ni su margen (queda solo la cabecera con su acción: «Relleno», «Borde» o «Efectos» sin valor). Orden de la pintura en el Inspector (spec 012): «Relleno» → «Borde» → «Apariencia» → «Efectos» (ver abajo).
  - `Field`: etiqueta `min-w-4` (no `w-4`): una letra (X, W, T, LH) o una palabra visible («Gap», «Padding», «Radio», «Opacidad»), nunca glifos («↔», «|o|», «%»). La explicación va en `title` (sale como `data-tip`).
  - `Segmented`: una opción, `radiogroup` + `radio`/`aria-checked`, una parada de Tab y flechas; pásale `label`. Las opciones pueden ser icono 12 + texto 11 px (dirección: «Libre», «Horizontal», «Vertical»); solo icono → `title` como nombre.
  - `ToggleGroup`: conmutadores de icono con selección múltiple, `aria-pressed`; `requiredTitle` impide apagar el último. Deshabilitar con motivo: `disabled` (todo el grupo: `aria-disabled` en el grupo y en cada botón) u `option.disabled` (uno). El botón bloqueado sigue enfocable y con tooltip «Lado · motivo» (`data-tip` + `aria-description`), `cursor-not-allowed`, `opacity-40` (el último obligatorio, `opacity-70`), y el clic no hace nada. Nunca envolver en un `div` con `pointer-events-none`: mata el tooltip.
  - `SelectInput({ label, value, options, onChange })`: `label` obligatorio (nombre del menú: «Alinear», «Justificar», «Peso de la fuente»). Nombre accesible del disparador «label: opción», sin repetir el prefijo si la opción ya empieza por él («Alinear: centro»). `option.short`: texto del disparador cuando el completo no cabe a 320 px («Justif.: inicio», «Izq. y der.»); menú y `data-tip` usan `label`. Disparador con aspecto de campo (texto truncado + chevron 12, `aria-expanded:border-accent`) y `Popover` `role="menu"` `align="left"` (`w-full min-w-[150px]`) con opciones `menuitemradio` `h-7`, activa `bg-panel-hi` + `Check` 12 `text-accent-soft`. Elegir cierra; Esc cierra sin cambiar. `blocker(valor)` devuelve el motivo de una opción no disponible: sale `aria-disabled` en `text-muted` + `cursor-not-allowed`, con el motivo en `data-tip`/`aria-description`; las flechas la recorren (para leer el motivo) y activarla no cierra ni cambia nada; la opción actual nunca se bloquea. `onTriggerKeyDown` + `keyshortcuts` para teclas propias en el disparador (⌥↑/⌥↓ reordena sombras en «Tipo de efecto»). Úsalo en vez de `<select>` (quedan nativos solo los de `SizeInput` y variables de `ColorInput`, pendientes).

- `Switch({ label, checked, onChange, tip })`: on/off booleano; **nunca casillas nativas** en el chrome. Toda la fila es un `<button role="switch" aria-checked>` `h-7`, texto `text-muted hover:text-fg` a la izquierda (`truncate`) y pista `h-4 w-7` a la derecha (apagada `bg-field ring-1 ring-inset ring-line`, hover `ring-muted/40`; encendida `bg-accent`), bolita `size-3` `bg-muted-hi` → `translate-x-3 bg-white` (150 ms `ease-jav-out`). La fila es `-mx-1.5 px-1.5 self-stretch` para que el anillo de foco no pegue al texto ni a la pista. Es un `button` nativo: Espacio/Enter lo activan sin código propio porque el lienzo no intercepta Espacio cuando el destino es `button`, `[role=switch]`, `[role^=menuitem]`, `[role=radio]`, `[role=tab]`, `[role=option]`, `a[href]` o `summary` (solo panea sobre el lienzo y destinos no activables). Nombre accesible = texto visible; `tip` explica qué hace.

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
- Verifica con capturas reales: `npx tsx scripts/ui-shots.ts --states <estados>` y mira los PNG. La lista de estados por área está en [references/shots-and-icons.md](references/shots-and-icons.md).

## Referencias (cárgalas solo si tocas esa área)

- [references/specs-023-036.md](references/specs-023-036.md): SVG/recorte/máscaras, menú Documentos, diálogo Importar web, variantes/propiedades, librerías compartidas y Presentar.
- [references/inspector-canvas.md](references/inspector-canvas.md): pintura, rotación, caja orientada, escala, layout del hijo, texto y fuentes, variables y temas, selección múltiple, grupos, scroll e Interactuar, vectores.
- [references/agents-chat.md](references/agents-chat.md): colores de agente, lanzador de grupos, chat completo, barra de grupo y variantes.
- [references/shots-and-icons.md](references/shots-and-icons.md): estados de `ui-shots` por área e iconos Lucide/Material/Phosphor.
