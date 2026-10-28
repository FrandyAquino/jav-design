# 002 · Marca, accesibilidad y layout del chrome

Origen: auditoría `.factory/audits/2026-10-28-ui.md` (hallazgos 1, 2, 3, 4, 5, 6, 10, 11, 12, 13, 16, 17, 18, 19, 20, 25). Capturas de partida: `.factory/shots/20261028-141612/` (el árbol no ha cambiado desde entonces: commit `5224ff8`). Rutas y líneas verificadas contra el código actual; donde la auditoría se desvía se indica la línea real.

## Objetivo
El editor usa un violeta (#7c6cff) que no es el azul de marca (#0362F3) y que no llega a AA con texto blanco; las capas no se pueden usar con teclado; el panel derecho cambia de ancho al cambiar de pestaña y mueve el canvas 80 px; hay textos de 10 px, menús nativos mezclados con Popover y estados (sin conexión, error) que casi no se ven. Esta spec alinea el chrome con la marca, lo hace accesible (AA, teclado, ARIA) y estabiliza el layout.

Orden de prioridad (Top 5 de la auditoría): (1) marca/acento + contraste, (2) teclado en Capas y aria en barra/deshacer/iconos, (3) ancho de panel único + estados de conexión/error, (4) nada < 11 px y badges con contraste. El punto (5) del Top 5 (chat sin ids/jerga y menús del chat) va en la spec 003.

**Fuera de alcance:** colores de los diseños del usuario (variables `jav.*`, kits, nodos del canvas, `Canvas.tsx` y `NodeView.tsx` no se tocan); todo lo de la spec 003 (chat, menús del chat, motion, etiquetas de frames en canvas); `src/server/**` y `src/core/**` (ver "Fuera de alcance / para el agente de seguridad").

## Experiencia

### 1 · Marca y acento (hallazgo 1)
- El acento del chrome pasa a ser el azul de marca. Selección, foco, botón primario (Exportar, Crear, añadir variable), herramienta activa y caja de selección en canvas se ven azules.
- Componentes Jav siguen en `component` (#b98cff). Agentes externos siguen en `agent` (#ff7a45).
- Roles del chat: UI conserva violeta (#a78bfa), UX pasa a turquesa (#2dd4bf) para no confundirse con el nuevo azul. El Crítico sigue ámbar.
- Texto o etiquetas pequeñas "seleccionadas" sobre fondo oscuro (nombre del frame seleccionado en canvas, chips de id en mensajes, enlace "Ver iconos Lucide") usan `accent-soft`, no `accent` (accent sobre panel ≈ 3,4:1, no sirve para texto pequeño).

### 2 · Capas con teclado (hallazgos 2, 6)
- El panel es un árbol: `role="tree" aria-label="Capas"`. Cada fila es `role="treeitem"` con `aria-level`, `aria-selected`, `aria-expanded` (solo si tiene hijos), `aria-setsize`/`aria-posinset`.
- Tab entra al árbol en una sola parada (tabindex itinerante): la fila seleccionada, o la primera si no hay selección. Tab otra vez va al ojo de esa fila; otra vez sale del panel.
- Con el foco en una fila:
  - ↑ / ↓: mueven el foco a la fila visible anterior/siguiente (no seleccionan).
  - Inicio / Fin: primera / última fila visible.
  - →: si está plegada, despliega; si ya está desplegada, foco al primer hijo.
  - ←: si está desplegada, pliega; si no, foco a la fila padre.
  - Enter o Espacio: selecciona la capa (Mayús + Enter la añade/quita de la selección, igual que Mayús + clic).
  - Esas teclas no llegan a los atajos globales (no mueven nodos en el canvas). Supr/Retroceso, ⌘D, ⌘G, Esc siguen funcionando como atajos globales sobre la selección.
- Botón ojo: siempre en el árbol de accesibilidad, visible al pasar el ratón, con foco o si la capa está oculta. `aria-label` "Ocultar «{nombre}»" / "Mostrar «{nombre}»", `aria-pressed` = capa oculta, `title` "Ocultar" / "Mostrar".
- Chevron: no recibe foco (el teclado usa ←/→), `aria-label` "Desplegar «{nombre}»" / "Plegar «{nombre}»".
- Nombres cortados muestran el nombre completo en `title`. Capas sin nombre muestran el tipo en español: "Frame", "Rectángulo", "Elipse", "Texto" (o los primeros 32 caracteres del texto), "Imagen", "Icono" (o el nombre del icono), "Instancia".

### 3 · Barra superior y barra de herramientas (hallazgos 4, 10, 11, 18, 25)
- **Logo:** `JavLogo` a 32 px con `srcSet="/brand/icon-dark-32.png 1x, /brand/icon-dark-64.png 2x"` (la marca solo existe en 16/32/64/…; 24 px no es 1× ni 2× de ningún archivo).
- **Selector de documento:** deja de ser `<select>` nativo. Es un `Popover` (`label="Documentos"`, `align="left"`, `className="w-[260px]"`). Disparador: `h-8 max-w-[200px]`, nombre con `truncate` y `title={nombre}`, chevron 12, `aria-label="Documento: {nombre}"`. Opciones `role="menuitemradio"` con `aria-checked`, nombre truncado + `Check` 14 en `text-accent-soft` en la activa. Elegir abre el documento y cierra.
- **Nuevo documento:** botón de icono `aria-label="Nuevo documento"` + `title="Nuevo documento"`. Su popover es `role="dialog"` con `label="Nuevo documento"` (contiene un formulario, no un menú). Botón de envío con texto "Crear".
- **Deshacer / Rehacer:** `aria-label="Deshacer"` / `"Rehacer"`, `aria-keyshortcuts="Meta+Z"` / `"Shift+Meta+Z"`, `title` igual que hoy. (El estado deshabilitado sin historial requiere datos del servidor: fuera de alcance.)
- **Zoom:** botón con icono `Scan` 13 + "38%", `aria-label="Zoom {n} %. Ajustar a pantalla"`, `title="Ajustar a pantalla (⇧1)"`.
- **Menú Exportar** (`w-[280px]`):
  - Cabecera: con selección "Exportar selección: {nombre}" (truncada, `title` completo); sin selección "Exporta todo el documento como HTML".
  - Cada opción `role="menuitem"`. Sin selección, "React + Tailwind (.tsx)" y "Tema Tailwind (.css)" quedan con `aria-disabled="true"` (no `disabled`, para que el `title` aparezca y se puedan recorrer con flechas), `opacity-50`, `cursor-not-allowed`, `title="Selecciona un frame para exportar"`, sin la línea de detalle; activarlas no hace nada.
  - Foco de teclado: un solo anillo dentro de la opción (`focus-visible:outline-offset-[-2px]`).
- **Barra de herramientas:** contenedor `role="toolbar" aria-label="Herramientas"`. Cada herramienta: `aria-label="{Seleccionar|Frame|…}"`, `aria-pressed`, `aria-keyshortcuts="{V|F|R|O|T|H}"`, `title` igual que hoy. El botón del chat dice **"Agente"** (antes "Jav Agent"), `aria-label="Abrir chat con agentes"`; trabajando sigue diciendo "{Rol} trabajando…".

### 4 · Inspector (hallazgos 3, 5, 11, 12, 13, 19)
- **Un solo ancho** para las tres pestañas: `usePanelWidth("right", 340, 320, 680)`. Cambiar de pestaña no mueve el canvas. Mínimo 320 (no 280 como sugiere la auditoría) porque el chat necesita 320. Se ignoran las claves viejas `jav.panel.inspector` / `jav.panel.agent`.
- Pestañas alineadas con "Capas": la `tablist` pasa a `px-1.5` (texto de la primera pestaña a 16 px del borde, igual que `px-4` de Capas y de las secciones).
- **Jerarquía:** títulos de sección 12 px semibold (`Section`). Id del nodo en 11 px mono.
- **Copiar id:** botón `aria-label="Copiar id {id}"`. Al copiar, el icono pasa a `Check` y el texto a "Copiado" en `text-ok` durante 1,2 s. Si el navegador no deja copiar: error "No pude copiar el id. Tu navegador no dio permiso para usar el portapapeles."
- **Gap / Padding vacíos:** placeholder "0" (no "Gap"/"Padding", que parecen deshabilitados). `title` "Espacio entre hijos (gap)" y "Padding: 16 · 12 24 · 8 16 8 16".
- **Modo de tamaño** (Fijo/Llenar/Ajustar): `select` con `appearance-none`, `w-[64px] pl-1.5 pr-4 text-[11px] text-muted-hi`, chevron propio (`ChevronDown` 10, absoluto a la derecha, `pointer-events-none`), `aria-label="Modo de tamaño {W|H}"`.
- Botones de icono del Inspector (`IconButton`: Añadir/Quitar borde, Añadir/Quitar sombra) con `aria-label` = su `title`.
- Nada por debajo de 11 px: etiquetas de campo (`Field`), icono de padding, "∅" del color vacío, etiquetas de `Stat`.

### 5 · Canvas: badges (hallazgo 3)
- Badge del agente junto al nodo editado: `bg-agent text-canvas`, 11 px medium, `px-1.5 py-1`.
- Badge de tamaño de la selección: 11 px medium, `px-1.5 py-1 tabular-nums`; `bg-accent text-white` (5,2:1) o, para componentes/instancias, `bg-component text-canvas` (7,5:1; blanco sobre component es 2,5:1).
- Etiqueta del frame seleccionado: `text-accent-soft`.

### 6 · Variables (hallazgo 20)
- Columna de valor única de 88 px para todos los tipos: `h-7 text-right font-mono text-[11.5px]`. Hex alineado a la derecha como los números ("#FF7A45", "22 px").
- Nombres de variable a 12 px mono.

### 7 · Conexión y errores (hallazgo 16)
- **Error:** el aviso flotante pasa a `role="alert"`, con botón X (`aria-label="Cerrar aviso"`, `title="Cerrar"`). Copy: "Error · {mensaje}". Sigue cerrándose solo a los 6 s.
- **Sin conexión con documento cargado:** banda arriba del canvas, a todo el ancho de `main`: icono `WifiOff` 13 + "Sin conexión con el servidor Jav. Reintentando…". `role="status"`, `aria-live="polite"`. Desaparece sola al reconectar. Si además hay error, el aviso de error baja por debajo de la banda.
- Sin conexión y sin documento: igual que hoy (wordmark + "Conectando con el servidor Jav…").

### 8 · Capturas de estados (hallazgo 17)
`scripts/ui-shots.ts` gana los estados `design-empty-selection`, `error`, `canvas-empty` y `disconnected` (ver Técnico).

## Estados
| Vista | Vacío | Cargando / sin conexión | Error | Lleno / desbordado | Ancho mínimo | Reduced motion |
|---|---|---|---|---|---|---|
| Capas | Sin documento: lista vacía (sin cambios) | — | — | Nombres largos truncados con `title`; árbol profundo con sangría 14 px/nivel | 200 px: icono + nombre truncado + ojo, sin desbordar | Sin cambios (motion en 003) |
| Barra superior | — | Punto de conexión rojo + banda (abajo) | — | Nombre de documento largo truncado a 200 px con `title` | 1280 px de ventana: no se solapa | — |
| Menú Exportar | Sin selección: cabecera "Exporta todo el documento como HTML", React/Tema `aria-disabled` | — | — | Nombre de selección largo truncado | 280 px fijo | — |
| Inspector | Sin selección: `DocumentInfo` (captura `design-empty-selection`) | — | Copiar id falla → aviso de error | Secciones con scroll | 320 px: modo de tamaño 64 px y campo ≥ 150 px | — |
| Variables | "Este documento no tiene variables todavía." (sin cambios) | — | — | Valores siempre en la misma columna de 88 px | 320 px | — |
| Canvas | "Lienzo vacío" (captura `canvas-empty`) | Banda "Sin conexión…" (captura `disconnected`) | Aviso `role="alert"` con X (captura `error`) | — | — | — |

## Diseño visual y movimiento

### Tokens (`src/editor/styles.css`, `@theme`)
| Token | Antes | Después | Uso |
|---|---|---|---|
| `--color-accent` | #7c6cff | **#0362f3** | fondo de primario/selección/herramienta activa, bordes de selección, anillo de foco (3,4:1 sobre panel, ≥ 3:1 de no-texto) |
| `--color-accent-hi` | — | **#1a6cf5** | hover de botones `bg-accent` con texto blanco (4,7:1). Sustituye `hover:brightness-110` y `hover:bg-accent/90` |
| `--color-accent-soft` | — | **#6aa3ff** | texto e iconos pequeños de selección/enlace sobre fondos oscuros (7,1:1 sobre panel, 6,3:1 sobre `bg-accent/15`) |
| `--color-role-ui` | #9b8cff | **#a78bfa** | rol Diseñador UI |
| `--color-role-ux` | #4cc2ff | **#2dd4bf** | rol Diseñador UX |
| resto | — | sin cambios | `component`, `agent`, `ok`, `danger`, `muted`, `muted-hi`… |

Nota: la auditoría propone `#2a7bff` como hover, pero blanco sobre él da 3,9:1 (falla AA); por eso `#1a6cf5`.

Reglas de uso: texto blanco solo sobre `bg-accent`/`bg-accent-hi`; texto sobre `bg-agent` o `bg-component` es `text-canvas`; selección suave en listas `bg-accent/15` (no `/18`).

### Primitivas y tamaños
- `Popover` gana `role?: "menu" | "dialog"` (por defecto `"menu"`). Con `"dialog"`: el panel lleva `role="dialog"`, el disparador `aria-haspopup="dialog"`, y las flechas no se interceptan (Tab navega el formulario). Esc y clic fuera cierran igual.
- Controles de la barra superior: `h-8` / `size-8` (la skill pide `h-8` en barras); iconos 14.
- Badges del canvas: 11 px, `rounded`, `px-1.5 py-1`.
- Filas del árbol: `h-7` (28 px) como hoy; ojo `size-5` con `rounded`.

### Movimiento
Esta spec no añade animaciones. Las transiciones que existen se mantienen; el pulido de motion (chevron, Popover, pulsos, press) es la spec 003. El punto de conexión `animate-pulse` de `TopBar.tsx:158` lo resuelve 003 (no lo toques aquí).

## Técnico

| Archivo | Cambios |
|---|---|
| `src/editor/styles.css` | Tokens de la tabla. El anillo de foco global sigue usando `--color-accent`. |
| `src/editor/components/LayersPanel.tsx` | Estado de plegado por fila sigue local; teclado con `onKeyDown` en el `treeitem` (navegación por DOM: `querySelectorAll('[role="treeitem"]')` dentro del árbol y `aria-level` para encontrar el padre). `e.stopPropagation()` + `preventDefault()` solo en ↑ ↓ ← → Inicio Fin Enter Espacio. Tabindex itinerante: `tabIndex={0}` en la fila activa (última enfocada, si no la seleccionada, si no la primera), `-1` en el resto. Ojo `opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100` (opacidad 100 si está oculta), `tabIndex` 0 solo en la fila activa. `TYPE_LABEL` local (mismo mapa que el Inspector). `bg-accent/18` → `bg-accent/15` (línea 102). |
| `src/editor/components/TopBar.tsx` | Selector de documento con Popover, `aria-label`s, zoom, logo `srcSet`, menú Exportar (`MenuItem` con `role="menuitem"`, prop `disabled` → `aria-disabled` + `title` + oculta `detail`), `hover:bg-accent-hi` en Exportar y Crear. |
| `src/editor/components/Toolbar.tsx` | `role="toolbar"`, ARIA de herramientas, copy "Agente". **No** toques el `setInterval` ni el `animate-pulse` del icono (spec 003). |
| `src/editor/components/Popover.tsx` | Prop `role`. Sin animaciones (003). |
| `src/editor/components/Inspector.tsx` | Ancho único (líneas reales 30-33), `tablist px-1.5`, copiar id con feedback (`useState` + `setTimeout` 1200 ms, `try/await navigator.clipboard.writeText` + `showError` de `lib/net.ts` en el `catch`), placeholders "0", `aria-label` en `IconButton`, `text-[10px]` → `text-[11px]` (líneas 124, 321, 432), enlace Lucide `text-accent-soft`. |
| `src/editor/components/fields.tsx` | `Section` título 12 px; `Field` 11 px (línea 46); "∅" 11 px (línea 114, no listado en la auditoría); `NumberInput` acepta `title?` y lo pasa al `label`; `SizeInput` con select propio (línea 90-99). |
| `src/editor/components/Overlay.tsx` | Badges (líneas 95, 107) y etiqueta seleccionada `text-accent-soft` (línea 81). No toques el `◆` ni la posición de etiquetas (003). |
| `src/editor/components/VariablesPanel.tsx` | Rejilla `grid-cols-[28px_minmax(0,1fr)_88px]`, `HexInput`/`NumberValue`/`TextValue` con `h-7 text-right font-mono text-[11.5px]`, nombres `text-[12px]`, botón añadir y "Añadir" con `hover:bg-accent-hi`. |
| `src/editor/components/AgentChat.tsx` | **Solo** dos cambios: logo del chat vacío con `srcSet` 32/64 a 32 px (línea 502) y `CodeSpan` `bg-accent/15 text-accent-soft hover:bg-accent/25` (línea 935). El resto del chat es de la spec 003. |
| `src/editor/App.tsx` | Aviso de error `role="alert"` + X (`useEditor.setState({ error: null })`); banda de desconexión cuando `!connected && doc`; escucha `window` `jav:error` (`CustomEvent<string>`) → `showError(detail)` para que `ui-shots` pueda forzar el estado de error sin tocar el servidor. |
| `scripts/ui-shots.ts` | Ver abajo. |
| `.claude/skills/jav-app-ui/SKILL.md` | Tabla de tokens (accent, accent-hi, accent-soft, role-ui, role-ux), regla "texto sobre agent/component = canvas", anchos mínimos "capas 200, panel derecho 320", `Popover` con `role`. |
| `.claude/skills/jav-app-ux/SKILL.md` | Patrón "Árbol de capas" (teclas de arriba) y "formularios en popover = `role="dialog"`". |

### `scripts/ui-shots.ts`
- Helper `tab(name)`: clic en `[role="tab"]` cuyo texto sea exactamente `name` (el botón de la barra ahora también dice "Agente"). Usarlo en `design`, `variables`, `agent-empty`, `agent-role-menu`, `narrow`.
- `narrow`: `localStorage.setItem("jav.panel.right", "320")` (en vez de `jav.panel.agent`).
- Estados nuevos:
  - `design-empty-selection`: pestaña Diseño, Esc hasta vaciar la selección → `DocumentInfo`.
  - `error`: `window.dispatchEvent(new CustomEvent("jav:error", { detail: "nodo \"demo\" no existe" }))`.
  - `canvas-empty`: crea un documento con plantilla "En blanco" desde `button[aria-label="Nuevo documento"]` → radio "En blanco" → "Crear" (en el servidor aislado; nunca toca `documents/` real).
  - `disconnected`: mata el servidor aislado (primer hijo) y espera ~1,5 s a que aparezca la banda.
- `canvas-empty` y `disconnected` se ejecutan siempre al final y en ese orden, aunque se pidan antes (cambian el documento activo / tumban el servidor).

### Seguridad (jav-security)
- No hay endpoints, mensajes WS ni procesos nuevos. El evento `jav:error` solo lo puede disparar código que ya corre en la página; solo muestra texto (React escapa, sin `dangerouslySetInnerHTML`).
- `ui-shots` sigue usando servidor y `documents/` aislados en un temporal.

### Rendimiento
- Navegación del árbol por DOM, sin recalcular el árbol aplanado en cada render. Selectores de zustand devuelven primitivos (no construir objetos en selectores).

## Tareas
| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ui | Tokens de marca/acento/roles en `@theme` (hallazgo 1) y actualización de skills: tabla de tokens, reglas de texto sobre fondos de color, anchos mínimos, `Popover` con `role`, patrón de árbol de capas y diálogos en popover | `src/editor/styles.css`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md` | — |
| T2 | ux | Árbol de capas accesible con teclado, ojo/chevron con ARIA, `title` y `TYPE_LABEL`, `bg-accent/15` (hallazgos 1, 2, 6) | `src/editor/components/LayersPanel.tsx` | — |
| T3 | ux | Barra superior (selector de documento con Popover, Nuevo documento como diálogo, ARIA deshacer/rehacer/zoom, menú Exportar, logo `srcSet`), barra de herramientas (ARIA, "Agente") y `Popover` con prop `role` (hallazgos 4, 10, 11, 18, 25) | `src/editor/components/TopBar.tsx`, `src/editor/components/Toolbar.tsx`, `src/editor/components/Popover.tsx` | — |
| T4 | ui | Inspector con ancho único y pestañas alineadas, jerarquía de secciones, copiar id con feedback, placeholders, select de tamaño propio, `aria-label` en iconos, nada < 11 px (hallazgos 3, 5, 11, 12, 13, 19) | `src/editor/components/Inspector.tsx`, `src/editor/components/fields.tsx` | — |
| T5 | ui | Badges del canvas con contraste, columna de valores de Variables, y en el chat solo logo `srcSet` + `CodeSpan` con `accent-soft` (hallazgos 1, 3, 18, 20) | `src/editor/components/Overlay.tsx`, `src/editor/components/VariablesPanel.tsx`, `src/editor/components/AgentChat.tsx` | — |
| T6 | ux | Aviso de error `role="alert"` con X, banda de desconexión, evento `jav:error`; estados nuevos y selectores robustos en `ui-shots` (hallazgos 16, 17) | `src/editor/App.tsx`, `scripts/ui-shots.ts` | — |

Contratos entre tareas paralelas (no requieren esperar):
- Clases `bg-accent-hi`, `text-accent-soft`, `bg-accent/15` existen cuando T1 aterriza; T2–T5 las usan por nombre. Tailwind no falla si aún no existen; la verificación visual es al final.
- T3 mantiene `aria-label="Nuevo documento"`, el radio con texto "En blanco" y el botón "Crear" (los usa T6 en `canvas-empty`); las pestañas del Inspector siguen siendo `role="tab"` con texto "Diseño", "Variables", "Agente" (T4 no lo cambia).
- T6 usa la clave `jav.panel.right` que define T4.
- Nadie toca `src/editor/lib/store.ts` ni `src/editor/lib/net.ts` (solo se importa `showError`).

**Fase A en paralelo: T1, T2, T3, T4, T5, T6 · Fase B (verificación, sin código nuevo): `npm run typecheck`, `npm test`, `npx tsx scripts/ui-shots.ts` y revisión de capturas.**

## Criterios de aceptación
- [ ] `npm run typecheck` y `npm test` limpios.
- [ ] `npx tsx scripts/ui-shots.ts` (todos los estados, incluidos `design-empty-selection`, `error`, `canvas-empty`, `disconnected`) termina sin errores de JavaScript.
- [ ] `grep -rn "7c6cff\|text-\[10px\]\|text-\[9px\]\|bg-accent/18\|brightness-110" src/editor` no devuelve nada.
- [ ] Captura `design`: botón Exportar, herramienta activa y caja de selección en #0362F3; badge "1280 × 800" en 11 px; título de sección 12 px semibold; select "Fijo" sin chevron pisado; Gap/Padding con placeholder "0".
- [ ] Captura `agent-empty`: punto del Diseñador UX turquesa, UI violeta.
- [ ] Capturas `design` y `agent-empty`: el borde izquierdo del panel derecho está en la misma x (ancho único).
- [ ] Captura `export-menu`: menú de 280 px, cabecera "Exporta todo el documento como HTML", React/Tema al 50 % sin detalle, un solo anillo de foco.
- [ ] Captura `narrow`: capas a 200 px y panel derecho a 320 px sin desbordes; nombres truncados con `title`.
- [ ] Captura `variables`: valores hex y medidas alineados a la derecha en la misma columna.
- [ ] Captura `error`: aviso con "Error · …" y X; `disconnected`: banda "Sin conexión con el servidor Jav. Reintentando…"; `canvas-empty`: "Lienzo vacío".
- [ ] Teclado en Capas (manual o script): Tab entra a la fila seleccionada; ↓/↑ mueven el foco sin mover nodos en el canvas; ←/→ pliegan/despliegan; Enter selecciona; Tab llega al ojo y Enter oculta/muestra.
- [ ] Lector de pantalla / árbol de accesibilidad: barra con `role="toolbar"`, herramientas con `aria-pressed`, todos los botones de solo icono (Nuevo documento, Deshacer, Rehacer, Copiar id, Ocultar/Mostrar, Añadir/Quitar borde y sombra) con `aria-label`.
- [ ] Skills `jav-app-ui` y `jav-app-ux` actualizadas con los nuevos tokens y patrones.

## Fuera de alcance / para el agente de seguridad
- **Deshacer/Rehacer deshabilitados sin historial** (hallazgo 11): el editor no sabe si hay historial. Requiere que `src/server/main.ts` incluya `canUndo`/`canRedo` (de `store.undoStack`/`redoStack`) en el mensaje `doc` o en uno nuevo. Cuando exista, una tarea de UI añade `disabled` + `title="Nada que deshacer"` / `"Nada que rehacer"` en `TopBar.tsx`.

## Preguntas abiertas
Ninguna bloquea. Decisiones tomadas que conviene confirmar:
1. Mínimo del panel derecho 320 px (no 280) para que el chat no quede por debajo de su mínimo.
2. Hover del acento `#1a6cf5` en vez del `#2a7bff` de la auditoría (contraste AA con texto blanco).
3. Logo de la barra superior a 32 px (no 24) para respetar la regla 1×/2× de la marca. Si se prefiere 24 px, hace falta exportar `icon-dark-24.png` y `icon-dark-48.png`.
