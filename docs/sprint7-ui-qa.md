# Sprint 7 · QA integrada de la interfaz y del IDE

**Actualización del integrador:** este recibo conserva los fallos originales. P1 se corrigió y repitió en
`.factory/shots/s7-api-focus-fix/` y `s7-lazy-final/`; P2 en `sprint7-ide-capture-fix.md`; P3 en
`sprint7-ide-redo-fix.md` (30/30 ejecuciones, más 6/6 con el bundle final). P4 sigue siendo el límite de quit de
Cursor, con salida por SIGTERM declarada. Estado de entrega actual: `sprint7-status.md`.

Fecha: 2026-11-06 · rama `sprint7-plataforma` · sin commits · macOS arm64. Es un recibo de QA, **no** el cierre del
sprint. Sin suite completa (la ejecuta el coordinador). Sin claves de API (ninguna llamada a un proveedor real).
Windows, Linux e Intel nativos: bloqueados por disponibilidad.

## Qué se probó (resumen)

| Área | Resultado |
|---|---|
| Editor (24 estados `s7-*`: historial, snapshots, proveedores por API, IDE) | 23 pasan; **1 falla** (defecto de producción P1) |
| Regresión Sprint 6 (54 estados: capas, lienzo, notas/pizarra, ajustes, exportación, documentos, paleta) | 54/54, 0 comprobaciones fallidas, 0 errores de JavaScript |
| IDE en hosts reales, matriz de 13 pasos (3 hosts × desarrollo/VSIX) | **No estable**: pasa a ratos; dos fallos intermitentes de producción (P2, P3) |
| IDE · ciclo de versiones duraderas (paso 11) aislado, `--history-only` | 12/12 (3 hosts × dev/VSIX × 2 rondas) |
| IDE · ⌘S / Ctrl+S reales dentro del canvas (CDP al iframe) | 6/6 (3 hosts × dev/VSIX) |
| IDE · hot exit real (restaurar tras cerrar el host) | Insiders ✓, Stable ✓, Cursor ✗ en la última ejecución (P3) |

Hosts: Cursor 3.28.7 (API 1.128.0), VS Code Insiders 1.141.0 de `/Applications` (no el `code-insiders` del PATH, que
apunta a una app vieja) y **VS Code estable oficial 1.145.2**, descargado a `.factory/hosts/vscode-stable`
(`codesign --verify --deep --strict` correcto; ejecutable `Contents/MacOS/Code`, no `Electron`; CLI
`Contents/Resources/app/bin/code`). El host estable es opcional: `--host stable` o `--stable`.

## Defectos de producción encontrados (los dueños del código deciden)

**P1 · Diálogo «Proveedores por API» no devuelve el foco** (`src/editor/features/agent/ApiProvidersDialog.tsx:59,74-77`).
Se abre desde un elemento del menú de modelo; el menú se desmonta, `opener.current` ya no está conectado
(`back?.isConnected`) y tras Esc el foco queda en `BODY`. Reproducción: `s7-api-open` (Esc tras abrir). Historial y
Snapshots devuelven el foco a su botón de la barra. La aserción se mantiene (no debilitada): sigue fallando.
Corrección mínima: guardar como destino la píldora `[data-rung]` (que sigue montada) o enfocarla al cerrar.

**P2 · Captura de un nodo visible falla de forma intermitente** (`src/editor/services/screenshot.ts:466`, `nodeIn`).
En el host real `screenshot {id:"ide-a"}` responde «el nodo "ide-a" está oculto o no tiene tamaño; muéstralo antes de
capturarlo» durante los 45 s completos de reintentos, con la pestaña activa y el servidor conectado
(`ventana con foco=false, activa=true`). El elemento existe pero `visible(el)` es falso: persistente, no transitorio.
Aparece en el paso 2 (`a-edited`), el 10 (`a-reopened`) y en la captura del marco restaurado tras hot exit (Cursor).
Frecuencia: con el build de las 13:56 (anterior al cambio de `screenshot.ts` de las 14:39) **0 fallos en ~10
ejecuciones**; con builds posteriores, ~1 de 3 a 5 de 6 según la ronda. Correlación con el trabajo en curso de la
exportación grande/mosaico; no se atribuye aún causa (¿culling/montaje de raíces con la ventana sin foco?). Las
capturas siguen siendo aceptación estricta (píxeles del color del nodo, sin recurso al viewport, sin tolerar fallos);
no se debilitó nada. Evidencia: `.factory/extension/<host>-<modo>/results.json` (campo `captures`/`error`).

**P3 · Un deshacer reciente puede no llegar al historial duradero al cerrar** (flujo del IDE, `DocStore` + `Session`).
Receta: versión «Hito IDE» por WS → editar → guardar → deshacer (WS `undo`) → guardar → cerrar todo → reabrir la misma
URI. En ~1 de 4 ejecuciones del flujo completo (y varias en la matriz) el diario cerrado trae **17 pasos de deshacer y 0
de rehacer** en vez de 16 y 1: el deshacer no se escribió, la reapertura ve el archivo ≠ `head`, muestra el aviso
`external` y la pila de rehacer se pierde. Aislado (`--history-only`) 12/12 pasan: depende de la carga/tiempo
(flujo con 17 pasos previos, a ~1 s del cierre). La documentación (`sprint7-ide-history.md`) promete escritura en el
guardado diferido **o en el flush del apagado**; el flush del apagado parece no cubrir ese último paso en la carrera.
Evidencia mínima y comparable: `.factory/extension/history-flake/` (`fail-run2-*` vs `pass-run3-*`, índice tras
cerrar y vista tras reabrir). La aserción del host sigue estricta (`la pila de rehacer sobrevivió`).

**P4 · Cursor no sale con `workbench.action.quit` en la ventana de hot exit** (host, no Jav). El comando se rechaza
con «Canceled» y el proceso no termina; el lanzador espera 30 s y envía SIGTERM/SIGKILL (se registra en
`hungQuits` del `summary.json`). Con SIGKILL se pierde el `deactivate` y la carpeta temporal `jav-ide-*` queda (los
procesos del servidor sí mueren por el `disconnect` del canal): observado en ejecuciones anteriores, limpiado a mano.
Insiders y estable salen solos.

**Cosmético (P5).** El `<select>` «Tipo» del formulario de proveedores corta la etiqueta («Compatible con OpenAI (Chat
Com…») en 1600 px. Captura `s7-api-https-form.png`.

Corregidos por el coordinador durante esta QA: Esc con la confirmación de borrado abierta cerraba todo el diálogo de
proveedores (ahora cancela solo la confirmación; `s7-api-saved` pasa), estado «Sin clave (opcional)» y texto específico
de IDE en Compartir.

## Editor: estados `s7-*` (`scripts/shots/sprint7.ts`, registrados en `scripts/ui-shots.ts`)

Entrada real por CDP (ratón, `Input.insertText`, teclado), nunca llamando al estado interno; semillas por RPC;
documentos «S7 …» temporales y borrados al terminar; servidor y Chrome aislados, `JAV_PRIVATE_DIR` temporal; ninguna
llamada a un proveedor (los perfiles apuntan a `example.invalid`/127.0.0.1; la clave es el centinela
`S7_SENTINEL`).

- **Historial** (`s7-history-open|create|confirm|delete|light|reduced`): abrir con foco inicial y Tab atrapado en
  ambos sentidos, Esc y clic fuera; crear (nombre vacío no crea; repetir nombre crea otra versión); restaurar con
  confirmación (foco en «Cancelar», Esc cancela solo la confirmación), versión automática «Antes de restaurar…», ⌘Z
  deshace la restauración y **revisión vieja rechazada** (editar y confirmar a la vez: «El documento cambió desde que
  abriste el historial…», sin tocar nada); renombrar en línea y borrar; índice en disco coherente; claro (12 textos,
  0 con contraste < 4,5:1) y «reducir movimiento».
- **Snapshots** (`s7-share-open|created|download|revoke|error|font-offline|resources|light|reduced`): aviso «solo
  este equipo», crear/ver/descargar/revocar, congelado, 404 uniforme tras revocar; error por imagen remota;
  **`s7-share-resources`** (nuevo): imagen `data:`, icono, fuente y texto; el HTML descargado lo trae todo dentro (sin
  red, `/api`, scripts ni `attachment:`), no cambia tras borrar la imagen y editar, el segundo snapshot sí y con
  otra revisión, `bytes` del servidor = bytes del archivo, y la vista se pinta en Chrome (píxeles de la imagen
  contados en el PNG de la captura, fuente cargada, `<svg>`). En el IDE el texto es el específico (`s7-ide-share`).
  Hallazgo conocido: con la fuente por defecto Inter y `JAV_FONTS_OFFLINE=1` sin caché la creación se rechaza con el
  motivo (el diálogo sigue usable).
- **Proveedores por API** (`s7-api-open|form|saved|https|key|light|reduced`): formulario, URL inválida y http remoto
  bloqueados; perfil local con clave vacía (archivo privado 0600 sin clave); **`s7-api-https`** (nuevo): endpoint
  compatible por HTTPS con clave vacía se guarda y la fila no dice que haya clave (`keyConfigured:false`), Gemini y
  OpenAI (Responses) siguen exigiendo clave, http remoto sigue bloqueado; editar/borrar con confirmación; clave
  centinela: campo de contraseña, ningún mensaje WS (propio ni difundido), DOM, almacenamiento ni documentos la
  contienen, guardar sin clave la conserva y «Borrar la clave» la quita.
- **IDE** (`s7-ide-save-key`, `s7-ide-documents-guard`): iframe `?ide=1` tras un proxy de prueba; TopBar sin
  Documentos/Nuevo; ⌘S y Ctrl+S con teclado real se cancelan y envían `jav-ide:save` una vez, Mayús+⌘S no; con un
  input enfocado también; fuera del iframe ⌘S no se intercepta; `?ide=1` de primer nivel no activa el modo IDE.

Correcciones al script durante la QA (defectos de la prueba, no de producción): ⌘A por CDP en macOS no selecciona sin
`commands: ["selectAll"]` (el texto se mezclaba con el valor por defecto); la vista del snapshot trae además el botón
«Descargar HTML» (el archivo canónico es la descarga); contar píxeles dentro de la página del snapshot no resolvía
(se decodifica el PNG en Node); el contraste del diálogo vacío (4 textos) se audita ahora con el formulario abierto
(13 textos, 0 bajos). Las capturas intermedias `s7-api-saved-row`, `s7-api-key-edit` y `s7-api-https-form` se
guardan con nombre propio (la final del estado se tomaba tras limpiar).

Capturas inspeccionadas a mano: `s7-share-resources(-view)`, `s7-api-https(-form)`, `s7-api-key-edit`,
`s7-history-confirm`, `s7-share-error`, `s7-ide-canvas`, `s7-ide-share`: contenido real (marco azul con texto, rect,
imagen magenta, icono, diálogos completos), sin diálogos vacíos ni lienzos en blanco. Artefactos:
`.factory/shots/s7-integrated/` (+ `report.json` con `errors:[]`, `failures:[P1]`), `…/sprint6-regression/`,
`…/ide-run/`.

## IDE en hosts reales (`extension/test/suite.ts`, `scripts/smoke-extension.ts`)

VSIX reconstruido desde la fuente actual (`build/extension/jav-design-ide-0.1.0.vsix`, 106 archivos, 10,3 MB; sin
parche en el bundle: `attachIdeBridge` está en `main.ts`).

Matriz de 13 pasos (`smoke-extension.ts --vsix [--host …]`): abrir con iframe y WS, CSP `frame-ancestors` exacto, WS
con Origin ajeno rechazado (1008); editar **por el mismo WS que el canvas y comprobar que la actividad se firma «Tú»**;
guardar; imagen subida y insertada por la ruta del editor (`/api/attachments` + `ops attachment:`), el servidor la
sustituye por `data:`, se captura (píxeles magenta) y el `.jav` guardado la lleva incrustada y sin referencias a la
sesión — **la afirmación anterior de «adjuntos perdidos» no se sostiene para imágenes insertadas así: sobreviven a
guardar, cerrar y reabrir**; dos documentos aislados (puertos, pids e instancias distintos; B sin guardar no toca el
disco); dos vistas; 7 mensajes de webview mal formados e IPC roto rechazados; copia de seguridad y revertir; cambio
externo con el documento limpio; **recarga externa concurrente con ediciones del canvas** (regresión RC2/R3 real: 4
desfases, la edición **nunca** se pierde; 0/15/60 ms → «edición conservada, recarga rechazada» y sucio; 150 ms →
recarga + edición); cerrar todo (servidores y carpetas fuera); reabrir y capturar; y el paso 11.

Se eliminó el salvo de capturas: cada una activa su pestaña, exige píxeles visibles del color del nodo conocido
(≥ 60 %, ≥ 1000 visibles) y, si no, falla con el último error real del editor más el contexto del host (foco, pestañas).
Sin fallback a la captura de página.

**Paso 11 · versiones con nombre duraderas** (receta de `docs/sprint7-ide-history.md`): versión «Hito IDE» por WS
`history:request create` → editar → guardar → deshacer → guardar → cerrar todo → reabrir la **misma URI** → la versión
está, la pila de rehacer sobrevive, rehacer/deshacer/restaurar funcionan (restaurar es deshacible) → cerrar. Se exige
`owners/` vacío, `data/.jav-history/documento/index.json` en `globalStorage`, carpeta de clave solo con
`data`+`owners`, la clave sin el nombre del archivo, y que la carpeta temporal y el servidor desaparezcan. El historial
en `globalStorage/history` es estado duradero esperado: la comprobación de fugas del smoke solo cuenta `jav-ide-*` en
`$TMPDIR` y procesos `server.mjs`, nunca `globalStorage`.

Resultados (la matriz completa es la de la última ronda; ver P2/P3 para los fallos intermitentes):

| Host | desarrollo | VSIX |
|---|---|---|
| Cursor 1.128.0 | ✗ P3 | ✗ P2 |
| Insiders 1.141.0 | ✓ 13/13 | ✗ P2 |
| VS Code estable 1.145.2 | ✗ P3 (4 repeticiones del flujo: 3 ✓, 1 ✗) | ✗ P2 |

Antes del cambio del paso 11 y del build posterior a `screenshot.ts`, la misma matriz (12 pasos) pasó **4/4** en Cursor
e Insiders y 2/2 en estable. Ningún fallo dejó servidores ni carpetas `jav-ide-*` (salvo los SIGKILL de P4, limpiados).

Aislado (`--history-only`, evidencia `.factory/extension/<host>-<modo>-history/`): **12/12** (3 hosts × dev/VSIX × 2).
El historial duradero funciona; lo que falla es la carrera P3 bajo carga.

**⌘S real en el canvas** (`--canvas-save`): sin permiso de Accesibilidad no hay teclado de sistema hacia el host
(`agent-desktop permissions` → denied), así que el host se lanza con `--remote-debugging-port` y el clic en el canvas
+ ⌘S/Ctrl+S se envían por CDP al **target del iframe del editor** dentro del webview real. 6/6: ⌘S y Ctrl+S cancelan el
evento en el editor (`defaultPrevented`) y la pestaña se limpia con el archivo escrito; Mayús+⌘S no se intercepta y no
guarda. Cursor reporta `hasFocus=false` pero guarda igual. Límite: el `postMessage` al shell no es observable desde el
iframe (otro realm); la prueba es el efecto en el host. No es la pulsación física del sistema operativo.

**Hot exit real** (`--hot-exit --vsix`; solo VSIX: el host no escribe copias en ventanas de desarrollo, así que Jav y
el conductor van instalados): fase 1 abre, edita sin guardar y sale con la pestaña sucia; el host escribe la copia
(`workspaceStorage/<id>/jav-local.jav-design-ide/…` con el `.jav` y el marco sin guardar); fase 2 relanza el mismo
perfil: el host restaura la pestaña **sucia**, con la edición en la sesión y el archivo en disco intacto, y el marco se
pinta (captura estricta 240×160, 100 % del color). Insiders ✓ (3 ejecuciones) y estable ✓ (2); Cursor ✓ una vez y ✗ en la
última por P2 (el restaurado «oculto o sin tamaño»). Cursor restaura además un panel «New Agent» como grupo activo
(la pestaña de Jav es la visible de su grupo). Cursor cuelga el `quit` (P4).

## Reproducir

```sh
npx tsx scripts/ui-shots.ts --port 4631 --out .factory/shots/s7-integrated --states "$(grep -o 'states\["s7-[a-z-]*"\]' scripts/shots/sprint7.ts | sed 's/states\["//;s/"\]//' | paste -sd, -)"
npx tsx scripts/build-extension.ts --vsix
npx tsx scripts/smoke-extension.ts --skip-build --vsix --host stable|insiders|cursor   # matriz de 13 pasos
npx tsx scripts/smoke-extension.ts --skip-build --vsix --history-only --host …         # solo el paso 11
npx tsx scripts/smoke-extension.ts --skip-build --vsix --canvas-save --host …          # ⌘S real por CDP
npx tsx scripts/smoke-extension.ts --skip-build --vsix --hot-exit --host …             # hot exit real
```

(`--port`: el 4591 lo ocupaba otro proceso; el servidor de `ui-shots` usa el puerto dado y puertos adyacentes.)

## Pendiente / no probado

- Windows, Linux nativos e Intel; remoto (SSH/WSL); claves de API reales y cualquier llamada a proveedor.
- Segunda ventana con la misma URI (aviso «otra ventana») en el host real: solo en pruebas unitarias.
- Pulsación física de ⌘S por el sistema operativo (CDP al iframe como sustituto, ver arriba).
- Cerrar P1–P3 y repetir: matriz 13/13 en los 6 casos, `s7-api-open` verde y el paso 11 sin la carrera.
