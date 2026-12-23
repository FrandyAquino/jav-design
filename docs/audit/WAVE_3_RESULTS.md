# Tercera ola · 22 de diciembre de 2026

S07, S08 y S09 están integradas en el árbol local de `main` sobre `9ef0963351351f56c426b7a47a61da66b2044d74` y los cambios locales de las dos olas anteriores. Las tres quedan **IN_REVIEW**. No se publicaron ramas ni se modificaron dependencias. El trabajo de S07 y S08 partió de copias independientes de T3 y el integrador adaptó sus consumidores, las pruebas y los contratos compartidos. S09 se hizo en el árbol de integración.

Los ensayos en macOS 27.0.1, Apple M5 arm64 y Node 24.22.2 usaron carpetas temporales con el lanzamiento de aplicaciones gráficas bloqueado. No hubo llamadas de la aplicación a proveedores de IA. La web de desarrollo, su proxy y la ruta de salud del servidor respondieron HTTP 200. [Recetas reproducibles](benchmarks/README.md) · [Resultados y huellas](evidence/wave3/checks.json) · [Control de sesiones](SESSION_TRACKER.md).

## S07

**Dos procesos del mismo nombre conservan su propia marca.** En cada versión, dos procesos MCP stdio hicieron lecturas simultáneas de dos frames. Tras dos pares de calentamiento se comprobaron 30 pares. El servidor, el transporte WS, el receptor del editor, Zustand y la proyección de los frames fueron los reales. En la base entraron los 64 eventos pero el último sustituyó al otro. En el candidato ambos frames se conservaron en cada par. Los controles con etiquetas diferentes conservaron dos en ambas versiones. Desactivar la extensión recuperó el comportamiento antiguo.

| Condición | Marcas base → candidato | Mediana en ms | p95 en ms | Máximo en ms |
|---|---:|---:|---:|---:|
| Ambos «Jav Agent» | 1 → 2 | 0,96 → 0,94 | 1,92 → 2,37 | 4,08 → 3,91 |
| Nombres diferentes | 2 → 2 | 1,00 → 1,25 | 2,47 → 2,67 | 3,02 → 3,43 |
| Emisión antigua | 1 → 1 | 0,72 → 0,92 | 1,56 → 1,91 | 1,86 → 2,05 |

[60 muestras por condición y versión](evidence/wave3/mcp.json). El reloj va de la llamada del cliente a la actualización del store en el mismo proceso de prueba. Hay una corrida por condición, con carga local variable. No se infiere una mejora de velocidad ni se acredita el p95 de recepción a pintura inferior a 100 ms.

El UUID externo se usa solo para presencia. Las claves de las firmas antiguas se conservan en otro espacio de nombres. Hasta 64 identidades ordinarias pueden renovar su actividad. Las nuevas esperan cupo. Las lecturas de frames caducan a los 8 s y las demás acciones a los 15 s. La revisión independiente detectó que el desmontaje en cada renovación podía ocultar otras marcas. Ahora se materializa el conjunto de frames en lote y se conserva la geometría mientras se actualiza. Se corrigieron también los homónimos modernos y antiguos en ambos órdenes, las claves de cursores y el seguimiento tras una caducidad.

**Límites.** Un MCP ya iniciado necesita reiniciar ese proceso para emitir el UUID. Dos clientes antiguos con la misma firma siguen siendo indistinguibles. La marca todavía se produce después del RPC. El inicio y fin de escaneos, el resultado de búsquedas y la visualización de propuestas de equipos tienen incidencias separadas. Quedan por comprobar en pantalla el solapamiento, la cámara y la continuidad de las marcas.

## S08

**La revisión distingue entrega y aprobación.** La tarjeta de React se renderizó en Node en modo producción con cinco tareas sin operaciones. La base mostró «Revisando · 0/5 tareas · ronda 1». El candidato indicó cinco entregadas y cero aprobadas. Tras la aprobación conjunta mostró cero entregadas y cinco aprobadas. En ambos casos se comprobó el HTML en 30 muestras por fase tras tres calentamientos. El p95 del render estático del candidato fue de 0,236 ms en revisión y 0,081 ms al completar. [Resultados SSR](evidence/wave3/team.json). Quedan pendientes el tiempo al DOM, ancho estrecho, foco y lector de pantalla.

Se cuentan también las tareas en curso, bloqueadas, pendientes, en espera, fallidas y en pausa. La región de estado anuncia la fase y la ronda. La revisión independiente mostró que el servidor retiene el reparto anterior si la siguiente planificación falla. El integrador añadió el campo opcional `planRound` al contrato y al esquema de restauración, asignado al instalar el reparto. Una corrección ya no hereda el resumen de aprobación. La prueba del runtime conserva las tareas de la ronda 1 tras una corrección sin plan válido. Las pruebas de captura de interfaz se actualizaron para usar una entrega intermedia y una aprobación colectiva, sin ejecutarlas.

**Compatibilidad.** Los archivos antiguos se leen sin exigir la ronda del plan. Una reversión de la UI debe conservar el lector del campo opcional porque un binario anterior con el esquema estricto podría aislar registros nuevos.

## S09

**Una selección estable puede reutilizar su PNG.** Solo se guarda una entrada rápida de hasta 5 MiB durante diez segundos. Se comprueban snapshot, mundo, documento, página, selección ordenada, región, escala, fondo, fuentes, CSS y cambios de la escena. Los recursos volátiles y la vía de reserva quedan fuera. Una selección que cambia durante el envío cancela la preparación o la subida y conserva el borrador. La misma regla se aplica a un cambio de revisión, incluso si otra persona editó una zona distinta. Esta decisión conservadora puede interrumpir envíos en documentos muy activos. El menú permite mantener el contexto estructural sin captura automática.

[30 pares funcionales por versión](evidence/wave3/capture.json) con cinco raíces y escalas alternas 1× y 2×. Cada par cambió de revisión y repitió la selección una vez. Se usaron el flujo real de adjuntos, el montaje temporal y los diagnósticos con DOM, raster, codificación y red simulados. La base solicitó 60 rasterizaciones y el candidato 30. Ambos iniciaron 60 subidas. Cada carga llevó el identificador esperado de revisión y escala. **Este resultado mide llamadas evitadas. No determina cuántos milisegundos se ahorran ni verifica píxeles.**

La revisión independiente permitió corregir la invalidación provocada por el atributo temporal de culling, interrumpir el trabajo si cambian los parches o la edición de texto entre clones y mostrar el motivo al recuperar un borrador. Se aprovecha el CSS ya procesado por el rasterizador y se mide la preparación de la caché. Las pruebas incluyen cambios de fuente, TTL, hojas opacas, límite de tamaño, abortos, ausencia de subidas tardías, recuperación de texto, skill y adjuntos y limpieza de observadores. Una ejecución repetida detectó que Node conservaba un listener de scroll al retirarlo con un booleano. Con la opción explícita de captura se verificaron cero listeners restantes y se repitieron los 30 pares sin avisos.

**Límites.** Las pausas cooperativas no interrumpen una operación nativa de clonado o serialización ya iniciada. Quedan pendientes 30 pares reales, comparación de texto y PNG a dos escalas, latencia de codificación y reserva, mediana fría menor de 350 ms o mejora de al menos 25 %, repetición válida menor de 100 ms y feedback p95 menor de 100 ms. Los tiempos históricos de la auditoría no se usaron como medidas del candidato.

## Verificación integrada

- Suite de Node con el mismo precargador y patrón de archivos que `npm test`, limitada a cuatro procesos concurrentes. De 6162 pruebas pasaron 6103, se omitieron 59 y fallaron cero. Duración de 176,7 s.
- Tras el ajuste final de retirada del listener y su aserción, pasaron 59 de 59 pruebas de arquitectura, adjuntos, contexto, recuperación, capturas y diagnóstico. Se repitieron typecheck, build web y ESLint sobre los 35 archivos TypeScript de la ola. Cero errores y las mismas 16 advertencias de lint de la base. Vite avisó que el catálogo de Google Fonts también se importa estáticamente. `git diff --check` pasó.
- Dos revisores independientes de OpenAI examinaron los cambios de presencia y progreso, y los de captura. El integrador corrigió los hallazgos. Las [huellas](evidence/wave3/checks.json) identifican los dos archivos ajustados tras la suite general.
- No se ejecutaron pruebas de navegador, escritorio ni proveedor real. No se inició la cuarta ola.
