# 003 · Chat sin jerga, menús del chat y motion

Origen: auditoría `.factory/audits/2026-10-28-ui.md` (hallazgos 7 —solo la parte del editor—, 8, 9, 14, 15, 21, 22, 23, 24). Se ejecuta **después de la spec 002** y parte de su resultado (tokens `accent`/`accent-hi`/`accent-soft`, rol UX turquesa, `Popover` con prop `role`, botón "Agente" en la barra, `ui-shots` con `tab()` y estados nuevos). Rutas y líneas verificadas contra el código actual (antes de 002; 002 solo toca en `AgentChat.tsx` las líneas 502 y 935).

## Objetivo
El chat enseña ids crudos ("Captura · fo5ha6", "fo5ha6" suelto) y nombres de herramientas (`jav_find_space`); los menús del compositor tienen anchos y copy distintos, la píldora de rol mezcla dos colores de rol y el foco se ve donde no toca. Además el movimiento del chrome no sigue los tokens de jav-motion (pulsos en bloque, intervalos que re-renderizan, transiciones sin duración ni reduced motion). Esta spec hace que el chat hable en el idioma del usuario (capas por su nombre, clicables) y deja el movimiento del chrome alineado con jav-motion.

**Fuera de alcance:** los prompts, resúmenes de pasos y textos que genera el servidor (`src/server/agents.ts`, ver "Fuera de alcance / para el agente de seguridad"); el texto que escribe el usuario (sus mensajes se muestran tal cual); animaciones dentro del canvas salvo las etiquetas de frame.

## Experiencia

### 1 · Pasos y mensajes sin ids ni jerga (hallazgo 7, parte del editor)
- **Etiquetas de pasos:** cada paso usa una etiqueta en español. Nunca se muestra un nombre `jav_*`: si una herramienta `jav_*` no tiene etiqueta conocida, se muestra "Paso de Jav". Herramientas no `jav_*` (no deberían aparecer) se muestran tal cual.
- **Ids en pasos** ("Captura · fo5ha6"): si el resumen del paso es un id que existe en el documento, se muestra como chip con el **nombre de la capa** ("Captura · [Tarjeta Plan Pro]"). Si no existe (capa borrada o de otro documento), se muestra solo la etiqueta ("Captura") y el id queda en `title="Id: fo5ha6"`.
- **Ids en mensajes del agente:**
  - `` `id` `` que existe → chip con el nombre (como hoy).
  - Id suelto al final de línea que existe → chip con el nombre.
  - Párrafo que es solo un id que no existe → no se muestra.
  - Id suelto que no existe dentro de una frase → texto normal (puede no ser un id).
- **Chip de capa** (`LayerChip`, nuevo dentro de `AgentChat.tsx`): `inline-flex max-w-full items-baseline rounded-md bg-accent/15 px-1.5 font-medium text-accent-soft hover:bg-accent/25`, nombre con `truncate`, `title="Seleccionar «{nombre}» en el lienzo"`, `aria-label` igual. Clic → selecciona la capa. Se usa en pasos y en mensajes (sustituye el botón subrayado de `ToolRow` y el de `CodeSpan`).
- **Nombres de herramientas en mensajes del agente y del Crítico:** `(jav_find_space)` o `` (`jav_find_space`) `` se elimina; `jav_screenshot` o `` `jav_screenshot` `` suelto se sustituye por «Captura» (la etiqueta). Los mensajes del usuario no se alteran.

### 2 · Foco (hallazgo 8)
- El título de la conversación no muestra anillo salvo con teclado real; su anillo va dentro del botón (`focus-visible:outline-offset-[-2px]`) para no salirse de la cabecera.
- El compositor solo resalta el borde cuando el foco está en el **campo de texto** (`has-[textarea:focus]:border-accent/50`), no cuando está en uno de sus menús. Sin `ring` extra.
- La captura `agent-thread` de la auditoría mostraba el anillo porque `ui-shots` hacía `el.click()` (detail 0 = teclado para `Popover`). `ui-shots` pasa a clics con `detail: 1`.

### 3 · Píldora de rol (hallazgo 9)
- El chip de crítica automática deja de ser ámbar: `bg-panel-hi text-muted-hi`, icono `RefreshCw` 10 + número. `title` y `aria-label` "Crítica automática: {n} ronda(s)".
- `aria-label` del disparador: "Rol: {rol}. Crítica automática: {n} ronda(s)" (o "Rol: Crítico" sin crítica).

### 4 · Chat vacío (hallazgo 21)
- Título "¿Qué diseñamos hoy?" (sin cambios). Subtítulo: **"Elige quién trabaja y describe lo que necesitas."**
- Tarjeta de rol seleccionada: borde y fondo del rol (como hoy) + `Check` 14 en el color del rol a la derecha (no depender solo del color).
- Sugerencias: icono `Sparkles` 13 a la izquierda (como en el menú "+"), sin la flecha `ArrowUpRight` (sugiere enlace externo). `title="Usar esta sugerencia"`. Clic rellena el compositor (no envía), como hoy.

### 5 · Menús del compositor (hallazgo 22)
- Menús de rol y de modelo con el mismo ancho: `w-[280px]`.
- Opciones de modelo más compactas (`py-1.5`) para tapar menos el chat vacío.
- Copy de Codex por defecto: etiqueta "Codex por defecto", detalle **"Usa el modelo de tu configuración"**.
- Opciones deshabilitadas con `title`: proveedor no instalado → "No instalado. Instala {Claude Code|Codex} y reinicia Jav Design."; fijo en la conversación → "Cada conversación sigue con su agente; abre una nueva para cambiarlo" (como hoy).

### 6 · Título del hilo (hallazgo 23)
- El título (disparador del menú de conversaciones y el texto estático cuando no hay lista) lleva `title={título completo}`.

### 7 · Etiquetas de frames en canvas (hallazgo 24)
- Componentes: icono `Diamond` 11 (lucide) en vez del carácter `◆`.
- Posición `top: Math.max(4, y - 20)`: nunca se salen por arriba del viewport.
- `title` con el nombre completo. Sin nombre: tipo en español ("Frame", "Rectángulo", …), no `frame`.

### 8 · Movimiento (hallazgos 14, 15)
Ver tabla en "Diseño visual y movimiento".

## Estados
| Vista | Qué se ve |
|---|---|
| Chat vacío | Logo, "¿Qué diseñamos hoy?", "Elige quién trabaja y describe lo que necesitas.", tres tarjetas de rol (la elegida con check), "Prueba con" + 2 sugerencias. Sin proveedores: aviso rojo actual. |
| Trabajando | Un solo indicador vivo: el punto `animate-ping` de `Working` en el chat; en la barra de herramientas, un punto ping junto a "{Rol} trabajando…" (el icono `Bot` queda estático). Pestaña "Agente" con punto estático del rol. |
| Pasos | Etiquetas en español; ids como chips con nombre o, si la capa no existe, solo la etiqueta. Errores nunca se pliegan (sin cambios). |
| Error de herramienta | Icono `X` rojo + etiqueta + resumen (sin `jav_*`). |
| Desbordado | Nombres largos en chips truncados con `title`; título del hilo truncado con `title`; menús de 280 px con scroll si superan `min(440px, 70vh)`. |
| Ancho mínimo (320) | Píldora de rol oculta el nombre (`@max-[330px]:hidden`, como hoy) pero conserva punto + chip de crítica; el `aria-label` lo nombra todo. |
| Reduced motion | Sin pop-in, sin fade-in, sin ping, sin rotación animada del chevron, sin escala al pulsar, scroll al final instantáneo. El spinner de pasos en curso se queda. |
| Desconectado | Punto de conexión rojo estático (la banda de 002 ya lo explica). |

## Diseño visual y movimiento

### Tokens y primitivas
- Chips de capa: `bg-accent/15 text-accent-soft` (6,3:1). Chip de crítica: `bg-panel-hi text-muted-hi` (6,0:1).
- Menús: `Popover` existente; `MENU_ITEM` existente de `AgentChat.tsx`.
- Iconos lucide: `Diamond` 11 (etiquetas), `Sparkles` 13 (sugerencias), `Check` 14 (rol elegido).

### Movimiento (tokens de jav-motion)
| Dónde | Qué | Duración / easing | Reduced motion |
|---|---|---|---|
| `Popover` (todos los menús) | `animate-pop-in`; origen según lado/alineación: `origin-bottom-left`/`origin-bottom-right` si `side="top"`, `origin-top-left`/`origin-top-right` si abre hacia abajo. Sin animación de salida | 160 ms `ease-jav-out` (token) | `motion-reduce:animate-none` |
| Mensajes y grupos de pasos nuevos | `animate-fade-in` en el contenedor de cada entrada (clave estable = id del primer item, solo anima al montarse) | 140 ms (token) | `motion-reduce:animate-none` |
| Scroll al final del chat | `behavior: "smooth"` si el usuario ya estaba abajo y llega un item nuevo; instantáneo al cambiar de conversación | nativo | instantáneo (`matchMedia("(prefers-reduced-motion: reduce)")`) |
| Botón Enviar / Detener, Exportar | `active:scale-[0.97]` + `transition-[background-color,opacity,transform] duration-100` | 100 ms | `motion-reduce:transition-none motion-reduce:active:scale-100` |
| Botones de icono y píldoras (cabecera del chat, compositor, barra superior, barra de herramientas) | `transition-colors duration-150` | 150 ms | `motion-reduce:transition-none` |
| Chevron de Capas y de grupos de pasos | `transition-transform duration-150 ease-jav-out` | 150 ms | `motion-reduce:transition-none` |
| Barra de herramientas trabajando | Icono `Bot` estático; punto `size-1.5` con `animate-ping` (patrón de `Working`) en el color del rol (o `bg-agent` para agentes externos) | `animate-ping` de Tailwind | `motion-reduce:animate-none` (queda el punto estático) |
| Punto de conexión (barra superior) | Sin `animate-pulse`: rojo estático | — | — |
| Punto "Editado por un agente" en Capas | Sin `animate-pulse`: estático (el flash del canvas ya anima; nunca varios pulsos a la vez) | — | — |

Sin librerías nuevas. Solo `opacity`, `transform` y colores.

## Técnico

| Archivo | Cambios |
|---|---|
| `src/core/chat.ts` | Mover `TOOL_LABELS` desde `AgentChat.tsx` (mismos valores) y exportar `toolLabel(tool?: string): string` y `humanizeToolNames(text: string): string`. Cambiar el `hint` de Codex por defecto a "Usa el modelo de tu configuración". Solo añade exports; `threadTitle`, `ROLES`, `PROVIDERS` mantienen su forma (los usa `src/server/agents.ts`). |
| `src/core/chat.test.ts` (nuevo) | Pruebas de `toolLabel` y `humanizeToolNames` (casos abajo). |
| `src/editor/components/AgentChat.tsx` | Importa `toolLabel`/`humanizeToolNames` (borra su `TOOL_LABELS`); `LayerChip`; `ToolRow` resuelve ids a nombre con un selector que devuelve string (como `CodeSpan`: nunca objetos nuevos en el selector, error React #185); `inline`/`renderMarkdown` aplican `humanizeToolNames` a mensajes de agente y Crítico y omiten párrafos que son solo un id inexistente; foco del título y del compositor; píldora de rol; chat vacío; menús de 280 px; `title` en título y opciones deshabilitadas. Después (T4), motion del chat. |
| `src/editor/components/Toolbar.tsx` | Icono estático + punto ping; sustituir `setInterval(1000)` por un `setTimeout` que vence cuando la última actividad externa cumple 8 s (`8000 - (Date.now() - at)`), y se reprograma cuando cambia `last`. Botones `transition-colors duration-150`. |
| `src/editor/components/TopBar.tsx` | Punto de conexión estático; `active:scale-[0.97]` en Exportar; `duration-150` en botones de icono. |
| `src/editor/components/LayersPanel.tsx` | Chevron con duración/easing/reduced motion; punto de agente sin `animate-pulse`. |
| `src/editor/components/Popover.tsx` | `animate-pop-in` + origen (clases literales completas para que Tailwind las genere). |
| `src/editor/components/Overlay.tsx` | Etiquetas de frame: `Diamond`, `Math.max(4, y - 20)`, `title`, tipo en español. |
| `scripts/ui-shots.ts` | `click`/`clickText`/`tab` disparan `new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })` en vez de `el.click()`. |
| `.claude/skills/jav-motion/SKILL.md` | Añadir: origen de `pop-in` con alineación; "estados que caducan: `setTimeout` hasta el vencimiento, nunca `setInterval` que re-renderiza"; "estado desconectado o editado no pulsa: solo lo vivo (agente trabajando) usa ping". |

### Contrato de `src/core/chat.ts`
```ts
export const TOOL_LABELS: Record<string, string>;
/** Etiqueta en español; nunca devuelve un nombre jav_* crudo. */
export function toolLabel(tool: string | undefined): string;
/** Quita "(jav_x)" y "(`jav_x`)" y sustituye "jav_x" / "`jav_x`" sueltos por «Etiqueta». Colapsa espacios dobles. */
export function humanizeToolNames(text: string): string;
```
Casos mínimos de prueba:
- `toolLabel("jav_screenshot")` → "Captura"; `toolLabel("jav_algo_nuevo")` → "Paso de Jav"; `toolLabel(undefined)` → "Paso"; `toolLabel("Bash")` → "Bash".
- `humanizeToolNames("Crea en un espacio libre (jav_find_space) una tarjeta")` → "Crea en un espacio libre una tarjeta".
- `humanizeToolNames("Usé `jav_screenshot` para verificar")` → "Usé «Captura» para verificar".
- `humanizeToolNames("sin herramientas")` → igual.

### Seguridad (jav-security)
- Sin endpoints, mensajes WS ni procesos nuevos. El texto de agentes sigue renderizándose como nodos React (sin `dangerouslySetInnerHTML`); los chips solo llaman a `setSelection` con ids que existen en el documento.
- `src/core/chat.ts` también lo importa el servidor: los cambios son exports nuevos y un `hint`; no cambia ningún tipo que viaje por WS.

### Rendimiento
- `Toolbar` deja de re-renderizar cada segundo. `Working` mantiene su intervalo de 1 s (enseña segundos) solo mientras hay un agente trabajando.
- Selectores de nombre de capa devuelven `string | null`.

## Tareas
| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ux | `TOOL_LABELS`, `toolLabel`, `humanizeToolNames` en el núcleo del chat con pruebas; copy del modelo Codex por defecto (hallazgos 7, 22) | `src/core/chat.ts`, `src/core/chat.test.ts` (nuevo) | spec 002 |
| T2 | motion | Motion del chrome fuera del chat: `Popover` con pop-in y origen, barra de herramientas (punto ping, `setTimeout`), punto de conexión estático, press en Exportar, chevron y punto de Capas; actualizar skill jav-motion (hallazgos 14, 15) | `src/editor/components/Popover.tsx`, `src/editor/components/Toolbar.tsx`, `src/editor/components/TopBar.tsx`, `src/editor/components/LayersPanel.tsx`, `.claude/skills/jav-motion/SKILL.md` | spec 002 |
| T3 | ui | Etiquetas de frame en canvas (`Diamond`, clamp, `title`, tipo en español) y clics con `detail: 1` en `ui-shots` (hallazgos 8, 24) | `src/editor/components/Overlay.tsx`, `scripts/ui-shots.ts` | spec 002 |
| T4 | ux | Chat: pasos y mensajes sin ids ni `jav_*` con `LayerChip`, foco del título y del compositor, píldora de rol neutra, chat vacío, menús de 280 px con copy y `title`, `title` del hilo (hallazgos 7, 8, 9, 21, 22, 23) | `src/editor/components/AgentChat.tsx` | T1 |
| T5 | motion | Motion del chat: fade-in de entradas nuevas, scroll suave condicionado, press en Enviar/Detener, `duration-150` en botones y píldoras, chevron de pasos con reduced motion (hallazgo 15) | `src/editor/components/AgentChat.tsx` | T4 |

Contratos:
- T4 consume la API de T1 exactamente como está en "Contrato de `src/core/chat.ts`".
- T2 no cambia la API de `Popover` (props de 002 incluidas); solo clases.
- T5 no cambia estructura ni copy de `AgentChat.tsx`: solo clases y la lógica de scroll en `Conversation`.

**Fase A en paralelo: T1, T2, T3 · Fase B: T4 · Fase C: T5.**

## Criterios de aceptación
- [ ] `npm run typecheck` y `npm test` limpios; `src/core/chat.test.ts` cubre los casos de arriba.
- [ ] `npx tsx scripts/ui-shots.ts` sin errores de JavaScript.
- [ ] Captura `agent-thread`: ningún texto `jav_*` ni id crudo visible en pasos ni mensajes del agente; ids existentes como chips con nombre de capa; título del hilo sin anillo de foco; compositor sin borde azul con el menú cerrado.
- [ ] Capturas `agent-role-menu` y `agent-model-menu`: ambos menús de 280 px; chip de crítica gris (`bg-panel-hi`), no ámbar; "Codex por defecto · Usa el modelo de tu configuración".
- [ ] Captura `agent-empty`: subtítulo "Elige quién trabaja y describe lo que necesitas.", rol elegido con check, sugerencias con `Sparkles` y sin flecha ↗.
- [ ] Captura `design`: etiquetas de frame con icono `Diamond` en componentes y sin `◆` de texto.
- [ ] `grep -rn "animate-pulse\|setInterval" src/editor/components` solo devuelve el `setInterval` de `Working` en `AgentChat.tsx`.
- [ ] `grep -rn "jav_" src/editor/components` no devuelve nada (las etiquetas viven en `src/core/chat.ts`).
- [ ] Revisión de código de motion: cada animación nueva lleva su `motion-reduce:` y usa los tokens de la tabla; con `prefers-reduced-motion` (DevTools → Rendering) no hay pop-in, fade-in, ping ni escala.
- [ ] Skill `jav-motion` actualizada.

## Fuera de alcance / para el agente de seguridad
- **Prompts y resúmenes del servidor** (hallazgo 7, parte de servidor): en `src/server/agents.ts`, que los resúmenes de pasos usen nombres de capa cuando los haya y que los prompts del sistema no pidan "termina con el id" ni citen `jav_*` en texto que llega al usuario. El editor ya se defiende de ambos con esta spec, pero el origen está en el servidor.
- **Deshacer/Rehacer deshabilitados** (heredado de 002): requiere `canUndo`/`canRedo` desde `src/server/main.ts`.

## Preguntas abiertas
Ninguna bloquea. Decisiones tomadas que conviene confirmar:
1. Los mensajes del usuario se muestran tal cual, aunque contengan `jav_*` (es su texto). El título del hilo ya los limpia (`threadTitle`).
2. Un id de paso que ya no existe se oculta (queda en `title`) en vez de mostrarse como "capa eliminada", porque el editor no puede saber con certeza que era una capa.
