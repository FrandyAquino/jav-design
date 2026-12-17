# Envío, generación y coste

**Diagnóstico.** Hay trabajo local suficiente para explicar parte de la espera incluso con un proceso que devuelve una respuesta fija. Falta el reparto del tiempo de un encargo real entre inferencia, herramientas y correcciones. No se puede concluir que el modelo sea rápido, lento ni que deba sustituirse.

## Comparación controlada

Chrome compilado, páginas sintéticas de 13.335 nodos, primeras cinco raíces seleccionadas y misma petición corta. withSelection siempre activo, review=0, sin plan, binario local de prueba que consume stdin y emite JSONL compatible con Codex. Cada fila usa nuevo servidor, navegador, historial y perfil. Tiempos en ms desde clic cuando la columna indica un hito, el resto son duraciones. El marcador ocupado se detecta en rAF consultando un botón aria-busy y no es prueba de presentación física.

|Ensayo|Ocupado|Preparar|Capturar|Subir|WS enviado|ACK|Prep. servidor|Inicio CLI|Respuesta vista|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|[Sin 1](evidence/send-off-1.json)|7,2|0|—|—|0|17|1|97|102|
|[Con 1](evidence/send-on-1.json)|9,0|14|453|6|473|482|3|94|572|
|[Sin 2](evidence/send-off-2.json)|9,7|1|—|—|1|16|4|143|151|
|[Con 2](evidence/send-on-2.json)|3,1|8|501|9|519|548|8|146|677|
|[Sin 3](evidence/send-off-3.json)|3,7|0|—|—|0|11|3|343|350|
|[Con 3](evidence/send-on-3.json)|10,5|15|455|6|475|485|4|154|637|

Cada envío inició exactamente un stub. Mediana de clic a ACK 16 frente a 485 ms, diferencia 469 ms. Los tres envíos con imagen registraron tres tareas largas cada uno, de 79 a 167 ms, frente a cero sin ella. En el primero hubo 11.391 lecturas instrumentadas de estilos, seis llamadas a cloneNode y un PNG de 905 × 1600 y 674.529 bytes. No inferir que seis clones equivalen a seis capturas. El prompt por stdin pasó de 5239 a 5406 caracteres JS, aparte del archivo. No son tokens. No sumar cronómetros solapados ni restar timestamps de renderer y servidor.

## Recorrido · referencias relativas a src/

|Etapa|Implementación comprobada|Qué sabemos|
|---|---|---|
|1. Entrada|editor/features/agent/Composer.tsx:76–91 y useComposerSend.ts:113–195 toman bandeja, destino y ref. Multi usa otra ruta.|La prueba empieza justo antes del clic. Escritura, IME y selección previa quedan fuera.|
|2. Contexto|editor/features/agent/prefs.ts:28–35,87–105, server/collaboration/context.ts:9–21. Se validan página, documento y hasta 12 descriptores de selección.|El coste de resolución en servidor está incluido en preparación. Descriptores no sustituyen siempre la geometría.|
|3. Escaneo|Las lecturas de herramientas disparan presence.ts. El compositor decide aparte si adjunta imagen según modo, selección, preferencias y compatibilidad.|No existe una fase de escaneo visual obligatoria antes de toda petición. No cargar los tiempos de screenshot encima del envío si no ocurrió.|
|4. Captura|services/attachments.ts:344–361, selectionCaptureTask.ts:5–38 y screenshot.ts:793–838. Se espera feedback, se calcula región y se montan vecinos, se estabiliza, se rasteriza y verifica el documento.|Mediana 455 ms de esta ruta, con codificación incluida.|
|5. Imagen|selectionRaster.ts comparte CSS, screenshot.ts:823–838 usa canvasPngBlob, libera canvas y limita tamaño con hasta 6 intentos.|El contador de toDataURL en cero no mide toBlob. Codificación y decodificación separadas pendientes. Upload de 6–9 ms.|
|6. Prompt|server/agents/turnInput.ts, prompts.ts y cli.ts:117–154. Codex nuevo recibe sistema más entrada. Resume puede evitar reenviar sistema. Agentes de equipo reciben su texto propio.|No se comprobó caché de inferencia. Comparar bytes de prompt, imagen y repetición de herramientas por separado.|
|7. Preparación|editor/services/net.ts:916–925, server/agents/runner.ts:263–407,770–832. Validación de ajustes, cola, adjuntos, skills, sesión y selección de herramientas.|ACK confirma aceptación. QueueWaitMs=0 en las seis muestras.|
|8. Conexión|runner.ts:892–919 lanza hijo, stdin y lectura JSONL. api/runtime.ts:145–228 abre conversación, MCP y stream SSE.|94–343 ms hasta startup del stub local. No hay DNS, TLS ni espera remota de proveedor en el ensayo.|
|9. Primer token|turnDiagnostics.ts:60–96 distingue inicio y primera respuesta, sendDiagnostics.ts observa mensajes del cliente.|Contenido visible u operación pueden ser la primera respuesta. No se midió TTFT real.|
|10. Razonamiento|core/agents/settings.ts:163–204 y cli.ts. Se aplica esfuerzo elegido, el valor implícito alto de esa función es específico de otro CLI individual.|Sin señal fiable de razonamiento interno. No estimar tokens ocultos ni tiempos de pensamiento.|
|11. Herramientas|core/agents/tools.ts, settings.ts y server/mcp.ts:113–159. El entorno fija firma y herramientas, las guardas del servidor vuelven a comprobarlas.|La latencia de elección es desconocida. Un agente interno no puede lanzar arbitrariamente subagentes.|
|12. Ejecución|server/agents/api/runtime.ts:198–271 procesa llamadas en serie dentro de cada respuesta, hasta 16 por paso, 40 pasos y 30 min de turno. CLI usa su propio scheduler.|La secuencia del runtime API no prueba que Codex haga lo mismo. Candidatas a solaparse solo lecturas independientes del mismo snapshot.|
|13. Resultado|server/mcp.ts transforma RPC, transcript.ts:142–168 consume eventos y editor/threadPublisher.ts envía deltas. API guarda conversación acotada al final.|Codex muestra mensajes completados según evento. El stream de texto no implica stream de escena.|
|14. Mutación|server/api/rpc.ts:882–944 y agents/teamWorker.ts:80–174. Lote directo o resultado validado al finalizar un trabajador.|[live.json](evidence/live.json) primera inserción sintética a DOM en 14,6 ms. Separada del stub de envío.|
|15. Pintura|editor/services/net.ts:1190–1250, Canvas.tsx:151–167, NodeView.tsx:26–44.|40 ms hasta dos rAF para f0. No afirmar que una respuesta del stub produjo ese dibujo.|
|16. Validación|reviewChain.ts:96–139 y deliveryVerification.ts. Revisión individual condicional. Equipos exigen criterios, revisión vigente y evidencia.|Una ronda configurada puede añadir crítico y corrección. Sin entrega verificable se detiene la corrección automática.|
|17. Persistencia|storage/documents.ts:842–897, agents/teamStorage.ts:95–116 y runner.ts:1140. Documento con debounce 250 ms, chat con 500 ms y equipos con barreras adicionales.|Ver [coste](STATE_MANAGEMENT_AUDIT.md). La entrega editorial y la durabilidad difieren.|
|18. Fin|runner.ts:1031–1044 cierra checkpoint y emite settled. teamExecution.ts:333–369 verifica antes de marcar completed.|[teams.jsonl](evidence/teams.jsonl) simula un flujo separado. No sumar tiempos de fixtures distintos como si fueran punta a punta.|

## Calidad y decisiones

- Las preferencias iniciales del producto son diseñador, revisión 1, captura y selección activas, con proveedor inicial Claude. En chat individual con dos CLI instalados el crítico puede cruzar de familia si no se pidió same. ModePicker.tsx:92–105 ofrece el cambio. runner.ts:864 excluye grupos, jueces, equipos y API de ese cruce. La instrucción OpenAI de esta sesión se respetó en el trabajo y en los mocks. Ninguna preferencia del producto fue alterada.
- El equipo repite guías, contexto y peticiones de lectura según teamPrompts.ts:45–86. Por encima de 48.000 caracteres se pierde la representación completa y se recurre a lectura paginada. [capture-repeat.json](evidence/capture-repeat.json) mide 11.463 caracteres para 69 nodos, 26.485 para 205 y 291 para 681 o 1905, con estado mínimo. La misma longitud no implica datos iguales. Las llamadas exigidas por el prompt no son un recuento de llamadas observadas.
- Probar primero resúmenes por ámbito con referencias y cachés invalidadas por revisión. Usar escenas estructuradas y lotes por secciones válidas para mostrar avances. No aplicar JSON incompleto. Distinguir propuesta temporal, verificación y commit. Determinismo para duplicar, distribuir o cambiar tokens cuando la intención sea inequívoca. Evitar otra ronda solo si los criterios ya se cumplen.
- La comparación futura requiere autorización y tope acumulado antes de usar modelos reales. Mismo conjunto de briefs por modalidad, revisión ciega de legibilidad, precisión de layout, diversidad y editabilidad, tasa de herramientas válidas al primer intento, coste total incluido retry y percentiles hasta primer cambio útil y aprobación. Registrar proveedor y versión efectivos, esfuerzo, caché declarada, fallos y abandono. Sin esos datos no se recomienda cambiar de modelo ni de presupuesto.

Fichas [captura](issues/AI-001.md), [contexto](issues/AI-002.md), [trazabilidad](issues/AI-003.md) y [proveedor efectivo](issues/AI-004.md).

## Prueba integrada y coste de conexión a herramientas

[wire.json](evidence/wire.json) añade un recorrido que comienza en el WS del editor. Se sustituye el ejecutable Codex por un proceso Node local que emite su protocolo y llama al **MCP real por stdio** con su configuración de herramientas. El MCP ejecuta jav_batch_design por HTTP sobre el servidor real. El editor recibe la revisión y se observa el frame. Sin selección automática, revisión ni inferencia. La espera de 800 ms entre grupos es del banco y queda fuera de los intervalos por encargo.

|Referencia|Hilo|Aceptación ms|Frame en DOM ms|Dos rAF ms|Inactivo ms|
|---|---|---:|---:|---:|---:|
|panel-0|tmxou034z|9|1112|1134|1191|
|panel-1|tmxou04n5|19|1584|1597|1656|
|panel-2|tmxou04no|25|1584|1597|1641|
|panel-3|tmxou04no1|25|1634|1647|1698|
|panel-4|tmxou04no2|25|1634|1647|1724|
|panel-5|tmxou04no3|25|1584|1597|1676|

Una petición aislada y luego cinco simultáneas, cada una inserta un frame y doce textos. Son hilos ordinarios independientes. Los cinco procesos estuvieron vivos a la vez. MCP tardó 529 ms en conectarse en el primero y 824–913 ms en los otros cinco, según diferencias dentro de cada hijo. El doble rAF precede al estado idle. El stub carga módulos de diagnóstico y espera el cierre del transporte. Estas cifras incluyen sobrecoste propio y no representan un límite inferior de la aplicación.

[Experimento de control](evidence/startup.json) con el mismo Node, servidor y herramienta de solo lectura, cuatro rondas alternadas por tamaño. Medianas de inicio a primera respuesta incluyendo conexión y listado de herramientas, en ms. Un cliente dio 346,8 desde fuentes y 191,3 con el bundle de escritorio cargado por Node. Cinco dieron 493,3 y 230,6 por cliente, 20 observaciones anidadas en cuatro grupos por opción. No son 20 corridas independientes. No se midió inferencia ni se cambió el camino del producto. El resultado justifica [AI-005](issues/AI-005.md) con control de vigencia y paridad de permisos.
