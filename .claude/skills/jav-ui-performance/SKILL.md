---
name: jav-ui-performance
description: Referencia para medir y mejorar respuesta, render, memoria y peso del editor Jav Design conservando geometría, sincronización y exportación. Úsalo cuando un cambio afecte al bundle, al render del canvas o a la latencia de interacción.
user-invocable: false
---

# jav-ui-performance

1. Lee las restricciones de rendimiento de `docs/sprints/performance.md` y `docs/optimize/`. Identifica si el problema es CPU, render, layout, raster, memoria, red o bundle.
2. Elige un benchmark existente en scripts/benchmark-*.ts que reproduzca la carga o crea uno solo si hace falta. Registra documento, capas, runtime, versión, hardware y métrica.
3. Obtén baseline repetible. Contar renders y medir CPU son ejecuciones separadas si el harness instrumenta fibras; no mezcles costes.
4. Respeta renderStore/nodeRenderStore, selectores estables, caches de snapshots inmutables y montaje temporal con finally. No añadas transiciones a geometría del canvas.
5. Para dependencias usa imports diferidos; ejecuta npx tsx scripts/check-bundle.ts --json sin aumentar el techo para hacer pasar el cambio.
6. Repite workload tras el cambio, reporta dispersión y limita la conclusión a ese runtime. Comprueba paridad de imagen, geometría y operaciones; no intercambies exactitud por fluidez aparente.
7. Añade tests solo para contratos que el arreglo pueda romper y ejecuta typecheck/npm test según AGENTS.md.

Entrega hipótesis, perfil que la sustenta, cambio mínimo, antes/después, verificación de paridad y límites. No atribuir aceptación nativa a pruebas de Chrome ni tiempos de fixtures a proveedores reales.

