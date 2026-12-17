# Registro de incidencias

19 causas o decisiones accionables. La prioridad refleja daño y frecuencia plausible, la ola refleja dependencias. Confirmed indica comportamiento demostrado por ruta completa o reproducción, sin estimar su frecuencia. Strong evidence requiere una medición causal previa a cambiar comportamiento. P0 afecta a conservación o disponibilidad de proyectos. Los tamaños y riesgos son estimaciones. El orden ejecutivo está en [la hoja de ruta](IMPLEMENTATION_ROADMAP.md).

| Ficha | Problema | Prioridad | Gravedad | Evidencia | Esfuerzo | Riesgo | Ola | Sesión |
|---|---|---|---|---|---|---|---:|---|
| [STATE-001](issues/STATE-001.md) | Un error al cerrar deja otros documentos sin guardar | P0 | High | Confirmed | M | Alto | 1 | [S01](sessions/S01.md) |
| [RELIABILITY-001](issues/RELIABILITY-001.md) | Un mensaje guardado puede bloquear el arranque | P0 | High | Confirmed | M | Alto | 1 | [S02](sessions/S02.md) |
| [UX-001](issues/UX-001.md) | El minimapa captura el tirador de tamaño | P1 | High | Confirmed | S | Medio | 1 | [S03](sessions/S03.md) |
| [AI-003](issues/AI-003.md) | Falta medir el primer cambio útil por encargo | P1 | High | Confirmed | M | Bajo | 2 | [S04](sessions/S04.md) |
| [AGENT-001](issues/AGENT-001.md) | Detener un CLI no garantiza que termine | P1 | High | Confirmed | M | Alto | 2 | [S05](sessions/S05.md) |
| [PERF-001](issues/PERF-001.md) | Inicio monta el lienzo detrás de la galería | P1 | High | Confirmed | L | Alto | 2 | [S06](sessions/S06.md) |
| [LIVE-001](issues/LIVE-001.md) | Dos sesiones externas comparten una sola marca | P1 | High | Confirmed | M | Alto | 3 | [S07](sessions/S07.md) |
| [UX-002](issues/UX-002.md) | El contador permanece en cero hasta la aprobación global | P1 | Medium | Confirmed | S | Bajo | 3 | [S08](sessions/S08.md) |
| [AI-001](issues/AI-001.md) | La captura automática bloquea el envío de selecciones complejas | P1 | High | Confirmed | L | Alto | 3 | [S09](sessions/S09.md) |
| [SCAN-001](issues/SCAN-001.md) | Las lecturas se anuncian al terminar y algunas carecen de destino | P1 | High | Confirmed | M | Alto | 4 | [S10](sessions/S10.md) |
| [LIVE-002](issues/LIVE-002.md) | Los trabajadores se agrupan en el mismo marco durante todo el turno | P1 | High | Confirmed | L | Alto | 4 | [S11](sessions/S11.md) |
| [AI-002](issues/AI-002.md) | El contexto de equipo pasa de árbol completo a resumen mínimo | P2 | Medium | Strong evidence | M | Medio | 4 | [S12](sessions/S12.md) |
| [LIVE-003](issues/LIVE-003.md) | Las ráfagas y la reconexión borran el contexto de trabajo | P1 | High | Confirmed | L | Alto | 5 | [S13](sessions/S13.md) |
| [AGENT-002](issues/AGENT-002.md) | La publicación seriada acumula espera de disco | P2 | Medium | Strong evidence | M | Alto | 5 | [S14](sessions/S14.md) |
| [AI-004](issues/AI-004.md) | El modelo elegido para diseñar no determina quién revisa | P1 | High | Confirmed | M | Medio | 5 | [S15](sessions/S15.md) |
| [CANVAS-001](issues/CANVAS-001.md) | La vista general monta miles de descendientes a la vez | P1 | High | Confirmed | XL | Alto | 6 | [S16](sessions/S16.md) |
| [CANVAS-002](issues/CANVAS-002.md) | La lectura de geometría compite con las ediciones y la selección amplia | P2 | Medium | Strong evidence | M | Medio | 7 | [S17](sessions/S17.md) |
| [SCAN-002](issues/SCAN-002.md) | El overlay se desmonta entre lecturas y tapa contenido | P1 | Medium | Confirmed | M | Medio | 7 | [S18](sessions/S18.md) |
| [AI-005](issues/AI-005.md) | Arranque MCP desde fuentes | P1 | Medium | Confirmed | M | Medio | 6 | [S19](sessions/S19.md) |

P0 tiene precedencia de integración. Las observaciones sin coste o ruptura acreditados se conservan en los informes de área, sin abrir tickets adicionales. No se consultó ni publicó un tracker externo.
