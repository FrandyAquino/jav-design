# [CANVAS-002] La lectura de geometría compite con las ediciones y la selección amplia

## Classification
- Category · CANVAS
- Severity · Medium
- Priority · P2
- Confidence · Strong evidence
- Estimated effort · M
- Implementation risk · Medio

## Problem
El muestreo de cambios de texto encuentra tiempo significativo en getBoundingClientRect. El lazo y varios observadores consultan cajas de forma independiente.

## User impact
En documentos densos se reduce el margen para pintar mientras llegan cambios. El reparto exacto por consumidor sigue abierto.

## Evidence
gestures.json commit-text.hot registra 68,7 ms acumulados. selection.json marquee consume 499 ms de tareas durante el gesto. src/editor/features/canvas/observeCanvas.ts:7–66, canvasPointerMove.ts:135–139, useRootCulling.ts:189–230.

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../RENDERING_AUDIT.md).

## Reproduction
Perfilar commit-text y marquee. Contar lecturas por caller fuera de la corrida de latencia y verificar cuántas comparten elemento, frame y geometría.

## Root cause
Hay varias rutas de medida y React flushSync tras invalidaciones. La muestra no prueba reflow forzado en cada lectura.

## Proposed solution
Añadir atribución temporal al banco. Solo si se demuestra duplicidad, agrupar lecturas por frame, mundo y revisión de geometría, manteniendo barreras de escritura, scroll y fuentes.

## Alternative approaches
Dejar lecturas exactas en interacciones críticas si agruparlas tiene coste mayor o resultados obsoletos.

## Affected files
- `src/editor/features/canvas/observeCanvas.ts`
- `src/editor/features/canvas/canvasPointerMove.ts`
- `src/editor/features/canvas/cullMeasure.ts`
- `scripts/benchmark-interactions.ts`
- `scripts/benchmark-multi-selection.ts`
- `tests/editor/features/canvas/canvas-perf.test.ts`

## Dependencies
CANVAS-001, LIVE-003. La base integrada de la ola 6 declarada por el orquestador.

## Parallel execution
Ola 7. SCAN-002. [Instrucciones de S17](../sessions/S17.md).

## Conflicts
LIVE-003, CANVAS-001. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
Atribuir ≥90 % de lecturas. Si hay duplicidad reducir ≥25 % lecturas y ≥10 % CPU con 20 pares o entregar solo evidencia. Sin desfase de cajas >1 px ni regresión p95 >5 %.

## Validation
benchmark-interactions.ts --profile commit-text, benchmark-multi-selection.ts, rotación, scroll anidado, cambio de fuente y arrastre concurrente. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Reutilizar una caja después de escribir produce selección incorrecta.

## Rollback strategy
Retirar caché y conservar medición instrumentada fuera del producto.
