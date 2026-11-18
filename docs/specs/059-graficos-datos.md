# Gráficos enlazados a datos

Un frame conserva `chart` con fuente CSV/JSON embebida, columna de etiquetas, columnas numéricas y tipo barras/líneas. El inspector carga archivo o texto, selecciona columnas y guarda la configuración. Cambiar datos regenera la vista desde la fuente; no depende de una ruta local ni red. CSV admite comillas, comas y saltos dentro de campos; JSON admite una lista de registros con claves homogéneas. Errores conservan el borrador.

La proyección usa geometría de charts Arc y colores resueltos sin exigir importar un kit completo. Un SVG adaptable al contenedor conserva todas las marcas en un path por serie; no crea miles de capas para los datos. No admite hijos propios ni código ejecutable, tampoco mediante overrides que oculten hijos del componente. Datos firmados por batch, comparación del borrador original, undo y guardas existentes. MCP configura `chart` por batch y lo lee por get_nodes, con dataRead paginado y huella estable para fuentes grandes. Las cargas tardías se descartan si el borrador cambió. Hasta 500 registros, 30 columnas y 1 MiB de texto. Series numéricas finitas; valores negativos y cero conservados. Sin scripts ni fórmulas.

Verificación: parsers, escala positiva/negativa/cero, cambio de fuente, exportación y UI real.
