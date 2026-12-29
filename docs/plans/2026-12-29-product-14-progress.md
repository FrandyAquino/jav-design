# Product 14: registro de ejecución

Estado al 29 de diciembre de 2026, 23:33 UTC. Este registro distingue pruebas locales de aprobación para integrar. El plan autoritativo es `2026-12-29-1909-feat-product-14-plan.md`.

La integración todavía no contiene código de producto. Ninguna unidad está terminada ni integrada. Solo se inició la ola A; las demás conservan el alcance y las dependencias del plan.

| Unidad | Cabeza evaluada | Evidencia y bloqueo actual |
|---|---|---|
| U15, encuadre de prototipo | d0882f5e4a4c95f6f7954c827e963b5ca1bda890 | PR https://github.com/ImRLopezAG/jav-design/pull/19 en borrador. Revisión independiente sin hallazgos. Suite local 6529/6529, cero fallos/omisiones. QA 138/138. CI de navegador falla esperando conexión en smoke-mcp; Opus investiga la entrada a Inicio frente a editor sin cambiar límites. |
| U16, atribución tipada | b05d6979616d003f7a5ad0c592706f21db5b9f48 | Implementación inicial; Opus completa cobertura de todos los límites de edición humana y QA de navegador. Pendiente revisión independiente de la cabeza corregida. |
| U2, descubrimiento | d07b21c0594116980eb12ccd358c9bf9d5eb9e1f | Revisión independiente detectó desaparición del selector de categorías sin resultados y contraste insuficiente de textos nuevos. Correcciones encargadas; suite completa de esta cabeza en curso. |
| U4, auditoría accionable | 58e8d03593e8d6e015e1d39064bba790b7324471 | Suite 6531/6531, cero fallos/omisiones, 224,6 s. Revisión bloquea por revisión no ligada al servidor, retorno de foco tras borrar y navegación imprecisa dentro de instancias. Opus corrige los tres. |
| U13, CLI de lectura | d4871a1981894fbb10a5b31e8064baa53e9e400d | Build, cli:build y presupuesto pasan; gzip inicial 664908 B. Revisión final detectó omisiones previas de auditoría no reflejadas en el contador ni en truncated. Opus corrige procedencia de recortes; no aprobado para integrar. |

## Verificación y decisiones de ejecución

- Base: gzip inicial 664908 B; límite 675840 B; lint 163 advertencias. No se cambiaron presupuestos.
- La suite predeterminada de base falló dos veces en el caso de cinco trabajadores de teamRuntime; el archivo aislado pasó 34/34. No se acredita como suite verde.
- Las suites completas se serializan con `tsx --test --test-concurrency=4 --import ./tests/helpers/freezeSharedRoots.ts 'tests/**/*.test.ts'`. La opción va antes del patrón. Se ejecutan todos los archivos con Chrome local y cero omisiones; no se reducen aserciones ni tiempos.
- No se modifica el checkout mientras corre su suite. Después de cada corrección se exige acreditar la cabeza final de nuevo.
- Las capturas de categoría de U2 después de insertar no muestran el selector por desplazamiento. Se pidió evidencia adicional de foco del selector y regresión de resultados vacíos; esas capturas no se presentan como prueba de accesibilidad del selector.
- Los recortes de la CLI deben incluir las omisiones del motor de auditoría, además de las del formateador. Conservar los límites de recursos y comunicar la pérdida de información explícitamente.
- La escritura de PR por la herramienta T3 falló por usar otra cuenta. Las escrituras autorizadas usan `gh` con la identidad ImRLopezAG explícita; las lecturas y enlaces siguen usando T3. No se escribió en el repositorio original.

## Evidencia local

- Suite U15: `/tmp/jav-product-14-b1-full.log`; QA `/tmp/u15-qa-green/report.json` y PNG adyacentes, inspeccionados en ambos temas y anchos.
- Suite U4: `/tmp/jav-product-14-u4-full.log`.
- Suite U2 en curso: `/tmp/jav-product-14-u2-full.log`.
- Capturas U2: `/Users/imrlopez/dev/t3/jav-design/t3-02adc567-f10e88d0b6a52b88/.factory/shots/20261229-232458/`; revisión independiente inspeccionó búsqueda, anchuras y retorno.
- Build/CLI/presupuesto U13: `/tmp/jav-product-14-u13-final-build.log`, `/tmp/jav-product-14-u13-final-cli-build.log`, `/tmp/jav-product-14-u13-final-bundle.json`.

No hay decisiones pendientes exclusivas del propietario en esta fase. Los bloqueos actuales son de implementación y verificación.
