# Jav Design · Informe ejecutivo de fase 1

**La primera intervención debe proteger documentos y recuperación. La primera mejora perceptible debe explicar dónde trabaja cada agente y evitar que la preparación de imágenes congele la interfaz.** Los datos no justifican reescribir el motor ni cambiar de modelo. La aplicación tiene un camino de edición incremental que funciona en muchos casos y varios puntos que todavía hacen trabajo proporcional al documento, al número de procesos o a la selección.

Auditoría de 485ce76b, 15 de diciembre de 2026. Solo investigación y planificación. [19 fichas](ISSUE_REGISTRY.md), 16 comportamientos confirmados y 3 oportunidades con evidencia fuerte que requieren medición causal antes de intervenir. Las prioridades y estimaciones son propuestas. Cero correcciones aplicadas.

## Lo más importante

**Dos fallos de alta consecuencia.** Al fallar la publicación de un documento durante el cierre, el proceso de guardado puede abandonar los demás pendientes. En otro ensayo, el coordinador guardó una respuesta de un espacio y el equipo se declaró completado. El lector de recuperación rechazó el estado. La inicialización del servidor espera ese lector. Se reprodujeron ambos mecanismos en aislamiento, sin constancia de que afectaran el trabajo real del usuario. [Pruebas y límites](RELIABILITY_AUDIT.md).

**La concurrencia existe y se ve mal.** Cinco hilos ordinarios con ejecutables simulados iniciaron cinco MCP reales y aplicaron cinco frames independientes. En el planificador de equipos hubo solapamiento de tres trabajadores sobre cinco tareas. Todos anunciaron el frame padre como ubicación. El equipo espera el JSON completo de cada trabajador y serializa su publicación. El contador solo suma las tareas tras aprobación conjunta. La UI puede mostrar cero aprobadas mientras ya existen cinco commits. [Cronología](MULTI_AGENT_AUDIT.md).

**El escaneo no mide trabajo en curso.** Una búsqueda obtuvo cinco resultados sin destino visual. La señal ordinaria se envía después del resultado. Al repetir capturas complejas, desde la recepción de la petición en el renderer hasta la señal transcurrieron 243–285 ms. Un flujo pequeño ya recibido sí alcanzó el DOM en 16,9 ms p95. En ráfaga llegaron 25 señales y se observaron tres destinos intermedios o finales en el DOM. No hay evidencia de pérdida de esos 25 mensajes en red. [Presencia](LIVE_PRESENCE_AUDIT.md) y [escaneo](FRAME_SCANNING_AUDIT.md).

**La aplicación añade latencia antes y alrededor del modelo.** Cinco frames seleccionados en una escena de 13.335 nodos añadieron una mediana de 455 ms de captura y provocaron tres tareas largas por turno. Con cinco componentes MCP iniciados juntos, el primer resultado de lectura llegó en 493,3 ms de mediana desde fuentes y 230,6 ms con el módulo empaquetado. Son bancos independientes y sus tiempos no se suman. Los costes de razonamiento, red remota, calidad y tokens reales permanecen abiertos. [Desglose de las 18 etapas](AI_PIPELINE_AUDIT.md).

## Mediciones que cambian la decisión

|Observación medida|Interpretación|
|---|---|
|13.335 nodos con auto layout, pan p95 17,7 ms y zoom 18,3. Mixto de 14.771, zoom máximo 44,8 ms.|La cámara suele mantener cadencia cercana a 60 Hz en estos recorridos. Sin certificación constante ni evidencia de 120 Hz.|
|50.000 nodos, 26.000 montados al encuadrar, tarea máxima 480 ms. Con zoom de trabajo quedan 1000. Pan p95 18,6 → 22,0 → 18,2 ms al intercalar lotes.|Priorizar montaje inicial y coste por forma de escena. Repetir la interferencia con medición controlada.|
|13.335 nodos encontrados bajo el editor inerte al visitar Inicio.|Diferir el montaje inicial merece un experimento. No se conoce aún el ahorro neto hasta editar.|
|La esquina inferior derecha quedó inmóvil en dos intentos con minimapa. Plegado, se desplazó unos 120 × 60 px.|Hay una interacción que falla aunque los intervalos de frame sean cortos.|
|Envío sintético, ACK mediano 16 ms sin imagen y 485 ms con ella. En otro recorrido, un frame de prueba al DOM en 1,11 s y cinco simultáneos en 1,58–1,63 s desde WS.|La aceptación no equivale a la primera edición. El segundo recorrido incluye stub Node e inicio real de MCP sin inferencia.|
|Proceso de prueba que resiste TERM sigue ocupado a los 5,1 s. Sesión de 180 s con 711 cambios y listeners 344 → 343.|La cancelación necesita confirmación. Tres minutos no descartan retención a largo plazo.|

[Datos, escenarios A–N y objetivos](PERFORMANCE_BASELINE.md) · [Render](RENDERING_AUDIT.md) · [Estado](STATE_MANAGEMENT_AUDIT.md) · [Experiencia y referencias públicas](UX_AUDIT.md).

## Arquitectura y programa

Mantener el documento autoritativo en Node y las operaciones atómicas. Incorporar una identidad de sesión separada de permisos, tiempo por etapa y actividad efímera secuenciada. El registro conserva acciones recientes, la pantalla agrupa estados por frame y el documento solo recibe propuestas validadas. Evitar dibujar actividad ficticia. Optimizar primero captura y puesta en marcha de herramientas, luego montaje masivo y geometría, con comparación de calidad visual y de entrega.

Las [diez mejoras priorizadas](IMPLEMENTATION_ROADMAP.md) se concretan en [19 sesiones](SESSION_TRACKER.md) y [siete olas](PARALLEL_EXECUTION_PLAN.md). [Grafo y propietarios](DEPENDENCY_GRAPH.md). La primera ola es independiente y tiene [prompts exactos](WAVE_1_PROMPTS.md) para [S01 · guardado](sessions/S01.md), [S02 · recuperación](sessions/S02.md) y [S03 · obstrucciones](sessions/S03.md). Solo el orquestador autoriza integración, modifica el tracker y distribuye la siguiente base.

## Verificación y límites

Build web y chequeo de tipos correctos. Suite principal 5878 pasaron, 41 omitidas por configuración. En una corrida complementaria de los ocho archivos con Chrome explícito pasaron 97/97, incluidas las omitidas. Navegación 44 verificaciones, arrastre 11 y ciclo de gestos 12. Electron 44.10.0 sin empaquetar, una apertura verificada en 2323 ms y guardado normal al cerrar. Sin certificación de app instalada. El primer intento de suite tenía una precondición de directorio temporal incorrecta, resuelta en la segunda corrida. Las muestras de arranque frío tienen gran variación previa a la petición HTTP.

No se hicieron consultas a modelos reales, no se cambió configuración de proveedores ni se evaluó calidad generativa. La instrucción OpenAI de esta auditoría no altera las preferencias de Jav Design. Faltan prueba de alta frecuencia física, perfil GPU y heap prolongado, proyectos fotográficos de usuario, ensayo multiventana y aceptación por diseñadores. [Cobertura específica](ARCHITECTURE.md) y [reproducción](benchmarks/README.md).
