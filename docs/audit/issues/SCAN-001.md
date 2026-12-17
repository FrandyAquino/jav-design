# [SCAN-001] Las lecturas se anuncian al terminar y algunas carecen de destino

## Classification
- Category · SCAN
- Severity · High
- Priority · P1
- Confidence · Confirmed
- Estimated effort · M
- Implementation risk · Alto

## Problem
Incluso una búsqueda válida emite cero frames. Las capturas solo avisan al devolver la imagen y un fallo no genera fin identificable.

## User impact
La persona no sabe si el agente está leyendo, terminó o falló.

## Evidence
src/server/http/router.ts:65–70, src/server/main.ts:377,426, src/server/api/rpc.ts:864–879, src/server/agents/presence.ts:31–35,106–131. live.json 5 aciertos y cero marcas. capture.json 291–361 ms.

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../FRAME_SCANNING_AUDIT.md).

## Reproduction
Ejecutar live.mjs y capture.mjs. Buscar Tarjeta y comparar getNodes con ids, captura por id y una solicitud cancelada.

## Root cause
onRpc ocurre tras await handler. El reportero ignora results y nodes y deduce duración por TTL.

## Proposed solution
Anunciar inicio después de autorizar y resolver destino en operaciones admitidas. Usar id de llamada, final explícito, error o aborto y TTL solo como respaldo. Resolver coincidencias por página con índice de snapshot y límites 40/12. Sin resultado, indicar solo búsqueda.

## Alternative approaches
Mostrar solo última lectura es económico si está rotulada como pasada. No atribuir resultados antes de conocerlos.

## Affected files
- `src/server/agents/presence.ts`
- `src/server/http/router.ts`
- `src/server/main.ts`
- `src/server/api/rpc.ts`
- `tests/server/agents/presence.test.ts`
- `tests/server/http/presence.test.ts`

## Dependencies
LIVE-001, STATE-001. La base integrada de la ola 3 declarada por el orquestador.

## Parallel execution
Ola 4. LIVE-002, AI-002. [Instrucciones de S10](../sessions/S10.md).

## Conflicts
AI-005 se integra después. STATE-001, LIVE-001, LIVE-003. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
p95 inicio a recepción <70 ms en 30 capturas. Exactamente un final por id autorizado, sin filtrar datos de lecturas rechazadas. Cinco aciertos locales marcan cinco raíces. Ninguna marca inventada al fallar.

## Validation
live.mjs, capture.mjs, qa-agent-scan.ts, búsquedas vacías, multipágina, ocultas, instancias, más de 12 y cambio de documento. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Publicar antes de autorización o seguir pintando tras un error.

## Rollback strategy
Negociar soporte y volver al mensaje final anterior por cliente.
