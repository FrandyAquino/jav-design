# Cancelación y contexto de gestos

Barrido sobre `1bd7911`, centrado en creación y reordenación del canvas. Se conservaron los cambios previos de selección, contorno y rendimiento.

Fallos reproducidos con ratón/teclado CDP y documentos privados temporales:

1. Reordenar → Escape → soltar: se guardaba el nuevo orden.
2. Dibujar rectángulo → Escape → soltar: se insertaba la figura.
3. Dibujar → PageDown mientras se mantiene pulsado → soltar: se insertaba en la página nueva.
4. Reordenar → abrir otro documento con los mismos IDs → soltar: se reordenaban sus capas.
5. Reordenar → otro actor cambia la capa de contenedor → soltar: se devolvía al contenedor anterior. Este caso se reprodujo al ampliar el barrido tras corregir los cuatro primeros.

Crear y reordenar no registraban token de contexto. Ahora usan la misma invalidación de las transformaciones. La creación protege su padre, sin tomar propiedad de patches de una operación anterior; Escape vuelve a Seleccionar. La reordenación comprueba que la capa siga en el contenedor original antes de confirmar.

Regresión: `npx tsx scripts/qa-canvas-gesture-lifecycle.ts --out .factory/gesture-lifecycle/final`. También acepta `--dist` para comparar bundles y `JAV_BENCH_DESKTOP` para el paquete nativo. Incluye controles positivos: crear y reordenar normalmente deben seguir guardándose, y cada escenario de reordenación acredita que el gesto empezó realmente antes de intentar cancelarlo. El reporte exige terminar todos los escenarios antes de declarar éxito.

Evidencia local: `.factory/gesture-lifecycle/before/report.json` (cuatro fallos), `reparent-before2/report.json` (quinto fallo) y `final/report.json` (12/12 comprobaciones). El primer intento de reproducir el quinto caso no inició el gesto: se descartó y se seleccionó la capa explícitamente desde el árbol antes de arrastrar. No se usó ese intento como prueba del fallo.

Pruebas focalizadas en `tests/editor/features/canvas/canvasGestureLifecycle.test.ts` cubren propiedad de patches y desaparición del padre. La revisión independiente no encontró defectos adicionales; verificó compatibilidad de las referencias de slots por código y pruebas focalizadas, sin certificar una reordenación concurrente de slots en el navegador.
