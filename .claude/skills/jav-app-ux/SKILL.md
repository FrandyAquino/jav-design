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
- Controles nativos (`button`, `input`) o roles ARIA correctos (`tablist/tab`, `menu/menuitem*`, `separator`, `radiogroup`). `aria-label` en botones de solo icono.
- Objetivos clicables ≥ 24 px en el chrome denso, ≥ 32 px en acciones principales.
- No dependas solo del color: el estado lleva icono o texto.
- Respeta `prefers-reduced-motion` (ver skill jav-motion).

## Cómo documentar una decisión de UX
En la spec o en el informe: problema del usuario → opción elegida → alternativa descartada y por qué → cómo se verifica (captura, prueba E2E, atajo).
