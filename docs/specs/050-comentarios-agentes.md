# Comentarios para personas y agentes

Los comentarios son conversaciones persistentes independientes de las anotaciones dev. Se anclan a una capa concreta o a un punto de una página. Conservan identidad, mensajes con autor, estado abierto/resuelto y revisión. Al mover una capa, su ancla la sigue; al borrarla, el comentario queda huérfano identificable, sin reasignarse a otra capa. No se incluyen en exportaciones visuales ni se copian como contenido de diseño.

Una interfaz diferida permite crear, responder, resolver, reabrir y enviar al agente un comentario. El agente dispone de lectura y mutación MCP, con autor derivado de la firma, validación acotada, permisos, zona y solo lectura. Respuestas/estado se comprueban contra la revisión esperada bajo el candado; un conflicto conserva el borrador. El historial/deshacer y la sincronización deben conservar los comentarios.

Verificación: persistencia/reapertura, edición concurrente, firmas, permisos, anclas huérfanas, no filtración a exportación, UI de ciclo completo y MCP. Los cambios no afectan devAnnotation/devReady de Sprint 11.
