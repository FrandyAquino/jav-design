# Sprint 9.2 · aceptación independiente

2026-11-11, `sprint9/motion`, HEAD `3940549`, WIP preservado. Solo Codex; implementación Sol medium,
integración/revisión/QA Astra medium. Sin staging, commits, push ni publicación.
Evidencia: [.factory/shots/sprint9-motion/acceptance/](../.factory/shots/sprint9-motion/acceptance/).
El [informe del implementador](sprint9-motion-implementation.md) contiene su evidencia separada.

## Checks del integrador

- `npm run typecheck`: PASS, `typecheck.log`.
- `npm test`: **3919/3919**, cero fallos/skips, 78,88 s, `suite.log`.
- `npx tsx scripts/check-bundle.ts --json`: PASS, **635026/675840 bytes gzip**, margen **40814 bytes**;
  `bundle.log`. No se aumentaron límites ni reglas de arquitectura.
- `npx vite build`: PASS, `build.log`; servido dist fresco para Preview.
- `ui-shots --no-build --blank-docs --states motion-editor,motion-formats,motion-cancellation --port 4982`:
  3 escenarios PASS, `ui.log`, `ui/report.json`, cero failures/excepciones JS registradas.
- Regresión 9.1, `prototype-draft-conflict,prototype-editor-player,prototype-invalidation,prototype-html-offline`:
  4 escenarios PASS sobre el mismo build, `prototypes.log`, `prototypes/report.json`.
- `git diff --check`: PASS. `protected-files.json` verifica antes del cierre documental que AGENTS/TASKS,
  Sprint 8, informes 9.1, fuentes del reproductor 9.1 y su runner conservaban sus hashes base.

## Preview independiente y archivos reales

Se abrió Preview T3 tras `preview_status`, perfil incognito, 1280×800, servidor propio 4981 y carpetas
temporales docs/private/fonts/skills/models (`runtime.json`). Fixture nuevo de 400×240, raíz en x=400/y=200
y caja azul de 60×60; no se copiaron documentos reales. Primer arranque antes de estar listo devolvió
Connection refused; se cerró la pestaña fallida y se abrió una propia cuando el servidor ya escuchaba.

Desde UI: seleccionar frame, Motion, nodo Caja azul, propiedad x, keyframe 0 ms en x=20/ease-in-out,
keyframe 1000 ms en x=300, fps=10 y Guardar Motion. Scrub a 500 ms mostró **x=160** exacto con
mensaje de guardado confirmado (`preview-middle.json`, `preview-timeline.png`). Captura inspeccionada:
timeline, diamantes y controles visibles; frame blanco/caja azul sin recorte inesperado.

Se pulsó Descargar Motion una vez por formato desde sus controles. `preview-downloads.json` conserva
eventos, rutas y tamaños. Copias exactas en `preview-media/motion.*`; hashes/magic y ausencia de notas
canario en `media-files.json`. No son outputs fabricados ni resultados de un bridge simulado.

Los cuatro archivos se reabrieron en un fixture independiente servido en 4983. MP4/WebM mediante
HTMLVideoElement sobre Blob; GIF con ImageDecoder; Lottie con el reproductor oficial lottie-web 5.13.0
CanvasRenderer. Se midió el centro de la caja azul a 200/500/800 ms (se esperaban ~71,9/189,5/307,1 px).

| Formato | Bytes | Tiempo/tamaño | Centros X medidos |
| --- | ---: | --- | --- |
| MP4 AVC | 1652 | 1 s, 400×240 | 71,5 / 189,5 / 307,5 |
| WebM VP9 | 1542 | 1 s, 400×240 | 71,5 / 189,5 / 307,5 |
| GIF | 7509 | 10 frames de 100 ms, 400×240 | 71,5 / 189,5 / 307,5 |
| Lottie | 1311 | 1 s, 400×240, 0 assets raster | 72 / 189,5 / 307 |

`preview-media-result.json`: PASS, más de 3000 píxeles de caja en cada muestra y cero errores del
verificador final. `preview-media.png` inspeccionada: vídeos y canvas muestran la caja desplazada.
El primer verificador usaba URL HTTP sin soporte adecuado de seek; currentTime volvía a cero. La
evidencia de ese fixture queda en `http-seek-probe.json`. Cargar los mismos bytes como Blob resolvió
la medición; no se cambió el producto ni los archivos para hacerla pasar.

## UI, cancelación y fidelidad complementarias

El integrador ejecutó nuevamente los escenarios del repo con Chrome headless aislado y `--blank-docs`.
Comprueban edición/movimiento/eliminación de keyframes, play/pause/loop, cero ops durante preview,
guardado propio y conflicto concurrente, foco y ventana estrecha de 500 px. Se inspeccionaron
`ui/motion-middle.png` y `ui/motion-narrow.png`; preview y propiedades se apilan, timeline tiene scroll propio.

`ui/motion-decode-report.json` verifica además easing/hold/dimensiones Lottie con píxeles, raster Lottie
por efectos (10 PNG incrustados, frames distintos y aviso) y cancelación HTTP seguida de exportación real.
`motion-cancellation` inyecta deliberadamente un Image.src que no completa el raster: es **fault injection**,
no un bloqueo espontáneo observado. Revisión/cierre/cambio de documento limpian DOM/cupo y tres exportaciones
posteriores funcionan. Los tests Node de bridge/promesas son dobles; no sustituyen estos archivos reales.

## Diagnósticos y límites

- Preview T3 utiliza Chrome 152/Electron 44 del host; no acredita Electron empaquetado de Jav.
- `preview-diagnostics.json` registra errores CSP `base-uri 'none'` del helper previo de html-to-image,
  y avisos Canvas2D del verificador por readback. No se declara consola vacía ni se debilitó CSP.
  Los fixtures exportados conservan sus píxeles y no presentan Runtime.exceptionThrown en el runner.
- MP4 requiere soporte AVC y dimensiones pares; WebM soporte VP9. Se comprueba antes de codificar.
  GIF cuantiza a 256 colores, fondo blanco, tiempos en centésimas. Lottie complejo usa raster con aviso.
- Exportación limitada a 16 MiB/30 s y presupuestos documentados. No se ejecutó prueba de carga a
  máximos ni certificación universal de fuentes/imágenes. No se requiere audio en 9.2.
- No ejecutados: Electron empaquetado de Jav, Safari/Firefox, segunda pantalla, interacción física,
  PowerPoint ni proveedores reales del producto. Bloqueos de Sprint 8 intactos, no aprobados ni dispensados.
- Pestañas propias cerradas y servidores 4981/4983 detenidos; runner limpió 4982/5982. Consulta final
  sin listeners (`listeners-final.txt`). Temporales/fixtures conservados; sin cambios globales ni credenciales.
