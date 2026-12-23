# Cuarta ola · 22 de diciembre de 2026

S10, S11 y S12 se integraron en el árbol local de `main` sobre `9ef0963351351f56c426b7a47a61da66b2044d74` y los cambios locales de las olas 1–3. Las sesiones compartieron esa base sin commit, con archivos asignados por área y un integrador para los contratos comunes. Se validaron copias desechables con los mismos 38 archivos de código, pruebas y herramientas. Sin cambios en dependencias, publicación ni invocaciones a modelos desde la aplicación.

La presencia de lectura se comunica antes de la respuesta y se cierra por llamada. Las asignaciones del equipo se distinguen de lo que cada trabajador lee o confirma. El contexto alternativo queda **desactivado por defecto**. La [tabla de control](SESSION_TRACKER.md) mantiene las tres sesiones en revisión.

## S10

**El aviso llega durante la captura.** Un servidor local real recibió RPC por HTTP. Dos clientes WS comprobaron el protocolo nuevo y la compatibilidad con el anterior. El cliente que actuó como editor retuvo cada respuesta de imagen 35 ms para separar el inicio de la finalización. Se excluyeron dos calentamientos y se midieron 30 solicitudes por versión desde la llamada HTTP hasta la primera señal WS en un único reloj.

| Primera señal | p50 | p95 | Máximo |
|---|---:|---:|---:|
| Base, tras recibir el resultado | 39,30 ms | 40,76 ms | 42,40 ms |
| Candidato, al iniciar | 0,65 ms | 2,15 ms | 5,39 ms |

[Eventos, identificadores y tiempos](evidence/wave4/scans.json). En 30/30 casos el inicio llegó antes o junto a la petición al puente y hubo un único cierre con el mismo id. El p95 local cumple el presupuesto de 70 ms en este escenario. La espera controlada explica la mayor parte de la diferencia. La prueba no mide rasterización, GPU ni pintura de la marca.

- La búsqueda de «Tarjeta» devolvió cinco resultados en ambas versiones. En la base había cero destinos y ahora hay cinco. La búsqueda vacía no marcó ningún frame. Leer sin ids devolvió 14 raíces y señaló 12, el máximo admitido. También se comprobaron lecturas de 1, 5 y 12 destinos.
- El error de captura y la cancelación HTTP pasaron de no emitir señal a emitir inicio y un final diferenciado sin geometría residual. Un cliente MCP stdio real canceló una captura sin cerrar su proceso y se observó tanto la cancelación del puente como el cierre de esa llamada.
- Un cliente anterior recibió 38 lecturas correctas sin eventos extendidos. La prueba de dos procesos llamados «Jav Agent» conservó ambas marcas durante 30 pares, contando solo los cierres. Se probaron también cambios de documento, subárboles ocultos, instancias, páginas diferentes, cupo, solapamiento, expiración y rechazo antes de anunciar.
- El RPC inicia la observación mediante un símbolo interno tras resolver la petición. La presencia usa el índice del snapshot y hasta 40 ids y 12 destinos con página. Se expande cada instancia como máximo una vez por proyección. Los clientes que piden `scans: 1` solo animan la fase activa. El resultado se conserva estático 1,5 s. El plazo de rescate es 125 s para cubrir el límite del puente de 120 s. El servidor y el editor acotan el estado. La presencia es efímera y las lecturas anteriores a una reconexión no se reproducen.

## S11

**Los cinco trabajadores tienen cinco ámbitos distintos.** La [prueba con barrera](evidence/wave4/teams.json) detuvo la respuesta de cada trabajador de prueba hasta que los cinco estuvieron ejecutándose. El runtime, la validación, el almacenamiento y la proyección de marcas fueron reales. El proveedor devolvió resultados sintéticos. En la base se observó cinco veces el padre `f` con cinco indicadores de lectura sin ninguna herramienta en curso. En el candidato aparecieron `a`, `b`, `c`, `d` y `e` sin esos escaneos. Los cinco cambios confirmados coincidieron con las cinco revisiones de DocStore. El escenario se repitió con el contexto optativo.

El [ensayo original sin barrera](evidence/wave4/teams-original.json) tuvo un máximo de tres trabajadores simultáneos en la ejecución de cinco tareas. Los dos encargos válidos terminaron y el caso de coordinación inválida quedó bloqueado y recuperable. El solapamiento depende de cuánto dure cada tarea. La barrera demuestra capacidad local para cinco, sin prometerla en encargos reales.

Con 30 repeticiones del mismo evento, el p95 de deserialización y proyección pasó de 0,0105 a 0,0255 ms. Se excluyen transporte, medición de cajas y pintura. El objetivo de menos de 100 ms hasta la marca visible sigue pendiente.

- La presencia distingue asignación, espera, lectura real y cambio confirmado. El padre sigue siendo el destino de seguridad. La lectura de equipo se atribuye al turno vigente mediante una referencia efímera del MCP, separada de los permisos. Las lecturas visibles no acreditan la entrega. Una propuesta o un lote sin cambio efectivo tampoco acreditan un commit.
- El botón de seguimiento de la tarjeta se asocia al participante. Sigue asignaciones y cambios confirmados, incluso si una lectura materializa otra raíz. La intervención manual, Escape, el cambio de página, generación o documento, la desconexión y el fin del equipo interrumpen el seguimiento. La prueba cubre reasignación y una animación tardía tras el control manual.
- La revisión independiente motivó fijar la raíz hasta medirla, conservar la geometría entre actualizaciones y usar el color del lector real si comparte un frame. Queda por verificar en pantalla la posición de los controles, las etiquetas, el foco y la fluidez de la cámara.

## S12

**El nuevo resumen conserva geometría a cambio de más contexto en documentos grandes.** Con `JAV_TEAM_CONTEXT=scope`, los trabajadores reciben la revisión, las raíces asignadas, ancestros, referencias, variables por modo, dependencias, decisiones y avisos de omisión. El índice se comparte por snapshot. El coordinador y el revisor conservan sus instrucciones. El límite de 48.000 caracteres se aplica al JSON de `DATOS`. No cubre las instrucciones, la tarea ni el texto de reintento.

[30 pares alternados por tamaño, cinco calentamientos](evidence/wave4/context.json). Bytes y tiempos de construcción para el conjunto de cinco prompts. La última columna cuenta lecturas de un algoritmo de prueba que relee la tarjeta y solicita cada ancestro sin geometría.

| Nodos | Bytes de prompts base → optativo | Mediana de construcción base → optativo | Lecturas simuladas |
|---:|---:|---:|---:|
| 69 | 77.049 → 23.899 | 0,171 → 0,266 ms | 5 → 5 |
| 205 | 152.591 → 25.552 | 0,351 → 0,265 ms | 5 → 5 |
| 681 | 16.258 → 31.228 | 0,997 → 0,383 ms | 20 → 5 |
| 1.905 | 16.260 → 45.821 | 2,635 → 0,657 ms | 20 → 5 |

El constructor anterior reducía los ejemplos grandes sin tareas a 291 caracteres y omitía las dimensiones. El modo optativo conservó los ancestros de las tarjetas y las mismas verificaciones obligatorias de diseño. Se probaron entradas hostiles, textos largos, variables heredadas, ejes llamados `data` y `src`, referencias, reintentos y dependencias transitivas. Los bytes no equivalen a tokens. Estas lecturas simuladas no predicen las decisiones de un diseñador real. Antes de activar por defecto, comparar calidad de diseño, llamadas, coste, fiabilidad y latencia de extremo a extremo con autorización para usar modelos.

## Verificación y reversión

[Resultados y huellas](evidence/wave4/checks.json) · [Cómo repetir](benchmarks/README.md). Apple M5 arm64, macOS 27.0.1 y Node 24.22.2. Se completaron typecheck, build web y la suite con el precargador y el patrón de `npm test`, limitando a cuatro procesos. Pasaron 6.118 de 6.177 pruebas, se omitieron 59 y fallaron cero. Las 157 pruebas focalizadas también pasaron. ESLint conservó las 19 advertencias de la base, sin errores. Vite avisó sobre la importación estática y dinámica del catálogo de Google Fonts. Dos revisores OpenAI independientes examinaron los cambios. El integrador aplicó las correcciones y verificó el árbol resultante.

La web de desarrollo, el proxy y el servidor respondieron HTTP 200. No se abrió Chrome ni Electron. Los controles visuales de escaneo y de la tarjeta se adaptaron sin ejecutarlos. No se acreditan píxeles, lector de pantalla ni rendimiento de un proveedor real. No se inició la siguiente ola.

Para volver al comportamiento anterior se puede omitir la capacidad de escaneo en la suscripción, dejar de proyectar el detalle de equipo y retirar `JAV_TEAM_CONTEXT`. Conservar la lectura del estado `working` y del campo `planRound` al revertir para poder restaurar registros de equipos escritos con estas versiones.
