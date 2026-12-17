# [STATE-001] Un error al cerrar deja otros documentos sin guardar

## Classification
- Category · STATE
- Severity · High
- Priority · P0
- Confidence · Confirmed
- Estimated effort · M
- Implementation risk · Alto

## Problem
Si falla A, B puede quedar solo en memoria aunque su archivo admita escritura.

## User impact
Pérdida de la última edición de B al salir. La frecuencia real de esta combinación se desconoce.

## Evidence
src/server/storage/documents.ts:842–853,885–897,1519–1531 scheduleSave, write y flush. src/server/main.ts:507–512 shutdown. flush.jsonl compara [true,true] con [false,false].

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../STATE_MANAGEMENT_AUDIT.md).

## Reproduction
Ejecutar flush.mjs. Crear A y B, editar ambos y hacer fallar publishDoc solo en A. Llamar flush antes de 250 ms y releer ambos tras 350 ms.

## Root cause
flush cancela todos los timers y un await rechazado abandona el recorrido. El cierre sale al primer error de las dos ramas.

## Proposed solution
Drenar pendientes por documento, esperar escrituras en curso y stateWrite, agregar fallos por id. Esperar también agents.save. Conservar dirty y protección de versión externa.

## Alternative approaches
Serie tolerante a fallos limita presión de disco. Concurrencia limitada exige preservar el orden por id.

## Affected files
- `src/server/storage/documents.ts`
- `src/server/main.ts`
- `tests/server/storage/documents.test.ts`

## Dependencies
Ninguna. La base de auditoría 485ce76b con este paquete de documentación disponible.

## Parallel execution
Ola 1. RELIABILITY-001, UX-001. [Instrucciones de S01](../sessions/S01.md).

## Conflicts
AI-005 se integra después. SCAN-001, LIVE-003, AGENT-002. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
B recupera su última versión en 30 de 30 inyecciones. A externa intacta. Error tras drenar ambas ramas. Cierre sano sale 0 y p95 sin fallos no empeora más del 10 %.

## Validation
flush.mjs, añadir cierre de proceso con dos fallos en distinto orden, eliminación simultánea y escritura ya iniciada. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Escribir tras borrar o aplazar el cierre indefinidamente.

## Rollback strategy
Revertir solo el planificador de cierre. Mantener archivos pendientes y recuperar copias sin sobrescribir el original.
