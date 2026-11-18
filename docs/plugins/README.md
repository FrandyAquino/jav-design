# API de plugins Jav v1

Abre **Plugins**, instala un archivo JSON y selecciona los permisos para cada ejecución. Instalar no ejecuta el código. Si cambias el archivo, elimina su versión instalada y vuelve a instalarlo; la huella SHA-256 nueva exige consentimiento nuevo.

[Ejemplo: contador de capas](count-layers.json) funciona sin permiso de escritura. Para modificar un diseño devuelve `ops` con las operaciones del batch de Jav (`insert`, `update`, `delete`, `move`, `duplicate`, operaciones de páginas, etc.). Cada salida se valida en el servidor y se aplica como un lote deshacible. Un error descarta todo el lote.

```json
{
  "id": "insert-square",
  "name": "Insertar cuadrado",
  "apiVersion": 1,
  "permissions": ["design:write"],
  "source": "return {message: 'Cuadrado creado', ops: [{op: 'insert', node: {type: 'rect', name: 'Cuadrado', width: 120, height: 120, fill: '#6366f1'}}]};"
}
```

`source` es el cuerpo de una función JavaScript `async function(jav)`. No admite imports. `jav.apiVersion` vale `1`; `jav.permissions` contiene los permisos concedidos para esa ejecución. `jav.document` existe únicamente si la persona concedió `document:read`; es una copia JSON del diseño sin comentarios, fuentes binarias, notas del presentador, código, conexiones de repositorio, metadata de librerías ni guía de marca. No se modifica el documento escribiendo en esta copia.

Devuelve un objeto `{message?: string, ops?: Op[]}`. `message` admite 2.000 caracteres; `ops`, 200 operaciones como máximo y requiere `design:write`. No se pueden modificar propiedades privadas o código ejecutable. Las imágenes nuevas deben ser locales incorporadas; no se permiten URLs remotas. Usa ids de las capas del documento leído, o aliases del batch, para apuntar a elementos existentes. No hay acceso a selección, agentes, variables de entorno, claves, archivos ni API de Jav.

El runtime es un proceso Chrome desechable sin red ni acceso al editor. Dispone de 5 segundos de ejecución tras arrancar, una entrada/salida de 2 MiB y fuente de 128 KiB. La instalación admite hasta 32 paquetes de 192 KiB cada uno. Un documento demasiado grande no se envía parcialmente. Cambios concurrentes del documento invalidan el resultado antes de escribir; vuelve a ejecutar tras revisar el diseño. Cancelar libera el proceso y no reproduce automáticamente una petición cuyo resultado se desconozca.

Las analíticas y los permisos del editor no se comparten con el plugin. El paquete y su instalación son locales a la instancia de Jav. Las pruebas de aislamiento no equivalen a certificar navegadores o sistemas no ejecutados.
