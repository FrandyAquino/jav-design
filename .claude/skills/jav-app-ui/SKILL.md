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
| Fondo del canvas | `bg-canvas` #101014 |
| Paneles | `bg-panel` #17171c · elevado/hover/activo `bg-panel-hi` #2a2a33 |
| Campos | `bg-field` #222229 |
| Bordes y divisores | `border-line` #2a2a32 (1 px, nunca más gruesos) |
| Texto | `text-fg` principal · `text-muted` secundario · `text-muted-hi` secundario sobre `bg-panel-hi` |
| Acción / selección / foco | `accent` #7c6cff (una acción primaria por zona) |
| Componentes Jav | `component` #b98cff · agentes externos `agent` #ff7a45 |
| Estados | `ok` #1fb98a · `danger` #ff5a6a |
| Roles del chat | `role-ui` violeta · `role-ux` celeste · `role-critic` ámbar |

Nunca escribas hex sueltos en componentes: si falta un color, añade el token en `@theme` y justifícalo.

## Marca (src/editor/public/brand)
- Iconos "J": `icon-dark-{16,32,64,180,192,512}.png` (fondo oscuro, uso por defecto en el editor) e `icon-light-*` (para superficies o pestañas oscuras donde el oscuro no contrasta).
- Wordmark "Jav": `wordmark-light.png` (letras blancas, sobre fondos oscuros) y `wordmark-dark.png` (letras grafito, sobre fondos claros).
- Azul de marca ≈ #0362F3. Muéstralo siempre a 1× o 2× de un tamaño de archivo existente; no estires PNG pequeños.

## Tipografía (Inter Variable)
- Escala: **11** (mínimo absoluto: metadatos, chips) · **11.5** (mono de valores) · **12** (cuerpo de panel, controles) · **12.5–13** (mensajes, títulos de sección) · **15** (título de estado vacío). Nada por debajo de 11 px.
- Pesos: 400 cuerpo, 500 controles/labels activos, 600 títulos de sección. No uses 700 en el chrome.
- `tabular-nums` en números que cambian (zoom, medidas, contadores). `font-mono` solo para ids, hex, tokens `$var`.

## Espaciado, tamaños y forma
- Escala 4/8: 2, 4, 6, 8, 10, 12, 16, 20, 24. Padding de panel `px-3`/`px-4`; secciones `py-3.5` con `border-b border-line`.
- Alturas: barras de panel `h-10` (pestañas) / `h-11` (sub-cabeceras); controles `h-7` (densos, inspector) u `h-8` (barras, buscador, píldoras); filas de lista ≥ 28 px.
- Radios: `rounded-md` controles · `rounded-lg` filas/botones de icono · `rounded-xl` menús y tarjetas · `rounded-full` píldoras, chips y botón de envío · `rounded-[22px]` solo el compositor del chat.
- Iconos lucide: 12 (en filas densas), 13–15 (botones), 16–17 (acciones principales). Mismo color que el texto que acompañan.

## Primitivas (reutiliza antes de crear)
- `components/Popover.tsx`: menús accesibles (aria, foco, flechas, Esc en captura, `anchored`, `side`). Opciones con `role="menuitem" | "menuitemradio" | "menuitemcheckbox"`.
- `components/ResizeHandle.tsx`: `usePanelWidth(key, inicial, min, max)` + `<ResizeHandle>` para paneles laterales.
- `components/fields.tsx`: `Section`, `Grid`, `TextInput`, `TextArea`, `NumberInput`, `SizeInput`, `ColorInput`, `Segmented`, `SelectInput`, `useDraft`.
- Estado global en `lib/store.ts` (zustand). Selectores de zustand deben devolver valores estables (strings, ids, objetos ya existentes): nunca construyas objetos nuevos dentro del selector (provoca bucles de render, error React #185).

## Estados de interacción (todos los controles)
- hover: `hover:bg-field` o `hover:bg-panel-hi` + `hover:text-fg`.
- foco de teclado: anillo global (`@layer base`, 2 px accent). No lo quites; si un control lo dibuja distinto, usa `focus-visible:` explícito.
- activo/seleccionado: `bg-panel-hi text-fg` o acento suave `bg-accent/15 text-accent`.
- deshabilitado: `disabled:opacity-40` + `cursor-not-allowed`, y `title` que explique por qué.
- Acciones solo-hover (borrar, copiar) también visibles con `focus-visible:opacity-100`.

## Calidad mínima antes de entregar
- Contraste AA: `text-muted` sobre `bg-panel`/`bg-field` sí; sobre `bg-panel-hi` usa `text-muted-hi`.
- Nada se corta ni desborda a los anchos mínimos (capas 200, inspector 248, chat 320): `min-w-0` + `truncate` en filas flex, `title` con el texto completo.
- Copy en español, frases cortas, verbos concretos ("Exportar React", no "Aceptar"). Tooltips con el atajo: "Deshacer (⌘Z)".
- Verifica con capturas reales: `npx tsx scripts/ui-shots.ts --states <estados>` y mira los PNG.
