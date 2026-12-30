# Auditoría de Jav Design

**S12 · 29 de diciembre.** [Comparación del contexto de equipo](S12_RESULTS.md). El banco local verifica 20 pares de tareas. La evaluación de OpenAI sigue pendiente de acceso a la API de texto.

**S16 · 29 de diciembre.** [Primer gesto verificado en Firefox](S16_RESULTS.md#primer-gesto-en-firefox). Los cuatro controles de referencia registraron p95 entre 16,66 y 16,68 ms. Con la CPU saturada persisten pausas. El [tracker](SESSION_TRACKER.md) registra 18 sesiones verificadas y S12 bloqueada.

**29 de diciembre.** [Correcciones y comprobaciones de las seis sesiones](FOLLOWUP.md). Se verificaron S08, S09, S11, S13 y S18 en el entorno local. La medición de S16 se completó posteriormente.

**Validación final · 26 de diciembre.** [Resultados de las 13 sesiones en WebKit](FINAL_VALIDATION.md) · [Estado de las 19 sesiones](SESSION_TRACKER.md) · [Pruebas reproducibles](benchmarks/final/README.md). Se verificaron seis sesiones adicionales.

**Ola 7 · 24 de diciembre.** [Geometría y señales de escaneo](WAVE_7_RESULTS.md). La reserva de destinos conserva los frames comunes. Se instrumentaron los bancos de geometría sin incorporar una caché. Pendientes la comprobación visual y los presupuestos de navegador.

**Ola 6 · 22 de diciembre.** [Vista lejana y arranque del MCP web](WAVE_6_RESULTS.md). El primer uso de herramientas se verificó con procesos MCP reales y proveedores simulados. La prueba de composición de React deja pendiente el rendimiento en pantalla.

**Ola 5 · 22 de diciembre.** [Historial de agentes, persistencia y revisión](WAVE_5_RESULTS.md). Se mantuvo el guardado actual tras medir la alternativa. Los controles visuales siguen pendientes.

**Ola 4 · 22 de diciembre.** [Escaneos, asignaciones y contexto de equipos](WAVE_4_RESULTS.md). Pruebas de Node y MCP sin navegador. El contexto alternativo permanece optativo.

**Ola 3 · 22 de diciembre.** [Sesiones MCP, progreso de equipos y captura de selección](WAVE_3_RESULTS.md). Integración local con controles sin navegador. Los criterios visuales y de latencia interactiva siguen en revisión.

**Ola 2 · 19 de diciembre.** [Resultados de diagnóstico, parada e Inicio](WAVE_2_RESULTS.md). Solo se ejecutaron controles de Node. La verificación visual y los tiempos hasta edición real siguen pendientes.

**Seguimiento del 19 de diciembre.** La [primera ola de implementación](WAVE_1_RESULTS.md) parte de `35f38d9a`. Los informes originales conservan las cifras y las referencias de la fase de investigación. El [tracker](SESSION_TRACKER.md) muestra el estado de validación actual.

Fase 1 · 15 de diciembre de 2026 · revisión `485ce76b3d289bb04a96e0483dd20826df58c1d5` en master. La investigación original se limitó a documentación, evidencia local y diagnósticos reproducibles. Se preservó el archivo no seguido de checkpoints que existía antes de iniciar la auditoría.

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
