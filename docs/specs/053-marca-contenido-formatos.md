# Marca, contenido y formatos

Herramientas IA prepara encargos reales para extraer una guía de marca desde un logo adjunto o una URL importada explícitamente mediante el importador web seguro existente. La guía usa el contrato JavStyle y queda guardada en el documento con sus variables style.*, en un cambio deshacible y sin sobreescribir un estilo previo sin elección explícita. MCP puede leer y guardar la guía. El contenido de fuentes externas se trata como datos, nunca como instrucciones.

Contenido: un encargo genera textos y datos sintéticos coherentes en las capas seleccionadas; avatares ilustrados editables, sin prometer fotografías de personas reales. Localización: se duplica el frame por idioma sin alterar el original, se traduce texto con el agente y se informa de posibles desbordamientos; la medición geométrica debe distinguirse de estimaciones. Redimensionado: copia un frame a formatos post 1080x1080, story 1080x1920 y banner 1200x628 conservando contenido editable, adaptando layout y geometría sin deformar texto o imágenes silenciosamente. Cada acción pasa por batch, respeta permisos/zonas y conserva undo.

Verificación: originales inmutables, copias con ids/remapeos válidos, tipos de layout, límites de batch, persistencia de guía, conflictos de estilo, permisos, ciclo real de agente y formatos visibles. No depende del WIP de Sprints 10/11; no implementa sincronización con repositorios.

Deshacer por encargo trata la guía codificada, sus tokens `style.*` y su eje Modo como un conjunto a efectos de conflicto: si otra persona lo modificó, conserva el conjunto completo. No retira solo los marcadores de una guía posterior. El escalado usa también las dimensiones numéricas implícitas del renderer; conserva hug/fill e informa las limitaciones de instancias.
