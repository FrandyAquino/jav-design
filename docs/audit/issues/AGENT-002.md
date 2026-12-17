# [AGENT-002] La publicación seriada acumula espera de disco

## Classification
- Category · AGENT
- Severity · Medium
- Priority · P2
- Confidence · Strong evidence
- Estimated effort · M
- Implementation risk · Alto

## Problem
Las tareas solapadas pueden terminar antes del primer commit y tardar más en persistir que en preparar su salida sintética.

## User impact
El último resultado tarda en aparecer bajo concurrencia. Su peso con modelos reales se desconoce.

## Evidence
src/server/agents/teamWorker.ts:111–174, teamStorage.ts:27–31,95–116, src/server/storage/documents.ts:1519–1531. teams.jsonl, t6 terminó a 170,6 ms, último commit a 480,3 ms.

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../MULTI_AGENT_AUDIT.md).

## Reproduction
Repetir teams.mjs, medir cada espera de candado, hash, sincronización y flush con uno y cinco trabajadores. Añadir otro documento pendiente.

## Root cause
Se serializan intención, commit, flush global y guardado, incluidos hashes completos y fsync. Parte protege recuperación. El tiempo individual de cada barrera requiere medición.

## Proposed solution
Instrumentar colas. Si domina flush ajeno, usar barrera por documento y revisión. Preparar datos independientes fuera del candado, revalidar dentro y mantener durabilidad de intención antes y checkpoint después.

## Alternative approaches
Mantener serialización íntegra si las mediciones no justifican riesgo. Nunca paralelizar escrituras conflictivas.

## Affected files
- `src/server/agents/teamWorker.ts`
- `src/server/agents/teamStorage.ts`
- `src/server/storage/documents.ts`
- `tests/server/agents/teamRuntime.test.ts`
- `tests/server/storage/documents.test.ts`

## Dependencies
STATE-001, RELIABILITY-001, LIVE-002. La base integrada de la ola 4 declarada por el orquestador.

## Parallel execution
Ola 5. LIVE-003, AI-004. [Instrucciones de S14](../sessions/S14.md).

## Conflicts
STATE-001, RELIABILITY-001, LIVE-002. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
30 ciclos. Reducir ≥20 % mediana último resultado a última revisión durable o entregar medición y conservar camino actual. Cero doble aplicación al fallar cada barrera. Mantener orden por documento.

## Validation
teams.mjs, flush.mjs, benchmark-persistence.ts, pruebas de recuperación en cada frontera y conflictos humanos. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Confirmar antes de disco o perder información de reversión.

## Rollback strategy
Mantener ruta de flush global seleccionable y formato compatible.
