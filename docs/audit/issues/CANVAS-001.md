# [CANVAS-001] La vista general monta miles de descendientes a la vez

## Classification
- Category · CANVAS
- Severity · High
- Priority · P1
- Confidence · Confirmed
- Estimated effort · XL
- Implementation risk · Alto

## Problem
Una raíz visible materializa sus hijos aun si casi todos quedan fuera del viewport. El ajuste inicial a zoom bajo amplifica el coste.

## User impact
Aperturas y regresos al encuadre general producen pausas largas.

## Evidence
src/editor/features/canvas/Canvas.tsx:151–159, NodeView.tsx:26–44, cullModel.ts:408–470 y subtreeContainment.ts:5–22. s50000.json, giant.json y mixed.json.

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../RENDERING_AUDIT.md).

## Reproduction
Abrir scale.mjs en 50k, comparar warm y work. Ejecutar benchmark-giant-frame.ts con árbol plano y secciones.

## Root cause
Montaje por raíz, mapa de todas las raíces y recursión DOM completa. La contención elegible evita parte de la pintura, conserva DOM.

## Proposed solution
Primero medir selección de raíces frente a montaje. Aplicar nivel de detalle reversible en zoom lejano para ramas fijas y seguras, con materialización selectiva antes de hit preciso, foco, captura y exportación. Conservar DOM canónico para auto layout complejo.

## Alternative approaches
Índice espacial solo si domina la consulta. Una superficie GPU exige recrear tipografía, edición, accesibilidad y exportación.

## Affected files
- `src/editor/features/canvas/Canvas.tsx`
- `src/editor/features/canvas/NodeView.tsx`
- `src/editor/features/canvas/useRootCulling.ts`
- `src/editor/features/canvas/cullModel.ts`
- `src/editor/features/canvas/subtreeContainment.ts`
- `src/editor/lib/canvasMount.ts`
- `tests/editor/features/canvas/cullModel.test.ts`

## Dependencies
PERF-001, UX-001. La base integrada de la ola 5 declarada por el orquestador.

## Parallel execution
Ola 6. AI-005 con mediciones en tiempos distintos. [Instrucciones de S16](../sessions/S16.md).

## Conflicts
UX-001, PERF-001, CANVAS-002, SCAN-002. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
En 50k, 20 repeticiones, reducir ≥40 % el máximo mediano de tarea de apertura y ≥50 % nodos montados en overview. Pan normal p95 ≤20 ms. Misma selección, clipping, scroll y píxeles exportados.

## Validation
scale.mjs, benchmark-giant-frame.ts contra dist anterior, qa-hit-zoom.ts, qa-virtualization.ts, fuentes tardías, rotación y exportación de hojas remotas. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Cajas inexactas, parpadeo o pérdida de texto editable.

## Rollback strategy
Desactivar nuevo nivel de detalle y conservar culling de raíces actual.
