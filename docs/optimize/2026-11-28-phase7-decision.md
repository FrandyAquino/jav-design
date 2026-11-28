# Fase 7 · Rust/WASM puntual · decisión · 2026-11-28

Plan: [`2026-11-28-performance-plan.md`](2026-11-28-performance-plan.md). La fase era opcional: solo donde un perfil
muestre cómputo puro dominante y los datos puedan quedarse en la memoria del módulo.

## Evidencia de esta ronda

- Pan y zoom: el JS es el 4–8 % del frame; el resto es estilo, paint y layerize de Blink (fase 0).
- Commit en el cliente: el coste era recorrer el documento entero (resúmenes del panel de página, índices de
  culling, medidas, `applyDocumentDelta`). Al hacerlo incremental en TypeScript, la página pesada real pasó de
  20/20 a 0/20 lotes con frames perdidos (fases 1 y 3).
- Servidor: `createDocumentDelta` bajó de 30 a 7,5 ms y `applyOps` (13,6 ms) es algoritmia O(documento) — clon y
  recorridos completos — que un lenguaje más rápido solo dividiría por una constante, y cruzar a WASM obligaría a
  serializar el documento en cada llamada (fase 4).
- Ninguna medición señala booleanas de trayectos, vectorización, recompresión de imágenes ni parseo de `.fig` como
  causa de la lentitud percibida.

## Decisión

No se introduce Rust/WASM. Reabrir por módulo solo con un perfil que lo justifique (p. ej. booleanas con miles de
puntos en `operations/boolean.ts`, vectorización de imágenes grandes en `assets/trace.ts`, importación de `.fig`
de cientos de MB), con benchmark previo, carga diferida fuera del bundle inicial, salida idéntica a la versión TS
en pruebas diferenciales y empaquetado comprobado en escritorio, CLI y VSIX.
