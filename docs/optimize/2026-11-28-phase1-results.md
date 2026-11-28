# Fase 1 · Resultados · 2026-11-28

Plan: [`2026-11-28-performance-plan.md`](2026-11-28-performance-plan.md). Línea base:
[`2026-11-28-phase0-baseline.md`](2026-11-28-phase0-baseline.md). Mismo equipo y método (M5, Chrome 158
headless, producción, `scripts/benchmark-interactions.ts`). La máquina tenía otras sesiones activas (carga
media 3–4,6): diferencias < 10 % se consideran ruido.

## Cambios

1. **C3 · zoom.** `--jav-zoom` ya no se pone en el mundo (`Canvas.tsx`). `features/canvas/hitZoom.ts` mantiene
   una única regla `[data-jav-world] [data-jav-hit] { --jav-zoom }` y la actualiza por CSSOM al cambiar el zoom,
   así que la invalidación de estilo se limita a los trazos invisibles de hit-test. Presentar conserva la
   variable en su contenedor (no tiene `data-jav-world`).
2. **C6 · `nodeEl`.** `lib/dom.ts` cachea `worldEl()` mientras siga conectado y los elementos por id mientras la
   estructura del mundo no cambie: un `MutationObserver` (hijos y `data-jav-id`, nunca estilos) vacía la caché, y
   `takeRecords()` la vacía si la mutación es de la misma tarea. Devuelve lo mismo que el `querySelector`.

## Resultados

| Medida | Antes | Después |
|---|---|---|
| Fixture «pages»: zoom, frames > 33 ms | 56 / 143 | 0 / 166 |
| Fixture «pages»: zoom, estilo | 874 ms | 220 ms |
| Fixture «pages»: arrastre, JS por movimiento | 4,78 ms | 1,36 ms |
| Documento real B, página pesada: zoom, estilo | 1.110 ms | 257 ms |
| Documento real B, página pesada: zoom, CPU total | 1.846 ms | 923 ms |
| Pan, commit | sin cambio | sin cambio (fases 2 y 3) |

Presupuestos: zoom ✓ y arrastre ✓; pan y commit siguen fuera.

## Verificación

- `scripts/qa-hit-zoom.ts` (nuevo): el trazo de hit-test mide `max(borde, 8 px de pantalla)` de 0,05× a 8× y un
  clic a 3 px de una línea de 1 px la selecciona. Pasa con el código anterior y con el nuevo (mismo contrato).
- `ui-shots`: `vector-hit` ahora comprueba la variable en el trazo y su ausencia en el mundo; `design`,
  `vector-perf`, `path-edit`, `svg-import`, `mask-apply`, `present-zoom`, `s6canvas-zoom-tool`,
  `s6canvas-reg-reorder-dblclick`, `s6-layers-dnd`, `s6canvas-guides-snap` sin errores de JavaScript.
- `npm run typecheck` en verde; `npm test` 4.336/4.347, con los mismos 11 fallos previos de Chrome real.

## Descartado o pendiente

- **`will-change: transform` en el mundo**: sin mejora fuera del ruido (fixture 18,1 → 18,3 ms/frame en pan;
  documento real 3,75 → 3,4). No se aplica.
- **Coalescer rueda y puntero**: el diagnóstico estimó poca ganancia en producción y exige llevar una cámara
  pendiente para no leer una obsoleta. Pospuesto.
- **`backdrop-filter`**: 18 nodos con `backdropBlur` duplican el pan del fixture (9 → 18 ms/frame) y multiplican
  el layerize por 5,5. Anularlo por CSS devuelve el layerize a su valor, pero el tiempo total del renderer no baja:
  hay un coste adicional sin localizar. Los documentos reales no lo muestran (pan 3,6 ms/frame en la página
  pesada de B). Pendiente de investigar con una traza completa, no con fases agregadas.
