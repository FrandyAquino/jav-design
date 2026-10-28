---
name: jav-app-ux
description: Principios de experiencia de usuario del editor Jav Design — manipulación directa, teclado, feedback, deshacer, estados, transparencia de los agentes y tono del copy. Úsalo al diseñar o cambiar flujos, paneles, menús, el chat de agentes o cualquier interacción del editor.
user-invocable: false
---

# UX de Jav Design

Jav Design es un canvas donde una persona y varios agentes diseñan juntos. El usuario debe sentir control total, ver todo lo que pasa y poder deshacerlo.

## Principios
1. **El canvas manda.** Los paneles sirven al canvas: nunca lo tapan sin motivo, se pueden redimensionar y recuerdan su tamaño. Las acciones frecuentes ocurren sobre el objeto (arrastrar, doble clic, menú contextual) antes que en formularios.
2. **Teclado de primera clase.** Toda acción frecuente tiene atajo (ver `useShortcuts` en `App.tsx`) y su tooltip lo muestra. Todo menú se usa con flechas/Enter/Esc. Esc siempre "sube un nivel" o cierra lo último abierto, nunca dos cosas a la vez.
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
- Controles nativos (`button`, `input`) o roles ARIA correctos (`tablist/tab`, `menu/menuitem*`, `dialog`, `tree/treeitem`, `group` (barra de herramientas sin flechas; `toolbar` solo si implementa navegación con flechas), `separator`, `radiogroup`). `aria-label` en botones de solo icono; `aria-pressed` en conmutadores (herramientas, ojo); `aria-keyshortcuts` cuando hay atajo.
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
- Botón ojo: visible al hover, con foco o si la capa está oculta; `aria-label` fijo "Ocultar «nombre»" con `aria-pressed` (el `title` sí cambia a Mostrar/Ocultar; no cambies el label y el pressed a la vez). El chevron no recibe foco (el teclado usa ←/→).
- Capas sin nombre muestran su tipo en español ("Frame", "Rectángulo", "Texto"…), nunca el id.

### Formularios en popover
- Si un popover contiene campos (nuevo documento, renombrar), es un diálogo: `Popover role="dialog"` con `label`. Tab recorre el formulario, Enter envía, Esc y clic fuera cierran. El botón de envío dice el verbo ("Crear"), no "Aceptar".
- Si solo ofrece elecciones, es un menú (`role="menu"`, flechas/Enter/Esc).

### Avisos y conexión
- Errores: aviso `role="alert"` con "Error · {mensaje}" y botón X (`aria-label="Cerrar aviso"`); se cierra solo a los 6 s.
- Sin conexión con documento cargado: banda sobre el canvas `role="status" aria-live="polite"` que desaparece sola al reconectar. El estado lleva icono y texto, no solo un punto de color.

## Cómo documentar una decisión de UX
En la spec o en el informe: problema del usuario → opción elegida → alternativa descartada y por qué → cómo se verifica (captura, prueba E2E, atajo).
