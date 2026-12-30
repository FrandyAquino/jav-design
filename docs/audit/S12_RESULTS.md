# S12 · Contexto de los trabajadores del equipo

**BLOCKED para la comparación con OpenAI.** 29 de diciembre de 2026. El gasto acumulado de S12 es US$0 de US$2. La tarjeta privada caducó sin recibir una clave de API de texto. No se llamó a ningún proveedor ni se modificó el comportamiento del editor. `JAV_TEAM_CONTEXT=scope` permanece optativo.

## Qué se verificó

El [banco de cinco trabajadores](evidence/s12/context.json) compara 30 pares por tamaño tras cinco calentamientos. La mediana corresponde al tiempo de construcción de los cinco prompts en Node 24.22.2. Las lecturas son las de una política simulada que consulta cada tarjeta y los ancestros sin geometría.

| Nodos | Bytes base → ámbito | Lecturas base → ámbito | Mediana base → ámbito |
|---:|---:|---:|---:|
| 69 | 77.049 → 23.899 | 5 → 5 | 0,156 → 0,271 ms |
| 205 | 152.591 → 25.552 | 5 → 5 | 0,340 → 0,269 ms |
| 681 | 16.258 → 31.228 | 20 → 5 | 1,003 → 0,388 ms |
| 1.905 | 16.260 → 45.821 | 20 → 5 | 2,941 → 0,739 ms |

Al superar el límite del árbol completo, la base omite las dimensiones. El resumen por tarea conserva más información y también puede enviar más bytes. La diferencia de lecturas no permite deducir el coste total de una entrega.

## Preparación de los 20 pares

En el ensayo original, 16 de 20 respuestas esperadas exigían al menos un valor fuera de la escala del diseñador. La versión `spacing-scale-v2` solicita el espacio de la fila padre y el siguiente valor de la escala como relleno. Alterna qué modo se ejecuta primero dentro de cada tamaño. Ambas modalidades reciben la misma tarea por par. La [comprobación sin proveedor](evidence/s12/dry.json) verificó que el espacio requerido aparece en 20 de 20 contextos por tarea y en 10 de 20 de la base. El bloque de datos más largo midió 6.536 y 29.094 caracteres, respectivamente, por debajo del máximo de 48.000.

Las ocho pruebas de prompts pasaron, incluidas las de dependencias, variables heredadas, conflictos, textos largos y datos hostiles. El [control sin red](evidence/s12/checks.json) verificó el camino de lectura y propuesta, el presupuesto y las respuestas incompletas, inválidas, vacías, múltiples o con HTTP 429. La ejecución se detuvo antes de una séptima solicitud simulada de consumo máximo de entrada. Se comprobó que otro nombre de salida no permite repetir el gasto en el mismo directorio de usuario.

## Qué falta

El [banco](benchmarks/final/README.md#s12-y-coste) utiliza `gpt-5.4-mini-2026-03-17` con la API Responses y tareas sintéticas. Las [tarifas estándar](https://developers.openai.com/api/docs/models/gpt-5.4-mini) consultadas fueron US$0,75 por millón de tokens de entrada, US$0,075 en caché y US$4,50 de salida. Revalidarlas antes de usar la clave temporal.

Con acceso a la API, comparar por par las operaciones válidas, el destino correcto, la coincidencia con el criterio de espaciado, las lecturas, los tokens, el coste y el tiempo hasta la propuesta. Una prueba de espaciado no acredita la calidad visual de pantallas completas. Mantener el modo optativo hasta evaluar también entregas representativas. La comparación local no abrió Chrome ni Electron.
