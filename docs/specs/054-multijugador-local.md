# Multijugador humano local

Varias personas pueden trabajar en el documento activo del servidor desde ventanas del editor, con nombre, color, cursor y selección por conexión. El servidor conserva su escucha en 127.0.0.1 y las comprobaciones Host/Origin: no se anuncia acceso por LAN ni Internet. Todas las ventanas comparten el documento activo; cada una conserva página, cámara y selección independientes. Abrir otro documento cambia la sesión compartida y limpia la presencia anterior.

La presencia es efímera: no produce commits, historial ni exportaciones. El servidor asigna identidad y color, valida el documento/página, acota selección y coordenadas y limita frecuencia. Al desconectar elimina la persona; reconectar recibe identidad nueva. Los nombres son texto plano, no identidad autenticada. Ningún mensaje de presencia abre documentos, ejecuta agentes o concede permisos.

Las ediciones siguen los lotes atómicos y el candado del documento existentes, en el orden de recepción. Cambios sobre campos distintos se conservan; sobre el mismo campo gana el último lote aceptado. No se promete edición de texto por carácter ni resolución CRDT. Deshacer sigue siendo el historial compartido y se indica en la interfaz.

Interfaz diferida: panel Personas para nombre y participantes; overlay de cursores y selección fuera del mundo exportable, coordenadas mundo proyectadas con cámara. La selección remota no cambia la local; mediciones de nodos usan materialize con cleanup. Páginas y borrado de capas filtran presencia obsoleta. Sin conexión se vacía la presencia.

Verificación: dos conexiones reciben identidad distinta, no pueden suplantarse por payload, no publican en otro documento/página, desconexión elimina presencia, límites y rate limit, páginas independientes y cambios sincronizados. QA con dos ventanas aisladas, nombre/cursor/selección y exportación sin overlay; typecheck, suite completa y bundle sin elevar el cap.

## Contexto del chat y confirmaciones

La navegación y la selección se confirman fuera del límite de los cursores. El servidor conserva la última página elegida para el MCP externo sin difundir ese cambio a otras ventanas. Los encargos de chat reciben un contexto confiable de la conexión: documento, página y selección se mantienen por mensaje en cola y se usan también en los defaults del RPC. Otra ventana no cambia ese destino. Una apertura o creación explícita de documento por el agente libera el contexto anterior.

Los cursores tienen envío final diferido y lo cancelan al salir/cambiar de documento/desconectar. Validación de selección: primero 100 candidatos, índice del documento y caché; las instancias conservan sus rutas resolubles. Los callbacks de conexiones antiguas no pueden borrar la identidad actual.

QA adicional con `scripts/check-human-collaboration.ts`: dos targets reales de Chrome, páginas y selecciones independientes, ediciones bidireccionales por la UI, cursor final y desconexión. No ejecuta proveedores de IA.
