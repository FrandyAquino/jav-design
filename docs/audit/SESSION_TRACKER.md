# Control de sesiones

Solo el orquestador cambia esta tabla. La ola 6 se integró en `main` sobre `9ef09633` con las cinco olas locales anteriores. La medición pendiente de S03 permanece separada. Las ramas de sesiones delegadas son las asignadas por T3. Las siguientes olas requieren autorización independiente y su base integrada.

| ID | Issue | Priority | Status | Wave | Branch | Dependencies | Validation |
|---|---|---|---|---:|---|---|---|
| [S01](sessions/S01.md) | [STATE-001](issues/STATE-001.md) | P0 | VERIFIED | 1 | `t3/fix-document-storage-flush` | Ninguna | [30/30 conflictos y cierre independiente](WAVE_1_RESULTS.md#s01--guardado) |
| [S02](sessions/S02.md) | [RELIABILITY-001](issues/RELIABILITY-001.md) | P0 | VERIFIED | 1 | `t3/team-runtime-reliability` | Ninguna | [Dos reinicios sin relanzar, original intacto](WAVE_1_RESULTS.md#s02--equipos) |
| [S03](sessions/S03.md) | [UX-001](issues/UX-001.md) | P1 | IN_REVIEW | 1 | `t3/stabilize-canvas-map-gestures` | Ninguna | [57/57 controles funcionales, p95 pendiente](WAVE_1_RESULTS.md#s03--interacción) |
| [S04](sessions/S04.md) | [AI-003](issues/AI-003.md) | P1 | VERIFIED | 2 | `t3/add-ai-diagnostic-telemetry` | Ninguna | [Contrato y acumuladores locales](WAVE_2_RESULTS.md#s04--diagnóstico-local) · transporte pendiente de LIVE-003 |
| [S05](sessions/S05.md) | [AGENT-001](issues/AGENT-001.md) | P1 | VERIFIED | 2 | `t3/agent-process-shutdown` | Ninguna | [CLI resistente y apagado](WAVE_2_RESULTS.md#s05--cancelación) · POSIX real y Windows simulado |
| [S06](sessions/S06.md) | [PERF-001](issues/PERF-001.md) | P1 | IN_REVIEW | 2 | `main` · integrador | Ninguna | [Cero nodos en Inicio frío](WAVE_2_RESULTS.md#s06--inicio) · pendiente latencia y paridad visual |
| [S07](sessions/S07.md) | [LIVE-001](issues/LIVE-001.md) | P1 | IN_REVIEW | 3 | `t3/s07-live-001-presence-identity` | AI-003 | [Dos procesos MCP](WAVE_3_RESULTS.md#s07) · pintura pendiente |
| [S08](sessions/S08.md) | [UX-002](issues/UX-002.md) | P1 | IN_REVIEW | 3 | `t3/team-status-ux` | Ninguna | [Cinco entregas y aprobación](WAVE_3_RESULTS.md#s08) · accesibilidad y latencia pendientes |
| [S09](sessions/S09.md) | [AI-001](issues/AI-001.md) | P1 | IN_REVIEW | 3 | `main` · integrador | AI-003 | [30 pares sintéticos](WAVE_3_RESULTS.md#s09) · píxeles y latencia pendientes |
| [S10](sessions/S10.md) | [SCAN-001](issues/SCAN-001.md) | P1 | IN_REVIEW | 4 | `main` · integración local | LIVE-001, STATE-001 | [Inicio y cierre por llamada · pendiente pintura](WAVE_4_RESULTS.md#s10) |
| [S11](sessions/S11.md) | [LIVE-002](issues/LIVE-002.md) | P1 | IN_REVIEW | 4 | `main` · integración local | RELIABILITY-001, UX-002, LIVE-001 | [Cinco ámbitos y commits · pendiente seguimiento visual](WAVE_4_RESULTS.md#s11) |
| [S12](sessions/S12.md) | [AI-002](issues/AI-002.md) | P2 | IN_REVIEW | 4 | `main` · integración local | AI-003 | [Contexto optativo · pendiente calidad y coste reales](WAVE_4_RESULTS.md#s12) |
| [S13](sessions/S13.md) | [LIVE-003](issues/LIVE-003.md) | P1 | IN_REVIEW | 5 | `main` · integración local | SCAN-001, LIVE-002, AI-003 | [25 cierres y reconexión · pendiente pintura](WAVE_5_RESULTS.md#s13) |
| [S14](sessions/S14.md) | [AGENT-002](issues/AGENT-002.md) | P2 | VERIFIED | 5 | `main` · integración local | STATE-001, RELIABILITY-001, LIVE-002 | [30 pares por escenario · se conservó el flujo](WAVE_5_RESULTS.md#s14) |
| [S15](sessions/S15.md) | [AI-004](issues/AI-004.md) | P1 | IN_REVIEW | 5 | `main` · integración local | AGENT-001, AI-003 | [24 combinaciones · pendiente interfaz](WAVE_5_RESULTS.md#s15) |
| [S16](sessions/S16.md) | [CANVAS-001](issues/CANVAS-001.md) | P1 | IN_REVIEW | 6 | `main` · integración local | PERF-001, UX-001 | [20 repeticiones SSR · pendiente pintura y paridad visual](WAVE_6_RESULTS.md#s16) |
| [S17](sessions/S17.md) | [CANVAS-002](issues/CANVAS-002.md) | P2 | BLOCKED | 7 | `audit/s17-canvas-002` | CANVAS-001, LIVE-003 | Pendiente · [criterios](issues/CANVAS-002.md#acceptance-criteria) |
| [S18](sessions/S18.md) | [SCAN-002](issues/SCAN-002.md) | P1 | BLOCKED | 7 | `audit/s18-scan-002` | LIVE-003, CANVAS-001, UX-001 | Pendiente · [criterios](issues/SCAN-002.md#acceptance-criteria) |
| [S19](sessions/S19.md) | [AI-005](issues/AI-005.md) | P1 | VERIFIED | 6 | `main` · integración local | AI-003, LIVE-003 | [20 pares alternados · 1 y 5 procesos MCP](WAVE_6_RESULTS.md#s19) |

Estados permitidos — BACKLOG, READY, IN_PROGRESS, BLOCKED, IN_REVIEW, VERIFIED, MERGED, REOPENED. El orquestador registra SHA, resultado de pruebas, ubicación de evidencia y revisor en Validation. Ante regresión, REOPENED y bloqueo de sucesores.

Ola 1 · Base `35f38d9a`, integración local sin commit. Revisión independiente OpenAI de servidor y posterior revisión de integración. [Huellas y resultados de la suite](evidence/wave1/verification.json). Los ajustes finales del integrador se encuentran en main, además de los cambios iniciales de las ramas de trabajo.

Ola 2 · La misma base con la ola 1 preservada. Se revisaron estáticamente agentes, montaje e integración con revisores OpenAI independientes. Los archivos de las ramas delegadas no incluyen los ajustes posteriores del integrador. [Huellas del árbol local y alcance de las pruebas](evidence/wave2/checks.json). Ninguna rama se publicó.

Ola 3 · Base `9ef0963351351f56c426b7a47a61da66b2044d74`. Dos revisiones independientes OpenAI de presencia y equipos, y de captura. El integrador incorporó los ajustes en el árbol local. [Huellas y verificación](evidence/wave3/checks.json). Las tres sesiones permanecen en revisión por los controles interactivos pendientes.

Ola 4 · Base `9ef0963351351f56c426b7a47a61da66b2044d74` con las tres olas sin commit. Revisión independiente OpenAI de escaneos y de equipos/contexto. [Verificación local y huellas](evidence/wave4/checks.json). Los controles visuales siguen pendientes y el modo por tarea permanece desactivado por defecto.

Ola 5 · Base `9ef0963351351f56c426b7a47a61da66b2044d74` con las cuatro olas locales sin commit. Revisiones independientes OpenAI de actividad, almacenamiento, rutas e integración. [Huellas y verificaciones](evidence/wave5/checks.json). S14 se cierra por medición sin cambiar el guardado. S13 y S15 requieren comprobación visual.

Ola 6 · Base `9ef0963351351f56c426b7a47a61da66b2044d74` con las cinco olas locales sin commit. Tres revisiones independientes OpenAI de lienzo, MCP e integración. [Huellas y verificaciones](evidence/wave6/checks.json). S16 sigue en revisión por las pruebas gráficas y S19 se verificó con Node y procesos aislados.
