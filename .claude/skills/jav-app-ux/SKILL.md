---
name: jav-app-ux
description: Principios de experiencia de usuario del editor Jav Design — manipulación directa, teclado, feedback, deshacer, estados, transparencia de los agentes y tono del copy. Úsalo al diseñar o cambiar flujos, paneles, menús, el chat de agentes o cualquier interacción del editor.
user-invocable: false
---

# UX de Jav Design

Jav Design es un canvas donde una persona y varios agentes diseñan juntos. El usuario debe sentir control total, ver todo lo que pasa y poder deshacerlo.

## Principios
1. **El canvas manda.** Los paneles sirven al canvas: nunca lo tapan sin motivo, se pueden redimensionar y recuerdan su tamaño. Las acciones frecuentes ocurren sobre el objeto (arrastrar, doble clic, menú contextual) antes que en formularios. El menú contextual (`features/canvas/ContextMenu.tsx`) sale de `buildMenu` en `features/canvas/contextMenuModel.ts`, el mismo para canvas y Capas: cada opción con su atajo, y las que no aplican desactivadas con el motivo en tooltip. Una acción nueva se añade ahí (y su atajo en `app/App.tsx` y en `app/ShortcutsDialog.tsx`, el diálogo que abre «?»). Sin selección, la pestaña Diseño es la de la página (`features/inspector/PagePanel.tsx`): nombre, lienzo (fondo de página guardado en el `.jav`, cuadrícula, imanes), colores y tipografía en uso con acciones (seleccionar, crear variable) y exportar la página. Nada de contadores decorativos, kits (van en Librerías) ni listas de atajos ahí.
2. **Teclado de primera clase.** Toda acción frecuente tiene atajo (ver `useShortcuts` en `app/App.tsx`), su tooltip lo muestra y aparece en el diálogo de atajos («?»). Todo menú se usa con flechas/Enter/Esc. Esc siempre "sube un nivel" o cierra lo último abierto, nunca dos cosas a la vez.
3. **Feedback inmediato y honesto.** Toda acción responde en < 100 ms (estado local, luego servidor). Las operaciones largas (agentes, exportar) muestran progreso, tiempo transcurrido y forma de cancelar. Una sola fuente de verdad para cada estado ("trabajando" sale del estado del hilo, no de heurísticas).
4. **Todo se deshace.** Los cambios pasan por ops del servidor y entran al historial (⌘Z). Por eso las acciones destructivas no piden confirmación salvo que no tengan deshacer (borrar conversaciones, archivos): ahí, confirmación en dos clics en el mismo sitio, no modales.
5. **Agentes transparentes.** Se ve quién hizo qué (resaltado en canvas con el nombre del agente, feed de actividad, chat con pasos). Nada ocurre en silencio; los errores se muestran resumidos y nunca se esconden al plegar.
6. **Estados completos.** Cada vista diseña: vacío (qué va aquí + primera acción), cargando/sin conexión, error (qué pasó y cómo seguir), lleno y desbordado (listas largas, nombres largos, anchos mínimos).
7. **Progresivo.** Lo común a la vista, lo avanzado a un clic (popover, sección plegable). No más de una acción primaria por zona.

## Copy
- Español neutro, tuteo, frases cortas. Sin jerga interna en la UI (ni nombres de herramientas `jav_*`, ni ids crudos si hay un nombre).
- Botones con verbo + objeto. Errores: qué pasó · por qué · qué hacer.
- Etiquetas en mayúscula inicial solamente ("Crítica automática").

## Accesibilidad
- Controles nativos (`button`, `input`) o roles ARIA correctos (`tablist/tab`, `menu/menuitem*`, `dialog`, `tree/treeitem`, `group` (barra de herramientas sin flechas; `toolbar` solo si implementa navegación con flechas), `separator`, `radiogroup`, `switch` para on/off: nunca casillas nativas). `aria-label` en botones de solo icono; `aria-pressed` en conmutadores (herramientas, ojo); `aria-keyshortcuts` cuando hay atajo (la capa de tooltips lo muestra como chip).
- Tooltips (`ui/Tooltip.tsx`): salen a los 400 ms de hover y al instante con foco de teclado; pasar de un control a otro con uno visible no vuelve a esperar (warm-up 300 ms). Clic, cualquier tecla, scroll o abrir un menú los ocultan. Esc los cierra **sin consumir la tecla**: un tooltip no es una capa, así que no cuenta para «Esc cierra lo último abierto». `role="tooltip"` enlazado por `aria-describedby` solo cuando añade algo al nombre. Nada esencial vive solo en un tooltip: el nombre accesible va en `aria-label` o en el texto visible. En el chrome no se usa `title` (ver jav-app-ui: `data-tip`).
- Objetivos clicables ≥ 24 px en el chrome denso, ≥ 32 px en acciones principales.
- No dependas solo del color: el estado lleva icono o texto.
- Respeta `prefers-reduced-motion` (ver skill jav-motion).

## Patrones
### Árbol de capas (teclado)
- `role="tree" aria-label="Capas"`; cada fila `role="treeitem"` con `aria-level`, `aria-selected`, `aria-expanded` (solo si tiene hijos), `aria-setsize`/`aria-posinset`.
- Una sola parada de Tab (tabindex itinerante): entra en la fila activa, derivada en render (última enfocada si sigue visible, si no la primera seleccionada visible, si no la primera; nunca por DOM manual). Tras Supr el foco pasa a la fila vecina (siguiente, si no la anterior, si no el árbol). Tab de nuevo va al ojo de esa fila; otra vez sale del panel.
- ↑ / ↓ mueven el foco a la fila visible anterior/siguiente (no seleccionan). Inicio / Fin: primera / última visible.
- → despliega; si ya está desplegada, foco al primer hijo. ← pliega; si no, foco al padre.
- Enter o Espacio seleccionan; Mayús + Enter añade/quita de la selección (como Mayús + clic).
- Esas teclas no llegan a los atajos globales (`stopPropagation` + `preventDefault` solo en ellas). Supr, ⌘D, ⌘G y Esc siguen actuando sobre la selección.
- Botón ojo: visible al hover, con foco o si la capa está oculta; `aria-label` fijo "Ocultar «nombre»" con `aria-pressed` (el `data-tip` sí cambia a Mostrar/Ocultar; no cambies el label y el pressed a la vez). El chevron no recibe foco (el teclado usa ←/→).
- Capas sin nombre muestran su tipo en español ("Frame", "Rectángulo", "Texto"…), nunca el id.

### Formularios en popover
- Si un popover contiene campos (nuevo documento, renombrar), es un diálogo: `Popover role="dialog"` con `label`. Tab recorre el formulario, Enter envía, Esc y clic fuera cierran. El botón de envío dice el verbo ("Crear"), no "Aceptar".
- Si solo ofrece elecciones, es un menú (`role="menu"`, flechas/Enter/Esc).

### Compositor del chat (controles del agente)
- Una sola fila: `[+] [clip] [Rol] [Modelo · esfuerzo ▾] [Permisos] [Plan] … [Enviar]`. Sin paneles de ajustes ni deslizadores: cada decisión tiene su control. El `+` no se quita nunca.
- **El estado se lee sin abrir menús**: rol con punto + abreviatura 11 px (UI, UX, Crít.); permisos con etiqueta cuando el modo no es el predeterminado («Solo lectura»; «Completo» con candado abierto en `text-role-critic`); Editar basta con el icono (lápiz) + `data-tip`. Con el Crítico, los permisos quedan en icono (el Crítico siempre solo mira).
- **Modelo y esfuerzo juntos** (como ChatGPT/Cursor): la píldora dice "Sonnet 5.5 · Alto" (etiquetas cortas: «Máx.»); el chevron no desaparece nunca. El menú (288 px) lista los modelos por proveedor en rejilla (columna de nombres alineada por proveedor, pista truncada con `data-tip`, check), el esfuerzo como fila segmentada 12 px con alto útil 28 px (activo `bg-accent/15 text-accent-soft font-medium`, ←/→ y ↑/↓), la ayuda «Más esfuerzo: más calidad, más lento» y al pie el límite por turno con borde (solo Claude). Elegir modelo no cierra; elegir esfuerzo sí. Más de 6 niveles: lista vertical con check.
- **Permisos en tres modos con nombre e icono** (`features/agent/modes.ts`): Solo lectura (ojo) · Editar (lápiz, predeterminado) · Acceso completo (candado abierto; la ruta de exportación va en el `data-tip`, no en la pista). Sin interruptores sueltos; las imágenes remotas no se ofrecen. Los ajustes antiguos se encajan en el modo que no concede más de lo guardado.
- **Plan es un modo visible**: conmutador `aria-pressed`; en Solo lectura o con el Crítico sigue visible pero deshabilitado (`aria-disabled`, opacity-50, `data-tip` con el motivo) para que la fila no salte. Mayús+Tab lo alterna **solo con el mensaje vacío** (con texto, Mayús+Tab navega hacia atrás: el foco nunca queda atrapado), ignora `e.repeat` y composición IME. Cambiarlo con el atajo se anuncia en `aria-live` («Modo plan activado/desactivado»); con el botón ya lo dice `aria-pressed`. Placeholder con plan: «Pide algo: primero verás un plan…» / «Pide un cambio: …».
- **Lo que se envía** pasa por `settingsToSend(settings, role)`: el plan solo sale si el rol y el modo lo admiten; `remoteImages` siempre false. El plan guardado se conserva en las preferencias.
- **Área de texto**: `rows={2}`, `min-h-[64px]`, crece hasta 200 px.
- **Adjuntar**: «Subir imagen…» (`ImagePlus`) es la primera opción del menú `+` y está siempre (input de archivo propio en `Composer`, `addFiles`; con la bandeja llena, deshabilitada con `MAX_MESSAGE` a la vista). El clip de la fila es un atajo que solo aparece con sitio (≥ 500 px).
- Prioridad al estrecharse (container queries, ancho del compositor ≈ panel − 26 px; cada paso se suma al anterior):

  | Compositor | Qué cambia |
  |---|---|
  | ≥ 600 | Etiquetas completas: «● Diseñador ↻1 ⌄», «Sonnet 5.5 · Alto ⌄», «Acceso completo ⌄» / «Solo lectura ⌄» / «Editar», «☰ Plan». |
  | < 600 | Rol abreviado («Diseñar»), «Completo», Editar en icono. |
  | < 540 | Sin chip de rondas (sigue en `aria-label` y `data-tip`: «Modo: Diseñador · Crítica automática: 1 ronda»). |
  | < 520 | Sin esfuerzo (sigue en `aria-label`/`data-tip`: «Modelo: Sonnet 5.5 · esfuerzo alto»). Por encima, el esfuerzo **se mide** (`useEffortFits`): si el modelo se truncaría, se esconde; vuelve cuando el hueco antes de Enviar le deja sitio. |
  | < 500 | Sin chevrons de Modo y Permisos; Permisos siempre en icono (ojo / lápiz / candado) con su tono (`text-fg` en Solo lectura, `text-role-critic` en Completo); Plan siempre en icono (`aria-pressed`, activo `bg-accent/15 text-accent-soft`); sin clip (vive en `+`); píldoras `px-2`. |
  | < 360 | Modo solo con su punto (píldora `size-8`); `gap-0` en la fila. |
  | Siempre | El modelo no se trunca a ≥ 294 px (panel de 320) y su chevron no desaparece; «Codex por defecto» se ve como «Codex». Último recurso por debajo: `truncate` con mín. 56 px. `+` y Enviar nunca encogen. |

  540 y 500 son medidos con el peor caso (Diseñador con 1 ronda, «GPT-6.1 Sol», Acceso completo y Plan): la spec 009 estimaba 520 y 440, pero ahí el modelo se truncaba. Si añades texto a la fila, vuelve a medir a 320, 340, 400, 466, 520, 560 y 600 px de panel (`scrollWidth <= clientWidth` del `span[data-model]`).
- Anillo de foco de las píldoras y botones redondos del compositor: `focus-visible:outline-offset-0`.

### Estados vacíos (lienzo y capas)
- **Lienzo vacío** (documento cargado sin hijos), centrado y sin capturar el puntero salvo los botones: título «Lienzo vacío» (15 px), texto «Crea un frame para empezar, dibújalo con <kbd>F</kbd> o arrastra una imagen aquí.» y dos botones (`flex-wrap`, `max-w-[360px] px-6`):
  - Primario «Crear frame» (icono `Frame` 14): crea **directamente** un frame 390 × 844 (`newNode("frame")`) centrado en la vista, vía op `insert` etiquetada «Crear» (⌘Z lo deshace), lo selecciona y deja la herramienta en Seleccionar. Descartado activar la herramienta Frame: deja la misma pantalla vacía con un cursor en cruz, y F ya cubre ese camino.
  - Secundario «Pedir al agente» (icono `Bot` 14): `setTab("agent")` y, tras pintar, enfoca `textarea[aria-label="Mensaje para el agente"]` (no cambies ese `aria-label`).
  - Con una herramienta de dibujo activa (frame, rectángulo, elipse, texto) los botones se sustituyen por la pista «Haz clic o arrastra para dibujar. Esc cancela.», para no interceptar el arrastre en el centro.
- **Capas vacío**: «Aún no hay capas. Crea un frame con <kbd>F</kbd>.» (`px-4 py-6`); el `role="tree"` sigue montado con `hidden` para no romper refs ni foco. Cargando (sin documento) no muestra el mensaje.
- Patrón general: qué va aquí + la primera acción ejecutable en un clic + el atajo; nunca un «0» o un panel en blanco solos.

### Tabla de variables con temas (spec 010)
- **Modelo mental:** un eje («Modo», «Dispositivo») tiene modos; el primero es el predeterminado (lo usan los frames sin tema). Cada variable pertenece a un eje como mucho y vale distinto por modo; un modo sin valor propio **hereda** el del primero. Por eso la tabla es «una fila por variable, una columna por modo», agrupada por eje y con «Sin tema» al final.
- **Sin temas:** bloque «Temas» con una sola acción, «Añadir claro y oscuro» (un commit: eje «Modo» y todos los colores pasan a él; Oscuro hereda, así que nada cambia a la vista). Con temas, el bloque desaparece y queda «Añadir eje» al final (máx. 4; deshabilitado con el motivo).
- **Leer sin abrir nada:** heredada (gris, «Hereda de «Claro»»), alias (`→ destino`) y alias roto (icono + texto en rojo) se distinguen por texto/icono, no solo por color. El predeterminado lleva un punto y lo anuncia el `aria-label`.
- **Editar en el sitio:** clic o Enter en la celda → campo del mismo tamaño. Enter o salir guarda; Esc deshace. Vaciar una celda que no es del primer modo vuelve a heredar. `$` abre el combobox de alias (solo variables del mismo tipo, sin la propia ni ciclos; ↑/↓, Enter elige, Esc cierra la lista y otra Esc cancela). Los errores no se envían: el campo queda en rojo con el mensaje («$jav.space.md es un número, no un color») hasta que cambie.
- **Ejes y modos** desde sus cabeceras: menú del eje (Renombrar, Añadir modo, Borrar eje) y del modo (Renombrar, Usar como predeterminado, Borrar modo). Sin confirmaciones: todo es un commit y se deshace con ⌘Z; las opciones que no aplican van `aria-disabled` con el motivo. Renombrar es un diálogo pequeño (Enter guarda, Esc cancela, errores bajo el campo). Añadir eje/modo abre directamente su diálogo de renombrar.
- **Muchos modos:** la sección hace scroll horizontal con el nombre fijo; la página nunca desborda. Los menús de columnas que no son la primera abren hacia la izquierda.

### Tema en el Inspector
- Frame o instancia (uno) en un documento con ejes: sección «Tema» con un menú por eje. «Heredado · Oscuro» dice qué modo llega del padre (en gris); elegir un modo lo fija (en blanco) y «Heredado» lo suelta. «Quitar tema» suelta todos. Dentro de una instancia se guarda como override.
- El canvas repinta el subárbol al instante y sin animación (también instancias, salvo que su componente o ellas fijen otro modo). Sin ejes, la sección no aparece: los temas se crean en Variables.

### Lista de capas de pintura (spec 012: Relleno, Borde, Efectos)
- **Modelo mental de Figma:** cada sección es una pila; la primera fila es la de ARRIBA (la que tapa a las demás). El documento antiguo (un color, un objeto) se ve como una pila de una y abrirlo no escribe nada: solo se cambia la forma al editar.
- **Leer sin abrir nada:** la fila dice el tipo y el valor («#FF0000», «Lineal», «Imagen · Estirar», «Degradado CSS») y la opacidad; una capa oculta queda al 50 % con el ojo tachado y el canvas no la pinta.
- **Reordenar:** asa al pasar (arrastre con línea de destino) o ⌥↑/⌥↓ sobre la muestra (Relleno) o sobre «Tipo de efecto» (sombras); el foco sigue a la fila movida y se anuncia («Relleno movido a la posición 2 de 3»). ⌥↑/⌥↓ no llega al canvas. Sin animación al reordenar.
- **Editar a fondo en un diálogo anclado:** la muestra abre el editor de pintura (`role="dialog"`, foco dentro con teclado, Esc devuelve el foco). Cambiar de tipo conserva colores y opacidad; pasar a «Imagen» no envía nada hasta tener una imagen válida (error en el sitio, nada enviado). Arrastrar un asa del degradado es vista previa local; se guarda al soltar (un lote).
- **Lo que no se puede explica por qué y sigue en su sitio:** «Añadir relleno/borde/efecto» al tope, «Quitar parada» con 2, los lados de un borde discontinuo y las opciones de menú incompatibles (segundo discontinuo, desenfoque ya puesto) salen deshabilitados con su motivo en el tooltip (`SelectInput.blocker`, `ToggleGroup.disabled`, `IconButton.disabled`), nunca ocultos.
- **Un cambio, un lote** con nombre de sección («Relleno», «Borde», «Efectos», «Fusión») y solo las claves que cambian; «Normal» en Fusión quita la clave.

### Tipografía del Inspector (spec 011)
- **El estado de la fuente se lee sin abrir nada:** el disparador dice la familia y su origen («Google», «Propia», «Sistema», `$var`); debajo, solo si aplica, una línea: «Cargando «X»…» (solo tras 300 ms), sin conexión (se ve con la de reserva), desconocida (solo si está instalada) o propia quitada (en rojo). Sin línea = todo bien.
- **Lo deshabilitado explica por qué y sigue en su sitio:** la cursiva sin cara y la alineación vertical con alto automático no desaparecen: `aria-disabled`, opacidad 50 y el motivo en el tooltip. «Truncar con …» sí desaparece en ancho automático (no tendría efecto).
- **Selector de fuente:** búsqueda con foco al abrir; ↑/↓, Re Pág/Av Pág (8), Inicio/Fin, Enter elige y cierra, Esc cierra sin cambiar. Pasar el ratón o el foco nunca cambia el canvas (sin vista previa en vivo: no hay lotes fantasma). Elegir es un lote «Fuente»; si el peso no existe en la familia nueva, en el mismo lote se pone el más cercano. Vacío: «Ninguna fuente coincide con «xyz».». Sin red la lista sigue entera (el catálogo va embebido) con una nota bajo «Google Fonts».
- **Subir fuente:** «Subir fuente…» abre el selector de archivos; el popover pasa a «Nueva fuente» con familia/peso/cursiva propuestos (del archivo o del nombre: `AcmeSans-Bold` → «Acme Sans» 700). Errores por archivo bajo su bloque (el resto se envía); «Añadir» cuenta solo los válidos y se deshabilita con el motivo si no queda ninguno. Al terminar vuelve al selector con la familia aplicada al texto (segundo lote). Quitar una propia («…» → «Quitar del documento») avisa de cuántos textos la usan y se deshace con ⌘Z.
- **Popovers anidados:** Esc cierra una capa cada vez, la más interna primero («Peso» antes que «Nueva fuente», «Categoría» antes que «Elegir fuente»), y devuelve el foco a su disparador.
- **Enlace:** se guarda al salir o con Enter; Esc deshace. Uno inválido no se envía: anillo rojo y el formato aceptado debajo. El canvas nunca navega (lo dice la nota bajo el campo).

### Rotación y voltear (spec 013)
- **Modelo mental:** `x`/`y`/`width`/`height` son la caja sin girar; la rotación (grados, positivo = horario, al revés que Figma) y el volteo se aplican encima desde el centro y **no cambian el layout**: en un auto layout el hueco de la capa es el de la caja sin girar y los hermanos no se mueven.
- **La caja de selección gira con la capa** (como Figma), con sus tiradores en las esquinas de la capa: redimensionar desde una esquina deja fija la opuesta aunque esté girada o volteada. Mover, imanes, alinear y el recuadro de selección usan la caja visual (lo que se ve).
- **Rotar sobre el objeto:** justo fuera de una esquina el cursor pasa a rotar; arrastrar gira en vivo alrededor del centro en grados enteros y **con Mayús en pasos de 15°**; la píldora dice el ángulo mientras dura. Soltar es un lote «Rotar» (⌘Z de una vez); un clic sin mover no envía nada. Sin animaciones: la capa sigue al puntero.
- **Rotar con precisión en el Inspector:** «Rotación» acepta «45», «45°», «-30» o «400» (→ 40); texto inválido vuelve al valor anterior sin enviar nada. Enter o salir confirma; ↑/↓ ±1°, Mayús ±15° (no llegan al canvas). Un valor raro de un agente (300) se muestra normalizado (−60°) pero no se reescribe hasta que la persona lo cambia.
- **Voltear:** ⇧H «Voltear en horizontal» y ⇧V «Voltear en vertical» voltean tal como se ve (ejes de pantalla: alternan el volteo y cambian el signo de la rotación). Con varios hermanos libres, además intercambian sus posiciones respecto al centro común; en auto layout o dentro de instancias, cada una en su sitio; las bloqueadas se saltan. Un lote por pulsación. **Sin selección no hacen nada y no cambian de herramienta** (H y V sin Mayús siguen siendo Mano y Seleccionar). Con el atajo o el menú contextual se anuncia («Volteada en horizontal», «3 capas volteadas en horizontal»); con los botones del Inspector no (ya lo dice `aria-pressed`). Menú contextual: tras «Agrupar»/«Envolver en auto layout», deshabilitadas con motivo si todo está bloqueado.
- **Dentro de una instancia** rotar y voltear se guardan como override (la nota de la sección lo dice).

### Redimensionar y Escala (spec 014)
- **Ocho tiradores, como Figma:** esquinas y lados. Un lado cambia un solo eje y **solo se escriben los ejes tocados** (lote «Redimensionar»): el eje tocado pasa a número fijo aunque fuera «Ajustar» o «Llenar», el otro conserva su modo. Un texto que se ajusta al contenido arrastrado por un lado queda con ancho fijo y alto automático (se parte en líneas). En auto layout solo `e`, `s` y `se` (los bordes de inicio los fija el flujo); un hijo de instancia no se redimensiona desde el canvas (no hay tiradores que prometan algo que no pasa).
- **Modificadores, en vivo:** Mayús mantiene la proporción del inicio (en una esquina manda el eje con mayor cambio relativo; en un lado el otro eje crece centrado); Alt redimensiona desde el centro (ignorado en auto layout); los dos a la vez se combinan; ⌘/Ctrl desactiva los imanes. Pulsar o soltar Mayús/Alt sin mover el puntero actualiza la vista previa al momento. Mínimo 1 px, sin voltear al cruzar el borde opuesto.
- **Imanes al redimensionar:** solo el borde que se arrastra se imanta a bordes y centros de hermanos y padre (umbral 6 px de pantalla, guía `bg-agent`), con una capa sin rotación en toda la cadena o con una selección múltiple; girada, sin imanes.
- **Selección múltiple:** una caja común con 8 tiradores escala posiciones y tamaños de todas en proporción; las bloqueadas no cuentan ni cambian; las giradas conservan su rotación (su caja se estira por sus ejes locales, sin deformarse). Un solo lote y un solo ⌘Z; un clic sin mover no envía nada.
- **Herramienta Escala (K):** botón «Escala» de la barra (`aria-keyshortcuts="K"`), Esc vuelve a Seleccionar y tras escalar sigue en Escala. Se comporta como Seleccionar (clic, mover, recuadro) pero los tiradores **escalan todo** de forma proporcional: tamaño, texto, bordes, radios, sombras, desenfoques, gap y padding de la capa y sus hijos (no `lineHeight`, que es un multiplicador; «Ajustar»/«Llenar» se conservan). Una instancia escala su contenido como overrides. Valores con variable pasan a fijos y el aviso lo cuenta («Escalado al 150 % · 2 valores de variables pasan a fijos»). Lote «Escalar».
- **Escala sin ratón:** campo «Escala» arriba del canvas: «150», «150 %» o «1.5x» + Enter escala desde la esquina superior izquierda de la caja común; ↑/↓ ±1 y Mayús ±10 solo cambian el texto; inválido vuelve a «100 %» sin enviar nada; sin selección, deshabilitado con «Selecciona capas para escalar».

### Layout avanzado (spec 015)
- **«Libre» = se coloca con X/Y:** la raíz, el hijo de un frame sin layout o el hijo con **Posición absoluta** dentro de un auto layout (`isFreeChild`). Un hijo libre tiene X/Y, 8 tiradores, imanes, alinear y nudge como en un frame libre; uno en flujo no tiene X/Y y solo `e`/`s`/`se`.
- **Posición absoluta (como Figma):** el interruptor saca la capa del flujo **sin que salte** (X/Y = donde estaba) y sus hermanas se recolocan en el hueco; apagarlo la devuelve al flujo en su sitio de la lista y borra X/Y. Un lote «Posición absoluta» por cambio. Se pinta según el orden de los hijos: si una hermana posterior sube a su hueco, la tapa (en Figma igual); reordenar e insertar desde Librerías saltan los absolutos. HTML y React la exportan en el mismo sitio.
- **Restricciones (constraints):** deciden qué hace una capa libre cuando la persona redimensiona su frame **en el editor** (tiradores de una o varias capas, o W/H del Inspector): Izquierda (por defecto), Derecha, Izquierda y derecha (se estira), Centro, Escalar; igual en vertical. Recursivas (un hijo frame que se estira arrastra a sus hijos), un solo lote «Redimensionar» y un solo ⌘Z. Con «Ajustar»/«Llenar» solo cambia la posición. No se exportan ni actúan en `update` de los agentes, en Escala ni dentro de instancias: por eso la nota «Al redimensionar el frame en el editor.». Elegir la de por defecto la borra (`null`).
- **Mín./máx.:** plegados en «+ Mín./máx.» hasta que hay alguno. Vacío = sin límite; texto no numérico, negativo o `$var` no escribe y el campo vuelve a su valor. Si el mínimo nuevo supera al máximo, el máximo sube al mínimo en el mismo lote (y al revés). Al redimensionar, el tirador se frena en el límite **sin mover el borde opuesto**; un texto «Ajustar» con «Máx. W» salta de línea al llegar al máximo.
- **Reparto:** «Justif.: alrededor» (space-around) y «Alinear: línea base» (alinea textos de distinto tamaño por su base). Línea base solo se ofrece en horizontal (en vertical CSS la trata como inicio).

### Selección y grupos (spec 016)
- **Recuadro dentro de un contenedor:** ⌘ (Ctrl fuera de Mac) + arrastrar desde dentro de un frame o grupo selecciona sus **hijos directos** que toca (no nietos, no entra en instancias); el contenedor se marca con el contorno de hover mientras dura. Con Mayús suma. ⌘ + pulsar sin mover (< 3 px) sigue siendo la selección profunda; pulsar con ⌘ sobre lo ya seleccionado lo arrastra. Sin ⌘, arrastrar un frame lo mueve (sin cambios). Lógica pura en `canvas/marqueeModel.ts`.
- **Grupo vs frame:** ⌘G crea un `group` («Grupo», icono `Group`): sin caja propia, su caja es la unión de sus hijos y se recalcula al final de cada lote (sacar un hijo lo agranda; quedarse vacío lo borra). ⌥⌘G «Envolver en frame» crea un frame «Frame» del tamaño de la selección (para fondo, padding, recorte o auto layout). ⇧⌘G desagrupa ambos sin mover nada (también girados). Mayús+A sigue siendo auto layout.
- **Dentro de un grupo:** clic en un hijo elige el grupo; doble clic entra al hijo (caja discontinua del grupo); Esc vuelve al grupo; un clic en el hueco entre hijos atraviesa el grupo. Redimensionar un grupo (tiradores o W/H) **escala su contenido**; un hijo de grupo no ofrece «Llenar». En Capas se puede soltar «dentro» de un grupo y la capa no salta (x/y medidos).
- **Seleccionar similares** (⌥⌘A, menú contextual): misma instancia de componente, mismo texto (familia/tamaño/peso), mismo icono, misma imagen, formas del mismo tipo con mismo relleno+borde+radio, grupos con el mismo nombre; en la página activa, sin ocultas ni bloqueadas. Sin semillas válidas o sin más parecidas → toast, nunca silencio.
- **Inspector con varias capas:** solo lo común (posición, tamaño, rotación, opacidad, radio, fusión, relleno simple, texto básico); donde difieren, campo vacío con «Mixto». Cada cambio es un lote «Editar selección» (un ⌘Z); vaciar un campo no envía nada. Bordes, efectos y auto layout se editan capa a capa (lo dice el pie).
- Estados de `scripts/ui-shots.ts`: `marquee-in-frame`, `marquee-nested`, `group-create`, `group-wrap-frame`, `group-normalize`, `group-resize`, `group-ungroup`, `group-in-autolayout`, `group-export`, `group-inspector`, `group-agent`, `select-similar`, `multi-inspector`, `multi-inspector-text`, `multi-inspector-narrow`.

### Frames con scroll e Interactuar (spec 017)
- **Modelo mental:** un frame de tamaño fijo (o «Llenar») hace scroll como una web: «Desbordamiento» elige recortar o scroll vertical, horizontal o en ambos ejes. Con el eje en «Ajustar» crece y no desplaza (la nota lo dice). Cabecera y barra fijas se hacen con estructura (cabecera → cuerpo con scroll → barra), no con hijos «fijos». La posición de scroll vive en el DOM: no se guarda, no entra en ⌘Z y vuelve a 0 al cambiar de página o recargar; las capturas y la exportación salen siempre desde el inicio.
- **Rueda:** en diseño mueve el lienzo como siempre; **⌥ + rueda** desplaza el frame bajo el puntero sin cambiar de herramienta; ⌘ + rueda (y pellizco) es zoom en cualquier modo, también sobre un frame con scroll.
- **Interactuar (I):** el puntero usa el contenido. La selección se conserva pero no se pinta; arrastrar mueve el lienzo; la rueda desplaza el frame más interno que pueda moverse en esa dirección y queda **enganchada** 150 ms (en el borde, el gesto se queda quieto: no salta al lienzo a mitad de gesto); un gesto nuevo en el borde pasa al siguiente frame o al lienzo. Anidados: la rueda horizontal mueve el carrusel y la vertical la lista. Las flechas desplazan el último frame tocado 40 px (Mayús 400); nada edita la selección invisible (Supr, ⌘D, pegar… se ignoran). Esc o «Salir» vuelven a Seleccionar con la selección y el scroll intactos.
- **Enlaces:** el lienzo nunca navega. Un clic (sin moverse más de 3 px) en un `https` muestra «Enlace a «jav.design/precios»» con «Abrir» (segundo clic explícito: el enlace pudo escribirlo un agente); `#`, `/`, `mailto:` y `tel:` dicen «Este enlace funciona en la exportación» con «Copiar enlace».
- **Revelar al seleccionar:** elegir en Capas una capa tapada por el scroll de un ancestro lo desplaza lo mínimo para mostrarla (sin animar, sin mover la cámara); si ya asoma, nada salta.
- **Coordenadas de contenido:** dibujar, alinear e insertar desde Librerías dentro de un frame desplazado escriben x/y del contenido, no de la vista.
- Estados de `scripts/ui-shots.ts`: `scroll-legacy`, `scroll-inspector` (`-menu`, `-hug`), `scroll-design-wheel`, `scroll-interact` (`-bar`), `scroll-nested`, `scroll-link`, `scroll-reveal`, `scroll-positions`, `scroll-export`, `scroll-screenshot` (`-rpc`, `-expand`), `scroll-perf`, `scroll-narrow`.

### Mensajes del chat (markdown soportado)
- Los agentes escriben markdown mínimo y se ve maquetado (`features/agent/markdown.ts`): párrafos, `#`–`###` (negrita), listas `-`/`*`/`•` y `1.`/`1)` aunque no haya línea en blanco tras la introducción (la numerada respeta su primer número), continuación con sangría, bloques ``` y ids sueltos como chips. Sin enlaces ni HTML: el texto viene de agentes que leen documentos.
- Crítico: los hallazgos (numerados, o numerados con `alta:` o `[alta]`; viñetas solo con `[alta]`/`[media]`/`[baja]`) salen como lista con insignia de severidad; basta uno con severidad. El texto suelto conserva su posición (antes, entre o después de los hallazgos). Con un solo hallazgo no hay columna de número. Viñetas sin severidad = markdown normal.
- Lejos del final, la píldora «Ir al final» / «Nuevos mensajes» va en `bottom-2` (`bg-panel-hi/95 backdrop-blur-sm`, `animate-fade-in`) y el hilo se desvanece 64 px abajo (la píldora, 8 + 28 px, cae en el tramo más transparente) (máscara), para que lo de debajo se lea como «hay más» y no como texto tapado. Al volver al final desaparecen ambas.

### Avisos y conexión
- Errores: aviso `role="alert"` con "Error · {mensaje}" y botón X (`aria-label="Cerrar aviso"`); se cierra solo a los 6 s.
- Sin conexión con documento cargado: banda sobre el canvas `role="status" aria-live="polite"` que desaparece sola al reconectar. El estado lleva icono y texto, no solo un punto de color.

### Avisos (toasts) y borrado seguro
- **Avisos** (`state/toasts.ts` + `<ToastLayer />` abajo al centro de `<main>`): `pushToast({ message, tone, actions, duration, group })`. Nunca roban el foco; se anuncian por un `role="status"` siempre montado; el plazo se pausa con hover o foco. Mismo `group` sustituye (un borrado nuevo reemplaza al anterior); máx. 3 apilados. Los errores siguen siendo el aviso rojo de arriba (`showError`).
- **Info con acción** (6 s): el hecho en pasado + una acción reversible («Borraste «Login»» · Deshacer `aria-keyshortcuts="Meta+Z"`). Solo se muestra cuando el documento confirma el cambio (suscripción al store, límite 5 s; un `error` la cancela): nunca prometas algo que el servidor rechazó.
- **Confirmación en el sitio** (`tone: "confirm"`, 8 s, sin modal): solo para lo grande y fácil de hacer sin querer (2+ pantallas o 300+ nodos; ⌘X nunca). Pregunta con la cifra («¿Borrar 3 pantallas (412 capas)?», «¿Borrar 3 capas con 412 elementos?»), pista «Pulsa <kbd>⌫</kbd> otra vez» y botones «Borrar» (peligro) / «Cancelar». Repetir el gesto con la misma selección confirma; Esc, Cancelar, cambiar la selección o caducar descartan sin tocar nada.
- **Deshacer de un aviso** reinserta lo guardado (lote «Restaurar», mismos ids, padre/página/índice) en vez de `undo()`: la pila del servidor es global y desharía antes el cambio de un agente. Si lo borrado reaparece por otro camino (⌘Z, otro editor), el aviso se cierra solo.
- Todo lote que dependa del tamaño de la selección se parte con `chunkOps` (`lib/deletion.ts`): ≤ 40 ops y ≤ 2000 nodos creados por lote, o el servidor lo rechaza entero.
- Toda entrada que borre (Supr/⌫, menú contextual, Inspector, ⌘X) pasa por `deleteSelection({ cut? })`; nunca `sendOps(delete)` directo desde un componente.

## Cómo documentar una decisión de UX
En la spec o en el informe: problema del usuario → opción elegida → alternativa descartada y por qué → cómo se verifica (captura, prueba E2E, atajo).
