# Dibujo libre y texto en trayecto

Lápiz y pincel crean paths nativos mediante un gesto continuo; lápiz es línea fina y pincel trazo grueso redondeado. La vista provisional no escribe operaciones. Soltar solicita un insert atómico; el trazo permanece hasta la confirmación. Ante error se conserva con reintento explícito e id estable para no duplicarlo. Escape/cancelar descarta solo el gesto activo; cambios ajenos del documento no lo borran. Cambiar herramienta, documento o página cancela el gesto y preserva cualquier guardado pendiente. Geometría editable por las herramientas vectoriales existentes; MCP usa paths nativos.

Texto en trayecto se configura en un path con texto, tamaño, familia, color y desplazamiento. Se conserva el trayecto editable y se renderiza SVG textPath compartiendo geometría con export HTML/React y capturas. Sin referencias externas. PPTX conserva el resultado mediante rasterización del subárbol con aviso existente.

Verificación: geometría del gesto, cancelación/undo, guardado y exportación del texto curvo; capturas aisladas.
