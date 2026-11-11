# Sprint 8 · aceptación restante con Codex y raster real

Ejecución del 2026-11-11 sobre `sprint8/presentar`, HEAD de referencia `4c5d3d4dced54c15b1959f87131ee44ab39fdb54`, con WIP concurrente preservado. Los dos huecos solicitados pasaron. No se cambió código del producto ni scripts compartidos, no hubo staging, commit, push, subagentes de orquestación ni modificaciones de documentos reales o credenciales.

Evidencia: [sprint8-live-20261111](../.factory/shots/sprint8-live-20261111/). Complementa [la aceptación anterior](sprint8-acceptance.md); no repite sus pruebas generales ni declara aceptación de PowerPoint/Electron.

## Aislamiento y navegador

- Servidor propio `127.0.0.1:4961`; documentos, ajustes privados y skills propios bajo `/tmp/jav-s8-live.ufv9FD/`. La instancia genera su starter incorporado; los dos documentos de prueba se crearon vacíos por RPC. No se copiaron documentos del usuario.
- `npx vite build --outDir /tmp/jav-s8-live.ufv9FD/dist` compiló el WIP actual. `JAV_DIST_DIR` apunta a ese resultado. [build.log](../.factory/shots/sprint8-live-20261111/build.log) y [hashes del dist](../.factory/shots/sprint8-live-20261111/build-dist-hashes.json); ningún archivo de `src/` tenía mtime posterior a la compilación al comprobarlo. No se usó el dist antiguo del repositorio.
- Se llamó primero `preview_status`, después `preview_open` con target `environment-port:4961`, perfil incognito y pestaña propia. Dos snapshots actuales fallaron con el error exacto `Preview automation snapshot timed out after 15000ms.`. Se cerró esa pestaña y se utilizó el fallback autorizado: Chrome headless real, perfil temporal propio, CDP 5961, viewport 1280×800. No se usó el runner `ui-shots` ni su PATH/CLI simulado para el proveedor.
- Se heredó la instalación y autenticación normales de Codex. No se leyó ni imprimió ningún secreto, no se duplicaron credenciales ni se modificó configuración global. Los ajustes privados del servidor eran vacíos y propios; fuentes en modo offline, con Geist cargada desde la caché existente. No se afirma una cuenta concreta.

## Resultados

| Caso | Resultado | Evidencia |
| --- | --- | --- |
| Brief → preparar → chat → Enviar | **PASÓ**. Brief sintético acotado, estilo Técnico; destino fijo `s8-real-codex-synthetic-brief` / `page-1`. Preparar rellenó el compositor. Se pulsó Enviar una vez en la UI normal. | `brief.json`, `pre-send.json`, `brief-ready.png`, `send-once.json` |
| Proveedor/modelo/esfuerzo reales | **PASÓ**. Un `agent:send`, un `agent:started`, un hilo Codex, modelo pedido `gpt-6.1-sol`, esfuerzo `medium`, sin prioridad solicitada, plan desactivado, permiso `design`, exportación/red/activos desactivados. La exportación la ejecutó QA por la UI, por lo que no necesitó ampliar permisos del agente. Crítica automática desactivada. El `turn_context` de la sesión exacta confirma modelo `gpt-6.1-sol`, esfuerzo `medium`, sandbox read-only y aprobación never; se extrajeron únicamente campos permitidos de esa sesión, no credenciales ni su contenido global. | `activity-and-send.json`, `agent-history.json`, `provider-runtime-observed.json`, `stream-summary.json` |
| Stream y fin del turno | **PASÓ**. Envío `17:07:58.049Z`, primer texto `17:08:03.655Z`, inserción `17:08:16.798Z`, respuesta final `17:08:24.887Z`, idle `17:08:26.295Z`: **28,25 s** hasta idle. Sin reintentos, sustitución de proveedor ni procesos adicionales de crítica. | `agent-history.json`, `browser-stream.jsonl` (binarios omitidos con hash) |
| Herramientas reales | **PASÓ**. 13 llamadas terminadas: `jav_get_state`, tres `jav_get_guidelines`, `jav_list_styles`, `jav_get_style`, `jav_find_space`, **un `jav_create_deck`**, `jav_get_nodes`, cuatro `jav_screenshot`. No se evalúa capacidad de modelo a partir de un fixture fijo: el deck fue creado por este turno real. | `agent-history.json` |
| Cuatro slides nativas y estilo | **PASÓ**. Portada, Sección, Contenido y Cierre, en ese orden, 1280×720 y x=0/1360/2720/4080. **4 frames, 6 rectángulos, 17 textos**, sin imágenes ni instancias; Geist y acento `#0057D9`, fondo blanco. Textos del brief, sin cifras o fuentes externas inventadas. Capturas revisadas: sin cortes ni solapamientos visibles en las cuatro muestras. | `generated-deck.jav`, `native-deck-summary.json`, `deck-slide-1.png`…`deck-slide-4.png`, `deck-contact-sheet.png`, `deck-final.png` |
| Firma y un solo deshacer | **PASÓ**. Una actividad de inserción firma **`Gael · Diseñador`**, resumen «Crear deck … y 3 cambios más». Un undo deja 0 raíces y un redo restaura las 4; variables conservadas. No fueron cuatro inserciones separadas. | `activity-and-send.json`, `single-undo-redo.json` |
| PPTX del deck real | **PASÓ**. Descarga UI normal a través del RPC y puente real: **4 slides, 27 formas nativas, 17 bloques de texto, 0 imágenes**. El archivo UI conservado es `generated-deck-ui.pptx`. Se conserva además una exportación RPC del mismo documento tras undo/redo, `generated-deck.pptx`. Ambas pasan el validador sin reparaciones. | `generated-deck-ui.pptx`, `generated-deck.pptx`, `pptx-summary.json`, `ooxml-generated-ui.log`, `ooxml-generated.log`, eventos de descarga |
| Cambio del MISMO documento durante raster | **PASÓ**. Fixture propio con 60 rectángulos con sombra. Exportación iniciada con botón UI. Un MutationObserver detectó el clon real de `live-effect-0`, **1 stage y 1 host** y progreso activo a `17:10:41.745Z`. Entonces envió RPC batch al MISMO docId, cambiando nombre/relleno. RPC confirmó a `.759Z`; delta de revisión 6→7 y `screenshot:cancel` del reqId 11 a `.769Z`. No se cambió documento/página ni se reemplazaron promesas o rasterizadores. | `seed_stress.py`, `stress-fixture.json`, `revision-during-raster.js`, `revision-during-raster.json`, `revision-and-download-events.json` |
| Abort sin salida parcial y limpieza | **PASÓ**. A `17:10:42.089Z`: **0 stages, 0 hosts**, progreso ausente, mismo documento activo, UI **`Exportación cancelada`**. Resultado del puente para reqId 11: `ok:false`, error exacto **`signal is aborted without reason`**. Ningún `Browser.downloadWillBegin` durante el intento abortado; sin archivo parcial ni nueva descarga. | `revision-aborted.png`, `revision-during-raster.json`, `stream-summary.json`, `revision-and-download-events.json` |
| Exportación siguiente | **PASÓ**. Sin cambiar el documento, el botón volvió a estar disponible. Inicio `17:11:01.378Z`, fin `.02.052Z`: **674 ms**. Nueva descarga completada, 0 stages/hosts y sin progreso. Archivo con **1 slide, 1 forma nativa de fondo y 60 imágenes PNG visibles**; el primer raster contiene el relleno naranja editado. Validador OOXML aprobado sin reparación. | `reexport.json`, `revision-reexported.png`, `revision-reexport.pptx`, `pptx-summary.json`, `ooxml-reexport.log` |
| Consola y procesos | **PASÓ**. Ningún `Runtime.exceptionThrown` en el registro CDP. El hilo real terminó idle; se cerraron pestañas/Chrome y procesos propios. Puertos 4961/5961 sin listeners al terminar. Esto cubre excepciones de runtime, no todos los mensajes console.*. | `stream-summary.json`, `cleanup.json`, `server.log`, `chrome.log` |

La primera descarga de deck y la reexportación del fixture usan el mismo nombre de UI `presentacion.pptx`; el navegador sobrescribió ese nombre en la carpeta temporal propia. Se archivó la segunda como `revision-reexport.pptx` y se volvió a descargar el deck ya existente para conservar `generated-deck-ui.pptx`. Esto no lanzó otro turno del proveedor ni reintentó una mutación incierta.

## Límites y trabajo pendiente

| Caso | Estado |
| --- | --- |
| PowerPoint real: abrir/editar/fidelidad de fuentes y composición | **PENDIENTE**. No se abrió ni instaló PowerPoint. OOXML y capturas del renderer no sustituyen esa aceptación. |
| Electron empaquetado, segunda pantalla, Safari/Firefox | **PENDIENTE**, fuera de esta ejecución. |
| Raster permanentemente bloqueado | **PENDIENTE de evidencia real**; conserva cobertura simulada previa. Aquí el raster real avanzaba y se abortó por revisión. |
| Suite completa, typecheck y bundle | No repetidos: sin cambios de código. Se conserva la evidencia del padre de typecheck + 3897/3897 y bundle 675812/675840; no se adjudica esa ejecución a este QA. Solo build fresco y validadores de los nuevos PPTX en este turno. |

Cambios propios: este informe y artefactos sanitizados bajo `.factory/shots/sprint8-live-20261111/`. No se editaron TASKS, AGENTS, specs ni su estado.

## Comprobación del integrador

El integrador contrastó el runtime observado, las aserciones, el undo/redo y los eventos de revisión/cancelación,
inspeccionó las cuatro capturas y volvió a abrir el ZIP de `generated-deck-ui.pptx`: cuatro diapositivas, 27 formas
nativas, 17 bloques de texto y ningún archivo de imagen. No se repitió la suite porque esta aceptación no cambió código.
