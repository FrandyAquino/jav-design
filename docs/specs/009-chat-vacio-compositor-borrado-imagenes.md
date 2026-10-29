# 009 · Chat vacío, compositor estrecho, red de seguridad al borrar e imágenes del chat

Estado de partida: capturas `.factory/shots/20261029-150147/` (`agent-empty`, `agent-narrow`, `agent-narrow-320`, `agent-attach-full`, `agent-thread-images`, `agent-image-preview`, `agent-attachments`, `context-menu`).

## Objetivo
1. **Chat vacío con intención.** Hoy el panel del agente vacío es logo + «¿Qué diseñamos hoy?» + un párrafo + 3 sugerencias fijas pegadas arriba, y un hueco de ~400 px hasta el compositor. Debe ocupar el alto con un bloque centrado y útil: qué modo va a trabajar (Diseñador → Crítico), qué contexto recibirá el agente (selección o página) y sugerencias que dependan de ese contexto, más acciones rápidas.
2. **Compositor que no se rompe.** A 340 px (ancho por defecto) el modelo ya sale como «So…» y a 320 px como «Op…» con «Compl…» y el botón de enviar empujado fuera (captura `agent-narrow`). Más alto el área de texto y una fila de controles con prioridad de colapso verificada a 320, 340, 400 y 520 px.
3. **Borrar con red de seguridad.** Supr/⌫, «Borrar» del menú contextual y «Borrar selección» del Inspector borran sin decir nada. Se añade un aviso «Borraste «Nombre» · Deshacer» y una confirmación en el mismo sitio solo para borrados grandes. No existe sistema de avisos (toasts): se crea uno mínimo y reutilizable.
4. **Imágenes del chat que se ven y se amplían.** Miniaturas que parecen «un cuadro oscuro con una barra blanca» y que en la bandeja no se pueden ampliar. Causa real investigada abajo (Técnico · D). Vista previa ampliada tipo lightbox, con galería, desde bandeja y mensajes.

Fuera de alcance: migrar el aviso de error (`showError`) al nuevo sistema de avisos (ver Preguntas abiertas), avisos para borrados hechos por agentes (ya salen en el feed de actividad), cambios en el historial del servidor (`DocStore.undo`), cambios de CSP o del servidor de adjuntos (no hacen falta: ver D), sugerencias del menú `+` del compositor (siguen siendo `SUGGESTIONS` de `roles.ts`).

## Experiencia

### A. Chat vacío (`EmptyChat.tsx`)

Bloque único, centrado vertical y horizontalmente en el espacio sobre el compositor (`max-w-[420px]`); si no cabe, empieza arriba y hace scroll (nunca se corta). De arriba abajo:

1. **Cabecera.** Icono J 32 px (como hoy), título «¿Qué diseñamos hoy?» (15 px, 600). Subtítulo 12 px `text-muted`:
   - Diseñador: «Describe lo que necesitas y el agente lo construye en el canvas.»
   - Crítico: «El Crítico revisa con capturas y no edita nada.»
2. **Modo** (una línea, 11.5 px `text-muted`, puntos de rol de 6 px, `data-tip="Cámbialo en el selector de modo, abajo"`):
   - Diseñador con crítica automática N ≥ 1: «● Diseñador construye → ● Crítico revisa · N ronda(s)» (punto `bg-role-ui` y `bg-role-critic`; «→» es `ArrowRight` 12 `aria-hidden`; texto accesible «Diseñador construye y el Crítico revisa, N rondas»).
   - Diseñador con crítica 0: «● Diseñador construye · Sin crítica automática».
   - Crítico: «● Crítico revisa con capturas · Solo lectura».
   No es un control: no hay botón que finja serlo. El selector real sigue en el compositor.
3. **Contexto** (etiqueta «Contexto» 11 px `text-muted` + un chip `h-7 rounded-full bg-panel-hi px-2.5 text-[11.5px]`, `truncate` con `data-tip` del texto completo):
   - Selección de 1 capa y «Enviar la selección» activo: `Crosshair` 12 `text-accent-soft` + «Login» + `text-muted` « · Frame» (tipo en español, `NODE_TYPE_LABEL`).
   - Selección de 2+: «Login, Home» + `text-muted` « +3» (como el chip del compositor).
   - Selección con «Enviar la selección» apagado: `Crosshair` `text-muted` + «Selección sin enviar» + botón de texto «Incluir» (`h-6 px-2 text-accent-soft`, `setPrefs({ withSelection: true })`).
   - Sin selección: `File` 12 + «Página «Página 1»» + « · vacía» o « · 5 elementos» (raíces de la página: `pageRoots(doc, pageId).length`; «1 elemento»).
   - Sin documento: «Sin documento abierto».
4. **Sugerencias** (encabezado «Ideas para empezar», 11 px 500 `text-muted`). Hasta 4 tarjetas (3 si el contenedor < 360 px), rejilla de 1 columna; 2 columnas si el panel ≥ 480 px (`@min-[480px]:grid-cols-2` sobre el contenedor del chat). Cada tarjeta es un `button` que **rellena** el compositor y lo enfoca (evento `jav:prompt`, como hoy); nunca envía. Tarjeta: icono lucide 14 en cuadro `size-7 rounded-lg bg-panel-hi text-muted`, título 12 px 500 `text-fg` y descripción 11 px `text-muted`, cada uno en una línea `truncate` con `data-tip` = texto del prompt completo. `«N»` = nombre de la capa recortado a 32 caracteres con «…». Conjuntos (función pura `emptySuggestions(ctx)`):

   | Contexto | Icono · título · descripción → prompt que rellena |
   |---|---|
   | Diseñador · 1 frame seleccionado | `Layers` · «Estados de «N»» · «Vacío, carga y error al lado» → «Añade a «N» sus estados vacío, carga y error como frames al lado.» |
   | | `Smartphone` · «Versión móvil» · «390 px, junto al original» → «Crea la versión móvil (390 px) de «N» junto al original.» |
   | | `Shuffle` · «2 variantes» · «Otra jerarquía, al lado» → «Haz 2 variantes de «N» con otra jerarquía visual, al lado del original.» |
   | | `ScanSearch` · «Revisar y corregir» · «Jerarquía, contraste, espaciado» → «Revisa «N»: jerarquía, contraste, espaciado y copy. Corrige lo que falle.» |
   | Diseñador · 1 capa que no es frame | `Wand2` · «Mejorar «N»» · «Que encaje con su pantalla» → «Mejora «N» para que encaje con el resto de la pantalla.» · y `ScanSearch` «Revisar y corregir» (igual que arriba) |
   | Diseñador · 2+ capas | `Paintbrush` · «Unificar estilo» · «Mismos colores, radios y tipografía» → «Unifica el estilo de las K capas seleccionadas: colores, radios y tipografía.» · `Component` · «Hacer componente» · «Reutilizable en todo el documento» → «Convierte la selección en un componente reutilizable y sustituye las copias por instancias.» · `ScanSearch` · «Revisar la selección» → «Revisa las K capas seleccionadas y corrige lo que falle.» |
   | Diseñador · página vacía | `LogIn` · «Login móvil» · «Con el estilo Jav» → «Diseña una pantalla de login móvil con el estilo Jav.» · `LayoutTemplate` · «Landing de producto» · «Con el kit shadcn» → «Crea una landing de producto con el kit shadcn.» · `Footprints` · «Onboarding» · «3 pasos para una app de finanzas» → «Diseña un onboarding de 3 pasos para una app de finanzas.» · `LayoutDashboard` · «Dashboard» · «Tarjetas de métricas y tabla» → «Diseña un dashboard con tarjetas de métricas y una tabla de actividad.» |
   | Diseñador · página con contenido, sin selección | `ScanSearch` · «Revisar la página» · «Problemas por prioridad» → «Revisa la página «P» y lista los problemas por prioridad.» · `SquarePlus` · «Pantalla nueva» · «Coherente con las existentes» → «Añade a «P» una pantalla de ajustes coherente con las existentes.» · `Smartphone` · «Versión móvil» · «De cada pantalla» → «Crea la versión móvil (390 px) de cada pantalla de «P».» · `Palette` · «Pasar a variables» · «Colores y tipografía» → «Pasa los colores y la tipografía de «P» a variables y úsalas.» |
   | Crítico · con selección | `ScanSearch` · «Criticar «N»» · «Con capturas y severidad» → «Critica «N» con capturas y ordena los problemas por severidad.» · `Contrast` · «Contraste y toque» · «AA y objetivos de 44 px» → «Comprueba contraste AA y tamaños de toque en «N».» |
   | Crítico · sin selección | `ScanSearch` · «Revisar la página» → «Revisa la página «P» y lista los problemas por severidad.» · `Files` · «Revisar el documento» · «Todas las páginas» → «Revisa todo el documento y lista los problemas.» |

   «P» = nombre de la página activa. La selección solo entra en el contexto si «Enviar la selección» está activo; si está apagado, se usan los conjuntos «sin selección».
5. **Acciones rápidas** (fila `flex-wrap gap-2`, píldoras `h-8 rounded-full border border-line px-3 text-[12px] text-muted hover:bg-panel-hi hover:text-fg`, icono 14):
   - «Subir imagen» (`ImagePlus`): abre el selector de archivos (input propio `accept={ACCEPT} multiple hidden`) y llama a `addFiles`.
   - «Capturar selección» / «Capturar canvas» (`Camera`, según haya selección): `addCapture()` y enfoca el compositor.
   - Deshabilitadas (`aria-disabled`, `opacity-50 cursor-not-allowed`, `data-tip` con el motivo): bandeja llena → `MAX_MESSAGE`; sin documento → «No hay ningún documento abierto» (solo la captura); sin conexión → «Sin conexión con el servidor Jav».
6. **Pie** (11 px `text-muted`): «<kbd>↵</kbd> envía · <kbd>⇧</kbd><kbd>↵</kbd> nueva línea» (kbd con el estilo de jav-app-ui). Si el plan está disponible, añade « · <kbd>⇧</kbd><kbd>Tab</kbd> modo plan».
7. Sin `claude` ni `codex`: el aviso actual (rojo, mismo texto) va justo bajo la cabecera y las sugerencias siguen visibles (rellenan texto) pero las acciones rápidas no cambian.

### B. Compositor (`Composer.tsx`, `ModePicker.tsx`, `AgentSettings.tsx`)

- **Más alto:** `textarea` con `rows={2}` y `min-h-[64px]` (antes 44), máximo 200 px como hoy. Mismo padding.
- **Orden de la fila** (sin cambios de orden): `[+] [clip] [Modo] [Modelo · esfuerzo] [Permisos] [Plan] … [Enviar]`.
- **«Subir imagen…» en el menú `+`**, primera opción (icono `ImagePlus` 14), siempre presente: misma lógica que el clip (input propio en `Composer`, `addFiles`), deshabilitada con `MAX_MESSAGE` si la bandeja está llena. El clip sigue visible solo con contenedor ≥ 440 px.
- **Prioridad de colapso** (container queries; ancho del contenedor ≈ panel − 26 px). Cada paso se suma al anterior:

  | Contenedor | Qué cambia |
  |---|---|
  | ≥ 520 | Todo con texto: «● Diseñar ↻1 ⌄», «Sonnet 5.5 · Alto ⌄», permisos con etiqueta si no es Editar («Solo lectura», «Completo»), «☰ Plan» si está activo. |
  | < 520 | Se ocultan el esfuerzo («· Alto») y el chip de rondas («↻1»). Ambos siguen en `aria-label` y `data-tip` («Modelo: Sonnet 5.5 · esfuerzo alto»; «Diseñador · Crítica automática: 1 ronda»). |
  | < 440 | Sin chevrons en Modo y Permisos; Permisos siempre en icono (ojo / lápiz / candado abierto) con su tono (`text-fg` en Solo lectura, `text-role-critic` en Completo); Plan siempre en icono (`aria-pressed`; activo `bg-accent/15 text-accent-soft`); se oculta el clip (vive en `+`). |
  | < 360 | Modo solo con su punto: píldora `size-8` centrada (`aria-label` y `data-tip` «Modo: Diseñador · Crítica automática: 1 ronda»). `gap-0` en la fila. |
  | Siempre | El modelo **no se trunca** a ≥ 294 px de contenedor (panel 320). El chevron del modelo no desaparece. Último recurso por debajo de 294: `truncate` con mín. 56 px. Enviar y `+` nunca encogen. |

  Cuentas con las píldoras `h-8` (px-2 bajo 440): a 314 px (panel 340) quedan `+` 32 · Modo 32 · «GPT-6.1 Sol ⌄» ≈ 99 · Permisos 32 · Plan 32 · Enviar 32 · padding 12 = 271 ≤ 314. A 374 (panel 400) con Modo «● Diseñar» ≈ 72: 323 ≤ 374. A 494 (panel 520) con «● Diseñar ⌄» 101, «Completo ⌄» 100 y «☰ Plan» 66: 32+32+101+105+100+66+32+12+gaps 14 = 494 (límite; el clip se queda, el esfuerzo ya está oculto).
- Se mantiene todo lo demás del patrón «Compositor del chat» de jav-app-ux (Mayús+Tab, `aria-live` del plan, `settingsToSend`). **Actualiza esa sección de la skill** (`.claude/skills/jav-app-ux/SKILL.md`, «Prioridad al estrecharse») con esta tabla en el mismo cambio.

### C. Borrar con red de seguridad

Entradas: Supr/⌫ (`App.tsx`), «Borrar» del menú contextual (`ContextMenu.tsx` ya llama a `deleteSelection`), «Borrar selección» del Inspector (hoy manda `sendOps` directo: pasa a `deleteSelection()`), y ⌘X (corta).

1. **Plan del borrado** (puro): capas de más arriba de la selección editable (si están padre e hijo, solo el padre), número total de nodos (descendientes incluidos), «pantallas» = cuántas son frames raíz de la página, etiqueta y las ops para restaurar.
2. **Borrado normal** (por debajo del umbral): se envía el lote `delete` («Borrar») como hoy y se limpia la selección. Cuando el documento confirma que esas capas ya no están (siguiente `doc`/`doc:delta`, normalmente < 100 ms), sale el aviso:
   - 1 capa: «Borraste «Login»» · botón «Deshacer».
   - 2 capas: «Borraste «Login» y «Home»» · «Deshacer».
   - 3+ capas: «Borraste 3 capas» (o «Borraste 3 pantallas» si todas son frames raíz) · «Deshacer».
   - ⌘X: «Cortaste «Login»» / «Cortaste 3 capas» · «Deshacer».
   - Nombre = `layerName(node)` recortado a 32 caracteres con «…» (completo en `data-tip`).
   - Si el servidor rechaza el lote (llega `error`), no sale aviso de borrado: solo el error de siempre.
3. **«Deshacer» del aviso**: reinserta las capas guardadas en su padre, página e índice originales (lote `insert` con etiqueta «Restaurar», mismos ids) y las vuelve a seleccionar. No usa `undo()` del servidor porque su historial es una pila global por documento: si un agente cambió algo después del borrado, `undo()` desharía el cambio del agente y no el borrado. ⌘Z sigue funcionando como siempre (deshace lo último). Si cualquiera de las capas vuelve a existir (⌘Z, otro editor), el aviso se cierra solo. Si la restauración falla (p. ej. un agente creó un nodo con el mismo id), el servidor manda su error de siempre.
4. **Umbral de confirmación:** se pide confirmar si el borrado incluye **2 o más pantallas** (frames raíz de la página) **o 300 o más nodos** en total. Justificación: borrar una pantalla es lo normal y tiene deshacer; borrar varias pantallas a la vez o un árbol enorme suele ser un ⌘A + Supr accidental. ⌘X nunca pide confirmación (el contenido queda en el portapapeles).
5. **Confirmación en el mismo sitio, sin modal:** no se borra nada; sale un aviso de confirmación:
   - Texto: «¿Borrar 3 pantallas (412 capas)?» o «¿Borrar «Dashboard» (342 capas)?».
   - Pista 11 px `text-muted`: «Pulsa <kbd>⌫</kbd> otra vez para confirmar» (en Windows/Linux «<kbd>Supr</kbd>»; usa `isMac` de `ui/tooltipModel.ts`).
   - Botones: «Borrar» (peligro, primario) y «Cancelar».
   - Supr/⌫ otra vez con la **misma** selección, o «Borrar» → borra y sigue el flujo normal (aviso con Deshacer). «Borrar» del menú contextual o del Inspector, de nuevo, también confirman.
   - Esc, «Cancelar», cambiar la selección o 8 s sin respuesta → se descarta sin borrar. Esc solo se consume si hay una confirmación abierta (es la última capa abierta); si no, Esc hace lo de siempre.
6. **Foco y teclado:** el aviso nunca roba el foco. Su texto se anuncia en una región `role="status" aria-live="polite"` que existe siempre (montada vacía). La capa de avisos está en el orden de Tab tras el canvas (dentro de `<main>`), así que «Deshacer» se alcanza con Tab; ⌘Z también deshace. «Deshacer» lleva `aria-keyshortcuts="Meta+Z"` (el chip ⌘Z lo pone la capa de tooltips). El temporizador se pausa con el puntero encima o el foco dentro y se reanuda con el tiempo que quedaba.
7. Atajos y diálogo «?»: no hay atajos nuevos, así que `ShortcutsDialog` no cambia (Supr ya está).

### D. Imágenes del chat (`ChatAttachments.tsx`)

1. **Miniaturas fieles y ampliables.** En bandeja (56 px) y mensajes (72 px): `object-contain` sobre `bg-canvas` (se ve la imagen entera con su proporción, sin recorte central), borde `border-line`. Al pasar el puntero o con foco: velo `bg-canvas/50` con `Maximize2` 14 `text-fg` centrado. La miniatura de la bandeja pasa a ser un `button` (`aria-label="Ver «nombre»"`, `aria-haspopup="dialog"`); el botón «Quitar» sigue siendo hermano (no anidado) arriba a la derecha. Subiendo: spinner como hoy y también se puede abrir.
2. **Origen de la miniatura:** subida ya confirmada → `attachmentUrl(attachment)` (URL del servidor, cacheada `immutable`); subiendo → `preview` (object URL). Si la imagen falla al cargar, placeholder `ImageOff` 16 con `role="img"` y «Imagen no disponible» (como el `Thumb` de los mensajes), también en la bandeja.
3. **Vista previa (lightbox)** — evolución de `ImagePreview` a galería:
   - Abre con clic, Enter o Espacio en cualquier miniatura (bandeja o mensaje). La galería es el conjunto de ese sitio: las imágenes de la bandeja o las de ese mensaje.
   - Diálogo modal `role="dialog" aria-modal="true" aria-label="Vista previa de «nombre»"`, fondo `bg-canvas/70`, caja `rounded-xl border-line bg-panel p-3`, `min-w-[280px]`. Imagen `max-h-[80vh] max-w-[80vw] object-contain` (nunca se amplía por encima de su tamaño real).
   - Ficha (12 px `text-muted tabular-nums`): `describeAttachment` («captura-login.png · 1280 × 720 · PNG · 112 KB»). Subiendo: «nombre · 1280 × 720 · Subiendo…» (medidas de la validación local). Con 2+: contador «2 de 3» a la izquierda de la ficha.
   - Con 2+ imágenes: botones «Anterior» / «Siguiente» (`ChevronLeft`/`ChevronRight` 16, `size-8 rounded-full bg-panel-hi/90`, `aria-label` y `data-tip`, `aria-keyshortcuts="ArrowLeft"`/`"ArrowRight"`) a los lados de la imagen; ← y → cambian de imagen, sin dar la vuelta (en los extremos el botón queda `disabled` con `data-tip` «Es la primera»/«Es la última»). Inicio/Fin: primera/última.
   - Acciones: «Cerrar» siempre. Mensajes: «Colocar en el canvas» como hoy (con sus motivos de bloqueo). Bandeja: «Quitar» (secundario; quita esa imagen y pasa a la siguiente, o cierra si era la única) y «Colocar en el canvas» si ya está subida.
   - Esc cierra (en captura, sin llegar al canvas), clic fuera cierra, Tab atrapado dentro, y al cerrar el foco vuelve a la miniatura que lo abrió; si ya no existe (se quitó), a la siguiente miniatura o, si no hay, al `textarea` del compositor.
   - Imagen no disponible en la galería: placeholder 240 × 160 con `ImageOff` y «Imagen no disponible»; las flechas siguen funcionando.

## Estados
| Estado | Qué se ve |
|---|---|
| Chat vacío · página vacía | Bloque centrado: cabecera, modo, contexto «Página «Página 1» · vacía», 4 ideas de página vacía, acciones, pie. |
| Chat vacío · 1 frame seleccionado | Contexto «Login · Frame», ideas de selección con «Login». |
| Chat vacío · selección sin enviar | Chip «Selección sin enviar» + «Incluir»; ideas de página. |
| Chat vacío · Crítico | Subtítulo y modo del Crítico; 2 ideas del Crítico. |
| Chat vacío · alto corto (panel < 560 px de alto) | El bloque empieza arriba y hace scroll; nada se corta. |
| Chat vacío · sin proveedores | Aviso rojo bajo la cabecera. |
| Chat vacío · sin conexión | Acciones rápidas deshabilitadas con motivo; ideas activas. |
| Compositor a 320 / 340 / 400 / 520 | Según la tabla; modelo completo, Enviar dentro del compositor. |
| Borrado normal | Aviso abajo al centro del canvas «Borraste «Login»» + Deshacer + cerrar; 6 s. |
| Confirmación | Aviso con borde de peligro, «¿Borrar 3 pantallas (412 capas)?», pista de tecla, Borrar / Cancelar; nada borrado aún. |
| Tras Deshacer | Capas de vuelta en su sitio, seleccionadas; aviso cerrado. |
| Varios avisos | Máx. 3 apilados (el más nuevo abajo); un aviso de borrado nuevo sustituye al anterior de borrado. |
| Aviso + error | El error sigue arriba (`role="alert"`); los avisos abajo; no se tapan. |
| Bandeja · imagen oscura | Miniatura entera (contain) sobre `bg-canvas`; al hover, icono de ampliar. |
| Bandeja · subiendo | Spinner; abrir muestra la imagen local con «Subiendo…». |
| Lightbox · 1 imagen | Sin flechas ni contador. |
| Lightbox · 3 imágenes | Flechas, «2 de 3», ←/→. |
| Lightbox · imagen no disponible | Placeholder dentro de la galería. |
| Reduced motion | Sin pop-in ni fundidos; aparición directa. |

## Diseño visual y movimiento

- Tokens solo de jav-app-ui: `bg-panel`, `bg-panel-hi`, `bg-field`, `bg-canvas`, `border-line`, `text-fg`, `text-muted`, `text-muted-hi` (sobre `bg-panel-hi`), `text-accent-soft`, `accent`, `danger`, `role-ui`, `role-critic`. Sin hex sueltos ni degradados.
- **Aviso (toast):** `flex items-center gap-2 rounded-lg border border-line bg-panel py-1.5 pr-1.5 pl-3 text-[12px] text-fg shadow-xl max-w-[min(480px,calc(100%-24px))]`. Texto `min-w-0 truncate`. Acción: `h-7 rounded-md px-2.5 text-[12px] font-medium text-accent-soft hover:bg-panel-hi`. Cerrar: `size-6` `X` 13, `aria-label="Cerrar aviso"`, `data-tip="Cerrar"` (igual que el aviso de error). Confirmación: `border-danger/40`; «Borrar» `h-7 rounded-md bg-danger px-2.5 font-medium text-canvas` (oscuro sobre `danger` ≈ 6:1; blanco no llega a AA); «Cancelar» como acción normal pero `text-fg`. Posición: `absolute bottom-16 left-1/2 -translate-x-1/2 z-30` dentro de `<main>` (encima de la barra de herramientas, `bottom-4` + 40 px), columna `gap-2`, `pointer-events-none` en el contenedor y `pointer-events-auto` en cada aviso.
- **Chat vacío:** tarjetas `rounded-xl bg-field px-3 py-2.5` hover `bg-panel-hi` (`transition-colors duration-150`), chip de contexto `bg-panel-hi` con `text-muted-hi` para lo secundario. Espaciado vertical entre secciones 20 px (`gap-5`), dentro 6–8 px.
- **Compositor:** `PILL` sin cambios de forma; solo cambian las reglas `@max-[…]`.
- **Lightbox:** botones de flecha `size-8 rounded-full bg-panel-hi/90 text-fg hover:bg-panel-hi`, contador `text-muted-hi` si va sobre `bg-panel-hi`, si no `text-muted`.

Movimiento (jav-motion; nada nuevo en `@theme`):
- Aviso: entra con `animate-pop-in` + `origin-bottom` (160 ms, `ease-jav-out`); sale al instante (desmontar). Confirmación igual. Al apilar, sin animación de desplazamiento.
- Chat vacío: el bloque entra con `animate-fade-in` (140 ms) al montarse; las tarjetas **no** se escalonan (decorativo). Cambiar el contexto (seleccionar otra capa) reemplaza las tarjetas con `animate-fade-in` en el contenedor (key = conjunto de sugerencias), no por tarjeta.
- Miniaturas: velo de ampliar `transition-opacity duration-150`.
- Lightbox: abre como hoy (`animate-fade-in` del fondo + `animate-pop-in` de la caja); cambiar de imagen hace `animate-fade-in` sobre la imagen (key = índice), sin deslizamientos.
- Todo con `motion-reduce:animate-none` / `motion-reduce:transition-none`. El temporizador del aviso sigue el patrón «Estados que caducan» (un `setTimeout` con el tiempo restante; nunca `setInterval`). Sin barra de progreso del tiempo.

## Técnico

### A. Chat vacío
- `features/agent/emptyChatModel.ts` (nuevo, puro): `emptyContext({ doc, pageId, selection, withSelection, role })` → `{ kind: "none" | "page-empty" | "page" | "one" | "many" | "unsent", name?, typeLabel?, count?, page? }` y `emptySuggestions(ctx, role)` → `{ icon: string; title: string; description: string; prompt: string }[]` (el icono como nombre; el componente mapea a lucide). Recorte de nombres en el modelo. Prueba `tests/editor/features/agent/emptyChatModel.test.ts`: cada fila de la tabla, recorte a 32, selección apagada, Crítico.
- `EmptyChat.tsx` recibe `prefs` y `setPrefs` (para «Incluir») y lee `doc`, `pageId`, `selection`, `connected`, `providers` del store con selectores estables (nada de objetos nuevos en el selector: deriva con `useMemo`).
- `AgentChat.tsx`: pasa `prefs`/`setPrefs` a `EmptyChat`. El contenedor del chat lleva `@container` para que las tarjetas usen `@min-[480px]`.

### B. Compositor
- Solo clases y un input de archivo nuevo en `Composer.tsx`. El esfuerzo deja de depender de `crowded` (se oculta siempre bajo 520): quita la prop `crowded`/`squeeze` si queda sin uso. `AttachButton` no se toca (sigue en `ChatAttachments.tsx`); `Composer` envuelve su uso en `<span className="contents @max-[440px]:hidden">` o equivalente.

### C. Avisos y borrado
- `state/toasts.ts` (nuevo, zustand propio; **no** toca `state/store.ts`):
  ```ts
  export interface ToastAction { label: string; run: () => void; keyshortcuts?: string; tone?: "default" | "danger" }
  export interface Toast { id: string; message: string; hint?: string; announce?: string; tone: "info" | "confirm"; actions: ToastAction[]; duration: number; group?: string; onClose?: () => void }
  export const useToasts: UseBoundStore<…>;           // { toasts: Toast[] }
  export function pushToast(t: Omit<Toast, "id"> & { id?: string }): string; // mismo `group` sustituye; máx. 3
  export function dismissToast(id: string): void;     // llama a onClose
  ```
  Prueba `tests/editor/state/toasts.test.ts`: sustitución por grupo, máximo 3, `onClose`.
- `ui/Toast.tsx` (nuevo): `<ToastLayer />` (región `role="region" aria-label="Avisos"`, `role="status" aria-live="polite"` persistente con `announce ?? message` del último), temporizador con pausa (pointerenter/focusin), Esc en captura **solo** si hay un aviso `confirm` (lo cancela con `stopPropagation`). Sin conocer el borrado: es genérico.
- `lib/deletion.ts` (nuevo, puro, `editor/lib` → `core`): `planDeletion(doc, ids, pageId)` → `{ ids, nodes, screens, label, names, restore: Op[] } | null` (`restore` = `insert` con `parent`, `page`, `index` y el nodo clonado con `structuredClone`; ordenados por padre e índice ascendente para que los índices sean válidos); `needsConfirm(plan)` = `screens >= 2 || nodes >= 300`; `deletedMessage(plan, cut)` y `confirmMessage(plan)` con el copy exacto de arriba. Prueba `tests/editor/lib/deletion.test.ts`: padre+hijo → solo padre; índices; etiquetas 1/2/3+ y «pantallas»; umbral 2 pantallas / 300 nodos; recorte de nombres.
- `state/actions.ts`: `deleteSelection(opts?: { cut?: boolean })`. Flujo: plan → si `needsConfirm` y no hay confirmación pendiente con los mismos ids → `pushToast({ tone: "confirm", group: "delete", … })` y sale; si no, envía `delete` y espera a que el `doc` del store ya no contenga los ids (suscripción con límite de 5 s; un `error` en ese intervalo la cancela) para `pushToast({ tone: "info", group: "delete", duration: 6000, actions: [Deshacer] })`. Deshacer → `sendOps(plan.restore, "Restaurar")` + `setSelection(plan.ids)` + `dismissToast`. Suscripción que cierra el aviso si algún id reaparece. Confirmación pendiente se descarta al cambiar la selección.
- `app/App.tsx`: monta `<ToastLayer />` dentro de `<main>` tras `<Toolbar />`; ⌘X usa `deleteSelection({ cut: true })`; Supr/⌫ siguen llamando a `deleteSelection()` (la segunda pulsación confirma dentro de la acción). Esc: la capa de avisos lo consume antes si hay confirmación.
- `features/inspector/Inspector.tsx`: «Borrar selección» llama a `deleteSelection()`.
- Sin cambios en `services/net.ts` ni en el servidor. `showError` sigue pintando el aviso rojo de arriba (`App.tsx`, `role="alert"`, 6 s): el nuevo aviso copia su forma (panel, borde, 12 px, cerrar con «Cerrar aviso») para ser coherente.
- Rendimiento: `planDeletion` recorre solo los subárboles seleccionados; la suscripción al store se quita al resolverse o a los 5 s.

### D. Imágenes: causa real de «cuadro oscuro con una barra blanca»
**No es un fallo de carga.** Evidencia:
1. El único adjunto real del usuario, `documents/.attachments/ccab7ed4c27351de301bcdabbacbf37a.png`, es un PNG de 440 × 268 con chunks `iCCP`, `eXIf` e `iTXt` (firma de una captura de pantalla de macOS, no de `captureViewport`, que no escribe metadatos). Su contenido es el lienzo de Jav: fondo `stage` oscuro con la cuadrícula de puntos y, pegado al borde izquierdo, el lado derecho de un frame blanco. La miniatura de 56 px con `object-cover` recorta el centro cuadrado (x 86–354): queda justo **un cuadro oscuro con una franja blanca a la izquierda**. La miniatura pinta la imagen fielmente; lo que falla es que a ese tamaño y con recorte central no se reconoce, y en la bandeja no hay forma de ampliarla (no es un botón: `AttachmentTray` pinta un `<img>` dentro de un `<li>` sin manejador).
2. Las vías de carga funcionan en el arnés aislado, que sirve con las cabeceras reales (`securityHeaders`): `agent-attachments`/`agent-attach-full` muestran miniaturas `blob:` correctas y `agent-thread-images`/`agent-image-preview` muestran `GET /api/attachments/<id>.png` y la vista previa a 1280 × 720.
3. CSP del editor (`server/http/static.ts`): `img-src 'self' data: blob: http: https:` permite `blob:` (bandeja) y `'self'` (mensajes). `Cross-Origin-Resource-Policy: same-origin` del adjunto se cumple: el escritorio carga `http://127.0.0.1:<puerto>` (`desktop/main.ts`, `origin()`) y en desarrollo Vite hace de proxy de `/api` (mismo origen para el navegador). La CSP `sandbox` de la respuesta del adjunto no afecta a una imagen cargada como subrecurso. La ruta exige 32 hex + extensión del tipo detectado, que es lo que genera `attachmentUrl`.
4. Riesgo real secundario (no es lo de la captura, pero puede dar miniaturas rotas): el `setInterval` de `Composer` libera (`URL.revokeObjectURL`) las miniaturas de un envío sin confirmar a los 20 s, y también al desmontar el compositor (pasar a «Actividad»). Si después llega el `agent:error` de ese envío, `restoreTray` devuelve a la bandeja ítems con `blob:` revocado → imagen rota. Se corrige con el punto D.2 (miniatura desde la URL del servidor en cuanto hay `attachment`), sin tocar el temporizador.

Conclusión: no hace falta tocar `src/server` (ni CSP ni CORP) ni una tarea de seguridad.

- `services/attachments.ts`: `TrayItem` gana `width?`/`height?` (de `checkImage` en `addFiles` y del `CaptureBlob` en `fill`) para la ficha mientras sube. Nueva `trayThumbSrc(item)` = `item.attachment ? attachmentUrl(item.attachment) : item.preview`.
- `ChatAttachments.tsx`: `AttachmentTray` con botones y lightbox; `ImagePreview` pasa a `ImageGallery({ items, index, onClose, onRemove? })` con `items: { src?: string; name: string; info: string; attachment?: ChatAttachment }[]` (los de la bandeja sin `attachment` no ofrecen «Colocar»). Si el archivo pasa de ~400 líneas, extrae la galería a `features/agent/ImageGallery.tsx` (misma tarea).

## Tareas
| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ux | Chat vacío: modelo puro de contexto/sugerencias, maquetación centrada, modo, contexto, ideas, acciones rápidas, pie, `@container` en el chat | `src/editor/features/agent/EmptyChat.tsx`, `src/editor/features/agent/emptyChatModel.ts` (nuevo), `src/editor/features/agent/AgentChat.tsx`, `tests/editor/features/agent/emptyChatModel.test.ts` (nuevo) | — |
| T2 | ui | Compositor: `rows=2`/`min-h-[64px]`, «Subir imagen…» en `+`, clip oculto < 440, tabla de colapso 520/440/360, modelo sin truncar ≥ 294; actualizar la sección del compositor en jav-app-ux | `src/editor/features/agent/Composer.tsx`, `src/editor/features/agent/ModePicker.tsx`, `src/editor/features/agent/AgentSettings.tsx`, `.claude/skills/jav-app-ux/SKILL.md` | — |
| T3 | ui | Sistema de avisos genérico (store + capa accesible con pausa, Esc solo en confirmación) y plan de borrado puro con pruebas | `src/editor/state/toasts.ts` (nuevo), `src/editor/ui/Toast.tsx` (nuevo), `src/editor/lib/deletion.ts` (nuevo), `tests/editor/state/toasts.test.ts` (nuevo), `tests/editor/lib/deletion.test.ts` (nuevo), `.claude/skills/jav-app-ui/SKILL.md` (primitiva `ui/Toast.tsx` en «Primitivas») | — |
| T4 | ui | Imágenes: miniaturas `contain` + velo de ampliar, bandeja con botones, `trayThumbSrc`, medidas en `TrayItem`, galería/lightbox con flechas, Quitar, placeholder | `src/editor/features/agent/ChatAttachments.tsx`, `src/editor/features/agent/ImageGallery.tsx` (nuevo, opcional), `src/editor/services/attachments.ts` | — |
| T5 | ux | Cablear el borrado: `deleteSelection` con confirmación, aviso tras confirmar el doc, Deshacer por reinserción, cierre si reaparece; ⌘X «Cortaste»; montar `ToastLayer`; Inspector a `deleteSelection`; patrón «Avisos» en jav-app-ux | `src/editor/state/actions.ts`, `src/editor/app/App.tsx`, `src/editor/features/inspector/Inspector.tsx` (solo el botón «Borrar selección»), `.claude/skills/jav-app-ux/SKILL.md` | T2 (comparte la skill), T3 |
| T6 | motion | Revisar y ajustar movimiento: pop-in del aviso, fade del chat vacío y del cambio de ideas, velo de miniaturas, fade al cambiar de imagen; reduced motion en todo | (solo clases) `src/editor/ui/Toast.tsx`, `src/editor/features/agent/EmptyChat.tsx`, `src/editor/features/agent/ChatAttachments.tsx`, `src/editor/features/agent/ImageGallery.tsx` | T1, T3, T4, T5 |
| T7 | ui | Estados de verificación en ui-shots (lista abajo) con comprobaciones que avisan por consola si fallan | `scripts/ui-shots.ts` | T1, T2, T3, T4, T5 |

Fase A en paralelo: T1, T2, T3, T4 · Fase B: T5 · Fase C en paralelo: T6, T7.

(7 tareas: T3 y T5 no se funden porque juntas pasan de ~300 líneas y T5 necesita la API de T3 compilada. La skill jav-app-ux la tocan T2 y T5: por eso T5 va después de T2.)

### Estados que añade T7 (`scripts/ui-shots.ts`)
- `agent-empty` (actualizar `about`) y nuevos: `agent-empty-selection` (frame seleccionado: comprobar que una tarjeta contiene su nombre), `agent-empty-unsent` (selección con «Enviar la selección» apagado: chip «Selección sin enviar»), `agent-empty-page-empty` (página vacía sembrada con `seedPages`: «· vacía» y 4 tarjetas), `agent-empty-critic`, `agent-empty-short` (`--height` no: dentro del estado, `window.resizeTo` no aplica en headless; usar `Emulation.setDeviceMetricsOverride` a 1600 × 640 o el mecanismo de tamaño que ya tenga el script, y comprobar que el contenedor hace scroll sin recortar).
- `agent-composer-320`, `agent-composer-340`, `agent-composer-400`, `agent-composer-520`: peor caso (Claude «Opus 5.5 · Máximo», Acceso completo, Plan activo, Diseñador con 1 ronda) y uno con Codex «GPT-6.1 Sol». Comprobar: el texto del modelo no está truncado (`scrollWidth <= clientWidth` del `span` del modelo), el botón Enviar queda dentro del rectángulo del compositor, ningún hijo de la fila desborda. Clip de captura `--clip` sugerido para el compositor.
- `delete-toast`: seleccionar un frame, ⌫, esperar; comprobar `role="status"` con «Borraste «…»» y botón «Deshacer».
- `delete-undo`: tras lo anterior, clic en «Deshacer»; comprobar que el frame existe y está seleccionado y que el aviso desapareció.
- `delete-confirm`: ⌘A sobre una página con ≥ 2 frames raíz y ⌫; comprobar el texto «¿Borrar N pantallas (…)?», que no se borró nada; luego Esc y comprobar que el aviso se fue y la selección sigue.
- `agent-tray-thumb-dark`: pegar un PNG oscuro de 440 × 268 con una franja blanca a la izquierda (generarlo con `makePng`, añadiendo un parámetro de patrón) y hover sobre la miniatura (velo de ampliar visible).
- `agent-tray-gallery`: pegar 3 imágenes, abrir la 2.ª, comprobar «2 de 3»; pulsar → y comprobar «3 de 3» y «Siguiente» deshabilitado.
- `agent-image-gallery-missing`: hilo sembrado con la imagen disponible y la no disponible: abrir la primera, → muestra el placeholder «Imagen no disponible».

## Criterios de aceptación
- [ ] Chat vacío: bloque centrado verticalmente en panel de 1000 px de alto; con 640 px de alto hace scroll sin recortar. Captura `agent-empty`, `agent-empty-selection`, `agent-empty-page-empty`, `agent-empty-critic`, `agent-empty-short`.
- [ ] Las tarjetas rellenan el compositor y lo enfocan; no envían. Con selección, el nombre aparece recortado a 32 caracteres. «Incluir» activa «Enviar la selección».
- [ ] Modo y contexto se leen sin abrir menús y coinciden con lo que se enviará (`withSelection`, rol, rondas).
- [ ] Compositor: a 320, 340, 400 y 520 px el modelo se lee entero, Enviar no se sale y el estado de permisos y plan se distingue por icono y tono (no solo color: iconos distintos). Capturas `agent-composer-*` sin avisos de consola.
- [ ] El área de texto vacía mide ≥ 64 px de alto.
- [ ] «Subir imagen…» está en el menú `+` y funciona igual que el clip; con 6 adjuntos está deshabilitada con el motivo.
- [ ] Borrar 1 capa (⌫, menú contextual, Inspector) muestra «Borraste «Nombre»» con Deshacer; Deshacer la restaura en el mismo padre, índice y página y la selecciona; ⌘Z cierra el aviso al restaurar.
- [ ] Si un agente hace un cambio después del borrado, Deshacer del aviso restaura las capas sin deshacer el cambio del agente (prueba manual con `JAV_DOCS_DIR` de copia o prueba en `deletion.test.ts` de que `restore` son `insert` y no `undo`).
- [ ] ⌘A + ⌫ con ≥ 2 pantallas pide confirmación y no borra; ⌫ otra vez o «Borrar» borra; Esc/Cancelar/cambiar selección/8 s cancelan. ⌘X nunca confirma y dice «Cortaste».
- [ ] El aviso no roba el foco, se anuncia por `role="status"`, «Deshacer» se alcanza con Tab y muestra el chip ⌘Z en su tooltip; el temporizador se pausa con hover/foco.
- [ ] Bandeja y mensajes: miniatura `contain`, ampliable con clic/Enter/Espacio; galería con ←/→, contador, Esc, foco atrapado y devuelto, clic fuera. Quitar desde la galería pasa a la siguiente.
- [ ] Miniatura de bandeja ya subida usa `/api/attachments/…` (no `blob:`): comprobable en `agent-attachments` con `img.src`.
- [ ] Reduced motion: sin animaciones en aviso, chat vacío y galería (revisión de código de T6).
- [ ] `npm run typecheck && npm test` limpios (incluye `emptyChatModel`, `toasts`, `deletion` y `architecture`); `npx tsx scripts/ui-shots.ts --states <todos los de T7>` sin errores de JS.
- [ ] Skills actualizadas en el mismo cambio: jav-app-ux (compositor, avisos/borrado) y jav-app-ui (primitiva `ui/Toast.tsx`).

## Preguntas abiertas
1. **(No bloqueante, decisión tomada)** Umbral de confirmación: «≥ 2 pantallas o ≥ 300 nodos». Si prefieres no confirmar nunca (el principio 4 de jav-app-ux dice que lo que se deshace no pide confirmación) o confirmar también una sola pantalla grande, se cambia solo `needsConfirm` y su prueba.
2. **(No bloqueante)** ¿Migramos `showError` al nuevo sistema de avisos (abajo, apilado, mismo componente) en una spec siguiente? Aquí se deja arriba para no tocar `net.ts` ni el comportamiento de errores existente.
3. **(No bloqueante)** «Deshacer» del aviso reinserta (lote «Restaurar») en lugar de llamar a `undo()` del servidor, por la pila global compartida con los agentes. Consecuencia: tras Deshacer del aviso, ⌘Z vuelve a borrar (deshace la restauración) en vez de rehacer. Si quieres historial por actor en el servidor, es otra spec con tarea de seguridad.
4. **(No bloqueante)** Clip visible solo ≥ 440 px y «Subir imagen…» siempre en `+`. Alternativa descartada: quitar el clip del todo (como Claude.ai); se mantiene porque spec 007 lo hizo visible y es el gesto más descubrible a anchos normales.
5. **(No bloqueante)** Las sugerencias del menú `+` del compositor siguen siendo las fijas de `roles.ts`. ¿Quieres que usen también `emptySuggestions` (contextuales)? Sería una tarea pequeña posterior sobre `Composer.tsx`.
