# Diagnóstico local del envío

El compositor normal registra hasta 50 envíos en memoria del renderer, con el mismo UUID que viaja en `agent:send` y vuelve en su recibo. Se consulta en DevTools de la aplicación de producción:

```js
window.javSendDiagnostics.snapshot()
```

La API es de solo lectura y devuelve copias independientes. No hace sondeos ni envía analítica. No contiene prompts, nombres de adjuntos/documentos, imágenes, respuestas, errores, hashes de contenido, modelos, credenciales ni tokens. Recargar el renderer pierde el registro local. Los grupos/equipos no pasan por este diagnóstico del compositor normal.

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

El reloj del turno empieza antes de invocar el CLI/runtime. `firstResponseMs` incluye startup: **no sumar ambos campos**. Los clientes antiguos sin UUID siguen funcionando, pero no se correlacionan. El handler usa únicamente el `ref` existente; no acepta tiempos ni campos de diagnóstico enviados por el cliente. La correlación sigue al objeto del mensaje en cola, nunca al texto ni al último turno del hilo. Las críticas/correcciones posteriores no se atribuyen como primera respuesta del envío original.

Los campos opcionales del servidor viajan en `turnDiagnostics` por snapshots/deltas existentes y conservan el tope de 20 turnos por hilo. Los tiempos históricos se restauran con validación numérica; `sendRef` se descarta al reiniciar para no vincular un recibo nuevo con trabajo restaurado. La cola restaurada conserva su pausa y resultados inciertos no se repiten.

## Comprobación

Las pruebas de `sendDiagnostics`, `netChat`, `turnDiagnostics` y `runner` verifican etapas, refs solapados, texto idéntico en cola, ACK/rechazo, desconexión y primera respuesta distinta de init. `selectionCaptureTask` y `deliveryLedger` conservan regresiones de aborto, subidas tardías y recuperación. El harness de producción puede leer el snapshot tras un envío y seleccionar por el `ref` del WS, sin habilitar hooks especiales. Un CLI simulado solo demuestra la instrumentación y correlación; no mide latencia de un proveedor real ni aceptación nativa.
