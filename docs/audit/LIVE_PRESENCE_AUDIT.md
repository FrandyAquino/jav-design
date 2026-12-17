# Qué ve realmente el usuario

Hay dos caminos principales de presencia. Reconstruirlos permite separar tres problemas distintos. Algunas acciones nunca tienen destino visual, otras llegan tarde y otras quedan sustituidas antes de que la pantalla pueda mostrarlas.

|Tramo|Agente ordinario|Equipo coordinado|
|---|---|---|
|Origen|server/mcp.ts:48,113–119 usa firma de proceso. Un host que comparte MCP no aporta identidad interna adicional.|runner.ts:787 usa participantId. teamExecution.ts:107 pone reading al iniciar un turno, incluso antes de usar una herramienta.|
|Trabajo|HTTP pasa por router.ts:65–70. Solo tras éxito llama onRpc. Un batch puede publicar doc antes o después de presencia por su canal propio.|teamWorker.ts:80–117 espera una respuesta JSON completa. editing se emite al intentar integrar. La propuesta no pasa por un batch HTTP de agente.|
|Publicación|agents/presence.ts:8–36,106–131 tiene lista de acciones, descarta sin firma, persona y unchanged. main.ts:426 lanza reporte asíncrono y descarta error. Hasta 40 ids, 12 frames, 8 s de lectura o 15 s de edición.|teamRuntime.ts:110–132 clona estado y emite un destino compartido. teamThreadUpdates.ts:15–33 emite por hilo, estado, uso o latido sobre evento. No es un reloj que garantice cursor continuo.|
|Transporte|EditorHub.broadcast. Sin secuencia de presencia ni replay inicial. 32 MiB pendientes fuerzan terminación del cliente lento en hub.ts:212–225.|main.ts:196,443–449 reenvía team:state al conectar, separado de doc y agent:thread.|
|Recepción|net.ts:1311–1317 ignora otro documento, depura y reemplaza por nombre. Se borra al cambiar documento o desconectar.|net.ts:1412 y state/teams.ts:9–21 comprueban generation y updatedAt. teamModel.ts:11–27 conserva equipo activo conocido aun superado expiresAt. Un evento con la misma fecha no lleva secuencia adicional.|
|Geometría|AgentPresence.tsx:107–135 excluye entradas con frameId o de equipo. Si no tiene ids ni posición previa, no hay cursor. El seguimiento en 262–325 elige la presencia más reciente.|TeamPresenceOverlay.tsx:16–72 agrupa nombres por frame, recorta contra ancestros y viewport. Primer participante determina color de borde. El overlay se limpia al desconectar.|

## Pruebas de atribución

- [live.json](evidence/live.json) guarda timestamps de un único reloj del navegador. En 24 lecturas alternadas de uno y cinco frames, WS a cambio DOM dio p50 10,2 ms, p95 16,9 y máximo 18,2. En la ráfaga siguiente entraron 25 mensajes en unos 26,5 ms de emisión y solo se observaron tres estados no vacíos con f0, f3 y f4. Hay 25 eventos en el receptor. El DOM no es un registro histórico. No se demostró pérdida TCP, tampoco que los tres estados llegaran al monitor.
- searchNodes devolvió cinco aciertos y cero marcas para la firma nueva. El reportero omite results. Dos clientes externos sin nombre usan la misma firma, lo que puede ocultar al primero incluso sin ráfaga. Esta última conclusión es estática sobre el MCP y reproducida solo en el tramo de sustitución por firma, no mediante dos clientes nativos externos.
- [teams.jsonl](evidence/teams.jsonl) contiene taskId distintos y el mismo frame f. La lectura de equipo se muestra en el padre. Los cambios se vuelven editables cuando pasa el lote de cada trabajador y se publica la revisión. El texto o el estilo provisional dentro de un JSON incompleto no tiene representación válida.
- En el primer par de [s50000.json](evidence/s50000.json), presencia a 4758,4 y delta a 4776,3 ms. No usar llegada de presencia como prueba de que el nodo existe. Riesgos de reordenamiento entre caminos asíncronos y de eventos durante cambio de documento. No se verificaron duplicados de transporte.
- La desconexión hecha por live.mjs permitió recuperar RECUPERADO vía snapshot a 6221,3 ms del reloj de la página. Sin marcas heredadas. Hilos y actividad tienen rutas de recuperación independientes. No se midió reanudación durante streaming de proveedor real.

## Requisitos de producto y propuesta

|Función|Actual|Propuesta comprobable|
|---|---|---|
|Nombres, color, cursores|Roles o huecos de grupo, cursor con destino cuando corresponde, miembros agrupados. Externos con rol coincidente comparten color.|Clave opaca por sesión y participante, nombre corto, icono y patrón secundario. Puntero solo si existe posición real. Para tareas sin posición, insignia de ámbito.|
|Marcos y selección|Bordes, flashes por cambio y marcas por equipo. No hay selección humana de cada agente en el contrato ordinario.|Un contorno por ámbito y detalle por subárbol validado. No fabricar una selección ni convertir actividad en selección del usuario.|
|Acciones y progreso|Texto de acción, chat, estado del equipo y criterios. Conteo terminal y actividad por commits.|Separar asignación, llamada activa, propuesta, entregada, guardada, revisada, error y detenido. Sin porcentajes de razonamiento.|
|Seguir, detalle, historial|Seguimiento de última presencia, acceso a chat de participante y actividad de cambios. Overlay pointer-events-none, sin detalle interactivo propio.|Selector de participante y detalle accesible desde lista lateral y teclado. Cancelar seguimiento al mover cámara. Historial efímero de hasta 200 acciones, sin payloads.|
|Recuperación|Documento e hilos versionados. Presencia ordinaria volátil.|Secuencia por sesión, fase terminal y revisión opcional, vencimiento local defensivo y snapshot de activos. Indicar discontinuidad cuando no haya historial. No relanzar tareas.|

Separar un registro de eventos acotado de la proyección visual por frame. Actualizar solo el conjunto de marcas afectadas, reutilizar geometría y limitar a un dibujo por rAF. Ninguna escritura de documento o historial para mover una marca. Revalidar visibilidad y procedencia por documento y página. [LIVE-001](issues/LIVE-001.md) · [LIVE-002](issues/LIVE-002.md) · [LIVE-003](issues/LIVE-003.md) · [UX-002](issues/UX-002.md).
