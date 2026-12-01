---
name: jav-motion
description: Sistema de movimiento de Jav Design — tokens de duración y easing, cuándo animar, patrones de entrada/salida para menús, paneles, listas y estados, rendimiento en el canvas y reduced motion. Úsalo al añadir o revisar animaciones, transiciones o micro-interacciones del editor.
user-invocable: false
---

# Motion en Jav Design

## Evidencia y fuente vigente

Lee `DESIGN.md`, `docs/design/specialists.md` y [jav-arc-ui](../jav-arc-ui/SKILL.md). La fuente vigente del chrome es `src/editor/ui/arc/motion-tokens.ts`, junto a `src/editor/design-system/arc-foundation.css` y `arc-bridge.css`; `ui/arc/lib/motion-tokens.ts` solo reexporta la tabla. Consulta [procedencia y adaptaciones](../../../src/editor/ui/arc/PROVENANCE.md) antes de actualizar Arc. Motion ya forma parte de la integración autorizada: reutilízalo cuando lo use la primitiva; CSS basta para feedback simple.

Las recetas por spec de esta skill son registros históricos de consumidores, no instrucciones para reintroducir entradas antiguas, salidas inmediatas o pulsos. Conserva sus contratos funcionales y consulta el componente vigente para su comportamiento visual. Capturas estáticas solo acreditan apariencia; observa una secuencia temporal para acreditar duración, easing, interrupción o springs. Prueba cierre/reapertura rápida y reduced motion del SO y del editor. No animes la geometría del documento ni uses transiciones globales para el chrome.

## Importar SVG, recortar y máscaras (spec 023)

- `CropBar` entra con `animate-fade-in motion-reduce:animate-none` y sale al instante; hover de botones con `transition-colors duration-150 motion-reduce:transition-none`. Aplicar reduce su escala solo sin reduced motion.
- Imagen, ventana, tiradores y máscaras del canvas no llevan animación ni transición. El arrastre de recorte agrupa eventos con `requestAnimationFrame`; nunca envía operaciones durante el gesto. Cambiar `crop` o `mask` se refleja de inmediato, también al deshacer.

## Importar Figma (spec 026)

- Sin animaciones nuevas. Abrir un `.fig` y pegar desde Figma solo usan lo que ya existe: el menú «Documentos» (`animate-pop-in motion-reduce:animate-none`), el hover de «Importar…» (`transition-colors duration-150 motion-reduce:transition-none`) y los avisos (`animate-pop-in motion-reduce:animate-none`). El canvas no anima nada al cambiar de documento ni al pegar: lo pegado aparece seleccionado de golpe. Con reduced motion, menú y avisos sin animación (lo comprueban `fig-import-menu` y `fig-paste`).

El movimiento explica causa y efecto: de dónde viene algo, qué cambió, qué está vivo. Si no explica nada, sobra. Debe sentirse rápido y preciso, nunca "juguetón".

## Diálogo de importar web (spec 025)

- Entrada: fondo `animate-fade-in` + caja `animate-pop-in`, ambos con `motion-reduce:animate-none`; salida inmediata. «Selector CSS» aparece con `animate-fade-in motion-reduce:animate-none`, sin animar la altura.
- El spinner `Loader2 animate-spin` del progreso **se mantiene** con reduced motion (es estado, no adorno); los segundos cambian sin animación y no se anuncian. Primario con `active:scale-[0.97]` solo sin reduced motion. Nada en el canvas: el encuadre del resultado usa `requestFit`. Verificado en `web-import-dialog-reduced` y `web-import-progress`.

## Presentar (spec 036)

- Duraciones en `lib/presentCamera.ts` (única fuente): viaje del tour `TOUR_MS` 450 ms `ease-jav-in-out` (interpola el `WorldRect` con `requestAnimationFrame` y solo toca `transform`; se cancela si la persona hace zoom, panea o navega y parte del punto actual), zoom por teclado `ZOOM_KEY_MS` 160 ms `ease-jav-out`, encajar `FIT_MS` 200 ms `ease-jav-in-out`. Rueda, pellizco y arrastre van 1:1, sin animar. `prefersReducedMotion()` salta directo.
- Fundido de 140 ms entre diapositivas solo en modo diapositivas; en el tour no hay (el viaje ya explica el cambio). Barras, contador, chip «Ir a N» y pista de pantalla completa: `animate-fade-in` y opacidad en 150 ms, siempre con `motion-reduce:animate-none motion-reduce:transition-none`.
- Láser: el punto sigue al puntero 1:1; la estela dura `LASER_TRAIL_MS` 250 ms con `animate-present-trail` (token nuevo, solo opacidad) y con movimiento reducido no hay estela. La tinta no se anima nunca. Nada pulsa.

## Tokens vigentes de Arc

Valores del archivo local; no son mediciones de Pen ni prueba del tiempo renderizado.

| Familia | Configuración |
|---|---|
| Duraciones (segundos) | instant `.1`, fast `.15`, exit `.14`, standard `.2`, considered `.36` |
| Easing | enter `[.16,1,.3,1]`, exit `[.7,0,.84,0]`, standard `[.22,1,.36,1]`, inOut `[.65,0,.35,1]` |
| Springs sin rebote | snappy `visualDuration:.2`, smooth/morph `.3`, todos `bounce:0` |
| Springs físicos | responsive `stiffness:520/damping:44`; gentle `340/34` |

Importa la tabla; no copies estos números en cada feature. Las variables CSS y aliases Jav proceden de foundation/bridge. La duración visual de un spring no equivale a su tiempo total de asentamiento. `considered` es excepcional; no ralentiza controles frecuentes.

Usa `ui/useReducedMotion.ts`, que combina preferencia del SO y ajuste explícito Jav. Las reglas CSS también deben respetar ambos; `motion-reduce:*` por sí solo solo consulta el SO. No sustituir este hook por el de Motion exclusivo del sistema.

## Patrones actuales del chrome

- Popovers y diálogos delegan presencia, salida y foco en `ui/Popover.tsx` y `ui/EditorDialog.tsx`. No dupliques animación en el consumidor ni desmontes el contenedor antes de su salida. Un elemento que sale deja de recibir interacción; reabrir debe interrumpir la salida sin duplicarlo.
- Pestañas: anima el indicador o el trigger; conserva un único contenido pesado montado. No cruces dos conversaciones o árboles de canvas.
- Paneles redimensionables y gestos: seguimiento 1:1 durante el arrastre. No interpolar la posición tras cada evento.
- Chat: no animar tokens ni reiniciar smooth scroll con cada chunk. Conserva el scroll de quien lee arriba; agrupa seguimiento al fondo y mide con streaming real. Animar una entrada nueva no exige animar texto incremental ni historial restaurado.
- Busy y progreso deben representar estado real; no añadir latencia simulada, porcentaje inventado o pulsos a cada mensaje. Estados reducidos siguen legibles sin movimiento.

## Catálogo histórico por feature

Estas recetas conservan contexto funcional; los patrones actuales y la fuente Arc prevalecen sobre sus clases, tiempos y afirmaciones de salida.
- **Menús/popovers:** `animate-pop-in` con `origin-bottom` si abren hacia arriba (`side="top"`), `origin-top` hacia abajo. Sin animación de salida (desmontar es inmediato). El origen sigue la alineación: `side="top"` → `origin-bottom-left`/`origin-bottom-right`; hacia abajo → `origin-top-left`/`origin-top-right` (clases literales completas para que Tailwind las genere).
- **Tooltips:** entrada `animate-pop-in` (arriba, `origin-bottom`) o `animate-pop-in-down` (abajo, `origin-top`); salida instantánea. En warm-up (pasar de un control a otro con uno visible) el siguiente aparece sin animación, solo se recoloca. `motion-reduce:animate-none`.
- **Hover/press:** `transition-colors duration-150`; press en botones primarios `active:scale-[0.97]` con `transition-transform duration-100`.
- **Paneles redimensionables:** sin transición mientras se arrastra (seguir el puntero 1:1); restablecer con doble clic sí puede animar 200 ms `ease-jav-in-out`.
- **Listas que crecen (chat, actividad):** conservar seguimiento al fondo solo si la persona ya estaba abajo; no usar smooth scroll por token. La entrada visual se decide en el componente vigente.
- **Estado vivo (agente trabajando):** un solo indicador pulsante pequeño (`animate-ping` en un punto), nunca varios a la vez, nunca bloques enteros pulsando.
- **Estados que caducan:** un `setTimeout` hasta el vencimiento (`plazo - (Date.now() - at)`), reprogramado cuando cambia el dato; nunca un `setInterval` que re-renderice solo para comparar fechas.
- **Solo lo vivo pulsa:** desconectado o "editado por un agente" son estados estáticos (color/punto fijo); únicamente un agente trabajando usa `animate-ping`.
- **Agentes en vivo (`AgentPresence.tsx`):** el cursor del agente se desplaza con `transform` 450 ms `ease-jav-in-out`; el contorno de lo que mira (rectángulo punteado) no tiene transición: aparece y desaparece (animar `left/top/width/height` rompe la regla de solo `opacity`/`transform`). "Seguir al agente" anima la cámara 450 ms (ease in-out cúbico) y se cancela si el usuario toca el canvas; con reduced motion, salto directo. Es overlay, no contenido del canvas.
- **Grupo de agentes (`ExecutionPopover.tsx`, `GroupBar.tsx`):** el lanzador y la barra del grupo entran con `animate-fade-in motion-reduce:animate-none` y salen al instante; la fila de agente añadida, `animate-fade-in`; los chips y botones, `transition-colors duration-150 motion-reduce:transition-none`. **Un solo `animate-ping` en toda la UI de grupo** (el punto del resumen «N trabajando» de la barra); ni chips, ni `AgentPresence`, ni el compositor pulsan. Con reduced motion el punto queda estático. El contorno del contenedor no se anima.
- **Variantes (`VariantPicker.tsx`, `GroupActions.tsx`, chip del Crítico en `GroupBar.tsx`):** el selector es el `Popover` estándar (`animate-pop-in motion-reduce:animate-none`, origen `origin-top-right` al abrir hacia abajo y alinear a la derecha) y sale al instante. Filas, «Usar esta variante» y acciones: `transition-colors duration-150 motion-reduce:transition-none`. Notas, estrella de recomendada, `BadgeCheck` de elegida e iconos de estado son cambios de estado, no contenido nuevo: aparecen sin animación. El chip del Crítico es un punto fijo `bg-role-critic`; trabajando **no pulsa**: sigue valiendo el único `animate-ping` del resumen «N trabajando» (que cuenta al Crítico). «Ver en el canvas» usa `zoomToSelection`, que ya respeta reduced motion.
- **Chat completo (2.3: `SlashMenu.tsx`, `QueueList.tsx`, `ContextMeter.tsx`, `CheckpointBar.tsx`, `Composer.tsx`):** el menú `/` es un panel propio que abre hacia arriba: `animate-pop-in origin-bottom-left motion-reduce:animate-none`, sale al instante. El popover del medidor es el `Popover` estándar (`side="bottom"` `align="right"` → `origin-top-right`); el anillo SVG no anima su valor (cambia de golpe). Filas de la cola: `animate-fade-in motion-reduce:animate-none` al entrar, salida instantánea; botones `transition-colors duration-150 motion-reduce:transition-none`. La barra de deshacer lleva `animate-fade-in motion-reduce:animate-none` solo si el punto de control aparece en vivo (`Conversation` recuerda los ids vistos al abrir el hilo); «Deshecho» y los avisos son cambios de estado, sin animación. **El compositor, la cola, el medidor y la barra no pulsan:** el único `animate-ping` sigue siendo el de «Trabajando» (`Messages.tsx`, punto estático en grupos/Crítico porque `GroupBar` ya pulsa). Spinner de captura: `LoaderCircle animate-spin motion-reduce:animate-none` dentro del botón Enviar. Botones de enviar/detener: `active:scale-[0.97]` con `transition-transform duration-100` y `motion-reduce:active:scale-100`.
- **Variantes y propiedades (spec 031):** nada se anima en el canvas al cambiar de variante o de propiedad (el nodo se repinta de golpe); solo animan los popovers estándar (`animate-pop-in`, `origin-top-left`/`origin-top-right` según `align`, `motion-reduce:animate-none`) y el hover `transition-colors duration-150 motion-reduce:transition-none`.
- **Librerías compartidas (spec 032):** nada se anima en el canvas al usar o actualizar una librería (el nodo se repinta); el chevron de las filas rota 90° con `transition-transform duration-150 ease-jav-out motion-reduce:transition-none`, el menú «Reconectar…» y el diálogo «Variables con el mismo nombre» entran con `animate-pop-in` (`motion-reduce:animate-none`) y salen al instante; esqueletos de carga sin pulso (opacidad fija 60 %).
- **Selección/flash en canvas:** el resaltado de agente usa `.jav-flash` (2.6 s). No añadas más animaciones dentro del canvas.
- **Scroll de frames (spec 017):** sin animación nunca. La rueda, las flechas de Interactuar y revelar al seleccionar usan `scrollTo({ behavior: "instant" })`, sin `smooth` ni inercia propia (el contenido sigue a los dedos 1:1); la pastilla «· Scroll vertical» cambia sin transición. `InteractBar` entra con `animate-fade-in motion-reduce:animate-none` y sale al instante; «Salir», hover 150 ms con `motion-reduce:transition-none`.
- **Vectores (spec 020):** `PenBar` y `PathEditBar` entran con `animate-fade-in motion-reduce:animate-none` y salen al instante; sus botones, hover `transition-colors duration-150 motion-reduce:transition-none`. El menú de Formas, `animate-pop-in origin-bottom-left` (abre hacia arriba). **Nada se anima en el canvas**: el borrador de la Pluma, el tramo elástico, la vista previa de línea/flecha, el contorno, los puntos, los manejadores, el punto fantasma y el tramo a cortar siguen al puntero 1:1, sin `transition` (lo comprueba `path-edit` en `ui-shots`); el `div` del nodo vector en `NodeView` tampoco lleva transiciones.

## Reglas duras
- Solo anima `opacity` y `transform` (y colores). Nunca `width/height/top/left` en bucle, nunca layout del canvas.
- Nada se anima durante arrastre, zoom o pan del canvas, ni mientras el usuario escribe.
- Movimiento reducido del SO y del editor: elimina movimiento no esencial y conserva feedback estático. Comprueba el ajuste explícito con SO sin reducción; una media query sola no lo acredita.
- Reutiliza Motion/Arc y CSS existentes. No añadir otro motor para resolver una transición local.
- Una animación nueva reutiliza un token/patrón vigente; una extensión se documenta en su fuente central, sin crear una tabla paralela. Cámara de presentación y timelines/exportación del documento mantienen sus contratos separados, sin operaciones por fotograma.

## Verificación
Describe en el informe qué se anima, duración, easing y qué pasa con reduced motion. Las capturas estáticas no muestran movimiento: revisa el código además de `scripts/ui-shots.ts`.
