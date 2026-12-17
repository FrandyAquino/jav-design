# [PERF-001] Inicio monta el lienzo detrás de la galería

## Classification
- Category · PERF
- Severity · High
- Priority · P1
- Confidence · Confirmed
- Estimated effort · L
- Implementation risk · Alto

## Problem
Al abrir Inicio con un proyecto grande ya activo el editor completo permanece montado e inerte.

## User impact
Trabajo de React, DOM y memoria antes de elegir proyecto, incluso si se va a abrir otro.

## Evidence
src/editor/app/App.tsx:62–64,131–147,201–205 y src/editor/main.tsx:13–19. live.json home.inert=13335 con una miniatura.

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../PERFORMANCE_BASELINE.md).

## Reproduction
Ejecutar live.mjs. Abrir / con b activo, contar elementos de mundo bajo inert, abrir a y volver a b.

## Root cause
inert bloquea interacción, no montaje. La conexión y la vista pesada se inicializan independientemente de Inicio.

## Proposed solution
Diferir el primer montaje pesado hasta identidad confirmada. Conservar store, suscripción, apertura IDE, guardas de historial y borradores tras volver desde edición. Declarar disponibilidad real del puente de captura.

## Alternative approaches
Ocultar con CSS conserva coste JS. Desmontar al regresar amenaza borradores y scroll.

## Affected files
- `src/editor/app/App.tsx`
- `src/editor/main.tsx`
- `src/editor/features/home/Home.tsx`
- `scripts/check-workspace-home.ts`
- `tests/editor/app/homeMount.test.ts`

## Dependencies
Ninguna. La base integrada de la ola 1 declarada por el orquestador.

## Parallel execution
Ola 2. AI-003, AGENT-001. [Instrucciones de S06](../sessions/S06.md).

## Conflicts
CANVAS-001. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
Inicio frío con b monta cero NodeView antes de entrar. Probar 20 pares con red local, medir tiempo desde respuesta HTML a Inicio usable, reducir ≥20 % CPU previa sin empeorar p95 combinado hasta editar >10 %.

## Validation
live.mjs, check-workspace-home.ts, apertura de archivo explícito, capturas MCP mientras Inicio y retorno sin perder borrador. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Puente declara editor listo sin mundo o rompe precarga e historial.

## Rollback strategy
Bandera local para restaurar montaje temprano sin migración.
