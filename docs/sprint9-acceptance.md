# Sprint 9.1 · aceptación local

2026-11-11, rama `sprint9/prototipos-interactivos`, HEAD `3940549`. Implementación Sol medium;
revisión y aceptación independiente Astra medium. Solo provider Codex. Sin staging ni commits.

Evidencia final: [.factory/shots/sprint9-acceptance/](../.factory/shots/sprint9-acceptance/).
Evidencia de construcción: [informe del implementador](sprint9-implementation.md).

## Entorno y aislamiento

- Preview T3, Chrome 152 / Electron 44 del host, viewport 1280×800, perfil incognito y pestaña propia.
  No es el paquete Electron de Jav. `preview_status` seguido de `preview_open`; acciones mediante
  referencias accesibles o selectores DOM comprobados y `preview_act`, sin sustituir fullscreen.
- Servidor Jav propio 4971, documentos/private/fonts/skills/models temporales; ruta en `runtime.json`.
  `seed.py` crea tres frames sintéticos; sin leer/copiar documentos reales. Se usó el header RPC
  `x-jav-client` existente; intentos iniciales sin él fueron rechazados 403, sin debilitar la política.
- Primera revisión con dist del implementador. Tras el fix del borrador se ejecutó `npx vite build`
  y se recargó el dist nuevo; `PrototypeSection-CrxV9nOI.js` acredita el código corregido. El gate
  de bundle compila sin escribir dist: un intento de recheck anterior al build aún ejecutaba el viejo
  `PrototypeSection-FORHLfUG.js` y no se cuenta como aprobación del fix.
- ui-shots: Chromium headless aislado, `--blank-docs`, puertos 4972/5972, sin proveedores reales.
  El runner mezcla clics DOM sintéticos y entrada CDP; no se presenta como interacción física nativa.

## Resultado comprobado

| Flujo | Evidencia y resultado |
| --- | --- |
| Crear enlace UI | Seleccionar `qa-nav`, Prototipo, Añadir, Navegar, `qa-b`, Guardar. `ui-created-link.json` confirma la escritura real. |
| Borrador concurrente | Rojo/verde reales: `draft-race-red.json`, `draft-race-green.json`, `draft-conflict-browser.json`. Hover nuevo se conserva y el borrador click no se envía; aviso visible. Regresión automatizada añadida y aprobada. |
| Clic, hover, overlay y volver | En Preview: clic abre `qa-c` sobre base; Enter vuelve; clic navega a `qa-b`, entrada en `qa-hover` abre overlay. Escape fuera de fullscreen cierra el overlay. Runner exige cancelación del timer de la base inactiva. |
| Fullscreen del editor | Botón real activa `document.fullscreenElement` en el diálogo; botón de nuevo sale y conserva sesión. `fullscreen.json`, `fullscreen.png`. No API sustituida ni evento sintético fullscreen. |
| Tiempo/reinicio/salir/invalidate | Runner exige delay, reinicio, salida, cero ops y documento idéntico. Cambio de snapshot/revisión y documento cierra y cancela timers; conserva foco/cámara/selección. `ui/report.json`. |
| Panel mínimo | Captura y aserción DOM de ancho 320 px, selector dentro del panel. `ui/prototype-inspector-draft.png`, inspeccionada visualmente. |
| Descargar HTML desde UI | Botón Descargar HTML interactivo genera descarga real `prototipo.html`, 9322 bytes. `downloads.json` y copia exacta `prototipo-ui.html`. Sin notas canario. |
| Reabrir descarga sin Jav | Archivo descargado servido una vez en puerto separado 4973. Después se detuvieron Jav 4971 y el servidor estático 4973. El documento ya cargado ejecutó clic, hover, overlay, back por Enter, reinicio y delay. `timer-browser.json`, `html-browser.json`. No recarga tras detener servidores. |
| Fullscreen HTML | Botón real activa fullscreen sobre HTML, segunda pulsación sale. `html-fullscreen.png`, `html-browser.json`. |
| HTML totalmente offline | Runner abre el export como data URL con Network offline; click/overlay/back/restart/delay aprobados. `ui/prototype-html-offline.png`. No acredita carga offline de recursos remotos. |
| Diagnósticos | Preview termina con consoleEntries vacío (`browser-diagnostics.json`); runner registra cero Runtime.exceptionThrown y cero failures. Son canales observados, no una auditoría de todas las plataformas. |

Se inspeccionaron visualmente capturas de fullscreen del editor, HTML, panel a 320 px y conflicto.
La geometría/textos del fixture resultan legibles, sin cortes visibles en las muestras revisadas.
Los selectores `text=` dieron errores/timeouts del host; se sustituyeron por selectores obtenidos del DOM.

## Checks finales del integrador

- `npm run typecheck`: PASS (`typecheck.log`).
- `npm test`: **3909/3909**, cero fallos/skips, 61,05 s (`suite.log`).
- `npx tsx scripts/check-bundle.ts --json`: PASS, **633057/675840 bytes gzip** iniciales;
  margen **42783 bytes**, sin subir límites (`bundle.log`).
- `npx vite build`: PASS (`build.log`).
- `npx tsx scripts/ui-shots.ts --no-build --blank-docs --port 4972 --states prototype-draft-conflict,prototype-editor-player,prototype-html-offline,prototype-invalidation --out .factory/shots/sprint9-acceptance/ui`:
  cuatro escenarios PASS, cero excepciones/fallos (`ui.log`, `ui/report.json`).
- `git diff --check`: PASS. Antes de actualizar TASKS se comparó su diff y el de sprint8-status
  con la copia previa: idénticos. No se editó sprint8-status ni sprint8-cross-browser-acceptance ni adjuntos.

## Límites y limpieza

- Escape enviado por Preview mientras había fullscreen no lo abandonó. No se atribuye a fallo de
  producto ni se aprueba Escape físico/nativo; salida por botón y Escape fuera de fullscreen sí probados.
- El rechazo fullscreen del runner es **simulado**, distinto del éxito real de Preview.
- HTML puede cargar fuentes, imágenes o iconos externos. Preview observó Google Fonts y Lucide CDN;
  la navegación local funciona sin Jav, pero no se promete portabilidad offline de esos recursos.
- No se ejecutaron Electron empaquetado de Jav, Safari/Firefox, segunda pantalla, PowerPoint,
  accesibilidad ni nuevos turnos de proveedor dentro del producto. Pendientes externos de Sprint 8
  conservados sin aprobación ni dispensa. No bloquean el cierre local de implementación 9.1.
- Pestaña propia cerrada, servidores propios detenidos y sin listeners en 4971/4972/4973/5972
  (`listeners-final.txt` vacío). Temporales/evidencia conservados; ninguna configuración global alterada.
