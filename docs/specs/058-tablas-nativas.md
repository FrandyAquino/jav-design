# Tablas nativas

Un nodo `table` almacena `table.columns` (ancho relativo por columna), `table.rows` (matriz rectangular de texto) y `table.header` (primera fila destacada). El inspector permite editar celdas, añadir/quitar filas y columnas y cambiar anchos. La creación y cada guardado son un batch deshacible; el guardado compara el contenido original bajo el candado. MCP usa insert/update/get_nodes existentes.

La caja y los estilos puros se comparten entre renderer y exportadores; el contenido usa table/colgroup/filas/celdas nativos y porcentajes para conservar los anchos relativos al redimensionar. Las celdas no son capas independientes del documento. Texto escapado, hasta 100 filas y 30 columnas, 2000 caracteres por celda. Se rechazan matrices irregulares. Sin fórmulas ni ejecución de contenido.

Verificación: persistencia, edición atómica, conflicto concurrente, export HTML/React, UI de filas/columnas y undo.
