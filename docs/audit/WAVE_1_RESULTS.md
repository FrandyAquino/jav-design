# Primera ola de implementación · 19 de diciembre de 2026

Base de integración `35f38d9a0b088f6a8fb4cdfcd05962e6bec0d2a2` en main. Los tres worktrees de T3 partieron de esa revisión. El integrador incorporó los cambios locales, remedió los hallazgos de dos revisiones independientes OpenAI y reservó los archivos comunes y la validación. El alcance termina en S01–S03. No se cambió el proveedor de la aplicación ni se hicieron solicitudes de inferencia reales.

## S01 · Guardado

Al cerrar, se esperan las publicaciones de documentos pendientes, borrados, escrituras en curso y estado de navegación. Cada id conserva su cola. El drenaje separa los fallos, solapa como máximo dos publicaciones nuevas por tanda y devuelve un error agregado al finalizar. El cierre espera también el historial de chat. Una edición que no pudo escribirse corre riesgo si termina el proceso. Los demás archivos escribibles sí deben conservarse.

El control anterior al cambio omitía B al fallar A. En el ensayo con dos fallos de proceso, se inyectó primero el rechazo de chat y después el de documento, y a continuación se invirtió el orden. La base solo alcanzaba el primer rechazo. En el candidato se observaron ambos, B quedó guardado y el proceso salió con 1. El control sano guardó ambos archivos y salió con 0. [Resultados de los procesos](evidence/wave1/process.json).

Las pruebas de regresión en `tests/server/storage/documents.test.ts` incluyen dos llamadas a flush en el mismo turno, una edición durante una publicación, borrado simultáneo y una versión inexistente cuya preparación fallida no debe cancelar el guardado ordinario. Las dos últimas correcciones de concurrencia se probaron primero contra el candidato inicial y fallaron antes de aplicar el ajuste.

[Mediciones completas](evidence/wave1/storage.json) en macOS arm64 y Node 24.22.2. Se alternaron 60 pares de guardados sanos de dos documentos tras cinco calentamientos por versión. El primer candidato secuencial superó el umbral de +10 % en p95 (94,35 → 107,73 ms). Se limitó la publicación concurrente a dos documentos por tanda y se repitió el control. En la última serie entre base y candidato integrado, la mediana fue 75,87 → 71,02 ms, el p95 88,50 → 80,01 ms y el máximo 95,93 → 92,83 ms. Se midió la duración de flush, sin incluir el arranque del proceso.

En 30 conflictos por versión, un escritor externo modificó A dos veces durante su publicación. El original externo se conservó en ambas versiones. Al reabrir B en otra instancia, el cambio estaba presente en 0/30 casos de la base y 30/30 del candidato. También se verificó el [caso de publicación rechazada](evidence/wave1/fixtures.json) del informe original.

## S02 · Equipos

La validación de la respuesta es atómica e incluye decisiones y límites. Cada archivo se comprueba al cargar y antes de escribir. Los datos rechazados quedan en su ruta y consumen una plaza. El aviso indica archivo y causa general. No hay reanudación automática. Un estado de escritura incierto conserva sus bytes originales incluso cuando el documento no está disponible.

En la prueba de reinicio real del servidor Node, dos equipos sanos y un tercero con mensaje en blanco e intención pendiente se abrieron dos veces. En la base no llegó a arrancar el servidor. El candidato inició en ambas ocasiones, marcó interrumpidos los dos sanos, avisó del id inválido y conservó el archivo byte por byte. No se invocó sendTeam. El caso de coordinación con respuesta vacía de `teams.mjs` terminó bloqueado y recuperable, sin mutar el diseño. Los ensayos focalizados cubren registros ilegibles, datos demasiado profundos, cupo, roundtrip y recuperación de una intención incierta. Ver [procedimiento](../sprints/sprint-16-teams.md#recuperar-un-equipo-aislado).

En 20 guardados de equipos pequeños la mediana fue 7,97 → 7,98 ms. El p95 aumentó de 8,08 a 12,18 ms y el máximo de 8,11 a 16,82 ms. El banco mide validación, escritura y sincronización de archivo y directorio juntas. No permite atribuir la variación del extremo a una sola etapa. No se evaluó el rendimiento con archivos de 32 MiB.

## S03 · Interacción

El encuadre predeterminado actual ya no reproducía el cruce histórico. Al desplazar el lienzo 65 px, el mapa volvió a recibir el gesto en DPR 1 y 2. A 960 × 600 el inspector tapaba parte del texto y el segundo botón del lienzo vacío.

La solución reserva prioridad de puntero para los tiradores mediante el orden de pintura, sin mover el mapa ni cambiar la opción manual. La ayuda vacía adapta sus columnas y la muestra a la anchura disponible. Se amplió `scripts/qa-canvas-drag.ts` con el escenario opcional `--overview`.

El [resultado de interacción](evidence/wave1/interaction.json) conserva los 57 controles registrados antes de detener la automatización del navegador. La base fallaba 27 y el candidato pasó 57 de 57. Se comprobó igualdad de los cuatro archivos de S03 con la copia que produjo el informe. Se cubrieron ocho tiradores sobre posiciones repartidas por las esquinas del mapa, escala de pantalla 1 y 2, rotación de 27°, redimensionado con tolerancia de 2 px, plegado por teclado, navegación y cancelación táctil. También se comprobó la visibilidad del texto y el acceso a los botones con ambos paneles y con reglas activas e inactivas.

**Pendiente de acreditación** — p95 de intervalos de resize ≤20 ms en la versión integrada. La prueba funcional no midió percentiles. Se detuvieron los lanzamientos de Chrome tras el aviso del llavero. No se abrió otra sesión de navegador ni de Electron para completar esa medición. La comprobación de escritorio empaquetado también queda fuera de esta pasada.

## Verificación de la integración

La [evidencia de verificación](evidence/wave1/verification.json) registra huellas de los 12 archivos de producto y pruebas contrastados con la copia de laboratorio. El chequeo de tipos y Vite terminaron correctamente. Se mantuvo la advertencia de importación dinámica de googleFonts. ESLint no encontró errores y conservó dos avisos anteriores en documents.ts. Los grupos focalizados de 134 y 35 pruebas se solapan.

Para evitar nuevas ventanas y avisos del llavero, la suite de Node se ejecutó con Chrome y Electron bloqueados. La primera pasada de npm test dio 35 fallos. La restricción también bloqueó Xcode, que necesitaba el Git del sistema, y la prueba de transporte agotó la espera de arranque de un proceso. Se usó el Git de Homebrew disponible y se limitó la concurrencia del runner de Node a cuatro conservando el patrón completo de pruebas y freezeSharedRoots. Resultado final de 6099 casos — 6040 aprobados, 59 omitidos y 0 fallidos. Las omisiones incluyen 41 por CHROME_PATH, 15 sin Chrome y 3 marcadas SKIP.

S01 y S02 quedan verificadas localmente en el árbol de trabajo. S03 conserva el estado IN_REVIEW por la medición pendiente. No se inició la ola 2 ni se hizo commit, push o despliegue.
