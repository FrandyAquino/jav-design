# [AGENT-001] Detener un CLI no garantiza que termine

## Classification
- Category · AGENT
- Severity · High
- Priority · P1
- Confidence · Confirmed
- Estimated effort · M
- Implementation risk · Alto

## Problem
Un proceso POSIX que no atiende SIGTERM sigue ocupado después de la orden.

## User impact
El usuario puede perder capacidad para continuar y ver un turno bloqueado.

## Evidence
src/server/agents/runner.ts:655–685,892–923, src/server/agents/process.ts:210–231 y teamExecution.ts:145–169. cancel.jsonl muestra 2,3 vs 7196,6 ms.

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../MULTI_AGENT_AUDIT.md).

## Reproduction
Ejecutar cancel.mjs solo en HOME desechable. Segundo proceso ignora TERM y termina por su propio temporizador a los 7,2 s.

## Root cause
Se envía TERM sin plazo de escalamiento del turno individual. El límite de espera del equipo no garantiza fin del proceso.

## Proposed solution
Ligarlo a la instancia exacta del hijo, ofrecer gracia y confirmación de salida, escalamiento acotado solo al grupo propio vigente. Limpiar timers y listeners y distinguir resultado incierto. Añadir política de inactividad configurable.

## Alternative approaches
Avisar y permitir reintento manual reduce riesgo de matar trabajo legítimo pero deja recursos ocupados.

## Affected files
- `src/server/agents/runner.ts`
- `src/server/agents/process.ts`
- `tests/server/agents/process.test.ts`
- `tests/server/agents/runner.test.ts`

## Dependencies
Ninguna. La base integrada de la ola 1 declarada por el orquestador.

## Parallel execution
Ola 2. AI-003, PERF-001. [Instrucciones de S05](../sessions/S05.md).

## Conflicts
AI-004. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
CLI cooperativo sale sin fuerza. Stub resistente deja de figurar ocupado en ≤5 s o informa explícitamente fallo de parada. Cero señales tardías a otro turno o PID reutilizado. API mantiene abort.

## Validation
cancel.mjs y pruebas con hijos propios, cola, interrupción, salida simultánea, Windows simulado y apagado. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Perder salida final o señalar otro grupo por reutilización de PID.

## Rollback strategy
Deshabilitar escalamiento y conservar aviso de parada no confirmada.
