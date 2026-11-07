# Sprint 7: revisión integrada independiente

Revisor: Astra, esfuerzo alto. Rama `sprint7-plataforma`, base y HEAD observados `1dd0174da57ad3583c343aabf3a9c10eaeb1e2a3`. Revisión del árbol de trabajo, no solo del diff de archivos seguidos. Fecha: 2026-11-06. Código y pruebas estaban cambiando concurrentemente; las líneas corresponden al corte de esta revisión.

Alcance: los ocho requisitos de `docs/sprint7-execution.md` y sus documentos de evidencia. Se excluyen las adiciones preexistentes de Sprint16 en `TASKS.md` y `documents/.attachments/`. No se modificaron código, pruebas, rama, índice ni commits. El único archivo del repositorio escrito por este revisor es este informe. Las reproducciones usan `/tmp` y carpetas temporales; no ejecutan proveedores reales. No se crearon subagentes. Esta es una revisión integrada independiente, no un recibo CE multipersona.

## Actionable Findings

### S7-R1 · P1 · Un cambio externo durante el guardado se pierde sin respaldo ni aviso

**Ubicación:** `src/server/storage/documents.ts:854-860`, `:893-924`.

`persistHistory` comprueba el archivo externo una vez, antes de comprimir/escribir instantáneas e índice. Después de esas esperas, `writeDocFile` solo vuelve a comprobar cambios externos si `historyOk` es falso. En el camino normal sobrescribe cualquier edición externa que haya llegado entretanto. Esa edición tampoco está en las instantáneas ni en las versiones automáticas.

**Reproducción ejecutada:** guardar Base, confirmar Internal y escribir un `.jav` válido con nombre `EXTERNAL-UNIQUE` al entrar en `HistoryFiles.writeIndex`, después de la comprobación externa. Tras `flush`: archivo `Internal`, instantáneas `[Base, Internal]`, avisos `[]`. La edición externa desaparece de todas las fuentes recuperables examinadas. No es necesario que falle el disco ni que haya dos servidores.

**Corrección mínima:** llevar la identidad/huella externa observada hasta la publicación del `.jav`, revalidarla después de preparar las instantáneas y conservar/reconciliar cualquier cambio antes de reemplazar. No desactivar esa comprobación cuando el historial se guardó bien. La transacción de índice y archivo debe registrar el contenido realmente desplazado; evitar presentar un mero `stat` separado del `rename` como exclusión frente a un escritor externo.

**Prueba requerida:** barrera determinista dentro de la escritura del índice/instantánea; cambiar el `.jav` desde otro escritor; comprobar que se rechaza el reemplazo o se conserva íntegramente la edición externa con aviso. Reabrir y verificar también la recuperación duradera.

### S7-R2 · P2 · Restaurar el archivo anterior desde fuera se confunde con un crash

**Ubicación:** `src/server/storage/documents.ts:911-924`, `:1085-1091`.

`prevHead` permanece en el índice después de completar correctamente la escritura del documento. Al arrancar, cualquier archivo que coincida con esa huella se considera una escritura interrumpida y se reemplaza por `head`, sin aviso. Una restauración legítima desde Git, una copia de seguridad o un editor externo puede producir exactamente esos bytes.

**Reproducción ejecutada:** conservar los bytes de Base; guardar Internal y completar `flush`; con el primer almacén ya drenado, escribir de nuevo los bytes de Base; abrir otro `DocStore`. Resultado: abre Internal, vuelve a guardar Internal y devuelve avisos `[]`. La restauración externa se ignora aunque no hubo crash.

**Corrección mínima:** distinguir una transacción pendiente de una completada; después de sincronizar el `.jav`, confirmar duraderamente el cierre de la transacción y retirar la marca de recuperación. Usar `prevHead` para recuperar solo mientras esa transacción siga pendiente. Mantener la prueba del corte real entre índice y archivo.

**Prueba requerida:** completar un guardado, restaurar exactamente el archivo anterior con Jav cerrado y reiniciar; debe abrir el contenido externo, registrar `external` y conservar undo al estado que Jav tenía. Otra prueba debe seguir recuperando `head` tras un corte real.

### S7-R3 · P1 · La recarga externa del IDE puede sustituir una edición humana concurrente

**Ubicación:** `extension/src/provider.ts:81-92`; `src/server/ide/bridge.ts:158-173`; contrato `extension/src/session.ts` de `replace`.

La extensión decide recargar según su booleano local `dirty`, pero entre esa decisión y el commit IPC puede llegar una edición desde cualquiera de las vistas o un agente. `replace` espera el candado y luego sustituye el documento entero sin `expectedRevision`. Recibir el evento `changed` mientras espera no cancela la recarga. El commit de recarga se marca `own`, por lo que tampoco produce una advertencia de conflicto. El cambio desplazado puede recuperarse por undo, pero ya desapareció del estado actual y una operación posterior de guardar publica la recarga en su lugar.

**Reproducciones ejecutadas:** (1) cargar el proveedor real con un módulo VS Code simulado e intercalar `changed(own:false)` durante `session.replace`: el estado acaba en `external`, `dirty=true`, cero advertencias; (2) ejecutar el puente real con `createDocLocks`, encolar `replace(external)` detrás de una edición humana: el puente confirma primero `epoch-1, own:false` y luego `epoch-2, own:true`, responde `ok:true` y deja el contenido externo. El doble del almacén sustituye solo el disco; se ejecutan el despacho y el candado reales del puente.

**Corrección mínima:** asociar la recarga automática a la revisión que se sabe limpia/guardada y comprobarla bajo el candado antes de reemplazar. Si cambió, conservar el documento vivo y advertir el conflicto. Serializar o descartar también lecturas externas obsoletas; no basta con comprobar otra vez `dirty` antes de enviar el IPC. La acción explícita Revertir puede tener una política distinta, pero debe quedar diferenciada.

**Prueba requerida:** editar desde la segunda vista mientras una recarga externa espera el candado; comprobar rechazo por revisión, edición humana intacta, advertencia y estado sucio correcto tanto en el proveedor como en la pestaña del host.

### S7-R4 · P2 · Gemini ejecuta herramientas de una respuesta sin finalización

**Ubicación:** `src/core/agents/api/gemini.ts:110-130`; consumidor `src/server/agents/api/runtime.ts:177-213`.

`finish()` solo exige haber recibido algún objeto. Si el servidor termina limpiamente el cuerpo HTTP antes del `finishReason`, acepta las partes acumuladas. Si hay una `functionCall`, devuelve `finish: "tool"` y el runtime la ejecuta. Los parsers Anthropic y Responses sí exigen su evento final. También una respuesta solo con texto sin finalización queda tratada como éxito por el runtime.

**Reproducción ejecutada:** alimentar un único evento Gemini con `functionCall(jav_batch_design, {ops:[{op:"delete", id:"victim"}]})`, sin `finishReason`, y llamar `finish()`. Devuelve una llamada ejecutable y `finish:"tool"`; no lanza `ProviderError`. No se ejecutó la mutación en la reproducción.

**Corrección mínima:** exigir una finalización válida del candidato y rechazar una respuesta incompleta antes de devolver llamadas. No convertir razones de bloqueo/truncamiento en éxito de herramientas solo porque haya llamadas acumuladas. Mantener intactas las firmas y partes opacas de respuestas completas.

**Prueba requerida:** streams truncados con texto y con llamada, a través del runtime además del parser: error visible, cero llamadas al MCP y continuación bien formada. Conservar pruebas de STOP, SAFETY y MAX_TOKENS.

### S7-R5 · P2 · Una conversación API que se guarda correctamente puede perderse al siguiente turno

**Ubicación:** `src/server/agents/api/conversations.ts:34-41`, `:87-90`, `:97-115`; `src/server/agents/api/runtime.ts:130-136`, `:230-234`.

`boundConversation` conserva siempre el último encargo, aunque supere 8 MiB. `save` no limita su tamaño, pero `load` rechaza archivos de más de 16 MiB. El runtime permite peticiones de 24 MiB y varias herramientas/capturas por encargo, así que esta discrepancia es alcanzable dentro de los límites admitidos. El siguiente turno obtiene `null` y empieza otra conversación silenciosamente. Además, los fallos de persistencia se silencian en `finally`.

**Reproducción ejecutada:** guardar `boundConversation` de un encargo de 17 MiB; `save` resuelve y `load` devuelve `null`. Esta prueba demuestra el contrato de disco roto, no una llamada real al proveedor. Un encargo puede acumular ese tamaño mediante resultados de herramientas e imágenes sin necesitar un prompt humano de 17 MiB.

**Corrección mínima:** establecer un mismo presupuesto serializado para escritura y lectura, incluyendo el último encargo. Aplicarlo antes de acumular respuestas irrecuperables, o compactar por unidades completas con política explícita. No descartar firmas ni pares llamada/resultado; informar cuando no se pueda persistir/reanudar en vez de simular una conversación nueva sin explicación.

**Prueba requerida:** turno con herramientas e imágenes que cruce 16 MiB pero no 24 MiB; persistir y continuar con almacenamiento de archivos real. Verificar la conservación del contexto o un error explícito previo, y comprobar que un error de disco no se oculta.

### S7-R6 · P2 · `-p -` ignora el timeout y la primera señal mientras espera stdin

**Ubicación:** `src/server/cli/run.ts:206-207`, `readStdinDefault`; `src/server/cli/main.ts:49-60`.

La lectura de stdin se espera sin señal ni carrera de cancelación. `main` instala manejadores SIGINT/SIGTERM que únicamente abortan el controlador; por tanto la señal tampoco termina la lectura pendiente. Un productor que mantenga abierta la tubería deja `jav` bloqueado sin el JSON ni el código de salida prometidos.

**Reproducción ejecutada con el proceso real:** lanzar `node bin/jav.mjs -i <temporal>/in.jav -o <temporal>/out.jav -p - --timeout 5 --json --no-browser` con stdin abierto. A los 6,5 segundos: `exitCode:null`, stdout vacío. Enviar SIGTERM: sigue vivo; stderr solo dice `SIGTERM: limpiando…`. La reproducción terminó su propio proceso con SIGKILL y eliminó sus archivos.

**Corrección mínima:** hacer cancelable la lectura de stdin y liberarla al abortar, o usar la carrera de cancelación existente con limpieza del lector. Comprobar señales ya abortadas antes de continuar a preparar el runtime. Conservar la salida estructurada y los códigos 8/130/143.

**Prueba requerida:** subprocess con stdin abierto que no emita EOF; probar timeout y, por separado, primera SIGTERM/SIGINT antes de arrancar servidor/agente. Debe terminar dentro del margen y escribir exactamente un resultado JSON.

### S7-R7 · P2 · El culling pierde el scroll de un descendiente bajo un frame recortado

**Ubicación:** `src/editor/features/canvas/cullMeasure.ts:42`, `:56-60`; decisión `useRootCulling.ts`.

`measureRoot` deja de recorrer descendientes cuando encuentra `overflow:hidden`. Eso es correcto para acotar pintura, pero también deja sin detectar `data-jav-scroll` dentro del frame. Devuelve `keep:false`; al alejar la cámara se desmonta la raíz y se pierde el scroll que solo vive en el DOM. Es habitual tener un panel desplazable dentro de un frame con `clip:true`. El comentario/documentación de que los frames con scroll permanecen montados no se cumple para este caso.

**Reproducción ejecutada:** `measureRoot` real sobre un DOM mínimo simulado con raíz recortada y descendiente `data-jav-scroll="y"`: devuelve caja finita y `keep:false`. La reproducción comprueba la decisión; no es una captura ni una prueba de navegador. El desmontaje/remontaje de `NodeView` no persiste `scrollTop`/`scrollLeft` en el modelo.

**Corrección mínima:** detectar necesidad de conservar estado DOM en todo el subárbol, independientemente del recorrido que acota pintura (por ejemplo, buscar descendientes con `data-jav-scroll` antes de omitirlos por clipping). Cubrir también las instancias expandidas.

**Prueba requerida:** navegador con scroll anidado, desplazar a una posición no cero, alejar y volver con culling; comprobar posición y contenido visible. Comparar con virtualización apagada; no basta con afirmar que el elemento vuelve a existir.

## Coverage

### Requisitos y profundidad

| Área | Cobertura realizada | Límite de esta revisión |
| --- | --- | --- |
| Historial/versión | Lectura detallada de DocStore, archivos/índice, límites, undo/redo, borrado, recuperación, restore bajo candado y respaldo previo; RPC y estado UI. Tres escenarios de archivo externos, dos defectuosos reproducidos. | Sin fault injection de todos los errores fsync/rename ni corte eléctrico nativo. UI revisada en fuente; no se declara QA visual. |
| Snapshots | Materialización y clonación, lista blanca de HTML/CSS/URLs, fuentes/iconos, CSP servida/meta, almacén privado, revocación, router y controles UI. | No se repitió Chrome ni inspección visual de todas las capturas; no se afirma ausencia absoluta de vectores CSS. No apareció un defecto concreto adicional de mutación/red en la lectura. |
| API | Cuatro adaptadores, SSE, perfiles/claves, HTTP y DNS fijado, uso, sesiones MCP, runtime, persistencia de conversación y conexión al runner/UI. | Fixtures y source review; ninguna prueba con credenciales reales. No auditoría exhaustiva de dependencias ni de cada variante de API compatible. |
| CLI | Argumentos, descriptor de entrada, identidad de salida, publicación, runtime, Chrome aislado, sesión WS, resultado/errores y bundle. Reproducción de stdin en proceso real. | No se volvió a lanzar un agente real ni render de Chrome. Las carreras de carpeta padre y todos los sistemas de archivos no se probaron exhaustivamente. |
| Extensión | Sesión por documento, save/save-as/revert/backup, IPC, frame origins, webview, trust, ciclo de vida y cambios externos. Reproducciones con proveedor y puente reales, sustituyendo host/disco. | No se volvió a abrir VS Code/Cursor. No se da por probado hot exit del host porque la suite llama directamente a backup. Dos conexiones WS no prueban por sí solas que ambas vistas pinten el cambio. |
| Escritorio | Main, navegación/descargas, lectura segura, resolución de binarios y parada, manifiestos/configuración/build de artefactos. | Lectura estática; sin otra corrida de app empaquetada ni instaladores/registro de asociaciones. Native Win/Linux/Intel siguen bloqueados. |
| MCP | Nuevas herramientas, importación estricta, límites y permisos, firmas, autoarranque, guías y conexiones RPC. Incluidos nuevos archivos sin seguimiento y suite stdio que apareció durante la revisión. | Unidad MCP seguía trabajando. No se ejecutó su nueva suite ni se atribuyen sus cambios a esta revisión; revisar el cableado pendiente indicado abajo. |
| Virtualización | Modelo de cajas, recorrido de pintura, dependencias/cache, raíces fijadas, materialización, snapshots/exports, windowing y navegación de capas; lectura de benchmark y QA. | Sin repetir benchmark ni QA de navegador. Prueba de scroll solo de decisión de montaje; transformaciones/hit testing/captura tienen cobertura de código y pruebas existentes, no certificación visual nueva. |

Los componentes nuevos, scripts de QA, fixtures y tests se incluyeron en el inventario y se inspeccionaron por contratos, casos y aserciones relevantes. La lectura fue selectiva en JSX de presentación, utilidades de harness y cuerpos de pruebas auxiliares; no equivale a una revisión exhaustiva línea a línea de esos archivos. Los archivos de alto riesgo citados arriba sí recibieron seguimiento de flujo. El anexo enumera todos los archivos de alcance y su profundidad; no se omitieron por estar sin seguimiento.

### Huecos de integración y trabajo concurrente

- **MCP, pendiente al corte:** `main.ts:133` construye `createRpc` sin `isChatAgent` ni `documentsAllowedOf`; el módulo nuevo `agents/documentAccess.ts` existe, pero el runner observado no expone el segundo callback. En `documentImport.ts:56`, la tercera guarda se omite cuando falta el callback. Las listas de herramientas sí restringen el camino normal; no describo esto como un exploit probado. El dueño de integración debe conectar la guarda y verificar el servidor compuesto, no solo un `createRpc` con doubles. Esta nota corresponde a trabajo MCP activo; no se duplica como hallazgo definitivo contra una unidad que aún no había entregado.
- **Capturas de extensión:** en el corte leído, `extension/test/suite.ts` todavía captura errores de `shot()` y los registra como texto sin fallar; las capturas no verifican píxeles del fixture. QA está corrigiéndolo según el encargo. Se registra como evidencia en revisión, no como nuevo hallazgo de producción ni como gate aprobado. Una captura de página de reserva tampoco demuestra que el nodo pedido se renderizó.
- **Imanes:** `canvasController.ts` omite raíces desmontadas sin `modelBox` exacta. La pérdida de imanes para texto/hug/grupos/instancias fuera del margen está admitida en `docs/sprint7-performance.md`. Sigue siendo una diferencia de comportamiento frente a conservar los imanes, no un bloqueo de plataforma. No se reetiqueta como hallazgo nuevo independiente.
- **50k y captura:** el documento de rendimiento registra timeout de 20 s para página completa y materialización retenida hasta que termina la captura. La corrección actual de `materialize` rechaza una espera de montaje que vence y libera esa petición; no introduce cancelación del trabajo de captura cuando vence el bridge. No se repitió el benchmark: el fallo registrado sigue pendiente de revalidar/corregir, no es un resultado nuevo medido aquí.
- **Medidas de librería/variantes:** están presentes los cambios del padre a `withMaterialized`; no se vuelven a reportar como ausentes. La suite focalizada incluye el modelo del culling, no una nueva validación visual de esas dos interacciones.

### Evidencia inspeccionada y qué demuestra

- Se leyeron los cuatro `results.json` y `summary.json` de `.factory/extension/{cursor,insiders}-{dev,vsix}`. Registran ciclo de abrir/guardar/revertir/reabrir, aislamiento de sesiones, rechazo de Origin y limpieza, con `result:ok`. Son recibos de corridas anteriores y no están vinculados al hash de todo el árbol actual. El contrato débil de capturas descrito arriba impide convertirlos en aprobación visual integrada.
- Se inspeccionó `/tmp/javcli-evidence/smoke-cli.json`: registra cero fallos y separa fixtures de agente real. Se reconoce la evidencia previa Mac ARM indicada por el padre; no se ejecutó otro turno real ni se atribuye esa evidencia a los archivos revisados después de cambios concurrentes.
- Los documentos `sprint7-*` conservan recetas de integración pendientes que ya se ejecutaron parcialmente. Se contrastaron con la fuente; su texto de estado no se tomó como prueba de que el código estaba o no conectado.
- Las pruebas de adapters prueban firmas, streaming y errores, pero las pruebas de Gemini leídas no exigen el rechazo de un fin sin `finishReason`. Las de conversación/runtime usan principalmente almacén en memoria y no descubren el desacuerdo de tamaños del almacén en disco.
- Las pruebas de historial ejercitan cambios externos antes de guardar y un crash entre índice y archivo; no cubren un cambio externo después de la comprobación ni una restauración externa igual a `prevHead` después de completar la transacción.
- `cullModel.test.ts` prueba decisiones puras y geometría. `qa-virtualization.ts` sí compara píxeles decodificados en sus casos acotados; eso no implica cobertura del scroll anidado omitido ni de exportación a 50k. No se ejecutó ese script en esta revisión.

## Validación ejecutada

```sh
node --import tsx --test \
  tests/server/storage/documents.history.test.ts \
  tests/server/ide/bridge.test.ts \
  tests/core/agents/api/adapters.test.ts \
  tests/server/agents/api/runtime.test.ts \
  tests/editor/features/canvas/cullModel.test.ts \
  tests/server/cli/files.test.ts
```

Resultado observado: **62 pruebas, 62 pasan, 0 fallos, 0 omitidas**, 3,57 s. Log local: `/tmp/jav-sprint7-review-focused.tap`. Este pase no contradice los defectos: faltan los casos de reproducción nuevos.

Reproducciones independientes, todas ejecutadas en esta revisión:

```sh
node --import tsx /tmp/jav-sprint7-review-repro.mts
node --import tsx /tmp/jav-sprint7-prevhead-repro.mts
node /tmp/jav-sprint7-ide-repro.mjs
node --import tsx /tmp/jav-sprint7-bridge-race.mts
node --import tsx /tmp/jav-sprint7-stdin-repro.mts
node --import tsx /tmp/jav-sprint7-cull-repro.mts
```

Los scripts siguen disponibles en `/tmp` para el integrador; los datos y procesos de sus fixtures se limpiaron. El repro del proveedor VS Code usa esbuild y un módulo host simulado; sus advertencias por exports de VS Code no utilizados no son errores de producción. El repro del culling usa un DOM mínimo, no un motor de layout.

No se ejecutaron `npm test` completo, `npm run typecheck`, ui-shots, nuevos builds, smoke MCP, hosts IDE ni proveedores reales en este turno: el padre conserva los gates finales. No hay commit, push ni despliegue.

## Verdict

**No listo para cerrar Sprint7.** Dos hallazgos P1 y cinco P2 reproducidos o sustentados por una reproducción focalizada requieren resolución y pruebas de regresión. La revisión no detectó un P0 confirmado.

Los gates de Windows/Linux/macOS Intel y credenciales API reales siguen **BLOCKED por disponibilidad**, y no constituyen por sí mismos hallazgos de código. Las carreras de archivo/IDE, el stream incompleto, los límites incompatibles de persistencia, stdin y scroll anidado son defectos de implementación distintos de esos bloqueos. Los puntos MCP/QA concurrentes y el comportamiento conocido de imanes/captura a 50k necesitan reconciliación final por el padre; no se han dado por aprobados.

Después de corregir: incorporar las pruebas de reproducción al lugar correspondiente, ejecutar los gates integrados autorizados y actualizar este recibo con resultados del árbol final. El padre aplica los cambios; este revisor no los aplicó.

## Anexo: inventario del alcance

Se añade abajo el inventario final obtenido con `git diff --name-only 1dd0174` y `git ls-files --others --exclude-standard`, excluyendo `TASKS.md`, adjuntos y este informe. `D` = seguimiento detallado de flujo en fuentes; `S` = inspección selectiva de integración/presentación/harness; `T` = casos/aserciones de tests y fixtures, con ejecución solo donde se indicó; `E` = documentación o configuración. Las huellas cortas permiten detectar cambios posteriores al corte; no son un commit ni una prueba de ejecución.

Corte del inventario: 2026-11-06T14:53:25.506313+00:00.

| Archivo | Estado | Lectura | SHA-256 (12) |
| --- | --- | --- | --- |
| `.claude/skills/jav-security/SKILL.md` | modificado | E | `20977aa732be` |
| `.gitignore` | modificado | E | `b9cc8bd0aed1` |
| `bin/jav.mjs` | nuevo | S | `880d129c34d1` |
| `desktop/files.ts` | nuevo | S | `d31b1c48d68f` |
| `desktop/main.ts` | modificado | S | `821a842e9e7f` |
| `desktop/menu.ts` | nuevo | S | `871028c099d9` |
| `desktop/navigation.ts` | nuevo | S | `e1da38d306ba` |
| `desktop/platform.ts` | nuevo | S | `aada4bccbcfc` |
| `docs/sprint7-cli.md` | nuevo | E | `c32743ef696e` |
| `docs/sprint7-desktop.md` | nuevo | E | `9cee2107e034` |
| `docs/sprint7-execution.md` | nuevo | E | `aa51eb48addb` |
| `docs/sprint7-extension.md` | nuevo | E | `f7f1191d1bc4` |
| `docs/sprint7-history.md` | nuevo | E | `b7c67192e8ed` |
| `docs/sprint7-performance.md` | nuevo | E | `0238e72ea57d` |
| `docs/sprint7-providers.md` | nuevo | E | `2cc961421ddc` |
| `docs/sprint7-share.md` | nuevo | E | `841e7f707655` |
| `extension/.vscodeignore` | nuevo | E | `eb0fdfa9a101` |
| `extension/README.md` | nuevo | E | `d207364560c5` |
| `extension/package-lock.json` | nuevo | E | `9acc860f88d6` |
| `extension/package.json` | nuevo | E | `88e19aa13d1b` |
| `extension/src/extension.ts` | nuevo | S | `9923f142fcf6` |
| `extension/src/html.ts` | nuevo | S | `403d7096f18d` |
| `extension/src/protocol.ts` | nuevo | S | `659e54e59eed` |
| `extension/src/provider.ts` | nuevo | D | `dc9b5d2ce1ed` |
| `extension/src/session.ts` | nuevo | D | `02cd02f5b330` |
| `extension/test/suite.ts` | nuevo | T | `02b9960756de` |
| `extension/tsconfig.json` | nuevo | E | `2c107a68a77b` |
| `package-lock.json` | modificado | E | `80be6b068b98` |
| `package.json` | modificado | E | `623195e8bc4e` |
| `scripts/benchmark-renderer.ts` | modificado | S | `fbe6c85c8664` |
| `scripts/benchmark/chrome.ts` | nuevo | S | `21db0b09fbe3` |
| `scripts/benchmark/fixtures.ts` | nuevo | S | `41ddad1377b8` |
| `scripts/benchmark/harness.ts` | nuevo | S | `8b9f451a9c67` |
| `scripts/benchmark/qaFixtures.ts` | nuevo | S | `df3106b1e790` |
| `scripts/build-cli.ts` | nuevo | S | `b5253e4eb167` |
| `scripts/build-extension.ts` | nuevo | S | `5025500cbb93` |
| `scripts/desktop-config.ts` | nuevo | S | `df44d2eef817` |
| `scripts/desktop-matrix.ts` | nuevo | S | `1c2681434cf4` |
| `scripts/package-desktop.ts` | nuevo | S | `45a66a3da786` |
| `scripts/qa-share.ts` | nuevo | S | `fb9ca4683fa3` |
| `scripts/qa-virtualization.ts` | nuevo | S | `e24e5c2584bb` |
| `scripts/shots/sprint7.ts` | nuevo | S | `9c93d8026917` |
| `scripts/smoke-cli.ts` | nuevo | S | `04a246c25bdc` |
| `scripts/smoke-desktop-packaged.ts` | nuevo | S | `ec0c28cccd63` |
| `scripts/smoke-desktop.ts` | modificado | S | `a75076de028b` |
| `scripts/smoke-extension.ts` | nuevo | S | `7530db3e208b` |
| `scripts/ui-shots.ts` | modificado | S | `7aab8e097470` |
| `skills/jav-design/SKILL.md` | modificado | E | `455522a5caf0` |
| `src/core/agents/api/anthropic.ts` | nuevo | D | `f65c74d9a701` |
| `src/core/agents/api/gemini.ts` | nuevo | D | `38a9eadd646c` |
| `src/core/agents/api/index.ts` | nuevo | D | `c177e7b8450d` |
| `src/core/agents/api/openaiChat.ts` | nuevo | D | `b8038f0b4489` |
| `src/core/agents/api/openaiResponses.ts` | nuevo | D | `085592c77c91` |
| `src/core/agents/api/sse.ts` | nuevo | D | `afb2dd854f41` |
| `src/core/agents/api/types.ts` | nuevo | D | `a796ac9a00c1` |
| `src/core/agents/apiProfiles.ts` | nuevo | D | `e32a34ea0fdf` |
| `src/core/agents/chat.ts` | modificado | S | `38943e639ac9` |
| `src/core/agents/settings.ts` | modificado | S | `f7ea6f74e040` |
| `src/core/agents/usage.ts` | modificado | S | `6cbc6f387212` |
| `src/core/export/share.ts` | nuevo | D | `8611f7a88f0a` |
| `src/core/export/shareFonts.ts` | nuevo | D | `3fe8df84e911` |
| `src/core/export/shareHtml.ts` | nuevo | D | `ff867dccfd86` |
| `src/core/model/docImport.ts` | nuevo | D | `8a4e3cd44068` |
| `src/core/model/history.ts` | nuevo | D | `f29922cc960f` |
| `src/editor/app/TopBar.tsx` | modificado | S | `0515329c6574` |
| `src/editor/app/useShortcuts.ts` | modificado | S | `1bfc9103892b` |
| `src/editor/features/agent/AgentSettings.tsx` | modificado | S | `b1f833dc0a91` |
| `src/editor/features/agent/ApiProvidersDialog.tsx` | nuevo | S | `08b8135f4436` |
| `src/editor/features/agent/apiProvidersModel.ts` | nuevo | S | `2aa6d3e09538` |
| `src/editor/features/agent/groupModel.ts` | modificado | S | `5cc4ff137fc1` |
| `src/editor/features/agent/launchModel.ts` | modificado | S | `e9b1595434de` |
| `src/editor/features/agent/prefs.ts` | modificado | S | `df1072a7ce67` |
| `src/editor/features/agent/useComposerSend.ts` | modificado | S | `4ec0979865c0` |
| `src/editor/features/agent/useGroupLaunch.ts` | modificado | S | `56c89a55d345` |
| `src/editor/features/canvas/AgentPresence.tsx` | modificado | S | `88bf3b546703` |
| `src/editor/features/canvas/Canvas.tsx` | modificado | S | `0e387384ff93` |
| `src/editor/features/canvas/Overlay.tsx` | modificado | S | `ef54c7e4d892` |
| `src/editor/features/canvas/canvasController.ts` | modificado | S | `c0459a33becf` |
| `src/editor/features/canvas/cullMeasure.ts` | nuevo | D | `c04bbf4d98d0` |
| `src/editor/features/canvas/cullModel.ts` | nuevo | D | `516c279107cd` |
| `src/editor/features/canvas/useCanvasView.ts` | modificado | S | `9961c14ef67c` |
| `src/editor/features/canvas/useRootCulling.ts` | nuevo | D | `b022b01d852d` |
| `src/editor/features/history/HistoryDialog.tsx` | nuevo | S | `168064ce7831` |
| `src/editor/features/history/VersionRow.tsx` | nuevo | S | `27f503e2a2df` |
| `src/editor/features/layers/LayerRow.tsx` | modificado | S | `6cf05e7b99bb` |
| `src/editor/features/layers/LayersTree.tsx` | modificado | S | `16fc15f73e8c` |
| `src/editor/features/layers/layerTreeState.ts` | modificado | S | `291cd08b7966` |
| `src/editor/features/layers/layerWindow.ts` | nuevo | S | `2a1b654ae30e` |
| `src/editor/features/libraries/insert.ts` | modificado | S | `a0d07cf13b31` |
| `src/editor/features/share/ShareDialog.tsx` | nuevo | S | `8828a2531d3b` |
| `src/editor/features/share/ShareRow.tsx` | nuevo | S | `6b17dc54bc1c` |
| `src/editor/lib/canvasMount.ts` | nuevo | D | `8ad824d95122` |
| `src/editor/lib/ide.ts` | nuevo | S | `bbc6875dcbf5` |
| `src/editor/services/net.ts` | modificado | S | `e4ac2ac48605` |
| `src/editor/services/screenshot.ts` | modificado | S | `44a21c5f82d0` |
| `src/editor/state/apiProviders.ts` | nuevo | S | `fa2ab1e4b3ea` |
| `src/editor/state/history.ts` | nuevo | D | `5d5f28501813` |
| `src/editor/state/share.ts` | nuevo | S | `e0211b75ba6a` |
| `src/server/agents/api/apply.ts` | nuevo | D | `0a44dee6e125` |
| `src/server/agents/api/conversations.ts` | nuevo | D | `11195483b0ee` |
| `src/server/agents/api/editorMessages.ts` | nuevo | D | `f18b87f9e343` |
| `src/server/agents/api/http.ts` | nuevo | D | `993edb10fe47` |
| `src/server/agents/api/mcpTools.ts` | nuevo | D | `0b5893a50c7d` |
| `src/server/agents/api/profileStore.ts` | nuevo | D | `de40a55596e9` |
| `src/server/agents/api/runtime.ts` | nuevo | D | `32118ba0f5d0` |
| `src/server/agents/cli.ts` | modificado | S | `fefa538fbf21` |
| `src/server/agents/documentAccess.ts` | nuevo | S | `ce8057ed2925` |
| `src/server/agents/process.ts` | nuevo | S | `cf427012718e` |
| `src/server/agents/runner.ts` | modificado | S | `9087a1eeb814` |
| `src/server/agents/turnInput.ts` | modificado | S | `d8f109bd0592` |
| `src/server/api/documentImport.ts` | nuevo | D | `88163f5cf920` |
| `src/server/api/guidelines.ts` | modificado | S | `a1eb2fc79819` |
| `src/server/api/rpc.ts` | modificado | S | `a22fb6b2f252` |
| `src/server/api/shareRpc.ts` | nuevo | D | `eb9819a5066f` |
| `src/server/api/versionsRpc.ts` | nuevo | D | `04e46403da76` |
| `src/server/cli/agent.ts` | nuevo | D | `e45216767b88` |
| `src/server/cli/args.ts` | nuevo | D | `2b8ff8241e4f` |
| `src/server/cli/browser.ts` | nuevo | D | `89a28536c148` |
| `src/server/cli/errors.ts` | nuevo | D | `51d0086ac30c` |
| `src/server/cli/files.ts` | nuevo | D | `5d4b1bae3c3d` |
| `src/server/cli/image.ts` | nuevo | D | `97644b5daa16` |
| `src/server/cli/main.ts` | nuevo | D | `e62b6c0155b3` |
| `src/server/cli/run.ts` | nuevo | D | `67a9cfa521f7` |
| `src/server/cli/runtime.ts` | nuevo | D | `b035a93a02f6` |
| `src/server/cli/session.ts` | nuevo | D | `86190fb4966a` |
| `src/server/editor/messages.ts` | modificado | S | `ce6beab16745` |
| `src/server/http/router.ts` | modificado | S | `e288ad71b8ae` |
| `src/server/http/share.ts` | nuevo | S | `3955a7c21a10` |
| `src/server/http/static.ts` | modificado | S | `df101552b20c` |
| `src/server/ide/bridge.ts` | nuevo | D | `603ebac39484` |
| `src/server/ide/framePolicy.ts` | nuevo | D | `2a0c14df776c` |
| `src/server/main.ts` | modificado | S | `2b69483b16b1` |
| `src/server/mcp.ts` | modificado | S | `16a368b26948` |
| `src/server/share/snapshot.ts` | nuevo | D | `c6cd0d024898` |
| `src/server/share/store.ts` | nuevo | D | `01a4f5c5fe21` |
| `src/server/storage/documents.ts` | modificado | D | `4c154c2edeb0` |
| `src/server/storage/historyFiles.ts` | nuevo | D | `822d2cf8a679` |
| `src/server/storage/historyIndex.ts` | nuevo | D | `74986407294e` |
| `tests/core/agents/api/adapters.test.ts` | nuevo | T | `f74a5c4f6550` |
| `tests/core/agents/api/sse.test.ts` | nuevo | T | `43146d85c6bb` |
| `tests/core/agents/apiProfiles.test.ts` | nuevo | T | `44b5d006aec6` |
| `tests/core/export/shareFonts.test.ts` | nuevo | T | `8aa9b13f81d7` |
| `tests/core/export/shareHtml.test.ts` | nuevo | T | `f4a622182cc9` |
| `tests/core/model/docImport.test.ts` | nuevo | T | `1cf5e6c7ab7e` |
| `tests/core/model/history.test.ts` | nuevo | T | `1811c29e1a94` |
| `tests/desktop/builderConfig.test.ts` | nuevo | T | `2fd98b537e1a` |
| `tests/desktop/platform.test.ts` | nuevo | T | `56364a1af986` |
| `tests/editor/features/agent/apiProvidersModel.test.ts` | nuevo | T | `c309e80d1d53` |
| `tests/editor/features/canvas/cullModel.test.ts` | nuevo | T | `611c1f7a5c2e` |
| `tests/editor/features/layers/layerWindow.test.ts` | nuevo | T | `bafabb86d476` |
| `tests/editor/lib/canvasMount.test.ts` | nuevo | T | `3aa4b73ead35` |
| `tests/editor/state/apiProviders.test.ts` | nuevo | T | `332c8f20863d` |
| `tests/editor/state/history.test.ts` | nuevo | T | `bd2cfcb5790f` |
| `tests/editor/state/share.test.ts` | nuevo | T | `fd4399d53752` |
| `tests/extension/html.test.ts` | nuevo | T | `a0640d6a2091` |
| `tests/extension/protocol.test.ts` | nuevo | T | `0fd6f679cedb` |
| `tests/extension/session.test.ts` | nuevo | T | `874da565d877` |
| `tests/fixtures/api/fakeMcp.ts` | nuevo | T | `516e75f97e5d` |
| `tests/helpers/shareFixtures.ts` | nuevo | T | `d03dbc9215fb` |
| `tests/server/agents/api/http.test.ts` | nuevo | T | `d3f3a70bcf0d` |
| `tests/server/agents/api/mcpTools.test.ts` | nuevo | T | `2af6f639cc2f` |
| `tests/server/agents/api/profileStore.test.ts` | nuevo | T | `6a3b170679a7` |
| `tests/server/agents/api/runtime.test.ts` | nuevo | T | `35903c54c5fd` |
| `tests/server/agents/assetsSecurity.test.ts` | modificado | T | `b7fb7a98e36e` |
| `tests/server/agents/process.test.ts` | nuevo | T | `eda47d23d277` |
| `tests/server/agents/runnerApi.test.ts` | nuevo | T | `c8d653d70ded` |
| `tests/server/api/shareRpc.test.ts` | nuevo | T | `348ea595054e` |
| `tests/server/api/versionsRpc.test.ts` | nuevo | T | `be9de4fd08e2` |
| `tests/server/cli/agent.test.ts` | nuevo | T | `6b065ef07ece` |
| `tests/server/cli/args.test.ts` | nuevo | T | `47c7e52846b7` |
| `tests/server/cli/e2e.test.ts` | nuevo | T | `b0fe98bdfae8` |
| `tests/server/cli/files.test.ts` | nuevo | T | `1997d863043c` |
| `tests/server/cli/fixtures/fake-agent.mjs` | nuevo | T | `00005aeb2e92` |
| `tests/server/cli/runtime.test.ts` | nuevo | T | `dadebb50ed2d` |
| `tests/server/editor/messages.history.test.ts` | nuevo | T | `09b88dede061` |
| `tests/server/http/router.share.test.ts` | nuevo | T | `fd76220a11d6` |
| `tests/server/http/share.test.ts` | nuevo | T | `c1c3d08f8792` |
| `tests/server/ide/bridge.test.ts` | nuevo | T | `6b09dc1e9c49` |
| `tests/server/ide/framePolicy.test.ts` | nuevo | T | `3a0aadb9bde5` |
| `tests/server/mcp.documents.test.ts` | nuevo | T | `daba376936eb` |
| `tests/server/share/store.test.ts` | nuevo | T | `150dd9466b93` |
| `tests/server/storage/documents.history.test.ts` | nuevo | T | `be5f8c820cfd` |
| `tsconfig.json` | modificado | E | `7b64e01a9e6d` |
