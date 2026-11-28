# Fase 6 · Spike HTML-in-Canvas · 2026-11-28

Plan: [`2026-11-28-performance-plan.md`](2026-11-28-performance-plan.md). Objetivo del spike: saber si se puede
pintar DOM real dentro de un canvas para componer raíces inactivas sin tocar el DOM en pan y zoom, conservando la
fidelidad (lo pinta el navegador). No se integra nada en el editor.

## Resultado

`scripts/spike-html-in-canvas.ts` (Chrome del sistema, perfil temporal, sin red):

| Comprobación | Chrome 158.0.8127.37 (sin flags) |
|---|---|
| `CanvasRenderingContext2D.drawElementImage` | sí |
| `WebGL2RenderingContext.texElementSubImage2D` | sí (`texElementImage2D` no existe) |
| `HTMLCanvasElement.captureElementImage` → `ElementImage` | sí (2,3 ms con 3.001 nodos) |
| `requestPaint` / evento `paint` | sí |
| Requisito | el canvas lleva `layoutsubtree`, y cada hijo dibujado, el atributo `drawable` |
| `div` dibujado | píxel exacto del color de fondo |
| Registrar un subárbol de 3.001 nodos (`drawElementImage`) | 1,4 ms en el hilo principal |
| Recomponer el canvas escalado (`drawImage` con transformación) | 0,02 ms por frame |

Electron 44.10.0 (Chromium 152, el del escritorio) contiene las cadenas `CanvasDrawElement` y
`drawElementImage` en su binario: la API existe detrás de una función en tiempo de ejecución. No se verificó
ejecutándola dentro de Electron.

## Lectura

- La API es viable en el Chrome actual y barata de componer: el coste de pan y zoom pasaría a ser el de un
  `drawImage`, independiente del número de nodos.
- Sigue sin resolver: el coste real de raster (asíncrono, no medido aquí), memoria de GPU con varias raíces
  grandes, nitidez del texto al ampliar una imagen registrada a zoom 1, hit-testing (los hijos dibujados siguen
  en el DOM; habría que sincronizar geometría), y la limitación documentada de no pintar contenido de otro origen.
- Requiere Chromium; Safari y Firefox necesitarían el camino DOM actual, que hay que conservar.

## Decisión

No se integra ahora. Con las fases 1–3 la página pesada real ya cumple el frame en pan (3,6 ms/frame) y zoom; la
fase 2 (culling) debería cubrir el resto. Reabrir si la vista general de un documento con miles de nodos visibles
sigue fuera de presupuesto tras la fase 2, empezando por: medir raster y memoria con `captureElementImage` sobre
«pages» ×4, y comprobar la API en Electron con la función activada (o tras actualizar Electron).
