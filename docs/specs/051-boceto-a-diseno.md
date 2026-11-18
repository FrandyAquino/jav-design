# Del boceto al diseño

Herramientas IA abre una superficie diferida para dibujar con puntero o adjuntar/pegar una captura. El dibujo se convierte en un adjunto PNG mediante el circuito de adjuntos existente. Un encargo explícito a Codex incluye la imagen real, destino fijado y el brief de la persona. Produce capas nativas editables mediante jav_batch_design; no presenta una imagen aplanada como conversión terminada.

Se muestra el hilo real y sus errores; no se simula éxito ni se ejecuta automáticamente al abrir un documento. Un cambio de documento/página durante preparación invalida el envío. Se conserva la fuente para reintentar. No se añaden proveedores ni secretos nuevos.

Verificación: dibujo/paste/upload, adjunto efectivo, error/cancelación, cambio de documento y un encargo real OpenAI con nodos editables. Las pruebas simuladas se registran separadas de proveedor real.
