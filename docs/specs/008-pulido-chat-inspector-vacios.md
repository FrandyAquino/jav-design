# 008 · Pulido: markdown del chat, controles del Inspector y estados vacíos

Origen: auditoría `.factory/audits/2026-10-28-ui-2.md` (capturas en `.factory/shots/20261028-200324/`), hallazgos 1, 2, 3, 4, 5 y 10. Los demás hallazgos (6–9, 11–18) y las decisiones D1–D5 no entran.

Rama `feat/paginas-e-imagenes`. Hay otra sesión trabajando en paralelo con cambios sin confirmar en `src/server/**`, `src/core/{ops,clone,document-delta}.ts`, `src/editor/lib/net.ts`, `src/editor/lib/observeCanvas.ts`, `src/editor/components/AgentPresence.tsx` y `desktop/main.ts`: **ninguna tarea de esta spec toca esos archivos**, ni `docs/specs/007-*`. `Canvas.tsx` y `LayersPanel.tsx` también tienen cambios sin confirmar (`pick()` con marcos contenedores; `pathTo`, revelar la selección y `hidden={!shown}`): T3 parte de ese estado y no lo revierte ni lo reformatea.

## Objetivo
1. **Chat legible.** Hoy, si un agente escribe una línea de introducción seguida de una lista sin línea en blanco («Frames para revisión:» + «- Landing completa…»), salen guiones crudos. Un hallazgo único del Crítico con viñeta (`- [alta] …`) sale sin insignia de severidad. La píldora «Ir al final» tapa el texto del hilo.
2. **Inspector con controles propios.** Casillas nativas blancas sobre el panel oscuro (Envolver, Recortar contenido, Reutilizable), glifos crípticos («↔», «|o|», «R», «%»), `<select>` nativo y una sección «Efectos» que mezcla radio y opacidad con la sombra.
3. **Estados vacíos con primera acción.** Lienzo vacío solo con texto y panel de Capas en blanco con un «0».

Fuera de alcance: los `<select>` nativos de `SizeInput` (Fijo/Llenar/Ajustar) y de `ColorInput` (variables `$`) quedan pendientes para otra spec (el de variables necesita mono, búsqueda y muestra de color: no es S). Tablist del Inspector (hallazgo 6), menú Exportar y deshacer (7), atajos (8), copy de «Guías» (9), menú contextual (11), páginas (007). El chip de capa que salta de línea dentro de un ítem de lista (agent-thread.png) es de `LayerChip`, no del parser: no se toca.

## Experiencia

### A. Chat (`AgentChat.tsx`)
- **Listas dentro de un párrafo.** Cada párrafo (bloque separado por línea en blanco) se parte en tramos por línea, en orden:
  - Viñeta `-`, `*` o `•` seguida de espacio → `<ul>`.
  - Número `1.` o `1)` seguido de espacio → `<ol>` con números reales; empieza en el primer número del tramo (`start`) si no es 1.
  - Una línea con sangría (2+ espacios) justo después de un ítem, sin marcador propio, continúa ese ítem (se une con un espacio). Sublistas sangradas con marcador se aplanan en la misma lista.
  - `#`, `##` o `###` + espacio → encabezado: `<p>` en `font-semibold`.
  - El resto → `<p>` con `<br>` entre líneas, como hoy.
  - Un cambio de viñeta a número (o al revés) abre una lista nueva.
  - Lo de dentro de bloques ``` no se interpreta (como hoy). Un párrafo que es solo un id sigue siendo chip (`IdParagraph`).
  - Ejemplo que debe verse bien: «Frames para revisión:\n- Landing completa (`id`)\n- Hero · Ideas en movimiento» → un `<p>` «Frames para revisión:» y un `<ul>` de dos ítems.
- **Crítico.** Un hallazgo es una línea numerada (`1.`/`1)`) o una línea con viñeta (`-`/`*`/`•`) cuyo texto empieza por severidad (`[alta]`, `alta:`, `[media]`, `[baja]`…, sin distinguir mayúsculas). El mensaje se maqueta como lista de hallazgos si hay **al menos uno con severidad**, o al menos dos numerados que sean casi todo el mensaje (la regla de hoy). El texto que no es hallazgo **conserva su posición**: lo que va antes sale antes de la lista y lo que va después, después (hoy todo el texto suelto se mueve arriba). Ese texto suelto se pinta con el mismo markdown del punto anterior. Una línea con sangría tras un hallazgo lo continúa. Con un solo hallazgo no se muestra la columna de número; con dos o más, sí (numeración continua aunque haya texto en medio). La insignia de severidad y el veredicto («Aprobado» / «Pide cambios») no cambian.
- **«Ir al final» / «Nuevos mensajes».** Sube a `bottom-3`, fondo `bg-panel-hi/95 backdrop-blur-sm`, entra con `animate-fade-in`. Mientras está visible, el borde inferior del hilo se desvanece 24 px (máscara), para que lo que queda debajo de la píldora se lea como «hay más» y no como texto tapado. Al volver al final desaparecen la píldora y el desvanecido. El copy no cambia.

### B. Inspector (`fields.tsx`, `Inspector.tsx`)
- **Interruptores.** Nueva primitiva `Switch` en `fields.tsx`. Toda la fila es el control (`<button role="switch" aria-checked>`, alto 28 px, texto a la izquierda, pista a la derecha); clic, Espacio o Enter alternan. Sustituye al `Toggle` con casilla nativa en:
  - Auto layout: «Envolver» · `data-tip` «Los hijos pasan a otra línea cuando no caben».
  - Auto layout: «Recortar contenido» · `data-tip` «Oculta lo que sobresale del frame».
  - Componente: «Reutilizable» · `data-tip` «Conviértelo en componente Jav para crear instancias».
  (El nombre accesible es el texto visible; el `data-tip` añade la explicación y la capa la enlaza como descripción.)
- **Auto layout.**
  - Dirección (`Segmented`): icono 12 + texto visible «Libre», «Horizontal», «Vertical» (mismos iconos `Square`, `ArrowRight`, `ArrowDown`). `data-tip` igual al texto (la capa no lo muestra porque ya se lee).
  - Etiquetas visibles en lugar de glifos: «Gap» (`data-tip` «Espacio entre hijos») y «Padding» (`data-tip` «Uno, dos o cuatro valores: 16 · 12 24 · 8 16 8 16»). Sin el icono `AlignHorizontalSpaceAround`.
  - Alinear / Justificar: `SelectInput` pasa a ser un menú (ver abajo). Etiquetas de opción sin cambios («Alinear: inicio», «Justif.: separar»…). Nombres de menú: «Alinear», «Justificar».
- **`SelectInput` con Popover** (en alcance porque es S y lo usan 3 sitios: Alinear, Justificar, Peso). Disparador con el aspecto de campo actual (texto truncado + chevron 12); `Popover` `role="menu"`, `align="left"`, `label` = nombre del menú; opciones `role="menuitemradio"` + `aria-checked` + `Check` 12 en la activa. Elegir cierra y confirma; Esc cierra sin cambiar y devuelve el foco (lo hace `Popover`). Flechas/Inicio/Fin recorren; al abrir con teclado el foco va a la opción marcada. API: `SelectInput({ label, value, options, onChange })` con `label` obligatorio. «Peso de la fuente» para el select de Texto.
- **«Efectos» se separa en dos secciones**, en este orden tras «Borde»:
  - «Apariencia»: «Radio» (`data-tip` «Radio de esquina»; no en texto, icono ni elipse) y «Opacidad» (`data-tip` «Opacidad en %», valor 0–100 como hoy). Sin acción en la cabecera.
  - «Sombra»: cabecera con `+` «Añadir sombra» / `−` «Quitar sombra» (como hoy). Con sombra: «Y» (`data-tip` «Desplazamiento vertical»), «Desenfoque» y el color. Sin sombra, la sección es solo la cabecera (sin hueco debajo).
- `Field` deja de forzar `w-4` en la etiqueta (`min-w-4`): las de una letra (X, Y, W, H, T, LH, LS) quedan igual; «Gap», «Padding», «Radio», «Opacidad», «Desenfoque» toman su ancho.

### C. Estados vacíos (`Canvas.tsx`, `LayersPanel.tsx`)
- **Lienzo vacío** (documento cargado sin hijos), centrado:
  - Título «Lienzo vacío».
  - Texto: «Crea un frame para empezar, dibújalo con <kbd>F</kbd> o arrastra una imagen aquí.»
  - Botón primario «Crear frame» (icono `Frame` 14, el mismo de la barra de herramientas): crea **directamente** un frame de 390 × 844 (el `newNode("frame", doc, null)` que ya usa la herramienta al hacer clic sin arrastrar) centrado en la vista actual, lo selecciona y deja la herramienta en Seleccionar. Op `insert` con etiqueta «Crear» (se deshace con ⌘Z). `data-tip` «Frame de 390 × 844 en el centro de la vista».
  - Botón secundario «Pedir al agente» (icono `Bot` 14, el de la barra): `setTab("agent")` (abre el panel derecho si estaba cerrado) y, en el siguiente frame de pintura, enfoca `textarea[aria-label="Mensaje para el agente"]`.
  - Si la herramienta activa es de dibujo (frame, rectángulo, elipse, texto), los botones se sustituyen por «Haz clic o arrastra para dibujar. Esc cancela.» (para no interceptar el arrastre en el centro).
  - Decisión: crear el frame directamente en vez de activar la herramienta Frame (`setTool("frame")`). Motivo: un clic da un resultado visible e inmediato (principio 3); activar la herramienta deja al usuario con un cursor en cruz y la misma pantalla vacía, y el atajo F ya cubre ese camino. Se verifica con el estado `canvas-empty-created`.
- **Capas vacío** (documento cargado sin hijos): «Aún no hay capas. Crea un frame con <kbd>F</kbd>.» El árbol sigue montado (oculto) para no romper refs ni el foco. Sin documento (cargando) no cambia.
- `<kbd>` en ambos: `rounded border border-line px-1 font-mono text-[11px] text-muted-hi` (sobre `bg-panel`/`bg-canvas`, `muted-hi` cumple AA).

## Estados
| Estado | Qué se ve |
|---|---|
| Chat · lista tras introducción | `<p>` + `<ul>`/`<ol>` sin guiones crudos; chips de id dentro de los ítems. |
| Chat · hallazgo único del Crítico | Insignia «alta» + texto, sin número; texto posterior debajo; veredicto. |
| Chat · Crítico sin severidades (viñetas normales) | Markdown normal (no se fuerza la lista de hallazgos). |
| Chat · lejos del final | Píldora a 12 px del borde, desvanecido de 24 px; nada legible queda bajo la píldora sin desvanecer. |
| Chat · 320 px | Listas con `pl-4`, sin desborde horizontal; la píldora cabe (`whitespace-nowrap`). |
| Inspector · switches apagado / encendido / foco / hover | Pista `bg-field` con borde interior `line` y bolita `muted-hi` / pista `bg-accent` con bolita blanca a la derecha / anillo global de 2 px alrededor de la fila / texto `fg` y borde de pista más claro. El estado no depende solo del color (posición de la bolita). |
| Inspector · 320 px | «Horizontal» cabe en su segmento; «Opacidad» y «Desenfoque» dejan ≥ 70 px al campo. |
| Inspector · menú Alinear abierto | Menú bajo el campo, ancho del campo (mín. 150 px), check en la opción activa. |
| Inspector · sin sombra | Sección «Sombra» solo con cabecera y `+`. |
| Lienzo vacío | Título, texto, dos botones; con herramienta de dibujo, la pista de dibujo. |
| Lienzo vacío · vista estrecha | `max-w-[360px] px-6`; los botones bajan de línea centrados (`flex-wrap`). |
| Capas vacío | Mensaje en `px-4 py-6`; contador «0» como hoy. |
| Sin conexión / error | Sin cambios (banda y aviso existentes). |
| Reduced motion | Sin fade de la píldora ni del vacío; la bolita del switch salta sin transición. |

## Diseño visual y movimiento
Tokens y primitivas de jav-app-ui; sin hex sueltos ni tokens nuevos.

- **Markdown:** `ul` `my-1.5 list-disc space-y-1 pl-4 marker:text-muted` (como hoy); `ol` igual con `list-decimal`; encabezado `mt-2.5 mb-1 font-semibold text-fg first:mt-0`; `p` como hoy.
- **Ir al final:** `absolute bottom-3 left-1/2 -translate-x-1/2 h-7 rounded-full border border-line bg-panel-hi/95 px-3 text-[11.5px] text-fg whitespace-nowrap shadow-lg shadow-black/40 backdrop-blur-sm animate-fade-in motion-reduce:animate-none transition-colors duration-150 hover:bg-field motion-reduce:transition-none`. Máscara del hilo cuando `away`: `[mask-image:linear-gradient(to_bottom,transparent,black_14px,black_calc(100%-24px),transparent)]`; si no, la de hoy. El cambio de máscara no se anima.
- **Switch:** fila `group flex h-7 w-full items-center justify-between gap-3 rounded-md text-left text-[12px] text-muted transition-colors duration-150 hover:text-fg motion-reduce:transition-none`; etiqueta `min-w-0 truncate`. Pista `relative h-4 w-7 shrink-0 rounded-full transition-colors duration-150 motion-reduce:transition-none`: apagada `bg-field ring-1 ring-inset ring-line group-hover:ring-muted/40`, encendida `bg-accent`. Bolita `absolute top-0.5 left-0.5 size-3 rounded-full transition-transform duration-150 ease-jav-out motion-reduce:transition-none`: apagada `bg-muted-hi`, encendida `translate-x-3 bg-white`. Pista y bolita `aria-hidden`. Foco: anillo global (no se toca).
- **Segmented de dirección:** contenido `flex items-center gap-1.5` con icono 12 + texto 11 px (lo pinta el `Segmented` existente).
- **SelectInput:** disparador = `inputClass` + `flex items-center justify-between gap-1 text-left`, chevron 12 `text-muted`; menú `className="w-full min-w-[150px]"`; opción `flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] focus-visible:outline-offset-[-2px]`, activa `bg-panel-hi text-fg`, resto `text-fg hover:bg-field`; `Check` 12 `text-accent-soft` alineado a la derecha. Entrada `animate-pop-in` `origin-top-left` (ya lo hace `Popover`).
- **Lienzo vacío:** contenedor `pointer-events-none absolute inset-0 grid place-items-center`; bloque `flex max-w-[360px] flex-col items-center px-6 text-center animate-fade-in motion-reduce:animate-none`; título `text-[15px] font-semibold text-fg`; texto `mt-1.5 text-[12.5px] leading-relaxed text-muted`; fila `pointer-events-auto mt-4 flex flex-wrap items-center justify-center gap-2`. Primario `flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-accent-hi active:scale-[0.97] active:duration-100 motion-reduce:transition-none`; secundario igual con `bg-field text-fg hover:bg-panel-hi` y sin `scale`. Una sola acción primaria en la zona.
- **Capas vacío:** `px-4 py-6 text-[12px] leading-relaxed text-muted`.
- Movimiento (jav-motion): fade 140 ms en la píldora y en el vacío (contenido que aparece), colores 150 ms, bolita 150 ms `ease-jav-out` (respuesta a una acción), press 100 ms en el primario. Nada se anima en el canvas ni durante arrastre. No hacen falta tokens nuevos.

## Técnico
- **Nuevo `src/editor/lib/markdown.ts`** (puro, sin React ni DOM, para probarlo con `tsx --test`):
  ```ts
  export type MdBlock =
    | { kind: "code"; text: string }
    | { kind: "id"; id: string; raw: string }
    | { kind: "heading"; text: string }
    | { kind: "para"; lines: string[] }
    | { kind: "list"; ordered: boolean; start: number; items: string[] };
  export function parseMarkdown(text: string): MdBlock[];

  export type Severity = "alta" | "media" | "baja";
  export interface Finding { severity: Severity | null; text: string }
  export type CritiqueSegment = { kind: "text"; text: string } | { kind: "findings"; items: Finding[] };
  export function parseCritique(text: string): {
    verdict: "APROBADO" | "CAMBIOS" | null;
    structured: boolean;
    segments: CritiqueSegment[]; // si !structured, un único { kind: "text", text: body }
  };
  ```
  `renderMarkdown` en `AgentChat.tsx` pasa a mapear `parseMarkdown` a JSX (mismas clases; `inline()` sobre ítems, líneas y encabezados). `Critique` usa `parseCritique`; los segmentos `text` van por `renderMarkdown`. `inline`, `IdParagraph`, `CodeSpan`, chips y `humanizeToolNames` no cambian. `ol` lleva `start` solo si ≠ 1.
- **Prueba nueva `src/editor/markdown.test.ts`** (`node:test` + `assert/strict`, como `tooltip.test.ts`): intro + viñetas (el ejemplo de agent-thread); intro + numerada que empieza en 3; mezcla viñeta→número abre dos listas; continuación con sangría; `#`/`##`; ``` con «- x» dentro queda como `code`; id suelto; párrafo normal con `<br>`; Crítico con `- [alta] …` único + texto posterior (structured, orden conservado, severidad «alta»); Crítico con `1) [media]` y `2) baja: …`; Crítico con viñetas sin severidad (no structured); veredicto `APROBADO`/`CAMBIOS`/ausente; continuación de hallazgo.
- `fields.tsx`: `Switch` nuevo; `SelectInput` con `Popover` (import de `./Popover.tsx`) y `label` obligatorio; `Field` `min-w-4`; `Section` no pinta el contenedor del cuerpo (ni su margen) si `children` es vacío/falsy (arregla también «Borde» sin borde).
- `Inspector.tsx`: quitar `Toggle` local y el import sin uso; `Switch` ×3; etiquetas Gap/Padding; dirección con texto; `label` en los tres `SelectInput`; secciones «Apariencia» y «Sombra».
- `Canvas.tsx`: el bloque vacío (hoy ~:508) usa `newId`, `collectIds`, `newNode`, `sendOps`, `useEditor` (todos ya importados o locales). Centro en mundo: `toWorld(r.left + r.width / 2, r.top + r.height / 2)` del `viewportRef`; `x/y = round(centro − 195 / 422)`; `parent: null`. Lee `tool` del store (ya hay selector). Sin cambios en `pick()` ni en el resto.
- `LayersPanel.tsx`: rama vacía antes del árbol; el `div role="tree"` sigue montado con `hidden` cuando `doc.children.length === 0`.
- **Coordinación con 007** (no implementada aún): su T15 cambia el vacío del canvas a «Página vacía» y su T14 integra páginas en `LayersPanel.tsx`; su T16 toca `AgentChat.tsx`; su T19, `ui-shots.ts`. Si 007 llega después, adapta el título/copy sobre esta estructura (botones incluidos). Ninguna tarea de 008 bloquea a 007 ni al revés.
- **Seguridad (jav-security):** sin cambios de servidor, red, procesos ni disco. El markdown sigue saliendo como nodos React con texto escapado (nada de `dangerouslySetInnerHTML`); `start` del `ol` es un entero parseado. El texto del chat viene de agentes que leen documentos (posible prompt injection): el parser no crea enlaces ni URLs.
- **Rendimiento:** `Markdown` y `Critique` ya están memoizados por texto; el parser es lineal. El Popover solo monta su menú abierto.

## Tareas
| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ux | Parser `lib/markdown.ts` + pruebas; `renderMarkdown` y `Critique` sobre el parser (orden conservado, hallazgo único con insignia); «Ir al final» en `bottom-3` con desvanecido y fade. No cambiar `aria-label="Mensaje para el agente"` del compositor (T3 lo usa). | `src/editor/lib/markdown.ts` (nuevo), `src/editor/markdown.test.ts` (nuevo), `src/editor/components/AgentChat.tsx` | — |
| T2 | ui | `Switch`; `SelectInput` con Popover y `label`; `Field` `min-w-4`; `Section` sin cuerpo vacío; en Inspector: switches, Gap/Padding, dirección con texto, Apariencia/Sombra, labels de menú. Incluye las clases de movimiento del switch. | `src/editor/components/fields.tsx`, `src/editor/components/Inspector.tsx` | — |
| T3 | ux | Lienzo vacío con «Crear frame» (crea centrado) y «Pedir al agente» (pestaña + foco del compositor), pista con herramienta de dibujo; Capas vacío. Respeta los cambios sin confirmar de ambos archivos. | `src/editor/components/Canvas.tsx`, `src/editor/components/LayersPanel.tsx` | — |
| T4 | ux | Estados de `ui-shots` con los selectores fijados en esta spec (ver abajo). | `scripts/ui-shots.ts` | — |
| T5 | ui | Actualizar skills (jav-app-ui: `Switch`, `SelectInput` = Popover `menuitemradio` con `label`, `lib/markdown.ts`, `Field` admite etiquetas de palabra; jav-app-ux: patrón de estado vacío del lienzo/capas y markdown soportado en el chat). Ejecutar `npm test`, `npm run typecheck` y `ui-shots` completo; revisar a ojo los estados nuevos y `layer-rename`, `agent-steps`, `agent-thread`, `narrow`, `agent-narrow-320`; revisar movimiento en el código (duración, easing, reduced motion). Corregir solo en sus archivos; lo demás, devolverlo a la tarea dueña. | `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md` | T1, T2, T3, T4 |

**Fase A en paralelo: T1, T2, T3, T4 · Fase B: T5.**

### Estados de `ui-shots` (T4)
Insertarlos justo antes de `LAST`; `LAST` pasa a `["frame-labels", "canvas-empty", "canvas-empty-agent", "canvas-empty-created", "disconnected"]`. Los que deben conservar el foco van a `KEEP_FOCUS`.
- **Semilla de chat:** tras copiar `documents/` al directorio aislado, añadir al `.agents.json` copiado (o crearlo como `[]`) un hilo con la forma de `ChatThread` (`src/core/chat.ts`; id `shot-markdown`, `provider: "claude"`, `status: "idle"`, `sessions: {}`, `at` ISO actuales). El título lo deriva el servidor del primer mensaje del usuario. Ítems, en orden:
  1. user, rol ui: «Formato del chat: listas y hallazgos»
  2. assistant, rol ui: «Corregido: separé las secciones 80 px y ajusté el CTA.\nFrames para revisión:\n- Landing completa\n- Hero con titular editorial\n  y subtítulo en dos líneas\n- Pie de página\n\n## Siguientes pasos\n3. Revisar el contraste del CTA secundario\n4. Probar a 390 px»
  3. assistant, rol critic: «- [alta] El CTA secundario no llega a AA sobre el fondo cálido. Usa `$jav.ink` en el texto.\nEl resto de la jerarquía funciona.\nVEREDICTO: CAMBIOS»
  4. assistant, rol critic: «1) [media] El titular y el subtítulo quedan muy juntos.\nRevisé también el pie.\n2) baja: el icono del pie es 2 px más pequeño que el resto.\nVEREDICTO: CAMBIOS»
  5–10. assistant, rol ui: seis párrafos de relleno de 2–3 frases cada uno (para que el hilo desborde a 1000 px de alto).
- `agent-markdown`: pestaña Agente → `[aria-label="Cambiar de conversación"]` → `menuitemradio` cuyo texto contiene «Formato del chat»; desplaza el hilo para que los ítems 2–4 queden visibles.
- `agent-markdown-away`: igual y desplaza el hilo hacia arriba 240 px desde el final (debe verse «Ir al final» y el desvanecido).
- `inspector-frame`: semilla por RPC (`batch`, como `frame-labels`) de `{ id: "shot-layout", type: "frame", name: "Prueba de inspector", x: 0, y: 3000, width: 480, height: 320, layout: "vertical", gap: 12, padding: [16, 24], wrap: true, radius: 12, opacity: 0.9, fill: "#ffffff", children: [] }`; pestaña Diseño; clic en `[data-layer-id="shot-layout"]`. Muestra switches (Envolver encendido, Recortar apagado), Gap/Padding y dirección con texto.
- `inspector-frame-lower`: mismo nodo; desplaza el scroller del panel derecho al final (Apariencia, Sombra sin sombra, Componente con «Reutilizable» apagado).
- `inspector-select-menu`: mismo nodo; foco de teclado en el botón cuyo texto empieza por «Alinear:» y Enter (menú abierto con foco en la opción marcada). Al terminar, borra `shot-layout` por RPC (`{ op: "delete", id: "shot-layout" }`) para no alterar los estados siguientes.
- `canvas-empty-agent`: tras `canvas-empty`, pestaña Diseño y clic en el botón «Pedir al agente» (pestaña Agente con el compositor enfocado).
- `canvas-empty-created`: vuelve a un documento en blanco nuevo (como `canvas-empty`) y clic en «Crear frame» (frame centrado y seleccionado; Capas con una fila).
- `canvas-empty` ya muestra el vacío de Capas: no hace falta un estado aparte.

## Criterios de aceptación
- [ ] `npm test` pasa, incluido `src/editor/markdown.test.ts` con todos los casos de «Técnico». (Errores preexistentes de `src/core/clone.test.ts` / `document-delta.test.ts` de la otra sesión no cuentan.)
- [ ] `npm run typecheck` sin errores nuevos (se ignoran los de `document-delta`/`clone` de la otra sesión).
- [ ] `npx tsx scripts/ui-shots.ts` sale con 0 (sin errores de JS) e incluye los 7 estados nuevos.
- [ ] `agent-markdown`: «Frames para revisión:» en párrafo y tres viñetas reales (la segunda con su continuación en el mismo ítem); «Siguientes pasos» en negrita; lista numerada que empieza en 3; primer mensaje del Crítico con insignia «alta», sin número y con «El resto de la jerarquía funciona.» debajo; segundo con 1 y 2, insignias «media» y «baja», y «Revisé también el pie.» entre ambos.
- [ ] `agent-markdown-away`: la píldora está a 12 px del borde inferior del hilo y el texto bajo ella está desvanecido. `agent-narrow-320` sin desborde.
- [ ] `inspector-frame` / `inspector-frame-lower`: no queda ningún `input[type=checkbox]` en el Inspector (`document.querySelectorAll('aside input[type=checkbox]').length === 0` con el panel Diseño abierto); tres `[role="switch"]` con `aria-checked` correcto; «Gap», «Padding», «Libre/Horizontal/Vertical», «Apariencia» (Radio, Opacidad) y «Sombra» visibles; sin «↔», «|o|», «R», «%» ni «Efectos».
- [ ] `inspector-select-menu`: menú `role="menu"` con 4 `menuitemradio`, uno `aria-checked="true"` con foco; ningún `<select>` en las secciones Auto layout ni Texto.
- [ ] Switch con teclado: Tab llega a la fila, Espacio alterna y envía la op (se deshace con ⌘Z); anillo de foco visible.
- [ ] `canvas-empty`: título, texto con chip «F», «Crear frame» (primario azul) y «Pedir al agente»; Capas muestra «Aún no hay capas. Crea un frame con F.».
- [ ] `canvas-empty-created`: un frame 390 × 844 centrado en la vista y seleccionado; ⌘Z lo quita y vuelve el vacío. `canvas-empty-agent`: pestaña Agente activa y `document.activeElement` es el compositor.
- [ ] Con F pulsado en el lienzo vacío, los botones se sustituyen por «Haz clic o arrastra para dibujar. Esc cancela.».
- [ ] Movimiento: todas las transiciones nuevas llevan `motion-reduce:` y usan duraciones/easings de jav-motion; nada nuevo anima `width/height/top/left`.
- [ ] Ningún `title=` nuevo en el chrome; todos los tooltips por `data-tip`. Copy exactamente como en esta spec.
- [ ] Skills jav-app-ui y jav-app-ux actualizadas en el mismo cambio.
- [ ] `git diff` no toca ningún archivo de la lista de la otra sesión ni `docs/specs/007-*`.

## Preguntas abiertas
Ninguna bloqueante. Decisiones tomadas que se pueden revisar:
1. «Crear frame» crea un frame 390 × 844 centrado en vez de activar la herramienta (ver C). Si prefieres la herramienta, basta con `setTool("frame")` y la pista de dibujo ya cubre ese estado.
2. Pendiente para otra spec: los `<select>` nativos de modo de tamaño (`SizeInput`) y de variables de color (`ColorInput`).
3. «Gap» y «Padding» se quedan en inglés (pedido explícito; términos de Figma que el usuario ya usa). El resto de etiquetas, en español.
