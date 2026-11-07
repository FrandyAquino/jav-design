# Sprint 7 · P2: capturas en el IDE real con la ventana oculta

Fecha: 2026-11-06 · rama `sprint7-plataforma` · sin commits · macOS arm64. Recibo de una corrección (P2 de
`docs/sprint7-ui-qa.md`), **no** el cierre del sprint. Sin suite completa (la ejecuta el coordinador), sin llamadas a
proveedores, sin tocar `DocStore`/`historyFiles`/`Session`, `hub.ts`, `canvasMount` ni `useRootCulling`.

## Qué pasaba de verdad (medido)

Sonda de solo lectura por CDP (`extension/test/cdpProbe.ts`, con `smoke-extension --probe`): cuando una captura falla,
la suite lee el DOM real de la ventana del host, del webview, del shell (`active-frame`) y del iframe del editor (cajas,
`display`/`visibility` de la cadena de ancestros, `visibilityState`, `innerWidth/Height`) y los editores conectados al
hub. Hallazgos:

1. **En todos los fallos `visibilityState` era `hidden` en los cuatro documentos** (workbench, webview, shell,
   editor): la ventana del host de pruebas (lanzada en segundo plano, `focused=false`) estaba tapada por otras apps.
   El hub tenía **un solo editor** (`editors: 1`) en cada sonda: no se elegía un socket equivocado, una vista oculta ni
   un cliente de prueba. El nodo nunca estaba desmontado por el culling.
2. **Cuelgue (`el editor no respondió a "screenshot" a tiempo`)**: con el iframe a 466×711 y `ide-a` montado con caja
   (144×96), la captura no terminaba. html-to-image 1.11 (`createImage`) resuelve cada imagen intermedia **dentro de un
   `requestAnimationFrame`** tras `decode()`; un documento oculto no recibe frames. Además `net.ts` encadena las
   capturas en una promesa: `screenshot:cancel` abortaba la señal, pero el paso colgado no termina y **todas las
   siguientes quedaban en cola detrás**, de ahí que el fallo durara los 45 s.
3. **«oculto o no tiene tamaño» persistente**: en esas sondas el iframe del editor medía **0×0** e incluso `<html>`
   no tenía cajas; el webview y `active-frame` sí tenían su tamaño (486×676). El editor va en otro proceso (otro
   origen) y Chromium le manda su tamaño cuando **el documento padre (el shell) hace layout**; con la ventana oculta el
   shell no pinta, así que un iframe creado o redimensionado entonces (reabrir, B abierto al lado, pestaña restaurada
   por hot exit) se queda a 0×0. Lo mismo, durante 3–30 ms, tras cada `vscode.openWith`: en la ronda 1, 11 de 30
   capturas tuvieron ese primer intento a 0×0 antes de pasar. El mensaje era falso («muéstralo»: la capa ya era visible).
   Correlación que lo sostiene (no se llegó a capturar el instante con una sonda de solo editor): con la sonda que lee
   cajas dentro del shell (lo que fuerza su layout), 0 casos persistentes en 12 ejecuciones; sin ella, 2/6 en la matriz
   y 3/6 en hot exit; con la sonda anterior, que no entraba en el shell, 1/2. Tras la corrección del shell, 0 en 18
   ejecuciones y **ningún** primer intento a 0×0 en 60 capturas.

La correlación con el build de las 14:39 no se sostiene como causa: html-to-image ya usaba `requestAnimationFrame`
antes; lo que variaba entre ejecuciones era si la ventana del host quedaba visible o tapada.

## Corrección

- `src/editor/services/rasterize.ts` (nuevo): `rasterCanvas`/`rasterPng` = `toSvg` de html-to-image (mismo clonado,
  fuentes e imágenes embebidas) + imagen esperada con `onload` y `decode()` (tope de 1 s si `decode` no llegara),
  **sin frames**; el lienzo se monta como en `toCanvas` (tamaños, `pixelRatio`, fondo, `checkCanvasDimensions`).
- `src/editor/services/screenshot.ts`: ese rasterizador en todas las capturas (nodo, región, tramos, viewport);
  `frame()` del escenario espera un frame **o 50 ms**; `nodeIn` distingue «el editor no se está pintando ahora (vista
  0×0, oculta)…» de «el nodo "x" está oculto o no tiene tamaño… (caja W×H, N rectángulos)».
- `src/editor/services/net.ts`: al cancelar (`screenshot:cancel` del servidor) la captura rechaza al momento y suelta
  la cola aunque un paso del navegador no termine nunca.
- `extension/src/html.ts` (shell): `syncFrame()` lee la caja del iframe (fuerza el layout del shell) al crearlo, en su
  `load` y cada segundo **solo mientras el documento está oculto**. Sin mensajes, orígenes, CSP ni permisos nuevos;
  `retainContextWhenHidden` sigue en `false`. Prueba en `tests/extension/html.test.ts` (además comprueba que el shell
  sigue mandando solo `ready`/`save`/`frame-error`).
- Sin recurso a capturar la página, sin reintentos que oculten el fallo: el documento oculto ahora pinta de verdad, y
  si el host no da tamaño al editor el error lo dice.

## Pruebas del editor

`scripts/qa-hidden-capture.ts` (nuevo; servidor, documentos y Chrome aislados): la pestaña del editor pasa a segundo
plano con otra pestaña activa en la misma ventana (Chrome la oculta él mismo; no se simula nada en la página), se
comprueba `hidden` y ningún frame en 1,5 s, y se piden nodo, nodo con contexto, página, nodo de otra página (escenario)
y JPEG.

| Build | Resultado |
|---|---|
| Editor sin la corrección (copia con `screenshot.ts`/`net.ts` anteriores) | **9/14**: las 5 capturas con la pestaña oculta, «el editor no respondió a tiempo» (20 s cada una) |
| Editor corregido | **23/23**: terminan en 6–161 ms, color del nodo e **idénticas píxel a píxel** a las visibles (JPEG: mismos bytes) |

Sin regresión (el rasterizador lo usan todas las capturas):

- `qa-large-export.ts --baseline <editor anterior> --skip-50k`: **17/17, una pasada = editor anterior con 0 píxeles
  distintos** (PNG 0,5/1/1,25×, JPEG, WebP, contexto 1/2×); fondo translúcido sin acumulación (Δ0); tramos ≈ una
  pasada. El 50k no se repitió: troceo y geometría no cambian y cada tramo sale idéntico.
- `qa-virtualization.ts`: 50/50.
- Enfocadas (`architecture`, `editor/services`, `editor/lib`, `server/editor`, `extension`): **223/223**.
  `npm run typecheck` y typecheck de `extension/` limpios.

Evidencia: `.factory/bench/qa-hidden-capture.json`, `qa-alpha-p2.json`, `qa-alpha-p2-baseline.json`,
`qa-virtualization-p2.json`.

## Hosts reales

VSIX reconstruido desde la fuente actual (`build/extension/jav-design-ide-0.1.0.vsix`, 106 archivos, 10,31 MB, con
`syncFrame` comprobado dentro). Cursor 3.28.7 (API 1.128.0), Insiders 1.141.0, VS Code estable 1.145.2
(`.factory/hosts/vscode-stable`). Matriz de 13 pasos con la aceptación estricta de siempre (≥ 60 % del color, ≥ 1000
píxeles visibles, captura del propio nodo, sin pasar fallos a notas). Perfiles, extensiones y documentos temporales
únicos por ejecución; nunca se cerró ni se tocó el Cursor del usuario. Todas con la ventana del host tapada.

| Ronda | Build | `--probe` | Resultado (3 hosts × dev/VSIX) | Capturas |
|---|---|---|---|---|
| repro | sin corrección | sí | Cursor 0/4 | cuelgue (rAF) y 0×0 persistente |
| 1 | rasterizador | sí | **6/6** | 30/30 |
| 2 | rasterizador | no | 4/6 | 2 fallos 0×0 persistentes (Insiders VSIX `b-edited`, estable VSIX `a-reopened`) |
| 3 | rasterizador | sí | 5/6 | 30/30 (estable VSIX falló en el paso 11, P3) |
| 4 | + shell | no | 5/6 | 30/30 (Insiders VSIX falló en el paso 11, P3) |
| 5 | + shell | no | **6/6** | 30/30 |

Hot exit real (`--hot-exit --vsix`, captura estricta del marco restaurado): antes del cambio del shell **3/6** (Cursor
×2 y estable ×1: «vista 0×0» los 45 s); después **6/6** (2 por host). ⌘S real por CDP (`--canvas-save`) tras el cambio
del shell: **5/6** en la ronda de las 16:53–17:10 (Cursor dev con las tres pulsaciones correctas pero SIGKILL del host
y una carpeta `jav-ide-*`; estable dev y VSIX con «ready»/«dirty-shift» agotados y una carpeta cada uno) y, con el
VSIX actual y el arnés corregido (SIGTERM antes que SIGKILL, quit rechazado anotado aparte), **12/12** en dos rondas
de 3 hosts × dev/VSIX (`docs/sprint7-ide-redo-fix.md`, `.factory/extension/p3-fix-evidence/canvassave-*`).

Con las dos correcciones: **12/12 ejecuciones de matriz con las 5 capturas a la primera** (dos primeros intentos dijeron
«no hay editor conectado» y pasaron a los 226/343 ms: el WS aún no había conectado) y 6/6 hot exit. Ninguna
ejecución dejó servidores `server.mjs` de la extensión ni carpetas `jav-ide-*`. Versiones con nombre, rehacer e imágenes
se cumplen en todas las ejecuciones que llegan al paso 11 sin P3.

Evidencia conservada: `.factory/extension/p2-evidence/` (`raf-hang-cursor-vsix`, `mode1-*` antes del shell,
`hot-fixed-cursor`, `matrix-fixed-stable-vsix-r5`, `p3-redo-*`); copia completa de cada ronda en `/tmp/p2-runs/`.

### P3 sigue apareciendo (para el coordinador, no tocado)

> Resuelto después en `docs/sprint7-ide-redo-fix.md`: el servidor moría (EPIPE sin oyente) al responder por un IPC ya
> cerrado justo al cerrar la pestaña, antes del `flush`. Matriz posterior 30/30 con rehacer 1 en todas.

Con la corrección de `DocStore.write` del coordinador incluida en el bundle, el paso 11 falló **3 veces en 19
ejecuciones completas** con lo mismo de antes: «la pila de rehacer sobrevivió (0); avisos: [external]» (Cursor dev en la
primera ronda tras el rasterizador, estable VSIX ronda 3, Insiders VSIX ronda 4). Siempre después de que todas las
capturas pasaran. Evidencia en `.factory/extension/p2-evidence/p3-redo-stable-vsix-r3` y `p3-redo-insiders-vsix-r4`
(`results.json · error`). No se reescribieron las pilas esperadas.

## Diagnóstico añadido (no cambia lo que se acepta)

- `extension/test/suite.ts`: cada captura guarda en `results.json · captureProbes[<nombre>]` los errores distintos
  con el tiempo desde la activación (`attempts`), cuándo pasó (`passedAtMs`), los editores del hub y la revisión, y con
  `--probe` una sonda ligera (solo el editor) al primer fallo, una profunda (shell y webview) si a los 15 s sigue
  fallando y otra al final.
- `scripts/smoke-extension.ts --probe`: host con `--remote-debugging-port` en el perfil desechable (`probe: true` en
  `summary.json`). Las rondas 2, 4 y 5 se ejecutaron sin él para que la sonda no influyera.
- Hot exit: `summary.json` registra `forced` (señales que hizo falta mandar, por fase), `exits` (código y señal reales)
  y `sessionDirsAfterPhase1`.

## P4 · Cursor y `workbench.action.quit` (límite del host)

En las 4 ejecuciones de hot exit en Cursor, `workbench.action.quit` se rechazó con «Canceled» en las **dos** fases; el
lanzador esperó 30 s y mandó **SIGTERM**, con el que Cursor terminó con código 0 (sin señal: Electron lo trató como
salida). No hizo falta SIGKILL ninguna vez y no quedaron servidores ni carpetas `jav-ide-*` (0 tras la fase 1 y al
final). Es una salida **forzada por SIGTERM**, no un quit ordenado del host; Insiders y estable salieron solos siempre.
No se reprodujo el SIGKILL de la QA anterior y no se probó a propósito la limpieza tras un SIGKILL (con él no corre
`deactivate`; el servidor sí muere por el `disconnect` del IPC, y la carpeta temporal quedaría: es de `Session`, fuera
de esta tarea).

## Límites

- La corrección del shell depende de un temporizador en un documento oculto: Chrome lo limita a 1 vez/s y, tras 5 min
  oculto, a 1 vez/min, así que tras mucho rato oculto la primera captura puede tardar hasta un minuto en tener tamaño.
- El mecanismo del 0×0 se sostiene por correlación (con y sin sonda que fuerza layout en el shell, antes y después del
  cambio), no por una sonda tomada en el instante atascado.
- La ventana del host de pruebas no se trae al frente (sin permiso de Accesibilidad); la matriz se ejecuta tapada, que
  es justo el caso que fallaba. Una persona que mira la ventana no estaba afectada.
- `docs/sprint7-ui-qa.md`, `AGENTS.md` y `TASKS.md` no se tocaron (son del coordinador). Propuesta para `AGENTS.md`
  (Comandos): `npx tsx scripts/qa-hidden-capture.ts --dist <dir>` y `smoke-extension --probe`; módulo
  `editor/services/rasterize.ts` (capturas sin `requestAnimationFrame`).
