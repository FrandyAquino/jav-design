# Hoja de ruta · orden por impacto esperado

La prioridad combina pérdida potencial, frecuencia plausible, tiempo medido y número de mejoras que desbloquea. Es una estimación profesional, no una suma de porcentajes de ahorro. XS equivale a ajuste localizado, S a cambio acotado, M a varias piezas de una capa, L a integración entre capas y XL a experimentación con paridad visual. El orden de integración puede diferir por dependencias.

|Puesto|Resultado y fichas|Impacto|Esfuerzo|Riesgo|Razón y criterio de paso|
|---:|---|---|---|---|---|
|1|[Guardar los demás documentos](issues/STATE-001.md)|Muy alto|M|Alto|Evita pérdida independiente ante un rechazo. Reabrir B y proteger A.|
|2|[Mantener disponible el servidor](issues/RELIABILITY-001.md)|Muy alto|M|Alto|Un mensaje inválido no debe bloquear la carpeta. Probar recuperación sin relanzamiento.|
|3|[Dar identidad](issues/LIVE-001.md) y [ubicar al participante](issues/LIVE-002.md)|Muy alto|L|Alto|Base para seguimiento, eventos y escaneo. Dos MCP homónimos y cinco tareas deben diferenciarse.|
|4|[Mostrar lectura desde el inicio](issues/SCAN-001.md) y [estabilizar marcas](issues/SCAN-002.md)|Alto|M + M|Alto|Corregir primero semántica y luego animación. Captura actual anuncia actividad después de cientos de ms.|
|5|[Reducir bloqueo del envío](issues/AI-001.md) y [arranque MCP](issues/AI-005.md)|Alto|L|Alto|Mediana de captura 455 ms y ventaja del MCP compilado en la primera lectura. Proteger evidencia, texto y destino.|
|6|[Correlacionar hasta el frame](issues/AI-003.md), [reponer actividad](issues/LIVE-003.md) y [separar aprobación](issues/UX-002.md)|Alto|M + L + S|Alto|Hace medibles tiempo útil y estados omitidos. Permite diagnosticar sin guardar prompts.|
|7|[Confirmar parada](issues/AGENT-001.md)|Alto|M|Alto|Un CLI resistente siguió ocupado más de cinco segundos. Verificar identidad antes de escalar.|
|8|[Liberar controles de edición](issues/UX-001.md)|Alto|S|Medio|Impacto directo y reproducible, se puede iniciar en paralelo con P0.|
|9|[Diferir el editor en Inicio](issues/PERF-001.md)|Alto|L|Alto|Evita montar un documento de 13k antes de elegir. Evaluar tiempo total hasta editar.|
|10|[Reducir montaje en vista general](issues/CANVAS-001.md)|Alto en escenas densas|XL|Alto|26k nodos montados en la prueba de 50k. Exige paridad de selección, texto y exportación.|

## Trabajo adicional del registro

- [AI-004](issues/AI-004.md) se entrega al aclarar el proveedor de revisión. La prioridad de esta decisión aumenta si se exige exclusividad de proveedor en el producto.
- [AGENT-002](issues/AGENT-002.md), [AI-002](issues/AI-002.md) y [CANVAS-002](issues/CANVAS-002.md) comienzan con medición de barreras, calidad del contexto y lecturas de geometría. Admiten concluir que no corresponde cambiar comportamiento si la evidencia posterior no justifica el coste.

## Salidas por etapa

**Conservación y respuesta.** Olas 1 y 2. El usuario puede cerrar, recuperar, detener y manipular sin obstrucciones. El equipo dispone de una base para medir cambios reales.

**Transparencia.** Olas 3 a 5. Identidad de sesión, tiempo por etapa, lecturas con final, avance y reconexión. No mezclar la autorización con la identidad de pantalla. Ninguna optimización de persistencia elimina un checkpoint.

**Escenas densas.** Olas 6 y 7. Comparación de montaje, atribución de medidas y composición de overlays. Si falla la paridad, desactivar el candidato y volver a materialización canónica. Solo plantear un renderer distinto ante límites reproducibles tras estas pruebas.

Revisar [dependencias](DEPENDENCY_GRAPH.md), [plan operativo](PARALLEL_EXECUTION_PLAN.md), [tracker](SESSION_TRACKER.md) y [prompts exactos](WAVE_1_PROMPTS.md).
