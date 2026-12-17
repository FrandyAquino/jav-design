# Auditoría de Jav Design

Fase 1 · 15 de diciembre de 2026 · revisión `485ce76b3d289bb04a96e0483dd20826df58c1d5` en master. El material de esta carpeta es documentación, evidencia local y diagnósticos reproducibles. No hay cambios de producto, ramas de implementación, publicaciones ni despliegues. Se preservó el archivo no seguido de checkpoints que existía antes de iniciar la auditoría.

**Empezar por el [informe ejecutivo](EXECUTIVE_SUMMARY.md).** Para ejecutar en una fase posterior, abrir el [tracker](SESSION_TRACKER.md) y los [mensajes de la primera ola](WAVE_1_PROMPTS.md). READY no es una autorización de ejecución.

|Pregunta|Documento|
|---|---|
|¿Cómo funciona la aplicación y qué se inspeccionó?|[Arquitectura y límites](ARCHITECTURE.md) · [Inventario](evidence/inventory.json)|
|¿Dónde se pierde tiempo?|[Mediciones y objetivos](PERFORMANCE_BASELINE.md) · [Motor gráfico](RENDERING_AUDIT.md)|
|¿Cuánto tarda el modelo y cuánto el producto?|[Pipeline de IA](AI_PIPELINE_AUDIT.md)|
|¿Trabajan en paralelo?|[Equipos y cronología](MULTI_AGENT_AUDIT.md)|
|¿Por qué no se ven?|[Presencia](LIVE_PRESENCE_AUDIT.md) · [Escaneo](FRAME_SCANNING_AUDIT.md)|
|¿Qué frena la interacción?|[Producto, capturas y referencias públicas](UX_AUDIT.md)|
|¿Se conservan los cambios?|[Estado y sincronización](STATE_MANAGEMENT_AUDIT.md) · [Fiabilidad](RELIABILITY_AUDIT.md)|
|¿Qué conviene cambiar primero?|[Registro](ISSUE_REGISTRY.md) · [Prioridades y diez mejoras](IMPLEMENTATION_ROADMAP.md)|
|¿Cómo se reparte la ejecución?|[Grafo](DEPENDENCY_GRAPH.md) · [Olas](PARALLEL_EXECUTION_PLAN.md) · [Sesiones](sessions/)|
|¿Cómo repetir los ensayos?|[Recetas](benchmarks/README.md) · [Evidencia](evidence/) · [Resultados de controles](evidence/checks.txt)|

## Convenciones de lectura

- **Medido** significa observado en la corrida identificada. Las referencias archivo:línea se refieren al SHA anterior. Los tiempos son milisegundos salvo indicación. Las capturas son de fixtures sin material de usuario.
- **Confirmado** cubre un comportamiento observado o una ruta completa demostrada. No afirma que se haya reproducido el incidente particular del usuario. **Evidencia fuerte** separa un coste observado de una explicación causal aún incompleta. El tamaño, el impacto futuro y los objetivos son estimaciones.
- **No verificado** se identifica en el informe del área. Las experiencias de referencia se observaron en páginas públicas. Las páginas promocionales no acreditan cómo están implementados los productos. Las simulaciones no estiman calidad, tokens, gasto o disponibilidad de un proveedor.
- El inventario de Git cubre 2141 archivos de las rutas de ingeniería. El inventario de Jav Audit fue un control estático complementario y parcial. La revisión manual priorizó rutas con impacto en la experiencia. No se declara inspección línea por línea de toda la aplicación, auditoría de seguridad completa ni aprobación para lanzamiento.
