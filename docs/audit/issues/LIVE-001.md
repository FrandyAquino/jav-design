# [LIVE-001] Dos sesiones externas comparten una sola marca

## Classification
- Category · LIVE
- Severity · High
- Priority · P1
- Confidence · Confirmed
- Estimated effort · M
- Implementation risk · Alto

## Problem
Procesos MCP sin nombre usan Jav Agent y la última acción gana.

## User impact
Dos diseñadores externos parecen una sola persona que salta entre frames.

## Evidence
src/server/mcp.ts:48,113–119, src/server/agents/presence.ts:106–129 y src/editor/services/net.ts:1311–1317. live.json reproduce reemplazo con firma única. Dos procesos se verificaron por lectura.

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../LIVE_PRESENCE_AUDIT.md).

## Reproduction
Arrancar dos clientes de prueba sin JAV_AGENT_NAME, mismo documento, getNodes en frames distintos antes de 8 s. Comparar con dos nombres únicos.

## Root cause
La clave es la etiqueta de hasta 60 caracteres. Identidad visual y firma se confunden.

## Proposed solution
Asignar sesión opaca al proceso MCP y clave separada de la autorización. El servidor debe acotar sesiones, no confiar en metadatos para permisos y tolerar clientes antiguos. Definir tipo común de evento para sucesores.

## Alternative approaches
Configurar nombres únicos manualmente sirve si hay procesos distintos. Un MCP multiplexado requiere soporte del host.

## Affected files
- `src/server/mcp.ts`
- `src/server/agents/presence.ts`
- `src/core/editorProtocol.ts`
- `src/editor/services/net.ts`
- `src/editor/state/store.ts`
- `tests/server/agents/presence.test.ts`
- `tests/editor/services/net.test.ts`

## Dependencies
AI-003. La base integrada de la ola 2 declarada por el orquestador.

## Parallel execution
Ola 3. UX-002, AI-001. [Instrucciones de S07](../sessions/S07.md).

## Conflicts
AI-003, SCAN-001, LIVE-002, LIVE-003. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
Dos clientes con igual nombre o prefijo producen dos marcas y vencimientos independientes. Cero cambios de privilegio, máximo explícito de entradas y p95 recepción a DOM <100 ms.

## Validation
Prueba de dos sesiones, etiquetas largas, firmas de equipo, mensajes antiguos y desconexión. Ejecutar live.mjs. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Afectar control de zonas, seguir agente o compatibilidad del WS.

## Rollback strategy
Consumir etiqueta antigua si falta clave y poder suspender la emisión extendida.
