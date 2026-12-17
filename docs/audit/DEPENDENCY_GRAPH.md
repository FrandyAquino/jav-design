# Grafo de implementación

Las flechas indican requisitos técnicos. La [secuencia de integración](PARALLEL_EXECUTION_PLAN.md) añade barreras para separar propietarios, limitar concurrencia y evitar medir varias ramas simultáneamente. Los nodos sin flecha entrante son independientes en este grafo.

```mermaid
flowchart LR
  S19["S19 · AI-005"]
  S04 --> S19
  S13 --> S19
  S01["S01 · STATE-001"]
  S02["S02 · RELIABILITY-001"]
  S03["S03 · UX-001"]
  S04["S04 · AI-003"]
  S05["S05 · AGENT-001"]
  S06["S06 · PERF-001"]
  S07["S07 · LIVE-001"]
  S08["S08 · UX-002"]
  S09["S09 · AI-001"]
  S10["S10 · SCAN-001"]
  S11["S11 · LIVE-002"]
  S12["S12 · AI-002"]
  S13["S13 · LIVE-003"]
  S14["S14 · AGENT-002"]
  S15["S15 · AI-004"]
  S16["S16 · CANVAS-001"]
  S17["S17 · CANVAS-002"]
  S18["S18 · SCAN-002"]
  S04 --> S07
  S04 --> S09
  S07 --> S10
  S01 --> S10
  S02 --> S11
  S08 --> S11
  S07 --> S11
  S04 --> S12
  S10 --> S13
  S11 --> S13
  S04 --> S13
  S01 --> S14
  S02 --> S14
  S11 --> S14
  S05 --> S15
  S04 --> S15
  S06 --> S16
  S03 --> S16
  S16 --> S17
  S13 --> S17
  S13 --> S18
  S16 --> S18
  S03 --> S18
```

|Sesión|Ficha|Requisito|Separar de|Contrato de salida|
|---|---|---|---|---|
|[S01](sessions/S01.md)|[STATE-001](issues/STATE-001.md)|Libre|SCAN-001, LIVE-003, AGENT-002|Drenaje y error agregado|
|[S02](sessions/S02.md)|[RELIABILITY-001](issues/RELIABILITY-001.md)|Libre|LIVE-002, AGENT-002|Estado legible y diagnóstico de recuperación|
|[S03](sessions/S03.md)|[UX-001](issues/UX-001.md)|Libre|CANVAS-001, SCAN-002|Zona libre alrededor de tiradores|
|[S04](sessions/S04.md)|[AI-003](issues/AI-003.md)|Libre|LIVE-001, AI-001, AI-002, LIVE-003, AI-004|Campos de referencia y reglas de reloj|
|[S05](sessions/S05.md)|[AGENT-001](issues/AGENT-001.md)|Libre|AI-004|Salida de proceso confirmada|
|[S06](sessions/S06.md)|[PERF-001](issues/PERF-001.md)|Libre|CANVAS-001|Montaje inicial condicionado|
|[S07](sessions/S07.md)|[LIVE-001](issues/LIVE-001.md)|AI-003|AI-003, SCAN-001, LIVE-002, LIVE-003|Identidad de sesión aditiva|
|[S08](sessions/S08.md)|[UX-002](issues/UX-002.md)|Libre|LIVE-002|Entregada distinta de aprobada|
|[S09](sessions/S09.md)|[AI-001](issues/AI-001.md)|AI-003|AI-003|Captura cancela e invalida por revisión|
|[S10](sessions/S10.md)|[SCAN-001](issues/SCAN-001.md)|LIVE-001, STATE-001|STATE-001, LIVE-001, LIVE-003|Comienzo y fin reales por llamada|
|[S11](sessions/S11.md)|[LIVE-002](issues/LIVE-002.md)|RELIABILITY-001, UX-002, LIVE-001|RELIABILITY-001, LIVE-001, UX-002, LIVE-003, AGENT-002|Ámbito de tarea más destino real|
|[S12](sessions/S12.md)|[AI-002](issues/AI-002.md)|AI-003|AI-003|Contexto acotado y ampliable|
|[S13](sessions/S13.md)|[LIVE-003](issues/LIVE-003.md)|SCAN-001, LIVE-002, AI-003|STATE-001, AI-003, LIVE-001, SCAN-001, LIVE-002, CANVAS-002, SCAN-002|Secuencia, replay y prueba de frame|
|[S14](sessions/S14.md)|[AGENT-002](issues/AGENT-002.md)|STATE-001, RELIABILITY-001, LIVE-002|STATE-001, RELIABILITY-001, LIVE-002|Barrera de revisión durable|
|[S15](sessions/S15.md)|[AI-004](issues/AI-004.md)|AGENT-001, AI-003|AI-003, AGENT-001|Proveedor efectivo de revisión|
|[S16](sessions/S16.md)|[CANVAS-001](issues/CANVAS-001.md)|PERF-001, UX-001|UX-001, PERF-001, CANVAS-002, SCAN-002|Montaje selectivo con paridad|
|[S17](sessions/S17.md)|[CANVAS-002](issues/CANVAS-002.md)|CANVAS-001, LIVE-003|LIVE-003, CANVAS-001|Atribución de lecturas|
|[S18](sessions/S18.md)|[SCAN-002](issues/SCAN-002.md)|LIVE-003, CANVAS-001, UX-001|UX-001, LIVE-003, CANVAS-001|Proyección de marcas persistente entre eventos|
|[S19](sessions/S19.md)|[AI-005](issues/AI-005.md)|AI-003, LIVE-003|STATE-001, SCAN-001, LIVE-003|MCP empaquetado y verificado para web|

## Escritura compartida en serie

- `src/server/storage/documents.ts` — S01 → S14
- `src/server/main.ts` — S01 → S10 → S13 → S19
- `tests/server/storage/documents.test.ts` — S01 → S14
- `src/server/agents/teamExecution.ts` — S02 → S11
- `src/server/agents/teamStorage.ts` — S02 → S14
- `src/server/agents/teamRuntime.ts` — S02 → S11
- `tests/server/agents/teamRuntime.test.ts` — S02 → S11 → S14
- `src/editor/services/sendDiagnostics.ts` — S04 → S13
- `src/server/agents/runner.ts` — S05 → S15
- `tests/server/agents/runner.test.ts` — S05 → S15
- `src/server/agents/presence.ts` — S07 → S10
- `src/core/editorProtocol.ts` — S07 → S13
- `src/editor/services/net.ts` — S07 → S13
- `src/editor/state/store.ts` — S07 → S13
- `tests/server/agents/presence.test.ts` — S07 → S10
- `tests/editor/services/net.test.ts` — S07 → S13
- `src/editor/features/teams/teamModel.ts` — S08 → S11
- `tests/editor/teamModel.test.ts` — S08 → S11

La interfaz de eventos se define en S04 y S07. S10 añade fases de herramienta en servidor y S11 proyecta el alcance de equipo sobre el esquema acordado. S13 conecta secuencia e historial y valida consumo antiguo. Un cambio incompatible invalida la base de los consumidores. El integrador resuelve contratos antes de repartir otra ola. Las sesiones de gráficos y overlays comparten geometría conceptual aun si editan archivos distintos. Integrar S17 antes de S18 y repetir el perfil combinado.
