# Product 14: cierre de ejecución

Estado final, 30 de diciembre de 2026. Las 16 unidades están integradas en `feat/product-14`; ninguna quedó sin entregar. Cinco se declaran con alcance reducido para no confundir sus límites con funciones implementadas. Esta sección sustituye los estados intermedios del registro histórico que sigue.

PR38 se integró como `1a0b3853` después de revisión independiente sin bloqueos, suite local 6855/6855 y cinco checks verdes. Se incorporó después el fork `fix/open-issues` en `b29014d12ea9add1274e5189b5febdb03936fc71`, sin conflictos, mediante **`829f8479d7afbc5736a79c599918c5c222c143da`**. Ese es el commit exacto de todas las pruebas finales siguientes. El cierre posterior solo modifica documentación; no cambia código, pruebas, fixtures ni presupuestos.

Todas las PR de la tabla tuvieron revisión independiente sin bloqueos y cinco checks GitHub verdes antes de integrarse. Se realizaron revisiones defensivas en las áreas con archivos, URLs, CLI, MCP, WS o agentes. No se abrió PR de esta integración hacia `fix/open-issues`, main ni el repositorio original.

| Unidad | Estado final | Alcance y límites | PR | Cabeza de PR evaluada |
|---|---|---|---|---|
| U1 · Paquete React | Entregado | Componente visual autónomo; no implementa navegación ni comportamiento del prototipo. | [PR 29](https://github.com/ImRLopezAG/jav-design/pull/29) | `66599899cae94cc68bec62ba22cab3013eb7e103` |
| U2 · Descubrimiento de componentes | Entregado | Categorías, búsqueda, destino, recientes y retorno a instancia. | [PR 23](https://github.com/ImRLopezAG/jav-design/pull/23) | `ad54bd2b0a5443046964ae2396d748731b7a9a38` |
| U3 · Entrega guiada | Entregado | Contexto, comparación y aceptación separados; comportamiento siempre requiere comprobación externa. | [PR 30](https://github.com/ImRLopezAG/jav-design/pull/30) | `2ca1c35355e305558fb7feb99a6b45a463ec7a67` |
| U4 · Auditoría accionable | Entregado | Localizar capa, vigencia, límites y repetir; no certifica accesibilidad. | [PR 21](https://github.com/ImRLopezAG/jav-design/pull/21) | `4b5c920f93c05c213cdeafe55c34ca2bccb63317` |
| U5 · Resumen de cambios de agentes | Entregado con alcance reducido | Sin imagen histórica ni diff visual antes/después. Lista de cambios reales y captura actual; reducción autorizada. | [PR 28](https://github.com/ImRLopezAG/jav-design/pull/28) | `7ef5ae277b1652c07d23486e41cdbcd8219d345e` |
| U6 · Anchos × temas | Entregado con alcance reducido | Hasta seis vistas; fuentes genéricas del sistema, sin fidelidad tipográfica exacta ni imágenes externas. Contraste solo donde es medible. | [PR 31](https://github.com/ImRLopezAG/jav-design/pull/31) | `6174631016f0bdb92193871e20de0efe61e71c74` |
| U7 · Flujo de prototipo y capacidades | Entregado | Lista accesible de inicio, destinos, roturas y capacidades por exportación. | [PR 24](https://github.com/ImRLopezAG/jav-design/pull/24) | `8c97efdd5237a7778b600832f0f8f38d389abac9` |
| U8 · Escenarios locales | Entregado con alcance reducido | Hasta 40 textos propios de una raíz; sin texto dentro de instancias ni mapas de propiedades de componentes. | [PR 25](https://github.com/ImRLopezAG/jav-design/pull/25) | `e108746341e42eb3f308f71cdfd687fcc852ec03` |
| U9 · Texto enriquecido | Entregado con alcance reducido | Negrita/cursiva/enlaces; no se formatea texto vinculado a props. Un valor React nuevo en ejecución sale plano; ZIP/raster no conservan navegación. | [PR 38](https://github.com/ImRLopezAG/jav-design/pull/38) | `31b02e2de2f426674ba4a462e28a4b2719bd0809` |
| U10 · Recibo de importación y reparación | Entregado | Importación web; origen sanitizado, aproximaciones, recursos ausentes y reparación existente. Incluye seguimiento PR35. | [PR 32](https://github.com/ImRLopezAG/jav-design/pull/32) | `c07956e623eaef6b0fe3d71e408dbb407caccddc` |
| U11 · Requisitos del frame | Entregado | Hasta cinco requisitos y comprobaciones humanas privadas ligadas a revisión/lista exactas. | [PR 34](https://github.com/ImRLopezAG/jav-design/pull/34) | `6cd102ca738861ccf38443726dd73c234f83e6d7` |
| U12 · Semántica accesible | Entregado | Heading/landmark/alt explícitos. Button/link especificados por separado; no controles funcionales nuevos ni inferencia por nombre. | [PR 36](https://github.com/ImRLopezAG/jav-design/pull/36) | `f2fff363d2af7040bcf884e0c284b03bcad98935` |
| U13 · Validación CLI de solo lectura | Entregado | Archivo explícito, salida determinista y exit status; sin proveedores, red ni ejecución del contenido. | [PR 20](https://github.com/ImRLopezAG/jav-design/pull/20) | `814a072f556307a0dcad868165d20cd368afeef1` |
| U14 · Presets de entrega | Entregado con alcance reducido | Guarda formato/checklist y huella de Code Connect; no copia mapeos/tokens ni guarda o cambia proveedor/destino. | [PR 37](https://github.com/ImRLopezAG/jav-design/pull/37) | `a0adc8e4beaf926bb531d5fda4e7e919986400f8` |
| U15 · B1: encuadre del prototipo | Entregado | Escala y centra sin recortar esquinas ni hotspots. | [PR 19](https://github.com/ImRLopezAG/jav-design/pull/19) | `d0882f5e4a4c95f6f7954c827e963b5ca1bda890` |
| U16 · B2: atribución del actor | Entregado | Identidad tipada; los cambios humanos no se anuncian como cambios de agente. | [PR 22](https://github.com/ImRLopezAG/jav-design/pull/22) | `a67755a8121acef793ef65da9e374e58115035f2` |

Seguimiento de U10: [PR35](https://github.com/ImRLopezAG/jav-design/pull/35), cabeza `fef77ea8c7bb548ca1b1234c2239f7cc1c576a66`, también integrado con revisión y cinco checks verdes.

## Validación final de integración

- Node 26.15.1 mediante fnm, Chrome for Testing 159, documentos y datos privados temporales, proveedores simulados. Build antes de pruebas; checkout sin cambios durante la ejecución.
- Build, typecheck y lint: pasan; **0 errores y 163 advertencias** de lint (máximo166).
- Suite completa: **6899/6899**, 17 suites, **0 fallos, 0 omisiones, 0 cancelaciones**, 385168,079 ms. Comando: `npx tsx --test --test-concurrency=2 --import ./tests/helpers/freezeSharedRoots.ts 'tests/**/*.test.ts'`. Sesión7018 terminada y recogida exit0.
- Bundle inicial: **671466 B gzip**; base664908 B, aumento6558 B; límite675840 B, margen4374 B. Presupuesto sin cambios.
- Navegador: **29 estados distintos, 31 ejecuciones válidas**, cero errores JS y cero aserciones fallidas en los informes finales. Grupos independientes: audit, compare, package, discovery, prototype, scenarios, agent-summary, agent-keys, agent-refresh, rich, receipt, semantics, presets. Claro/oscuro y ancho/estrecho en los recorridos aplicables; capturas intermedias inspeccionadas.
- Handoff: **16/16**. Requisitos: **36/36**. Encaje de prototipo: **138/138**. Atribución de actor: `passed: true` (personas/agentes, reconexión y cambio de documento). Compilación real React/ZIP con tsc y Vite: pasa (57 comprobaciones impresas, dependencias locales).
- Logs: `/tmp/jav-product-14-final-{build,types,lint,bundle,full}.log`; resultados de cada arnés en `/tmp/jav-product-14-final-<grupo>.log` y `-exit.txt`. Informes browser: `/tmp/jav-product-14-final-<grupo>/report.json`.
- La primera corrida combinada fue cancelada con143: omitía el setup `agent-checkpoint` y mezclaba estados incompatibles de selección. Un segundo grupo mezcló revisión histórica con teclado/refresco que necesitan checkpoints nuevos. No se cuentan esas corridas como verdes. Audit y compare pasaron aislados; cada escenario de agentes pasó desde un checkpoint fresco. No se cambió ninguna aserción, fixture, tiempo ni implementación para conseguirlo.
- CI de PR38 falló una vez preparando el runtime npm de registry (límite existente60s, archivo idéntico a la base); rerun sin cambios pasó los cinco checks. La validación conjunta posterior al merge de base es local; no se afirma una nueva ejecución GitHub sobre829f8479.

## Decisiones, formato y protocolo

- Paneles/edición enriquecida/empaquetado cargan bajo demanda para conservar el presupuesto.
- `.jav` añade campos opcionales validados: `textRuns` (máximo256 intervalos UTF-16, sin HTML ni cortes de pares sustitutos), `importReceipt` solo en frames (origen sin ruta/query/credenciales y códigos acotados), `devRequirements` solo en frames (máximo5, texto inerte). Los documentos antiguos sin esos campos abren y guardan sin cambios. **Las versiones antiguas estrictas rechazan documentos que contienen los campos nuevos**; no se promete compatibilidad hacia atrás ni descarte silencioso. Se comprobó con el cargador real de534483e.
- El overflow efectivo de rich text se rechaza sin reparar automáticamente componentes compartidos: se preserva el original en lugar de perder formato de otras instancias. La edición mantiene borrador ante resultado incierto y no reenvía automáticamente.
- Operaciones: guardas de texto/tramos/requisitos/alcance (`expectedText`, `expectedTextRuns`, `expectedRequirements`, `expectedScope`), lotes atómicos con identidad documental. Actor tipado desde origen autenticado; la etiqueta visible no concede autoridad.
- Handoff: recibos privados ligados a identidad gestionada y revisión; aceptación y comprobación/retirada humanas solo por WS del editor (`handoff:status`, `handoff:accept`, `handoff:requirement`). No se concede acceso al repositorio al chat, ni herramientas para que un agente apruebe su propia entrega. Una firma local gestionada no es una atestación del sistema operativo.
- Escenarios y presets viven localmente, sin nuevos campos `.jav`. El paquete React usa el formato `react-package` en la ruta de exportación existente, manifiesto versionado y límites200 archivos/150 imágenes/24MiB; no instala ni descarga al empaquetar. CLI validate/audit no escribe ni abre recursos.
- U5 usa resumen acotado y captura actual: se descartó reconstruir un pasado desde checkpoints privados. U6 usa fuentes del sistema para no acceder a red. U8 limita el lote a textos propios; U14 conserva una huella de mapeos, no rutas/importaciones. No hay decisiones exclusivas del propietario pendientes; ampliar esos límites sería trabajo futuro.
- La comparación visual no demuestra comportamiento ni cumplimiento de requisitos. No se realizó un estudio de cinco usuarios, certificación WCAG ni una nueva acreditación manual Electron de todas las funciones; CI de cada PR sí incluyó paquete macOS.

## Capturas finales inspeccionadas

- [u1-package-dark-narrow.png](/tmp/jav-product-14-final-package/u1-package-dark-narrow.png)
- [u2-category-dark-narrow-focus.png](/tmp/jav-product-14-final-discovery/u2-category-dark-narrow-focus.png)
- [s12-audit-results-dark-narrow.png](/tmp/jav-product-14-final-audit/s12-audit-results-dark-narrow.png)
- [agent-checkpoint-review-keys-tema-a.png](/tmp/jav-product-14-final-agent-keys/agent-checkpoint-review-keys-tema-a.png)
- [compare-responsive-light-ui.png](/tmp/jav-product-14-final-compare/compare-responsive-light-ui.png)
- [prototype-overview-narrow-dark.png](/tmp/jav-product-14-final-prototype/prototype-overview-narrow-dark.png)
- [s12-scenarios-light-narrow.png](/tmp/jav-product-14-final-scenarios/s12-scenarios-light-narrow.png)
- [u9-rich-text-dark-narrow-saved.png](/tmp/jav-product-14-final-rich/u9-rich-text-dark-narrow-saved.png)
- [u9-rich-text-light-unknown-send.png](/tmp/jav-product-14-final-rich/u9-rich-text-light-unknown-send.png)
- [u10-receipt-dark-narrow-receipt.png](/tmp/jav-product-14-final-receipt/u10-receipt-dark-narrow-receipt.png)
- [u12-semantics-dark-narrow-warning.png](/tmp/jav-product-14-final-semantics/u12-semantics-dark-narrow-warning.png)
- [handoff-presets-review-dark.png](/tmp/jav-product-14-final-presets/handoff-presets-review-dark.png)
- [7-error-oscuro-estrecho.png](/Users/imrlopez/dev/t3/jav-design/t3-e730b947-98378193d5855896/.factory/handoff-flow/7-error-oscuro-estrecho.png)
- [11-retirada-ajena-recarga-fallida-oscuro-ancho.png](/Users/imrlopez/dev/t3/jav-design/t3-e730b947-98378193d5855896/.factory/requirements-flow/11-retirada-ajena-recarga-fallida-oscuro-ancho.png)
- [dark-narrow-after-reload.png](/Users/imrlopez/dev/t3/jav-design/t3-e730b947-98378193d5855896/.factory/shots/activity-actor/dark-narrow-after-reload.png)

- [dark-720-grande.png](/Users/imrlopez/dev/t3/jav-design/t3-e730b947-98378193d5855896/.factory/prototype-fit/1798629861072/dark-720-grande.png)

## Registro histórico (los estados siguientes son intermedios)

# Product 14: registro de ejecución

Estado al 30 de diciembre de 2026, 00:38 UTC. Este registro distingue pruebas locales de aprobación para integrar. El plan autoritativo es `2026-12-29-1909-feat-product-14-plan.md`.

U15 está integrado mediante PR19 (merge f3c0aa33d9bd38789644ac23ef5237e561f3ed1f). U13 está integrado mediante PR20 (merge c390af2d). U4 está integrado mediante PR21 (merge 1e7d84c7), y U16 mediante PR22 (merge 5403db71). U2 también está integrado mediante PR23 (merge 49b3674a); la ola A pasó su suite conjunta antes de incorporar la nueva base de rendimiento. U7 comienza desde ese merge porque su dependencia U15 ya está completa; las demás dependencias permanecen iguales.

| Unidad | Cabeza evaluada | Evidencia y bloqueo actual |
|---|---|---|
| U15, encuadre de prototipo | d0882f5e4a4c95f6f7954c827e963b5ca1bda890 | PR https://github.com/ImRLopezAG/jav-design/pull/19 integrado. Revisión independiente sin hallazgos. Suite local 6529/6529, cero fallos/omisiones. QA 138/138. Fallo inicial de CI en conexión smoke-mcp no reproducido: cuatro corridas locales pasan (Inicio/editor y fuentes offline). Se relanzaron checks fallidos sin cambios de código; los cinco checks, incluido Required CI, pasaron antes del merge. |
| U16, atribución tipada | a67755a8121acef793ef65da9e374e58115035f2 | PR https://github.com/ImRLopezAG/jav-design/pull/22 integrado. Producto c45755b: revisión independiente sin hallazgos, 37 pruebas focalizadas y suite 6533/6533 sin omisiones/fallos. Cabeza final elimina únicamente una línea vacía de prueba; diff íntegro comprobado, prueba focal y diff --check pasan. Cinco checks GitHub verdes. |
| U2, descubrimiento | ad54bd2b0a5443046964ae2396d748731b7a9a38 | PR https://github.com/ImRLopezAG/jav-design/pull/23 integrado. Suite 6535/6535, cero omisiones/fallos, 231,9 s; revisión y cinco checks verdes. Repetición limpia de ocho estados de navegador tras interferencia externa con su servidor, sin cambios de código. |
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


## Cierre de ola A y siguiente base

- Integración exacta `49b3674a395e4c7e1291818dd4fc1faf4de69026`: 6571/6571 pruebas, cero fallos, cancelaciones u omisiones, 212,36 s. Registro `/tmp/jav-product-14-wave-a-full.log`. Build, typecheck, lint (163 advertencias) y bundle pasan; gzip inicial 666338 B frente a 675840 B (9502 B disponibles).
- U2 repetido sin interferencia: `/tmp/u2-rerun.log` y `/Users/imrlopez/dev/t3/jav-design/t3-02adc567-f10e88d0b6a52b88/.factory/shots/20261230-002124/`. Solo se detienen procesos propios por PID real; los ids de sesión de herramienta no son PIDs.
- Por instrucción del coordinador se actualiza desde el fork `fix/open-issues` al empezar cada ola, sin reescribir historia. Se incorporó `5e2408fc530c30d2ca63a212b384e372ac2e373b` mediante merge `8495dfc05002a8b0b57b452e427f4777d2b0f721` (serialización de documentos). La suite anterior no acredita esta nueva base; queda por verificar.
- U7: cabeza `7a8200e32dfa721b7e09921243e55b1379465d77`, revisión independiente sin hallazgos; suite final en curso. CI detectó una línea vacía adicional al final de `prototype.ts`; se corregirá tras liberar el checkout. No se integra con ese check fallido.
- U8: PR https://github.com/ImRLopezAG/jav-design/pull/25, cabeza corregida `e836a8344b854c40fc35619ea2d6349b0f7e0986`. Añade guarda opcional `expectedScope {page, root}` en operaciones, preserva texto exacto, limita a 40 destinos y rechaza aplicación provisional/obsoleta. 422 pruebas focalizadas y capturas pasan; revisión independiente nueva en curso, suite completa final pendiente. La suite 6566/6566 anterior pertenece a `c12ba025`.
- U5: PR https://github.com/ImRLopezAG/jav-design/pull/28, cabeza `0cf0bc415fc892027a9b17699e8d9d5002c6005d` (producto `c015d8a4`). Bloqueos de revisión: falta raíz origen al mover hijos, no se notifican interferencias posteriores al primer cambio, comparación sin par de versiones. QA adicional encuentra Escape y explicaciones accesibles pendientes. Opus corrige; no se acredita como listo.
- U7 y U8 mantienen las limitaciones explícitas de exportación y escenario. U5 no presentará el historial genérico como comparación real de un encargo; si no hay evidencia comparable, debe declarar su ausencia.

## Resultados posteriores a la base de ola B

- U7: suite 6548/6548, cero fallos/omisiones, 220,79 s (`/tmp/jav-product-14-u7-final-full.log`). Empezó en `7a8200e`; por una notificación de otro comando confundida con la suite se autorizó la corrección EOF antes de terminar. El único cambio durante la corrida fue quitar una línea vacía final, commit `8c97efdd5237a7778b600832f0f8f38d389abac9`; diff completo revisado y 16 pruebas de prototipo posteriores pasan. Se documenta esa excepción, no una corrida íntegra sobre la cabeza final. CI final pendiente.
- La suite nueva de integración se inició prematuramente durante esa confusión y se detuvo por sus PIDs propios, salida 143. `/tmp/jav-product-14-wave-b-base-full.log` no acredita un resultado. Build, tipos, lint y bundle de `2e808352` sí pasan. Se repetirá la suite de integración tras las integraciones pendientes.
- U8: la nueva revisión halló un nodo de texto sin propiedad `text` que parecía listo pero fallaba al aplicar. Commit `e108746341e42eb3f308f71cdfd687fcc852ec03` equipara ausencia y cadena vacía solo para nodos de texto; cambios a texto real siguen siendo obsoletos. 416 pruebas focalizadas, tipos y build pasan. Revisión independiente y suite completa final iniciadas. No se modifica ese checkout durante la corrida.

## U5 detenido por alcance de comparación

U5 queda **detenido e incompleto**, con PR https://github.com/ImRLopezAG/jav-design/pull/28 en borrador y cabeza `ab56dacfbc9e644985fe127270b6623ddd1322dc`, sin integrar. Las correcciones de raíces, interferencias, teclado y aceptación pasan 620 pruebas focalizadas, tipos/lint/build/presupuesto y capturas inspeccionadas. La revisión independiente final sigue registrando la calidad del trabajo preservado; no sustituye el requisito faltante.

El informe aprobado exige vistas antes/después. `Point.rec` contiene unidades parciales base/last, no documentos históricos completos. AGENTS.md exige «El editor nunca recibe valores del punto de control»; reconstruir allí una vista violaría esa frontera y mezclaría ediciones humanas intercaladas con un supuesto pasado. Una lista acotada de campos cambiados sería viable, pero no cumple la comparación visual pedida. Se rechaza presentarla como entrega completa. Una vía de artefactos visuales históricos en servidor necesita diseño y alcance separados; no se amplían permisos ni persistencia en esta unidad. Se conserva el trabajo y se continúa con las demás, conforme a la instrucción del propietario. Decisión pendiente para el cierre: autorizar ese alcance adicional o mantener U5 fuera de esta entrega.

## U7 y U8 integrados

- U7 / PR24: cabeza `8c97efdd5237a7778b600832f0f8f38d389abac9`, cinco checks verdes, revisión independiente sin bloqueantes y suite 6548/6548 con la salvedad EOF anterior. Merge `1c5833b2b13a90e81274964433a6e31117ded4d4`.
- U8 / PR25: cabeza `e108746341e42eb3f308f71cdfd687fcc852ec03`, cinco checks verdes, revisión final sin bloqueantes (20 pruebas focalizadas), suite exacta 6575/6575, cero fallos/omisiones, 322,43 s. Merge `fa92a94881ab5d25223a80ed25a141699db309e2`.
- U5 / PR28 detenido: revisión final de `ab56dacf` además encuentra dos P2: cambios globales de variables omiten raíces afectadas; evidencia completa con defectos objetivos se presenta como comprobaciones pendientes. 49 pruebas focalizadas pasan, pero no acreditan esos casos. Se conservan como hallazgos abiertos, sin integrar.
- U1 delegado a Opus desde `fa92a948` usando el catálogo compartido. El paquete será autónomo mediante salida visual generada incluso con Code Connect, sin fuentes/importaciones privadas ni instalaciones automáticas.
- Se inicia verificación de integración conjunta con U7/U8 y la nueva serialización. No se modifica el checkout durante la suite.

## Integración conjunta verificada

Cabeza exacta `9295ca148797cf037ac00a11c6efe2d4419b8289`: build, typecheck, lint (163 advertencias), presupuesto y suite completa pasan. **6615/6615**, cero fallos/cancelaciones/omisiones, 351,27 s, en `/tmp/jav-product-14-wave-b-full.log`. Bundle inicial **666337 B gzip** frente a 675840 B: 9503 B disponibles. La base original fue 664908 B (aumento 1429 B).

Los escenarios de navegador `prototype-overview,s12-scenarios` pasan juntos, sin errores JS ni comprobaciones fallidas: `/tmp/jav-product-14-wave-b-shots/report.json`. Capturas inspeccionadas en esa carpeta: `prototype-overview-light.png`, `prototype-overview-narrow-dark.png`, `s12-scenarios-light-narrow.png`, `s12-scenarios-dark-wide.png`. El escenario de prototipo comprueba el panel de 320 px; la calificación de viewport 1024 permanece en la evidencia propia de U7. Escenarios comprueba vista previa sin ops, estados obsoletos/trasladados, teclado, aplicación atómica y undo. No se acredita escritorio nativo.

## U1 listo para verificación independiente

PR https://github.com/ImRLopezAG/jav-design/pull/29 en borrador; cabeza `092d4d7e9774cbadec88e0c2de28aea9a9dd70c1`, base `fa92a948`. Implementa paquete ZIP visual autónomo y preflight diferido, manifiesto versión 1, tema completo, imágenes locales alcanzables, ejemplo Vite/Tailwind y README. Nuevo formato `react-package` en el catálogo de capacidades y ruta existente `/api/export`; no nuevo RPC/MCP. Límites: 200 archivos, 150 imágenes y 24 MiB antes de empaquetar; identidad/revisión revalidadas. Code Connect se elimina de la copia de exportación; no incorpora fuentes privadas. No descarga recursos ni instala dependencias al empaquetar.

Autor: 274 pruebas focalizadas, compilación real de los paquetes con dependencias locales, typecheck/lint163/build/bundle pasan (666801 B gzip). No acredita instalación desde el registro ni Electron. Capturas de ambos temas/anchos y obsolescencia/error/descarga inspeccionadas; la corrección final de concordancia singular es posterior a los PNG. Suite completa `/tmp/jav-product-14-u1-full.log` y revisión independiente funcional/de seguridad en curso; checkout inmóvil hasta terminar. No está listo para integrar todavía.

## U1 revisión y corrección

La revisión de `092d4d7` halló tres bloqueos: parámetros de URL conservados en TSX aunque ocultos en manifiesto (P1), recursos relativos no declarados y presupuesto de bytes aplicado después de asignaciones grandes (P2). También falta una aserción real de retorno de foco. Opus corrige en su checkout ya liberado.

Decisión: el paquete visual omite destinos href y recursos no materializados, con avisos explícitos de capacidades; no usa heurísticas para adivinar credenciales. Los recursos omitidos se sustituyen por placeholder local determinista, y el inventario limita metadatos sin copiar URLs sensibles. El exportador de archivo único conserva su comportamiento. El presupuesto se consume antes de decodificar imágenes o codificar textos completos. El test de Escape exige el botón Exportar exacto como destino de foco.

La suite `/tmp/jav-product-14-u1-full.log` terminó de forma anormal (salida -1), sin totales finales. No se cuenta como verde ni se atribuye a una prueba concreta. No quedaba proceso de suite del checkout. Se repetirá sobre la cabeza corregida; no se debilitan pruebas ni presupuestos.

## U5 reanudado con alcance autorizado

El coordinador autorizó explícitamente cambiar U5 a «resumen de lo cambiado», sin antes/después: raíces confirmadas, lista acotada de capas y nombres de propiedades (sin valores previos), captura actual rotulada como actual, comprobaciones/vigencia, interferencias y undo seguro. La interfaz declara que no hay imagen anterior. Esta decisión reversible sustituye la detención previa sin relajar AGENTS ni reconstruir pasado. Se corrigen además los dos P2 pendientes y se exige nueva revisión y suite antes de integrar PR28. Las capturas históricas quedan en una propuesta separada con presupuesto de disco, privacidad y seguridad.

Opus retoma U5; U1 sigue corrigiendo sus bloqueos. Continúa el resto del plan hasta completar o detener cada unidad explícitamente.

U3 iniciado con Opus desde `f3ec936a`, en paralelo a las correcciones de U1 y U5. La dependencia con U1 era de secuencia, no del protocolo: el contexto/CLI existente aporta los formatos necesarios. Se prohíbe editar exportadores/menú de U1 y checkpoints de U5. `fix/open-issues` se volvió a consultar: ya integrado, sin nuevos commits. Plan autoritativo actualizado para U3 y el nuevo alcance autorizado de U5.

U6 iniciado desde `9873ba11` con Opus, usando responsive/temas existentes sin depender técnicamente de U12. Cuatro implementadores activos (U1, U3, U5, U6), con archivos separados; suites completas solo por el padre y serializadas. U12 espera exportadores de U1; U11/U14 esperan recibos de U3; U9 sigue último y solo.

U1 corregido en `4f286ded4d8263c8885ca4234b7d24a2a7a2963a`: omite href, reemplaza recursos no materializados por PNG transparente local, inventario por categorías/ids con truncación declarada, presupuesto incremental previo a decodificar y retorno de foco exacto. Autor acredita 278 pruebas focalizadas, tipos/lint163/build/bundle (666809 B), compilación real y siete estados de navegador sin errores. Nueva revisión independiente y suite `/tmp/jav-product-14-u1-corrected-full.log` en curso; checkout fijo. La revisión comprueba además efectos colaterales de variables, instancias y tamaño de placeholders. No se cuenta como listo hasta resolverla.

La nueva revisión U1 en `4f286ded` confirma tres regresiones bloqueantes: imagen inline válida vía variable sustituida antes de resolverla (P1), PNG marcador con azul/alfa127 en vez de transparencia (P2), y filtro de direcciones que vacía textos legítimos del tema como «Horario: 9 a 5» o «A // B» (P2). 34 pruebas focalizadas y capturas pasan, pero no cubrían estos casos. Se exige resolver recursos por su contexto/variables/modos reales, validar alfa0 y conservar texto ordinario. La suite actual no libera ni aprueba esos bloqueos; se mantiene checkout fijo hasta terminar.

U1 `4f286ded` pasó 6632/6632, cero fallos/omisiones, 231,38 s (`/tmp/jav-product-14-u1-corrected-full.log`), pero conserva tres bloqueos funcionales; checkout liberado para corregirlos. No está aprobado.

U5 alcance revisado implementado en `855c3bcdff6ced00f43dac7985f751a6f63ba53c`: `agent:review` exclusivo editor con docId/hilo/checkpoint, lista acotada sin valores (200 entradas/12 propiedades), captura actual rotulada y obsoleta tras cambios, categorías globales y comprobaciones completas con incidencias. Autor: 695 focalizadas, tipos/lint163/build/bundle665333 y navegador pasan. Nueva revisión funcional/seguridad y suite `/tmp/jav-product-14-u5-full.log` en curso. PR28 actualizado al alcance real, ya no detenido. Propuesta histórica aparte en `docs/agents/task-review-before-after-proposal.md`, no implementada.

Revisión U5 `855c3bc`: dos P2 pendientes. Una entrega global con más de 256 raíces puede presentar la porción publicada como «completa»; debe conservar explícitamente el alcance incompleto. Un componente reutilizable anidado, o modificado después de registrar su raíz, no se marca como cambio global y rechaza evidencia correcta de sus instancias. 72 pruebas focalizadas y capturas no cubrían estos bordes. No se encontró exposición adicional de valores privados. Checkout sigue fijo hasta finalizar la suite; después se corrige y revisa de nuevo.

## Nuevas candidatas y revisiones

- U1 `8d5ff18`: 283 focalizadas/gates/browser pasan; revisión encuentra recursos de variables no usadas incluidos por coincidencias en tema completo (P1) y reemplazo textual global de rutas que cambia contenido ordinario (P2). Se planifica inventario estructurado de usos y reescritura antes del exportador; el checkout sigue fijo durante `/tmp/jav-product-14-u1-final-full.log`.
- U5 `855c3bc`: suite 6592 pruebas, 6590 pasan, 2 fallan, cero omisiones (363,39 s). `tests/server/cli/e2e.test.ts` falla en limpieza SIGTERM y luego detecta el mismo temporal en render real. No se etiqueta como flake; pendiente repetición aislada y comparación base tras despejar carga. Opus corrige los P2 de alcance/evidencia, sin tocar límites ni pruebas CLI.
- U3 / PR https://github.com/ImRLopezAG/jav-design/pull/30: producto `bd006066`, harness/docs `afc51dd89e1c51644113e45ebb7b677a51749b3b`. 180 focalizadas/gates y navegador inicial pasan. Comparación real local adicional pasa (distintos defectos, corrección, aceptación y obsolescencia), evidencia `.factory/design-handoff/e2e/run-xPO4E5/` del checkout U3. Revisión bloquea identidad de consumidor basada en firma compartida, recibos match incompletos/incoherentes, selección ampliada a raíz, y aceptación fuera del candado compartido. Se exige corregir y acreditar CLI completo. Renombrar documento sí cambia revisión: se corrige el informe previo.
- U6 / PR https://github.com/ImRLopezAG/jav-design/pull/31: cabeza `09922bafc9fbd6a45c63588cb64344bcee15070f`, autor 33 focalizadas/gates/browser pasan (666364 B). Revisión independiente en curso y suite completa en cola. Previews readonly, hasta seis, clipping fijo explícito; overflow solo horizontal y contraste con supuestos limitados deben permanecer honestos.

Revisión U6 `09922baf`: cuatro bloqueos. Contraste ignora opacidad/fusión y puede dar pases falsos; raíz fija cuenta árbol sin expandir instancias y rebasa límite al renderizar; rasterizador/fonts.load puede pedir fuentes nuevas contra el contrato sin red; resultado descartado por cambio de identidad pierde su objectURL. Opus corrige antes de suite completa, con pruebas de expansión, red, composición y carreras. Los nombres claro/oscuro de capturas se corregirán para reflejar los píxeles reales.

## Diagnóstico CLI y nueva suite U1

- U1 `8d5ff18` pasó 6637/6637, cero fallos/omisiones, 246,26 s (`/tmp/jav-product-14-u1-final-full.log`). Checkout liberado para los dos bloqueos restantes del inventario y sustitución de rutas. Suite verde no sustituye revisión.
- Los dos fallos CLI de la suite U5 no se reprodujeron aislados: 8/8, cero omisiones, 21,21 s en `/tmp/jav-product-14-u5-cli-isolated.log`; durante ese diagnóstico el checkout conservaba correcciones U5 sin commit y se congeló, por lo que no se acredita como validación exacta de `855c3bc`.
- Comparación sin U5: baseline de integración limpio `7b3bd447f4b957746d71a947eaad492cb7d7b583`, 8/8, cero omisiones, 23,82 s en `/tmp/jav-product-14-integration-cli-isolated.log`. No es la base histórica exacta `5403db71`. No hay prueba de causa definitiva ni se cambian tests/tiempos/limpieza. U5 requiere suite completa limpia sobre cabeza corregida.

U10 iniciado desde `4f11ab0f` antes de U11, sin dependencia funcional en aceptación. Propiedad separada de importación/modelo; se conserva coordinación antes de tocar serializer protegido. Cinco implementadores activos como máximo: U1, U3, U5, U6 y U10. Grafo del plan actualizado para reflejar las dependencias técnicas efectivas; U9 permanece último y solo.

## Inventario U1 e identidad U3

U1 `749c089bcd5438e3a5f4340e70d508645a9a47e2` elimina reemplazos sobre TSX/CSS terminados y transforma recursos sobre una copia estructurada. Autor acredita 286 focalizadas, tipos/lint163/build/bundle666809, compilación real y siete estados de navegador. Sin embargo, reconoce que cualquier cadena igual al id de un componente reutilizable incorpora sus recursos, incluso texto ordinario. Sigue bloqueado: se exige recorrer referencias reales de render/exportación (instancias, swaps, variantes y overrides), con regresión que excluya el componente solo nombrado. No se inicia otra suite completa sobre esta cabeza conocida como incorrecta.

U3 `44c4616fe74981953eebe325e82b620e6e7e5fde` corrige coherencia de recibos, selección explícita y aceptación bajo candado; acredita CLI real en `.factory/design-handoff/e2e/run-ZI1vyJ/` del checkout U3. Identidad aún en implementación: consumidor inmutable derivado de ruta firmada/autenticada, consentimiento explícito sobre contexto/documento/raíz/revisión y correlación de referencia/ejecución registrada por servidor. La ruta distingue consumidores configurados dentro del perfil privado existente; no acredita un proceso del sistema operativo. Lecturas legacy sin firma se conservan donde proceda, pero no crean los nuevos recibos verificados. No se usa etiqueta, parámetro o id de contexto como autoridad; ejecuciones acotadas con caducidad/cancelación. Se requieren pruebas de rutas distintas, consentimiento y referencia incorrectos, compatibilidad de lectura y exclusión de chat/MCP de recibos/aceptación.

U5 corregido en `4df78d77011a8d73dc886cbebd3e1cf9b673b6c0`: autor acredita 710 focalizadas y gates, 665354 B gzip; `scopeIncomplete` y ancestros reutilizables por commit, más carreras de captura. Nueva revisión independiente en curso. Build y suite completa exacta `/tmp/jav-product-14-u5-final-full.log` iniciados con checkout limpio/fijo; no se libera hasta recoger salida y totales. Captura estrecha obsoleta inspeccionada por el padre.

U6 corregido en `9dee4907c4e171a59e6537bcc196690a82cb6791`: autor acredita 36 focalizadas/gates, 666344 B gzip y navegador sin peticiones de recursos. Nueva revisión independiente comprueba composición no evaluable, instancias expandidas acotadas, reserva de fuentes y liberación de URLs. Padre inspecciona captura clara: opacidad declarada no evaluable y contraste oscuro fallido. La URL upstream en la última línea del autor fue incorrecta; PR real confirmado en el fork: https://github.com/ImRLopezAG/jav-design/pull/31, misma cabeza. CI de U5/U6 aún pendiente; no integración.

U3 `e68d14d62f2a13b1bc3968ade8095803160944c2` incorpora identidad y correlación. Autor informa 355 pasan/2 omitidas por Chrome sin configurar en focalizadas; no satisface cero omisiones. E2E real usa contexto propiedad de CLI, no el relevo de consumidor administrado a CLI. Se exige cerrar esa brecha con ruta administrada real mediante fixture firmado local (sin IA), consentimiento que nombra propietario, CLI separado, recibo/aceptación/histórico y focalizadas con Chrome. Sin suite completa hasta nueva cabeza.

Revisión U6 `9dee4907`: tres P2 pendientes. El filtro de fuentes no cubre `pathText.font` ni peso resuelto de variables; una reserva local fallida continúa hacia Inter descargable; quitar rellenos de imagen antes de contraste puede producir un pase falso sobre blanco. Se exige tipografía efectiva de todas las superficies, fallo seguro/reserva genérica sin web y procedencia de pintura omitida por texto. Opus corrige; no suite completa sobre esta cabeza. Revisor confirma arreglo del conteo expandido y liberación de resultados en recorridos examinados, 15 focalizadas pasan.

U1 `38f20554bc29f5577dee6d3e35daae01f27c7556`: autor sustituye coincidencias de cadenas por referencias tipadas de instancia/swap/override y declara 287 focalizadas/gates/compilación real/browser, 666809 B gzip. Nueva revisión independiente del diff completo en curso, incluidos overrides anidados y equivalencia con dependencias del exportador. Suite en cola tras U5; no aprobado todavía.

Revisión U5 `4df78d77`: 87 focalizadas pasan; confirma arreglos de alcance >256, componentes anidados, movimientos/interferencia y evidencia ajena. Un P2 nuevo: `TaskChangeList` conserva su primera respuesta si la tarjeta sigue abierta durante commits/fin del encargo o edición humana; aceptación llega a habilitarse con desglose antiguo. Se exige invalidar/refrescar según estado relevante y descartar respuestas anteriores, con regresión real manteniendo tarjeta abierta. Autor recibe tarea solo de lectura/plan mientras sigue la suite sesión98773; checkout NO liberado. Sin otros bloqueos de seguridad en el diff examinado.

U5 suite exacta `4df78d77011a8d73dc886cbebd3e1cf9b673b6c0`: salida0, 6596/6596, cero fallos/omisiones/cancelaciones, 233,47 s (`/tmp/jav-product-14-u5-final-full.log`). Sesión98773 recogida; checkout liberado para corregir refresco. Precisión del caso: la barra solo abre encargos terminados; el problema ocurre con su tarjeta abierta durante ediciones/encargos posteriores. Clave de frescura incluirá revisión sincronizada, no solo contadores que pueden permanecer iguales, y aceptación esperará lista vigente. Sin campo servidor opcional adicional.

U1 revisión `38f20554`: P1 inventario incluye candidatos swap preferred no emitidos e imágenes originales reemplazadas totalmente por overrides; P2 fuentes de variantes alternativas exportadas no figuran en inventario/HTML. Confirmados con fixtures por revisor, 43 focalizadas existentes pasan. Opus debe alinear inventario con dependencias efectivamente emitidas, sin heurística sobreinclusiva; corregir prueba que exigía preferred-only con regresión red/green, preservar texto y empaquetado sin red.

U3 `0f67521802b36a27ed52fd720b68d42dd979813a`: E2E administrado real mediante managedLaunch codex → consentimiento codex:user → CLI separado compare → aceptación Enter → histórico pasa. Descubrió y corrigió check del CLI sobre contexto de otra ruta, necesario para assets/compare; cursor/lecturas restantes siguen restringidos. Autor 357/357 focalizadas, cero omisiones, gates y 15/15 browser, gzip666617. Padre inspecciona `panel-aceptada.png` en `.factory/design-handoff/e2e/run-PlpGNB/` del checkout U3: comportamiento sigue pendiente y coincidencia limitada al ancho medido. Nueva revisión independiente y build/suite exacta `/tmp/jav-product-14-u3-final-full.log` iniciados, sesión76092; checkout limpio/fijo, no liberar hasta recoger resultado.

U6 `2d255ed778c6057311650db414546703d44c60b8`: autor amplía filtro a texto/tablas/pathText/charts y pesos/modos efectivos, falla preview si falta reserva local necesaria y conserva procedencia de imagen omitida. Declara 38 focalizadas/gates/browser sin solicitudes nuevas, 666334 B gzip; nueva revisión independiente comprueba recorrido completo y fallback de glifos/subconjuntos. Suite en cola, no aprobado.

Revisión U3 `0f675218`: dos P2. Cualquier recibo vigente (incluso unverified/incomparable/stale) marca implementación completada sin evidencia independiente. Además no contrasta cobertura de regiones comunicada con referencia/ejecución servida antes de acreditar match. Se exige mantener implementación sin comprobar y validar cobertura esperada acotada registrada por servidor. Identidad/selección/candado corregidos, 28 focalizadas de revisor pasan. Autor solo planifica: checkout continúa fijo durante sesión76092. Cancelación aportada hasta ahora es previa al proceso, no acredita interrupción en registro.

U3 suite `0f675218`: salida1, 6631 totales/6630 pasan/1 falla/cero omisiones, 254,37 s. Fallo `tests/core/model/overflow.test.ts:115` detecta accesos crudos a `.overflow` en receipts.ts82/84 y cli/handoff.ts56. No flake; corregir contrato/nombre de métricas sin debilitar guardia. Sesión76092 recogida y checkout liberado. Opus implementa además estado de implementación sin verificar, cobertura real por referencia/ejecución/escala y cancelación con resultado incierto si envío pendiente pierde confirmación, sin reintento automático.

U6 revisión `2d255ed`: P1 cadena de reserva de familia inexistente/glifos aún puede descargar Inter; P1 tabla y pathText comprueban pesos/estilos distintos del renderer; P2 contraste omite silenciosamente tablas/gráficos/trazados. 17 focalizadas pasan. Se exige cadena completa sin web o rechazo seguro, estilos efectivos, y cobertura desconocida explícita para superficies no evaluadas. Opus corrige; captura móvil debe quedar visible, no solo aserciones fuera del viewport.

U1 `0cb91f0ddcb0c82c3f02f7e47eceba707d7ed9ca`: autor cambia a inventario por primera exportación JSX con ids y segunda exportación normal; declara 289 focalizadas/gates/consumer/browser, 666809 B gzip. Nueva revisión comprueba parser/escape/ids, alcance efectivo de overrides y variantes, fuentes y límites. No se inicia nueva suite hasta descartar bloqueos evidentes de revisión.

U1 revisión `0cb91f0`: dos P1 confirmados en `/tmp/jav-u1-review.7GUYry/review-probe.ts`: relleno heredado de raíz de componente pierde procedencia al expandir instancia (TSX conserva data:image/manifiesto0), e imagen A de override interior se empaqueta aunque override exterior B la sustituye totalmente. 33 focalizadas y compilación real pasan, pero faltaba cobertura. Se autoriza colector estructurado en exportador para propiedades efectivas en vez de reconstruir herencia por ids JSX; conservar comportamiento singlefile/regresiones. Si no cabe solución fiable, detener y explicar en vez de aproximar.

U5 `7ef5ae277b1652c07d23486e41cdbcd8219d345e`: autor acredita 888 focalizadas/cero omisiones, gates y matriz navegador. Frescura incluye revisión sincronizada y estado checkpoint, petición única coalescida, respuestas antiguas descartadas y aceptación ligada al resumen visible vigente. Browser red/green mantiene tarjeta durante edición humana y segundo encargo. Gzip665310. Nueva revisión independiente del diff completo y carreras en curso; suite anterior6596/6596 pertenece a4df78d77, no a esta cabeza.

U5 revisión `7ef5ae27` sin bloqueadores confirmados; 89 focalizadas aprobadas, evidencia de refresco/teclado inspeccionada. Límite: no prueba específica componente error→reintento/desmontaje pendiente, sin defecto confirmado. Padre inspecciona captura tras segundo encargo. Suite final exacta iniciada (`/tmp/jav-product-14-u5-release-full.log`, sesión5015) con checkout limpio/fijo. PR28 actualizado; CI aún pendiente, no merge.

U3 `cfb6c21250ee745943bd40f1115d186ececcc0d1`: autor corrige guardia sin excepciones (métrica nueva overflowed), implementación siempre sin verificar, cobertura contra tamaño/escala/regiones servidas por run y resultado de envío not-sent/recorded/rejected/uncertain. 407 focalizadas/cero omisiones/gates, 666620 B gzip, browser16/16 y managedCLI E2E `run-FYWT1G` pasan según autor. Incertidumbre durante envío cubierta determinísticamente, señal real no cayó en esa ventana; informe lo declara. Nueva revisión independiente en curso, suite completa en cola tras U5.

U5 `7ef5ae27`: sesión5015 recogida, salida0. Suite exacta6598/6598/cero omisiones/fallos/cancelaciones,233,61s en `/tmp/jav-product-14-u5-release-full.log`. Revisión clara, browser inspeccionado, PR28 actualizado; faltan checks GitHub (3 pasan/1 pendiente al consultar), no merge aún.

U3 revisión `cfb6c212`: un P2 subpíxel confirmado: ref CSS40×20/actual40,1×20, PNG40×20 iguales, comparator different legítimo pero receipt pierde dimensiones y rechaza por falta de medida. Se exige conservar evidencia dimensional acotada coherente. 46 focalizadas inclguardia/cancelación pasan; Opus corrige antes de suite nueva.

U10 `7f87c99aac11acab736a0ac800563b4997fc0704`, checkout `t3-78723f4c-c26df4750afec789`, PR https://github.com/ImRLopezAG/jav-design/pull/32 creado draft y vinculado, base feat/product-14. Autor:1317 focalizadas/cero omisiones/gates/browserreal loopback, gzip667650 (+1313 sobrebase). Recibo opcional frame-only, origen sin ruta/secretos, códigos fijos,40destinos y total honesto, mismo commit; reparación local explícita confirmada/undo. Datos inertes no autentican origen; versiones anteriores descartan campo. Nueva revisión independiente funcional/seguridad en curso, sin suite completa. Autor no verificó Space; reviewer lo considera. Assertion histórica web-import-done warninglist también falla enbase según autor, no se da por acreditada.

U6 `eb92ce6ad14a3e9a38d26523b1821c172b417d98`: autor introduce recorrido de familias/glifos con canvas para cadena de reserva, estilos efectivos de tablas/trazados/charts y razones de contraste no medido. Declara45 focalizadas/cero omisiones/gates/browser sin peticiones, gzip666366; capturas móviles visibles. Revisión independiente nueva evalúa especialmente solidez del detector de glifos/variantes frente a contrato sin red: autor reconoce incertidumbre de heurística por anchura, no se acepta automáticamente como garantía. No suite completa aún.

U1 `994342f04e3ce0eb267da93fea533983692d64f1`: autor sustituye reconstrucción por colector síncrono `core/render/srcMapper.ts` en safeSrc/safeFont/theme/emitNode; declara465 focalizadas/gates/consumer/browser y gzip666855. Imágenes solo del modo efectivamente emitido, tokens inline omitidos declarados. Nueva revisión independiente del diff completo verifica lifecycle/cleanup del colector, comportamiento singlefile, herencia/overrides efectivos, modos/temas y preservación de texto/variables mixtas; no se presupone que cambios de expectativas prueben semántica correcta. Suite completa en cola tras revisión.

U10 revisión `7f87c99`: dos P2. Paste regenera ids sin remapear missing.ids (duplicar sí), mostrando eliminada una capa que existe e impidiendo reparar; lectura arrayBuffer fuera de try deja rechazos sin alerta/foco. Opus corrige remapeo same/crossdoc y busy/error/retry con identidad, añade acreditación Space/cambio de documento durante confirmación y compatibilidad export. Revisor16/16 focalizadas, sin permisos/red/escape frame nuevos; confirma que warninglist web-import-done es expectativa antigua ya en base. No suite completa aún.

U3 `2ca1c35355e305558fb7feb99a6b45a463ec7a67`: tamaños CSS referenceSize/actualSize acotados preservados y referencia contrastada con run; diferente subpíxel ya llega a panel. Autor408 focalizadas/cero omisiones, gates/browser16/16 y E2Ereal `run-K2XIhn` con384.390625 frente384/PNGigual, gzip666606. Nueva revisión independiente de coherencia dimensional/cobertura/estados en curso, sin suite nueva aún.

U5 PR28 fusionado tras cinco checks verdes/revisión clara/suite exacta: head7ef5ae277b1652c07d23486e41cdbcd8219d345e, merge `7707e54c51f0014565c9d2b86a289a7355f212b3`. Integración en ese merge limpia: build/types/lint163/bundle pasan, gzip666637 (9203B bajo675840), suite6651/6651/cero fallos/omisiones/cancelaciones233,94s. Logs `/tmp/jav-product-14-post-u5-*`, sesión98104 recogida. Navegador integrado de checkpoint/refresco iniciado aparte en `/tmp/jav-product-14-post-u5-shots`.

U1 revisión994342f: tres defectos en documentos validados: colector activo en preparaciónresponsive global incorpora imagen ajena; variableattachment resuelta se descarta antes de avisar/marcar; inventariofont global incorporaRoboto ajeno. Opus corrige alcance de emisión y omisiones resueltas. Revisor36focalizadas+consumer pasan; limpieza/excepciones/anidamiento del colector correctos. Fixturesbase64envariables no pasan VariableSchema; se exigen regresiones de servidor con documentos válidos sin alterar schema.

U3 revisión2ca1c353 sin bloqueadores concretos,40focalizadas pasan; incertidumbre transporte solo simulada se declara. Suite final exacta iniciada checkout limpio/fijo en `/tmp/jav-product-14-u3-release-full.log`, sesión36197; no liberar hasta recoger resultado. PR30 actualizado, CI pendiente.

U10 c07956e623eaef6b0fe3d71e408dbb407caccddc: autor corrige remapeo paste con idmap y lectura/error/busy/finally, añade Space/fallolectura/targetborrado y exportesidénticos sinmetadata. 1867focalizadas/cero omisiones/gates/browser, gzip667733. Nueva revisión independiente en curso; no suite aún.

Navegador integrado U5 en7707e54c: sesión59114 salida0,2estados checkpoint/refresco, sin errors/failures en `/tmp/jav-product-14-post-u5-shots/report.json`; captura refresco inspeccionada por padre. U10 revisiónc07956e sin bloqueadores,19focalizadas pasan; evidencia/confirmación/alcance/deshacer/export revisados, no browsernuevo. PR32 actualizado, suite en cola trasU3.

U6 bb1c63aff8ef111c8a0f869bf0c40a52a5e7f0fe adopta solución conservadora aprobada: todas las superficies del preview usan system-ui/sans-serif bajo CSS temporal exclusivo, y texto/linebreak/overflow tipográfico se declaran aproximados/fidelidaddesconocida. Elimina heurística glifos; conserva layout/modos/contraste soportado/cajas fijas. Autor39focalizadas/gates/browserredgreen sinrequests ni cambiosfontloaded, gzip666341. Nueva revisión verifica alcance/lifecycle de regla antesmontaje/despuésfinreal y transparencia de medición.

U1 8746e6e31339f20c7ff908ad15f694ea860fac7e limita colector a emisiónreal y proyecciónresponsive seleccionada, observa fuentesinválidas resueltas para placeholder/avisos; autor470focalizadas/gates/consumer/browser, gzip666882. Nueva revisión completa con fixturesvalidados, no suite todavía.

U6 revisiónbb1c63a: aislamiento de fuentes/recursos/cancelación/URLs/documento sin otros bloqueos; un P2 de geometría: maxHeight320/object-contain deja márgenes laterales en raíz fija alta pero sombreado calcula límite sobre contenedor completo. Se exige superposición ligada a caja real de imagen, prueba alta wide/narrow y captura. 18 focalizadas pasan; informeverde inspeccionado, revisor no localizó reciborojo separado. Opus corrige, suite en cola.

U1 revisión8746e6e: un P2 de registro de variables rechazadas. rejected() no registra cadena en resourceVars como image(); token conserva attachment:photo en temaCSS pese a placeholderTSX, y falta aviso si variable se comparte con texto. Se exige registrocompartido y regresiónvalidada que inspeccione ZIP/tema/alias/mixeduse conservandotexto. Revisor solo lecturahead porGit/capturas, no ejecutótests; no otrosbloqueos identificados.

U3 suite final exacta2ca1c353: sesión36197 recogida salida0,6636/6636/cero fallos/omisiones/cancelaciones215,93s (`/tmp/jav-product-14-u3-release-full.log`). Revisiónclara/gates/browser acreditados, PR30 actualizado; CI2pasan/2pendientes al consultar, merge bloqueado solo porchecks.

U10 suite final exactac07956e iniciada checkoutlimpio/fijo en `/tmp/jav-product-14-u10-release-full.log`; no editar/liberar hasta recoger salida. Revisiónclara y browserinspeccionado.

U6 729a9ef2f05a35ed04d49b3ab5aa129d5d43bb3c corrige caja de thumbnail aspectratio y sombreado, browser1200×3000 wide1600/narrow900 redgreen conservado en `.factory/u6-receipts`; autor39focalizadas/gates/browser, gzip666360. Revisión independiente nueva en curso.

U1 7185d49fd5b599476fbe2f77acac696981718c0e comparte registroresourceVars en image/rejected y cadenaalias8hops, preserva texto mixto con aviso, regresionesvalidadas inspeccionanZIP/tema. Autor472focalizadas/gates/consumer, gzip666882; screenshotsu1k antes de quitarhelpermuerto, affectedtests/build rerun. Revisión independiente exacthead nueva en curso.

U10 suiteexactac07956e: sesión58139 salida0,6634/6634/cero fallos/omisiones/cancelaciones232,29s. Cinco checks verdes y revisiónclara: PR32 fusionado, merge34ac73c3cd4c096b822e166c040420272b539a2d. Padre actualizado por fast-forward. U3 sigue pendiente de checkmacOS antes demerge.

U6 revisión729a9ef: dosP2 nuevos: html-to-image recibeheightcap4000 y relayout de raízalta en vez de recorte; listaunevaluated trunca40 sin totalomitido (41tablas infracontadas). Exige conservaralturadiseño/crop independiente y counttotalhonesto. Geometry1200×3000 anterior validada conredgreen; nofont/network/cancel/ops nuevos. Autor corrige.

Integración postU10 e203fea95ef200a1921a86476a56f566040c05ba: logsoriginales completos6670/6670/ceroomisiones217,61s, pero reinicioT3 perdió estado de salida de sesión38445. Repetido build+suite sin cambiarcheckout: sesión40971 recogidaexit0,6670/6670/cero fallos/omisiones/cancelaciones210,48s (`/tmp/jav-product-14-post-u10-restart-full.log`). Types/lint163/bundleoriginales pasan; gzip667997,7843B margen. No se atribuye salidaoriginal desconocida como éxito confirmado.

U1 8bbab24c7a65599a3b737fd8c010859fb5b3fe0e filtra fuentespropias por familiasemitidas manteniendotokens/singlefile. Autor473focalizadas/gates/consumer/browser, gzip666918. Nueva revisión sinbloqueadores,197focalizadas y fixturevalidado familiasvariables/rango/bytes/singlefile pasan. Suiteexacta final iniciada limpia/fija `/tmp/jav-product-14-u1-release-full.log`, no editar hastaresultado.

U6 7836a58f2a95aa2eaddc1ebafe4ee6f325b8a8b2 corrige crop sinrelayout y totaldesconocidos>40; autor40focalizadas/gates/browserredgreen, gzip666368. Reinicio dejó dosarchivosviejos, autorrestauró/reconstruyó/revalidó antescommit; sharedrasterize vuelvebase. Nueva revisión completa incllímitespíxeles/memoria/lifecycle en curso. Padre inspeccionacaptura hugefixed conaviso4000de6000 y sinpie rojo.

U6 revisión7836a58f sin bloqueadores concretos,19focalizadas pasan exacthead; confirma crop6000sinpie/total41, canvas480×480, rasterizebase, descarteURLs y scopefontCSS. Límite: SVGintermedio no interrumpible/memoriapicoextrema no medida. PR31 actualizado con aproximacióntipográfica explícita y límites; suite en cola trasU1. U3 sigue pendiente macOS; no se integra sincinco checks.

U1 sesión75860 terminó-1 sin totales finales en `/tmp/jav-product-14-u1-release-full.log`; no se cuenta como suite aprobada ni se atribuye a test concreto. Checkout8bbab24 limpio y ningún proceso de suite restante detectado. Reiniciados build+suite completos exacthead, logs `/tmp/jav-product-14-u1-retry-{build,full}.log`, manteniendo checkout fijo. U6 espera serialización.

U1 retry95301 también terminó-1 sin totales, esta vez mucho antes enmodeltests; no patrón de test concreto, sinprocesos restantes. Nuevo build+suiteexacthead8bbab24 con turno activo (`/tmp/jav-product-14-u1-confirmed-full.log`, sesión14506), sin debilitarvalidaciones.

U3 CI macOScancelado por máximo20m; RequiredCI falla correctamente. ci_logs no entrega log, confirma timeout. ci_rerun T3 rechazado por cuenta sinadmin; fallback autorizado GH_TOKENImRLopezAG ejecutó `gh run rerun 52659758047 --failed` conexit0, sin modificar tiempos/tests. Sigue sinmerge.

Browser integraciónU10 light/darknarrow iniciado no-build en `/tmp/jav-product-14-post-u10-shots`; suite integrada reiniciada previamente6670/6670confirmada.

U1 8bbab24 suite finalmenteconfirmada: sesión14506exit0,6654/6654/cero fallos/omisiones/cancelaciones205,69s (`/tmp/jav-product-14-u1-confirmed-full.log`). PR29 ahora conflicting tras integraciones; autor autorizado merge(no rebase/force) de forkfeat/product-14 y resoluciónpreservandofeatures, gates/browser, nuevohead requeriráreview/suite. No aceptarchecks inexistentes comoverde.

BrowserintegradoU10 sesión7562exit0,2estadoslight/darknarrow sinerrors/failures en `/tmp/jav-product-14-post-u10-shots/report.json`; capturadarknarrow inspeccionada. U6 exact7836a58f suitefinal limpia/fija iniciada en `/tmp/jav-product-14-u6-release-full.log`.

U1 mergehead66599899cae94cc68bec62ba22cab3013eb7e103 padres8bbab24/ccfd13d2, pushsinforce. Únicoconflicto ui-shots imports/registro: conserva statesReactPackage ystatesImportReceipt. Docs/AGENTS automáticos conservados según autor. Gates987focalizadas/ceroomisiones/types/lint163/build/consumer/browser5estados pasan, gzip668468. Revisiónindependiente merge/fullfinaldiff en curso; nueva suiteencola trasU6. Suite6654previa pertenece a8bbab24, no amergehead.

U6 sesión16114 recogidaexit1:6634total/6633pass/1fail/0skip242,13s exact7836a58f. Únicofallo guardiaoverflow.test115 por result.overflow en ResponsiveCompareDialog137/138. Autor autorizado rename coherente métrica nueva sinexcepciones/syntaxbypass ni debilitar guardia, checkoutliberado. U1 merged66599899 suiteexacta limpia/fija iniciada `/tmp/jav-product-14-u1-merged-full.log`, sesión52381; revisiónmerge en curso.

U1 merged66599899 revisiónsinbloqueadores:345focalizadas/typecheck, comparaciónambospadres/remerge-diff,7estadosU1+4U10 conservados, reciboU10 no cambia bytespaquete. PR29 actualizado, suite52381 sigue fija.

U3 PR30 fusionado tras retrymacOS ycinco checksverdes, revisiónclara y6636suite: merge3e550d7c3461c6c8b9fd798fe41dcbb7b6abebeb, head2ca1c353. Padre actualizadofastforward. Validaciónintegrada encola serial; U11 iniciado conOpus desdeeste merge (U10 incluido). DecisiónU11: hasta5requisitos≤240caracteres/idsestables/vínculosopcionales; texto inerte editable, aceptaciónhumana privada editor-only vinculadaa revisión/requisitos, nunca inferida de comparaciónframe ni editable poragente. U14 despuésU11; U9últimosolo.

U1 merged66599899 sesión52381 recogida exit0: 6709/6709 pruebas, cero fallos/omisiones/cancelaciones, 219,48s; `/tmp/jav-product-14-u1-merged-full.log`. PR29 mergeable, CI todavía pendiente; no fusionado.

U6 final6174631016f0bdb92193871e20de0efe61e71c74 renombra métrica overflowFindings/local outside sin alterar guardias. Revisión independiente sin bloqueadores, 43 focalizadas y typecheck pasan. Autor49 focalizadas/gates/browser, gzip666352. Suite final serial iniciada con checkout fijo, `/tmp/jav-product-14-u6-final-{build,full}.log`.

U6 sesión7763 exit0: 6634/6634, cero fallos/omisiones/cancelaciones,222,92s exact61746310; `/tmp/jav-product-14-u6-final-full.log`. CI aún pendiente, no fusionado.

Integración postU3 a3ab49c3: build/typecheck/lint163/bundle668226 aprobados, logs `/tmp/jav-product-14-post-u3-*`; suite completa pendiente. U1 cinco checks verdes, PR29 fusionado merge2d21ef00 tras revisión y6709pruebas. Captura final dark-narrow de `.factory/shots/u1m/` inspeccionada: disclosures y descarga legibles. U12 iniciado conOpus desde2d21ef00, contrato separado button/link y controles heading/landmark/alt existentes.

Integración e37a277a sesión82859 exit1:6730total/6729pass/1fail/0skip262,51s (`/tmp/jav-product-14-post-u1-full.log`). Único fallo desktopBridge.test499 tokenTtlMs60, respuesta401 al token nuevo. Test e implementación idénticos al base534483e1; aislado18/18 pasa en595,72ms (`/tmp/jav-product-14-post-u1-bridge-isolated.log`). No se modifica prueba/plazo ni se declara suite aprobada. Build/types/lint163/bundle668746 pasaron.

U11 f3f6b060 PR34 draft:288focalizadas y13browser reportados, captura histórico/huérfano oscuroestrecho inspeccionada. Revisión independiente30focalizadas/types encuentra tres P2: freshness tras refresh fallido, remap addVariantOps, retirada humana individual ausente. Opus corrige los tres; no merge.

U6 PR31 fusionado con cinco checks verdes, reviewclara y6634suite exact61746310; merge36453478. Integración completa se repetirá sin cambios a tests ni presupuestos.

Integración e4321dbb sesión75533 exit0:6749/6749, cero fallos/omisiones/cancelaciones,252,46s. Build/types/lint163/bundle668755 aprobados (`/tmp/jav-product-14-post-u6-*`); no cambios a tests/plazos tras fallo anterior.

U11 correcciones7802ed4dad3e0d0696fca442cdd7e41bdf17f689: freshness ligado al snapshot, remap variantes, retirada humana currentcheck. Autor629focalizadas/25browser/gates; captura refreshfallido inspeccionada. PR34 actualizado; revisor nuevo y suitefinal en curso. U10 seguimiento pequeño enOpus comprueba contrato frame-only de importReceipt en update/equivalentes; no tocar UI ni ampliar alcance.

U11 revisión7802ed4 detecta P1 adicional: cambio privado entreventanas + refreshfallido vuelve aceptaciónretirada vigente porque snapshotigual; lecturas/mutaciones debencompartir orden. Autor planifica generacióneinvalidación común. Suite7802ed4 sesión24382 exit0:6707/6707, ceroomisiones/fallos/cancelaciones248,66s (`/tmp/jav-product-14-u11-release-full.log`); checkout liberado parafix, no merge.

U10 followup fef77ea8c7bb548ca1b1234c2239f7cc1c576a66 confirma/fija update importReceipt en noframe usando validación compartida existente. PR35 draft, 895focalizadas/types/lint163/build/bundle delautor; reviewerestático sinbloqueadores, runtime noarranca por depsfaltantes. Sin UI nueva. Suiteparent exacthead iniciada `/tmp/jav-product-14-u10-followup-{build,full}.log`, checkout fijo.

U12 inicial2c7a574c3650bada1b0c5387e22737f8093159bb PR36 draft, autor460focalizadas/browser/gates, gzip668927. Bloqueos conocidos devueltos antesreview: raízcomponentReact ignora semantic; fallbackalt infiere nombrecapa. Decisión: conservar semánticaexplícita enraíces y eliminar fallbacknombre, undefined noesdecorativoexplícito, tests actualizan contrato sin debilitación. Autor reportó pushorigin(upstream) rechazado403 sin escritura; reiterada prohibiciónabsoluta y URLfork explícita. No se oculta incidente.

U10followup fef77ea8 sesión97767 recogidaexit0:6750/6750, ceroomisiones/fallos/cancelaciones292,49s (`/tmp/jav-product-14-u10-followup-full.log`). PR35 mergeable, reviewestática sinbloqueadores; cinco checks aúnnoverdes (3pass/1pending), nofusionado.

U11 ebd0963a891f67224e723df45d1c895379343108 incorpora generacióndeestado privado y ordenúnico lectura/mutación. Autor242focalizadas/36browser×3 corridas/gates; screenshot retiradaajena+refreshfallido inspeccionado. Revisorfresh en curso y suiteexacthead fija `/tmp/jav-product-14-u11-final-*`.

U12 corrección4f2be2b añade semánticaraíces y elimina nombrescomoalt, pero alteró fixturelegacy congelado. Padre devuelve: restaurarfixtureexacto y conservar serializaciónlegacy altvacío sin nombre; unset sigue distinto enmodelo/UI conadvertencia, no decisiónaccesibleverificada. Corrige decisiónanterior delpadre sobre atributoausente para no violar fixtureinmutable; no merge/review hasta nuevohead.

U11 ebd0963 revisor independiente sinbloqueadores en diffcompleto/fixfinal,53focalizadas/typecheck/diffcheck pasan. Padre vio captura de retiradaprivada y browserautor36×3; suite84762 siguefija. PR34 checks1pass3pending, nofusionado.

U10 followup PR35 fusionado concinco checksverdes, reviewestática clara y6750suite exactfef77ea8; mergebd9dfc90. Padre actualizadofastforward, integraciónfinal conU11 pendiente.

U12 b152ab54dd6b4e7053131ca71249ed3923ac8532 restaura fixturelegacy byteidénticoalbase (padre diffvacío confirmado), preserva altvacío legado sininferirnombre y distinguemodelo/UI unset/decorativa; raíces/props/variantes semánticas incluidas. Autor474focalizadas/types/lint163/build/bundle668949/consumercompile/4browser. Padre inspecciona darknarrowwarning. PR36 actualizado; revisiónfresh en curso, suiteencola trasU11.

U11 ebd0963 sesión84762exit0:6709/6709cero fallos/omisiones/cancelaciones222,58s (`/tmp/jav-product-14-u11-final-full.log`). PR34 conflictingtrasU10guard; autor mergeactualintegration sinrebase/force preservandoambasvalidaciones, gates/browser/mergehead nuevo requeriráreview/suite. U12b152ab54 suiteexacta fijainiciada `/tmp/jav-product-14-u12-release-*`, revisiónindependiente sigueactiva.

U12 reviewb152ab54 requiere3fixes: instanceroot guarda semantic/alt pero resolverlosignora, raícescomponentReact enlazadas permiten anchornested, avisoscontradicen prioridad efectiva y omiten enlacenameless.111focalizadas/types/consumer/frozenfixture correctos. Autorplan listo, sineditar durante suite56580.

U11 merge6cd102ca738861ccf38443726dd73c234f83e6d7 padres ebd0963/5912e936. Conflicto soloops.ts imports+guard, autorconserva ambosvalidadores.1158focalizadas/types/lint163/build/bundle/36browser pasan, reviewermerge fresco activo, suiteencola trasU12.

U12 b152ab54 suite56580exit0:6751/6751ceroomisiones265,28s; liberadoparafixes. Nuevof9a5911f3e451678d4ff4081be0605b1691c415c resuelve3hallazgos,autor1526focalizadas/consumer/gates/browser, fixtureintacto. Revisorfresh y suiteexacthead `/tmp/jav-product-14-u12-final-*` activos.

U11 merge6cd102c suite95001exit0:6768/6768cero fallos/omisiones/cancelaciones221,16s (`/tmp/jav-product-14-u11-merged-full.log`). Reviewmergeclara542focalizadas/types; PR34mergeable CI3pass1pending, nofusionado.

U11 PR34 fusionado concinco checksverdes, reviewmergeclara y6768suite exact6cd102c; mergedc31c9c9. U14 iniciadoOpus desdeeste merge: presets locales sugerenciasrevisadas sin rutas/secretos/autoridad niaceptaciones, provider nuncaautocambia. IntegraciónpostU11 encola.

U12 f9a5911 revisión103focalizadas/types requiere2casos: callableinstance dentroouterlink genera nestedanchor, warningsignoran innerlinkomitido/altdecorativa. Plan conservador: inlinefallback para TODASinstancias bajoenlace (evita variantesruntime), traversalcomparte contextoenlace; autorlisto, suite28926 siguefija.

IntegraciónpostU11 f73f52ea sesión35152exit0:6768/6768cero fallos/omisiones/cancelaciones223,43s. Build/types/lint163/bundle669266 pasan (`/tmp/jav-product-14-post-u11-*`), margen6574B.

U12 f9a5911 suite28926exit1:6756total/6755pass/1fail/0skip223,16s, testnuevo instancia mutaba rootcongelado trasapplyOps. Fix4f8bab97be447da3b1547a68cc3b0d30dc60ce4d usaopsinmutables, mantienehelper/fixtures; autor1528focalizadasconfreeze/consumer/browser/gatesgzip668934. Corrige nestedcallables coninline bajoenlace y warningscontextuales. Reviewerfresh activo; suiteexacthead fija `/tmp/jav-product-14-u12-corrected-*`.

U12 review4f8bab97 requiere2casosadicionales: swapalias emitecomponentcall antesguarda inLink, warningsframe directo noresuelve instanciasdescendientes (falso sinnombre conBeta).113focalizadasconfreeze/types/fixtures pasan. Autorplanread mientras suite45511 fija.

U14 baec08df2b931b398543c873cdd6db86a739561a PR37draft,31focalizadas/types/lint163/build/bundle669285/browser reportados; falta QAteclado/foco yassertformatoexacto. Reviewerfresh activo. Padreinspeccionanarrowdarkscopewarning. Presetlocal8/16KiB formato/checklist/fingerprint opaco, no provider/destinos/rutas/autoridad/receipts; checklist optinatomicexpectedRequirements.

U12 4f8bab97 suite45511exit0:6758/6758cero fallos/omisiones/cancelaciones236,78s (`/tmp/jav-product-14-u12-corrected-full.log`), checkoutliberado para2fixesreview, no merge.

U14 reviewer28focalizadasconfreeze/types encuentra3P2: save/read inconsistentes whitespace+tamañoserializado, fingerprintnorecorrecomponentesnested, pickborra éxito/errorstorage. Devueltoautor ademásQAteclado/formatoexacto y aplicaciónformato solotrasACKchecklist; noautoridadnueva detectada. Ambosautores corrigen. BrowserintegradoU11 iniciado sobrebuildpostU11.

BrowserintegradoU11 sesión40346exit0:36/36checks, ceroerroresJS ambasventanas. Padreinspeccionacaptura11 retiradaajena+refreshfallido en `.factory/requirements-flow/`; informe/log `/tmp/jav-product-14-post-u11-browser.log`.

U12 bbee8df60d9d2f59f4102687bebe509eba42a308 corrige swapalias bajoenlace(congeladovaloractual+aviso), slotruntimeavisado, warningsexpandeninstancias conbudget5000/unknown. Autor1532focalizadasconfreeze/types/lint163/build/bundle668936/consumer/browser; reviewerfresh activo, PR36mergeable CIpendiente. Suite se inicia trasreview paraevitarbloquearcheckoutinnecesariamente.

U12 reviewer bbee8df119focalizadasconfreeze/types reporta3bloqueos: swapcongelado pierde valorinstancia(no-default), CodeConnect ignora metadata sinaviso, expansióndepthtruncada no-null da falso sinnombre. Autorcorrige sinfullsuite/freeze; preferir preservaciónselección callsiteexpandido ydisclosure honesta CodeConnect/unknowntruncation. Stopautorizado si exige rediseñomayor; no aceptarparcialcomocompleto.

U14 8e81412e3a79340bbfded13bd9140569c487506a corrigepersistUTF8+roundtrip, fingerprintdesignComponentsnested, notices/focus yformato trasACK. Autor34focalizadas/types/lint163/build/bundle669267/browserexactformat+teclado/error/stale, padreinspeccionafocusdark. Reviewerfresh activo, PR37mergeable; fullsuite trasreview.

U14 review8e8141234focalizadasconfreeze/types confirma3fixesprevios peroP2 ACKtardío ejecutaonFormat trasunmount/cambiodestino oelecciónmanualposterior. Autorcorrigecontinuaciónligadaalciclo/destino/generación ypruebasACKdemorado; nofullsuite hasta reviewclaro.

U12 bc631d14f6e3929e1bbb6bed07778c0809774f8c: linkedbound-swaps expandencallsite preservandovalorseleccionado, CodeConnect metadatasemántica usa generatedfallback+aviso, prechecktruncación/ciclos/missingref produceunknown. Autor1537focalizadasconfreeze/consumer/browser/gates668952, reviewerfresh activo antesfullsuite.

U14 a0624eec64b8c6a5a5f26bfcb2a4be5fb7e65840 formatGate ligaACK a target/generación/ticketúnico, respeta manualABA/targetABA. Autor35focalizadas/gates669267/browserACKdemorado+keyboard/error; reviewerfresh antesfullsuite.

U12 reviewbc631d14124focalizadas/types:2pendientes CodeConnectwalk omiteinstancerefsnested y expansionComplete omitecomponentProps heredadasdelvariantset. U14 reviewa0624ee35focalizadas/types:ticketnuevo noinvalidaanterior trascolapsar/reabrir yneedsFormatbypass permitesuccessfalso. Ambosdevueltosautoregresionesholísticas; nofullsuite/merge hasta reviewclaro.

U12 a3eeb38104314fbaa7b338583aad5470dd748022 reemplazaprecheckduplicado por expandInstanceComplete usandoresolverreal; CodeConnect inspeccionaárbolefectivo/referencias, variantsetdefaults resueltos. Autor1684focalizadasconfreeze/consumer/browser/gates669170(+218Bresolver), reviewerfresh activo antesfullsuite.

U14 cc76bc0d7cddbedd4b61aa8cfd65524055193745 latestrequestwins/unmountcancel/allpaths gate;36focalizadas/gates669277/browser, padreinspeccionacollapse PNG20261230-035623. OrdenACKsuccessolder/newer acreditadounit, browserolderrejectedexpectedRequirements. Reviewerfresh activo.

U12 reviewa3eeb381140focalizadasconfreeze/types unbloqueo: nonlinkboundswap PickSwap pierde metadataalt/semantic/overrides incluso generatedfallback; autor generalizaexpansióncallsiteactual cuando metadataunsafe ytestsactualpreservation, nofullsuite.

U14 cc76bc0 reviewfreshsinbloqueos27focalizadasconfreeze/types. Fullsuiteexacthead fija iniciada `/tmp/jav-product-14-u14-release-*`. CIWorkflowDependencyfalla por gitdiffcheck handoffPresets.ts151 newblanklineEOF (logsT3 leídos); corregirwhitespace trasliberarcheckout, no cambiarpolíticas/deps ni rerun ciego.

U12 3a3ed3ecd80a483f6008bb7d3ce55e973e311f14 unsafeSwaps amplía fallback para metadata/overrideademásenlace, conservaPieza+Heart no-default HTMLReactpackage. Autor1685focalizadasconfreeze/consumer/browser/gates669163, reviewerfresh activo. U14suite28888 siguefija.

U14 suite28888 exit0:6780/6780, cero fallos/omisiones/cancelaciones,267,06s en cc76bc0d. Corrección EOF única a0adc8e4beaf926bb531d5fda4e7e919986400f8; padre verifica delta sin cambios semánticos y diffcheck limpio; CI pendiente. U12 revisión3a3ed3ec clara (124 focalizadas+8 comprobaciones independientes); EOF único f2fff363d2af7040bcf884e0c284b03bcad98935, suite exacta sesión38207 en curso /tmp/jav-product-14-u12-release-*.

U12 f2fff363 suite38207 exit0:6770/6770, cero fallos/omisiones/cancelaciones215,96s. Padre verifica delta EOF sin cambios semánticos/diffcheck y captura narrowlightwarning legible. PR36/37 esperan CI. U9 empieza solo investigación de contrato, sin código hasta integraciónU12/U14; Opus tarea a7188616.

U12 PR36 integrado ae150efe72ed9d1cd7c661b60936c3391ae1fc62 tras cinco checks verdes/revisión clara/6770suite. Build/types/lint163/bundle669708 integrados pasan. Browser cuatro estados sin errores/fallos; captura intermedia darknarrowwarning inspeccionada `.factory/shots/20261230-041456/`. Suite postU12 sesión63778 terminó -1 y sin totales; NO acredita paso.

U14 PR37 integrado a157af9d90f4c27855ceb15f644e3c2653bd2fd3 tras cinco checks verdes/revisión clara/6780suite; único delta posterior al suite fue EOF sin semántica. CI temporalmente dejó de avanzar en captura; prueba aislada15/15 y test/implementación idénticos a534483e; CI finalmente verde, sin cambios ni relajación. U9 autorizado solo desde a157af9d, tarea a7188616; contrato UTF16/256runs/booleanmarcas/remap común aprobado sujeto a prueba, barra sin atajoenlace, PPTX conserva formato. Corregirá documentación U10/U11 sobre rechazo por builds antiguos estrictos con sonda realbase.

Integración U12+U14 exacta cce05318d42d426a659e65feee4a3d588428696a: build/types/lint163/bundle669714 pasan (6126B de margen). Primera suite19533 exit1:6820total/6819pass/1fail stdinSIGINT null≠130, ceroomisiones; testoriginal intacto. Aislado integración3/3 y sonda fuentesoriginales534483e3/3 pasan; no se modifica test/timeout. Repetición con concurrency2 comoCI sesión6123 exit0:6820/6820, cero fallos/omisiones/cancelaciones384,34s. Logs `/tmp/jav-product-14-post-u14-{build,types,lint,bundle,repeat-full}.log`, exit persistido0 enrepeat-exit.txt.

Browser integrado U14 sesión14892exit0: estado handoff-presets completo sin errors/failures, temas/anchos/teclado/ACK/colapso/obsoleto/corrupto. Padreinspecciona narrowdark conreviewscope/formato/confirmación legibles en `.factory/shots/20261230-042503/handoff-presets-narrow-dark.png`. U9 sigue único implementador activo; no cambiosproductivos posteriores enintegración.

U9 candidato709f0fb5466c587c693be7f981c704d5449e30e8, rama remota t3/u9-rich-text-runs, checkout t3-60716ed6-769f39ee95b44457, PR38 draft vinculado. Autor declara gates/focalizadas/browser4estados/compilaciónReact, gzip671008 lint165. Revisión producto253508ba y seguridaddefensiva3d61e60e activas sin conclusiones delautor. Fullsuite pendiente hasta revisar. Padreinspecciona dark-saved y light-narrow-conflict (alerta legible); Guardando persistente observado, autor investiga con prueba disco/saveStatus antes de aceptar. Prohibido dar por finalizado sin evidencia.

U9 seguridad709f0fb5 requiere4correcciones: coherencia de overrides guardados no validada por validateDocument; texto vinculado usa escritura sinconfirmación/guardia; cola de guardado lee destino actual envezdelborrador y finaliza edición global sin generación; remap puede superar256tramos sinlímitepostgeneración. Revisión estática, sin pruebas; autor corrige con regresionesdefensivas. Reviewproducto sigueactivo; nofullsuite ni merge.

U9 revisiónproducto709f0fb5:83focalizadas/build y persistenciaválida realpasan; confirma lifecycle/boundACK/coherenciaoverride. Añade3bloqueos: flexcolumn verticalAlign separa tramos en líneas, setInstance quitatexto pero deja runs causando rechazo depropiedad, ZIP elimina subrayado al quitarhref. Autor corrige contratoscompartidos con browseralineación/propiedad/persistencia/paquete, sinfullsuite hasta reviewclear.

U9 c4d7c032bb44f913447b394930e4ebf1e5e2f88c corrige7hallazgos; autor2024focalizadas/gates/lint163/gzip671063/browser4estados y serverdiskrestart pasan. Guardando era debounce250ms, disco confirmado331ms/reinicio. Padreinspecciona verticaldark, diffchecklimpio. Freshreviews producto906e7b02 y seguridadbe2ef7bf activas, nofullsuitehasta clear.

U9 freshproductc4d7c03225focalizadaspass encuentra3bloqueos: planner de instancia omite runs explícitos y remap desdecomponente restaura formato eliminado, exportReact comparaoverride consource y pierde formato cuando defaultprop difiere, repintarDOMcada input rompeundo durante edición inclusotextoplano. Autorcorrige con pruebasresoluciónreal/exports/undoediting; seguridadfreshsigueactiva; nofullsuite.

U9 freshsecurityc4d7c032 confirma controlesprevios (25focalizadas+12modelocompilado), requiere2P2consistencia: finishACKpuedecerrar tecladonuevo enmismaedición; saved.currentdelboundprop retienemarcassnapshot distintasdelresultadoresuelto tras quitaroverride, provocando falsoconflicto siguiente. Autorrecibió conjunto5pendientes deambasrevisiones; exige invariantesdraft/saved/inflight/generación y pruebasACKdemorado.

U9 f6f1c51b0016a9c6b2012e61a06885225345e763 resuelve5hallazgossegúnautor: saved predecidoresuelto/explicitruns, ACK respeta draftnuevo, React compara salidaefectiva, historiallocal200pasos conIME/undo. Autor2028focalizadas/gates/lint163/gzip671079/browser4estados pasan. IMPORTANTE: todas asercionesmarkup browserU9 anteriores eranvacuasporexpresiónsinparéntesis; noacreditanmarkup, solocapturasinspeccionadas/otroschecks. Corregidas y rerun20261230-051631. Freshproductd7040dfa y defensiva899dcd33 activas, nofullsuite.

U9 freshdefensivaf6f1c51b33focalizadaspass requiere3P2: predicciónACKbound difierecon componentformat concurrenteocultotrasoverride; React remapea component→override ignorando ordenprop→override; cap256noaplica remapeogenerado enboundprops/implicitoverrides. Autorrecibe correcciónsistémica conresolverefectivo/validaciónatómica yestado realmenteconfirmado, no máscasosaislados. Nofullsuite.

U9 productf6f1 recheck29focalizadas/buildpass e interacciónteclado/undo/redo/italic/enlaceverificados independientemente; markupassertionsactualescorrectos. Confirmaexportordering y P1finishpuedeciclar si planTextSavenull perodraftmarcas difierenconfirmedboundstate. Autorrecibe invariantedeprogreso/reconciliación sinperdertextonuevo, máscasobounddefault+override.

U9 db1e87f2c95d96a0e06468442848bb52f74fcb17 autor2031focalizadas/gates/gzip671089/browser; padre noenvíareview todavía: remapcambia semánticaenlímite extendiendohref (contratoexigerechazoatómico), doSaveignora failuresconfirmPendingEdits y usa snapshotcomoconfirmado. Se exige restaurarsemánticaestable/capefectivo y noéxito si revisiónincierta, conservandodraft/sinreplay ypincompleto. No fullsuite.

U9 341bd485d532aa09596eff7fb0507aecbfbd8583 restablece remapnormal y validaciónefectivacompartida (expande si>=192tramos), rechazaatómico yrepair; confirmaciónincierta conserva draft/sinreplay. Autor2032focalizadas/gates/lint163/gzip671261/browserincldocconfirmdrop pasa. Freshproduct6924b5ea y defensiva0b232dbd revisan umbral/repair/revisión/ACK ydiffcompleto; nofullsuite.

U9 defensiva341bd485 requiere2P2estáticos: estadoincierto nofrena savesyaencolados, repairreseteainstancia perodefaultcomponente puede seguirproduciendo257. Revisor noejecutótests porfaltatsx; autor debeprobar queueformat+blurconfirmdrop unaúnicaop y defaultoverflowrepair preservandotexto/valores siempreposible. Productreviewen curso; nofullsuite.

U9 product341bd48533focalizadaspass confirma queueuncertainty y P1repairborra valores/overridesválidos ajenos; añadeP2PPTX richPartspermiteeditable dentro maxLines y exportatextooculto sintruncado. Autor preservaráfallbackraster ydatosindependientes, sumadoadefaultoverflowrepair. Ordenprop/override, capatómico ycloseprogress verificadoscorregidos.

U9 ba64a273ab71838da2112cc8aae00f43206934ea latchincertidumbre frenaqueue/futuro, repair solooverride{text,runs:[]}capapreservandocontenido, PPTXrastermaxLines/clip. Autor2033focalizadas/gates/lint163/gzip671316/browser yPPTXrealzipXML pasan. Freshproductb46caf23/defensiva3bcbd2c6 activas. No fullsuitehasta clear.

U9 defensivaba64a27334focalizadaspass: repair/default/nesting/independentcontent yexports sinotrohallazgo. Pendientes: sendConfirmedOps timeout/disconnect noactiva latch (solo confirmfallido), yformatborraerror permitiendolatchsinEscsalida. Autor corrigeestado persistenteincertidumbre en todosunknownoutcomes ycancelaciónindependientedeerrortransitorio; regresiónsendunknown+queue+formatafterlatch.

U9 productba64 34focalizadaspass confirmaunknownsend y P1repairsharednested eliminaformatoválidoouter256 alcorregirdefault257. DecisiónAstra: rechazaroverflowefectivoinválido sinautorepairshared, preservaroriginal; fueraalcanceautocorreccióncompleja no solicitada. Autor mantendrávalidaciónatómica ypruebasmásfuertesdenomutación, sin debilitarbaseline.

U9 041a29e218f65e9c3dfbc1d1cf1ef664a920e43b merge608b3d67 sinconflictos; UnknownSaveOutcome netclasificatransporteincierto, latch/notice/Esc persistentes; overflowefectivorefusado sinrepairmutación. Autor2223focalizadas/gates/lint163/gzip671396/browser timeout30scola1batch pasa. Freshproduct4290b34e/defensiva4000186a activas. PRdescripciónreescrita alcanceresultante.

U9 revisión 041a29e2 confirmó dos P2: el aviso de resultado desconocido afirmaba aceptación y compartir HTML perdía el subrayado al retirar destinos locales. Opus corrigió ambos en 31b02e2de2f426674ba4a462e28a4b2719bd0809. Revisión independiente nueva 257027b9 sin bloqueos: 65/65 pruebas, comprobaciones de enlaces locales/loopback, componentes/overrides, preparación idempotente y documento original intacto. Padre inspeccionó la captura u9-rich-text-light-unknown-send.png en .factory/shots/20261230-060719/ del checkout U9: aviso neutral y borrador conservado. Suite completa y gates iniciados sobre checkout fijo 31b02e2d, sesión59256, logs /tmp/jav-product-14-u9-final-*.log. CI pendiente; no merge todavía.

U9 31b02e2d: gates completos locales exit0, 6855/6855 pruebas, cero fallos/omisiones/cancelaciones, 398,76 s; build/typecheck/lint163 y bundle671390 pasan (4450 B de margen). Sesión59256 recogida exit0. CI tres checks verdes, macOS/Required CI fallidos por preparación del runtime de registry (npm, límite existente60s), implementación idéntica a534483e. Logs leídos; rerun de fallidos52692566749 solicitado con cuentaImRLopezAG tras fallo de permisos deltoolT3. Sin modificar código, dependencias ni límites. Espera CI; PR38 sigue draft, sin merge.
