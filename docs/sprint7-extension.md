# Sprint 7 · Extensión para VS Code y Cursor

Editor personalizado de `.jav` que incrusta el canvas completo de Jav Design. Sin publicación: el VSIX es local.

## Arquitectura

- **Una sesión = un servidor = un documento.** `openCustomDocument` copia el archivo a una carpeta temporal 0700
  (`$TMPDIR/jav-ide-*/docs/documento.jav`) y lanza `dist/server/server.mjs` con `fork` (Node del propio host vía
  `ELECTRON_RUN_AS_NODE`, sin depender de un Node del sistema). Nunca se reutiliza la instancia personal (4573) ni
  se comparte servidor entre documentos: el `store.active` global y la difusión del hub quedan dentro de la sesión.
- **Vistas del mismo documento** (`supportsMultipleEditorsPerDocument`) comparten la sesión y se sincronizan por el
  WS de siempre. Tope: 6 sesiones a la vez (`MAX_SESSIONS`).
- **Entorno del hijo**: solo `PATH`, `HOME`, locale y temporales del host + `JAV_*` propios. Documentos, ajustes
  privados (`JAV_PRIVATE_DIR`), skills, shares, exportaciones y modelos en la carpeta de la sesión; la caché de fuentes
  en el `globalStorage` de la extensión. `JAV_SPAWN=0` y `JAV_WEB_IMPORT=0`. Claves del entorno del host no pasan.
- **Arranque**: puerto libre de loopback, `JAV_INSTANCE_ID` aleatorio comprobado en `/api/health` + mensaje IPC
  `ready`; 20 s de tope, cancelable con el token del IDE, 3 intentos si el puerto se ocupa. Si falla, mata y borra.
- **Apagado** (`CustomDocument.dispose`, `deactivate`): `disconnect` del IPC (el puente lanza SIGTERM → el servidor
  guarda y sale), SIGTERM/SIGKILL al grupo de procesos (agentes o Chrome incluidos) con 5 s de gracia y `rm -rf` de la
  carpeta. Si la extensión muere, el `disconnect` del canal apaga el servidor solo.
- **Puente IDE** (`src/server/ide/bridge.ts`): solo por el canal IPC de `fork`; no hay puerto, ruta HTTP, mensaje WS
  ni token nuevos que el webview o el iframe puedan ver.
  - `snapshot`: texto canónico (`JSON.stringify(doc, null, 2) + "\n"`, el mismo que escribe `DocStore`) de la memoria,
    bajo el candado del documento. Guardar nunca lee el `.jav` temporal con su guardado diferido.
  - `replace` (revertir, recarga externa): JSON → `validateDocument` (repara como al abrir) → `store.commit` bajo el
    candado. Atómico, deshacible con ⌘Z en el canvas y difundido. Su evento sale con `own: true` (no ensucia).
  - `frame`: orígenes exactos para `frame-ancestors`; `status`: editores conectados, revisión, activo.
  - Evento `changed` por commit del documento; si algo activa otro documento en la sesión, el puente vuelve al suyo.
- **Contrato del editor** (`extension/src/provider.ts`, `CustomEditorProvider`):
  - Fuente de verdad mientras está abierto: el servidor. `save`/`saveAs`/`backup` escriben la instantánea con
    `workspace.fs` (no dependen de un webview vivo). «Sucio» por revisión: un cambio llegado durante el guardado sigue
    sucio.
  - Deshacer: lo lleva el canvas (pila del servidor). Se notifica `CustomDocumentContentChangeEvent` (solo sucio), no
    ediciones con undo del IDE, porque el IDE no podría deshacer con verdad lo que hizo un agente o el canvas.
  - `revert`: lee el disco y `replace`. Hot exit: `backupCustomDocument` escribe la instantánea; al restaurar
    (`backupId`) la sesión arranca con la copia y el documento se marca sucio internamente (no probado en host, ver límites).
  - Cambio externo del archivo: limpio → recarga (`replace` externo); sucio → aviso único, no se pisa nada.

## Incrustación y seguridad

- Webview shell (`extension/src/html.ts`): `localResourceRoots: []`, `enableForms: false`, `enableCommandUris: false`.
  CSP `default-src 'none'; script-src 'nonce-…'; style-src 'nonce-…'; frame-src http://127.0.0.1:<puerto>/; img-src
  'none'; connect-src 'none'; form-action 'none'; base-uri 'none'`. El origen del iframe va fijo en el HTML; ningún
  mensaje lleva URLs.
- Mensajes (`extension/src/protocol.ts`): solo `ready` (origen real + `location.ancestorOrigins`), `save` y
  `frame-error`, con token por vista (24 bytes aleatorios), claves exactas y ≤ 4 KiB. Lo demás se descarta y cuenta.
  El shell ignora mensajes del iframe salvo `jav-ide:save` de su origen exacto.
- iframe del editor: `sandbox="allow-scripts allow-same-origin allow-downloads"` (sin navegación del marco superior
  ni popups), `allow="clipboard-read; clipboard-write"`, `referrerpolicy=no-referrer`.
- `frame-ancestors`: `src/server/http/static.ts` acepta una lista opcional, revalidada con
  `src/server/ide/framePolicy.ts` (solo `vscode-webview://[a-z0-9]{1,64}` y `vscode-file://vscode-app`). Sin lista
  (servidor normal, escritorio, `npm start`) sigue `frame-ancestors 'none'`. La lista solo la fija la extensión por
  IPC tras validar el `ready` del webview, y solo en el servidor de esa sesión.
- **Orígenes reales medidos** (no supuestos): en Cursor 1.128 y VS Code Insiders 1.141 los ancestros del iframe son
  `vscode-file://vscode-app` y `vscode-webview://<id de 52 caracteres>`. El host da a todas las vistas de un mismo
  tipo de editor de la extensión el mismo origen de webview (dos vistas → un origen).
- WebSocket: no se relaja. El iframe tiene origen `http://127.0.0.1:<puerto>`, el Origin permitido de siempre; la
  prueba comprueba que `Origin: vscode-webview://…` se cierra con 1008.
- Sin rutas en el webview, en `/api/health` ni en el registro (la carpeta de la sesión se sustituye por `<sesión>`).
- `capabilities.untrustedWorkspaces.supported: false` (lanza procesos y, desde el chat, agentes con tus cuentas);
  `virtualWorkspaces: false`; `extensionKind: ["ui"]` (el servidor y el webview están en la misma máquina).

## Integración pendiente (archivos del coordinador)

Hasta integrarla, `scripts/build-extension.ts` aplica esta receta **solo al bundle** (plugin `ideWiring`, en memoria;
los archivos no se tocan). Si el texto de origen cambia y un `find` deja de aparecer una sola vez, la compilación
falla. Al integrarla, el plugin lo detecta (`attachIdeBridge` / `frameAncestors`) y no hace nada.

`src/server/main.ts`:

```ts
// 1) tras: import { createHttpHandler } from "./http/router.ts";
import { attachIdeBridge } from "./ide/bridge.ts";

// 2) tras: const docLocks = createDocLocks();
// Sprint 7 · extensión IDE: solo si la lanzó la extensión (`JAV_IDE_DOC` + canal IPC); si no, `null` y nada cambia.
const ide = attachIdeBridge({ store, exclusive: docLocks, editors: () => hub.size });

// 3) en createHttpHandler({ … }), tras `dist: DIST,`
    frameAncestors: ide ? () => ide.frameAncestors() : undefined,

// 4) en el apagado, tras `stopping = true;`
    ide?.dispose();
```

`src/server/http/router.ts`:

```ts
// Deps, tras `dist: string;`
  /** Sprint 7 · solo el servidor de una sesión IDE: orígenes exactos que pueden enmarcar el editor. */
  frameAncestors?: () => readonly string[];
// firma
export function createHttpHandler({ access, rpc, store, attachments, fonts, models, shares, dist, frameAncestors, onRpc }: Deps) {
// en el handler
      securityHeaders(res, req.headers.host!, frameAncestors?.());
```

Tipos: `attachIdeBridge(deps: { store: IdeStore; exclusive: Exclusive; editors: () => number }, env?)` →
`IdeBridge | null` (`frameAncestors(): readonly string[]`, `dispose()`). `DocStore` cumple `IdeStore`.

Recomendado (editor, `app/*`/`net.ts`, no hecho): en modo IDE (p. ej. `?ide=1` en la URL del iframe, que el shell
añadiría), ocultar Documentos (crear/abrir/importar/renombrar/borrar) y reenviar ⌘S/Ctrl+S con
`window.parent.postMessage({ type: "jav-ide:save" }, "*")`. El shell y la extensión ya lo aceptan y ejecutan
`workbench.action.files.save` solo si esa vista está activa.

Otros archivos del coordinador: `tsconfig.json` puede añadir `scripts/build-extension.ts` y
`scripts/smoke-extension.ts` a `include` (hoy compilan limpios con un tsconfig temporal); `.gitignore` ya cubre
`extension/node_modules`, `extension/dist`, `build/` y `.factory/`.

## Comandos

```sh
(cd extension && npm ci)                                  # @types/vscode 1.100.0, @vscode/vsce 4.1.0 (lock propio)
npx tsx scripts/build-extension.ts [--skip-editor] [--vsix]   # extension/dist (+ build/extension/jav-design-ide-0.1.0.vsix)
(cd extension && ../node_modules/.bin/tsc -p tsconfig.json)   # typecheck con @types/vscode
npx tsx --test tests/extension/*.test.ts tests/server/ide/*.test.ts
npx tsx scripts/smoke-extension.ts [--host cursor|insiders] [--vsix] [--skip-build]
```

`build-extension` sin `--skip-editor` ejecuta `vite build` (reescribe `dist/` del repo, que está ignorado).
`smoke-extension` lanza el ejecutable de cada host con `--user-data-dir`/`--extensions-dir` temporales, documentos
temporales, `--disable-workspace-trust` solo en ese perfil desechable, `JAV_IDE_TEST=1` y `--extensionTestsPath`.
En modo `--vsix` instala el VSIX con el CLI del host en el `extensions-dir` temporal y usa un arnés vacío como
extensión de desarrollo (el runner de pruebas lo exige): la extensión probada es la instalada. Tras salir el host
comprueba que no quedan procesos `server.mjs` de esa extensión ni carpetas `jav-ide-*` nuevas. Evidencia en
`.factory/extension/<host>-<modo>/` (`results.json`, `summary.json`, capturas PNG).

`/usr/local/bin/code-insiders` apunta a un volumen DMG con Insiders 1.110; se usa la app de `/Applications` (1.141).

## Evidencia (2026-11-06, macOS ARM)

| Host | Modo | Pasos | Servidores/carpetas que quedan |
| --- | --- | --- | --- |
| Cursor 3.28.7 (API 1.128.0) | desarrollo | 10/10 | 0 / 0 |
| Cursor 3.28.7 (API 1.128.0) | VSIX instalado | 10/10 | 0 / 0 |
| VS Code Insiders 1.141.0-insider | desarrollo | 10/10 | 0 / 0 |
| VS Code Insiders 1.141.0-insider | VSIX instalado | 10/10 | 0 / 0 |

Historial honesto de ejecuciones: la matriz final (tras endurecer el paso de revertir) pasó entera, con las tres
capturas en los cuatro casos. Antes, una ejecución de Cursor en desarrollo falló en «A y B limpios tras revertir»
(«Revertir archivo» actúa sobre la pestaña activa y Cursor tardó en mover el foco); la suite ahora espera a que la
pestaña objetivo esté activa y reintenta hasta 3 veces. Otra ejecución de Cursor en desarrollo obtuvo capturas vacías
(ver abajo). Ningún fallo dejó servidores ni carpetas.

Pasos de la suite (`extension/test/suite.ts`, dentro del host real con webviews reales):

1. Abrir A: el iframe carga del servidor de la sesión y conecta su WS (`status.editors ≥ 1`); el CSP servido tiene
   exactamente los ancestros informados; un WS con Origin ajeno se cierra (1008).
2. Editar A **por el mismo camino WS que usa el canvas** (`{type:"ops"}` firmado «Tú», cliente de prueba con el Origin
   del editor): pestaña sucia. El clic en el canvas **no** se automatiza: la extensión no puede tocar el DOM del
   webview y no hay permiso de Accesibilidad/Grabación de pantalla para conducir la ventana.
3. Guardar (`workspace.save`): el archivo del disco tiene el cambio; la pestaña queda limpia.
4. B a la vez: puertos, pids e instancias distintos; ediciones aisladas; B sin guardar no toca el disco; A sigue limpio.
5. Dos vistas de A: un solo documento y sesión, 2 editores conectados al mismo servidor.
6. 7 mensajes de webview mal formados rechazados (por la API de pruebas, misma validación); IPC mal formado y JSON roto
   rechazados; CSP del shell con nonce; sin rutas en el HTML ni en `/api/health`; `localResourceRoots` vacío.
7. `backupCustomDocument` (llamado por la API de pruebas: las ventanas de desarrollo de extensiones no escriben copias
   de hot exit) copia lo sin guardar sin tocar el archivo; `delete` la borra. Revertir A y B (comando del IDE): vuelven
   a disco y quedan limpios.
8. Cambio externo con A limpio: se recarga sin ensuciar.
9. Cerrar todo: los servidores terminan y sus carpetas se borran.
10. Reabrir A: el cambio guardado y el externo están; al cerrar, servidor y carpeta fuera.

Capturas: el servidor pide `screenshot` al editor del iframe (html-to-image dentro del webview) y se guardan como
evidencia visual (p. ej. el marco verde de B). Son best effort: en una ejecución de Cursor en modo desarrollo las
tres devolvieron «la página no tiene nada visible que capturar» (`src/editor/services/screenshot.ts`, con el culling
del viewport en curso de la unidad de rendimiento y grupos de editor estrechos/ocultos); se registran en
`results.json` sin fallar el ciclo de vida. Las demás ejecuciones las obtuvieron.

Pruebas de `node:test`: `tests/extension/{protocol,html,session}.test.ts` y
`tests/server/ide/{bridge,framePolicy}.test.ts` (19 pruebas); `npm test` completo pasa (3622/3622 al integrar
estas) y `npm run typecheck` sin errores.

VSIX: `build/extension/jav-design-ide-0.1.0.vsix`, 106 archivos, 10,3 MB (`extension.cjs`, `dist/server/{server,mcp}.mjs`,
`dist/editor/**`; sin pruebas ni `node_modules`). Construido con `vsce package`; no se publicó.

## Límites conocidos

- VS Code estable no está instalado: no validado. Windows/Linux no validados (el apagado por grupo de procesos es
  POSIX; en Windows solo se mata el proceso del servidor).
- Remoto (SSH/WSL/contenedores): `extensionKind: ["ui"]`; el servidor corre en local y lee/escribe por
  `workspace.fs`, pero no se probó.
- Hot exit real (restaurar tras cerrar el host con cambios sin guardar) no se pudo probar: el host desactiva las copias
  en ventanas de desarrollo. El contrato `backupCustomDocument` y la apertura con `backupId` están implementados; la
  restauración sin probar.
- ⌘S con el foco dentro del canvas no llega al IDE hasta que el editor reenvíe `jav-ide:save` (receta arriba);
  Archivo › Guardar y ⌘S fuera del iframe funcionan.
- Imágenes pegadas (`attachment:`) viven en la carpeta temporal de la sesión: el `.jav` guardado conserva la
  referencia, pero el adjunto no viaja con el archivo y se pierde al cerrar.
- El editor del iframe aún muestra la gestión de documentos; si se crea o abre otro, el puente vuelve al de la sesión
  (lo creado se descarta al cerrar).
- Sin permiso de grabación de pantalla no hay capturas de la ventana completa del host; la evidencia visual son las
  capturas del canvas (best effort, ver arriba).
- `apiRuntime` del servidor usa `~/.jav-design/agent` como `cwd` fijo de agentes API (código del coordinador); solo se
  usa si alguien lanza un agente API desde el chat de la sesión.
