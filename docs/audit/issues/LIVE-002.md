# [LIVE-002] Los trabajadores se agrupan en el mismo marco durante todo el turno

## Classification
- Category · LIVE
- Severity · High
- Priority · P1
- Confidence · Confirmed
- Estimated effort · L
- Implementation risk · Alto

## Problem
Los eventos de equipo apuntan al padre incluso cuando existen varias tareas en secciones distintas. Cada turno empieza como lectura.

## User impact
Falta localización precisa y se puede interpretar razonamiento como escaneo.

## Evidence
src/server/agents/teamRuntime.ts:110–128, teamExecution.ts:103–110, src/editor/features/teams/teamModel.ts:11–27, src/editor/features/canvas/AgentPresence.tsx:107–135. teams.jsonl segunda traza.

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../LIVE_PRESENCE_AUDIT.md).

## Reproduction
Ejecutar teams.mjs con cinco tareas, inspeccionar targets durante el solapamiento y comparar con los ids de las tareas.

## Root cause
Se filtran las firmas de equipo del canal normal y se sustituyen por state.target. El turno no lleva herramienta u objeto actual.

## Proposed solution
Proyectar identidad y ámbito asignado, separados del objeto realmente leído o confirmado. Mantener objetivo global como reserva etiquetada. Usar señales reales de herramienta, último commit y espera, nunca inventar puntero. Integrar follow por participante con interrupción manual.

## Alternative approaches
Pines de sección sin puntero evitan fingir coordenadas. Usar solo el padre si no se conoce la sección.

## Affected files
- `src/server/agents/teamRuntime.ts`
- `src/server/agents/teamExecution.ts`
- `src/core/agents/team.ts`
- `src/editor/features/teams/teamModel.ts`
- `src/editor/features/canvas/AgentPresence.tsx`
- `tests/editor/teamModel.test.ts`
- `tests/server/agents/teamRuntime.test.ts`

## Dependencies
RELIABILITY-001, UX-002, LIVE-001. La base integrada de la ola 3 declarada por el orquestador.

## Parallel execution
Ola 4. SCAN-001, AI-002. [Instrucciones de S11](../sessions/S11.md).

## Conflicts
RELIABILITY-001, LIVE-001, UX-002, LIVE-003, AGENT-002. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
Cinco tareas asignadas a a–e tienen identidad y ámbito propios, ninguna animación de lectura por solo pensar. Comprobar espera, cancelación, reasignación y salto manual sin rebote. p95 evento a marca <100 ms.

## Validation
teams.mjs con barrera, dos páginas, filtro de hilos, reintento, destino eliminado y control visual con cinco participantes. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Doble presencia, confundir permiso con indicación, seguimiento que roba cámara.

## Rollback strategy
Desactivar detalle y volver al padre con nombre y fase sin modificar permisos.
