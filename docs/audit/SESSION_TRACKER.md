# Control de sesiones

Solo el orquestador cambia esta tabla. READY significa preparada para una futura orden de implementación. Ninguna sesión se ha iniciado. Ramas propuestas. Las dependencias técnicas se suman a la barrera de integración de la ola anterior.

| ID | Issue | Priority | Status | Wave | Branch | Dependencies | Validation |
|---|---|---|---|---:|---|---|---|
| [S01](sessions/S01.md) | [STATE-001](issues/STATE-001.md) | P0 | READY | 1 | `audit/s01-state-001` | Ninguna | Pendiente · [criterios](issues/STATE-001.md#acceptance-criteria) |
| [S02](sessions/S02.md) | [RELIABILITY-001](issues/RELIABILITY-001.md) | P0 | READY | 1 | `audit/s02-reliability-001` | Ninguna | Pendiente · [criterios](issues/RELIABILITY-001.md#acceptance-criteria) |
| [S03](sessions/S03.md) | [UX-001](issues/UX-001.md) | P1 | READY | 1 | `audit/s03-ux-001` | Ninguna | Pendiente · [criterios](issues/UX-001.md#acceptance-criteria) |
| [S04](sessions/S04.md) | [AI-003](issues/AI-003.md) | P1 | BLOCKED | 2 | `audit/s04-ai-003` | Ninguna | Pendiente · [criterios](issues/AI-003.md#acceptance-criteria) |
| [S05](sessions/S05.md) | [AGENT-001](issues/AGENT-001.md) | P1 | BLOCKED | 2 | `audit/s05-agent-001` | Ninguna | Pendiente · [criterios](issues/AGENT-001.md#acceptance-criteria) |
| [S06](sessions/S06.md) | [PERF-001](issues/PERF-001.md) | P1 | BLOCKED | 2 | `audit/s06-perf-001` | Ninguna | Pendiente · [criterios](issues/PERF-001.md#acceptance-criteria) |
| [S07](sessions/S07.md) | [LIVE-001](issues/LIVE-001.md) | P1 | BLOCKED | 3 | `audit/s07-live-001` | AI-003 | Pendiente · [criterios](issues/LIVE-001.md#acceptance-criteria) |
| [S08](sessions/S08.md) | [UX-002](issues/UX-002.md) | P1 | BLOCKED | 3 | `audit/s08-ux-002` | Ninguna | Pendiente · [criterios](issues/UX-002.md#acceptance-criteria) |
| [S09](sessions/S09.md) | [AI-001](issues/AI-001.md) | P1 | BLOCKED | 3 | `audit/s09-ai-001` | AI-003 | Pendiente · [criterios](issues/AI-001.md#acceptance-criteria) |
| [S10](sessions/S10.md) | [SCAN-001](issues/SCAN-001.md) | P1 | BLOCKED | 4 | `audit/s10-scan-001` | LIVE-001, STATE-001 | Pendiente · [criterios](issues/SCAN-001.md#acceptance-criteria) |
| [S11](sessions/S11.md) | [LIVE-002](issues/LIVE-002.md) | P1 | BLOCKED | 4 | `audit/s11-live-002` | RELIABILITY-001, UX-002, LIVE-001 | Pendiente · [criterios](issues/LIVE-002.md#acceptance-criteria) |
| [S12](sessions/S12.md) | [AI-002](issues/AI-002.md) | P2 | BLOCKED | 4 | `audit/s12-ai-002` | AI-003 | Pendiente · [criterios](issues/AI-002.md#acceptance-criteria) |
| [S13](sessions/S13.md) | [LIVE-003](issues/LIVE-003.md) | P1 | BLOCKED | 5 | `audit/s13-live-003` | SCAN-001, LIVE-002, AI-003 | Pendiente · [criterios](issues/LIVE-003.md#acceptance-criteria) |
| [S14](sessions/S14.md) | [AGENT-002](issues/AGENT-002.md) | P2 | BLOCKED | 5 | `audit/s14-agent-002` | STATE-001, RELIABILITY-001, LIVE-002 | Pendiente · [criterios](issues/AGENT-002.md#acceptance-criteria) |
| [S15](sessions/S15.md) | [AI-004](issues/AI-004.md) | P1 | BLOCKED | 5 | `audit/s15-ai-004` | AGENT-001, AI-003 | Pendiente · [criterios](issues/AI-004.md#acceptance-criteria) |
| [S16](sessions/S16.md) | [CANVAS-001](issues/CANVAS-001.md) | P1 | BLOCKED | 6 | `audit/s16-canvas-001` | PERF-001, UX-001 | Pendiente · [criterios](issues/CANVAS-001.md#acceptance-criteria) |
| [S17](sessions/S17.md) | [CANVAS-002](issues/CANVAS-002.md) | P2 | BLOCKED | 7 | `audit/s17-canvas-002` | CANVAS-001, LIVE-003 | Pendiente · [criterios](issues/CANVAS-002.md#acceptance-criteria) |
| [S18](sessions/S18.md) | [SCAN-002](issues/SCAN-002.md) | P1 | BLOCKED | 7 | `audit/s18-scan-002` | LIVE-003, CANVAS-001, UX-001 | Pendiente · [criterios](issues/SCAN-002.md#acceptance-criteria) |
| [S19](sessions/S19.md) | [AI-005](issues/AI-005.md) | P1 | BLOCKED | 6 | `audit/s19-ai-005` | AI-003, LIVE-003 | Pendiente · [criterios](issues/AI-005.md#acceptance-criteria) |

Estados permitidos — BACKLOG, READY, IN_PROGRESS, BLOCKED, IN_REVIEW, VERIFIED, MERGED, REOPENED. El orquestador registra SHA, resultado de pruebas, ubicación de evidencia y revisor en Validation. Ante regresión, REOPENED y bloqueo de sucesores.
