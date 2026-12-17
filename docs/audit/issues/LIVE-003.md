# [LIVE-003] Las ráfagas y la reconexión borran el contexto de trabajo

## Classification
- Category · LIVE
- Severity · High
- Priority · P1
- Confidence · Confirmed
- Estimated effort · L
- Implementation risk · Alto

## Problem
La última presencia sustituye a las anteriores y al reconectar faltan lecturas ordinarias. El listado de actividad recupera cambios persistentes.

## User impact
Se pierde la explicación de qué ocurrió cuando se miraba otra página o se perdió conexión.

## Evidence
src/editor/services/net.ts:1311–1317,1576–1585, src/server/main.ts:443–449, src/editor/features/agent/ActivityList.tsx:9–29. live.json 25 mensajes, tres estados DOM con destino en la ráfaga, cero marcas tras reconectar.

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../LIVE_PRESENCE_AUDIT.md).

## Reproduction
Ejecutar live.mjs. Observar eventos WS, mutaciones del overlay y cambio de texto en el intervalo desconectado.

## Root cause
Señal efímera sin historial secuenciado de acciones. Un snapshot del documento no reconstruye una lectura.

## Proposed solution
Añadir registro circular privado y efímero de metadatos por sesión, secuencia, fase, revisión y participante. Conectar AI-003 con publicación y recepción. Reponer solo estado vigente, indicar hueco y agrupar eventos para pantalla. Mostrar timeline navegable sin cambiar selección automáticamente.

## Alternative approaches
Conservar solo última acción limita memoria pero deja ráfagas sin explicación. No reproducir animaciones caducadas.

## Affected files
- `src/core/editorProtocol.ts`
- `src/server/main.ts`
- `src/server/editor/hub.ts`
- `src/editor/services/net.ts`
- `src/editor/state/store.ts`
- `src/editor/features/agent/ActivityList.tsx`
- `src/editor/services/sendDiagnostics.ts`
- `tests/editor/services/net.test.ts`
- `tests/server/editor/hub.test.ts`

## Dependencies
SCAN-001, LIVE-002, AI-003. La base integrada de la ola 4 declarada por el orquestador.

## Parallel execution
Ola 5. AGENT-002, AI-004. [Instrucciones de S13](../sessions/S13.md).

## Conflicts
AI-005 se integra después. STATE-001, AI-003, LIVE-001, SCAN-001, LIVE-002, CANVAS-002, SCAN-002. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
Recibir 25 eventos únicos o resumen con cuenta exacta, máximo 200 recientes y 1 MiB por sesión. Reconectar sin duplicar commits, sin cruzar documentos, sin resucitar lecturas terminadas. Un máximo de una actualización visual por frame, p95 <100 ms.

## Validation
live.mjs, reconexión a mitad de lote, eventos tardíos y duplicados, cliente antiguo, prueba de privacidad y de cola lenta. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Fugas de contexto o duplicación tras reinicio.

## Rollback strategy
Deshabilitar extensión por versión y descartar buffer al desconectar.
