# Documentos grandes · ampliación del 20 de noviembre de 2026

Base local `e527131`. Investigación paralela con tres agentes OpenAI: coste de operaciones, frames grandes y sincronización del servidor. Fixtures sintéticos; ningún diseño real modificado.

## Operaciones: atribuir antes de cambiar el clonado

El clonado independiente es parte del contrato mutable y atómico de `applyOps`. El perfil encontró trabajo adicional en `prototypeBatchProblem` y `motionProblem`: construían índices globales y recorrían el documento anterior aunque no hubiera enlaces ni timelines que validar.

Ahora cada validador primero recoge los nodos que usan su feature. Si no hay ninguno, termina; si los hay, conserva los índices y validaciones globales. No hay una caché de ausencia: el primer enlace o timeline añadido en el siguiente lote vuelve a validarse. Se conservan enlaces rotos preexistentes reparables, validación de origen/destino, independencia de objetos y undo.

31 pares alternados, diez calentamientos por versión, Node v24. Los resultados completos se comparan normalizando solo `meta.updatedAt`; se conservan muestras y rangos en `large-document-evidence/clone-paired.json`.

| Carga | Mediana base | Mediana actual |
|---|---:|---:|
| 10.000 nodos ordinarios | 3,912 ms | 2,778 ms |
| Mezcla de 14.771 nodos | 9,294 ms | 7,031 ms |
| Misma mezcla con 100 enlaces y motion | 9,030 ms | 9,029 ms |

La reducción es aproximadamente 29 % y 24 % en documentos sin esas features. Con features activas, el coste se mantiene. Son tiempos de `applyOps`, no latencia completa de interfaz, disco, red o modelo. Hubo una muestra alta de 14,982 ms; el archivo conserva la distribución.

Se descartó reemplazar el clonado con `structuredClone`: fue más lento. Una variante de copia por spread no mostró una mejora estable entre cargas. No se introdujo compartición mutable de subárboles.

## Varias ventanas: serialización reutilizada

`EditorHub.sendDoc` serializaba el snapshot por cada persona, además de la copia por defecto. Una caché que vive solo durante esa publicación reutiliza el JSON por página efectiva. Sigue enviando a cada conexión su documento, revisión y página correctos; no cambia deltas ni recuperación.

Con 10.000 nodos y doce personas en dos páginas: **13 → 2 serializaciones**, **6.797.011 → 1.045.694 bytes procesados por stringify**. El tráfico WebSocket permanece igual. Esta evidencia cuenta trabajo eliminado; no mide CPU ni representa doce agentes del modelo.

## Frames grandes: omitir trabajo visual fuera de pantalla

`content-visibility:auto` se aplica únicamente dentro del canvas a frames descendientes absolutos, con dimensiones numéricas finitas, recorte y al menos 64 hijos directos. La elegibilidad excluye grupos, instancias, máscaras, efectos, transformaciones, scroll y superficies con estado. Padres flex/grid quedan fuera; el layout interno de una caja fija puede mantenerse. No se desmontan nodos.

El layout effect desactiva la optimización antes de confirmar cualquier materialización y durante patches, edición de texto, crop o path edit. Los clones de captura y exportadores no heredan el selector del mundo vivo. La caché de elegibilidad solo admite los snapshots inmutables del editor.

Comparación Chrome B/C/C/B en sesiones independientes, tres muestras por sesión. Cada muestra combina una edición fuera de pantalla y veinte movimientos de cámara. La mediana conjunta de las seis muestras por versión para 100 secciones de 100 hijos pasó de **66,15 a 58,10 ms** (aproximadamente 12 % menos CPU). Las medianas por sesión fueron 65,76/66,54 frente a 50,92/58,28 ms; su media sugiere 17 %, pero ese agregado no es la mediana conjunta. Se conservan las muestras originales para no confundir ambos cálculos.

El DOM conserva 10.101 nodos. `checkVisibility({contentVisibilityAuto:true})` cuenta 1.100 hojas no omitidas por el navegador, frente a 10.000; incluye su margen de anticipación y no significa que todas estén dentro del viewport. Los tiempos de layout no mostraron una reducción clara. El control plano de 10.000 hijos mantiene todos montados y no muestra una mejora relevante: 79,12 frente a 76,95 ms, con dispersión entre sesiones.

Geometría de hojas lejanas y capturas decodificadas idénticas píxel a píxel entre base/candidato: sección lejana, hoja lejana, layout horizontal/vertical interno y casos excluidos de giro, backdrop y scroll. La QA general de virtualización pasó **50/50 controles**, incluyendo selección, arrastre, fuentes, componentes, materialización y exportaciones.

## Verificación

Typecheck y suite completa: **4.271 pruebas aprobadas**, cero fallos, canceladas u omitidas. Bundle inicial **467.717/675.840 bytes gzip**, sin elevar el límite. Las pruebas focalizadas cubren quitar y volver a añadir prototipos/motion, referencias inválidas, aislamiento del clonado, páginas independientes, recuperación y página borrada.

App macOS arm64 recompilada y ejecutada: Electron 44.10.0, Chromium 152. Geometría y capturas de secciones lejanas verificadas; conserva 10.101 nodos y 1.100 hojas no omitidas. Esta ejecución nativa no compara píxeles contra una app anterior ni acredita mejora de CPU nativa. Se inspeccionaron visualmente la cuadrícula lejana completa y el layout horizontal interno.

Ocho escenarios UI aislados aprobados, sin errores ni fallos: máscaras, resize de lados/hijo fill, crop en auto layout, edición de paths, reproductor e invalidación de prototipos y editor de motion. Inspección visual adicional de crop y un fotograma intermedio de motion.

Revisión independiente de validadores y de las guardas de contención, más revisión de sincronización del servidor. Evidencia completa en `.context/performance-round4/`; selección durable en `docs/optimize/large-document-evidence/`. App disponible en `release/mac-arm64/Jav Design.app`, sin reemplazar instalaciones ni publicar remotamente.

Límites: el documento aún se clona por completo; no se implementó copy-on-write. Un frame plano enorme sigue manteniendo sus descendientes; esta optimización beneficia secciones que cumplen el contrato. No hay mejora acreditada de latencia del proveedor ni certificación de Windows, Linux, Intel o Safari/Firefox.
