> Documento histórico de la rama `sprint6/editor-pulido`. El contrato vigente está en `docs/sprints/sprint-06-editor.md`; los formatos antiguos no se reactivan al consolidar.

# 036 · Sprint 6: editor pulido

## Objetivo
Completar 6.1–6.9 en web y Electron. Sprint 5 aceptado; ningún proveedor de imágenes, credencial ni modelo local es gate de este sprint. Sin colaboración remota, comentarios, conectores, virtualización, push ni despliegue.

## Inventario verificado
Base master 0121c5f. Checkpoint separado 7abc91f: cargador opcional privado de assets, typecheck y ocho pruebas locales nuevas ejecutadas; no se hereda la evidencia externa anterior.
Canvas 707 líneas; Inspector 394; PagesPanel 697; LayersPanel 603; store 382. Existen selección profunda, transformaciones, constraints, snapping de bordes/centros, cámara local por página, historial en memoria, operaciones de páginas, texto editable, exportaciones y permisos por firma/zona. No duplicarlos. Rejilla actual de puntos de 24 unidades es decorativa; no equivale a rejilla de píxeles. No hay todavía contratos de guías, columnas ni notas. La gestión de documentos existente permite listar/abrir/crear/importar, pero no cubre la UI solicitada.

## Experiencia y decisiones
1. **Reglas y guías.** Reglas superior/izquierda con origen del mundo, marcas adaptativas a zoom. Arrastrar crea; arrastrar guía mueve; devolver a la regla elimina. Lista accesible permite editar posición y borrar. Guías opcionales por página (`guides`, id/eje/posición finita, máximo 200); `updatePage` mediante lote firmado, undo/redo y deltas. Visibilidad local independiente del documento. Cambiar página/documento cancela el gesto sin confirmar. Alt en reposo mide AABB de selección (unión para múltiples) frente al hover o contenedor; distancias en unidades de mundo y etiquetas en pantalla. Para rotaciones son distancias entre cajas visuales, no entre trazados. Alt durante movimiento conserva duplicación donde exista y no activa medición. Zoom tiene prioridad sobre medición.
2. **Píxeles y columnas.** ⌘' / Ctrl+' y control «Ajustar a píxeles». Desactivado permite fracciones; activado ajusta el desplazamiento en coordenadas locales únicamente en gestos de posición libre. No redondea importaciones, auto layout, constraints, escala ni propiedades ajenas al gesto. Columnas opcionales por frame: 1–64, margen y separación finitos no negativos, visibilidad local; anchos calculados, no mutan hijos y no participan en snapping. Columnas rotan con el frame y quedan fuera de capturas/exportaciones. Rejilla de píxeles visible solo con suficiente zoom.
3. **Espaciado.** Hermanos visibles del mismo contenedor, fuera del flujo de auto layout. Candidatos de separación igual por eje, tolerancia 6 px de pantalla / zoom. Alineación de bordes/centros y guía manual prevalecen; espaciado solo en eje sin candidato de mayor prioridad. Resultado calculado desde origen del gesto, nunca acumulando correcciones. No cambia orden/posiciones del flujo.
4. **Zoom.** Z sin modificadores fuera de campos activa; clic ×2, Alt clic /2 anclados al puntero. Arrastre >4 px encuadra área; límites 0,05–8. Escape cancela sin documento ni historial; espacio/mano prevalecen para pan. Rueda y trackpad conservan comportamiento. Cambiar página/documento cancela.
5. **Notas y pizarra.** Nota como texto con marca semántica opcional validada (solo texto), fondo, padding y tamaño sencillo; N crea. Reutiliza selección, texto, mover, duplicar, borrar y undo/redo. Modo pizarra local facilita crear notas y ordenarlas sobre el lienzo, sin modificar temas del diseño. MCP lee/escribe por get/batch existentes; mismas restricciones de zona. Búsqueda de capas incluye notas. Las notas y su contenido se excluyen por defecto de HTML, React, imagen y presentación; exportarlas requiere acción explícita de pizarra. No se consideran diapositivas.
6. **Capas.** Búsqueda por subcadena Unicode normalizada sin distinguir mayúsculas y filtro acotado por tipo, combinados AND. Mostrar coincidencias con ancestros; navegar con flechas/Enter, seleccionar y encuadrar. «Sin resultados», «Limpiar búsqueda». Estado de búsqueda local por página; expansión anterior conservada al salir. Recorrido lineal memoizado, sin virtualización; prueba sintética de 10.000 nodos.
7. **Ajustes.** Diálogo «Ajustes» con Claro/Oscuro/Sistema (predeterminado Sistema), «Reducir movimiento» (se suma a prefers-reduced-motion), «Invertir zoom», pasos normal 1 y Shift 10 (0,1–1000 finitos), «Restaurar valores». Preferencias locales versionadas y validadas, recuperación ante JSON corrupto y almacenamiento denegado. Cambio inmediato, solo chrome del editor, nunca variables/temas del documento.
8. **Documentos.** Menú con «Renombrar…», «Duplicar», «Mover a la papelera» y «Restaurar». Nombre normalizado, no vacío, máximo 120, sin controles; conflictos sin distinguir mayúsculas. Servidor recibe id explícito y revalida dentro del bloqueo; nunca usa activo al terminar una espera. Copia independiente, nueva identidad y referencias internas consistentes; adjuntos inmutables compartidos conservados, sin GC. Papelera local recuperable sin purga automática; confirmación con nombre y retorno seguro al listado vacío u otro documento. Bloquear borrado mientras hay agentes/trabajos o referencias compartidas activas; error explicativo. Escrituras en disco atómicas, sin seguir enlaces ni aceptar rutas del cliente. Paridad RPC/MCP con guardas de solo lectura/grupos. Solicitudes con referencia y documento origen; respuestas tardías no abren ni editan otro documento.
9. **Extracciones.** Responsabilidades locales: construcción/selección de canvas; fila/árbol de capas; capa flotante/acciones/fila de páginas; inspector de nodo separado del shell; persistencia de cámara separada del store. Preservar exportaciones públicas usadas por tests. No abstraer módulos genéricos ni relajar arquitectura.

## Estados y diseño visual
Reutilizar tokens panel/field/fg/muted/accent, controles de 28–32 px y texto 11–13 px. Foco visible; etiquetas accesibles, Escape y retorno de foco para diálogos. Contenido desplazable a 640×480 y controles accesibles con paneles ocultos. Cargando deshabilita solo la operación en curso; error explícito conservando entrada. Vacíos distinguen documento, página y filtro. Sin animaciones en gestos; transiciones de chrome 150 ms solo si movimiento permitido. Claro/oscuro debe conservar contraste y no cambiar el diseño.

## Persistencia y compatibilidad
Campos nuevos opcionales: documentos anteriores conservan significado. Todo dato persistente validado en core y escrito por operaciones; preferencias/viewport/búsqueda son locales. Validar round-trip, reapertura, sincronización entre dos editores, undo/redo y rechazo de payload hostil. Ninguna migración masiva. No editar `.jav` personales a mano.

## Tareas, fases y propiedad
Ejecución secuencial en esta sesión conforme al mapeo de AGENTS. Un solo builder activo por árbol. Roles conservados; revisión independiente mediante review-run, sin veredictos manuales.

| Fase | Rol y propiedad exclusiva durante la fase | Depende de | Candidato |
|---|---|---|---|
| A | UI: Canvas y helpers; Inspector y NodeInspector; LayersPanel/LayerRow/tree; PagesPanel y módulos locales; state/store y camera; pruebas espejo | inventario | Extracciones sin cambios funcionales |
| B | UI: core/model y operations, canvas, inspector de columnas, state/atajos; scripts/ui-shots y pruebas | A | 6.1–6.4 |
| C | UI: modelo de notas, export y capture, canvas, layers, guía MCP; pruebas y capturas | B | 6.5–6.6 |
| D | UX: ajustes, estilos y atajos; Security: almacenamiento/API/WS/MCP de documentos, TopBar y cliente (secuencial) | C | 6.7–6.8 |
| E | QA: scripts de recorridos/capturas; UI: correcciones en archivos afectados; documentación de entrega | D | integrado |

Cada fase usa un trabajo completo sin --rapido. El primer trabajo 20261104-154245-0391 entrega A y esta spec global; los siguientes registran specs derivadas con alcance explícito y trazabilidad a 036. No se abre fase siguiente para esquivar BLOCKED. La spec registrada no se edita tras comenzar la implementación. Cada bloque de extracción se hace por responsabilidad; no hay dos builders sobre store, schema, Canvas o mensajes. Commits después de deliver; TASKS solo al aceptar requisito completo.

## Matriz requisito → implementación → pruebas → evidencia exigida
| Requisito | Implementación prevista | Pruebas de comportamiento | Evidencia real requerida (pendiente hasta ejecutarse) |
|---|---|---|---|
| 6.1 | reglas/guías/medidas, updatePage | pan/zoom, límites, múltiple/rotado, cancelación, historial y deltas | sprint6-guides y recorrido crear/mover/borrar/Alt |
| 6.2 | preferencias píxel, columnas frame | fracciones, atajo, compatibilidad, layout/escala | sprint6-grids, cambio de columnas y posición observable |
| 6.3 | snap puro + overlay | tolerancia por zoom, prioridad, hermanos y flujo | sprint6-spacing, arrastre real |
| 6.4 | gesto Zoom + cámara pura | anclaje, límites, arrastre, Escape sin ops | sprint6-zoom, ratón/teclado |
| 6.5 | nota semántica, pizarra, exclusión export | CRUD/MCP/undo, export sin notas | sprint6-notes, edición y export real |
| 6.6 | filtro jerárquico de capas | Unicode, ancestros, restaurar expansión, 10k nodos | sprint6-layers y teclado/revelar/vacío |
| 6.7 | ajustes locales + chrome | parseo, valores, storage denegado, motion y pasos | sprint6-settings claro/oscuro/reduced/estrecho y reapertura |
| 6.8 | operaciones de documentos por id | concurrencia, papelera/restore, duplicación, permisos, recursos | sprint6-documents lleno/vacío/error, dos editores |
| 6.9 | módulos locales extraídos | suite existente + arquitectura; comparación comportamiento | capturas antes/después y medidas de tamaño |

## Criterios de aceptación
- [ ] Cada fase: factory check y review-run code/design/security según superficie, gate/deliver/verify/status/report auténticos.
- [ ] Integrado: typecheck, suite completa, build real, capturas inspeccionadas y recorridos web + Electron con teclado/foco, ventanas pequeñas, temas/motion, historial, cambio de contexto, reapertura y sincronización.
- [ ] Regresiones de componentes, exportaciones y chat; no usar servicios externos ni proveedores de pago en QA.
- [ ] Documentos/puertos de QA aislados (4961 y siguientes), sin reiniciar instancia habitual. Artefactos en .factory/shots y docs de evidencia; nunca adjuntos personales ni secretos en Git.
- [ ] TASKS referencia commits y evidencia solo de requisitos aceptados. Informe distingue worktree y app habitual.

## Preguntas abiertas
Ninguna de producto bloquea la fase A. Fallos concretos de fábrica/entorno se documentan sin eludir gates, sin approve/grant ni cambios de política.
