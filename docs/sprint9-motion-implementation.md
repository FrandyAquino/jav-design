# Sprint 9.2 · Motion: implementación local

Implementación de `docs/specs/041-motion.md` en `sprint9/motion`, sobre HEAD `3940549f6deeb4965419b66ca3c0c2fd96630b73`, conservando el WIP de 9.1. Ejecutada directamente con Codex Sol medium, sin subagentes. No se hizo staging, commit, push, merge ni publicación. El padre conserva la revisión Astra y la aceptación independiente con Preview.

## Comportamiento entregado

- Botón Motion para un frame raíz. Panel diferido con pistas nodo/propiedad, regla, cabezal, diamantes seleccionables y arrastrables, controles accesibles de tiempo/valor/easing, creación y eliminación. Duración/FPS, play/pause, reinicio, scrub y loop locales. Sin autoplay, tampoco con movimiento reducido. La timeline tiene scroll propio; el panel lateral cabe a 320 px y el diálogo se adapta a anchos estrechos.
- Preview con `NodeView` sobre evaluación efímera; no emite operaciones por fotograma, cambia selección/cámara ni ejecuta enlaces de prototipo. Una confirmación guarda el borrador completo en un batch/un undo. Los nodos recibidos concurrentemente actualizan el selector. Una revisión distinta detiene playback/exportación; un conflicto en las pistas conserva el borrador y pide recargar. El servidor compara `expected` bajo el candado de batch, evitando sobrescrituras entre comprobar y guardar.
- Timeline opcional `motion` en frames raíz sin nota, con x/y/width/height/rotation/opacity/fill. Easing saliente linear, ease-in cuadrático, ease-out cuadrático, ease-in-out cuadrático por mitades y hold. El evaluador mantiene primer/último valor fuera del rango y respeta extremos exactos. Fill se normaliza a #rrggbb. No se convierten variables, tamaños hug/fill ni auto layout: la propiedad no disponible se desactiva o se rechaza con motivo.
- Validación sobre el resultado final del batch. Referencias borradas quedan inertes y reparables; una referencia nueva debe ser concreta e interna. Copia, pegado entre documentos, duplicación, variantes y prefijos de librería remapean internas y eliminan externas. Motion no se permite en overrides ni se hereda al expandir instancias. Importación/round-trip, DocStore, undo y redo conservan el modelo válido. Mover un frame animado a una posición que deja de ser raíz se rechaza hasta quitar su timeline; no se borra silenciosamente.
- Paridad `jav_get_motion`, `jav_set_motion`, `jav_export_motion`, catálogo de permisos, RPC, guías y skill pública. Consulta disponible al crítico; escritura por diseño/batch/zonas/read-only; exportación por permiso export y rechazo read-only/documento de grupo/zona ajena. El renderer recibe ids/formato/hash/revisión, nunca rutas. MCP usa el sandbox existente para escribir el resultado completo.

## Formatos y decisiones técnicas

MP4 real AVC/avc1 y WebM real VP9/V_VP9 usan WebCodecs y Mediabunny diferido: un canvas rasterizado por instante determinista, timestamps y duración explícitos, sin MediaRecorder ni captura de pantalla. Se comprueba soporte del codec antes de codificar. MP4 requiere dimensiones pares y da error claro si no se cumplen; nunca cambia a otro contenedor. Los vídeos opacos y GIF usan fondo blanco donde el documento es transparente.

GIF real usa gifenc, cuantización RGB explícita a 256 colores, loop infinito y delays acumulados redondeados a centésimas. Es una limitación propia del formato: no conserva transparencia ni precisión temporal inferior a 10 ms; la salida incluye aviso.

Lottie contiene formas y transformaciones nativas para frames/rectángulos/elipses simples, incluidos x/y, dimensiones, rotación, opacidad y fill. Las curvas cuadráticas se expresan con Bezier cúbico de tiempo lineal; ease-in-out se divide en su punto medio, y hold usa keyframes hold reales. Las dimensiones y coordenadas acopladas requieren timings compatibles. Contenido complejo, jerarquías/effects/layout fuera de ese subconjunto, opacidad del root o timings acoplados incompatibles usan secuencia PNG incrustada con los fps del documento y aviso de capas/pérdida de editabilidad. No hay expresiones ni código del documento en el JSON. El reproductor Lottie real verificó ambas rutas, además de comprobar la fidelidad de easing, hold y dimensiones mediante píxeles.

Límites: duración 100–30000 ms; FPS entero 1–60; 200 pistas, 200 keys por pista y 10000 total. Exportación: lados enteros 1–1920, ≤2073600 píxeles, ≤1800 frames, ≤600 millones de píxeles procesados, ≤2000 capas y ≤200000 capas por frames. La salida máxima es 16 MiB para caber en base64 dentro del transporte WS existente de 25 MiB; no se aumentó ningún límite existente. Tiempo máximo 180 s. Se comprueban presupuestos antes del trabajo y durante el render/encoding.

Un único trabajo, snapshot/hash/revisión fijos, progreso y cancelar. Cada espera de captura/importación/encoder compite con la señal de aborto. `finally` libera listeners, timer, renderer/DOM, encoder y cupo, aunque la API del raster no resuelva. Las descargas completas revocan su Object URL; al abortar no se descarga ni escribe salida parcial. El montaje se conecta desde App mediante un factory diferido para conservar las reglas services/features sin imports inversos.

## Dependencias y fuentes consultadas

| Paquete añadido | Versión | Licencia | Uso y fuente oficial |
| --- | --- | --- | --- |
| mediabunny | 1.65.2 | MPL-2.0 | Encoder/muxer local diferido. [Media sources](https://github.com/Vanilagy/mediabunny/blob/main/docs/guide/media-sources.md), [writing files/cancel](https://github.com/Vanilagy/mediabunny/blob/main/docs/guide/writing-media-files.md), tipos publicados para StreamTarget/CanvasSource/canEncodeVideo. |
| gifenc | 1.0.3 | MIT | Encoder puro local diferido, validado con ImageDecoder real. [README/API](https://github.com/mattdesl/gifenc#readme). |
| lottie-web | 5.13.0 | MIT | Reproductor real de QA; se carga solamente en el runner. [loadAnimation](https://github.com/airbnb/lottie-web/wiki/loadAnimation-options), [Usage](https://github.com/airbnb/lottie-web/wiki/Usage), código oficial CanvasRendererBase. |

Mediabunny añadió transitivamente `@types/dom-mediacapture-transform` 0.1.12 y `@types/dom-webcodecs` 0.1.13 (MIT). Versiones/integridades quedan fijadas en package-lock. No se modificaron sus fuentes. Las APIs se investigaron con `find-docs`/Context7 y tipos/código publicados antes de integrarlas; no hubo instalación global. `media-src blob:` permite reproducir los archivos locales en QA, manteniendo bloqueados los orígenes remotos de media y el resto de CSP.

## Validación y evidencia

Raíz de logs: `.factory/shots/sprint9-motion/implementation/`.

- `model-red.log`: fallo esperado inicial por módulo motion inexistente, antes de escribir implementación. `model-green.log`: primeros tres escenarios verdes. Las pruebas añadidas después ampliaron cobertura de límites, copia/pegado, librerías, instancias, importación, CAS, guardas, persistencia, cancelación y composición Lottie.
- `focused-final.log`: 19 checks verdes, incluidos arquitectura y catálogo MCP. `typecheck-final.log`: correcto. `full-suite-final.log`: 3919 pruebas verdes, 0 fallos/omitidas. La primera suite dejó un fallo en la limpieza de SIGTERM de CLI (`full-suite.log`); se conservó el log, no se cambió CLI ni su prueba. Pasó aislada (`runtime-cli-focused.log`, 9/9) y en las suites completas posteriores.
- `bundle-final.log`: inicial 635026/675840 bytes gzip (base 633057; +1969). Topes originales y reglas de arquitectura intactos. Permanece el aviso previo sobre import estático/dinámico de Google Fonts.
- `final-qa.log` y `final-qa/report.json`: estados motion-editor, motion-formats y motion-cancellation sobre build real actualizado. Sin errores JS ni comprobaciones fallidas. Incluye escritura UI, movimiento/eliminación de keys, play/pause/loop, cero ops, inicio/medio/final, concurrencia, foco y ancho estrecho.
- `final-qa/downloads/`: cuatro descargas reales desde la UI. `final-qa/motion-decode-report.json`: codec, magic, bytes, 320×200, duración 1000 ms y hashes distintos. MP4/WebM reproducidos por HTMLVideoElement; GIF decodificado por ImageDecoder (10 frames, 10×100 ms, loop infinito). Lottie reproducido por lottie-web, incluyendo secuencia raster con 10 assets y frames distintos. No aparecen notas canario.
- Fidelidad Lottie: centroides reales ease-in-out `[49.5,74.5,149.5,224.5]`; hold `[49.5,49.5,149.5,199.5]`. Dimensiones nativas medidas `[60,60]`, `[90,80]`, `[114,96]`.
- Cancelación: prueba real por HTTP abort, cambios de revisión/documento y cierre. Fault injection **declarada** de Image.src retiene el onload del raster para probar una espera que no termina; no sustituye el encoder ni fabrica archivos. Retira DOM y libera cola; las tres exportaciones siguientes funcionan. `tests/server/api/motionRpc.test.ts` usa un bridge doble, y `tests/editor/services/motionExport.test.ts` promesas controladas: se distinguen de la prueba Chromium real.
- `regression-9.1.log` y `regression-9.1/report.json`: cuatro escenarios de prototipos pasaron sobre el build final, sin errores JS.
- `protected-baseline-check.json`: 14 archivos protegidos conservan SHA256 de la base, incluidos AGENTS/TASKS, informes Sprint 8/9.1 y pruebas de 9.1. `changed-files.json` enumera solo la contribución 9.2 e integraciones aditivas. `diff-check.log`: sin errores. HEAD e índice permanecen sin cambios.

Capturas revisadas con imágenes locales: `final-qa/motion-middle.png`, `motion-narrow.png`, `motion-conflict.png`. La timeline tiene scroll horizontal propio; la vista estrecha apila preview/controles y permite scroll vertical sin ensanchar el shell.

## Reproducción para el padre

Desde `/Users/frandyaquino/jav-design`, sin documentos reales:

```sh
npm run typecheck
npm test
npx tsx scripts/check-bundle.ts --json
npx tsx scripts/ui-shots.ts --blank-docs --states motion-editor,motion-formats,motion-cancellation --port 4682 --out .factory/shots/sprint9-motion/parent-motion-qa
npx tsx scripts/ui-shots.ts --no-build --blank-docs --states prototype-draft-conflict,prototype-editor-player,prototype-invalidation,prototype-html-offline --port 4682 --out .factory/shots/sprint9-motion/parent-prototype-qa
git diff --check
```

El primer ui-shots construye el editor; no usar `--no-build` después de cambiar fuentes sin reconstruir. El runner crea documentos/Chrome/privados/fuentes/skills/modelos/instanceId temporales aislados. No reutiliza Documents, adjuntos, perfiles ni credenciales reales.

Pendiente del padre: Preview independiente y revisión Astra. No se ejecutaron ni se acreditan Electron empaquetado, Safari/Firefox, segunda pantalla, PowerPoint ni proveedores reales. No se repitieron sus bloqueos previos. No se amplió a 9.3, Sprint 16, audio o publicación. Los límites de tamaño y el subconjunto editable de Lottie son decisiones explícitas de esta implementación, no una dispensa de los cuatro formatos.

Inventario y resultado estructurado: `docs/sprint9-motion-implementation-result.json`.
