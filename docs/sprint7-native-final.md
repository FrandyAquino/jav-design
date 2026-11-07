# Sprint 7 · Arranque nativo final (macOS ARM empaquetado)

Fecha: 2026-11-06 · rama `sprint7-plataforma` · macOS 27.0.1 (26A434), Apple Silicon.

## Síntoma

Después de la recompilación final, `npm run desktop:smoke` fallaba siempre en `editorPage` («tiempo agotado: editor
cargado»). Pasó tres veces, también con la máquina sin otra carga. CDP elegía el destino `page` con la URL del origen
aislado, pero `Runtime.evaluate` devolvía `about:blank`, `readyState` `complete` y `<html><head></head><body></body></html>`,
sin errores. Mientras tanto, `fetch(origin)` desde Node devolvía 200 con el `index.html` compilado (1819 bytes).

## Diagnóstico (con pruebas, sin reintentar a ciegas)

1. En el camino de fallo, el diagnóstico ampliado del smoke registró `Page.getFrameTree` (marco con `url: ""` y
   `securityOrigin: "://"`), `Page.getNavigationHistory` (una sola entrada vacía) y los eventos `Page`/`Network`.
   Solo apareció `Page.frameStartedNavigating` hacia `http://127.0.0.1:<puerto>/`: la navegación empezaba y nunca se
   confirmaba. La URL del destino `/json/list` es la navegación pendiente, no una página cargada.
2. Se lanzó a mano el mismo `.app` con el entorno aislado. `lsof` no mostraba ninguna conexión del servicio de red al
   puerto del servidor, aunque el servidor respondía a `curl`. Al poco, el propio endpoint HTTP de CDP dejó de responder.
3. `sample` del proceso principal: el hilo principal estaba parado en `-[NSAlert runModal]` →
   `-[NSApplication runModalForWindow:]`. `agent-desktop list-windows` mostraba una única ventana visible del PID de
   la app, de 260×218 (una alerta; la ventana del editor sigue oculta hasta `ready-to-show`). Sin permisos de
   accesibilidad ni de grabación de pantalla no se pudo leer su texto. Tampoco se adjuntó lldb a la fuerza.
4. `electron .` (desarrollo) con el mismo `build/desktop` y con un registro de `dialog.*` cargó bien y no mostró ningún
   diálogo de la app. Por tanto, el fallo solo ocurre en el artefacto empaquetado, y ningún `dialog.*` de
   `desktop/main.ts` lo explica.
5. Prueba decisiva: el mismo artefacto con un único interruptor más, `--use-mock-keychain`, cargó el editor (título
   «Jav Design», ventana de 1440×896, sin alerta).

## Causa

El artefacto lleva el fusible `EnableCookieEncryption`. Antes de la primera petición de red, Chromium pide al llavero
de inicio de sesión la clave «Jav Design Safe Storage». `package-desktop.ts` firma ad hoc, así que cada compilación
tiene otro CDHash (la actual: `fc5bff8aa3f1946b6c334548169dffbbddad481a`). La compilación anterior, que sí pasó, dejó
el elemento del llavero con un ACL ligado a su binario. Con el binario nuevo, macOS muestra un diálogo modal que
bloquea el hilo principal. La navegación inicial y el servicio de red se quedan esperando, y CDP ve `about:blank`.
Esto explica por qué pasó antes en el mismo Sprint 7 y por qué falla de forma determinista tras recompilar. Lo del ACL
es una inferencia: por la regla de no inspeccionar credenciales, no se leyó ni se modificó el llavero. La causa del
bloqueo, en cambio, está probada por los pasos 3 y 5.

No es un fallo de `desktop/main.ts`, `desktop/navigation.ts`, el servidor ni el editor: `guardNavigation`/`loadURL` no
han cambiado, y en desarrollo y con el llavero aislado todo carga.

## Corrección (solo el harness)

- `scripts/desktop-smoke-args.ts` (nuevo, puro): `nativeSmokeArgs(os, cdpPort, extra)` añade `--use-mock-keychain`
  en macOS. Así la prueba nativa no lee ni crea nada en el llavero real de la persona, igual que ya aislaba
  documentos, perfil, privados, fuentes, skills, modelos y descargas.
- `scripts/smoke-desktop-packaged.ts`: lanza con `nativeSmokeArgs`. Si `editorPage` agota el tiempo, ahora también
  vuelca el árbol de marcos, el historial, los destinos, los últimos eventos `Page`/`Network` y el `server.log`
  aislado, junto con `uncommitted` (navegación sin confirmar con el servidor sano = hilo principal bloqueado).
  No se relajó ninguna aserción: siguen `#root *`, `readyState`, sin Node (`require`/`process` `undefined`), ventana
  de snapshot sin scripts, descarga, persistencia y cero procesos huérfanos. No se alargó ningún tiempo de espera.
- `tests/scripts/desktopSmokeArgs.test.ts`: regresión del orden de argumentos y del llavero simulado en macOS.

El producto no cambia: fusibles, sandbox, `contextIsolation`, sin preload. En un arranque normal puede aparecer
el aviso de macOS sobre «Safe Storage» tras sustituir una compilación ad hoc. La causa precisa del ACL no se leyó;
no se garantiza el comportamiento de otras instalaciones ni se ha probado una firma Developer ID estable.

## Verificación

| Comando | Resultado |
|---|---|
| `npm run desktop:smoke` | **pasa**: primera ventana en 1545 ms, `.jav` por argumentos y segunda instancia, PNG 320×200, HTML, MCP empaquetado (39 herramientas, `.tsx` + `.css`), snapshot en ventana propia (0 scripts) y su descarga, cierre con 0, persistencia, 0 huérfanos (`/tmp/jav-s7-native-final-smoke.log`) |
| `npm run desktop:smoke -- --agent claude` | **pasa**: lo mismo más un turno real `claude-haiku-5-5`, esfuerzo medium, solo lectura, presupuesto 0,25 USD: `status: idle`, herramienta `jav_get_state`, respondió OK, sin errores (`/tmp/jav-s7-native-final-agent.log`) |
| `npx tsx scripts/smoke-desktop.ts` (fuente, `electron .`) | pasa: sandbox, aislamiento, sin Node, guardado al cerrar, servidor parado, CSP (`/tmp/jav-s7-native-final-devsmoke.log`) |
| `npx tsx --test tests/scripts/desktopSmokeArgs.test.ts tests/desktop/*.test.ts` | 20/20 |
| `npm run typecheck` | sin errores |

Artefacto probado (no se recompiló: ningún archivo de `src/`, `desktop/` ni de la configuración de build era más nuevo):
`release/mac-arm64/Jav Design.app`, arm64 (`lipo`), firma ad hoc válida (`codesign --verify --deep --strict`),
`studio.jav.design`, CDHash `fc5bff8aa3f1946b6c334548169dffbbddad481a`. Fusibles: RunAsNode 1, CookieEncryption 1,
NodeOptions 0, NodeCliInspect 0, AsarIntegrity 1, OnlyLoadAppFromAsar 1, FileProtocolExtraPrivileges 0.

| Archivo | SHA-256 |
|---|---|
| `Contents/MacOS/Jav Design` | `993ee3084427e81c6f1d5b6766ab5137b08e1600f81a854eb32c1dafff014dd2` |
| `Contents/Resources/app.asar` | `75af3638f76e4939c039bd5a2f05cff6968f2c076d99f47c4f61f6d616c07e8e` |
| `Contents/Resources/server/server.mjs` | `3fa3f08546fc34dddf56ad5117e3a18fea42935db0b2c69a874068694dee48bc` |
| `Contents/Resources/server/mcp.mjs` | `77cb10065e0199353eed7716dad512745204afe7755e9136271e65997b29db59` |
| `Contents/Resources/editor/index.html` | `7f630aead68eda56aa00ea77004157dca46dd8bcba7e825cd7bfc7393ae1458c` |

## Límites

- No se ejecutó la suite completa (la ejecuta el integrador).
- Siguen bloqueados fuera de esta máquina: Windows, Linux, Intel, claves de API y la firma Developer ID/notarización.
  Esto no cierra el Sprint 7.
- No se pudo leer el texto del diálogo (sin permisos de accesibilidad ni de grabación de pantalla). La atribución al
  llavero se apoya en la prueba A/B del paso 5.
- `--use-mock-keychain` solo se usa en la prueba. El primer arranque real de cada compilación ad hoc sigue mostrando
  el aviso del llavero a la persona.
