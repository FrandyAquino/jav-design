# [RELIABILITY-001] Un mensaje guardado puede bloquear el arranque

## Classification
- Category · RELIABILITY
- Severity · High
- Priority · P0
- Confidence · Confirmed
- Estimated effort · M
- Implementation risk · Alto

## Problem
El equipo queda completed con una respuesta en blanco que su propio lector rechaza.

## User impact
Un registro impide abrir los demás equipos y puede impedir arrancar el servidor. No se demostró corrupción de archivos .jav.

## Evidence
src/server/agents/teamExecution.ts:57–69 answer, src/core/agents/team.ts:15,114–121, src/server/agents/teamStorage.ts:40–64,95–116 y src/server/main.ts:196–197. teams.jsonl tercera fila, messages[1].text.

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../RELIABILITY_AUDIT.md).

## Reproduction
Ejecutar teams.mjs con count=0. Un trabajador pide ayuda, el coordinador responde un espacio. Comparar settled con storage.load.

## Root cause
Los esquemas de entrada interna y restauración divergen. init espera todos los registros sin aislar errores.

## Proposed solution
Reutilizar el esquema normalizado antes de mutar. Validar la forma persistible y aislar un registro inválido conservando ruta, bytes e intención. Exponer diagnóstico recuperable y bloquear reejecución incierta.

## Alternative approaches
Abortar todo protege frente a estados ambiguos pero impide acceder a trabajos sanos. No descartar registros automáticamente.

## Affected files
- `src/server/agents/teamExecution.ts`
- `src/server/agents/teamStorage.ts`
- `src/server/agents/teamRuntime.ts`
- `src/core/agents/teamState.ts`
- `tests/server/agents/teamRuntime.test.ts`

## Dependencies
Ninguna. La base de auditoría 485ce76b con este paquete de documentación disponible.

## Parallel execution
Ola 1. STATE-001, UX-001. [Instrucciones de S02](../sessions/S02.md).

## Conflicts
LIVE-002, AGENT-002. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
Espacios en reply o decisions no se publican. Un registro inválido entre dos sanos deja arrancar y avisa. Cero relanzamientos y cero cambios al original. Medir validación por save con 20 equipos.

## Validation
teams.mjs, reinicio real en perfil temporal, intención pendiente, archivo ilegible, roundtrip de mensajes válidos y límites. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Ocultar un checkpoint incierto permitiría escribir encima.

## Rollback strategy
Desactivar recuperación parcial, guardar el registro en ubicación privada intacta y mantener validación de entrada.
