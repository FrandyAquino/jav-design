# Tokens del repositorio · Sprint 11.3

El intercambio es explícito. El editor importa un archivo o texto, muestra nombres nuevos y reemplazos, exige aceptar los reemplazos y aplica variables y ejes en un solo lote confirmado. Si las variables o los ejes cambian después de revisar, el servidor rechaza el lote bajo su candado. Cambiar de documento invalida el borrador y las lecturas pendientes. Exportar descarga el archivo; no ejecuta ni vigila el repositorio.

## Formatos

- `css`: custom properties en `:root`, `@theme` o `@theme inline`, y `.dark` como segundo modo de Apariencia. La salida propia conserva nombres, tipos, descripciones y ejes en un comentario codificado; los valores salen de las declaraciones CSS, por lo que las ediciones externas no quedan ocultas por ese comentario. Modos propios usan `[data-jav-<eje>="<modo>"]`. Los nombres que colisionan al convertir puntos en guiones reciben un sufijo y conservan su identidad en el comentario.
- `style-dictionary`: jerarquía de grupos con `type`, `value`, `description` y alias `{grupo.token}`.
- `w3c`: jerarquía DTCG con `$type`, `$value`, `$description`, tipos heredados por grupo y alias `{grupo.token}`. Los colores son objetos `colorSpace/components/alpha`, no cadenas CSS. Admite los espacios RGB y XYZ listados por el adaptador; la exportación admite hexadecimal, RGB numérico y `color()`. Otros colores o tipos no representables producen error explícito.

JSON conserva ejes y valores de modos en `$extensions.org.jav-design`; no inventa semántica de modos estándar donde el formato de tokens no la tiene. Los tipos representables de Jav son color, número y texto. No se evalúan expresiones CSS/JavaScript ni se cargan imports. Entradas limitadas a 1 MiB, 4096 tokens, árbol JSON de 32 niveles y 16384 objetos. Alias cíclicos y de tipos incompatibles se rechazan. Un alias parcial hacia una variable existente se valida al preparar el lote contra el documento destino.

CSS `8px` se normaliza a número `8` con aviso visible; la salida de números es unitless porque Jav no almacena unidades. Unidades relativas como rem, em o % exigen conversión explícita a píxeles o un token de texto entre comillas; no se reinterpretan silenciosamente. Texto propio con comillas, apóstrofes o saltos usa escapes CSS reversibles. Los `@import` se ignoran con aviso sin cargar red.

Importar es aditivo: nombres presentes se añaden o reemplazan, los ausentes se conservan. El preview prueba el parche mediante `applyVariablesPatch`; no admite avisos que dejen alias rotos. Ejes que cambian se muestran también como reemplazos.

## CLI

```sh
npx tsx scripts/sync-tokens.ts --direction export --document design.jav --format css --out globals.css
npx tsx scripts/sync-tokens.ts --direction import --document design.jav --format css --tokens globals.css --out updated.jav
```

Sin `--out` valida y devuelve un resumen y avisos, sin escribir. Una salida existente exige `--overwrite`. Rechaza enlaces simbólicos en entradas/salidas y comprueba que los archivos leídos no cambien durante la operación. Resuelve alias de directorios y compara identidad de archivos para que exportar no sobrescriba el documento de entrada, ni importar el archivo de tokens. Toda salida se prepara y sincroniza en un temporal: si es nueva, se publica con un enlace exclusivo; el reemplazo usa rename después de comprobar su contenido previo. Cerrar Jav antes de reemplazar un documento abierto: el CLI no coordina el bloqueo del servidor.

## Interfaces

- `parseTokens(text, format)` → variables, ejes y avisos.
- `exportTokens({variables,themes}, format)` → archivo textual.
- `planTokenImport(document, bundle)` → parche, lista de diferencias y huella exacta de variables/ejes.
- `TokenSyncPanel` usa `sendConfirmedOps`; admite `onApply` para composición. Captura `expectedVariables` y `expectedThemes` como JSON de la fuente y espera confirmación del commit.

## Evidencia focalizada

`tsx --test tests/core/handoff/tokenSync.test.ts tests/scripts/sync-tokens.test.ts`: 20 casos pasan tras la revisión. El primer conjunto se ejecutó antes de implementar y falló por módulo aún inexistente. Cubre ida/vuelta de los tres formatos, alias/modos/descripciones, colores estructurados y con nombre, entradas hostiles, colas CSS largas, conflictos, avisos y protección de entradas por alias de directorios. La integración visual, typecheck y suite general están registradas en `docs/sprint11-status.md`.
