# Sprint 7 · CLI, escritorio, extensión, historial, compartir y API de agentes

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

Sprint 7 añade `npm run cli -- -i in.jav -o out.jav -p "…"`, `npm run cli:build` y `npm run cli:smoke`.
`npm run desktop:build` usa `scripts/package-desktop.ts` y la configuración de `scripts/desktop-config.ts`;
`npm run desktop:matrix` distingue soporte declarado de validación nativa. La extensión se construye con
`npx tsx scripts/build-extension.ts --vsix` y se comprueba con `scripts/smoke-extension.ts` (Cursor/Insiders).

El servidor de escritorio usa el módulo nativo de Turso/libSQL instalado para el destino. El build copia las dependencias disponibles de `@libsql` y el empaquetador avisa si falta el binario del destino. En ese caso Inicio conserva el índice en memoria. La extensión IDE mantiene su entrada directa y omite la lectura del índice nativo al listar.

El menú Archivo y ⌘N o Ctrl+N comunican `jav:new-document` al renderer. Inicio abre su selector y el editor usa el diálogo de documento. Solo la confirmación crea un archivo.

El paquete de escritorio, la CLI y el VSIX llevan las imágenes de referencia en `server/reference-images/`. Las copia `packageCodeRuntime`. Son recursos del servidor y no forman parte de la descarga inicial del editor. Tras cambiar las composiciones, actualiza las imágenes y el índice con `node --import tsx scripts/gen-reference-images.ts`.

### Papelera y carpeta de proyectos

La app instalada guarda en Documentos del sistema y la app de desarrollo en `documents/` del repositorio, salvo configuración explícita. Sus historiales son independientes. La ventana de desarrollo lo indica en el título y, con la carpeta predeterminada y servidor propio, junto al estado de guardado. El parámetro `workspace=development` solo controla esa etiqueta. Si la carpeta del build local existe, la app de producción ofrece «Archivo → Importar desde desarrollo…» para traer una copia de los archivos elegidos. Se mantienen las reglas de importación nativa, incluido el descarte de direcciones web.

Con servidor propio, «Abrir…» y el doble clic sobre un archivo regular `<id>.jav` de la carpeta de proyectos activan su id por `openDocument`. Así se conservan historial, página y cambios pendientes. Un archivo externo con el mismo nombre pasa por `importDocument` y recibe un id nuevo. Si desarrollo reutiliza un servidor cuya carpeta desconoce, abrir desde el sistema sigue importando una copia. El menú Documento distingue nombres repetidos por archivo. La prueba visual es `s6-doc-same-name`.

Al salir normalmente, `desktop/quitGuard.ts` pide al servidor propio que guarde los documentos mediante `jav:flush-documents` por el IPC privado. La respuesta lleva la referencia de esa petición. Si falla, se corta la comunicación, siguen llegando cambios o pasan cinco segundos, el diálogo ofrece mantener la app abierta por defecto, reintentar o salir sin guardar. Durante el apagado definitivo se guardan de nuevo los documentos y el chat. Si el servidor sigue activo al cabo de quince segundos, el diálogo ofrece seguir esperando y exige confirmación para forzar la salida. Un servidor reutilizado sigue bajo control de su proceso original.

El servidor comunica `doc:native-files` al socket nativo cuando está disponible el canal de archivos del padre y no se trata de una sesión IDE. El renderer pierde la capacidad al desconectarse. El servidor comprueba el socket en cada operación y revalida el documento en su candado. `server/documentFileIpc.ts` y `desktop/documentFileBridge.ts` solo aceptan ids de documentos y referencias correlacionadas. El padre fija la carpeta, rechaza enlaces y verifica la identidad del archivo antes de moverlo.

Mostrar en carpeta invoca `shell.showItemInFolder`. La Papelera invoca `shell.trashItem` después de comprobar el nombre, los trabajos activos y las ediciones pendientes. Si falla no se intenta eliminar el documento. La limpieza del historial privado solo tiene lugar tras la confirmación del movimiento. Recuperar el archivo de la Papelera no restaura el historial. Si era el último proyecto, el servidor prepara un documento en blanco para mantener un documento activo.

### MCP compilado para la web

`npm run build` genera el editor y el MCP web mediante `scripts/build-mcp.ts`. El build explícito falla si no se puede generar el artefacto. `npm start` compila el editor y arranca el servidor con `--prepare-mcp`. El servidor genera una sola vez el paquete en memoria y publica con un archivo temporal y renombrado. Si no puede hacerlo utiliza las fuentes. La opción `--web-mcp` sirve para validar una compilación existente contra una compilación nueva en memoria. `npm run server` y DEV conservan el lanzador de fuentes.

La huella de confianza procede del proceso de compilación. El hijo verifica el contenido, los archivos de entrada, los manifiestos de paquetes, el lockfile, la configuración y la aparición de paquetes más cercanos antes de entregar esos mismos bytes al cargador de Node. El directorio de salida y el artefacto no se aceptan como enlaces simbólicos. La vía compilada requiere soporte de TypeScript nativo y de `registerHooks`. Para desactivarla, iniciar el servidor sin las opciones anteriores.

`scripts/build-desktop.ts` reutiliza la receta de compilación del MCP y conserva el artefacto de escritorio separado en `build/desktop/server/mcp.mjs`. El servidor empaquetado reconoce la ruta MCP que le pasa el host nativo. Compilar el paquete no acredita la ejecución de Electron.

### Módulos de Sprint 7

El registro de solo lectura se controla desde Ajustes generales. `desktop/mcpBridge.ts` y `desktop/mcpRegistration.ts` limitan la gestión a acciones cerradas y confirmación macOS. La instancia se resuelve mediante un descriptor privado. El paquete incluye `server/handoff.mjs` y `server/mcp.mjs`. La CLI de desarrollo acepta `jav handoff --help`. [Clientes, alcance y retirada](../agents/design-handoff.md).

El paquete usa el perfil MCP predeterminado. Las instancias desde fuentes guardan el suyo en `development/mcp` dentro del directorio privado. Si se proporciona `JAV_PRIVATE_DIR`, ese perfil explícito prevalece. La utilidad de Electron usa el perfil del paquete. La CLI de Node prefiere el paquete activo y, en su ausencia, el desarrollo. El destino se fija antes de empezar y una llamada fallida nunca se repite en otra instancia.

El arnés `scripts/benchmark/desktopSession.ts` espera a que la carga inicial de Electron termine antes de navegar al editor. Conserva la identidad nativa de la URL inicial. Interrumpir la primera navegación durante `loadURL` provocaba `ERR_ABORTED` y perder la identidad deshabilitaba las operaciones exclusivas del escritorio.

- `server/storage/historyFiles.ts` e `historyIndex.ts`: historial privado de DocStore; versiones mediante
  `api/versionsRpc.ts`, solo WS `history:request/result`. Restaurar exige revisión y respaldo duradero previo.
- `server/share/`, `core/export/share*.ts`, `http/share.ts`: snapshots HTML autocontenidos. Gestión solo por WS;
  rutas públicas de solo lectura `/s/<token>` y descarga. El enlace es local, no una publicación en Internet.
- `core/agents/api*` y `server/agents/api/`: adaptadores de streaming, perfiles privados, conversaciones y MCP
  con las mismas herramientas permitidas. Las claves nunca van a argumentos, vistas ni transcripciones.
- `server/cli/`: runtime y Chrome aislados, entrada protegida y salidas atómicas. Los fixtures no prueban proveedores reales.
- `jav check <archivo.jav> [--json]` (`server/cli/check.ts`): validación y auditoría de solo lectura. Solo lee un archivo regular
  explícito (≤ 16 MiB, ≤ 256 niveles comprobados antes de parsear) con `validateDocument` sin `repairDocument` y `auditDesign`.
  Antes de auditar exige ≤ 50 000 capas y ≤ 10 000 variables. No arranca servidor, Chrome ni proveedores. Tampoco usa la red,
  escribe, ejecuta capas de código o plugins ni sigue recursos. Los errores de validación son diagnósticos cerrados, sin claves
  ni valores del documento. El JSON es determinista: `reportVersion`, `rulesVersion`, sha256 y `unchanged`, sin rutas ni reloj.
  Pesa ≤ 256 KiB, con ≤ 200 hallazgos acotados campo a campo. Las capas que no caben se omiten (los ids incluidos son exactos) y
  `omittedNodeIds` las cuenta, sumando las que ya omitió `auditDesign` (tope de 100 por hallazgo). `truncated: true` si se omite
  o corta cualquier dato de un hallazgo o si una regla con tope (60 por tipo) omitió hallazgos (`kindCapped` de la auditoría); un nombre de documento
  acortado lleva `document.nameTruncated: true`. Salida 0 si es válido y no tiene errores,
  10 si tiene hallazgos de gravedad «error», 11 si es válido pero excede el presupuesto (`budget`), 3 si es ilegible, demasiado
  grande, demasiado anidado o no válido, 2 si hay un error de uso y 1 si falla la auditoría (`audit-failed`).
- `extension/` y `server/ide/`: servidor aislado por documento, snapshot/recarga por IPC y ancestros exactos
  autorizados para el iframe. La instancia normal conserva `frame-ancestors 'none'`.
  `DocStoreOptions.historyParent/hostCopy` y `JAV_IDE_HISTORY_DIR` separan el historial de la copia temporal;
  `extension/src/durableHistory.ts` conserva versiones por URI en almacenamiento privado y coordina ventanas.
- `editor/features/layers/layerWindow.ts` y `canvas/useRootCulling.ts`: ventanas de capas y raíces del lienzo.
  Quien mida DOM de capas que podrían estar desmontadas debe usar `editor/lib/canvasMount.ts` y liberar en `finally`.
  `editor/services/captureLayers.ts` divide capturas grandes en tramos consecutivos sin separar dependencias de pintura.
- MCP: `jav_redo` comparte permisos de deshacer; `jav_import_document` importa contenido acotado y validado,
  sin rutas de disco, con permiso Documentos y guardas de chat/solo lectura/grupo también en RPC.

Evidencia y limitaciones en `docs/sprint7-status.md` y documentos por área. El usuario autorizó el cierre local del
Sprint 7 el 2026-11-07 y posteriormente cerró por dispensa las pruebas API reales y Windows/Linux/Intel.
No se ejecutaron. Compilación cruzada, tests simulados y pases parciales nunca equivalen a aprobarlas.

### Destino e historial de las revisiones por API

`apiTarget` identifica el tipo de API, la URL base y el modelo mediante una huella. No usa el nombre del perfil ni la clave. El envío fija esa combinación en ajustes, cola y plan. El runtime vuelve a comprobarla antes de procesar el turno. La continuación de una conversación guardada requiere protocolo, perfil y huella compatibles.

Un envío normal en un hilo antiguo sin huella inicia otra sesión API sin transferir los turnos anteriores. El registro local se mantiene. No ejecutar un plan sin su sesión verificable ni consumir automáticamente mensajes antiguos sin destino fijado. La persona puede descartar el plan y solicitar otro o quitar el mensaje de la cola para recuperarlo y revisar el destino antes de enviarlo. Rotar la clave por sí solo no cambia el destino.

### Reconstruir y abrir un build identificado

En cada PR, `macos-26-intel` ejecuta la prueba nativa del sandbox y `npm run desktop:rebuild` sin abrir la aplicación. Usa Xcode 26 para el icono y verifica los recursos, el recibo y la firma ad hoc del paquete x64. La validación de Apple Silicon requiere una ejecución aparte en un Mac arm64. El trabajo termina sin instalar, publicar ni acreditar la interfaz nativa. En Linux también se comprueban los tipos de la extensión y se empaqueta el VSIX sin instalarlo ni iniciar el IDE.

`npm run desktop:rebuild` reconstruye y verifica el artefacto generado; `npm run desktop:rebuild -- --open`
abre su ejecutable exacto y espera hasta 30 s por servidor y renderer. `--timeout-ms 60000` amplía esa espera
(máximo 120 s). `--verify-only` comprueba firma y recibo sin construir ni abrir. Este flujo supervisado requiere
macOS nativo (arm64/x64); `desktop:build` y `desktop:matrix` conservan sus destinos anteriores. No acredita
validación nativa de Windows, Linux ni de una arquitectura distinta a la máquina donde se ejecuta.

- **Generado**: `release/mac-arm64/Jav Design.app` (Intel: `release/mac/Jav Design.app`).
- **Instalado**: una copia en `/Applications`, que este comando nunca reemplaza.
- **En ejecución**: el PID y ejecutable del recibo, que pueden pertenecer a otra copia aunque el nombre y la versión sean iguales.

Antes de reconstruir, el comando rechaza sobrescribir el artefacto si está ejecutándose. Con `--open` rechaza
también otras copias empaquetadas abiertas. La persona debe cerrarlas normalmente; no hay cierre forzado,
limpieza de perfiles ni cambios de llavero. Una carrera con el bloqueo de instancia única devuelve
`identity-mismatch`, nunca éxito por haber enfocado otra ventana. La app empaquetada arranca su propio servidor;
si 4573 está ocupado elige otro puerto. Solo la versión de desarrollo puede reutilizar un servidor existente.

`scripts/desktopBuild.ts` calcula un fingerprint SHA256 de contenido de `src/`, `desktop/`, `scripts/` y los
archivos de configuración/dependencias (incluye cambios sin commit y archivos nuevos en esas carpetas), junto
con HEAD, estado dirty y versiones Node/Electron. El build verifica que las fuentes no cambiaron durante la
compilación. `build-identity.json` acompaña los recursos y fija hashes del main, servidor/runtime y editor.
`package-desktop.ts` verifica los recursos y la firma ad hoc y escribe `release/mac-arm64-receipt.json`
(Intel: `mac-receipt.json`) con el hash del `.app` final. Firma ad hoc no significa notarización.

`desktop/startup.ts` define la evidencia de arranque y su clasificación; `desktop/main.ts` guarda
`desktop-startup.json` en el perfil (o en `JAV_STARTUP_REPORT`, ruta absoluta del lanzador), con build, instancia,
PID principal/servidor, puerto real y carga del renderer. El servidor hijo tiene `SERVER_START_TIMEOUT_MS` (30 s) para responder en `/api/health`; si no, el error dice el motivo (`serverStartFailure`: el proceso terminó con código o señal, sigue vivo sin responder, el puerto lo ocupa otro programa u otra instancia) y dónde mirar el registro, y con `phase: "failed"` el recibo añade `serverLog`, la cola acotada (`logTail`: 20 líneas, 4000 caracteres) de lo que escribió el servidor en ese arranque (empaquetada: lo añadido a `server.log`; desarrollo: copia de stdout/stderr, que siguen llegando a la terminal). Cada proceso nativo asigna un identificador de conexión a su ventana y lo transporta al WebSocket; otra pestaña no satisface esa conexión. `scripts/desktopRebuild.ts` cruza esa evidencia con
`/api/health` (`buildId`, `pid`, `desktopPid`, `instance`, `editorConnected`, `nativeRendererConnected`). La apertura deja
`.factory/desktop-rebuild/launch-*/receipt.json`, `startup.json` y `desktop.log`; no contiene documentos ni credenciales.
Durante `starting` el puerto provisional aún puede ser de otro proceso. La comprobación HTTP espera al PID del servidor. Tras `did-finish-load`, solo una navegación principal a otro documento invalida la carga de la ventana. Los iframes de las miniaturas de Inicio también emiten `did-start-loading`, por eso se usa `did-start-navigation` con `isMainFrame` y `!isSameDocument`. Cerrar la ventana o perder el renderer sigue invalidando el estado. El smoke empaquetado exige `afterHomePreview: ready` después de leer una miniatura real.

Las solicitudes HTTP tienen plazo. El comando termina con código distinto de cero si no acredita la carga.

- `ready`: identidad coincidente, renderer cargado y su conexión nativa activa; no equivale a QA visual o funcional completo.
- `server-ready-editor-not-connected`: HTTP del servidor correcto está listo, pero falta carga/conexión del renderer.
  Revisar la ventana y posibles diálogos nativos, incluido el llavero; por sí solo no prueba un bug del frontend.
- `identity-mismatch`: build, instancia, ejecutable o PID diferente, o segunda instancia redirigida.
- `launch-timeout`: no se acreditó un servidor identificado dentro del plazo.
- `launch-failed`: fallo explícito del arranque/renderer; el recibo conserva el error.

Un timeout no cierra la app ni desbloquea diálogos automáticamente. `server.log` del perfil sigue disponible.
`smoke-desktop-packaged.ts` exige la misma identidad antes de sus pruebas CDP; su perfil temporal y llavero simulado
pertenecen exclusivamente al harness existente, no al comando de apertura normal. Pruebas unitarias/HTTP temporales
en `tests/desktop/startup.test.ts` y `tests/scripts/desktopRebuild.test.ts`; las pruebas sintéticas no sustituyen
una apertura nativa del artefacto firmado.

### Canales Producción y Nightly

«Jav Design» y «Jav Design Nightly» se instalan y abren a la vez en el mismo Mac. `desktop/channel.ts · channelIdentity` es la única definición. El canal se elige al compilar (`--channel`), queda en `main.cjs` (`define JAV_CHANNEL`) y en `build-identity.json · channel`, y nunca se lee del entorno.

| Valor | Producción | Nightly |
|---|---|---|
| Nombre, ejecutable y `userData` | Jav Design | Jav Design Nightly |
| appId / AppUserModelID | `studio.jav.design` | `studio.jav.design.nightly` |
| Ejecutable Linux | `jav-design` | `jav-design-nightly` |
| Puerto preferido | 4573 | 4583 |
| Documentos | `~/Documents/Jav Design` | `~/Documents/Jav Design Nightly` |
| Carpeta privada | `~/.jav-design/private` | `~/.jav-design-nightly/private` |
| Entrada MCP | `jav-design` | `jav-design-nightly` |
| Build / salida | `build/desktop` · `release/` | `build/desktop-nightly` · `release-nightly/` |
| Icono | `desktop/AppIcon.icon`, `icon.png` | `desktop/nightly/` (`scripts/gen-nightly-icon.ts`) |

- El candado de instancia única, el perfil de Chromium, `server.log` y `window.json` viven en `userData`, que es propio de cada canal. `JAV_DOCS_DIR`, `JAV_PRIVATE_DIR`, `JAV_USER_DATA_DIR` y `JAV_PORT` siguen sirviendo para pruebas aisladas.
- `/api/health` devuelve `channel`. Una app solo considera suyo un servidor de su canal, y los puertos de ambos canales cuentan como puertos de Jav en la importación web (`JAV_FIXED_PORTS`), en la captura en vivo (`JAV_APP_PORTS`) y en la vista de captura (`captureJavPorts`).
- El MCP administrado apunta al descriptor de su carpeta privada. El de Nightly lleva además `JAV_PORT=4583`.
- Privados, exportaciones de agentes y carpeta de trabajo salen del **canal del paquete** (`server/channelHome.ts`): el servidor, el MCP y `jav handoff` empaquetados leen `build-identity.json` junto a `Resources/server/*.mjs`. Así un cliente MCP externo registrado desde Nightly (con solo `ELECTRON_RUN_AS_NODE` y `JAV_MCP_PROFILE`) también escribe en `~/.jav-design-nightly/exports`. El lanzador de producción no cambia. `JAV_PRIVATE_DIR`, `JAV_EXPORT_ROOT` y `JAV_AGENT_WORKDIR` solo valen como sustitución explícita: una no absoluta es un error, nunca la carpeta de producción. `scripts/check-desktop-channels.ts` exporta HTML, código, React, PNG, PDF y presentación desde el MCP del chat y desde uno externo de cada canal con una carpeta personal temporal, y comprueba que nada cae en la raíz del otro. Solo se comparten las cachés de fuentes (escritura atómica) y de modelos, y el catálogo de skills (los dos últimos, de solo lectura).
- El lanzador del MCP empaquetado se define una sola vez (`server/mcpInstance.ts · packagedMcpLaunch`). Lo usan el servidor para verificar y el puente nativo para registrar. `tests/desktop/mcpChannels.test.ts` recorre registro → lectura con una CLI falsa en los dos canales.
- Puerto vivo entre canales: cada app escribe `~/.jav-design/channels/<canal>.json` (0600, carpeta 0700, `JAV_CHANNELS_DIR` en pruebas) con su puerto e instancia, y lo retira al salir. La otra app, y su servidor, lo leen sin seguir enlaces y, cada 2 s, comprueban por `/api/health` el canal y la instancia antes de bloquear ese puerto en importar, capturar y la vista de captura. El servidor no empieza a escuchar, ni la app crea la vista de captura, hasta terminar el primer descubrimiento. Un puerto verificado sigue bloqueado mientras su descriptor no desaparezca ni cambie y no fallen tres comprobaciones seguidas. Limitación aceptada hasta actualizar producción: un build de producción anterior a los canales no publica descriptor ni conoce 4583. Nightly sigue bloqueando 4573 siempre, pero no conoce el puerto de ese build si cayera a uno libre, y ese build puede importar o capturar el editor de Nightly. Su «Abrir carpeta…» tampoco protege las carpetas de Nightly. `desktop:install -- --channel nightly` imprime un aviso cuando la producción instalada no tiene canal en su identidad.
- «Abrir carpeta…» protege privados, documentos, `userData` y datos de agentes de los dos canales (`channel.ts · protectedFolders`), y `localFolder.ts` veta además `~/.jav-design-nightly` entera.
- `.jav`: producción exporta el UTI y es la dueña (`rank: Owner`). Nightly solo lo importa (`LSHandlerRank` Alternate) y aparece en «Abrir con». En Windows y Linux Nightly no registra asociación.
- Copiar proyectos: en Nightly, Archivo › «Importar desde Jav Design…» abre la carpeta de producción y pasa cada archivo por `importDocument` de Nightly. La carpeta de producción solo se lee.
- «Acerca de» de Nightly muestra `versión · Nightly · commit · fecha`. El nombre aparece en el menú de la app y en la ventana.

```
npm run desktop:build   -- --channel nightly    # release-nightly/mac-arm64/Jav Design Nightly.app + recibo
npm run desktop:rebuild -- --channel nightly --open
npm run desktop:smoke   -- --channel nightly
npm run desktop:install -- --channel nightly [--dest /carpeta]   # producción solo con --channel production
```

`desktop:install` comprueba el recibo, la identidad y `codesign`, y sigue tres reglas.
- **Candado:** un archivo `.<app>.install-lock` escrito completo con otro nombre y enlazado en exclusiva. Uno vacío, ilegible o de otro usuario cuenta como ocupado y el mensaje nombra la ruta que hay que revisar. Solo se reclama si es de este usuario y su PID ya no existe.
- **Registro de transacción:** antes de mover nada se escribe `.<app>.install-txn.json`. Solo guarda un id de intento con patrón estricto y la huella (dev/ino/birthtimeNs) del destino y de la copia; las rutas de destino, copia y versión anterior se derivan del canal, del destino canónico y de ese id. Se lee sin seguir enlaces y solo si es un archivo normal del usuario, sin escritura para otros, de 2 KiB como máximo y con campos exactos. Si no cumple, no se toca nada y el mensaje nombra el archivo. La recuperación solo restaura o borra lo que coincide con el registro; lo ambiguo se deja intacto, se nombra y el instalador lo imprime como «Revisa: …».
- **Borrado:** nada se borra en su sitio. Primero se renombra a un nombre privado del intento, se comprueba allí y solo entonces se borra; si no era nuestro, vuelve a su sitio.

`tests/scripts/desktopInstall.test.ts` lo mata con SIGKILL tras cada paso y cubre el candado sin dueño, la reutilización de PID y la sustitución entre comprobación y borrado. Se niega si esa app está abierta. Nunca toca el otro canal. `desktop:rebuild` solo se niega por instancias de su propio canal.

### Descargas del editor en escritorio

`desktop/navigation.ts · isAllowedDownload` solo deja salir `blob:` del origen del editor, `data:` y la descarga de un snapshot propio; `guardDownloads` (`desktop/main.ts`) cancela el resto. Por eso el editor nunca descarga con un `<a href="/api/…">`: `editor/services/fileDownload.ts · fetchDownload` pide el archivo y lo guarda como `blob:` (menú Exportar, menú del documento, panel de página, paleta y Proyectos de Inicio; `.jav` por `GET /api/document`). Acreditación manual con la app real sin ventana: `npx tsx scripts/check-desktop-downloads.ts [--skip-build]` (carpetas temporales, llavero simulado, `JAV_SMOKE_HIDDEN=1` solo con `JAV_ALLOW_DEBUG=1` sin empaquetar, comprobación de 0 ventanas en pantalla con CGWindowList, control negativo de enlace directo; informe en `.factory/desktop-downloads/report.json`).

### Inspector nativo del marco principal (M1)

En Electron, `before-mouse-event` recoge las coordenadas de la vista y consume el clic durante «Elegir elemento». La rueda conserva su función. El puente anuncia `nativePointer` y solo transmite fase y coordenadas acotadas. En esta modalidad se desactiva la búsqueda visual interna de Chromium. El servidor agrupa movimientos pendientes, resuelve el punto del viewport con `document.elementFromPoint` en el mundo aislado y localiza el control interactivo más cercano. Un iframe devuelve su elemento contenedor. La ruta avanzada de Electron transforma las coordenadas de presentación al espacio lógico del viewport. `inspectionTarget.ts` conserva para la elección las identidades de las migas. El editor recibe claves opacas y etiquetas saneadas. Al capturar, la sesión comprueba la clave del bloqueo y el extractor solicita el fantasma con la caja de ese nodo.

### Vista de captura integrada · acreditación nativa (spec 066 · F4-T8)

En M6, las pruebas de [URL, sesión de Chrome headless y tamaño de página](performance.md#verificación-portátil-del-navegador-m6) se ejecutan con fixtures locales. La acreditación de la vista Electron, los eventos de entrada y el selector de archivos se obtiene de las corridas nativas de cada plataforma. Para acreditar la reapertura sin conexión, conserva la revisión editada, el archivo descargado, el resultado del perfil frío y el recuento de intentos HTTP(S).

`npx tsx scripts/check-desktop-capture.ts` (manual, nunca en CI; macOS). Dos partes con el Electron de
`node_modules/electron`, todo en carpetas temporales y puertos 4910–4919: una **sonda** (`scripts/desktop-capture/probe.ts`,
proceso principal de Electron con los módulos reales `createCaptureView`, `captureNet`, `localFolder` y
`clearCaptureData`; solo envuelve `onBeforeRequest` y permisos para observar) y la **app real** (`electron .` con
`build/desktop/main.cjs`, servidor hijo con canal IPC). En la app, el WebSocket del renderer nativo se envuelve por CDP
(`--remote-debugging-port`, solo en desarrollo) para mandar `capture:*` por él: dos saltos de verdad (editor → servidor →
escritorio). `--skip-build` evita `vite build` + `build-desktop.ts`; `--probe-only`/`--app-only` corren una parte.

Resultado del 2026-12-05 (Electron 44.10.0 · Chromium 152.0.7977.169, Apple M5 · 10 núcleos · 24 GB, macOS, pantalla con `devicePixelRatio` 2, base `bbde4f0` con cambios sin commit):
**99/102** comprobaciones. Números: arranque de la app 2,1 s; `capture:open` → abierta 96 ms; navegar → estado 229 ms;
`viewRect` → `setBounds` visible en la página **p50 2,5 ms · p95 5,0 ms · máx. 5,8 ms** (20 iteraciones, presupuesto
33 ms); `capture:take` «Lo visible» p50 282 ms (3), «Página entera» 280 ms, «Elemento» 264 ms; «Cerrar sesión y borrar
datos» 30 ms en la app (26 ms en la sonda); DevTools: cerrar → CDP de nuevo 7 ms, reconexión tras un `detach` 5 ms.

Lo que la sonda verificó de verdad (lo que `captureNet` asume):
- `loadURL` (navegación de la persona) y el `window.open` que la vista carga en sí misma llegan a `onBeforeRequest` como
  `mainFrame` **sin `initiatorOrigin`**; los subrecursos y los iframes llevan el origen del documento que los pide y su
  `frame.url`. Una página `jav-local` lleva `initiatorOrigin` `jav-local://<token>`.
- Redirecciones: el segundo tramo **repite `details.id`** (subrecurso y marco principal), con el mismo `initiatorOrigin`.
- `ws:` llega como `resourceType: "webSocket"`: `ws://127.0.0.1:{puerto de Jav}/ws`, `ws://localhost:{puerto}` y
  `ws://169.254.169.254/` se cancelan; http a puertos de Jav, `0.0.0.0`, `169.254.169.254`, `[fe80::1]` y `file:` también,
  y el servidor de Jav simulado recibe 0 peticiones.
- Permisos (notificaciones, geolocalización, cámara, leer el portapapeles, pantalla completa, MIDI) denegados; descarga
  cancelada sin archivo; `window.open` nunca crea ventanas (a Jav y link-local, bloqueado con aviso).
- OOPIF: `Target.setAutoAttach` con `flatten` adjunta el iframe de otro sitio y `captureSnapshot` en su sesión pasa
  `readSnapshot`. Snapshot: `documents[].textBoxes` con `bounds/layoutIndex/length/start` y 57 columnas de estilo.
- `jav-local://`: `..`, `%2e%2e`, `..%2f`, `..%5c`, `%00`, enlaces (también dentro de la carpeta) y directorios sin
  `index.html` no sirven nada; otro token y una web que conoce el token, cancelados; sus subrecursos a loopback y a Jav,
  cancelados (clase pública). `fetch()` al propio esquema falla (sin `supportFetchAPI`, como fija D13): una página local
  carga sus recursos con etiquetas, no con `fetch`.
- Token: ausente de `ps eww` del servidor (con un canario en el entorno del escritorio como control);
  `/desktop-capture` responde 401 sin token o con uno malo y 403 con `Origin`.

Hallazgos:
- **Arreglado · DevTools en blanco**: la interfaz de DevTools de la vista comparte su sesión y `captureNet` cancelaba
  `devtools://devtools/…` (`ERR_BLOCKED_BY_CLIENT`). Ahora permite solo esa interfaz (`isDevtoolsFrontend`: carga del
  navegador sin iniciador ni anuncio, y lo que pide `devtools://devtools`); prueba en `tests/desktop/captureNet.test.ts`.
- **D13 no se cumple tal cual en Electron 44**: abrir DevTools **no** suelta `webContents.debugger`; el CDP de la captura
  sigue funcionando con DevTools abiertas (no hay reconexión que hacer). La ruta de reconexión sí funciona cuando el
  depurador se suelta (forzado en la sonda: `devtools: true` → al cerrarlas se vuelve a adjuntar en 5 ms).
- **Abierto · escala en pantallas Retina**: con `devicePixelRatio` 2, `DOMSnapshot.captureSnapshot` devuelve
  `layout.bounds` en **px de dispositivo** (h1: snapshot 1968×74 frente a 984×37 del DOM; emular `deviceScaleFactor: 1`
  no lo cambia). El árbol capturado sale al doble: «Página entera» mide 3538 de alto para un documento de 1769 px CSS,
  «Lo visible» recorta con un rectángulo CSS sobre un árbol al doble y «Elemento» no coincide con la caja elegida
  (h2 406×22 → 267,2×36). No es de los archivos de la fase 4 (decodificación de `core/web/snapshot/*` / `extractV2`):
  hay que normalizar la geometría del snapshot por el cociente que ya calcula `readLayoutMetrics` (`dpr`). Chrome
  headless (CI, `dpr` 1) no lo ve; falta comprobar si el Chrome con ventana de la fase 2 en una pantalla Retina tiene el
  mismo problema.

#### Navegador integrado (2026-12-05, rama `feat/066-navegador-integrado`, `2ce3f69`)

`npx tsx scripts/check-desktop-capture.ts --skip-build` sobre el build nativo de esa rama (Electron 44.10.0, Chromium
152.0.7977.169, macOS arm64, pantalla Retina): **99/102**. Las tres fallas son la escala en Retina de arriba, idénticas
(snapshot 1968×74 frente a 984×37; «Página entera» 3538 frente a 1769; «Elemento» h2 406×22 → 267,2×36): ni el extractor
ni la decodificación cambian en esa rama. Pasan, con la app real: `capture:open` → vista integrada, `capture:navigate` y
bloqueo del origen de Jav, «Elegir elemento» con solo etiqueta y tamaño, «Lo visible» 3/3 (p50 253 ms), dispositivo,
borrar datos, token fuera de `ps eww` y `viewRect` → `setBounds` (p50 2,2 ms). DevTools: la sonda corregida comprueba
que abrirlas se anuncia (`devtools: true`) y bloquea el CDP **aunque Electron 44 no suelte el depurador** (178 ms,
«depurador adjunto»), y que al cerrarlas vuelve el CDP (7 ms). La búsqueda, el historial, «Elemento padre», Esc dentro de
la página y los estados de carga no tienen comprobación propia en el script (sí en `npm test` con puente simulado).


### Frame web vivo en el lienzo

La vista integrada también puede vivir encima de un frame web del lienzo (`host: "canvas"` en `state/capture.ts`). Es la misma sesión, red (`captureNet`), permisos y aislamiento: solo cambia quién publica el rectángulo (`WebFrameLayer` en vez de `CaptureViewSlot`), que lleva `canvas: true`. Con esa marca, `desktop/captureView.ts` intercepta Esc antes que la página, devuelve el foco al editor y el puente avisa `canvasEscape` (contador en `capture:state`). La escala `"frame"` (`previewZoom`) emula el ancho del dispositivo y escala la vista al tamaño del frame en pantalla (0,05–4). La vista se oculta (rectángulo vacío) si no cabe entera en el lienzo, si el frame no es visible o si la cruza un menú, diálogo, paleta, lista o aviso (`VIEW_OVERLAY_SELECTOR`); el chrome del lienzo (herramientas, zoom, comentarios) ya no la oculta. Un frame girado o volteado no la abre. Detalle en `docs/sprints/editor-features.md`.

Acreditación nativa: `npx tsx scripts/check-desktop-capture.ts --web-frame` (app real con documentos, `userData` y perfil temporales; fixture local `/web-frame.html`; capturas `web-frame-*.png` en `.factory/desktop-capture/`). Resultado del 2026-12-30, macOS, Electron 44.10.0: 24/24. Crear el frame no pide nada; la web carga solo tras «Interactuar» (≈ 340 ms); `frameUrl` canónica; rectángulo publicado = caja del frame (±1 px) con `canvas: true`; ancho lógico 390 a escala 1, 1,251 y 0,8 siguiendo el zoom; scroll dentro de la página; un menú contextual que pisa el frame la oculta y al cerrarlo con Esc vuelve sin salir del modo vivo; «Captura» sustituye el relleno del frame sin cambiar la preferencia del lateral; Esc con el teclado en la página sale y la página no lo recibe; reabrir el documento no pide nada y enseña la captura.

### Perfil del navegador integrado

Electron entrega al proceso hijo el directorio `browser-history` de su propio `userData`. El bloqueo de instancia única permite un único escritor por perfil. El servidor retira la ruta del entorno antes de lanzar otras herramientas. El historial nativo solo se consulta en el WebSocket de la ventana de escritorio y las pestañas web mantienen un historial independiente en memoria.

«Recordar sesiones» conserva la partición `persist:jav-capture`. Al cerrar el panel se oculta la pestaña web del mismo dueño y se invalidan sus interacciones de captura. La conexión del editor, el perfil y la vista deben seguir vigentes para recuperarla. Al salir de Jav, Chromium conserva las cookies persistentes y el almacenamiento local según las reglas del sitio. Los datos de pestaña y las cookies de sesión pueden caducar al salir. Nunca se copian credenciales al proyecto ni al historial.

La orden de apertura fija la partición que usa Electron. Desactivar Recordar pausa el guardado y usa una partición temporal en la siguiente apertura. Los datos anteriores siguen en el equipo hasta que se use «Cerrar sesión y borrar datos». La pestaña que se conserva al cerrar el panel queda silenciada hasta volver a mostrarse. Una vista con DevTools abiertas se destruye.

Al reiniciar Jav, la restauración se inicia solo al pedir el navegador. Si la última página se filtró por privacidad, Jav muestra la portada y mantiene las visitas anteriores disponibles en Historial. Cuando se puede restaurar, la dirección vuelve a pasar por la política normal de navegación. La reserva a Chrome con ventana utiliza el historial en memoria.

Para comprobar el cierre y la reapertura en Electron, ejecuta `node --import tsx scripts/check-desktop-capture.ts --browser-session`. La prueba observa cada montaje de la barra, modifica el contenido de una página local y verifica que al reabrir se mantengan tanto ese contenido como el instante de creación de la pestaña, el almacenamiento y las cookies. Importa el texto como capas y comprueba el borrado en un perfil desechable.

### Tarjeta web editable y descarga sin conexión

`npx tsx scripts/check-desktop-capture.ts --selected-card --out .factory/selected-card` abre el catálogo de prueba en la vista integrada, elige el SVG de un botón, sube al artículo e importa la selección. Compara la identidad y las cajas de puntero, vista previa y frame. Envía los cambios de título y ancho por el socket del editor y pulsa «Descargar sitio estático» en el mismo turno. Tras deshacer la edición, un solo deshacer quita tanto la tarjeta como la fuente propia. Cierra la app y el servidor original y vuelve a abrir el archivo descargado en un perfil nuevo de Chrome con HTTP(S) bloqueado.

En macOS arm64, Electron 44.10.0, pantalla 2×, cinco repeticiones del fixture dieron 95,57 % de coincidencia entre la referencia y el canvas, y 98,27 % entre el canvas editado y el sitio estático (tolerancia RGB 16). El arnés guarda las cuatro imágenes y exige al menos 95 % y 97,7 %, respectivamente, además de los controles estructurales. Son umbrales de este fixture y entorno.


### Navegación y cancelación de captura (M2)

`npx tsx scripts/check-desktop-capture.ts --navigation --out .factory/browser-navigation` arranca Electron, un servidor privado y páginas de prueba en loopback. Verifica detener y reintentar una carga retenida, redirección, una aplicación que hidrata su contenido con EventSource abierto, HTTP 404 principal, un recurso ausente y cambio de ruta sin recarga. El arnés pausa el commit de la toma mediante una entrada **solo de pruebas** en el hijo de desarrollo para cambiar de ruta o cancelar antes de aplicar el lote. La toma siguiente debe insertar una sola raíz, también al reenviar el identificador o consultar su recibo.


### Inspección exacta y zoom (M3)

`npx tsx scripts/check-desktop-capture.ts --inspector --out .factory/browser-inspector` usa la vista Electron real y un fixture local con scroll interno. Comprueba el botón destacado al pasar sobre su icono, la ruta conservada hasta la figura, elección de un antepasado, captura del trazado de 14 × 14 px y rechazo de la clave tras sustituir el nodo. El teclado recorre Body → main → sección → tarjeta → botón → SVG → path. También verifica el enlace en inspección/navegación, la caja de una tarjeta rotada, la invalidación del host de un iframe al navegar y el ajuste al panel con viewport de tablet. Al regresar al 100 % sin dispositivo, un cambio de ancho del panel cambia el viewport de la página. La prueba también fija un botón en movimiento bajo 70 contenedores tras pasar por otra rama de igual profundidad, selecciona un hijo en la ruta abreviada y rechaza la captura si se sustituye un antepasado omitido. Comprueba también el tamaño en píxeles del JPEG de vista previa al 75 %. Chromium pinta el recuadro y su información accesible fuera del DOM de la página; el fantasma y la exportación usan el elemento elegido sin el inspector.

### Página completa y cobertura parcial (M4)

`npx tsx scripts/check-desktop-capture.ts --full-page --out .factory/m4-full-page` abre la app Electron con su servidor y documentos temporales. Desde 700 px de desplazamiento, el fixture finito exige la misma altura que el original (2090 px), las tres secciones editables, una imagen, la cabecera y el pie una sola vez. La prueba muestrea el color de ambos extremos en el PNG renderizado por el editor. Repite la prueba con scroll de documento y con un panel principal de altura fija.

Con `CHROME_PATH` configurado, `node --import tsx --test tests/server/web/livePage.chrome.test.ts` prueba una carcasa `100svh` con un panel principal y un lateral desplazable. Compara las capturas desde arriba y desde 360 px, y confirma el pie editable, los recortes y un único paso de deshacer en un documento temporal. Los controles de recorte real y máscara exigen cobertura parcial y omiten el pie fuera de pantalla.

En escritorio y móvil, los fixtures adicionales comprueban preparación opcional, restauración tras cancelar, elección entre dos paneles, filas virtuales y feed sin final conocido. Se comprueba el número de raíces antes de aceptar y después de deshacer. El arnés también pulsa «Cancelar» e «Importar contenido disponible» en la barra real y conserva una captura de esa decisión en `decision-parcial.png`. La prueba `--navigation` mantiene una aceptación pendiente justo antes del commit para comprobar un cambio de ruta, una cancelación y la recuperación del recibo tras reconectar.

Medición local de M4 en macOS, con Chrome y servidor aislados: 20 capturas de `tabla?filas=2000` confirmaron 1415 capas cada una. El p50 fue de 53,5 ms hasta el fantasma y 645,7 ms hasta terminar la inserción, incluyendo la aceptación inmediata de la propuesta en el arnés. El bloqueo del hilo tuvo p50 de 15,3 ms y un máximo de 25,0 ms. Una corrida corta de dos muestras bajo carga concurrente dio 77,3 ms de bloqueo p50. Para repetir: `npx tsx scripts/check-live-capture.ts --fixture tabla --iterations 20`.

El banco también registra `sourceFrameMaxGapMs` en la fuente: por toma mide el intervalo más largo entre callbacks de animación durante la operación completa, incluido el snapshot de Chromium. Con la misma tabla, Chrome y arnés, en 20 muestras la base `4f1e3529` dio p50 de 220,3 ms y M4 dio 211,9 ms. El tiempo total p50 fue 460,8 y 489,6 ms, respectivamente. Ese intervalo corresponde al navegador fuente; el presupuesto p50 de 16 ms se aplica al hilo Node medido por `blockMaxGapMs`.

Límites de M4: si el sitio cambia la ruta o el hash durante la preparación, la captura se considera obsoleta y se restaura el desplazamiento que seguía bajo control del importador. El modo rápido permite capturar el contenido ya montado en esa ruta. El coste de un DOM cercano al máximo de 50 000 elementos depende de sus estilos y anclas: las cifras de la tabla anterior solo acreditan ese fixture.

### Fidelidad visual y descarga estática (M5)

`npx tsx scripts/check-desktop-capture.ts --fidelity --out .factory/m5-card` importa una tarjeta por el inspector de Electron. `--fidelity-page` repite el recorrido para el documento completo desde 700 px de scroll. El escenario de página completa incluye una imagen 404, un sello SVG externo, una máscara, un giro con volteo y un párrafo con filtro de contraste. El arnés acepta el contenido disponible desde la barra y comprueba las capas del resultado. Ambos escenarios comprueban el degradado editable con tres paradas, la negrita dentro de un párrafo, el pseudoelemento, el trazado SVG y dos capas de imagen. La persona simulada cambia el título y el ancho y usa «Descargar sitio estático». Tras cerrar los servidores, un perfil nuevo abre el archivo y comprueba el encabezado editado, el rango de fuente 100–900, la decodificación de ambas imágenes y cero peticiones HTTP. Los parámetros privados del fixture y las referencias temporales no deben aparecer en el archivo.

Las comparaciones de PNG usan sRGB en el proceso Electron del arnés. Se guardan `source.png`, `canvas-before.png`, `canvas-edited.png` y `offline.png`; la primera comparación localiza diferencias de importación y la segunda comprueba la descarga editada.

Cinco recorridos locales por alcance (Electron 44.10, Chromium 152, sRGB): la tarjeta obtuvo 96,410–96,412/100 de la fuente al lienzo y 98,221/100 del lienzo editado al archivo. La página obtuvo 98,960 y 99,612/100 respectivamente. Las diez reaperturas comprobaron cero peticiones HTTP, ambos pesos de la misma fuente y el ancho editado de 333 px. Son resultados del fixture del catálogo, no una estimación para otras páginas.

### Calificación integrada del navegador (M6)

En macOS, interrumpir el verificador de escritorio con Ctrl+C o SIGTERM cierra sus procesos y perfiles temporales, también durante la reapertura del HTML. La primera señal determina el código de salida (130 o 143). Si llega durante la compilación síncrona, se atiende al terminar esa operación. El verificador retira el informe final anterior al iniciar una corrida.

`node --import tsx scripts/check-browser-import.ts --out <carpeta-vacía>` encadena los 19 recorridos en serie. En macOS arm64, `report.json` distingue integridad, geometría, comparación fuente→lienzo y comparación lienzo editado→archivo frío. Guarda las máscaras de diferencias y contrasta las regiones fijas del catálogo con las cajas medidas de sus elementos. Se requieren cinco muestras por alcance y un recibo de compilación válido para reutilizar un build. Las capturas del panel parten de documentos de prueba. Typecheck, suite general y revisión visual del panel se acreditan por separado. Windows, Linux y la aplicación empaquetada necesitan sus propias corridas nativas.
