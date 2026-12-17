# Estado, sincronización y persistencia

## Contratos actuales

|Estado|Autoridad y granularidad|Fallo o invalidación|
|---|---|---|
|Documento|DocStore en Node. Árbol por página y referencias, snapshots inmutables, índices por identidad y deltas estructurales. El editor no es dueño de la escritura final.|core/operations/cowDocument.ts:47–102 comparte raíces para los lotes compatibles. Reemplazar un árbol grande o cambiar recursos puede ampliar validación y coste.|
|Interacción|editor/state/store.ts mantiene cámara, selección, parches y modos. canvasGesture.ts:9–36 identifica documento, página y nodos.|net.ts:1195–1232 conserva parches válidos. Un cambio de contexto o borrado invalida el gesto. No es una fusión de operaciones offline.|
|Suscripciones|state/renderStore.ts:9–35 separa oyentes de documento de nodos cambiados. Cada cambio de doc notifica a los primeros. NodeView.tsx:26–44 filtra recursos y memoiza.|Notificación no equivale a render. [Fibras](evidence/fibers.json) muestran 2 renders para edición de hoja en 10.001 y 10.001 cuando cambia tema consumido por todos.|
|Chat y actividad|threadPublisher captura y versiona por hilo. Actividad persistente de sesión y presencia efímera viajan por mensajes independientes. Equipos tienen store y generación propios.|Se transmite equipo completo en cambios relevantes. Texto sin cambios se agrupa. No usar updatedAt como orden total entre procesos.|
|Disco|documents.ts:842–897,1519–1531, docSerializer.ts y historyFiles.ts. Dirty por documento, timer 250 ms y escrituras serializadas por id. Chat se guarda con otro reloj.|La publicación comprueba head y revisión antes de limpiar dirty. Un rechazo al cerrar amenaza los pendientes de otros documentos.|
|Historial|documents.ts:56–71,691–713 y core/operations/revert.ts. Undo/redo ordinario y revert por checkpoint de encargo tienen semántica distinta.|No borrar trabajo humano intercalado. Una propuesta temporal de equipo nunca crea historial. El snapshot compacto y la versión publicada deben corresponder.|

## Del ratón o herramienta al píxel

1. Editor prepara preview y envía ops por WS, o agente pide batch por HTTP. El servidor toma el candado por documento en api/docLocks.ts. Un rechazo no envenena las peticiones futuras.
2. api/rpc.ts:882–944 ejecuta prepareBatch, guarda condiciones de equipo, ignora timestamp generado al comprobar igualdad y llama acknowledgeIf o commitIf. Si cambia la instancia de base se rechaza. Un no-op puede necesitar ACK para retirar preview, sin nueva entrada de deshacer.
3. DocStore emite change y committed. El hub usa revisión, base común y snapshots por página. Envía doc:delta al cliente alineado y doc completo al resto. Se controla presión de salida, no se asegura entrega infinita.
4. net.ts:1216–1233 descarta una base incompatible y pide snapshot. Aplica datos autoritativos con applyDocumentDelta si encaja, revalida página y gesto. La versión del hilo viaja por otra ruta. Desconectar limpia presencia y programa apertura a 1200 ms.
5. React vuelve a evaluar suscriptores afectados. Actualizar una variable usada por todo el documento no es comparable a un parche de nodo. La geometría del overlay se mide tras cambios del mundo. El archivo se publica después, excepto rutas que exigen flush.

**Riesgo de conflicto.** El candado ordena escrituras, no certifica la intención de quien leyó hace un minuto. Dos agentes ordinarios con permiso sobre la misma propiedad pueden preparar valores incompatibles y ganar el último lote válido. Las zonas de grupos y la revisión del scope de equipos limitan ese problema. Conservar comprobación sobre el snapshot inicial, cambios de contexto y confirmación antes de exportar. Una política de edición condicional para herramientas ordinarias tendría que ser compatible con clientes anteriores. No se observó un caso real de pisado en diseños de usuario.

## Medición del lote de una propiedad

[batch.json](evidence/batch.json) · Node, 12 repeticiones tras dos de calentamiento, medianas en ms. Cada columna se mide por separado. La validación completa incluye parse. No se ejecuta en cada delta.

|Nodos|applyOps|Crear delta|Aplicarlo con índice previo|Validar documento completo|
|---:|---:|---:|---:|---:|
|1089|0,93|0,51|0,01|5,76|
|13.335|2,24|0,58|0,01|63,36|
|14.771 mixtos|2,49|0,39|0,03|63,36|
|49.530|8,50|0,56|0,03|223,14|

[persistence.json](evidence/persistence.json) · cinco repeticiones, 13.335 nodos, 4,7 MB indentado y 1,5 compacto. La serialización worker bloqueó 3,21 ms de mediana con 33,53 ms de latencia. La alternativa síncrona del banco tomó 11,66 ms. Validar dinámicamente tomó 135,76 frente a 96,26 ms con compilación en este arnés. Son ensayos distintos del cuadro anterior. En el store el máximo bloqueo mediano con worker fue 3,46 ms. El trabajo no desaparece, parte se desplaza fuera del hilo principal.

[streams.json](evidence/streams.json) · seis productores ficticios, 1200 eventos en 12 s simulados y siete pares. El observador actual emitió 73 estados de 3.123.515 bytes totales frente a 1201 y 51.402.287 en el control sin agrupar. Se hicieron 1200 comprobaciones de límites en ambos. No es medición de red. Conservar esta coalescencia y medir primero el coste de los eventos que sí cambian uso o participantes.

## Criterio de integración

Conservar publicación atómica, separación entre presencia y documento, undo selectivo, límites de snapshots, verificación por firma y resync. Probar dos sockets con distinta página, mutación durante arrastre, cambio de documento mientras se captura y caída tras intención. Revisar [STATE-001](issues/STATE-001.md), [AGENT-002](issues/AGENT-002.md) y [LIVE-003](issues/LIVE-003.md).
