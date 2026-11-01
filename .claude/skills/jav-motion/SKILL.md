---
name: jav-motion
description: Sistema de movimiento de Jav Design — tokens de duración y easing, cuándo animar, patrones de entrada/salida para menús, paneles, listas y estados, rendimiento en el canvas y reduced motion. Úsalo al añadir o revisar animaciones, transiciones o micro-interacciones del editor.
user-invocable: false
---

# Motion en Jav Design

El movimiento explica causa y efecto: de dónde viene algo, qué cambió, qué está vivo. Si no explica nada, sobra. Debe sentirse rápido y preciso, nunca "juguetón".

## Tokens (src/editor/styles.css)
| Token | Clase Tailwind | Uso |
|---|---|---|
| `--ease-jav-out` cubic-bezier(.22,1,.36,1) | `ease-jav-out` | entradas, respuestas a una acción |
| `--ease-jav-in-out` cubic-bezier(.65,0,.35,1) | `ease-jav-in-out` | cambios de tamaño/posición de algo que ya estaba |
| `--animate-pop-in` 160 ms | `animate-pop-in` | menús, popovers, tooltips (fade + 4 px + scale .98) |
| `--animate-pop-in-down` 160 ms | `animate-pop-in-down` | lo mismo entrando desde arriba: tooltips que salen por debajo de su elemento |
| `--animate-fade-in` 140 ms | `animate-fade-in` | contenido que reemplaza a otro |

Duraciones: **100–150 ms** hover/press/colores · **150–200 ms** menús y chips · **200–280 ms** paneles y cambios de layout · **> 300 ms** casi nunca. Salidas un 25 % más rápidas que entradas (o instantáneas).

## Patrones
- **Menús/popovers:** `animate-pop-in` con `origin-bottom` si abren hacia arriba (`side="top"`), `origin-top` hacia abajo. Sin animación de salida (desmontar es inmediato). El origen sigue la alineación: `side="top"` → `origin-bottom-left`/`origin-bottom-right`; hacia abajo → `origin-top-left`/`origin-top-right` (clases literales completas para que Tailwind las genere).
- **Tooltips:** entrada `animate-pop-in` (arriba, `origin-bottom`) o `animate-pop-in-down` (abajo, `origin-top`); salida instantánea. En warm-up (pasar de un control a otro con uno visible) el siguiente aparece sin animación, solo se recoloca. `motion-reduce:animate-none`.
- **Hover/press:** `transition-colors duration-150`; press en botones primarios `active:scale-[0.97]` con `transition-transform duration-100`.
- **Paneles redimensionables:** sin transición mientras se arrastra (seguir el puntero 1:1); restablecer con doble clic sí puede animar 200 ms `ease-jav-in-out`.
- **Listas que crecen (chat, actividad):** el elemento nuevo entra con `animate-fade-in`; el scroll al final usa `behavior: "smooth"` solo si el usuario ya estaba abajo.
- **Estado vivo (agente trabajando):** un solo indicador pulsante pequeño (`animate-ping` en un punto), nunca varios a la vez, nunca bloques enteros pulsando.
- **Estados que caducan:** un `setTimeout` hasta el vencimiento (`plazo - (Date.now() - at)`), reprogramado cuando cambia el dato; nunca un `setInterval` que re-renderice solo para comparar fechas.
- **Solo lo vivo pulsa:** desconectado o "editado por un agente" son estados estáticos (color/punto fijo); únicamente un agente trabajando usa `animate-ping`.
- **Agentes en vivo (`AgentPresence.tsx`):** el cursor del agente se desplaza con `transform` 450 ms `ease-jav-in-out`; el contorno de lo que mira, 300 ms. "Seguir al agente" anima la cámara 450 ms (ease in-out cúbico) y se cancela si el usuario toca el canvas; con reduced motion, salto directo. Es overlay, no contenido del canvas.
- **Selección/flash en canvas:** el resaltado de agente usa `.jav-flash` (2.6 s). No añadas más animaciones dentro del canvas.
- **Scroll de frames (spec 017):** sin animación nunca. La rueda, las flechas de Interactuar y revelar al seleccionar usan `scrollTo({ behavior: "instant" })`, sin `smooth` ni inercia propia (el contenido sigue a los dedos 1:1); la pastilla «· Scroll vertical» cambia sin transición. `InteractBar` entra con `animate-fade-in motion-reduce:animate-none` y sale al instante; «Salir», hover 150 ms con `motion-reduce:transition-none`.
- **Vectores (spec 020):** `PenBar` y `PathEditBar` entran con `animate-fade-in motion-reduce:animate-none` y salen al instante; sus botones, hover `transition-colors duration-150 motion-reduce:transition-none`. El menú de Formas, `animate-pop-in origin-bottom-left` (abre hacia arriba). **Nada se anima en el canvas**: el borrador de la Pluma, el tramo elástico, la vista previa de línea/flecha, el contorno, los puntos, los manejadores, el punto fantasma y el tramo a cortar siguen al puntero 1:1, sin `transition` (lo comprueba `path-edit` en `ui-shots`); el `div` del nodo vector en `NodeView` tampoco lleva transiciones.

## Reglas duras
- Solo anima `opacity` y `transform` (y colores). Nunca `width/height/top/left` en bucle, nunca layout del canvas.
- Nada se anima durante arrastre, zoom o pan del canvas, ni mientras el usuario escribe.
- `prefers-reduced-motion`: toda animación no esencial se desactiva (`motion-reduce:animate-none`, `motion-reduce:transition-none`). Los spinners pueden quedarse; los pulsos y desplazamientos no.
- Sin librerías nuevas de animación salvo aprobación en la spec: CSS + Tailwind cubren el chrome.
- Una animación nueva = un token o patrón de esta lista. Si necesitas otro, añádelo aquí y en `@theme` en el mismo cambio.

## Verificación
Describe en el informe qué se anima, duración, easing y qué pasa con reduced motion. Las capturas estáticas no muestran movimiento: revisa el código además de `scripts/ui-shots.ts`.
