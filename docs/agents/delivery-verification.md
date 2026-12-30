# Evidencia de entrega y diagnóstico de turnos

El servidor distingue una entrega con lecturas actuales de una afirmación del agente. `ChatThread.deliveryVerification` es evidencia de ejecución; no es una nota estética, una aprobación humana ni aceptación nativa. Los mensajes del modelo, nombres de herramientas en el transcript, previews, adjuntos y capturas anteriores al cambio no certifican una entrega.

## Contrato y conexión

`server/agents/deliveryVerification.ts` exporta `deliverySnapshot(docId, doc, revision)` para documentos inmutables de `DocStore`. Memoriza SHA-256 por objeto COW: cada raíz depende de su contenido, la metadata de su página, variables, temas, fuentes y componentes reutilizables del documento. No guarda valores del documento en el hilo. Los cambios de dependencias globales invalidan conservadoramente todas las raíces; una edición aislada en otra raíz ordinaria no lo hace.

Las huellas se componen de propiedades e hijos; las cadenas grandes reutilizan su digest en una caché LRU de hasta 256 entradas y 64 Mi caracteres. Esto evita volver a serializar imágenes invariables cuando la validación reconstruye objetos. El coste se midió con un fixture de imágenes y ediciones repetidas; no equivale a una medición global de fluidez de la app.

`AgentRunnerOptions.deliveryTracking` solo se activa cuando están conectadas ambas observaciones:

- `observeDeliveryMutation({agent,before,after})` recibe commits confirmados del store, incluidos cambios humanos, otros agentes, deshacer y rehacer. `before` requiere documento y huellas, sin inventar una revisión previa. `after` incluye la revisión real actual. Compara raíces, registra las tocadas por el turno y revoca lecturas de cualquier entrega afectada, incluso después de cerrar su proceso.
- `observeDeliveryRead({agent,kind,rootIds,before,after,ok,preview?,objectiveDefects?,truncated?})` recibe el resultado real del RPC de captura o auditoría. El servidor resuelve documento y raíces; el cliente no declara qué revisión certifica. Capturar un hijo no acredita su raíz. La revisión debe permanecer idéntica durante la petición y las huellas deben corresponder al estado actual. Una captura fallida no vale. Los previews se ignoran. Una auditoría necesita un contador objetivo válido y no estar truncada.

La composición HTTP envuelve las lecturas, mientras que las mutaciones llegan del evento confirmado del store; ningún observer reproduce escrituras. Una edición que vuelve al mismo contenido también revoca la evidencia intermedia: los commits la invalidan y una lectura en vuelo debe mantener la revisión.

La captura incluye revisión y SHA-256 canónico del documento solicitado. El editor espera hasta 5 segundos a recibir ese snapshot, confirma el render y rechaza parches/ediciones transitorias o cambios durante la captura. Devuelve el recibo con la imagen; el servidor solo añade `renderedRevision` si coincide. Un editor antiguo puede devolver imagen, pero sin ese recibo la entrega no se certifica.

## Estados visibles

- `verified`: todas las raíces supervivientes tocadas tienen captura y auditoría actuales, y esas auditorías no reportan defectos estáticos. Significa que se completaron esas comprobaciones, no que el diseño tenga aprobación universal.
- `unverified`: falta evidencia, no existe observación conectada, la auditoría está truncada, reporta defectos estáticos o el encargo supera 256 raíces. En este último caso `scopeIncomplete: true` indica que `roots` es parcial y no permite deducir completitud de las filas publicadas. Las banderas `captured`/`audited` distinguen obtención de evidencia y resultado de calidad.
- `stale`: un cambio posterior relevante, un cambio durante una lectura o la eliminación por otra persona/agente dejó obsoleta la entrega.
- `not-required`: planificación, lectura o turno sin cambios confirmados. También una eliminación propia confirmada si no quedan raíces modificadas que capturar; sus filas llevan `removed:true`, nunca una captura inventada. Un equipo que solo produce una propuesta queda en este estado, no en `verified`.

`hasObjectiveDefects` señala incidencias de las auditorías sin atribuirlas automáticamente al encargo ni a cada raíz de una auditoría múltiple. Contraste y tokens ausentes usan la clasificación de `designEvidence.ts`; señales contextuales no bloquean por sí solas. Una incidencia preexistente fuera de alcance no da permiso para rediseñar esa parte.

Cada Crítico automático comienza con las marcas de captura y auditoría vacías y debe solicitar ambas herramientas. `reviewStep` exige evidencia vigente para publicar «El Crítico aprobó el diseño». Si falta evidencia, está obsoleta o quedan incidencias estáticas, termina con una explicación y sin programar escrituras correctivas. Las correcciones ordinarias siguen limitadas por las rondas elegidas.

Al reiniciar, una certificación guardada pasa a `stale`. Los historiales antiguos sin este campo siguen siendo legibles y no se certifican retroactivamente. La recuperación de cola, checkpoints y orquestación mantiene su régimen de pausa y no replay.

## Reutilización dentro de una ronda automática

El Diseñador puede dejar un PNG acreditado y el resultado completo de una auditoría para el Crítico automático de esa misma ronda. Cada llamada del Crítico sigue entrando por su RPC, pasa sus comprobaciones y registra una lectura con su propia identidad. Recibe el PNG original y la auditoría con sus hallazgos, limitaciones y recuentos. Las solicitudes de medidas siguen su recorrido habitual y la rúbrica del Crítico decide el veredicto con independencia de las comprobaciones estáticas.

La capacidad efímera del MCP se entrega en el entorno del turno. HTTP la lee de la cabecera del MCP local, y el runner comprueba la firma exacta, el turno activo y la herramienta permitida. Las respuestas previas requieren el mismo documento fijado al enviar, la ventana del editor y su generación, la misma revisión de DocStore, el mismo alcance y las mismas opciones. El RPC conserva diferencias entre solicitudes explícitas y ambiguas. Los resultados de capturas parciales de hijos solo sirven como lectura de esos hijos. Las huellas de todas las raíces de la evidencia se vuelven a comprobar antes de reutilizar.

Un commit invalida las entradas del documento incluso cuando solo cambia una raíz ajena o se deshace al mismo contenido. La captura y la auditoría que certifiquen una raíz deben pertenecer a la misma revisión. Una revisión distinta durante la petición, fallo, preview, captura sin recibo o auditoría truncada impide reutilizar ese resultado. Cambiar el alcance, el encuadre o las opciones, cerrar la ventana o salir al inicio lleva de nuevo a la ruta normal. Un hit representa el snapshot confirmado del documento. El renderer solo observa parches transitorios del editor cuando toma una captura nueva.

La caché privada en memoria tiene 64 entradas y un presupuesto compartido de 16 MiB de carga contabilizada. Una imagen admite hasta 6 Mi caracteres base64, y cada entrada hasta 512 KiB de metadatos, clave y huellas de un máximo de 256 raíces. Al superar el presupuesto se descartan las entradas menos recientes. Cerrar la ronda, detener o interrumpir elimina las respuestas y revoca la capacidad. Al restaurar, el servidor empieza con la caché vacía. Los resultados también pueden obtenerse de forma normal tras un descarte.

## Metadatos por turno

`server/agents/turnDiagnostics.ts` registra como máximo los últimos 20 turnos de cada hilo:

- SHA-256 de los textos efectivos enviados: stdin y sistema añadido para CLI; sistema, prompt e imágenes preparadas para API. El contenido no se copia en el registro. En Codex reanudado representa el input de ese turno, no reconstruye su conversación anterior.
- `DESIGN_CRITERIA_VERSION`, proveedor efectivo del turno, modelo/esfuerzo solicitados y modelo/esfuerzo observados solo si el stream los aporta. Para API la configuración solicitada identifica el perfil; el modelo observado proviene del evento de uso.
- Inicio, duración hasta cerrar el proceso, éxito/error/parada, llamadas y errores de herramientas (ids deduplicados; máximo 4096 por turno con `toolCountsTruncated` explícito), y estado de evidencia al cerrar ese turno.
- Deltas de tokens solo con un acumulado completo y base conocida para la sesión. Una sesión nueva empieza en cero; reanudar sin base conserva `unknown`. Un contador que retrocede conserva `reset` y no produce una resta ficticia. Más de una sesión con acumulados en un turno queda desconocido. API sin acumulados comparables mantiene tokens desconocidos. No se fabrica USD de Codex.

La verificación guardada en cada registro describe el instante de cierre; el estado actual del hilo puede volverse `stale` después. La restauración valida campos y topes; un turno que estaba `running` queda `unknown`, sin relanzarse.

`transcriptStats.ts` publica `diagnostics` con cifras agregadas de esos registros: estados, duraciones y disponibilidad de deltas. No exporta prompts, huellas, ids, títulos, adjuntos ni valores del documento. Las cifras antiguas de `verification` y `review` siguen siendo heurísticas del transcript y no certifican raíz ni revisión. No hay telemetría externa.

Los errores MCP de Codex con `result.isError:true` también cierran la herramienta como error aunque su estado de transporte sea `completed`. El diagnóstico toma bloques de texto del resultado, limita tamaño y elimina controles, ANSI, data URLs y patrones comunes de credenciales.

## Evidencia local y límites

Pruebas aisladas: `deliveryVerification.test.ts`, `turnDiagnostics.test.ts`, `reviewChain.test.ts`, escenarios nuevos de `runner.test.ts`, `threadDelta.test.ts` y `transcriptStats.test.ts`. Cubren cambios y concurrencia, raíces erróneas, previews, fallos, eliminaciones, no-op/plan, crítica sin evidencia, acumulados/reset y compatibilidad antigua. El runner usa procesos simulados; no prueban CLIs pagados, render visual real ni app empaquetada. La validez del renderer y la revisión de captura dependen además del contrato de captura del editor y del wrapper RPC.

`node --import tsx scripts/bench/delivery-reuse.ts 64` compara el mismo runner, RPC, auditor y documento sintético con y sin reuso. El bridge simulado genera y codifica un PNG RGB de 780 × 780 con zlib. Tres repeticiones de calentamiento y 64 medidas por escenario en Apple M5 (macOS arm64, Node 24.22.2). Los p95 están en milisegundos.

| Escenario | Verificación p95 | Hasta el veredicto p95 | Renders / auditorías físicas |
| --- | ---: | ---: | ---: |
| Revisión vigente, control | 40,566 | 41,645 | 128 / 128 |
| Revisión vigente, con reuso | 20,206 | 21,056 | 64 / 64 |
| Cambio de revisión, control | 37,850 | 39,094 | 128 / 128 |
| Cambio de revisión, con reuso | 36,940 | 38,562 | 128 / 128 |

Cada escenario conserva 128 lecturas lógicas de cada herramienta. En esta corrida, el p95 de verificación bajó 50,2 % en el caso elegible. El tiempo al veredicto incluye el encadenamiento simulado y excluye inferencia, transporte y raster de escritorio. La prueba de transporte usa por separado el MCP stdio y HTTP en localhost con proveedor simulado. Las pruebas `deliveryReuse.test.ts` y `deliveryResults.test.ts` ejercen aislamiento, límites, validez del resultado y veredicto.
