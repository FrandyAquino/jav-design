# Sprint 7 · P3: el rehacer se perdía al cerrar en el IDE real

Fecha: 2026-11-06 · rama `sprint7-plataforma` (base `1dd0174`) · sin commits · macOS arm64. Esto corrige P3 de
`docs/sprint7-ui-qa.md`. **No** cierra el sprint. No ejecuté la suite completa (es del coordinador) ni llamé a
proveedores.

## Síntoma

Receta del paso 11 del host: versión «Hito IDE» por WS → editar → guardar → deshacer → guardar → cerrar todo →
reabrir la misma URI. El índice cerrado traía 17 pasos de deshacer y 0 de rehacer, con `head` = el estado anterior al
deshacer. Al reabrir aparecía el aviso `external` y se perdía el rehacer. Antes de esta tarea pasaba en 3 de 19
ejecuciones completas.

## Causa (verificada)

Hice dos cosas para encontrarla: más trazas en el host y una reproducción determinista fuera de él.

1. **Traza en el host.** Añadí diagnóstico, que no cambia ninguna aserción:
   - `Session.exit` guarda código, señal y si hizo falta SIGKILL.
   - `DocStore` acepta la opción `trace`, que solo activa la sesión IDE: registra abrir, guardar, guardado, deshacer y
     rehacer con la revisión, una huella corta y el tamaño de las pilas, más qué quedaba pendiente al hacer `flush`.
   - `main.ts` registra el motivo del apagado y «guardado».
   - La suite escribe `history-close-diagnostics.json`.

   En la primera ejecución con esta traza (VS Code estable, modo dev) P3 se reprodujo
   (`.factory/extension/p3-fix-evidence/before-fix-stable-dev/`). El servidor salió con **código 1, sin señal y sin
   SIGKILL**, 156 ms después de cerrar. La traza termina en `deshacer … deshacer 16 rehacer 1`: no hay
   `apagado (…)`, ni `flush`, ni `guardar`. Es decir, el proceso murió antes de empezar a apagarse. En la ejecución
   buena, en cambio, aparecen `apagado (disconnect)`, `flush: pendientes [documento]`, `guardar … rehacer 1` y
   `apagado: guardado`.
2. **Reproducción determinista.** Servidor real y `Session` real: una petición IPC en vuelo (`frame`, `status` o
   `snapshot`) seguida de `dispose()` en el mismo tick. Sale con código 1 **30 de 30 veces**, con esta traza:

   ```
   at target._send (node:internal/child_process:948) … at reply (bridge) …
   Emitted 'error' event on process instance at: node:internal/child_process:952 { code: 'EPIPE', syscall: 'write' }
   ```

Esto es lo que ocurre en el host. Al cerrar la última pestaña, `panel.onDidDispose` llama a `syncFrames()`, que manda
`frame` por el IPC. Justo después, `JavDocument.dispose` → `Session.dispose` desconecta el canal. El servidor contesta
con `process.send(message)` **sin callback**. Si el canal ya está cerrado, Node no lanza la excepción en esa llamada
(el `try/catch` del puente no servía de nada): **emite `error` en `process`** en un tick posterior. Nadie escuchaba
ese evento, así que se convertía en una excepción no capturada y el servidor salía con código 1 antes de
`shutdown()`/`flush()`.

El paso 11 deshace y cierra en menos de 250 ms, que es el plazo del guardado diferido. Por eso el deshacer solo podía
llegar al diario en el `flush` del apagado, y ese `flush` nunca se ejecutaba. Que fallara solo a veces dependía de
quién ganaba la carrera: la respuesta a `frame` o la desconexión.

Descarté estas otras explicaciones con datos:

- **SIGKILL por gracia agotada:** `forced: false`, y salió en 156 ms.
- **Una escritura vieja que pisara el diario:** la traza no tiene ningún `guardar` después del deshacer.
- **La limpieza de «sucio» de `DocStore.write`:** el arreglo del coordinador funciona; aquí no llegó a haber escritura.
- **Una recarga externa:** no aparece ningún `replace`.
- **Un rehacer fantasma:** la actividad del WS solo muestra «Deshacer».

## Corrección

`src/server/ide/bridge.ts`:

- Todo `channel.send` lleva callback. Así, un error del canal (EPIPE, `ERR_IPC_CHANNEL_CLOSED`) llega al callback en
  vez de emitirse en `process`. Un canal roto significa que la extensión se fue, así que lanza el `shutdown()` de
  siempre, con `flush`, igual que `disconnect`.
- El puente escucha `error` en el canal como red de seguridad. Lo registra y apaga ordenadamente. Sigue escuchando
  después de `dispose`, para que un error tardío del canal no tumbe el proceso a mitad del `flush`.
- La interfaz `IdeChannel` ahora exige `send(message, callback)` y `on`/`off("error")`.

No cambian protocolo, mensajes, permisos, esquemas, CSP, el candado por URI ni `getVersioned`. Tampoco cambian el
diario pendiente/cerrado, `hostCopy`, ni lo hecho antes para cambios externos y P2.

Diagnóstico permanente (pequeño y sin rutas ni contenido; solo en la sesión IDE):

- `DocStoreOptions.trace` en `src/server/storage/documents.ts`.
- Traza de apagado en `src/server/main.ts`.
- `Session.exit` (`SessionExit`) en `extension/src/session.ts`.
- En `extension/test/suite.ts`: `history-close-diagnostics.json`, `historyReopenLogs` y la actividad del WS.

Los registros siguen saliendo por `Session.logs`, que ya quitaba las rutas de la sesión y del historial.

Arreglé dos fallos del arnés de ⌘S (`scripts/smoke-extension.ts --canvas-save`) que salieron al conciliar la
evidencia de P2:

- Al agotar el plazo, el lanzador mandaba SIGKILL directamente. Sin `deactivate`, quedaban carpetas `jav-ide-*`. Ahora
  hace lo mismo que hot exit: SIGTERM a los 30 s, SIGKILL solo si el host sigue vivo 10 s después, y las señales
  enviadas quedan en `summary.forced`.
- El conductor marcaba `fail` cuando Cursor rechazaba el último `workbench.action.quit` («Canceled», P4), aunque todas
  las comprobaciones ya hubieran pasado. Ahora ese rechazo se guarda en `summary.quit` y no cambia el resultado. Las
  aserciones de ⌘S, Ctrl+S y Mayús+⌘S son las mismas.

## Pruebas: fallan antes, pasan después

Las dos pruebas nuevas fallan con el `send` anterior (comprobado restaurando temporalmente el código anterior del
puente) y pasan con la corrección:

| Prueba | Antes | Después |
|---|---|---|
| `tests/extension/sessionRedo.test.ts` (3 casos: `frame`/`status`/`snapshot` en vuelo + `dispose`; servidor real; exige salida con código 0 sin SIGKILL, índice cerrado con `head` = deshacer y rehacer 1, reapertura sin avisos con rehacer 1 y rehacer que funciona) | **0/3** (EPIPE, código 1) | **3/3** |
| `tests/server/ide/bridge.test.ts` · «canal cerrado con una respuesta en vuelo…» (canal falso que falla como Node: callback o `error`) | **✖** | **✔** (12/12 en el archivo) |

Pruebas enfocadas: `tests/extension/*.test.ts tests/server/ide/*.test.ts tests/server/storage/*.test.ts
tests/server/api/versionsRpc.test.ts tests/architecture.test.ts` → **181/181**. `npm run typecheck` y el typecheck de
`extension/` están limpios.

Una prueba de estrés local con el flujo del paso 11 (60 iteraciones, deshacer y cerrar en tiempos ajustados, pasos ya
en disco y un suscriptor) no reproducía P3. El factor que faltaba era la petición IPC en vuelo, y es justo lo que
cubre la prueba nueva.

## Hosts reales

VSIX reconstruido desde la fuente actual con `scripts/build-extension.ts --vsix` (107 archivos, 10,8 MB). Hosts:
Cursor 3.28.7 (API 1.128.0), Insiders 1.141.0 (/Applications) y VS Code estable 1.145.2 (`.factory/hosts/vscode-stable`).
Perfiles, extensiones y documentos son temporales y aislados en cada ejecución. Nunca toqué el Cursor del usuario.
Corrí la matriz de 13 pasos con la aceptación estricta de siempre y la ventana del host tapada.

| Ejecución | Resultado |
|---|---|
| Antes de la corrección (con traza) | estable dev **✗ P3** (código 1, EPIPE) · estable VSIX ✓ |
| **Matriz tras la corrección**: 5 rondas × 3 hosts × dev/VSIX | **30/30 ✓** (13 pasos cada una) |

Datos de las 30 ejecuciones (`history-close-diagnostics.json` y `results.json`):

- `redoAfterReopen = 1` y sin avisos al reabrir en las 30.
- Versión «Hito IDE» presente en las 30.
- Las 5 capturas estrictas en las 30, incluida la imagen reabierta.
- Servidor de la sesión con código 0, sin SIGKILL y con `apagado: guardado` en las 30.
- **En las 30, el `flush` del apagado encontró el documento pendiente**, es decir, la ventana de la carrera estaba
  abierta, y lo guardó con `rehacer 1`. Motivo del apagado: 18 por `disconnect` y 12 por SIGTERM.
- Ninguna ejecución dejó servidores de la extensión ni carpetas `jav-ide-*` (`leftoverServers 0`,
  `leftoverSessionDirs 0`).

Antes de la corrección fallaban 3 de 19, así que 30/30 cubre esa tasa de sobra. Si el fallo siguiera en 3/19, la
probabilidad de no verlo en 30 ejecuciones sería de alrededor del 0,6 %.

⌘S real por CDP (`--canvas-save --vsix --stable`), con el VSIX actual:

| Ronda | Resultado |
|---|---|
| Arnés anterior | 5/6 (Cursor dev: ⌘S, Ctrl+S y Mayús+⌘S correctos, pero SIGKILL del host y 1 carpeta `jav-ide-*` transitoria) |
| SIGTERM sin el arreglo del conductor | Cursor 0/4 (`Canceled` del quit marcado como fallo; las tres pulsaciones correctas) |
| **Arnés corregido, ×2** | **12/12**: Cursor `forced [SIGTERM]`, `quit: rechazado: Canceled`, código 0; Insiders y estable `quit: aceptado`, sin señales; 0 servidores y 0 carpetas |

## Limpieza

- Borré dos carpetas `jav-ide-*` antiguas de `$TMPDIR` (16:55 y 17:04). Antes de borrarlas comprobé que solo
  contenían el documento de prueba «Prueba ⌘S canvas»: eran restos de las rondas de ⌘S anteriores con SIGKILL.
- No toqué dos procesos `node server.mjs` del 31 de octubre (cwd `/tmp/codexfake` y `/tmp/claudefake`). No son de
  esta extensión ni de esta tarea.
- Quité las pruebas de estrés temporales.
- Evidencia en `.factory/extension/p3-fix-evidence/` (160 KB): `before-fix-stable-dev`, tres ejecuciones corregidas
  (`after-*`), `matrix-summary.txt` y los `summary.json` de ⌘S. Copia completa de cada ronda en `/tmp/p3-runs/`.

## Límites

- **Un SIGKILL real** del servidor o del host sigue perdiendo los pasos del último intervalo de 250 ms. Ya estaba
  documentado en `sprint7-ide-history.md`; las versiones con nombre ya están en disco.
- **Cursor y `workbench.action.quit` (P4).** Cursor lo rechaza («Canceled»). Los arneses lo cierran con SIGTERM, que
  sale con código 0 y ejecuta `deactivate`. Es una salida forzada por señal, no un cierre ordenado, y se anota así.
- **Cobertura de la red de seguridad.** El listener de `error` del puente solo cubre el canal IPC. Otras excepciones
  no capturadas del servidor siguen sin `flush`, como en la app y el escritorio. No añadí un manejador global.
- **Documentos del coordinador.** `docs/sprint7-ui-qa.md` (P3/P4), `AGENTS.md` y `TASKS.md` no los toqué.
  Propuesta: marcar P3 como resuelto con este documento y añadir a `AGENTS.md` que `DocStoreOptions.trace` y
  `Session.exit` existen solo para diagnóstico del IDE.
- **Plataformas.** Windows, Linux e Intel nativos, igual que las claves de API externas, siguen siendo bloqueos
  aparte.
