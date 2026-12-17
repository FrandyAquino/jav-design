# Concurrencia, propiedad y recuperación

**Sí existe paralelismo.** En el planificador de equipos se solaparon tres trabajadores en una prueba que permitía cinco. Las operaciones de escritura se aplicaron por turno. Un agente activo no implica que ya haya una escena parcial que pintar.

## Cinco hilos con herramienta real

En [wire.json](evidence/wire.json) cada hilo ordinario lanzó un ejecutable simulado y su propio MCP real, con identidad distinta. Los cinco iniciaron su conexión antes de que el primero terminara. El DOM reflejó los cinco lotes mientras los hilos todavía estaban activos. La [tabla de tiempos por referencia](AI_PIPELINE_AUDIT.md#prueba-integrada-y-coste-de-conexión-a-herramientas) distingue este caso del equipo coordinado que se analiza a continuación.

## Tres mecanismos y una distinción de identidad

1. El chat individual conserva hilo, checkpoint, cola y crítica opcional. La cola del mismo hilo espera o pide interrupción. runner.ts:263–407,655–696,770–832. No hay prueba de que un CLI externo comunique a Jav los subagentes internos de su proveedor. Un nombre compartido no identifica cada participante.
2. Los grupos, variantes y reparto usan server/agents/launcher.ts:322–349,391–458,488–529. Encolan el lanzamiento, comprueban adjuntos en secuencia y asignan zonas. sendMember se espera por miembro para arrancar, no para completar siempre su inferencia. variant.sequential sí pospone los demás hasta que termine el anterior. orchestraFlow.ts:119–142 conserva secuencias y orquestadores pausados al reiniciar. core/agents/group.ts:58–73 limita a seis activos y 50 s por espera de estado. El grupo MCP tiene reloj de 20 min. El chat no recibe herramientas de spawn recursivo.
3. Mejorar el frame seleccionado usa editor/features/agent/teamLaunch.ts:46–76. maxWorkers se deriva del número de filas y proveedor, modelo y esfuerzo de la primera. Es un equipo homogéneo para un destino fijado. teamRuntime.ts:149–184 admite un único equipo activo y hasta 20 guardados. Elige proveedor disponible y restringe presupuestos monetarios a capacidad verificable. core/agents/team.ts:45–75 fija 1–5 trabajadores, 3 por defecto al omitir opciones, 3 rondas, 1 reintento, 20 min y 300k tokens por defecto. El máximo de la UI no garantiza cinco procesos activos.

## Cronología real del ensayo local

[Traza JSONL](evidence/teams.jsonl), segunda fila, equipo que empieza por team-01ad5aab. Instrumentación sobre FixtureRunner de tests/server/agents/teamRuntime.test.ts. Tiempos de performance.now() relativos al inicio del fixture, incluida preparación. El rol de proveedor es Codex simulado. Cada tarea espera 20 ms artificiales y devuelve un cambio de nombre. Las herramientas del revisor se representan con registros del fixture, no son capturas reales.

|Hilo|Inicio ms|Fin ms|Caracteres de entrada|Trabajo|
|---|---:|---:|---:|---|
|t1|85,0|85,1|6638|Plan|
|t2|117,1|137,1|8080|Trabajador|
|t3|125,0|146,0|8080|Trabajador|
|t4|133,0|153,7|8080|Trabajador|
|t5|142,3|162,4|8080|Trabajador|
|t6|150,1|170,6|8080|Trabajador|
|t7|605,2|605,4|7685|Revisión|

El intervalo 133,0–137,1 contiene t2, t3 y t4 simultáneos. Commits observados a 199,3 / 269,1 / 338,2 / 408,4 / 480,3 ms. Última emisión 621,3 ms. El último resultado precedió al último commit en 309,7 ms. La traza no enlaza cada commit individual a un hilo, no se presupone orden de autoría. Un trabajador dio primer commit a 185,2 y última emisión a 286,5 ms en otra corrida. El coste del stub no representa una inferencia. El caso de dos trabajadores con barrera explícita está en teamRuntime.test.ts:239–309.

## Cuándo se serializa

|Punto|Garantía, evidencia y coste|
|---|---|
|Plan y asignación|teamExecution.ts:214–262 planifica antes de arrancar. Calcula ancho por niveles y reserva hasta el límite. Raíces existentes, variables, componentes, temas y dependencias se validan en core/agents/team.ts:202–299. Un frame vacío necesita crear estructura antes de repartirla.|
|Solapamiento|teamExecution.ts:265–324 coloca promesas en pending, espera Promise.race para liberar capacidad y finalmente Promise.all. Una tarea espera si no hay trabajador, no se integró su dependencia o hay ámbito incompatible. Un trabajador ocupado guardando también consume capacidad.|
|Preguntas|teamExecution.ts:49–73 encadena consultas por equipo y espera el coordinador hasta 20 veces. El trabajador que consulta puede esperar una inferencia adicional. Los demás no pasan por esa barrera salvo dependencia o revisión final.|
|Preparación|turn guarda estado antes y después de sendTeam. runner.ts:460–470 crea un hilo de lectura por turno. teamPrompts.ts:6–43 incluye objetivo, destino, árbol si cabe, variables, temas, tareas, decisiones y últimos 40 mensajes. Resumen conserva últimos 8 mensajes y decisiones. No hay evidencia de duplicación efectiva de generación por un modelo real.|
|Escritura|teamWorker.ts:80–174 valida resultado final, evidencia, URLs, alcance y vigencia. Serializa por equipo y por documento. Registra intención durable, aplica lote, espera store.flush y guarda checkpoint. teamStorage.ts:27–33,95–116 serializa registro y encadena sync/rename/sync. Medir cada barrera antes de reducirla.|
|Terminación|Una tarea entregada queda reviewing y puede desbloquear otra. Tras esperar a todas y a consultas pendientes, la aprobación exige checks por criterio, revisión estable, ausencia de correcciones y evidencia del revisor. teamExecution.ts:187–203,333–379. Un cambio humano durante revisión puede forzar otra ronda.|
|Fallos|Una dependencia fallida bloquea descendientes y puede impedir éxito global, pero una independiente puede continuar. Un bloqueo, plazo o presupuesto global afecta al equipo. teamWorker.ts:69–90,173–221 distingue reintento y aplicación previa. Una intención dudosa se reconcilia antes de repetir.|
|Parada y recuperación|teamRuntime.ts:66–99,234–296,504 y teamExecution.ts:145–169. Timeout global y espera de parada de cinco segundos. La comprobación isBusy cubre un settled temprano. El CLI ordinario no ofrece la misma garantía de plazo y puede resistir TERM. Ver [fiabilidad](RELIABILITY_AUDIT.md).|

## Decisión sobre propiedad

Mantener la exclusión final por documento. Permitir preparación paralela de subárboles disjuntos y validación final con dependencias de lectura explícitas. Cambiar layout u orden de un padre afecta a todos sus hijos. Variables, temas y componentes compartidos necesitan dueño o barrera. assertTeamFresh y assertTeamChanges en core/agents/team.ts:341–390 reducen sobreescrituras en equipo. No extrapolarlos a dos escrituras ordinarias válidas sobre la misma propiedad, donde el último lote puede dominar. La concurrencia seis es una política, no un óptimo medido. Experimentar con 1, 2, 3 y 5 participantes bajo el mismo trabajo y coste, midiendo conflictos y salida válida por minuto.

La propuesta temporal de server/api/proposalPreview.ts no es un commit ni acredita entrega. Para trabajo progresivo conviene dividir por unidades integrables y mostrar previsualizaciones reales identificadas como propuestas, sin inventar cursores o convertirlas en estado persistente. [AGENT-001](issues/AGENT-001.md) · [AGENT-002](issues/AGENT-002.md) · [LIVE-002](issues/LIVE-002.md).
