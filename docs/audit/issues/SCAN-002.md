# [SCAN-002] El overlay se desmonta entre lecturas y tapa contenido

## Classification
- Category · SCAN
- Severity · Medium
- Priority · P1
- Confidence · Confirmed
- Estimated effort · M
- Implementation risk · Medio

## Problem
Se vacían marcas antes de recalcularlas. La etiqueta pisa el título del frame y la onda se reinicia con cambios.

## User impact
El usuario ve un sombreado persistente o intermitente que dificulta inspeccionar el diseño.

## Evidence
src/editor/features/teams/TeamPresenceOverlay.tsx:16–72,76–129, src/editor/lib/canvasMount.ts:78–108 y src/editor/features/canvas/Overlay.tsx:124–128,189–190. live.json, reading.png y multi.png.

Fuentes relativas a 485ce76b. [Datos](../evidence/) y [método](../benchmarks/README.md). [Informe del área](../FRAME_SCANNING_AUDIT.md).

## Reproduction
Alternar una y cinco lecturas con live.mjs. Observar estados vacíos intermedios, luego repetir con movimiento reducido y cinco escrituras.

## Root cause
Se limpia marks, se materializa id por id y se registra otro observador. La insignia usa la esquina interior y toma el primer color del conjunto.

## Proposed solution
Conservar marcas por clave estable, calcular diferencias y materializar por lote. Usar borde fino, etiquetas externas con colisiones resueltas y destello agregado por raíz. Respetar reducción de movimiento y caducidad real. Registrar error recuperable si no hay geometría.

## Alternative approaches
Solo contorno estático reduce ruido pero necesita texto accesible de estado.

## Affected files
- `src/editor/features/teams/TeamPresenceOverlay.tsx`
- `src/editor/features/teams/presenceGeometry.ts`
- `src/editor/features/canvas/Overlay.tsx`
- `scripts/qa-agent-scan.ts`
- `tests/editor/features/teams/presenceGeometry.test.ts`

## Dependencies
LIVE-003, CANVAS-001, UX-001. La base integrada de la ola 6 declarada por el orquestador.

## Parallel execution
Ola 7. CANVAS-002. [Instrucciones de S18](../sessions/S18.md).

## Conflicts
UX-001, LIVE-003, CANVAS-001. Reservar también los archivos anteriores frente a cambios externos.

## Acceptance criteria
Cero vacíos entre lecturas que conservan f0. Ninguna etiqueta sobre el primer texto en la escena de referencia. p95 WS a DOM ≤40 ms en 1–5 frames y <100 ms en 12. Sin animación en reduce ni marcas en exportaciones.

## Validation
live.mjs, qa-agent-scan.ts actualizado a comportamiento, comparar DPR 1/2, viewport pequeño, rotación, scroll y desconexión. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real.

## Regression risks
Retener marcas obsoletas o invalidar todo el mundo por frame.

## Rollback strategy
Conmutar al borde estático sin onda usando la misma fuente de eventos.
