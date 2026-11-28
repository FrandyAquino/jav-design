# Fase 3 · Resultados parciales · 2026-11-28

Plan: [`2026-11-28-performance-plan.md`](2026-11-28-performance-plan.md). Mismo método que la línea base
(M5, Chrome 158 headless, producción). Máquina con otras sesiones activas: diferencias < 10 % son ruido.

## Cambios

### Servidor

- `createDocumentDelta` sigue comparando **todos** los nodos (no se fía de `ctx.changed`, que son ids para
  validar y no un registro completo de cambios), pero:
  - indexa cada documento una sola vez (`WeakMap` por identidad; el `before` de un delta fue el `after` del
    anterior);
  - descarta los nodos iguales con una comparación estricta barata y solo construye registros y ejecuta el
    `diff` de siempre para los distintos;
  - memoriza la última pareja: el punto de control de un encargo (`recordCommit`) reutiliza el delta que se
    publicó a los editores. Los consumidores no lo mutan.
- `tests/core/operations/documentDeltaParity.test.ts`: el delta es idéntico al algoritmo anterior en 120 lotes
  aleatorios (actualizar, borrar, insertar, duplicar, mover) y con claves `undefined` u orden de claves distinto.

### Editor

- Panel de página (sin selección): colores y tipografía con caché por nodo, `toHex` memoizado y resúmenes con
  `useDeferredValue`, fuera del frame del commit.
- Culling: `nodesById` y `rootIndex` se indexan por raíz con caché por identidad; la medida de raíces sin caja
  válida se hace en un hueco libre tras pintar (`requestIdleCallback`, 250 ms máx.) con lo último pintado. Una
  raíz sin caja válida sigue montada mientras tanto.

## Resultados

| Medida | Antes | Después |
|---|---|---|
| `createDocumentDelta`, carga mixta 15k (Node) | 30,0 ms | 7,5 ms |
| Tubería del servidor por lote, 15k, con punto de control de agente | 81,1 ms | 28,1 ms |
| Tubería del servidor por lote, 50k, con punto de control | 262,0 ms | 85,4 ms |
| Documento real B, página pesada: lote RPC (mediana) | 47–57 ms | 34–38 ms |
| Documento real B, página pesada: lotes con frames > 33 ms | 20/20 | 10–11/20 |
| Documento real B, página pesada: hilo principal por commit | 55,6–63,0 ms | 49–53 ms (incluye el trabajo diferido) |
| Fixture «pages»: lotes de color con frames > 33 ms | 19/20 | 0/20 |

## Pendiente de esta fase

- `applyDocumentDelta` en el cliente sigue siendo O(documento) (9–12 ms a 13–15k nodos, en el frame del
  commit). Hacerlo incremental exige índice y padres derivados por documento y reproducir de forma incremental
  la validación del grafo (duplicados, ciclos, alcanzabilidad). Riesgo medio; necesita su propia prueba
  diferencial.
- `isDeepStrictEqual` de no-op en `rpc.ts` (6 ms a 15k): se mantiene; cambiarlo afecta al contrato de no-op.
- `applyOps` (15 ms a 15k) es la fase 4.
- Presupuesto «commit ≤ 16 ms en cliente» aún sin cumplir.

## Verificación

`npm run typecheck` en verde; `npm test` 4.338/4.349 (las dos pruebas nuevas pasan; los mismos 11 fallos
previos de Chrome real). `ui-shots`: `design`, `design-empty-selection`, `frame-labels`, `s14-overview`,
`scroll-perf`, `s12-comments-pan`, `fx-capture-probe`, `inspector-fills`, `inspector-effects` sin errores de
JavaScript ni comprobaciones fallidas.
