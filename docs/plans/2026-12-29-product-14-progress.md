# Product 14: registro de ejecución

Estado al 29 de diciembre de 2026, 23:39 UTC. Este registro distingue pruebas locales de aprobación para integrar. El plan autoritativo es `2026-12-29-1909-feat-product-14-plan.md`.

U15 está integrado mediante PR19 (merge f3c0aa33d9bd38789644ac23ef5237e561f3ed1f). U13 está integrado mediante PR20 (merge c390af2d). U4 está integrado mediante PR21 (merge 1e7d84c7), y U16 mediante PR22 (merge 5403db71). El resto de la ola A sigue en corrección/verificación. U7 comienza desde ese merge porque su dependencia U15 ya está completa; las demás dependencias permanecen iguales.

| Unidad | Cabeza evaluada | Evidencia y bloqueo actual |
|---|---|---|
| U15, encuadre de prototipo | d0882f5e4a4c95f6f7954c827e963b5ca1bda890 | PR https://github.com/ImRLopezAG/jav-design/pull/19 integrado. Revisión independiente sin hallazgos. Suite local 6529/6529, cero fallos/omisiones. QA 138/138. Fallo inicial de CI en conexión smoke-mcp no reproducido: cuatro corridas locales pasan (Inicio/editor y fuentes offline). Se relanzaron checks fallidos sin cambios de código; los cinco checks, incluido Required CI, pasaron antes del merge. |
| U16, atribución tipada | a67755a8121acef793ef65da9e374e58115035f2 | PR https://github.com/ImRLopezAG/jav-design/pull/22 integrado. Producto c45755b: revisión independiente sin hallazgos, 37 pruebas focalizadas y suite 6533/6533 sin omisiones/fallos. Cabeza final elimina únicamente una línea vacía de prueba; diff íntegro comprobado, prueba focal y diff --check pasan. Cinco checks GitHub verdes. |
| U2, descubrimiento | 3af9ff91fb6288bd943168746881cdbccacf957b | PR https://github.com/ImRLopezAG/jav-design/pull/23 en borrador. Revisión de producto sin nuevos defectos; corregidos foco/contraste/PageRow. Pendiente captura con :focus-visible antes del blur del arnés y suite final. |
| U4, auditoría accionable | 4b5c920f93c05c213cdeafe55c34ca2bccb63317 | PR https://github.com/ImRLopezAG/jav-design/pull/21 integrado. Suite exacta final 6534/6534, cero fallos/omisiones, 211,7 s; revisión de producto y delta de capturas sin hallazgos; cinco checks GitHub verdes. |
| U13, CLI de lectura | 814a072f556307a0dcad868165d20cd368afeef1 | PR https://github.com/ImRLopezAG/jav-design/pull/20 integrado. Suite final 6544/6544, cero fallos/omisiones, 306,5 s; revisión sin bloqueantes y cinco checks GitHub verdes antes de merge. Gzip inicial 664908 B. |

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
- Suite U13 final: `/tmp/jav-product-14-u13-final-full.log`; cabeza anterior: `/tmp/jav-product-14-u13-full.log`.
- Suite U4: `/tmp/jav-product-14-u4-full.log`.
- Suite U2: `/tmp/jav-product-14-u2-full.log`.
- Capturas U2: `/Users/imrlopez/dev/t3/jav-design/t3-02adc567-f10e88d0b6a52b88/.factory/shots/20261229-232458/`; revisión independiente inspeccionó búsqueda, anchuras y retorno.
- Build/CLI/presupuesto U13: `/tmp/jav-product-14-u13-final-build.log`, `/tmp/jav-product-14-u13-final-cli-build.log`, `/tmp/jav-product-14-u13-final-bundle.json`.

No hay decisiones pendientes exclusivas del propietario en esta fase. Los bloqueos actuales son de implementación y verificación.

U7 delegado a Opus 5.5 con esfuerzo bajo, en worktree separado desde f3c0aa33. Posee el catálogo puro compartido de capacidades de exportación que U1 y U12 consumirán después. Máximo de cinco implementadores activos conservado.

Evidencia adicional: suite U4 producto `/tmp/jav-product-14-u4-final-full.log`; capturas finales `/Users/imrlopez/dev/t3/jav-design/t3-ac73b420-e15640be15f467d0/.factory/shots/20261229-235740/`; suite U16 en curso `/tmp/jav-product-14-b2-full.log`. La observación de reintento WebSocket en el arnés offline no acredita recuperación automática y se conserva como limitación ajena al delta de U4.

## Dependencias desbloqueadas

- U7, PR https://github.com/ImRLopezAG/jav-design/pull/24: cabeza 86c769ef291ea2224be3d4c39c10426f371fd131 pasó 6537/6537, cero omisiones/fallos, 219,4 s (`/tmp/jav-product-14-u7-full.log`). Revisión exige fuentes por defecto, expansión efectiva de instancias, Code Connect, alcance de análisis y reachability truncado honestos, más contraste. Opus corrige.
- U8 se inició desde 1e7d84c7 tras integrar U4. U5 se inició desde 5403db71 tras integrar U16. Se adelantan respecto a las olas nominales porque sus dependencias y archivos están libres; no se espera a U1 para U5 ni a U12 para U8. U1 sigue esperando el catálogo corregido de U7.
- Todas las unidades siguen limitadas a cinco trabajadores simultáneos. La suite de integración conjunta de ola A se hará después de integrar U2; hasta entonces no se declara completa esa ola.
