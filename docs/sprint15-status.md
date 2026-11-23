# Sprint 15 · Registries shadcn

Implementación desde `ab4c9f9`, en el worktree T3 `sprint15/shadcn-registries`. Trabajo exclusivamente con modelos OpenAI y commits locales; sin remoto/publicación ni diseños reales modificados. Sprint 16 y las optimizaciones de la base son evidencia histórica separada.

Actualización del 23 de noviembre: Sprint 15 integrado en `master` mediante fast-forward a `0558b4f`; corrección posterior de empaquetado en `f0bac61`, typecheck y 4.346 pruebas aprobados, más 21 controles Electron macOS arm64 con registry HTTPS real. Detalles en [aceptación nativa](sprint15-desktop-acceptance.md).

## Implementación

- Catálogos/elementos, namespaces, dependencias transitivas, fragmentos y paginación con continuidad. HTTPS público con DNS fijado, redirecciones acotadas, caché por URL/credencial y tokens write-only por origen exacto.
- Conversión React/TSX/Tailwind a capas nativas mediante worker WASM y Chrome opaco. Variantes CVA literales, propiedades de texto, slots comprobados, variables claro/oscuro y recursos raster incorporados. PNG únicamente como referencia original. La matriz distingue compatible, parcial y no compatible por elemento.
- Kits publicados mediante librerías existentes, sin duplicación al reimportar. Fusión de tres versiones, decisiones local/origen/ambas, bases efectivas de consumidores, overrides, CAS, undo/redo y recuperación por huellas sin replay.
- Comprobación periódica y al abrir, pausa/pin, aplicación automática sin conflictos, rollback y desconexión que conserva componentes. Retención protegida de revisiones y prioridad de acciones humanas sobre consultas periódicas.
- Interfaz diferida de importación, comparación, conflictos y ajustes. Paridad MCP: catálogo/estado, jobs, previews multimodales y operaciones; las claves no están disponibles a agentes.

Contratos: [spec 063](specs/063-registries-shadcn.md), [matriz de compatibilidad](sprint15-compatibility.md). Los límites son explícitos: no se promete convertir todo código React ni comportamiento interactivo arbitrario.

## Verificación

La suite completa del cierre inicial pasó **4.344/4.344**, sin fallos ni omitidas, con concurrencia 4. Typecheck aprobado. La primera ejecución detectó expectativas MCP por actualizar y falta de `dist`; la siguiente detectó que el empaquetado del nuevo runtime activaba npm dentro de una prueba antigua de 30 s. Se separó esa preparación explícita de distribución. Esos intentos fallidos no acreditan cierre.

La aceptación integrada con proveedor HTTP fixture ejecuta main, editor, MCP, compilador y Chrome reales. Comprueba importación editable, uso de librería, instancia/override, revisión nueva, conflicto/resolución, actualización, undo, reinicio con nuevo proceso, no duplicados y caída del proveedor. HTML/React conservan texto nativo sin código remoto; PNG fuente/exportado 320×160, fondo idéntico y caja de título dentro de ±1 px. El fixture no equivale a un proveedor de Internet.

Diez capturas UI cubren catálogo, parciales, conflicto, error, carga, cancelación, credenciales y viewport estrecho. La comparación detectó una fuente que caía a fallback en el sandbox: se incorporó Inter en ambos previews y se repitió la aceptación. No se limita a contar nodos o mostrar raster.

Consultas reales de solo lectura a shadcn, Kibo y MagicUI están en [public-sources.json](sprint15-evidence/public-sources.json). Los JSON exactos/licencias fijados se convierten con Chrome real: Button oficial produce 48 variantes; Kibo Announcement composición/slots; MagicUI Shimmer una muestra estática. Se clasifican parciales por sus comportamientos omitidos. No se ejecutaron modelos durante esas conversiones.

Bundle inicial: **468.443/675.840 bytes gzip**, sin elevar límite; [medición](sprint15-evidence/bundle.json). El editor se reconstruyó explícitamente para QA. El [runtime empaquetado](sprint15-evidence/package-runtime.json) convirtió fuera del repo, con Node/Chrome y recursos distribuidos, sin npm en el proceso de conversión. Esa comprobación inicial no acreditaba Electron. La aceptación posterior de macOS arm64 se documenta por separado; Windows/Linux/Intel y Safari/Firefox siguen sin acreditarse.

## Revisión y correcciones

La revisión independiente encontró y reprodujo rotación de token durante descarga, catálogo parcial presentado como completo, fuentes efectivas no recordadas, fechas generadas incompatibles con idempotencia, movimientos de unidades entre páginas, caminos use/update que eludían fusión, recuperación de una instalación sin metadata, durabilidad de consumidores, previews MCP y carreras de interfaz. Se añadieron regresiones y se corrigieron los casos aceptados.

La última colisión ID/docId frente al nombre de otra librería se corrigió mediante un selector compartido con la precedencia existente; la prueba específica pasó de rojo a verde. El [recibo formal original](sprint15-evidence/review-original.json) conserva su veredicto histórico «Not ready». Un nuevo revisor independiente cerró el último P1 y comprobó recuperación con 16 pruebas y cuatro aserciones de precedencia. La [disposición posterior](sprint15-evidence/review-resolution.json) registra ese cierre sin alterar el recibo original. No quedan hallazgos aceptados pendientes dentro del alcance.

## Límites

El sandbox usa límites de pared y vigilancia de CPU/memoria con muerte del proceso; no cuotas duras del SO. Catálogos/selecciones, dependencias, archivos, capas, imágenes y revisiones tienen presupuestos. Los componentes parciales/no compatibles nunca se contabilizan como conversión completa. Bases explícitas que faltan se rechazan sin adivinar ni sobrescribir el consumidor. La retención protege las bases de vínculos activos; un exceso de bases simultáneamente necesarias falla de forma explícita.

La recuperación ejecutada incluye reinicio limpio y fallos de persistencia inyectados después de creación/commit durable; no certifica pérdida eléctrica. No se amplió el sprint a clonado mutable, frames planos enormes ni tema global. El cierre inicial permaneció en esta rama. El 23 de noviembre el usuario autorizó los merges y la continuación: se integró en master y se ejecutó la aceptación nativa, sin publicación.

## Cierre local

Las 35 tareas de Sprint 15 quedan cerradas con las compatibilidades y límites documentados, sin certificar plataformas no ejecutadas. Commits: `a798fd7` (contratos), `2cbbb48` (resolución/red/secretos), `1a9691f` (fusión/persistencia), `ad96ce7` (conversión, integración, UX/MCP y correcciones). TASKS enlaza este cierre.

[Resumen verificable](sprint15-evidence/validation.json), [E2E final de 19 controles](sprint15-evidence/e2e.json), [comparación](sprint15-evidence/preview.png), [conflicto](sprint15-evidence/conflict.png), [viewport estrecho](sprint15-evidence/narrow.png), [conversiones de tres proveedores](sprint15-evidence/provider-conversions.json) y [reporte UI](sprint15-evidence/ui-shots.json). La ejecución E2E final y las capturas se repitieron después de los arreglos de selector, fuentes y MCP.
