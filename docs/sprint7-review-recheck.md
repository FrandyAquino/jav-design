# Sprint 7: relectura independiente de R1–R7

**Actualización posterior del integrador:** RC1, RC2 y RC3 se corrigieron con regresiones y QA adicional;
ver `sprint7-integration.md`, `sprint7-large-export.md` y `sprint7-ide-redo-fix.md`.
El veredicto inferior corresponde al corte original; no se presenta esta nota como una nueva revisión independiente.

Fecha: 2026-11-06. Revisor: Astra, esfuerzo alto. Rama `sprint7-plataforma`, HEAD `1dd0174da57ad3583c343aabf3a9c10eaeb1e2a3`. Corte de fuentes: 17:19:53 UTC; incluye archivos sin seguimiento. Se leyeron `AGENTS.md`, `docs/sprint7-review.md` y `docs/sprint7-data-fixes.md`.

**Veredicto del alcance revisado: requiere correcciones.** Los escenarios originales tienen correcciones sustanciales y las 134 pruebas focalizadas ejecutadas pasan, pero quedan tres escenarios concretos: pérdida de un archivo externo después de publicar, instantánea IDE con bytes/revisión incompatibles y pérdida de la retención de scroll al invalidar medidas. No es un veredicto global del sprint ni un recibo CE multipersona.

Solo se escribió este informe en el repositorio. Reproducciones y registros en `/tmp`, datos temporales eliminados al terminar. Sin subagentes, commits, cambios de rama/índice, proveedores de pago ni modificaciones de documentos reales. Los scripts de QA IDE/UI y la exportación grande pertenecen a otros trabajadores y no se modificaron.

## Hallazgos accionables

### S7-RC1 · P1 · Una escritura externa posterior al rename se reconoce como propia y se pierde en el siguiente guardado

**Ubicación:** `src/server/storage/historyFiles.ts:384-388`; consumidor `src/server/storage/documents.ts:883`, comparación `:1135`.

Después de publicar el temporal, `publish` espera el `syncDir` y obtiene la firma con `lstat(file)`. Ese nombre puede contener ya otra escritura externa. `publishDoc` asocia esa firma a `hash`, que sigue siendo la huella del texto interno que intentó publicar. En el siguiente guardado, `externalChange` encuentra la misma firma y omite la lectura. La comprobación de `publish` también acepta la firma de ese archivo externo, así que lo reemplaza y elimina el `.hold` sin conservarlo: cree que era el contenido esperado.

**Reproducción ejecutada:** `/tmp/jav-sprint7-recheck-races.mts`. Se usa `DocStore` real y se interpone únicamente una barrera en `fs.promises.rename`: una vez que el rename real del `.jav` terminó, se escribe `AFTER-RENAME-EXTERNAL` antes de devolver el control al publicador. Se restaura la función y se confirma otro cambio normal. Resultado:

```text
POST_RENAME_EXTERNAL_LOSS
file: Internal-2
snapshots: Base, Internal-1, Internal-2
warnings: []
```

La reproducción comprueba también que el archivo externo estaba íntegro en disco antes del segundo guardado. No es el intervalo documentado entre el último `lstat` y dos `rename` rivales: el escritor externo actúa **después** de la publicación de Jav; la pérdida ocurre posteriormente por una identidad incoherente almacenada en memoria.

**Corrección mínima:** mantener la identidad del temporal cuyos bytes se conocen, o validar que la identidad observada después pertenece a esos mismos bytes antes de asociarla a su hash. No guardar `{ hash: interno, sig: archivo externo }`, ni desactivar la comprobación perdiendo la referencia. Ante un cambio posterior, conservarlo/rechazarlo con el flujo de conflicto normal. Añadir la barrera posterior al rename y comprobar versión/aviso, segundo guardado y reapertura.

### S7-RC2 · P1 · Guardar una instantánea con revisión posterior puede limpiar cambios que no están en los bytes guardados

**Ubicación:** `src/server/ide/bridge.ts:164-165`; consecuencia en `extension/src/provider.ts:160-161`. Escritor concurrente real: `src/server/agents/checkpoints.ts:346`, llamado desde `src/server/editor/messages.ts:850` sin el candado del RPC/IDE.

El puente hace `await store.get()` y después lee `headRevision()`. El candado protege los escritores que lo comparten, pero `CheckpointRecorder.revert` confirma por `commitIf` fuera de él. Un commit entre ambas lecturas produce texto de la revisión anterior con la revisión nueva. El evento del cambio humano lleva esa revisión nueva; después `markSaved` compara con `>` y limpia `dirty`, aunque el texto escrito no contiene ese cambio. Cerrar y reabrir puede descartarlo sin que el proveedor lo considere pendiente.

**Reproducciones ejecutadas:**

- `/tmp/jav-sprint7-recheck-races.mts`: `DocStore`, `createDocLocks` y puente reales. Se encola `snapshot` y se inicia un `commitIf` concurrente; sin sustituir `get`, `commitIf`, el candado ni el serializador. Devuelve `Internal-2` con la misma revisión que el estado vivo `CONCURRENT-CHECKPOINT`.
- `/tmp/jav-sprint7-recheck-provider.test.mts`: extiende en `/tmp` el arnés de `tests/extension/provider.test.ts`. Proveedor y `Session` reales, IPC asíncrono/ordenado simulado, puente/candados/almacén reales. Un `commitIf` se intercala al recibir `snapshot`. Aserciones finales: `live="CHECKPOINT-UNSAVED"`, `saved="Original"`, `dirty=false`. El test pasa porque fija el defecto, no porque sea comportamiento aprobado.

**Corrección mínima:** obtener documento y revisión como una pareja coherente. Por ejemplo, una lectura atómica del almacén después de asegurar la carga, o comprobar una revisión anterior/posterior a `await get` y repetir si cambió. Alternativamente, todos los escritores, incluidos los puntos de control, deben compartir la exclusión. Revisar también las revisiones devueltas por `replace` tras esperar el commit. La regresión debe exigir bytes actuales, o revisión antigua y `dirty=true`, nunca bytes antiguos y revisión nueva. Luego verificar el estado de la pestaña en el host.

### S7-RC3 · P2 · Invalidar una medida elimina también la retención del scroll

**Ubicación:** `src/editor/features/canvas/useRootCulling.ts:145-153`; invalidación `src/editor/features/canvas/cullModel.ts:273-275`.

La detección de descendientes de `measureRoot` ya encuentra el scroll bajo clipping, pero el hook utiliza `entry.keep` solamente si `depsValid` sigue siendo verdadero. Una raíz recortada de tamaño numérico y con un scroller descendiente tiene `modelBox` y `modelPaintBounds` finitas. Si está lejos de la cámara, añadir una fuente al documento invalida sus medidas (`doc.fonts` cambió), se descarta `entry.keep`, se usa la caja del modelo y se desmonta. Se pierde el scroll aunque el scroller no haya cambiado.

**Reproducción ejecutada:** `/tmp/jav-sprint7-recheck-cull.mts` empaqueta el hook actual, con hooks React/store y efectos DOM sustituidos por un arnés mínimo; ejecuta la decisión real de `useRootCulling` y sus funciones de geometría. Parte de una entrada medida con `keep:true`: montada. Cambia únicamente la identidad de `doc.fonts`: la misma raíz queda fuera del conjunto montado. No es una prueba de navegador ni una nueva medición de `scrollTop`.

```text
SCROLL_KEEP_LOST_ON_INVALIDATION {before:true, after:false}
```

**Corrección mínima:** separar la retención de estado DOM de la validez geométrica; conservar `entry.keep` mientras se vuelve a medir, o derivar la presencia de scroll del árbol expandido de forma independiente. Añadir al QA de scroll una invalidación de fuentes/componente mientras la raíz está fuera de vista; al volver debe conservar 120, con culling encendido y apagado.

## Estado de los hallazgos originales

| Hallazgo | Resultado | Evidencia y límite |
| --- | --- | --- |
| R1 · cambio externo durante preparación | **No cerrado; escenario original corregido** | Las barreras de índice, rename durante preparación y escritura en sitio en el intervalo final conservan versión y aviso. Dos conflictos paran tras dos publicaciones y dejan el último archivo externo. RC1 demuestra otra pérdida fuera del límite reconocido. |
| R2 · prevHead después de guardado completo | **Resuelto en el flujo de cierre exitoso** | Índice pendiente antes de publicar, cerrado después; restauración exacta de Base abre Base, avisa y permite undo a Internal. Índice antiguo sin `pending` se trata conservadoramente como externo. La prueba de corte ahora interrumpe realmente antes de publicar. |
| R3 · recarga externa frente a edición concurrente | **Escenario original resuelto; alcance de guardado aún no aprobado** | Revisión esperada bajo el candado y `commitIf` conservan la edición, devuelven `stale`, avisan y ensucian. Serialización de lecturas externas y revisión guardada están implementadas. RC2 impide aprobar consistencia de snapshot/guardado. El host real nuevo pertenece a QA. |
| R4 · Gemini sin finalización | **Resuelto para los casos revisados** | `finishReason` obligatorio y reconocido; razones de llamada malformada rechazadas; herramientas solo con STOP. Pruebas de parser y runtime para incompleto/SAFETY/MAX_TOKENS, con cero llamadas MCP; conservación de partes y firmas opacas en respuesta completa. |
| R5 · conversación guardada que no puede cargarse | **Resuelto para los casos revisados** | Presupuesto serializado común de 16 MiB; 17 MiB rechazados sin tocar el archivo previo; 15 MiB vuelven a abrir. Caso real de archivos con 3 capturas de 6 MiB conserva conversación anterior y nota y continúa con ella. Corrupción no inicia sesión silenciosa; errores de persistencia visibles. |
| R6 · stdin ignora timeout/señales | **Resuelto en este entorno** | Lector por eventos con AbortSignal, limpieza/pausa de stdin, carrera de aborto y comprobación antes de preparar runtime. Tres subprocess reales con tubería abierta: timeout 8, SIGTERM 143 y SIGINT 130, una línea JSON y limpieza. Windows no probado. |
| R7 · scroll descendiente bajo clipping | **No cerrado; escenario de pan original corregido** | Búsqueda de `[data-jav-scroll]` independiente del recorrido recortado. Recibo QA existente registra 120→120→120 con culling on/off. RC3 muestra que invalidar la medida descarta esa protección. |

### Historial: recuperación, limpieza y semántica de fallos

- `pending/prevHead` distingue la preparación de una publicación cerrada. Los índices antiguos ambiguos no se interpretan automáticamente como crash. Las aserciones nuevas comprueban los bytes reabiertos y undo, no solo que exista el índice.
- Los `.hold` desconocidos se convierten en versiones antes de borrarse; los conocidos se eliminan. Un fallo al conservar o cerrar deja el hold para reapertura. Se verificó por lectura el orden de actualización del índice y su borrado; las pruebas pasan para adopción de hold y ausencia de temporales al terminar normalmente.
- Las versiones externas usan `planVersionAdd`; si la cuota no permite añadirlas, se conserva copia en `damaged/`, con retención de tres. La recolección normal se hace desde referencias del índice y pasos vivos. Holds ilegibles/enormes se retienen deliberadamente; no hay aquí demostración de una cuota global para acumulación de holds tras fallos repetidos.
- Fallar el cierre del índice se registra y puede dejar `pending/prevHead` aunque el `.jav` ya esté publicado. Restaurar exactamente `prevHead` antes de otro cierre exitoso sigue siendo ambiguo; está declarado en el recibo. No se verificaron cortes eléctricos ni todos los fallos fsync/ENOSPC. `syncDir` omite los errores y no constituye confirmación universal de durabilidad.
- La carrera entre la comprobación final del nombre y un rename externo permanece: el hardlink solo retiene el inodo previo. La documentación reconoce correctamente que no es exclusión mutua. Su duración no está garantizada en «microsegundos»: intervienen llamadas asíncronas y planificación. Sin hardlinks hay menos protección. RC1 no queda cubierto por esa salvedad.

### IDE: cobertura de las correcciones

Se inspeccionaron `bridge`, `Session` y el proveedor completo: validación estricta de `expectedRevision`, `own` por identidad del objeto confirmado, lecturas externas en serie/invalidadas, ecos de guardado, guardado con edición concurrente, revertir y ready/dispose. Las pruebas existentes cubren la carrera de recarga, el descarte de lecturas antiguas y la edición durante escritura. El ready comprueba pertenencia antes/después de autorizar y absorbe el fallo del mensaje de error al cerrar; no se ejecutó otro host real para esta revisión. RC2 usa un escritor que queda fuera de la exclusión compartida, no el caso ya cubierto de dos operaciones en el mismo candado.

### Conversaciones, cancelación y secretos

Se inspeccionó el guardado por encargos completos y los formatos nativos de resultados. En cancelación, `pending` se cierra con los resultados ya completados y respuestas canceladas para el resto; la poda no corta firmas ni pares internos de un encargo. El límite de 15 MiB se comprueba entre rondas y antes del lote de herramientas; una ronda puede excederlo al acumular resultados y entonces actúa el rechazo de 16 MiB con nota explícita. No se presenta esto como un límite por cada herramienta individual.

`load` distingue archivo ausente de JSON/forma inválidos, tamaño excesivo y symlink. El runtime no emite sesión nueva ni consulta al proveedor cuando falla una conversación existente. Fallo de disco tras éxito o error se informa; cancelar mantiene `cancelado` y adjunta `persistence`. El runner actual publica `Aviso: …` como estado visible; su test pasó. La validación de archivos conserva el contenido nativo opaco y no es un validador semántico completo de cada protocolo externo.

### Composición MCP, snapshots públicos y endpoints sin clave

- **Cableado MCP anterior resuelto:** `main.ts:136-137` pasa los callbacks reales; `runner.documentsAllowedOf` consulta hilos y turno activo. Se ejecutó `/tmp/jav-sprint7-recheck-composition.mts` con `AgentRunner`, RPC y `DocStore` reales y runtime API falso (sin red). Tanto firma normal como con carácter de formato, sin depender de `chat/strict` enviados por el cliente: diseño, lectura, plan y crítico rechazados; diseñador con documentos permitido. Se revisaron además guardas de grupo/juez en fuente y pruebas existentes. No es una prueba de arranque de `main.ts` con un proveedor real.
- La suite stdio `mcp.documents.test.ts` pasó. Las funciones de permiso del runner están sustituidas en esa suite; la reproducción anterior cubre ese límite por separado. En `mcp.ts:86-92` se eliminan `agent/chat` de los parámetros y se fijan desde el entorno. Importar usa lista explícita de campos, `strict:true`, límites UTF-8, guardas de firmas Unicode y política de remotas. No apareció un escenario concreto de suplantación desde los argumentos MCP.
- **Router público integrado:** se leyó el cableado de `shares` y pasó `router.share.test.ts` sobre HTTP/router/RPC/almacén reales: snapshot antes del SPA, CSP sandbox, descarga attachment y 404 tras revocación.
- **Compatibles HTTPS sin clave:** `profileUsable` permite los tipos compatibles. OpenRouter/Gemini/Responses remotos siguen necesitando clave; permanece la excepción previa para loopback. Los adaptadores omiten Authorization/x-api-key si la clave está vacía; no fabrican un token. Cambiar la URL base sin clave nueva elimina la anterior. Pasaron pruebas de perfiles, formulario, almacenamiento privado y transporte HTTP. DNS fijado, rechazo de redirecciones y redacción de errores siguen presentes. Sin nuevas regresiones concretas de autenticación/secretos en este cambio; sin credenciales ni consultas reales a proveedores.

### Virtualización y trabajo en curso

Se inspeccionó `.factory/bench/qa-fixes.json`: 48 resultados `ok:true`, fecha `2026-11-06T15:07:29.794Z`, build `fixes-dist`. Los casos de scroll anidado on/off contienen `scrollBefore`, `scrollAway`, `scrollAfter`, todos 120. Es evidencia previa del trabajador, no QA repetido aquí ni evidencia del caso RC3. La retención nueva de raíces con `modelBox === null` protege sus medidas/imanes por permanecer montadas; no protege la raíz numérica recortada de RC3.

No se evaluó como final la exportación de 50k ni los archivos de captura en curso. No se atribuye a este informe corrección ni aceptación final de exportaciones, rendimiento de 50k, screenshots IDE o imanes en navegador.

## Validación ejecutada y reproducibilidad

Comandos desde la raíz del repositorio; todos con temporales/fixtures, sin APIs de pago:

```sh
node --import tsx --test tests/server/storage/documents.history.test.ts tests/server/ide/bridge.test.ts tests/extension/provider.test.ts tests/server/agents/api/conversations.test.ts tests/server/agents/api/runtime.test.ts tests/server/agents/runnerApi.test.ts tests/core/agents/api/adapters.test.ts tests/server/cli/e2e.test.ts tests/server/mcp.documents.test.ts tests/server/api/documentImport.test.ts tests/server/http/router.share.test.ts tests/core/agents/apiProfiles.test.ts tests/editor/features/agent/apiProvidersModel.test.ts
# 107/107; /tmp/jav-sprint7-recheck-focused.tap

node --import tsx --test tests/server/cli/stdin.test.ts tests/server/agents/api/http.test.ts tests/server/agents/api/profileStore.test.ts tests/editor/features/canvas/cullModel.test.ts tests/editor/lib/canvasMount.test.ts
# 27/27; /tmp/jav-sprint7-recheck-additional.tap

node --import tsx /tmp/jav-sprint7-recheck-races.mts
node --import tsx --test --test-name-pattern RECHECK /tmp/jav-sprint7-recheck-provider.test.mts
node --import tsx /tmp/jav-sprint7-recheck-cull.mts
node --import tsx /tmp/jav-sprint7-recheck-composition.mts
```

Las reproducciones RC1/RC2/RC3 fijan los comportamientos defectuosos con aserciones; su exit 0 confirma los hallazgos. No se deben contar como regresiones aprobadas. La prueba del proveedor dio 1/1 con `PROVIDER_FALSE_CLEAN` y el script de composición completó los cinco modos.

Se inspeccionaron las barreras y aserciones nuevas, el cambio de la prueba de corte real y las reproducciones originales disponibles en `/tmp`. La evidencia de mutación contra copias anteriores declarada en `sprint7-data-fixes.md` no se volvió a ejecutar: no se afirma que esta revisión haya reconstruido la implementación anterior. Las pruebas actuales distinguen los defectos originales por contenido, revisiones, avisos, pares de herramientas y persistencia; las reproducciones adicionales demuestran los huecos que ese conjunto aún no cubre.

No se ejecutó `npm test` completo ni typecheck; el integrador conserva los gates finales. El 3675/3675, smoke MCP y export React comunicados por el padre no se convierten en resultados propios. Windows/Linux/Intel nativos y credenciales realAPI continúan **bloqueados por entorno**, no son hallazgos de código. Sin Production ni nueva certificación visual/host.

Manifest de corte: `/tmp/jav-sprint7-recheck-source-cut.json` (SHA-256 completo de 19 fuentes). Referencias principales, prefijo SHA-256:

| Archivo | Hash |
| --- | --- |
| `src/server/storage/historyFiles.ts` | `5866e420f612` |
| `src/server/storage/documents.ts` | `20e043b1674d` |
| `src/server/ide/bridge.ts` | `296f80413ab2` |
| `extension/src/provider.ts` | `f53dbc4bfdc2` |
| `src/editor/features/canvas/useRootCulling.ts` | `35521497d0e1` |
| `src/server/agents/api/conversations.ts` | `c55a32e99e59` |
| `src/server/agents/api/runtime.ts` | `58b5f3ce5025` |
| `src/server/main.ts` | `7e63163c4071` |

Para aprobar estos alcances quedan RC1–RC3 y su regresión proporcional. Los gates nativos, realAPI y exportación/QA en curso conservan su dueño y su estado independiente.
