# Sprint 8 · Safari y Firefox (2026-11-11)

**Estado: BLOQUEADO; aceptación real de ambos navegadores pendiente.** Se prepararon entorno y fixtures, pero ningún navegador solicitado llegó a cargar el editor. No hay capturas, geometría DOM, console/runtime del producto ni PPTX descargados desde Safari/Firefox. No se extrapolan los pases anteriores de Chromium.

Referencia: `master`, HEAD `3940549f6deeb4965419b66ca3c0c2fd96630b73` (incluye `c36caac`). Propiedad de esta tarea: solo Safari/Firefox; PowerPoint, segunda pantalla y foco físico siguen bajo el coordinador. Sin commits, staging ni push. Se preservaron `TASKS.md` y `documents/.attachments/` ajenos. No se modificó código del producto.

Evidencia: [artifacts de esta ejecución](../.factory/shots/sprint8-cross-browser-20261111-a/).

## Vías comprobadas y bloqueos

| Vía | Evidencia real | Resultado |
| --- | --- | --- |
| T3 preview | `preview_status`: `available:false`. Primer `preview_open` con `about:blank` rechazado como URL; segundo con HTTP creó pestaña `chrome-error://chromewebdata/` antes de arrancar el servidor. Pestaña propia cerrada. | Motor Chromium; no acredita Safari/Firefox. La API no ofrece selector de motor Safari/Firefox. |
| Nativa macOS | agent-desktop 1.0.2: Accessibility `denied`, Screen Recording `granted`, Automation `unknown`. Ver `desktop-status.json`. El coordinador ya había abierto la guía y solicitado el permiso. | No se intentó introducir entrada física, AppleScript, CGEvent ni otra vía para rodear la denegación. |
| Safari | `/Applications/Safari.app`, Safari **27.0.1**, build `22625.1.29.11.28`; `/usr/bin/safaridriver`. Sesión oficial W3C solicitada en 4964. | `session not created`: **"You must enable 'Allow remote automation' in the Developer section of Safari Settings to control Safari via WebDriver."** Respuesta íntegra `safari-session.json`. No se activó ese ajuste. |
| Firefox | Firefox **160.0** oficial mac universal, geckodriver **0.37.1** macOS arm64; sesiones headless reales solicitadas en 4965 con perfil exclusivo, nunca emulación/WebKit. | Ambas terminaron antes de abrir URL: `Process ... unexpectedly closed with status 1`. Log: **`sandbox_extension_issue_file_to_process failed ... 1 (Operation not permitted)`**, seguido de **`Could not find profile folder.`** Primero desde DMG de solo lectura, luego desde copia propia con perfil explícito. Ver `geckodriver.log` y `firefox-session.json`. No se desactivó sandbox ni se cambió seguridad. |

Firefox se descargó desde `https://download.mozilla.org/?product=firefox-latest-ssl&os=osx&lang=en-US`, redirigido a `https://download-installer.cdn.mozilla.net/pub/firefox/releases/160.0/mac/en-US/Firefox%20160.0.dmg`. `codesign --verify --deep --strict` aprobó. Firma: Mozilla Corporation, TeamIdentifier `43AQ936H96`, cadena Developer ID / Apple Root CA y ticket de notarización adjunto (`firefox-signature.log`). Hash del DMG registrado en `download-sha256.txt`; se verificó la firma de la app, no un hash publicado por Mozilla para el DMG.

Geckodriver procede de la release oficial `mozilla/geckodriver` v0.37.1 en GitHub. SHA256 descargado `d02b3f7003f999caf90974a2ef5da0286c05d01cee19112c86846d759fdba4f5`, coincidente con el digest del asset oficial (`geckodriver-digest.json`, metadatos completos `geckodriver-release.json`). No instalación global, extensiones, cambio de navegador predeterminado ni acceso a perfiles/cookies del usuario. Binario propio copiado a `/tmp/jav-s8-cross-browser-bin/Firefox.app/Contents/MacOS/firefox`.

## Preparación comprobada

- Build real del HEAD actual con `npx vite build --outDir /tmp/jav-s8-cross-browser-dist-a`: aprobado (`build.log`). No se usó el dist antiguo compartido. No se midió el gate de bundle de nuevo: no hubo cambios de código y este build no se presenta como certificación de su límite.
- Servidor propio 127.0.0.1:4963, tras `assertSafePorts({server:4963,safari:4964,firefox:4965})`. Rutas docs/private/fonts/skills aisladas bajo temporal registrado en `runtime.json`; fuentes offline. No se copiaron documentos privados. DocStore creó su starter por defecto; las pruebas añadieron solo documentos sintéticos.
- `seed-fixtures.py` ejecutó `createDocument`, `batch`, `createDeck` y `getState` reales. `fixture-result.json`: cinco raíces/17 nodos, `editorConnected:false`. Documento principal con none/fade/slide/smart a 2000 ms, notas canario, geometría que cambia y una quinta diapositiva con texto editable, imagen azul y subárbol amarillo con sombra/texto. Documento separado con portada/sección/contenido/cierre mediante API: **esto prepara el fixture; no acredita la inserción UI**.
- Copias `.jav` sintéticas conservadas en `synthetic-documents/`, datos en `synthetic-fixture.json`. PNG azul generado de forma determinista, sin dependencia global.
- `serve-fixtures.py`, `seed-fixtures.py` y `probe-session.py`: sintaxis Python comprobada. El servidor original y el sembrado se ejecutaron; el wrapper de reanudación se deja preparado, sin afirmar una segunda ejecución completa.

## Matriz pendiente: ambos navegadores

Todos los casos siguientes son **UNRUN**, por no haber sesión del navegador. No hay defecto reproducido del producto que reparar.

| Caso | Criterio al reanudar |
| --- | --- |
| Editor y cuatro plantillas desde UI | Abrir editor, seleccionar Diapositivas; insertar portada, sección, contenido y cierre con títulos propios. Cuatro commits UI, objetos editables, controles dentro del panel; capturas revisadas a ventana ancha y 600 px. |
| Preparar brief | Escribir brief, preparar en chat sin Enviar. Conservar proveedor y borradores previos; cero ejecución de proveedor y cero ops de documento al preparar. |
| Presentar normal y transiciones | Capturar estados intermedios/finales de fade, slide y smart; comprobar geometría y limpieza del árbol temporal. Salir y comparar documento/revisión antes/después; registrar mensajes WS para exigir cero ops durante sesión. |
| Movimiento reducido | Preferencia Siempre: salto inmediato y cero árbol transitorio. Probar activación durante transición y limpieza. |
| Público | Clic WebDriver/UI con activación de usuario real; `window.open` de audiencia, notas solo en presentador, avance/estado sincronizados. Registrar bloqueo del popup si ocurre; no forzarlo por script. |
| Láser y dibujo | Puntero y trazo básicos desde UI, reflejo de audiencia; limpiar y salir sin mutar documento. |
| PPTX notas off/on | Descargar por botón real en cada navegador; conservar ambos archivos. Canary ausente por defecto y solo en notesSlides al optar por notas. Confirmar formas/textos nativos con OOXML. |
| Raster visible | Extraer PNG del PPTX mixto y exigir alfa no vacío y píxeles azul/amarillo, revisar imágenes/captura reales. XML válido solo no acredita píxeles ni PowerPoint. |
| Console/runtime y geometría | Registrar errores/rejections durante todo el flujo; medidas DOM y desbordes. Capturas reales revisadas, no imágenes sintetizadas. |

## Reanudación concreta

1. El coordinador gestiona Accesibilidad con el usuario; volver a comprobar `agent-desktop permissions`. Para Safari WebDriver, el usuario debe habilitar explícitamente **Allow remote automation** en Safari si desea esa vía. Este informe no lo activa. Foco físico requiere aceptación nativa aparte.
2. Firefox requiere resolver por la vía autorizada de host/macOS el error de arranque anterior. No basta con crear el directorio de perfil: ya se intentó. Conservar sandbox y perfil exclusivo; no suponer que reinstalar o habilitar Accesibilidad lo corrige.
3. Desde la raíz del repo: `python3 .factory/shots/sprint8-cross-browser-20261111-a/serve-fixtures.py`. Compila a nuevo temporal, copia solo los fixtures sintéticos y sirve 4963 hasta Ctrl-C con limpieza en `finally`.
4. Safari: `/usr/bin/safaridriver -p 4964`; luego `python3 .factory/shots/sprint8-cross-browser-20261111-a/probe-session.py safari`. Firefox: `/tmp/jav-s8-cross-browser-bin/geckodriver --port 4965 --host 127.0.0.1`; luego el mismo probe con `firefox`. El probe guarda respuesta y cierra inmediatamente una sesión exitosa: solo verifica disponibilidad, **no ejecuta la matriz**. La app/driver de `/tmp` pueden necesitar descargarse/verificarse otra vez si el sistema los elimina.
5. Tras sesión viable, ejecutar la matriz con locators obtenidos del DOM/UI del navegador y conservar nuevos logs, PNG y PPTX aquí. No usar una evaluación DOM que eluda la activación del popup, ni scripts que den por aprobados los casos. Cerrar únicamente ventanas/perfiles/procesos propios.

## Validación y limpieza

`npm run typecheck`: aprobado (salida 0). `npm test`: **3.897/3.897**, cero fallos, cancelados u omitidos (salida 0; `typecheck.log`, `tests.log`). Son checks locales generales; no sustituyen los casos UNRUN. No se tocaron editor ni producto y no se ejecutaron ui-shots Chromium como sustituto.

Servidor 4963, safaridriver 4964 y geckodriver 4965 detenidos; consulta final sin listeners (`cleanup-listeners.txt`) y sin Firefox propio en ejecución. DMG desmontado (`firefox-unmount.log`). Se conservaron descarga/binarios/perfil exclusivo en `/tmp` y fixtures/evidencia para reanudar. No se cerraron ventanas ni perfiles del usuario. El servidor temporal original no queda en ejecución. No hay aceptación externa concedida ni dispensa de Safari/Firefox.
