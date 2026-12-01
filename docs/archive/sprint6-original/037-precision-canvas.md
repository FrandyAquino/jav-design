> Documento histórico de la rama `sprint6/editor-pulido`. El contrato vigente está en `docs/sprints/sprint-06-editor.md`; los formatos antiguos no se reactivan al consolidar.

# 037 · Sprint 6, fase B: precisión del canvas

Derivada de 036. Base local 03425cc; fase A entregada por fábrica 20261104-154245-0391. Este candidato implementa exclusivamente 6.1–6.4 y las extracciones de gestos necesarias de 6.9. Notas, búsqueda, ajustes y gestión documental siguen pendientes en C/D; su ausencia no es un defecto de este candidato.

## Decisiones
- Reglas de 20 px superior/izquierda, origen del mundo y marcas adaptativas al zoom. Visibilidad local mediante control accesible. Guías por página `{id, axis: x|y, position}` opcionales, hasta 200, ids únicos dentro de página, coordenadas finitas acotadas ±1000000. Arrastrar desde regla crea, sobre guía mueve, devolver a regla elimina. Lista accesible permite editar y borrar. `updatePage` y duplicación conservan guías; validación, reparación, deltas y undo/redo. Gestos leen el estado vigente al confirmar y cancelan al cambiar documento/página.
- Alt en reposo: distancias entre AABB visual de selección y hover o padre. Varias capas usan unión; rotaciones usan AABB, con etiqueta explícita. Alt en movimiento no mide; Z tiene prioridad. Alt no altera la selección. Medidas en mundo, etiquetas en pantalla.
- Ajustar a píxeles: preferencia local activada por defecto (preserva movimiento histórico), ⌘' / Ctrl+' y checkbox. Desactivada permite fracciones. Solo ajusta posición libre en coordenadas del padre; no redondea auto layout, escala ni datos importados. Columnas por frame opcionales `{count, margin, gap}`, 1–64, dimensiones finitas no negativas ≤100000. Ancho disponible insuficiente oculta la rejilla y muestra motivo; nunca modifica hijos. Solo visual, acompaña transformaciones, fuera de exportaciones/capturas de documento. Rejilla de píxeles solo a zoom ≥4 y con ajuste activado.
- Espaciado: hermanos visibles, mismo padre y fuera de flujo automático. Igualar hueco antes/después de pares o centrar entre vecinos. Umbral 6 px / zoom; alineación existente y guías manuales prevalecen por eje. Cálculo desde origen, empate determinista, sin correcciones acumuladas. Indicadores muestran huecos y valor. En rotaciones se compara separación entre AABB.
- Zoom: Z fuera de campos; clic ×2, Alt clic /2 anclado al puntero, arrastre >4 px encuadra, límites 0,05–8. Escape y cambio de contexto cancelan. Espacio/mano/botón central tienen prioridad. No genera ops ni historial; no interfiere con edición de texto, rueda o trackpad.

## Propiedad y orden secuencial
1. UI/core: `core/model/{types,schema,precision}.ts`, `operations/{ops,documentDelta}.ts`, pruebas espejo: contratos y persistencia.
2. UI/canvas: módulos locales de precisión, reglas y gestos; `Canvas`, `Overlay`, `snap`, `Toolbar`, `state/store`, `app/App`, inspector de columnas. Un solo builder; extraer responsabilidades, no introducir módulos genéricos.
3. QA: pruebas puras y estados `sprint6-guides`, `sprint6-grids`, `sprint6-spacing`, `sprint6-zoom`, `sprint6-precision-context`; recorridos reales en instancia aislada, dos editores para guías, undo/redo, reapertura y cambio de contexto.

## Matriz y aceptación
| Requisito | Implementación | Pruebas / evidencia |
|---|---|---|
| 6.1 | modelo de guías, reglas, controles, Alt | validación/duplicación/delta; crear/mover/borrar/undo/redo; pan/zoom, varias capas/rotadas; sincronización y persistencia |
| 6.2 | preferencias, columnas, posición libre | fracciones, atajo/control, padre rotado, no tocar flujo/escala; columnas visibles en editor y ausentes en captura |
| 6.3 | cálculo puro de huecos y overlay | tolerancia por zoom, prioridad, determinismo y hermanos; arrastre real |
| 6.4 | gesto de cámara aislado | anclaje, clic/Alt/rectángulo/Escape, límites, texto/foco; ninguna op |
| 6.9 parcial | extraer gestos y precisión dentro de canvas | suite de regresión y arquitectura sin relajar reglas |

Controles con etiqueta y foco visible, Escape, ventanas pequeñas y reduced-motion sin animaciones del gesto. Datos antiguos sin campos nuevos conservan significado. QA en puerto 4961/documentos temporales, sin reiniciar la app habitual ni usar servicios de pago. Checks completos y review-run code/design/security sobre el candidato; no marcar TASKS antes de evidencia y entrega. La aceptación final de los nueve puntos sigue en fase E.
