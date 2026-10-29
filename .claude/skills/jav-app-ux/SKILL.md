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
- Una sola fila: `[+] [Rol] [Modelo · esfuerzo ▾] [Permisos] [Plan] … [Enviar]`. Sin paneles de ajustes ni deslizadores: cada decisión tiene su control. El `+` no se quita nunca.
- **El estado se lee sin abrir menús**: rol con punto + abreviatura 11 px (UI, UX, Crít.); permisos con etiqueta cuando el modo no es el predeterminado («Solo lectura»; «Completo» con candado abierto en `text-role-critic`); Editar basta con el icono (lápiz) + `data-tip`. Con el Crítico, los permisos quedan en icono (el Crítico siempre solo mira).
- **Modelo y esfuerzo juntos** (como ChatGPT/Cursor): la píldora dice "Sonnet 5.5 · Alto" (etiquetas cortas: «Máx.»); el chevron no desaparece nunca. El menú (288 px) lista los modelos por proveedor en rejilla (columna de nombres alineada por proveedor, pista truncada con `data-tip`, check), el esfuerzo como fila segmentada 12 px con alto útil 28 px (activo `bg-accent/15 text-accent-soft font-medium`, ←/→ y ↑/↓), la ayuda «Más esfuerzo: más calidad, más lento» y al pie el límite por turno con borde (solo Claude). Elegir modelo no cierra; elegir esfuerzo sí. Más de 6 niveles: lista vertical con check.
- **Permisos en tres modos con nombre e icono** (`features/agent/modes.ts`): Solo lectura (ojo) · Editar (lápiz, predeterminado) · Acceso completo (candado abierto; la ruta de exportación va en el `data-tip`, no en la pista). Sin interruptores sueltos; las imágenes remotas no se ofrecen. Los ajustes antiguos se encajan en el modo que no concede más de lo guardado.
- **Plan es un modo visible**: conmutador `aria-pressed`; en Solo lectura o con el Crítico sigue visible pero deshabilitado (`aria-disabled`, opacity-50, `data-tip` con el motivo) para que la fila no salte. Mayús+Tab lo alterna **solo con el mensaje vacío** (con texto, Mayús+Tab navega hacia atrás: el foco nunca queda atrapado), ignora `e.repeat` y composición IME. Cambiarlo con el atajo se anuncia en `aria-live` («Modo plan activado/desactivado»); con el botón ya lo dice `aria-pressed`. Placeholder con plan: «Pide algo: primero verás un plan…» / «Pide un cambio: …».
- **Lo que se envía** pasa por `settingsToSend(settings, role)`: el plan solo sale si el rol y el modo lo admiten; `remoteImages` siempre false. El plan guardado se conserva en las preferencias.
- Prioridad al estrecharse (container queries, ancho del compositor ≈ panel − 26 px): ≥ 600 todo con etiqueta completa · < 600 rol abreviado, «Completo», Editar en icono · < 460 (o < 340 sin permisos/plan en texto) se esconde el esfuerzo antes de truncar el modelo · < 440 sin chevrons de rol y permisos, Plan apagado en icono · < 340 espaciado mínimo; «Solo lectura» sin icono y, si también hay permisos en texto, Plan encendido en icono sobre acento · < 300 «Completo» sin candado. Último recurso: el modelo se trunca (mín. 56 px) y nunca desborda.
- Anillo de foco de las píldoras y botones redondos del compositor: `focus-visible:outline-offset-0`.

### Estados vacíos (lienzo y capas)
- **Lienzo vacío** (documento cargado sin hijos), centrado y sin capturar el puntero salvo los botones: título «Lienzo vacío» (15 px), texto «Crea un frame para empezar, dibújalo con <kbd>F</kbd> o arrastra una imagen aquí.» y dos botones (`flex-wrap`, `max-w-[360px] px-6`):
  - Primario «Crear frame» (icono `Frame` 14): crea **directamente** un frame 390 × 844 (`newNode("frame")`) centrado en la vista, vía op `insert` etiquetada «Crear» (⌘Z lo deshace), lo selecciona y deja la herramienta en Seleccionar. Descartado activar la herramienta Frame: deja la misma pantalla vacía con un cursor en cruz, y F ya cubre ese camino.
  - Secundario «Pedir al agente» (icono `Bot` 14): `setTab("agent")` y, tras pintar, enfoca `textarea[aria-label="Mensaje para el agente"]` (no cambies ese `aria-label`).
  - Con una herramienta de dibujo activa (frame, rectángulo, elipse, texto) los botones se sustituyen por la pista «Haz clic o arrastra para dibujar. Esc cancela.», para no interceptar el arrastre en el centro.
- **Capas vacío**: «Aún no hay capas. Crea un frame con <kbd>F</kbd>.» (`px-4 py-6`); el `role="tree"` sigue montado con `hidden` para no romper refs ni foco. Cargando (sin documento) no muestra el mensaje.
- Patrón general: qué va aquí + la primera acción ejecutable en un clic + el atajo; nunca un «0» o un panel en blanco solos.

### Mensajes del chat (markdown soportado)
- Los agentes escriben markdown mínimo y se ve maquetado (`features/agent/markdown.ts`): párrafos, `#`–`###` (negrita), listas `-`/`*`/`•` y `1.`/`1)` aunque no haya línea en blanco tras la introducción (la numerada respeta su primer número), continuación con sangría, bloques ``` y ids sueltos como chips. Sin enlaces ni HTML: el texto viene de agentes que leen documentos.
- Crítico: los hallazgos (numerados, o numerados con `alta:` o `[alta]`; viñetas solo con `[alta]`/`[media]`/`[baja]`) salen como lista con insignia de severidad; basta uno con severidad. El texto suelto conserva su posición (antes, entre o después de los hallazgos). Con un solo hallazgo no hay columna de número. Viñetas sin severidad = markdown normal.
- Lejos del final, la píldora «Ir al final» / «Nuevos mensajes» va en `bottom-2` (`bg-panel-hi/95 backdrop-blur-sm`, `animate-fade-in`) y el hilo se desvanece 64 px abajo (la píldora, 8 + 28 px, cae en el tramo más transparente) (máscara), para que lo de debajo se lea como «hay más» y no como texto tapado. Al volver al final desaparecen ambas.

### Avisos y conexión
- Errores: aviso `role="alert"` con "Error · {mensaje}" y botón X (`aria-label="Cerrar aviso"`); se cierra solo a los 6 s.
- Sin conexión con documento cargado: banda sobre el canvas `role="status" aria-live="polite"` que desaparece sola al reconectar. El estado lleva icono y texto, no solo un punto de color.

## Cómo documentar una decisión de UX
En la spec o en el informe: problema del usuario → opción elegida → alternativa descartada y por qué → cómo se verifica (captura, prueba E2E, atajo).
