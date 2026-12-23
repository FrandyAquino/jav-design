# Diagnóstico local del envío

El compositor normal registra hasta 50 envíos en memoria del renderer, con el mismo UUID que viaja en `agent:send` y vuelve en su recibo. Se consulta en DevTools de la aplicación de producción:

```js
window.javSendDiagnostics.snapshot()
```

La API es de solo lectura y devuelve copias independientes. El diagnóstico usa la conexión local del editor y señales acotadas del MCP. No envía analítica. No contiene prompts, nombres de adjuntos/documentos, imágenes, respuestas, errores, hashes de contenido, modelos, credenciales ni tokens. Recargar el renderer pierde el registro local. Los grupos/equipos no pasan por este diagnóstico del compositor normal.

## Lectura de las medidas

Todos los valores son milisegundos enteros obtenidos con `performance.now()`. Nunca se restan relojes de procesos diferentes.

| Campo local | Significado |
|---|---|
| `captureMs` | Trabajo de captura automática, incluida carga de su módulo; `null` si no empezó. Una duración no garantiza que la captura terminara bien. |
| `uploadMs` | Subida de esa captura; `null` si no empezó. No incluye adjuntos manuales ya subidos antes del clic. |
| `preparationMs` | Trabajo local fuera de captura/subida, incluido esperar el primer paint. |
| `sentMs` | Inicio de preparación → entrega al transporte WS. |
| `ackMs` | Inicio → recibo `agent:started` o `agent:queued` con el ref exacto. No acredita respuesta del modelo. |
| `responseObservedMs` | Inicio → recepción en el renderer de un turno cuyo servidor ya observó contenido real. Incluye publicación/WS; no es tiempo de pintura. |

`status` distingue `preparing`, `pending`, `accepted`, `queued`, `rejected`, `cancelled` y `unknown`. Un envío sin confirmación tras 20 s aparece como desconocido al consultar; una desconexión también lo vuelve desconocido. Un ACK tardío puede confirmarlo. Un error tardío no revoca un ACK previo. Cancelar por cambio de contexto conserva la recuperación existente del borrador; estos registros nunca reenvían mensajes. Una captura agotada puede continuar como envío sin captura según el comportamiento existente.

`server` aparece cuando llega el turno correlacionado por `sendRef`. Solo contiene `turnId` y duraciones:

| Campo del servidor | Significado |
|---|---|
| `preparationMs` | Validación/carga del envío, contexto y construcción del turno antes de comenzar su diagnóstico. Incluye volver a cargar skill/imágenes al desencolar. |
| `queueWaitMs` | Espera del mensaje en cola o interrupción, separada de preparar su turno; cero en envío directo. |
| `providerStartupMs` | Inicio del diagnóstico del turno → init observado (`thread.started` de Codex o `system/init` de Claude). API no informa un init equivalente: queda `null`. No mide solo creación del proceso. |
| `firstResponseMs` | Inicio del diagnóstico del turno → primer texto no vacío del asistente o actividad de herramienta reconocida. Init, ACK, uso, mensajes de error y sesión API no cuentan. `null` si no ocurrió. |

El reloj del turno empieza antes de invocar el CLI/runtime. `firstResponseMs` incluye startup: **no sumar ambos campos**. Los clientes antiguos sin UUID siguen funcionando, pero no se correlacionan. El cliente del editor aporta únicamente el `ref` existente. El servidor registra sus propios tiempos y obtiene la ventana del WebSocket que recibió el envío. La correlación sigue al objeto del mensaje en cola, nunca al texto ni al último turno del hilo. Las críticas/correcciones posteriores no se atribuyen como primera respuesta del envío original.

Las medidas históricas viajan en `turnDiagnostics` por snapshots y deltas existentes, con un tope de 20 turnos por hilo. Los tiempos históricos se restauran con validación numérica; `sendRef` se descarta al reiniciar para no vincular un recibo nuevo con trabajo restaurado. La cola restaurada conserva su pausa y resultados inciertos no se repiten.

## Primer cuadro editable

`visual` muestra el resultado del turno original. Los tiempos ausentes quedan en `null`. `firstEditableFrameMs` solo aparece cuando el editor observa el cambio.

| Campo | Reloj | Significado |
|---|---|---|
| `processSpawnedMs` | Servidor | Inicio del turno → evento de creación del proceso CLI. |
| `runtimeStartedMs` | Servidor | Inicio del turno → invocación local del runtime API. |
| `mcpConnectedMs`, `mcpListedMs` | Servidor | Recepción de la señal MCP de inicialización y de la primera respuesta a `tools/list`. Son tiempos de observación en el servidor y el orden puede verse afectado por transporte. |
| `firstRpcMs` | Servidor | Inicio del turno → primer RPC Jav admitido con la identidad efímera del turno. Incluye lecturas. |
| `writeRpcStartedMs`, `committedMs` | Servidor | Entrada al RPC que confirmó el primer cambio candidato y confirmación en DocStore. La diferencia mide el tramo de escritura, incluida la espera de su candado. |
| `publishedMs` | Servidor | Inicio del turno → publicación del delta exacto al socket de origen. |
| `receivedMs`, `appliedMs` | Editor | Inicio del envío → aceptación del delta por secuencia y aplicación al store local. |
| `firstEditableFrameMs` | Editor | Inicio del envío → comprobación visual de una capa del cambio en el lienzo. |

`ref`, `server.turnId`, `visual.documentKey`, `visual.pageKey` y `visual.toolCallId` son identificadores opacos. `headRevision` es la marca de DocStore y `revision` es la secuencia del editor cuando el documento está activo. Los localizadores de página y de capa solo se usan al comprobar el lienzo y se excluyen del informe. La correlación MCP usa un identificador efímero por turno que no concede permisos. Se retira al detener o cerrar el turno y nunca se guarda con la conversación. El RPC conserva su identidad a través de operaciones asíncronas. Una firma de agente, una preview o una publicación ajena no generan evidencia del turno.

El hub adjunta la observación solo al WebSocket de origen y cuando el delta corresponde exactamente al antes y después de la escritura. El renderer compara hasta 24 candidatos con el DOM previo y observa el montaje, retirada o mutación cuando hay intersección con el lienzo visible. Espera dos callbacks de animación y comprueba que el documento, la página y la revisión sigan vigentes. La búsqueda termina tras 650 ms y no mueve la cámara ni fuerza el montaje de raíces fuera de pantalla. Cambios de recursos, contenido diferido o geometrías complejas pueden quedar sin testigo. La observación en la aplicación aproxima un cuadro visible. El arnés verifica también los píxeles de su fixture sintético.

`visual.status` distingue `pending`, `observed`, `outside-view`, `hidden`, `other-page`, `superseded`, `resync`, `cancelled`, `disconnected`, `unobserved`, `no-change` y `turn-error`. Una revisión coalescida, una resincronización por snapshot y un render con parches locales carecen de la prueba requerida. La recepción puede medirse aunque la observación visual falle. Un envío en cola sigue ligado al socket original. Una reconexión o recarga no recrea evidencia.

## Comprobación

Los CLI reciben identificadores efímeros de diagnóstico y entrega mediante variables del entorno. Claude Code resuelve las referencias de `--mcp-config` y Codex reenvía los nombres de `env_vars` al MCP y los excluye de la shell. La comprobación local con Claude Code 2.1.353 y Codex 0.177.4 usó perfiles temporales, valores de prueba y un MCP de diagnóstico con la red bloqueada. Ambos entregaron los dos valores al proceso de prueba. Esta comprobación cubre el arranque del transporte, sin inferencia ni autenticación con proveedores.

```sh
npm run build
node --import tsx scripts/benchmark-first-frame.ts --mode matrix
```

La matriz abre un servidor, un perfil de Chrome y un documento sintético por escenario. Un CLI falso emite init y usa el MCP stdio de Jav para leer e insertar un frame. El arnés comprueba el color esperado mediante una captura del canvas e inyecta 240 ms por separado antes de la conexión MCP, dentro del RPC de escritura y en los callbacks del renderer. También comprueba solo lectura, lote sin efecto, cambios de otro WebSocket, un nodo fuera del área visible, la señal de ventana oculta y restauración de secuencia por snapshot. El informe JSON queda en `.factory/prompt-performance/first-frame.json`. Para probar un caso individual, usa `--mode base|connect|write|render|move|read|noop|foreign|offscreen|hidden|resync`.

El escenario `--mode move` cambia el contenedor de una capa sin modificar sus propiedades. El servidor comprueba las listas de hijos modificadas y el editor observa el cambio de elemento o de padre visible. El arnés contrasta los píxeles del destino antes y después.

Las pruebas de `canvasChanges`, `sendDiagnostics`, `sendObservation`, `netChat`, `hub.documents`, `turnDiagnostics` y `runner` verifican etapas, refs solapados, atribución de RPC, cancelación, socket de origen, revisión, cola y primera respuesta distinta de init. `selectionCaptureTask` y `deliveryLedger` conservan las regresiones de aborto, subidas tardías y recuperación del envío. La latencia del proveedor afectado y el comportamiento de la aplicación empaquetada requieren evidencia de esas ejecuciones.
