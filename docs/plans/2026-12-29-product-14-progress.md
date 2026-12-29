# Product 14: registro de ejecución

Estado al 29 de diciembre de 2026, 23:39 UTC. Este registro distingue pruebas locales de aprobación para integrar. El plan autoritativo es `2026-12-29-1909-feat-product-14-plan.md`.

La integración todavía no contiene código de producto. Ninguna unidad está terminada ni integrada. Solo se inició la ola A; las demás conservan el alcance y las dependencias del plan.

| Unidad | Cabeza evaluada | Evidencia y bloqueo actual |
|---|---|---|
| U15, encuadre de prototipo | d0882f5e4a4c95f6f7954c827e963b5ca1bda890 | PR https://github.com/ImRLopezAG/jav-design/pull/19 en borrador. Revisión independiente sin hallazgos. Suite local 6529/6529, cero fallos/omisiones. QA 138/138. Fallo inicial de CI en conexión smoke-mcp no reproducido: cuatro corridas locales pasan (Inicio/editor y fuentes offline). Se relanzaron checks fallidos sin cambios de código; navegador pendiente, otros tres trabajos verdes. |
| U16, atribución tipada | 9170f054d80101d9cca5b01aeb15a8a46e7e4eaf | QA y gates focalizados pasan. Revisión bloquea por cambio de identidad al renombrar/desconectar durante commit pendiente y filtro de agentes que incluye sistema/desconocidos. Opus corrige origen inmutable y filtros tipados. |
| U2, descubrimiento | d07b21c0594116980eb12ccd358c9bf9d5eb9e1f | Revisión independiente detectó desaparición del selector de categorías sin resultados y contraste insuficiente de textos nuevos. Suite completa 6533/6533, cero fallos/omisiones, 280,4 s. Checkout liberado para corregir categorías/contraste y reforzar retorno a instancias eliminadas o separadas. |
| U4, auditoría accionable | fa9dad9f7e3c2f5495233aef3e51dff69e4f1bcf | PR https://github.com/ImRLopezAG/jav-design/pull/21 en borrador. Cabeza anterior: suite 6531/6531. Correcciones iniciales verificadas; revisión nueva exige generación de conexión para evitar secuencia repetida tras reinicio y fallback de foco cuando el destino está deshabilitado. Opus corrige ambos. |
| U13, CLI de lectura | 9d0f7ee29111fe93680cbada210e3509d1b1f7b2 | PR https://github.com/ImRLopezAG/jav-design/pull/20 en borrador. Build, cli:build y presupuesto pasan; gzip inicial 664908 B. Revisión verifica omisiones corregidas; pendiente elipsis del nombre truncado en salida humana. Suite completa en curso; autor espera liberación antes de editar. |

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
- Suite U13 en curso: `/tmp/jav-product-14-u13-full.log`.
- Suite U4: `/tmp/jav-product-14-u4-full.log`.
- Suite U2: `/tmp/jav-product-14-u2-full.log`.
- Capturas U2: `/Users/imrlopez/dev/t3/jav-design/t3-02adc567-f10e88d0b6a52b88/.factory/shots/20261229-232458/`; revisión independiente inspeccionó búsqueda, anchuras y retorno.
- Build/CLI/presupuesto U13: `/tmp/jav-product-14-u13-final-build.log`, `/tmp/jav-product-14-u13-final-cli-build.log`, `/tmp/jav-product-14-u13-final-bundle.json`.

No hay decisiones pendientes exclusivas del propietario en esta fase. Los bloqueos actuales son de implementación y verificación.
