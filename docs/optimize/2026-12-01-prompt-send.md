# Envío de prompts con selección: diagnóstico y corrección

Base de esta ampliación: `3e0f81c`, posterior a la optimización de selección múltiple. Las mediciones usan una copia privada fija del documento, sin cambiar documentos ni perfil de la persona. Nunca se ejecuta un proveedor real de IA.

## Causa confirmada

Seleccionar diez raíces abarca 1372 nodos expandidos; la región de captura, que conserva vecinos, contiene aproximadamente 3998 elementos. Antes de emitir `agent:send`, la captura automática clonaba cada elemento y copiaba cientos de propiedades CSS computadas mediante html-to-image. Después decodificaba un SVG enorme y codificaba PNG/base64 sincrónicamente. Desactivar solo la imagen conservando IDs redujo el envío a 1,1 ms, lo que aisló la captura como causa principal. La preparación del contexto en el servidor costó normalmente 2–5 ms (una corrida fría de unos 11 ms).

## Cambios

- La captura automática usa clonación DOM nativa, estilos inline y hojas compartidas completas, conservando fuentes, imágenes, pseudo-elementos, temas y media queries del viewport original. Los casos incompatibles usan el serializador canónico. Exportaciones manuales y MCP conservan su ruta anterior.
- PNG mediante `toBlob`, evitando la codificación síncrona y el viaje intermedio por base64.
- Captura y subida comparten plazo cancelable. Una captura tardía no inicia una subida; una subida incierta nunca se reintenta. Algunas descargas internas de recursos pueden completar su caché tras cancelar, pero no dibujan ni suben una captura descartada.
- Contexto fijado al hacer clic; cambiar documento, página, conexión o selección conserva el borrador sin enviar. También se comprueba que los nodos sigan existiendo en esa página.
- El chip y la vista vacía del chat resuelven únicamente los dos nombres visibles; el recuento de IDs reales no expande todas las instancias. La UI puede pintar el estado de preparación antes de capturar.

## Comparación controlada

Chrome de producción, cuatro sesiones nuevas B/C/C/B, página y diez IDs fijos, pestaña Agente abierta. Cada corrida acredita exactamente un CLI falso y una imagen adjunta. No se redujeron selección, región ni calidad para obtener el resultado.

| Métrica | Base 1 | Candidato 1 | Candidato 2 | Base 2 |
|---|---:|---:|---:|---:|
| Clic → envío WS | 2590,6 ms | 259,3 ms | 239,1 ms | 2554,8 ms |
| Clic → confirmación del servidor | 2603,9 ms | 280,0 ms | 252,3 ms | 2568,1 ms |
| Mayor tarea bloqueante | 1412 ms | 56 ms | 54 ms | 1388 ms |
| CPU en la ventana medida | 2722 ms | 357 ms | 322 ms | 2661 ms |
| Codificación síncrona del canvas | 24,9 ms | 0 ms | 0 ms | 23,8 ms |

Promedio clic→envío: **2572,7 → 249,2 ms**, aproximadamente **10,3 veces más rápido**. Mayor tarea bloqueante: **1400 → 55 ms**. Datos sanitizados en [prompt-send-evidence](prompt-send-evidence/); se omiten contenido, referencias y IDs de adjuntos privados. La CPU de diez clics de selección separados fue 356/328/342/369 ms: esta ampliación no demuestra una mejora sustancial adicional de ese gesto. Los resultados de selección y recuadro anteriores siguen en [2026-12-01-multi-selection.md](2026-12-01-multi-selection.md).

Reproducción: `npx tsx scripts/benchmark-prompt-send.ts --doc <copia> --page 1 --selected 10 --capture on --agent-selection --out <reporte.json>`. El harness rechaza Electron porque recompone PATH y podría iniciar proveedores reales. La confirmación del servidor **no mide la latencia de respuesta de un modelo**.

## Regresiones y límites

- `qa-selection-raster.ts`: 23/23 controles sintéticos y 29/29 con copia real. Referencia de píxeles: DOM real mediante CDP; referencia antigua: `rasterCanvas` canónico. Comprueba título, texto/fuente propia, icono, PNG, gradiente/sombra, rotación y máscara, además de CSS nesting/media queries/fallback y aborto. Un control negativo transparente falló diez aserciones y salió con código 1.
- Cambiar selección durante la captura reproducía un envío incorrecto en la base. Dos pruebas de candidato (cambio temprano y a 50 ms) conservaron el borrador, sin envío ni invocación del CLI falso.
- Arrastre/contorno en Chrome: 13/13; ciclo de gestos/cancelación: 12/12. La aceptación nativa de arrastre anterior continúa limitada por interferencia del puntero físico; no se relajan las guardas.
- Dos revisiones independientes no encontraron defectos de producto; revisión adicional de la guarda final de nodos borrados/trasladados sin hallazgos, con nueve pruebas focalizadas.
- El historial real consultado tenía cinco hilos, como máximo 259 entradas y unos 28k caracteres. No se demostró que seleccionar repinte el historial completo; no se añadió virtualización especulativa ni se cambió el servidor.
- Son resultados de este documento y equipo. Una tarea de 55 ms aún puede perder cuadros; no se garantiza 60 FPS para cualquier documento. Los recursos fríos, contenido fuera de vista y formatos que requieren fallback pueden costar más.

Validación final de fuentes: TypeScript sin errores y 4775/4775 pruebas aprobadas. Una corrida con QA concurrente tuvo un timeout de arranque de Chrome en `server/code/runtime.test.ts`; la repetición completa sin esa carga pasó. Lint focalizado del harness sin errores. Cuatro estados de `ui-shots` revisados visualmente y aprobados por separado con `--blank-docs`: selección, selección sin enviar y captura automática activada/desactivada. Las primeras corridas sobre copias con otras páginas chocaron con la siembra/virtualización del fixture; no se contaron como pases.

El bundle cumple sus topes (`check-bundle.ts --json`). Commit de implementación: `befb989`. Smoke final con el harness definitivo: clic→envío 252,7 ms, confirmación 268,2 ms, una imagen y una invocación falsa.

## Paquete y comprobación nativa

Paquete separado: `release/prompt-performance/mac-arm64/Jav Design.app`, Electron 44.10.0 arm64. Firma ad hoc y recursos verificados; recibo `release/prompt-performance/receipt.json`. Build ID: `9505e66272546b30d1300689985d2cdc900fd2d0913e415fed1a2a077cd41531`; hash de fuentes: `f6e283970d3441934273dc58a20b26d09fd9b346887119bd0d92d7dda2d2070a`. No reemplaza `/Applications` ni el paquete anterior.

La prueba nativa abrió ese ejecutable con perfil/documentos/servidor propios, seleccionó diez raíces mediante sus manejadores reales y ejecutó el módulo de captura incluido en el paquete. Resultado: **172,7 ms**, PNG de **1600 × 504**, **166898 bytes**, sin errores ni intentos de enviar/lanzar agentes. Imagen inspeccionada visualmente; datos en [native-capture.json](prompt-send-evidence/native-capture.json). Esta prueba mide captura nativa, no envío completo ni respuesta de IA.

Dos intentos previos se rechazaron porque el harness bloqueaba también `team:request` con `action:status` al conectar. Se permitió exclusivamente esa consulta de lectura y se mantuvo el bloqueo de todas las acciones de equipos y envíos de agentes. No se inició ningún proveedor. La prueba cerró solo sus procesos y eliminó su perfil temporal.
