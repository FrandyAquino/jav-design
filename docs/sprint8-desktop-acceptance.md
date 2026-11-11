# Sprint 8 · aceptación de Electron empaquetado en macOS

Ejecución local del 2026-11-11 en `sprint8/presentar`, HEAD de referencia `4c5d3d4dced54c15b1959f87131ee44ab39fdb54`, con el WIP concurrente incluido y preservado. **Pasaron el smoke general del paquete y el smoke acotado de presentación, público, fullscreen y descarga PPTX.** Esta aceptación no cierra PowerPoint real, segunda pantalla física ni Safari/Firefox.

Evidencia: [sprint8-desktop-20261111](../.factory/shots/sprint8-desktop-20261111/). Solo se añadió `scripts/smoke-desktop-presentation.ts` y este informe. No se modificaron código de producto, TASKS, AGENTS ni specs; no hubo staging, commits, push, subagentes ni turnos de proveedores.

## Artefacto ejecutado

- Paquete fresco: `release/mac-arm64/Jav Design.app`, construido con `npm run desktop:build` a partir del WIP actual. Compilación y ejecución nativas **darwin/arm64**, Electron **44.10.0**, Chromium **152.0.7977.169**. No se ejecutó `electron .`, no se reutilizó el servidor del usuario y no se reemplazó `/Applications/Jav Design.app`.
- `Contents/Resources/app.asar` SHA256: `33f247de57a20e11b52dbae43f768c53975f134b301b37503219665d71dda5cc`.
- Ejecutable SHA256: `4b12029aad9f1ed6cdf8be3b9a1ecc1e1cb70b7cb856136d45bda5ee9971649a`.
- Firma ad hoc, identificador `studio.jav.design`, CDHash `3dd1be1fc3a8c5984e94b037536ba158f697ec92`; `codesign --verify --deep --strict` terminó con 0. No es firma de distribución ni notarización.
- Los 185 archivos regulares del paquete tienen hashes en `package-sha256.txt`; SHA256 de ese manifiesto: `326f66038835eddb5ebd1d2276e07eb0cdac0496abbf1e1799d4231ce0a69451`. Datos en `package.json`, `binary-file.log`, `codesign-details.log`, `codesign-verify.log`, `build.log`.

## Aislamiento

El smoke general existente usa documentos sintéticos, userData, privados, fuentes, skills, modelos y descargas temporales; `--use-mock-keychain` evita tocar el llavero real. No se pasó `--agent`. Su HOME se hereda como prescribe ese runner existente; no se lanzó ningún proveedor.

El smoke nuevo usa además HOME temporal, `/bin/sh` y fuentes offline. `JAV_DOCS_DIR` impide copiar documentos del usuario mediante el seed de escritorio. El servidor se crea desde `Contents/Resources/server/server.mjs`; el editor procede de los recursos empaquetados. Puertos elegidos dinámicamente y comprobados con `assertSafePorts`; los definitivos están en `report.json`. No se abrió 4573 ni se mataron servidores existentes. El fixture de dos slides se crea por RPC dentro de los documentos temporales y el flujo se conduce por controles reales del renderer mediante CDP del ejecutable empaquetado.

No se relajaron `sandbox`, `contextIsolation`, allowlists, permisos o fusibles. Se comprobó ausencia de `require`/`process` en el renderer del público; las opciones de endurecimiento se contrastaron además con los tests de escritorio. No se afirma haber leído `webContents.getLastWebPreferences()` del proceso principal en ejecución.

## Resultado por flujo

| Caso | Resultado y evidencia |
| --- | --- |
| Arranque general | **PASÓ**. Primera ventana en 3317 ms, importación de `.jav` por argumentos y segunda instancia que entrega el segundo archivo y sale. `general-smoke.log`. |
| Exportación general | **PASÓ**. PNG desde renderer empaquetado, HTML, MCP empaquetado por `ELECTRON_RUN_AS_NODE`, React e iconos de tres familias. Ventana de snapshot propia y descarga. `general-smoke.log`. |
| Persistencia y cierre | **PASÓ**. Cambios guardados al cerrar y reabrir, posición de ventana persistida, cero procesos huérfanos. `general-smoke.log`. |
| Presentador → público | **PASÓ**. Clic real en Diapositivas → Más formas → Con vista del presentador. `Page.windowOpen` observa exactamente `url: about:blank`, `windowName: jav-audience`, `userGesture: true`; aparece un target Electron aparte con ese nombre/URL y el portal pintado. `report.json`, `presenter.png`, `audience-slide1.png`. La creación exitosa acredita la integración del handler; no se instrumentó su callback directamente. |
| Restricción de ventanas | **PASÓ**. Rechazadas `about:blank` con otro nombre, `about:blank#fragment` y `data:` con el nombre permitido. Repetir la apertura vacía con el nombre del público conserva el número de ventanas; no aparece una tercera desde el editor ni una hija desde el público. `deniedBefore`, `singleAudience` y eventos en `report.json`. |
| Sincronización | **PASÓ**. Flecha derecha confiada mediante CDP sobre el presentador: contador `2 / 2` y raíz `desktop-slide-1` en el público. `keyDiagnostics`, `audienceAfterNav`, `audience-slide2.png`. |
| Fullscreen público | **PASÓ**. F desde el público activa y desactiva `document.fullscreenElement`; dos `fullscreenchange` reales `[true,false]`. Tamaño interior pasa de ventana a 1512×949 y vuelve a 1280×688. `audienceFullscreen`, `audience-fullscreen.png`. No se despachó ningún evento fullscreen sintético ni se sustituyó la API. Las medidas outer pueden seguir transitoriamente en animación de macOS; no son una consulta a BrowserWindow. |
| Fullscreen editor | **PASÓ en modo de una ventana**. Tras terminar la sesión de presentador, el botón Presentar entra en fullscreen real; F sale, con eventos `[true,false]`, y la presentación sigue activa. `editorFullscreen`, `editor-fullscreen.png`. |
| Cerrar público | **PASÓ**. Terminar en la vista del presentador elimina el target de audiencia. `audienceClose` en `report.json`. |
| PPTX desde UI del paquete | **PASÓ**. Dos descargas con renderer/puente/servidor empaquetados, predeterminada y con notas. Cada ZIP tiene dos slides, **6 formas nativas, 2 bloques de texto, 0 imágenes de diapositiva**, textos exactos del fixture y estructura OOXML válida. `packaged-default.pptx`, `packaged-notes.pptx`, `pptx-summary.json`, `pptx-downloaded.png`, `ooxml-*.log`. No es una captura de slide dentro de PPTX. |
| Notas PPTX | **PASÓ**. `DESKTOP-NOTE-CANARY` ausente en todos los XML predeterminados; opt-in solo en los dos parts `ppt/notesSlides/notesSlide*.xml`. No aparece como texto visible de slide. |
| Excepciones y limpieza | **PASÓ**. `Runtime.exceptionThrown: []` en las conexiones observadas; no equivale a un log completo de console.*. Main termina con código 0, servidor propio deja de responder y `pgrep` no encuentra procesos del paquete. Temporales propios eliminados, evidencia conservada. `report.json`, `cleanup.json`, `app.log`, `server.log`. |

Las capturas de presentador, audiencia, editor fullscreen y descarga se inspeccionaron visualmente: contenido sintético legible, notas solo en presentador y geometría sin cortes visibles en estas muestras. No es QA de todos los tamaños de pantalla ni de todos los efectos PPTX.

## Limitaciones e intentos conservados

- **Pendiente: F del editor mientras el público sigue abierto con foco físico real.** Un intento CDP no entró en fullscreen del editor; CDP no acreditó el cambio de foco nativo y el código enruta F por `audience.document.hasFocus()`. El informe de ese intento está en `cdp-editor-f-focus/`. El fullscreen del editor finalmente aprobado es el flujo normal de una sola ventana. No se atribuye el intento a un fallo confirmado del producto ni se oculta como aprobado.
- `agent-desktop permissions` devolvió Accesibilidad `denied`, Screen Recording `granted`; no se pidieron/cambiaron permisos ni se rodeó ese límite con AppleScript u otra herramienta de GUI. `native-permissions.json`. El runner CDP del paquete sí estaba autorizado.
- El inspector principal no se publicó porque el paquete mantiene `enableNodeCliInspectArguments: false`. Se conserva `inspector-unavailable/` y no se cambió el fusible. La implementación CDP de Electron tampoco ofrece `Browser.getWindowForTarget`; la aceptación usa estado/eventos DOM reales y dimensiones del renderer, no inventa eventos del proceso principal ni llamadas al handler de permisos observadas.
- Durante la construcción del runner hubo correcciones de selectores, foco y comandos CDP incompatibles. No se cambió el producto para satisfacerlo. `smoke-runner.ts` conserva la versión final reproducible.
- **No ejecutado:** segunda pantalla física/proyector y movimiento entre pantallas; PowerPoint real para abrir, editar y comparar fidelidad; Safari/Firefox. No se instalaron aplicaciones ni se usó Keynote como sustituto. OOXML demuestra estructura y objetos editables en XML, no fidelidad de Office.

## Comandos y comprobaciones

```sh
npm run desktop:build
npx tsx scripts/smoke-desktop-packaged.ts
npx tsx scripts/smoke-desktop-presentation.ts --out .factory/shots/sprint8-desktop-20261111
npm run typecheck
npx tsx --test tests/desktop/audience.test.ts tests/desktop/permissions.test.ts tests/server/export/pptx.test.ts tests/scripts/desktopSmokeArgs.test.ts
npm test
```

`typecheck.log`: aprobado. `focused.log`: **21/21** aprobadas. `tests.log`: **3897/3897**, cero fallos/skips, 61,66 s. Se repitió typecheck después de ajustar únicamente el momento de la captura durante la animación nativa de fullscreen; el smoke final también volvió a pasar. El smoke nuevo es la prueba de integración ejecutable y reutiliza las políticas puras ya cubiertas por los tests espejo existentes. Sin cambios en UI/producto, no se repitió el gate de bundle; se conserva el límite anterior de 675812/675840 sin ampliarlo.

Los validadores de la skill PPTX corrieron sobre ambos archivos finales, sin reparación, con Python 3.13 y dependencias ya cacheadas:

```sh
uv run --offline --python 3.13 --with defusedxml --with lxml python /Users/frandyaquino/.codex/skills/pptx/scripts/office/validate.py .factory/shots/sprint8-desktop-20261111/packaged-default.pptx
uv run --offline --python 3.13 --with defusedxml --with lxml python /Users/frandyaquino/.codex/skills/pptx/scripts/office/validate.py .factory/shots/sprint8-desktop-20261111/packaged-notes.pptx
```

El padre conserva la responsabilidad de reconciliar estados y hacer el commit final autorizado. Este informe acredita ejecución nativa del paquete para los flujos delimitados; no declara completo el Sprint 8 ni dispensa las aceptaciones pendientes.
