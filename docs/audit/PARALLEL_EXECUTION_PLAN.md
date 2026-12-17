# Ejecución paralela propuesta

Fase posterior, sin iniciar. El único dueño del tracker y de la rama de integración es el orquestador. Los [19 prompts](SESSION_TRACKER.md) asignan una causa por sesión, con lista de archivos cerrada. La división en siete olas es una propuesta de capacidad para este equipo. Con presión de memoria alta ejecutar una sola sesión. No correr dos benchmarks de rendimiento al mismo tiempo.

## Preparación y puertas

1. Al recibir orden de implementación, fijar SHA limpia de integración y poner el paquete docs/audit a disposición de todos los worktrees. Este informe está sin commit. Un worktree creado desde HEAD no verá archivos sin seguimiento. Compartir esta carpeta mediante una base aprobada o copia de documentación de solo lectura. Excluir datos, credenciales y cambios ajenos.
2. Usar un worktree aislado y una rama del tracker por sesión, todos los de la misma ola desde la misma revisión. En T3 usar aislamiento worktree nativo para delegados. Confirmar SHA y estado antes de editar. Cada hijo usa solo OpenAI y recibe el texto completo del prompt indicado. Prohibir proveedores de pago, cambios de permisos y escrituras en otras ramas.
3. El integrador recibe reproducción previa, diff, evidencia posterior, pruebas focalizadas y resultado de revisión independiente OpenAI. Se reservan AGENTS.md y docs/sprints al integrador para acompañar cualquier contrato modificado en el mismo cambio. Nadie más toca documentación común, lockfile o tracker.
4. Para pruebas, cada sesión genera documentos, puerto local, perfil, HOME, cachés y directorio privado propios. La sesión de la persona en 4573/5173 queda fuera. Evitar adjuntos privados y no medir contra servidores compartidos. Integrar en el orden de la tabla, revisar intersecciones de diff y verificar contratos tras cada unión.
5. Al cerrar una ola, npm run typecheck, npm test, build si hay cambios y QA visual aislada de interfaz. Ejecutar pruebas específicas descritas debajo. No relajar presupuestos ni omitir errores. Si falla, reabrir el responsable y bloquear sucesores. Revertir únicamente el cambio integrado fallido respetando archivos y checkpoints. No publicar nada sin autorización.

|Ola|Sesiones en paralelo, orden de integración de izquierda a derecha|Prueba de salida|
|---|---|---|
|1|[S01 · STATE-001](sessions/S01.md) · [S02 · RELIABILITY-001](sessions/S02.md) · [S03 · UX-001](sessions/S03.md)|Reabrir dos documentos con un fallo independiente, reiniciar equipos con mensaje inválido y completar resize en ambos DPR.|
|2|[S04 · AI-003](sessions/S04.md) · [S05 · AGENT-001](sessions/S05.md) · [S06 · PERF-001](sessions/S06.md)|Correlación sin datos sensibles, CLI resistente y entrada Inicio→editor→Inicio con borrador.|
|3|[S07 · LIVE-001](sessions/S07.md) · [S08 · UX-002](sessions/S08.md) · [S09 · AI-001](sessions/S09.md)|Dos MCP homónimos, cinco tareas en revisión, captura y cancelación en cambio de página.|
|4|[S10 · SCAN-001](sessions/S10.md) · [S11 · LIVE-002](sessions/S11.md) · [S12 · AI-002](sessions/S12.md)|Búsqueda, estado de equipo y resumen por tarea con 1, 5 y 12 destinos. Verificar lectura real y paridad de estructura.|
|5|[S13 · LIVE-003](sessions/S13.md) · [S14 · AGENT-002](sessions/S14.md) · [S15 · AI-004](sessions/S15.md)|Replay tras brecha, persistencia con fallos en todas las barreras y matriz de proveedor efectivo sin red.|
|6|[S16 · CANVAS-001](sessions/S16.md) · [S19 · AI-005](sessions/S19.md)|Paridad del MCP web y tiempos de primera herramienta. Escalas, frame gigante, zoom lejano, exportación y hit en vectores antes y después.|
|7|[S17 · CANVAS-002](sessions/S17.md) · [S18 · SCAN-002](sessions/S18.md)|Repetir geometría y escaneo conjuntamente, movimiento reducido, múltiples agentes, hora de uso y humo nativo.|

La ola 1 contiene las dos rutas con mayor riesgo de pérdida o indisponibilidad y una mejora de interacción reproducida. S04, S05, S06 y S08 son técnicamente independientes, pero se difieren para mantener tres sesiones como máximo. En la última ola S17 y S18 acuerdan el contrato actual de observeCanvas antes de abrir ramas. Si S17 necesita cambiar su firma, terminar e integrar S17 antes de iniciar S18.

## Primera ola para copiar

Los textos íntegros están en [S01 · guardado](sessions/S01.md), [S02 · recuperación](sessions/S02.md) y [S03 · minimapa](sessions/S03.md). [Versión consecutiva sin abreviar](WAVE_1_PROMPTS.md). Cada uno se entrega por separado.
