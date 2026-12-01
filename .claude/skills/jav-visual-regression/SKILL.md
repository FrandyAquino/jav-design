---
name: jav-visual-regression
description: Referencia para verificar visual y funcionalmente cambios del editor Jav Design con fixtures aislados, capturas comparables e interacción real. Úsalo cuando haya que comparar capturas antes/después o montar una matriz de estados.
user-invocable: false
---

# jav-visual-regression

1. Lee AGENTS.md, scripts/ui-shots.ts y los estados relacionados en scripts/shots/. Elige matriz según superficies cambiadas y vecinas, no una lista histórica fija.
2. Fija viewport, DPR, tema, fuentes cargadas, datos, selección y runtime. Usa documentos y privados temporales; no siembres ni borres documentos personales.
3. Reconstruye dist antes de capturar. check-bundle genera su propia build y no sustituye npm run build para el servidor que usa dist.
4. Ejecuta ui-shots con estados existentes apropiados y puerto comprobado. No uses --no-build salvo haber reconstruido exactamente el árbol actual.
5. Abre cada PNG relevante. Compara baseline y resultado bajo las mismas condiciones; un diff de píxeles requiere revisar diferencias por fuentes/raster, no tolerancias arbitrariamente mayores.
6. Verifica además acciones, teclado, paneles, cancelación y estados de error. La captura no prueba animación, undo, envío ni persistencia.
7. Ejecuta typecheck, pruebas y límites de bundle requeridos. Registra errores exactos, rutas, fecha, estado Git y plataforma. Distingue fixtures, proveedor real, Chrome y Electron empaquetado.

Entrega matriz probado/no probado, discrepancias, regresiones y límites. Un baseline nuevo necesita revisión visual; nunca regenerarlo automáticamente para borrar un fallo.

