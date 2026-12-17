# Primera ola · tres mensajes independientes

Cada bloque contiene el prompt exacto de una sesión. Su directorio de referencia para los enlaces relativos es docs/audit/sessions.

````text
# S01 · STATE-001 · Un error al cerrar deja otros documentos sin guardar

Ejecuta únicamente STATE-001 en Jav Design cuando el orquestador active la ola 1. Usa solo modelos OpenAI. Trabaja en el worktree aislado asignado a `audit/s01-state-001`. No crees otra rama, no delegues ni cambies el rastreador.

## Objetivo
Si falla A, B puede quedar solo en memoria aunque su archivo admita escritura. Pérdida de la última edición de B al salir. La frecuencia real de esta combinación se desconoce.

## Lectura obligatoria
Lee la política del proyecto, AGENTS.md, docs/sprints/performance.md, [ficha](../issues/STATE-001.md), [informe](../STATE_MANAGEMENT_AUDIT.md), [arquitectura](../ARCHITECTURE.md) y [reproducción](../benchmarks/README.md). Revisa git status, la base y cambios concurrentes. No reviertas trabajo ajeno.

## Arquitectura y causa
El dominio puro vive en core. Node conserva la autoridad sobre .jav. React consume snapshots y deltas por WS. MCP pasa por RPC y las operaciones atómicas conservan autorización, revisión e historial. La presencia es efímera.

flush cancela todos los timers y un await rechazado abandona el recorrido. El cierre sale al primer error de las dos ramas.

src/server/storage/documents.ts:842–853,885–897,1519–1531 scheduleSave, write y flush. src/server/main.ts:507–512 shutdown. flush.jsonl compara [true,true] con [false,false].

## Dependencias y límites
La base de auditoría 485ce76b con este paquete de documentación disponible. Dependencias técnicas de STATE-001 — Ninguna. Comprueba que estén integradas. Conflictos de contrato o archivo — SCAN-001, LIVE-003, AGENT-002. Si una dependencia falta, informa del bloqueo antes de cambiar código.

Puedes crear o editar únicamente estas rutas
- `src/server/storage/documents.ts`
- `src/server/main.ts`
- `tests/server/storage/documents.test.ts`

Todo lo demás queda restringido, incluidos documentos de usuario, secretos, dependencias, auditoría, tracker y archivos compartidos de otras sesiones. Si se requiere otra ruta o un cambio de contrato, entrega al integrador la propuesta concreta para coordinarla en el mismo cambio. No despliegues, publiques, instales ni lances proveedores. Usa mocks, carpetas privadas, perfiles y puertos libres. Mantén TypeScript estricto, capas y mensajes en español.

## Implementación
1. Reproduce el caso en la base y añade la prueba que detecta el defecto o mide el coste. Ejecutar flush.mjs. Crear A y B, editar ambos y hacer fallar publishDoc solo en A. Llamar flush antes de 250 ms y releer ambos tras 350 ms.
2. Drenar pendientes por documento, esperar escrituras en curso y stateWrite, agregar fallos por id. Esperar también agents.save. Conservar dirty y protección de versión externa.
3. Conserva los caminos correctos. Vigila este riesgo — Escribir tras borrar o aplazar el cierre indefinidamente.
4. Si la evidencia contradice el diagnóstico, detén el cambio y entrega la contraprueba.

## Rendimiento y aceptación
B recupera su última versión en 30 de 30 inyecciones. A externa intacta. Error tras drenar ambas ramas. Cierre sano sale 0 y p95 sin fallos no empeora más del 10 %. Compara el mismo fixture antes y después, registra n, mediana, p95 cuando haya al menos 20 muestras y peor caso. No aceptes mejoras por omitir trabajo o degradar calidad.

## Pruebas obligatorias
flush.mjs, añadir cierre de proceso con dos fallos en distinto orden, eliminación simultánea y escritura ya iniciada. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real. Usa las recetas en una copia desechable del candidato, sin tocar los perfiles reales. Ejecuta git diff --check.

## Entrega e integración
Reporta S01, rama y SHA de base, resultado, archivos, diff o SHA local si autorizado, reproducción, evidencia antes/después, pruebas con códigos de salida, omisiones y riesgos. Propón al integrador cualquier ajuste de AGENTS.md y de la guía del área exigido por cambios de contrato. Pide revisión independiente OpenAI. No fusiones por tu cuenta. El orquestador valida la ola y actualiza SESSION_TRACKER.md. Reversión prevista — Revertir solo el planificador de cierre. Mantener archivos pendientes y recuperar copias sin sobrescribir el original.
````

````text
# S02 · RELIABILITY-001 · Un mensaje guardado puede bloquear el arranque

Ejecuta únicamente RELIABILITY-001 en Jav Design cuando el orquestador active la ola 1. Usa solo modelos OpenAI. Trabaja en el worktree aislado asignado a `audit/s02-reliability-001`. No crees otra rama, no delegues ni cambies el rastreador.

## Objetivo
El equipo queda completed con una respuesta en blanco que su propio lector rechaza. Un registro impide abrir los demás equipos y puede impedir arrancar el servidor. No se demostró corrupción de archivos .jav.

## Lectura obligatoria
Lee la política del proyecto, AGENTS.md, docs/sprints/sprint-16-teams.md, [ficha](../issues/RELIABILITY-001.md), [informe](../RELIABILITY_AUDIT.md), [arquitectura](../ARCHITECTURE.md) y [reproducción](../benchmarks/README.md). Revisa git status, la base y cambios concurrentes. No reviertas trabajo ajeno.

## Arquitectura y causa
El dominio puro vive en core. Node conserva la autoridad sobre .jav. React consume snapshots y deltas por WS. MCP pasa por RPC y las operaciones atómicas conservan autorización, revisión e historial. La presencia es efímera.

Los esquemas de entrada interna y restauración divergen. init espera todos los registros sin aislar errores.

src/server/agents/teamExecution.ts:57–69 answer, src/core/agents/team.ts:15,114–121, src/server/agents/teamStorage.ts:40–64,95–116 y src/server/main.ts:196–197. teams.jsonl tercera fila, messages[1].text.

## Dependencias y límites
La base de auditoría 485ce76b con este paquete de documentación disponible. Dependencias técnicas de RELIABILITY-001 — Ninguna. Comprueba que estén integradas. Conflictos de contrato o archivo — LIVE-002, AGENT-002. Si una dependencia falta, informa del bloqueo antes de cambiar código.

Puedes crear o editar únicamente estas rutas
- `src/server/agents/teamExecution.ts`
- `src/server/agents/teamStorage.ts`
- `src/server/agents/teamRuntime.ts`
- `src/core/agents/teamState.ts`
- `tests/server/agents/teamRuntime.test.ts`

Todo lo demás queda restringido, incluidos documentos de usuario, secretos, dependencias, auditoría, tracker y archivos compartidos de otras sesiones. Si se requiere otra ruta o un cambio de contrato, entrega al integrador la propuesta concreta para coordinarla en el mismo cambio. No despliegues, publiques, instales ni lances proveedores. Usa mocks, carpetas privadas, perfiles y puertos libres. Mantén TypeScript estricto, capas y mensajes en español.

## Implementación
1. Reproduce el caso en la base y añade la prueba que detecta el defecto o mide el coste. Ejecutar teams.mjs con count=0. Un trabajador pide ayuda, el coordinador responde un espacio. Comparar settled con storage.load.
2. Reutilizar el esquema normalizado antes de mutar. Validar la forma persistible y aislar un registro inválido conservando ruta, bytes e intención. Exponer diagnóstico recuperable y bloquear reejecución incierta.
3. Conserva los caminos correctos. Vigila este riesgo — Ocultar un checkpoint incierto permitiría escribir encima.
4. Si la evidencia contradice el diagnóstico, detén el cambio y entrega la contraprueba.

## Rendimiento y aceptación
Espacios en reply o decisions no se publican. Un registro inválido entre dos sanos deja arrancar y avisa. Cero relanzamientos y cero cambios al original. Medir validación por save con 20 equipos. Compara el mismo fixture antes y después, registra n, mediana, p95 cuando haya al menos 20 muestras y peor caso. No aceptes mejoras por omitir trabajo o degradar calidad.

## Pruebas obligatorias
teams.mjs, reinicio real en perfil temporal, intención pendiente, archivo ilegible, roundtrip de mensajes válidos y límites. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real. Usa las recetas en una copia desechable del candidato, sin tocar los perfiles reales. Ejecuta git diff --check.

## Entrega e integración
Reporta S02, rama y SHA de base, resultado, archivos, diff o SHA local si autorizado, reproducción, evidencia antes/después, pruebas con códigos de salida, omisiones y riesgos. Propón al integrador cualquier ajuste de AGENTS.md y de la guía del área exigido por cambios de contrato. Pide revisión independiente OpenAI. No fusiones por tu cuenta. El orquestador valida la ola y actualiza SESSION_TRACKER.md. Reversión prevista — Desactivar recuperación parcial, guardar el registro en ubicación privada intacta y mantener validación de entrada.
````

````text
# S03 · UX-001 · El minimapa captura el tirador de tamaño

Ejecuta únicamente UX-001 en Jav Design cuando el orquestador active la ola 1. Usa solo modelos OpenAI. Trabaja en el worktree aislado asignado a `audit/s03-ux-001`. No crees otra rama, no delegues ni cambies el rastreador.

## Objetivo
Al encuadrar un frame el mapa cubre la esquina inferior derecha. Un gesto de redimensionado parece no responder y puede desplazar la cámara.

## Lectura obligatoria
Lee la política del proyecto, AGENTS.md, docs/sprints/editor-features.md, [ficha](../issues/UX-001.md), [informe](../UX_AUDIT.md), [arquitectura](../ARCHITECTURE.md) y [reproducción](../benchmarks/README.md). Revisa git status, la base y cambios concurrentes. No reviertas trabajo ajeno.

## Arquitectura y causa
El dominio puro vive en core. Node conserva la autoridad sobre .jav. React consume snapshots y deltas por WS. MCP pasa por RPC y las operaciones atómicas conservan autorización, revisión e historial. La presencia es efímera.

SVG interactivo con z-40 y detención de eventos sobre el control. Abierto termina en x=1020, plegado en 899,75.

src/editor/features/overview/DocumentOverview.tsx:18,62–67, src/editor/features/canvas/Overlay.tsx:268 y Canvas.tsx:165–173. resize.json, chat.png. En header-960.png la barra de herramientas cubre el comienzo de la ayuda de página vacía. CanvasEmpty.tsx:34–39 centra hasta 360 px sin margen para la barra de App.tsx:140.

## Dependencias y límites
La base de auditoría 485ce76b con este paquete de documentación disponible. Dependencias técnicas de UX-001 — Ninguna. Comprueba que estén integradas. Conflictos de contrato o archivo — CANVAS-001, SCAN-002. Si una dependencia falta, informa del bloqueo antes de cambiar código.

Puedes crear o editar únicamente estas rutas
- `src/editor/features/overview/DocumentOverview.tsx`
- `src/editor/features/overview/minimap.ts`
- `tests/editor/features/overview/minimap.test.ts`
- `scripts/qa-canvas-drag.ts`
- `src/editor/features/canvas/CanvasEmpty.tsx`
- `tests/editor/features/canvas/emptyClearance.test.ts`

Todo lo demás queda restringido, incluidos documentos de usuario, secretos, dependencias, auditoría, tracker y archivos compartidos de otras sesiones. Si se requiere otra ruta o un cambio de contrato, entrega al integrador la propuesta concreta para coordinarla en el mismo cambio. No despliegues, publiques, instales ni lances proveedores. Usa mocks, carpetas privadas, perfiles y puertos libres. Mantén TypeScript estricto, capas y mensajes en español.

## Implementación
1. Reproduce el caso en la base y añade la prueba que detecta el defecto o mide el coste. Ejecutar resize.mjs a DPR 2. Arrastrar se −120/−60 con mapa abierto y plegado. Inspeccionar elementsFromPoint.
2. Reservar zona a tiradores activos. Reubicar o plegar temporalmente el mapa por intersección antes de pointerdown y estabilizarlo hasta pointerup. Respetar decisión manual. Usar el mismo criterio de espacio disponible para dejar libre la ayuda de página vacía.
3. Conserva los caminos correctos. Vigila este riesgo — Saltos de mapa, pérdida de captura y nuevos ciclos de medida.
4. Si la evidencia contradice el diagnóstico, detén el cambio y entrega la contraprueba.

## Rendimiento y aceptación
Los ocho tiradores accesibles en cuatro esquinas, DPR 1 y 2. Desplazamiento de se dentro de 2 px y mapa navegable fuera de la intersección. p95 de resize ≤20 ms. A 960 × 600 con ambos paneles, la barra no tapa texto ni botones de página vacía. Compara el mismo fixture antes y después, registra n, mediana, p95 cuando haya al menos 20 muestras y peor caso. No aceptes mejoras por omitir trabajo o degradar calidad.

## Pruebas obligatorias
resize.mjs, qa-canvas-drag.ts, probar zoom, rotación, puntero cancelado, teclado y ancho pequeño. Ejecutar npm run typecheck y npm test. Para UI, compilar y revisar ui-shots con documentos aislados. Comparar contra la base en el mismo entorno, sin proveedor real. Usa las recetas en una copia desechable del candidato, sin tocar los perfiles reales. Ejecuta git diff --check.

## Entrega e integración
Reporta S03, rama y SHA de base, resultado, archivos, diff o SHA local si autorizado, reproducción, evidencia antes/después, pruebas con códigos de salida, omisiones y riesgos. Propón al integrador cualquier ajuste de AGENTS.md y de la guía del área exigido por cambios de contrato. Pide revisión independiente OpenAI. No fusiones por tu cuenta. El orquestador valida la ola y actualiza SESSION_TRACKER.md. Reversión prevista — Desactivar colocación automática y mantener una opción de plegado persistente.
````
