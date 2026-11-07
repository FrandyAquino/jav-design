# Sprint 7 · Escritorio multiplataforma: implementación y evidencia

Unidad de escritorio. Rama `sprint7-plataforma`, sin commits. Única máquina disponible: **macOS ARM (Apple
Silicon)**. Confirmado por la persona: sin Linux, sin macOS Intel y sin acceso al PC Windows. Esos gates nativos
quedan **bloqueados**; no se sustituyen por compilación cruzada ni Rosetta.

## Qué cambia

| Área | Antes | Ahora |
| --- | --- | --- |
| Empaquetado | `build` de package.json solo `mac` `dir` arm64; `codesign` con la ruta fija `release/mac-arm64` | `scripts/desktop-config.ts` (fuente única, validada contra el esquema de electron-builder 26.17 instalado) con mac arm64/x64, win x64/arm64 (NSIS + zip), linux x64/arm64 (AppImage + deb). `scripts/package-desktop.ts` la pasa con `--config` y firma ad hoc **cada** `.app` resultante en macOS (`codesign --sign -` + `--verify --deep --strict`). |
| Asociación `.jav` | Info.plist con `icon.png` (macOS espera `.icns`) | Sin icono propio: cada sistema usa el de la app en su formato (Info.plist sale con `icon.icns`). `rank: Owner`, UTI exportado `studio.jav.design.document` (conforma a `public.json`), `mimeType: application/x-jav-design` para Linux. Windows: solo el instalador NSIS registra (`"$appExe" "%1"`); el zip portátil no toca el registro. Linux: el `.deb` instala el tipo MIME y el `.desktop` (`Exec=jav-design %U`); AppImage solo con un integrador. |
| Primer arranque Win/Linux | `process.argv` no se leía | `javPathsFromArgv` (rutas, relativas contra `cwd`, `file://` de `%U`; sin interruptores de Chromium, sin UNC ni `file://host`, `.jav` sin distinguir mayúsculas, máx. 20). |
| Segunda instancia | filtraba `argv` por `.endsWith(".jav")` | `requestSingleInstanceLock({ files })`: la segunda instancia manda sus rutas ya resueltas (`additionalData`, que no se reordena ni lleva interruptores); la primera las revalida (absolutas, normalizadas, `.jav`). Sin `additionalData`, `argv` contra el `workingDirectory` de la segunda. |
| Leer el `.jav` | `O_NOFOLLOW`/`O_NONBLOCK` (valen 0 en Windows) + `fstat` | `desktop/files.ts`: `lstat` (no enlace, regular, ≤ 20 MB) → abrir → `fstat` con misma identidad `dev`/`ino` (bigint; en NTFS el FileId) → lectura acotada. |
| Carpeta de documentos | `homedir()/Documents/Jav Design` | `app.getPath("documents")/Jav Design` (OneDrive/redirigida en Windows, XDG en Linux). |
| PATH de agentes | `$SHELL -ilc` con `:` en todas | Solo macOS/Linux empaquetados; shells conocidas (fish → `/bin/sh`); separador del sistema; Windows hereda el del registro. |
| Menús | Menú de app de macOS en todas | `desktop/menu.ts`: en Windows/Linux sin `hide`/`hideOthers`/`unhide`/`windowMenu`; «Salir» (Ctrl+Q) en Archivo, «Acerca de» en Ayuda; «Explorador»/«carpeta» en vez de «Finder». |
| Windows | — | `app.setAppUserModelId("studio.jav.design")` (= `appId`, notificaciones y barra de tareas). |
| Servidor hijo | `child.kill("SIGTERM")` en Windows = TerminateProcess sin guardar | POSIX igual (SIGTERM al grupo). Windows: canal IPC y `{type:"jav:shutdown"}`; a los 5 s, `taskkill /T /F` del árbol. **Requiere el manejador en `src/server/main.ts`** (receta abajo); sin él, Windows cae al `taskkill` a los 5 s. |
| Snapshots | `/s/<token>` con `target=_blank` se denegaba (solo https salía) | `desktop/navigation.ts · classifyUrl`: solo `/s/<43 base64url>` exacto del propio origen abre una ventana propia (sandbox, sin Node, **sin JavaScript**, sin `window.open` ni navegación salvo su descarga); `/s/<token>/download` → `downloadURL` y diálogo de guardar (Descargas por defecto). Otro puerto/host local, `/S/`, `%2e`, consulta, fragmento, `file:` → nada. Descargas permitidas: `blob:` del editor, `data:` y la de un snapshot propio; el resto se cancela. El CSP `sandbox` del servidor no cambia. |
| Perfil aislado | — | `JAV_USER_DATA_DIR` (absoluta) → `app.setPath("userData")` antes de `ready`. `JAV_SMOKE_DOWNLOAD_DIR` solo con `JAV_ALLOW_DEBUG=1`. |
| CLI de agentes | `findBinary` sin `PATHEXT`; spawn directo de `.cmd` (EINVAL desde CVE-2024-27980); `process.kill(-pid)` | `src/server/agents/process.ts`: `PATHEXT` (solo .com/.exe/.bat/.cmd, en su orden), `Path`/`PATH`, `%APPDATA%\npm`, `~/.local/bin`, nunca carpetas relativas ni `node_modules`. **Nunca `cmd.exe`**: un atajo de npm se lee (≤ 64 KB, `lstat`+`fstat`) y se lanza `node.exe <script>` (el de al lado o el del PATH) o el `.exe` al que apunta; un `.cmd` que no es atajo de npm se rechaza con mensaje. Así no hay que escapar JSON/`%`/`^` y no hay inyección. `windowsHide`, `detached` solo en POSIX, parada con `taskkill.exe` por ruta absoluta (`SystemRoot`) `/T /F`. El runner por API no cambia. |

Archivos: `desktop/{main,platform,navigation,files,menu}.ts`, `src/server/agents/{process,cli,runner}.ts`,
`scripts/{desktop-config,package-desktop,desktop-matrix,smoke-desktop-packaged,smoke-desktop}.ts`,
`tests/desktop/{platform,builderConfig}.test.ts`, `tests/server/agents/process.test.ts`,
`tests/server/agents/assetsSecurity.test.ts` (solo la regex que fija la línea del `spawn`).

ACL: los directorios privados se crean con `0700`/`0600`; en NTFS esos modos **no** son una ACL (Node solo
mapea el bit de solo lectura). En Windows la protección real es la ACL heredada del perfil del usuario
(`%APPDATA%`, `Documentos`). No se ha cambiado el almacenamiento.

## Evidencia (macOS 27 ARM, Electron 44.10.0, electron-builder 26.17.0)

| Gate | Tipo | Resultado |
| --- | --- | --- |
| `npm run typecheck` | — | 0 errores |
| `npm test` | unidad/arquitectura | 3604/3604 |
| `tests/desktop/*`, `tests/server/agents/process.test.ts` | lógica pura de Win/Linux/macOS (rutas `win32`/`posix` simuladas) | 18 + 9 pasan. **No** es validación nativa de Windows/Linux. |
| Configuración de builder | esquema instalado | `validateConfiguration` acepta la nuestra y rechaza claves inventadas |
| `npx tsx scripts/package-desktop.ts` | **nativo** mac arm64 `dir` | `release/mac-arm64/Jav Design.app`: `lipo` arm64; firma ad hoc válida (`codesign --verify --deep --strict`); asar solo con `build/desktop/main.cjs` y `package.json`; fusibles RunAsNode 1, CookieEncryption 1, NodeOptions 0, NodeCliInspect 0, AsarIntegrity 1, OnlyLoadAppFromAsar 1, FileProtocolExtraPrivileges 0; Info.plist con tipo `.jav` (Owner, `icon.icns`) y UTI |
| `npx tsx scripts/smoke-desktop-packaged.ts --agent claude` | **nativo**, app empaquetada | primera ventana ~0,7–1,5 s; editor sin `require`/`process`; `.jav` en argv del primer arranque importado; segunda instancia con `Segundo.JAV` sale con 0 y la primera lo importa; iconos Lucide/Material/Phosphor; exportación PNG 320×200 renderizada por el editor empaquetado y HTML con `<svg>`; MCP empaquetado (`mcp.mjs` con el ejecutable + `ELECTRON_RUN_AS_NODE`) con 37 herramientas, `jav_export_react` escribe `.tsx` + `.css` en la carpeta temporal, `jav_export_image` devuelve imagen; snapshot abierto por `target=_blank` en ventana propia (sin `<script>`, con su botón), rutas locales ajenas no abren ventana, descarga guardada (69 905 B, sin el enlace del snapshot); **turno real de Claude Code** (cuenta del usuario, `claude-haiku-5-5`, permisos de lectura, tope 0,25 USD) → `idle`, llamó a `jav_get_state`, respondió OK, sin errores; SIGTERM con un cambio dentro del debounce → sale 0, servidor parado, cambio guardado; reabrir → nodos presentes, `window.json` y `server.log` en el perfil aislado; 0 procesos del artefacto al terminar |
| `npx tsx scripts/smoke-desktop.ts` | Electron sin empaquetar | sandbox/aislamiento, CSP, cierre con guardado, servidor parado |
| Codex real | — | No ejecutado (un turno real de Claude basta para el gate; Codex sigue cubierto por pruebas de argumentos). |

Aislamiento de la prueba nativa: `JAV_DOCS_DIR`, `JAV_USER_DATA_DIR`, `JAV_PRIVATE_DIR`, `JAV_FONTS_CACHE_DIR`,
`JAV_SKILLS_DIR`, `JAV_MODELS_DIR` y descargas en una carpeta temporal borrada al final; puertos libres al azar.
Toca fuera: `~/.jav-design/agent` (carpeta de trabajo vacía del runner) y Google Fonts (descarga Inter a la caché
temporal; `--offline-fonts` lo evita y entonces el snapshot falla). Las claves no se imprimen.

Hallazgos durante la prueba: un fallo con SIGKILL a la app dejaba el servidor huérfano (va en su grupo); la
limpieza ahora cierra con SIGTERM y recoge los procesos de la ruta del artefacto solo si al empezar no había
ninguno. La terminal de T3 exporta `ELECTRON_RUN_AS_NODE=1`: `smoke-desktop.ts` lo quitaba mal (arrancaba Electron
como Node) y leía `doc.children` de un documento v2; ambas cosas corregidas. Ojo: con el fusible RunAsNode activo,
abrir la app empaquetada desde una shell con esa variable la arranca como Node; desde Finder/Explorador no ocurre.

## No probado / bloqueado

- **Windows x64/arm64, Linux x64/arm64, macOS Intel: bloqueados** (sin máquina nativa). No hay artefactos
  cruzados: solo está en caché el zip darwin-arm64 de Electron y no se descargan ~100 MB por sistema para
  fingir validación. `package-desktop.ts --os win|linux --arch x64` existe y marca la salida como cruzada.
- Registro real de asociaciones: el `.app` de `dir` no está instalado; LaunchServices, el instalador NSIS y el
  `.deb` no se han ejecutado. `open-file` de macOS (doble clic en Finder) no se automatizó: `open -a` podría
  lanzar una instancia sin el entorno aislado y tocar documentos reales. Primer arranque y segunda instancia sí
  (por argumentos, que es el camino de Windows/Linux).
- Cierre ordenado en Windows: depende de la receta de `main.ts` de abajo.
- Linux AppImage en distribuciones que restringen user namespaces (Ubuntu 24.04+ con AppArmor) puede no arrancar
  el sandbox de Chromium; no se añade `--no-sandbox`.
- Windows sin firmar: SmartScreen avisará; macOS ad hoc sin notarizar: Gatekeeper avisará fuera de esta máquina.

## Receta de integración (coordinador)

### package.json

```jsonc
"scripts": {
  "desktop": "vite build && tsx scripts/build-desktop.ts && electron .",
  "desktop:build": "vite build && tsx scripts/build-desktop.ts && tsx scripts/package-desktop.ts",
  "desktop:smoke": "tsx scripts/smoke-desktop-packaged.ts",
  "desktop:matrix": "tsx scripts/desktop-matrix.ts"
}
```

y **borrar el campo `"build"`** (lo sustituye `scripts/desktop-config.ts`; con `--config` electron-builder ya no lo
lee y dejarlo duplica la fuente). `"main": "build/desktop/main.cjs"` y `"productName"` se quedan. Opcional:
`"author": {"name": "Jav Design", "email": "…"}` quita el aviso de builder (el `.deb` ya lleva `maintainer`).
Sin dependencias nuevas; lockfile sin cambios.

### src/server/main.ts (cierre ordenado en Windows)

Sustituir el bucle de señales por una función común y escuchar el canal IPC que abre la app en Windows:

```ts
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  // …el cuerpo actual del manejador, sin cambios…
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void shutdown());
// App de escritorio en Windows: no hay SIGTERM; la app pide el cierre por IPC y, si muere, el canal se cierra.
if (process.send) {
  process.on("message", (m) => { if ((m as { type?: unknown } | null)?.type === "jav:shutdown") void shutdown(); });
  process.on("disconnect", () => void shutdown());
}
```

### src/server/mcp.ts (opcional)

`ensureServer` usa `import.meta.resolve("tsx/cli")`, que en el bundle empaquetado falla si el servidor no está
arrancado (mensaje confuso, no inseguro): saltarlo con `process.env.ELECTRON_RUN_AS_NODE === "1"` y devolver
«abre Jav Design». Su `spawn(..., { detached: true })` debería llevar `windowsHide: true`.

### AGENTS.md

Fila de comandos: `npx tsx scripts/package-desktop.ts [--os … --arch … --target …]`,
`scripts/smoke-desktop-packaged.ts [--agent claude|codex]`, `scripts/desktop-matrix.ts [--run]`; en «Escritorio»:
`desktop/platform.ts` (argv/segunda instancia/PATH/carpetas), `navigation.ts` (snapshots y descargas),
`files.ts`, `menu.ts`; en `server/agents`: `process.ts` (búsqueda con `PATHEXT`, atajos npm sin shell, parada de
árbol). El CLI (`src/server/cli/*`) puede reutilizar `findExecutable`/`resolveLaunch`/`killProcessTree`.
