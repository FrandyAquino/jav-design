# Sprint 9 · registro en Git

El 2026-11-12 se guardó la implementación integrada de 9.1, 9.2 y 9.3 en **9b0bfc3**,
en la rama `sprint9/estados-interactivos`. El usuario autorizó los commits locales tras el cierre
y la validación; las declaraciones «sin commit» de los informes previos describen esas ejecuciones.
No hubo push, merge ni publicación. No hay remoto Git configurado.

El código, scripts, pruebas, dependencias y skill pública comparten contratos y se guardaron juntos.
Un segundo commit recoge arquitectura, specs, informes y únicamente el apartado Sprint 9 de TASKS.
Quedaron fuera el seguimiento previo de Sprint 8, la planificación Sprint 16 y los adjuntos ajenos.

Se contrastaron los hashes de todos los archivos con los manifests de aceptación de 9.1–9.3:
sin cambios de código posteriores a la validación final. No se repitieron pruebas por el mero commit.
Último corte: typecheck, **3928/3928** tests, ocho escenarios aislados aprobados y bundle inicial
**636774/675840 bytes gzip**. Preview y sus límites están en los informes por área.

- [Prototipos: aceptación](sprint9-acceptance.md) y [revisión](sprint9-review.md).
- [Motion: aceptación](sprint9-motion-acceptance.md) y [revisión](sprint9-motion-review.md).
- [Estados: aceptación](sprint9-states-acceptance.md) y [revisión](sprint9-states-review.md).

Los estados hover/pressed/focus de componentes solo funcionan en Jugar; HTML conserva la base
y lo advierte. Lottie complejo usa raster con aviso. Las plataformas y comprobaciones externas
pendientes no se consideran aprobadas ni dispensadas. El Sprint 10.1 no se inició en este cierre.
