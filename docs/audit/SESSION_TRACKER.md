# Control de sesiones

Solo el orquestador cambia esta tabla. Las seis olas anteriores están en la base `0e8d2310` de `main`. La séptima y las correcciones posteriores están en el árbol local, sin commit. Tras la [validación del primer gesto](S16_RESULTS.md#primer-gesto-en-firefox) quedan 18 sesiones VERIFIED y 1 BLOCKED. VERIFIED se limita a los criterios y al entorno indicados en cada informe.

| ID | Issue | Priority | Status | Wave | Branch | Dependencies | Validation |
|---|---|---|---|---:|---|---|---|
| [S01](sessions/S01.md) | [STATE-001](issues/STATE-001.md) | P0 | VERIFIED | 1 | `t3/fix-document-storage-flush` | Ninguna | [30/30 conflictos y cierre independiente](WAVE_1_RESULTS.md#s01--guardado) |
| [S02](sessions/S02.md) | [RELIABILITY-001](issues/RELIABILITY-001.md) | P0 | VERIFIED | 1 | `t3/team-runtime-reliability` | Ninguna | [Dos reinicios sin relanzar, original intacto](WAVE_1_RESULTS.md#s02--equipos) |
| [S03](sessions/S03.md) | [UX-001](issues/UX-001.md) | P1 | VERIFIED | 1 | `t3/stabilize-canvas-map-gestures` | Ninguna | [Ola](WAVE_1_RESULTS.md) · [12 gestos · p95 agrupado 19–20 ms · un gesto a 23 ms](FINAL_VALIDATION.md#s03) |
| [S04](sessions/S04.md) | [AI-003](issues/AI-003.md) | P1 | VERIFIED | 2 | `t3/add-ai-diagnostic-telemetry` | Ninguna | [Contrato y acumuladores locales](WAVE_2_RESULTS.md#s04--diagnóstico-local) · transporte pendiente de LIVE-003 |
| [S05](sessions/S05.md) | [AGENT-001](issues/AGENT-001.md) | P1 | VERIFIED | 2 | `t3/agent-process-shutdown` | Ninguna | [CLI resistente y apagado](WAVE_2_RESULTS.md#s05--cancelación) · POSIX real y Windows simulado |
| [S06](sessions/S06.md) | [PERF-001](issues/PERF-001.md) | P1 | VERIFIED | 2 | `main` · integrador | Ninguna | [Ola](WAVE_2_RESULTS.md) · [Inicio web y 20 selecciones · p95 combinado 2.942 ms](FINAL_VALIDATION.md#s06) |
| [S07](sessions/S07.md) | [LIVE-001](issues/LIVE-001.md) | P1 | VERIFIED | 3 | `t3/s07-live-001-presence-identity` | AI-003 | [Ola](WAVE_3_RESULTS.md) · [Dos contornos y caducidad independiente · p95 32 ms](FINAL_VALIDATION.md#s07) |
| [S08](sessions/S08.md) | [UX-002](issues/UX-002.md) | P1 | VERIFIED | 3 | `t3/team-status-ux` | Ninguna | [Base](FINAL_VALIDATION.md#s08) · [Lector virtual, foco y 30 cambios · p95 18 ms](FOLLOWUP.md#s08) |
| [S09](sessions/S09.md) | [AI-001](issues/AI-001.md) | P1 | VERIFIED | 3 | `main` · integrador | AI-003 | [Base](FINAL_VALIDATION.md#s09) · [60 de 60 reutilizaciones sin fotografía adicional · DOM a 1× y 2×](FOLLOWUP.md#s09) |
| [S10](sessions/S10.md) | [SCAN-001](issues/SCAN-001.md) | P1 | VERIFIED | 4 | `main` · integración local | LIVE-001, STATE-001 | [Ola](WAVE_4_RESULTS.md) · [30 capturas reales · señal p95 2 ms y marca 17 ms](FINAL_VALIDATION.md#s10) |
| [S11](sessions/S11.md) | [LIVE-002](issues/LIVE-002.md) | P1 | VERIFIED | 4 | `main` · integración local | RELIABILITY-001, UX-002, LIVE-001 | [Base](FINAL_VALIDATION.md#s11) · [Cinco nombres y destinos visibles · p95 19 ms](FOLLOWUP.md#s11) |
| [S12](sessions/S12.md) | [AI-002](issues/AI-002.md) | P2 | BLOCKED | 4 | `main` · integración local | AI-003 | [40 casos locales y control de gasto verificados · falta clave de texto · US$0 de US$2](S12_RESULTS.md) |
| [S13](sessions/S13.md) | [LIVE-003](issues/LIVE-003.md) | P1 | VERIFIED | 5 | `main` · integración local | SCAN-001, LIVE-002, AI-003 | [Base](FINAL_VALIDATION.md#s13) · [625 cierres, cero intervalos vacíos · p95 10 ms](FOLLOWUP.md#s13) |
| [S14](sessions/S14.md) | [AGENT-002](issues/AGENT-002.md) | P2 | VERIFIED | 5 | `main` · integración local | STATE-001, RELIABILITY-001, LIVE-002 | [30 pares por escenario · se conservó el flujo](WAVE_5_RESULTS.md#s14) |
| [S15](sessions/S15.md) | [AI-004](issues/AI-004.md) | P1 | VERIFIED | 5 | `main` · integración local | AGENT-001, AI-003 | [Ola](WAVE_5_RESULTS.md) · [Rutas simuladas · p95 2 ms y foco conservado](FINAL_VALIDATION.md#s15) |
| [S16](sessions/S16.md) | [CANVAS-001](issues/CANVAS-001.md) | P1 | VERIFIED | 6 | `main` · integración local | PERF-001, UX-001 | [Primer gesto Firefox p95 16,66–16,68 ms · 4/4 controles · tarea máxima −70,1 % · pausas con CPU saturada](S16_RESULTS.md#primer-gesto-en-firefox) |
| [S17](sessions/S17.md) | [CANVAS-002](issues/CANVAS-002.md) | P2 | VERIFIED | 7 | `main` · integración local | CANVAS-001, LIVE-003 | [Ola](WAVE_7_RESULTS.md) · [Solo evidencia · 100 % de atribución · 29,30 % repetidas en lazo](FINAL_VALIDATION.md#s17) |
| [S18](sessions/S18.md) | [SCAN-002](issues/SCAN-002.md) | P1 | VERIFIED | 7 | `main` · integración local | LIVE-003, CANVAS-001, UX-001 | [Base](FINAL_VALIDATION.md#s18) · [Restauración a 832 px · p95 de 15 a 19 ms](FOLLOWUP.md#s18) |
| [S19](sessions/S19.md) | [AI-005](issues/AI-005.md) | P1 | VERIFIED | 6 | `main` · integración local | AI-003, LIVE-003 | [20 pares alternados · 1 y 5 procesos MCP](WAVE_6_RESULTS.md#s19) |

Estados permitidos — BACKLOG, READY, IN_PROGRESS, BLOCKED, IN_REVIEW, VERIFIED, MERGED, REOPENED. El orquestador registra SHA, resultado de pruebas, ubicación de evidencia y revisor en Validation. Ante regresión, REOPENED y bloqueo de sucesores.

Ola 1 · Base `35f38d9a`, integración local sin commit. Revisión independiente OpenAI de servidor y posterior revisión de integración. [Huellas y resultados de la suite](evidence/wave1/verification.json). Los ajustes finales del integrador se encuentran en main, además de los cambios iniciales de las ramas de trabajo.

Ola 2 · La misma base con la ola 1 preservada. Se revisaron estáticamente agentes, montaje e integración con revisores OpenAI independientes. Los archivos de las ramas delegadas no incluyen los ajustes posteriores del integrador. [Huellas del árbol local y alcance de las pruebas](evidence/wave2/checks.json). Ninguna rama se publicó.

Ola 3 · Base `9ef0963351351f56c426b7a47a61da66b2044d74`. Dos revisiones independientes OpenAI de presencia y equipos, y de captura. El integrador incorporó los ajustes en el árbol local. [Huellas y verificación](evidence/wave3/checks.json). Las tres sesiones permanecen en revisión por los controles interactivos pendientes.

Ola 4 · Base `9ef0963351351f56c426b7a47a61da66b2044d74` con las tres olas sin commit. Revisión independiente OpenAI de escaneos y de equipos/contexto. [Verificación local y huellas](evidence/wave4/checks.json). Los controles visuales siguen pendientes y el modo por tarea permanece desactivado por defecto.

Ola 5 · Base `9ef0963351351f56c426b7a47a61da66b2044d74` con las cuatro olas locales sin commit. Revisiones independientes OpenAI de actividad, almacenamiento, rutas e integración. [Huellas y verificaciones](evidence/wave5/checks.json). S14 se cierra por medición sin cambiar el guardado. S13 y S15 requieren comprobación visual.

Ola 6 · Base `9ef0963351351f56c426b7a47a61da66b2044d74` con las cinco olas locales sin commit. Tres revisiones independientes OpenAI de lienzo, MCP e integración. [Huellas y verificaciones](evidence/wave6/checks.json). S16 sigue en revisión por las pruebas gráficas y S19 se verificó con Node y procesos aislados.

Ola 7 · Base `0e8d2310a5d8ab0221e04918fdfe85066887d05f`. Revisiones independientes OpenAI de geometría, presencia e integración. [Controles y huellas](evidence/wave7/checks.json). S17 aporta instrumentación y evidencia sin caché. S18 conserva las reservas y el contorno en el ensayo de React DOM en memoria. Sin acreditación de navegador ni escritorio.

Validación web final · 24 y 26 de diciembre de 2026. Compilaciones locales con WebKit 27.2 y revisión independiente OpenAI de las mediciones. [Informe](FINAL_VALIDATION.md) · [Resultados agregados](evidence/final/summary.json) · [Huellas](evidence/final/checks.json). Sin llamadas reales de la aplicación a modelos ni pruebas de escritorio.

Seguimiento · 29 de diciembre de 2026. Correcciones S09, S11, S13 y S18 y controles adicionales S08 y S16, sin publicación. [Informe](FOLLOWUP.md) · [Mediciones](evidence/followup/summary.json) · [Huellas y pruebas](evidence/followup/checks.json). Revisiones OpenAI independientes. S12 permanece fuera del alcance de este bloque.

S16 · 29 de diciembre de 2026. Base local `0e8d2310`. Revisión estática OpenAI y validación de 40 perfiles de Gecko. La medición pendiente de apertura quedó resuelta. Se mantiene IN_REVIEW por el paneo en Firefox. [Informe](S16_RESULTS.md) · [Verificación](evidence/s16/checks.json).

S16 · Corrección posterior en el mismo árbol local. El mapa denso dejó de redibujar miles de rectángulos en cada gesto. Se verificaron dos series de 20 gestos en Firefox, una en WebKit, fidelidad, edición y 20 nuevos pares de apertura. Sigue IN_REVIEW porque el primer gesto en la pestaña nueva del banco de escala superó 20 ms. [Resultados y reproducción](S16_RESULTS.md#corrección-del-paneo-en-firefox) · [Verificación](evidence/firefox-pan/summary.json).

S16 · Cierre local del 29 de diciembre. Preselección espacial y reutilización de los destinos de interacción. Se verificaron cuatro pares de primer gesto con el modo de energía normal y CPU disponible, dos series de Firefox y una de WebKit. El par de saturación superó el límite y se mantiene separado. [Evidencia](evidence/first-gesture/first.json) · [Controles integrales](evidence/first-gesture/summary.json).
