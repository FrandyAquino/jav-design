# Plugins locales con permisos explícitos

Un plugin es un archivo JSON con `id`, `name`, `apiVersion: 1`, `permissions` y `source` (cuerpo de una función JavaScript async). El editor permite instalar, inspeccionar nombre/huella/permisos, ejecutar y eliminar. Instalar no ejecuta. Cada ejecución aprueba la huella exacta del paquete y un subconjunto de permisos; la aprobación no persiste.

La API `jav` expone `apiVersion`, `document` (solo con `document:read`) y `permissions`. La función devuelve `{message?, ops?}`; `design:write` permite proponer operaciones del batch existente. Sin ese permiso no se admite ninguna operación. No hay módulos, llamadas al servidor, agentes, sistema de archivos ni acceso a red. El documento visible al plugin excluye comentarios, fuentes binarias, código y conexiones de repositorio, notas y metadata de marca.

El servidor ejecuta el cuerpo en Chrome separado, perfil temporal, CDP por pipe, iframe de origen opaco y CSP cerrado, sin descargas, ventanas, navegación ni red. La función no se evalúa en Node. Arranque y ejecución tienen plazo y cancelación; el proceso y perfil se liberan siempre. Los errores del plugin no se devuelven como stack interno.

El documento/revisión se fijan antes de ejecutar. La salida JSON se acota y valida; las operaciones se aplican una sola vez por el batch con guarda de revisión bajo su candado. Cambiar documento, instalar/eliminar el paquete o cancelar invalida la ejecución. Se rechazan propiedades de código, conexiones, comentarios y metadata privada en operaciones. La firma es del editor y conserva permisos, validación y deshacer existentes. Una ejecución a la vez por servidor.

Paquetes privados locales: directorio 0700, archivos 0600, nombres derivados de ids validados, lecturas sin symlinks y escritura atómica. Máximo 32 plugins, fuente 128 KiB, paquete 192 KiB, entrada/salida 2 MiB, 200 operaciones, arranque 20 s y ejecución 5 s. La UI usa WS del editor, no una ruta pública; la instalación y el consentimiento son acciones humanas.

Pruebas: parser/permisos, supresión de datos privados, límites, instalación/reinicio/archivo hostil; runtime real de lectura/escritura, red/Node/parent/timeout; RPC revision conflict/cancel/read-only/no replay. No se certifican plataformas no ejecutadas.
