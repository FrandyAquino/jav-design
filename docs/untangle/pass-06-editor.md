# Pasada 6 · Editor

Alcance: `src/editor/`. Verificación: pruebas del editor y de arquitectura, `smoke-mcp` (MCP y Chrome reales: «Todas las
comprobaciones pasaron») y `ui-shots`. Línea base completa: 459 capturas sin errores de JavaScript en 57 min. Dos
estados (`commands-edit-text`, `s6canvas-layout-grid`) fallaron en el recorrido largo y pasan sueltos, antes y después
de esta pasada: dependen del orden o del tiempo, no de estos cambios. Esos dos estados, con los mismos documentos antes
(`de4b942`) y después: uno idéntico y otro con 64 bytes distintos de 4,8 M (un parpadeo).

## Arreglos (cada uno encima de los problemas que resuelve)

- **H1 · Una tabla de letras de herramienta (`features/canvas/toolKeys.ts`)**, usada por los atajos globales y por el
  filtro del modo Interactuar.
  - **Error real:** `interactKeys.ts` decía «Debe coincidir con `TOOL_KEYS` de app/useShortcuts.ts (más N)», pero su
    lista no tenía `p` (Pluma, añadida después solo en un lado) ni `l` (Línea). En Interactuar, P y L no cambiaban de
    herramienta. Prueba actualizada.
- **H2 · Modelo de cámara en `editor/lib/camera.ts`** (antes `features/canvas/cameraModel.ts`).
  - `state/actions.ts · zoomStep` reescribía a mano `clampZoom` (0,05–8) y `zoomAt` porque `state/` no puede importar de
    `features/`: la regla de capas obligaba a copiar. En `lib/` lo usan las dos capas; `AgentPresence.tsx` usa `MIN_ZOOM`.
- **H3 · Lo que el editor repetía del núcleo**: «3 MB» en tres textos → `MAX_CANVAS_IMAGE_BYTES`; `isShape` →
  `isVectorType`.
- **H4 · Código muerto**: `convertBlocker` (envoltorio sin uso), `styleName`, `rowModelLabel`, el tipo `PendingRequests`.

## Fuera de esta pasada (anotado)

- Atajos escritos en 5+ sitios (atajos, menú contextual, paleta, ayuda, barra de herramientas, tooltips) sin una
  fuente: el arreglo de fondo es un catálogo de comandos con nombre, tecla y acción del que salgan todos.
- Lista de herramientas y etiquetas en 5 sitios («Nota» frente a «Nota adhesiva»).
- «¿Qué texto edita Intro o el doble clic?» en 4 sitios, dos con comprobación de bloqueo y dos sin ella.
- 25+ copias del mensaje «sin conexión» en cuatro redacciones distintas (cambiarlo es una decisión de copy).
- Textos que no se usan pero describen un caso sin interfaz: `SELECTION_CAPTURE_FULL` (la captura se salta por «sin
  hueco» y nadie lo dice) y `OPEN_SOURCE_LABEL`.
- Estilos que dependen de texto del servidor (`Messages.tsx` busca «aprobó»), errores de página por su texto
  (`pagesUi.ts`), un `textarea` encontrado por su `aria-label`, un evento `jav:prompt` con el nombre escrito dos veces.
- 11 mini-stores con su propio `listeners`, 5 copias de «espera el eco del servidor y selecciona» (5000 ms), 18 módulos
  con su propio acceso a `localStorage`.
- Archivos grandes: `net.ts` (1330), `screenshot.ts` (728), `AgentSettings.tsx` (699), `state/assets.ts` (674),
  `state/actions.ts` (636), `PathEditLayer.tsx` (590).
- `lib/color.ts · isLight` usa otro umbral de luminancia que `core/render/contrast.ts` (0,03928 frente a 0,04045):
  unificarlo puede cambiar el color de texto elegido en algún caso límite.
