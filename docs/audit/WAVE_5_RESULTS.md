# Quinta ola · 22 de diciembre de 2026

La integración local parte de `9ef0963351351f56c426b7a47a61da66b2044d74` en `main` con las cuatro olas anteriores sin commit. Se repartieron los archivos por sesión y se integraron los cambios comunes de forma secuencial. Las pruebas usaron copias desechables. No se instalaron dependencias, no se invocaron modelos reales desde Jav y no se publicó ninguna rama.

**Decisiones.** Se incorporaron el historial efímero de agentes y la ruta de revisión visible. La alternativa de persistencia se descartó. S13 y S15 quedan en revisión por los controles interactivos. S14 queda verificada por la vía de medición y conservación del código existente prevista en su ficha. [Control de sesiones](SESSION_TRACKER.md) · [Reproducción](benchmarks/README.md) · [Huellas de los archivos comprobados](evidence/wave5/checks.json).

## S13

### Actividad recuperable

El servidor conserva en memoria metadatos de la apertura activa, con un identificador opaco, secuencia, instante, participante, fase, destinos y revisión cuando existe. El registro admite hasta 200 eventos y limita el mensaje de sincronización a 1 MiB, incluyendo las lecturas activas. Los cierres de una misma llamada se agrupan con su inicio en «Actividad de agentes». Las entradas antiguas indican cuándo falta historial. Solo «Localizar» cambia página y selección, tras comprobar la apertura y los ids vigentes.

El protocolo se negocia mediante `doc:subscribe`. Los clientes anteriores conservan la presencia ordinaria. El editor descarta duplicados, pide recuperación ante un salto y agrupa las actualizaciones para el cuadro siguiente. Al reconectar reconstruye únicamente las lecturas que siguen vigentes. El historial de cambios del documento y las tarjetas autoritativas del equipo mantienen sus propios canales. Al abrir otro documento o reiniciar el servidor empieza otra sesión.

[Prueba real de HTTP, WS y estado del editor en Node](evidence/wave5/timeline.json). El banco controla el reloj de dibujo y el resultado de imagen. Las lecturas y la escritura pasaron por los RPC reales.

| Comprobación | Base | Candidato |
|---|---:|---:|
| Cierres de lectura recibidos por WS | 25 | 25 |
| Actualizaciones de presencia antes o al liberar un único cuadro controlado | 50 | 1 |
| Lecturas completas en el historial nuevo | 0 | 25 |
| Capturas aún pendientes que se repusieron al reconectar | 0 | 1 |
| Marcas de lectura que permanecieron al terminar | 0 | 0 |
| Tiempo de la petición al cierre WS, p50 / p95 / peor, ms | 0,33 / 1,00 / 10,52 | 0,59 / 1,16 / 12,21 |

La prueba final obtuvo 55 secuencias distintas. Incluyen las 25 lecturas con inicio y fin, la búsqueda durante el corte, un commit y la captura que atravesó la reconexión. El documento recuperó la edición. Ni el texto de prueba ni la consulta aparecieron en el registro nuevo. La entrega agrupada comprueba el número de actualizaciones del store. Falta medir el p95 hasta la pintura real y la fluidez de navegación.

### Correlación del primer cambio

Con trazas activadas, el transporte identifica el lote del turno y el servidor comprueba que DocStore confirmó exactamente el objeto propuesto. El comprobante acompaña solo a la publicación original de la revisión. Un cambio superado por otro antes de publicar, un ACK sin cambios y una resincronización no se cuentan como primer frame. El evento de herramienta del proveedor puede llevar otro id. El hito de transporte `batch` usa la misma huella que el commit.

[Prueba de extremo a extremo hasta recepción](evidence/wave5/trace.json). Un CLI de prueba inició el MCP stdio real y ejecutó una inserción. El recibo y el commit compartieron referencia de envío, turno, identidad de llamada, instancia de documento y revisión. No se atribuyó un frame en Node. Las duraciones usan relojes distintos y no se restan.

La comprobación de Canvas se limita a altas directas que sigan editables y visibles bajo el puntero de prueba en el cuadro posterior al montaje de React. Un cambio exclusivo de estilo, una capa oculta, bloqueada, tapada o fuera de pantalla puede quedar sin métrica. Todavía no se acreditó esta etapa en navegador.

## S14

### Decisión de persistencia

**Se conserva el camino de producción.** Con cinco trabajadores sin otro documento pendiente, desde el último resultado hasta el retorno del último guardado, la mediana fue de 497,19 ms en la base y 498,21 ms en el experimento. La mejora mediana por pareja fue de 7,17 %. No se acreditó una reducción consistente del 20 %.

[Comparación alternada](evidence/wave5/paired-summary.json) · [Trazas comprimidas](evidence/wave5/paired.jsonl.gz). Dos calentamientos excluidos y 30 pares por escenario. El caso con otra edición incluye el cambio de nombre de ese documento. Los cuantiles de tiempo se calculan por rango más cercano. La última columna es la mediana de la reducción porcentual calculada dentro de cada pareja, con promedio de los dos valores centrales.

| Trabajadores | Otro pendiente | Base p50 / p95 / peor, ms | Experimento p50 / p95 / peor, ms | Reducción por pareja |
|---:|---|---:|---:|---:|
| 1 | No | 86,22 / 311,48 / 426,77 | 66,65 / 335,24 / 419,33 | −0,24 % |
| 1 | Sí | 112,21 / 324,91 / 345,67 | 108,96 / 397,93 / 565,94 | −12,94 % |
| 5 | No | 497,19 / 2.803,98 / 3.297,99 | 498,21 / 2.319,87 / 3.333,60 | 7,17 % |
| 5 | Sí | 1.063,06 / 2.198,20 / 3.066,79 | 505,63 / 2.065,85 / 2.072,95 | 18,28 % |

La variabilidad del almacenamiento fue alta. Con cinco trabajadores y otro pendiente la reducción entre medianas fue de 52,44 %, distinta del 18,28 % por pareja. En ese caso el checkpoint mejoró un 19,82 % por pareja. En la [serie inicial](evidence/wave5/baseline-summary.json), cinco trabajadores sin otro documento acumularon medianas de 232,15 ms de escritura propia, 0,18 ms de huellas y 286,59 ms de espera máxima por el turno de escritura. Los intervalos se solapan. El residual del guardado global fuera de la escritura propia no aísla la contención del disco. [Trazas iniciales](evidence/wave5/baseline.jsonl.gz).

El [experimento descartado](evidence/wave5/discarded-experiment.patch) reunía la entrega y el checkpoint después del guardado del documento. La revisión independiente detectó que podía publicar una entrega antes de completar el checkpoint y habilitar una dependencia demasiado pronto. No se aplicó al proyecto. Los archivos de producción de almacenamiento y del trabajador coinciden con la base.

Las cuatro inyecciones de fallo cubrieron la intención, el tramo inmediatamente anterior al commit, el guardado y el checkpoint. Se comprobó una sola aplicación, recuperación sobre copia, cero procesos relanzados y reversión cuando correspondía. No se simularon cortes físicos de energía ni fallos permanentes a mitad de una sincronización del disco. Los [controles independientes de guardado y equipos](evidence/wave5/fixtures.json) y el [banco de persistencia de 13.335 a 49.530 nodos](evidence/wave5/persistence.json) también terminaron correctamente.

## S15

El compositor distingue diseño y revisión antes del envío. El plan pendiente y cada elemento de la cola muestran su propia ruta guardada. La preferencia explícita «Revisar solo con Codex» impide el cruce en el servidor. La política heredada sigue prefiriendo la otra familia si está instalada y no se eligió `same`. Las pruebas de esta ola utilizaron únicamente dobles de proveedores. No se modificaron preferencias del usuario ni la política global del producto.

Los perfiles API se fijan mediante el id y una huella del tipo, la URL y el modelo, sin la clave. Una edición posterior no puede redirigir la revisión o el historial automáticamente. Las conversaciones sin una huella compatible empiezan una sesión de proveedor nueva al realizar un envío normal. El historial local anterior se conserva. Un plan antiguo sin destino verificable requiere nueva planificación. Los mensajes antiguos sin destino confirmado se pueden quitar y recuperar en el compositor para revisarlos.

[Matriz de 24 combinaciones](evidence/wave5/route.json). Se cruzaron cuatro combinaciones de CLI disponibles, tres preferencias y revisión activa o desactivada. Las pruebas adicionales cubren API sin clave, cambio de destino, reanudación, plan, grupo, solo lectura y presentación. El p95 por cálculo puro fue de 0,000112 ms en 30 lotes de 1.000 operaciones. No se añadió una consulta de red para resolver la ruta. Esta cifra excluye React y pintura. Sigue pendiente verificar en pantalla el objetivo de 100 ms, los nombres accesibles y el panel estrecho.

## Verificación integrada

Apple M5, macOS 27.0.1 arm64, Node 24.22.2. El primer pase general encontró dos dobles de apagado que devolvían el id de un perfil inexistente. Se corrigieron esos fixtures sin debilitar la validación. Tras los ajustes de revisión se repitió la suite con el patrón y precargador de `npm test`, con cuatro procesos. **6.148 aprobadas, 59 omitidas, cero fallos** en 159,8 s. Typecheck y build web pasaron. ESLint registró cero errores y las cuatro advertencias previas en las rutas de la ola. Vite conservó su aviso sobre la importación del catálogo de Google Fonts.

Hubo revisiones independientes de OpenAI de presencia, persistencia, rutas de revisión y de los ajustes de integración. La web, el proxy y el servidor respondieron HTTP 200. Se bloqueó la ejecución de aplicaciones gráficas. No se abrió Chrome ni Electron y no se inició la sexta ola.
