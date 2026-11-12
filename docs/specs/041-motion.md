# 041 · Motion: línea de tiempo y exportaciones

Sprint 9.2. Implementado y validado localmente, implementación guardada en 9b0bfc3.
Evidencia: [estado](../sprint9-motion-status.md), [aceptación](../sprint9-motion-acceptance.md) y
[revisión Astra](../sprint9-motion-review.md).
Continúa sobre 9.1 local sin commit. No incluye 9.3, Sprint 16, audio, edición de vídeo ni publicación.

## Resultado esperado

La persona selecciona un frame, abre Motion, define duración y fotogramas por segundo, añade
keyframes por propiedad y reproduce o mueve el cabezal para inspeccionar cualquier instante.
Puede descargar MP4, WebM, GIF o Lottie del mismo recorrido. La sesión no modifica el documento
por fotograma: solo editar pistas/keyframes produce operaciones y undo. Los agentes pueden crear
y consultar la animación mediante herramientas documentadas, con las mismas guardas del editor.

## Modelo y evaluación

- Timeline opcional de frame raíz, con duración en ms y fps. Pistas de nodos concretos de su subárbol,
  sin editar descendientes virtuales de instancias. Propiedades mínimas: x, y, width, height,
  rotation, opacity y fill sólido. Cada pista tiene una sola propiedad y tiempos ordenados únicos.
- Valores numéricos finitos dentro del dominio de la propiedad; fill como color sólido normalizado,
  sin expresiones/HTML/URLs. Dimensiones animadas numéricas, sin interpolar hug/fill ni variables.
  Controles explican las propiedades disponibles y no convierten silenciosamente layout o variables.
- Easing por tramo/keyframe saliente: linear, ease-in, ease-out, ease-in-out y hold. Evaluador puro
  determinista en core; extremos exactos, clamp temporal, segmento anterior al primer keyframe y
  posterior al último definidos (mantener primer/último valor). Hold salta al tiempo del siguiente.
- Comienzo en 0; duración 100–30000 ms, fps entero 1–60. Límites iniciales: 200 pistas por timeline,
  200 keyframes por pista y 10000 total; máximo 1800 frames exportados. Validación estricta, sin
  propiedades desconocidas ni claves reservadas. Los límites son de producto y constan en mensajes.
- Batch atómico y validación sobre el resultado final: puede insertar destino y pista juntos.
  Cambios estructurales no corrompen las pistas; destinos borrados quedan inertes y reparables o
  se podan de forma explícita/documentada en la misma operación. Duplicación/pegado/variantes/librerías
  remapean referencias internas y eliminan externas, sin colisiones entre documentos.
- Round-trip, importación/reparación, undo/redo e historial conservan motion válido. Ausencia mantiene
  el comportamiento estático. Motion no se hereda accidentalmente de componentes a instancias.
- La duración pertenece al frame; playback no dispara enlaces de prototipo ni cambia slides.
  Exportación estática actual sigue estática. Reproducir motion dentro de prototipos puede quedar
  fuera de 9.2: no es un requisito de estados interactivos ni de sincronización de dos relojes.

## Editor

- Panel diferido con filas por nodo/propiedad, regla temporal/cabezal y keyframes visibles. Seleccionar
  y mover/eliminar keyframes, añadir en el tiempo actual y editar su valor/easing. Controles numéricos
  accesibles para tiempo/valor, además de interacción visual. No basta un formulario sin timeline.
- Duración/fps, play/pause, reiniciar, loop local y scrub. Renderizar con NodeView y evaluación pura
  sobre snapshot efímero, sin enviar ops durante playback. Resolver temas, fuentes, imágenes e iconos
  con los caminos existentes. Preview no cambia cámara/selección ni persiste el tiempo actual.
- Ediciones confirmadas en un batch/un undo. Detectar borradores obsoletos por documento y pistas;
  conservar borrador y avisar, no sustituir por índice una pista cambiada por otro agente.
- Salida/cambio de documento o revisión cancela playback y exportación, limpia RAF/timers/listeners/DOM,
  restaura foco y permite volver a abrir. Respetar movimiento reducido: no autoplay; scrub funciona.
- Controles usables en panel estrecho; timeline con scroll propio, sin ensanchar el shell.

## Exportación

Las cuatro opciones son funcionales, no solo botones o cambios de extensión. Snapshot/documento/
revisión fijados, progreso y cancelar, un trabajo a la vez, limpieza en finally y cola liberada aun
si captura/codificador queda pendiente. Rechazar dimensiones, duración, frames, memoria/salida fuera
de límites antes de comenzar y durante trabajo. No guardar un archivo parcial ni emitir descarga al
abortar. Cerrar recursos del codificador y Object URLs. Un reintento posterior debe funcionar.

- MP4 y WebM: raster de instantes deterministas del renderer real, codificado con soporte local de
  navegador y contenedor correcto. Preferir WebCodecs más muxer mantenido y diferido; MediaRecorder
  solo si demuestra duración/cadencia y no pierde frames bajo carga. Sin capturar escritorio/pantalla,
  cámara/micro ni pedir permisos. Verificar compatibilidad antes del trabajo y dar error claro si el
  navegador no soporta el códec solicitado; no devolver WebM con nombre MP4. Deben funcionar en el
  Chromium disponible de aceptación, con reproducción y movimiento comprobados.
- GIF: archivo animado real con tamaño, loop y delays correctos. Cuantización explícita y acotada;
  encoder local mantenido o puro bien probado, diferido. Decodificar y comprobar más de un frame.
- Lottie: JSON válido de composición animada con timing/easing correspondiente. Usar formas y
  transformaciones nativas donde son representables; rasterizar contenido complejo con aviso de
  las capas afectadas. Si un efecto/layout animado exige secuencia raster, declarar esa pérdida de
  editabilidad y acotar bytes; nunca omitirlo silenciosamente. Incluir imágenes locales necesarias
  y no exportar notas/conversaciones/credenciales. No ejecutar expresiones ni código del documento.
  Validar con reproductor Lottie real diferido de QA, no solo JSON.parse.
- No red ni servidor de conversión externo. Dependencias npm necesarias se añaden solo al proyecto;
  ningún binario/configuración global. No ffmpeg instalado en esta máquina. No subir límite de bundle.
- API/MCP debe permitir consultar/editar pistas y solicitar exportación con permisos y sandbox existentes.
  Reutilizar puente de captura/exportación cuando se necesite editor conectado. Lectura para critic;
  escritura diseño, zonas/grupos y rechazo read-only; exportación bajo permiso export. Declarar catálogo
  antes de registrar herramientas y actualizar guías/skill. No aceptar rutas arbitrarias en el renderer.

## Arquitectura

`core/model/motion` y evaluación/render puros: sin Node, DOM ni React. `editor/features/motion` y
`editor/services` contienen sesión/preview/captura/codificación, cargados por import(). Serializadores
puros pueden vivir en `core/export`; I/O/sandbox/RPC en server. Editor y server no se importan.
Reutilizar batch, store, NodeView, rasterización, fuentes/iconos y mecanismos de cancelación existentes.
No cambiar límites/reglas de arquitectura. Bundle inicial máximo 675840 bytes gzip (base 633057).

## Aceptación

1. Pruebas del modelo/evaluador: interpolación y easing con puntos conocidos, hold/extremos,
   validación de números/colores/tiempos/límites, atomicidad, referencias y remapeo, round-trip y undo.
2. Pruebas reales de RPC/catálogo/guardas y exportación. Cancelación, revisión/documento cambiado,
   excepción y trabajo siguiente no bloqueado. Tests con dobles distinguidos del navegador real.
3. Fixture aislado en navegador: crear keyframes desde UI, mover cabezal, editar/mover/quitar,
   play/pause/loop, confirmar cero ops durante playback y preview de inicio/medio/final diferente.
   Prueba estrecha y capturas revisadas con ui-shots --blank-docs; Preview según reglas del host.
4. Descargar las cuatro salidas: verificar magic/container/duración/dimensiones, reproducir MP4/WebM,
   decodificar GIF y reproducir Lottie; capturar tiempos distintos y comparar movimiento visual.
   Comprobar efectos complejos y avisos de raster, y notas canario ausentes.
5. Typecheck, suite completa, bundle, diff --check y revisión final Astra. Mantener regresiones de 9.1.
   No reclamar Electron empaquetado ni Safari/Firefox desde Chromium. No repetir bloqueos de Sprint 8.

## Ejecución y preservación

Precisiones del contrato implementado: easing cuadrático (ease-in/out/in-out); MP4 AVC con dimensiones
pares, WebM VP9; GIF RGB de 256 colores y fondo blanco, delays en centésimas. Lottie conserva formas
simples y transforma curvas; contenido complejo usa secuencia PNG incrustada con aviso, sin prometer
editabilidad. Límites de exportación: 2073600 píxeles por frame, 600 millones procesados, 2000 capas,
200000 capas por frames, 16 MiB de salida y 180 s. Conserva los topes existentes de WS y bundle.
`jav_set_motion.expected` compara JSON anterior bajo candado; `jav_export_motion` usa el puente
con snapshot/hash/revisión y escribe solo el resultado completo mediante el sandbox existente.
No se automatiza playback dentro de prototipos: Motion tiene sesión propia y 9.1 conserva su contrato.

Rama `sprint9/motion`, HEAD 3940549 con 9.1 sin commit preservado. Manifest/patch base en
`.factory/shots/sprint9-motion/`. Sol medium implementa el bloque integrado; Astra retiene revisión
y aceptación independiente. Únicamente provider codex; sin subdelegación del implementador.
No staging/commit/push/merge/publicación, documentos reales, adjuntos ajenos, credenciales,
configuraciones globales ni permisos del sistema. Actualizar solo seguimiento 9.2 al finalizar;
Sprint 8, 9.1 y planificación previa del Sprint 16 permanecen intactos salvo conexiones documentadas.
