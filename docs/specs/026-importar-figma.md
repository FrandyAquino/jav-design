# 026 · Importar Figma

Pedido: TASKS.md · Sprint 3 · 3.4 «Importar Figma» (`core` `editor`): abrir un `.fig` completo con imágenes y pegar capas copiadas de Figma.

Modo autónomo: no hay persona. Las decisiones van en «Decisiones tomadas» con su porqué y no hay preguntas abiertas que bloqueen. Esta spec se escribió sin ejecutar nada (ni `ui-shots` ni pruebas): parte del código leído y de documentación pública del formato.

Estado de partida (código leído el 2026-11-01):
- **Importar `.jav` (spec 024)**: `state/importJav.ts · importJavFiles` (topes, de uno en uno, progreso a los 300 ms, avisos), `services/net.ts · importDocumentText(content, name)` (WS `doc:import`, tope de 24 MB por mensaje serializado, 60 s), `server/editor/messages.ts` firma «Tú» y llama a `rpc.importDocument` → `DocStore.importDocument` (`JSON.parse`, `validateDocument`/`repairDocument`, tope de 50 MB, id nuevo sin pisar ninguno, se activa). Menú «Documentos» › «Importar…» en `app/TopBar.tsx:218` (`accept=".jav,application/json"`, `data-jav-import="jav"`).
- **Soltar y pegar** (spec 023/024): `state/importFiles.ts · insertDroppedFiles` separa primero `.jav` (`splitJavFiles`), después SVG (`splitSvgFiles`), siempre por contenido; el resto va a `insertImages`. `app/App.tsx:237 · onPaste`, por orden: 1) archivos → `insertDroppedFiles`; 2) capas de Jav (`CLIPBOARD_MIME`); 3) texto SVG (`pastedSvgText`).
- **Imágenes**: el editor las mete en el documento como `data:image/…;base64` (`state/actions.ts:482 · insertImages`: `sniffImage`, como mucho `MAX_CANVAS_IMAGE_BYTES` = 3 MB). Los adjuntos `attachment:` (`server/storage/attachments.ts`) son del chat y se resuelven a `data:` antes de `applyOps`: en el documento, una imagen es siempre una cadena `data:` (máx. 4,5 M caracteres, `isSafeSrc`). Un mismo `src` usado N veces se serializa N veces.
- **Modelo** (`core/model/types.ts`): frame, group, rect, ellipse, text (un solo estilo por nodo), image (`fit`, `crop`), icon, instance (`ref` + `overrides` por id, también anidados `a/b`, `core/render/resolve.ts · expandInstance`), path (`paths` + `viewBox` + `fillRule`), polygon, star; capas de pintura (`paints.ts`: sólido, lineal/radial/angular, imagen; `MAX_FILLS` 8, `MAX_IMAGE_FILLS` 4, `MAX_STOPS` 16, `MAX_STROKES` 4, `MAX_SHADOWS` 8), `blur`/`backdropBlur` (≤ 250), `blendMode`, `rotation`/`flipX`/`flipY`, `clip`, `mask` (solo primer hijo de un `group`), auto layout (`layout`, `gap`, `padding`, `align`, `justify`, `wrap`, `absolute`, tamaños `fill`/`hug`), constraints, `min/max`. Páginas: máx. 50 (`MAX_PAGES`).
- **Lotes** (`core/operations/limits.ts`): máx. 40 ops y 2000 nodos creados por lote. WS `maxPayload` 25 MB (pasarse cierra el socket).
- **Utilidades puras reutilizables**: `decodeBase64`/`encodeBase64` (`core/model/fontInfo.ts`), `sniffImage` (`core/model/imageInfo.ts`), `Affine`, `multiplyAffine`, `applyAffine`, `affineKind`, `decomposeNoSkew` (`core/model/svgGeometry.ts`), `MAX_PATH_POINTS` 5000 / `MAX_SUBPATHS` 100 / `MAX_COORD` 100 000 (`core/model/vector.ts`), `googleFont`/`closestFamily` (`core/render/googleFonts.ts`), `oneLine` (`core/agents/variants.ts`), `newId` (`core/model/id.ts`).
- **Sin workers** en el editor. CSP de `server/http/static.ts`: `default-src 'none'; script-src 'self'` (un worker del mismo origen está permitido por `script-src`).
- `tests/architecture.test.ts`: `core` sin imports de `node:`, DOM ni React. `TextDecoder` y `Uint8Array` son globales de ES y valen en los dos lados, pero esta spec no los necesita (kiwi decodifica su UTF-8 a mano).

## Hechos del formato (verificados en documentación pública; solo hechos, ningún código copiado)

Figma no publica el formato; lo que sigue sale de análisis públicos. Marco con **(a verificar)** lo que solo está en una fuente o en mi lectura, y la spec lo aísla en una función para cambiarlo sin tocar el resto.

| Hecho | Fuente |
|---|---|
| Un `.fig` guardado con «Guardar copia local» es un **ZIP** (normalmente STORE, sin compresión) con `canvas.fig`, `meta.json`, `thumbnail.png` y la carpeta `images/` (cada imagen con el **SHA-1 en hex** como nombre, sin extensión **(a verificar: nombre en minúscula)**). Los antiguos son el binario `fig-kiwi` directamente, sin imágenes. | fig-reader (AzazelN28), descripción de openfig-core |
| `canvas.fig` (y el binario del portapapeles): prelude ASCII de 8 bytes (`fig-kiwi`; `fig-jam.` = FigJam; `fig-deck` = Slides), versión `uint32` LE, luego trozos `[longitud uint32 LE][datos]`. Trozo 0 = esquema Kiwi binario comprimido; trozo 1 = mensaje comprimido; puede haber más trozos (se ignoran). Todo entero en little endian. | Grida «.fig Format», easylogic (Medium), openfig-core |
| Compresión: deflate en bruto (raw) en los antiguos; en los recientes el esquema sigue en deflate y el mensaje va en **zstd**. Detección: zstd empieza por `28 B5 2F FD`. | openfig-core, easylogic |
| Kiwi (Evan Wallace, MIT; solo usamos la descripción): `uint` = LEB128 de 7 bits por byte, bit alto = sigue, máx. 5 bytes. `int` = zigzag (`x & 1 ? ~(x >>> 1) : x >>> 1`). `float` = un byte `0` vale 0; si no, 4 bytes LE cuyos 32 bits se rotan 23 a la izquierda antes de leerlos como float32. `string` = UTF-8 terminado en `0`. `byte[]` = longitud `uint` + bytes. Arrays = cuenta `uint` + elementos. `int64`/`uint64` = hasta 9 bytes (8 de 7 bits + uno de 8). `bool` = 1 byte. Struct = campos en orden; message = pares (id de campo `uint`, valor) terminados en id 0; enum = `uint`. | evanw/kiwi (`js/bb.ts`, `js/binary.ts`, README) |
| Esquema binario: `uint` número de definiciones; por definición `string` nombre, `byte` tipo (0 ENUM, 1 STRUCT, 2 MESSAGE), `uint` número de campos; por campo `string` nombre, `int` tipo (negativo = primitivo, `~tipo` indexa `bool, byte, int, uint, float, string, int64, uint64`; ≥ 0 = índice de definición; en enums se ignora), `byte` es-array (bit 0), `uint` valor (id del campo o valor del enum). | evanw/kiwi (`js/binary.ts`) |
| Portapapeles: `text/html` con `<span data-metadata="<!--(figmeta)…base64 JSON…(/figmeta)-->">` y `<span data-buffer="<!--(figma)…base64…(/figma)-->">`. El buffer es un binario `fig-kiwi`. Las **imágenes no viajan** en el portapapeles (los importadores que lo leen ponen marcadores y las piden luego al API de Figma). | Grida «copy paste figma», código de agent-native (descripción), Simon Willison «the web's clipboard» |
| ¿El buffer del portapapeles trae su esquema? Grida dice que no y usa un esquema fijo; mi lectura de otros análisis es que sí trae el trozo 0. **(a verificar con una copia real)**. Esta spec **no** incluye un esquema fijo (sería un esquema de Figma reconstruido de terceros, con licencia dudosa y que se rompe con cada versión): si el trozo 0 no es un esquema válido, el pegado falla con un error claro (D10). | Grida, discrepancia anotada |
| Mensaje (nombres del esquema que viene en el archivo, **(a verificar)** contra un `.fig` real; se leen por nombre, nunca por id): `Message.nodeChanges[]` y `Message.blobs[].bytes`; `NodeChange`: `guid {sessionID, localID}`, `phase` (`REMOVED` = borrado), `parentIndex {guid, position}` (posición = cadena ordenable), `type`, `name`, `visible`, `locked`, `opacity`, `blendMode`, `size {x,y}`, `transform {m00,m01,m02,m10,m11,m12}`, `fillPaints[]`, `strokePaints[]`, `strokeWeight`, `strokeAlign`, `strokeCap`, `strokeJoin`, `dashPattern`, `effects[]`, `cornerRadius` y `rectangle*CornerRadius`, `frameMaskDisabled`, `mask`, `maskType`, `stack*` (auto layout), `horizontalConstraint`/`verticalConstraint`, `fillGeometry[] {windingRule, commandsBlob}`, `strokeGeometry[]`, `vectorData {vectorNetworkBlob, normalizedSize}`, `textData {characters, characterStyleIDs, styleOverrideTable}`, `fontName {family, style}`, `fontSize`, `lineHeight {value, units}`, `letterSpacing {value, units}`, `textAlign*`, `textAutoResize`, `textCase`, `textDecoration`, `count`, `starInnerScale`, `arcData`, `symbolData {symbolID, symbolOverrides[]}`, `derivedSymbolData[]`, `internalOnly` (página interna), `backgroundColor` (página). Paint de imagen: `image.hash` (20 bytes). `commandsBlob`: secuencia de un byte de orden + float32 LE: 0 cerrar, 1 mover (x, y), 2 línea (x, y), 3 cuadrática (x1, y1, x, y), 4 cúbica (x1, y1, x2, y2, x, y). | análisis públicos del formato (fig-file-parser de Evan Wallace, Grida, openfig) |
| zstd: RFC 8878, documentado y estable. | RFC 8878 |

## Objetivo

1. **Abrir un `.fig`**: «Documentos» › «Importar…», o soltar un `.fig` en el canvas, crea un documento `.jav` nuevo (páginas de Figma → páginas de Jav) con frames, grupos, formas, vectores, textos, imágenes, componentes e instancias editables, y lo deja activo. Lo que no se puede traducir sale en un aviso, nunca como error.
2. **Pegar desde Figma**: ⌘V con capas copiadas en Figma crea esas capas en la página activa en **un** lote con **un** `insert`, que un ⌘Z deshace.

Fuera de alcance (con motivo):
- **FigJam y Slides** (`fig-jam.`, `fig-deck`): otro modelo (notas, conectores, diapositivas). Error claro (D10).
- **Texto enriquecido**: un `text` de Jav tiene un solo estilo. Con varios estilos se usa el del primer carácter, con aviso.
- **Variables, estilos, prototipos, comentarios, ajustes de exportación, cuadrícula de layout (`GRID`), vídeo, emoji, texturas y ruido**: se ignoran (variables y estilos ya vienen resueltos a valores en el archivo).
- **Editar la red vectorial** (`vectorNetworkBlob`): se usa la geometría que Figma ya calculó (`fillGeometry`/`strokeGeometry`, D6). El resultado es un `path` editable con la Pluma, pero sin los puntos «originales» de la red.
- **Componentes de librerías externas**: si la instancia apunta a un componente que no está en el archivo, se separa (D7).
- **Imágenes del portapapeles**: no vienen; se ponen marcadores (D9). **Nunca** se piden a la red.
- **`jav_import_figma` (MCP)**: aplazado (D12).
- **Exportar a Figma** y mantener el vínculo con el archivo de origen.
- **ZIP64, ZIP cifrado o multivolumen, diccionarios zstd**: error claro (D3). Ningún `.fig` normal los usa.

## Decisiones tomadas

### D1 · Dónde se convierte: en el editor, dentro de un Web Worker; la validación final, en el servidor
- **Elegido**: el editor lee el archivo y lo pasa a un **worker propio** (`editor/services/figWorker.ts`, uno por trabajo, se termina al acabar). El worker usa el código puro de `core` (ZIP, inflate, zstd, Kiwi, conversión) y devuelve:
  - archivo → el **texto JSON de un `JavDocument`**, que el hilo principal envía por el camino de la spec 024 (`importDocumentText` → WS `doc:import` → `validateDocument`/`repairDocument` en el servidor);
  - pegar → un `NodeInput` que el hilo principal manda como **una** op `insert` por `sendOps` (zod + `safe.ts` en `applyOps`).
- **Por qué en el editor**: el `.fig` (hasta 100 MB) no cabe por el WS (25 MB) ni por `POST /api/rpc` (20 MB, y el editor no lo usa). El documento convertido sí cabe (24 MB, D8). El servidor no aprende ningún formato nuevo: valida lo de siempre.
- **Por qué un worker**: descomprimir y decodificar 100 MB bloquearía la interfaz varios segundos; y un worker se puede **matar** a los 60 s (`terminate()`), que es la defensa real contra un archivo hostil lento. El dato hostil se procesa fuera del hilo de React y el worker no tiene acceso al store, al socket ni al DOM.
- **Por qué `core`**: puro y probado con `node:test`; si un día existe `jav_import_figma`, el servidor reutiliza el mismo código (D12). `core` no usa `DecompressionStream` (no existe en todos los lados con zstd y no se puede acotar a mitad).
- **Descartado**: subir el `.fig` al servidor (canal binario nuevo, tope de 25 MB, procesar dato hostil en el proceso que lanza agentes); `DecompressionStream("deflate-raw")` en el editor (no hay zstd, y no permite cortar al pasar el tope sin leerlo todo antes).

### D2 · Descompresión propia en TS puro: inflate y zstd completos
- `core/compress/inflate.ts`: DEFLATE (RFC 1951) completo: bloques stored, Huffman fijo y dinámico. Acepta también la envoltura zlib (RFC 1950: `CMF` = 0x78 y `(CMF·256 + FLG) % 31 = 0` → se saltan 2 bytes; Adler-32 no se comprueba). Tope de salida obligatorio: al pasarlo se para **en el momento** (no después).
- `core/compress/zstd.ts`: decodificador de **marcos zstd completos** (RFC 8878): cabecera de marco, bloques raw/RLE/comprimidos, literales (raw, RLE, Huffman con pesos directos o comprimidos con FSE, 1 y 4 flujos, reutilización de la tabla), secuencias (modos predefinido, RLE, FSE y repetir; tablas FSE de LL/ML/OF), offsets repetidos y ventana; varios marcos seguidos; marcos *skippable* (`0x184D2A50`–`5F`) se saltan.
- **Viable en esta tarea**: es un algoritmo cerrado y documentado (≈ 700–900 líneas); sin él los `.fig` de los últimos años no abren (su mensaje va en zstd). Va en una tarea propia (T1) con pruebas de ida y vuelta contra `node:zlib` (`zstdCompressSync`, `deflateRawSync`) **en `tests/`** (Node sí puede allí).
- **No entra**: diccionarios (`Dictionary_ID` ≠ 0 → error «usa una compresión que no se admite (diccionario zstd)»), y la **suma de comprobación** XXH64 del marco (se salta sin verificar: necesitaría aritmética de 64 bits con `BigInt`, lenta, y no protege de nada que los topes no cubran; la corrupción la detecta Kiwi). `Window_Size` > 128 MB → error.
- **Contrato** (T1):

```ts
// core/compress/inflate.ts
export class DecompressError extends Error {}
/** DEFLATE en bruto o con envoltura zlib. Lanza DecompressError («datos deflate dañados», «descomprimido ocupa más de N MB»). */
export function inflate(input: Uint8Array, maxOutput: number): Uint8Array;
/** Solo DEFLATE en bruto (lo usa el ZIP, que nunca lleva envoltura). */
export function inflateRaw(input: Uint8Array, maxOutput: number): Uint8Array;

// core/compress/zstd.ts
export const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd] as const;
export const isZstd = (b: Uint8Array): boolean;
/** Todos los marcos seguidos. Si un marco declara `Frame_Content_Size` > maxOutput, falla antes de decodificar. */
export function zstdDecompress(input: Uint8Array, maxOutput: number): Uint8Array; // lanza DecompressError
```
- Mensajes de `DecompressError` (en minúscula, van tras «está dañado (…)»): «deflate: bloque no válido», «deflate: código Huffman no válido», «deflate: distancia fuera de rango», «zstd: cabecera no válida», «zstd: bloque reservado», «zstd: tabla FSE no válida», «zstd: tabla Huffman no válida», «zstd: secuencia fuera de rango», «datos truncados»; y aparte «descomprimido ocupa más de 200 MB» (con el tope real formateado en MB).

### D3 · Contenedor: ZIP mínimo y `fig-kiwi`
- `core/figma/zip.ts`: lector ZIP **solo de lectura y en memoria**: busca el registro final (EOCD, `0x06054b50`) en los últimos 64 KB + 22 bytes, lee el directorio central (≤ 10 000 entradas, nombres ≤ 512 bytes), y por cada entrada **pedida** lee la cabecera local (`0x04034b50`) para saber dónde empiezan los datos; tamaños del directorio central, siempre dentro de los límites del buffer. Métodos 0 (stored) y 8 (deflate con `inflateRaw`); otros → la entrada no se lee. ZIP64 (`0xFFFFFFFF` en tamaños u offset, o EOCD64) o cifrado (bit 0 de las banderas) en una entrada que hace falta → error «el ZIP está dañado o usa un formato que no se admite (cifrado o ZIP64)». El tamaño descomprimido declarado debe coincidir con el obtenido y se comprueba **CRC-32** de lo leído.
- Solo se leen: `canvas.fig` (en la raíz; sin él → «no es un archivo de Figma (falta canvas.fig)»), `images/<40 hex>` (mayúsculas y minúsculas, se guardan en minúscula) y `meta.json` (≤ 64 KB, `JSON.parse`; solo se usa `file_name` si es string, como nombre de reserva). `thumbnail.png` y lo demás se ignoran. Nombres repetidos: gana el primero. Ningún nombre del ZIP se usa como ruta (no hay disco: todo en memoria).
- `core/figma/figArchive.ts`: `sniffFig(head)` por magic bytes (8 primeros bytes): `fig-kiwi` → `"fig"`; `PK\x03\x04` → `"zip"`; `fig-jam.` → `"figjam"`; `fig-deck` → `"figdeck"`; si no, `null`. Luego `readFigCanvas`: prelude, versión (`uint32`, se guarda pero no se exige ninguna), como mucho 8 trozos con longitud ≤ lo que queda; trozo 0 → esquema, trozo 1 → mensaje; cada uno se descomprime con `decompressChunk`: zstd si empieza por su magic, inflate (bruto o zlib) si no.
- **Contrato** (T2):

```ts
export type FigKind = "fig" | "zip" | "figjam" | "figdeck";
export function sniffFig(head: Uint8Array): FigKind | null;
export class FigImportError extends Error {}   // mensaje = motivo en minúscula de «Copy exacto»
export interface FigArchive {
  version: number;
  message: FigMessage;                 // de figTypes.ts (toFigMessage)
  images: Map<string, Uint8Array>;     // sha1 hex minúscula → bytes (vacío si no es ZIP o en el portapapeles)
  fileName?: string;                   // meta.json · file_name, una línea, ≤ 120
}
/** ZIP o binario fig-kiwi. Lanza FigImportError. */
export function readFigFile(bytes: Uint8Array): FigArchive;
/** Binario fig-kiwi (también el del portapapeles). */
export function readFigCanvas(bytes: Uint8Array): { version: number; message: FigMessage };
export function decompressChunk(bytes: Uint8Array, maxOutput: number): Uint8Array;
```

### D4 · Kiwi genérico guiado por el esquema del archivo
- `core/figma/kiwi.ts`: `decodeKiwiSchema(bytes)` y `decodeKiwiMessage(schema, "Message", bytes)`. Se compila el esquema a una tabla por definición (id de campo → campo) y se decodifica con recursión acotada. Sin `eval` ni `new Function` (la CSP lo prohibiría y además es dato hostil).
- Reglas: varuint de más de 5 bytes (o 9 en 64 bits) → error; `int64`/`uint64` fuera de `Number.MAX_SAFE_INTEGER` → error; float NaN/±∞ se devuelve tal cual y la conversión lo descarta (`num()` exige finito); `string` acotada y UTF-8 decodificado a mano (secuencias inválidas → U+FFFD); `byte[]` como `Uint8Array` (vista sobre el buffer descomprimido, sin copia); enum → nombre del valor (o el número si no está en el esquema); message con un id de campo desconocido → error (Kiwi no puede saltarlo sin conocer su tipo); struct → todos sus campos. Objetos con `Object.create(null)`. Nombres de definición y de campo: `^[A-Za-z_][A-Za-z0-9_]{0,127}$` y nunca `__proto__`, `constructor`, `prototype` (esquema con eso → «esquema ilegible»). Definiciones con tipo de campo fuera de rango → error. Ids de campo repetidos en un message → error.
- Topes (`KIWI_LIMITS`): 2000 definiciones, 1000 campos por definición, profundidad 64 (un `NodeChange` dentro de `symbolOverrides` es recursivo), string 1 MB, elementos de un array ≤ bytes que quedan (cada elemento ocupa ≥ 1 byte salvo structs vacíos, que se rechazan en el esquema) y ≤ 10 M, **valores decodificados en total ≤ 30 M** (presupuesto de trabajo).
- `KiwiValue` vive en `figTypes.ts` (T4) para que la conversión no dependa de `kiwi.ts`:

```ts
// core/figma/figTypes.ts
export type KiwiValue = null | boolean | number | string | Uint8Array | KiwiValue[] | { [key: string]: KiwiValue };
// core/figma/kiwi.ts
export const KIWI_LIMITS: { maxDefinitions: 2000; maxFields: 1000; maxDepth: 64; maxStringBytes: 1_048_576; maxArray: 10_000_000; maxValues: 30_000_000 };
export class KiwiError extends Error {}
export interface KiwiSchema { /* definiciones compiladas, opaco para el resto */ }
export function decodeKiwiSchema(bytes: Uint8Array): KiwiSchema;
export function decodeKiwiMessage(schema: KiwiSchema, root: string, bytes: Uint8Array): KiwiValue;
```
- `KiwiError` → `FigImportError` «el archivo de Figma está dañado (esquema ilegible)» o «… (datos ilegibles)». El detalle técnico (offset, campo) va a `console.debug`, no al aviso.

### D5 · Árbol, páginas, orden y transformaciones
- `toFigMessage(value)` (T4) convierte `KiwiValue` en `FigMessage { nodeChanges: FigNode[]; blobs: Uint8Array[] }` con lectores defensivos: cualquier campo puede faltar o tener otro tipo; `num(v)` exige número finito, `str(v, max)`, `bool(v)`, `obj(v)`, `arr(v, max)`. Un `FigNode` mal formado se descarta (cuenta como «capa ilegible»).
- Clave de nodo `"${sessionID}:${localID}"`. `phase: "REMOVED"` → fuera. Hijos por `parentIndex.guid`; orden por `parentIndex.position` comparando **códigos de carácter** (no `localeCompare`) y, a igualdad, por clave. En Figma el primer hijo es el de **abajo** (atrás) y el primero del flujo de auto layout; Jav pinta igual (el último encima), así que el orden se copia tal cual.
- Raíz = el nodo `DOCUMENT`; páginas = sus hijos `CANVAS` sin `internalOnly`. Los `CANVAS` internos no se importan, pero sus `SYMBOL` sirven para resolver instancias (D7). Huérfanos y ciclos no se alcanzan desde la raíz y se descartan (aviso «N capas sin padre se omitieron»). Más de 50 páginas → las 50 primeras y aviso. Página: `name` con `oneLine` ≤ 60 (vacío → «Página N»), `background` = `backgroundColor` como hex si es opaco (si no, sin fondo).
- **Transformaciones** (`figTransform.ts`, T3): `transform` es relativo al **padre directo**, también dentro de `GROUP` y `BOOLEAN_OPERATION` **(a verificar; aislado en `parentMatrix()`)**. Para Jav: `Affine = [m00, m10, m01, m11, m02, m12]`; `decomposeNoSkew` → rotación y volteo; la caja sin girar se coloca para que su centro coincida: `c = M·(w/2, h/2)`, `x = cx − w/2`, `y = cy − h/2`, `rotation = normalizeRotation(atan2(m10, m00)·180/π)` (horario en pantalla, como CSS) y, si el determinante es negativo, `flipX: true` con la rotación recalculada (`R = M·S(−1, 1)`). Escala o sesgo en la matriz (Figma no los usa en nodos, pero el dato es hostil) → en vectores se hornea en la geometría (`applyAffine`); en el resto se ignora con aviso «N capas con transformaciones no admitidas se enderezaron».
- **Grupos de Jav** tienen hijos con x/y relativos al grupo y caja = unión: un `GROUP` de Figma se convierte en `group` restando el origen de la unión de sus hijos (lo hace `normalizeGroups` al final del lote/validación; aquí se emiten coordenadas relativas al padre convertido).
- **Topes de conversión** (`FIG_CONVERT_LIMITS`): 200 000 `nodeChanges` leídos (si hay más → error «tiene más de 200 000 capas»); 20 000 nodos Jav creados en un documento (lo que pasa, aviso «Se omitieron N capas por pasar de 20 000») y 2000 al pegar (error, es un lote); profundidad 64 (más hondo, aviso); 500 000 puntos de trazado en total (más → esos trazados se omiten con aviso); 20 avisos agrupados como mucho.

### D6 · Tipos de nodo

| Figma | Jav | Notas |
|---|---|---|
| `DOCUMENT` | documento | `name` = `meta.json · file_name` o el nombre del archivo sin `.fig`. |
| `CANVAS` | página | D5. |
| `FRAME` | `frame` | `clip: true` salvo `frameMaskDisabled: true`; auto layout (D8b); radios; pinturas. |
| `SECTION` | `frame` sin `clip` | Con sus rellenos. |
| `GROUP` | `group` | `opacity`, `blendMode`. Grupo vacío se descarta. |
| `RECTANGLE`, `ROUNDED_RECTANGLE` | `rect` (o `image`) | Si el único relleno visible es una imagen, sin borde, sin efectos ni radios distintos → `image` con `src`, `fit` y `radius` (más fácil de recortar y sustituir). Si no, `rect` con capa de imagen. |
| `ELLIPSE` | `ellipse` | Con `arcData` distinto de un círculo completo (arco o dónut) → `path` de `fillGeometry`. |
| `LINE` | `path` | Dos puntos `(0,0)–(w,0)` con la transformación; `viewBox` alto 1 como la herramienta Línea; borde; `strokeCap`. |
| `STAR` | `star` | `pointCount` = `count` (3–60), `innerRadius` = `starInnerScale` (0,01–1). |
| `REGULAR_POLYGON` | `polygon` | `pointCount` = `count`. |
| `VECTOR` | `path` | `fillGeometry` (`commandsBlob` → `SubPath[]`, `windingRule` `ODD` → `evenodd`) con rellenos y bordes del nodo. Sin `fillGeometry` (trazo abierto) → `strokeGeometry` como `path` **relleno** con la pintura del borde (se ve igual; deja de ser una línea). Sin ninguna → se omite con aviso. Varias geometrías → subtrayectos del mismo `path` (si comparten regla) o un `group` de `path`. |
| `BOOLEAN_OPERATION` | `path` | Su `fillGeometry` ya es el resultado: un `path` con sus pinturas; los hijos no se importan. Aviso «N operaciones booleanas se aplanaron a trazados». |
| `TEXT` | `text` | D9. |
| `SYMBOL` (componente) | `frame` con `reusable: true` | En su página, donde esté. |
| `COMPONENT_SET` | `frame` | Frame normal con sus componentes dentro (las variantes son componentes). |
| `INSTANCE` | `instance` o `frame` separado | D7. |
| `SLICE` | — | Se omite sin aviso (es solo para exportar). |
| `STICKY`, `SHAPE_WITH_TEXT`, `CONNECTOR`, `WIDGET`, `STAMP`, `CODE_BLOCK`, `TABLE`, `MEDIA`, `HIGHLIGHT`, `WASHI_TAPE` y desconocidos | — | Aviso «N capas de un tipo no admitido se omitieron (…tipos…)». |

- **Geometría** (`figGeometry.ts`, T4): `commandsToPaths(blob)` lee órdenes de 1 byte + float32 LE (0 cerrar, 1 mover, 2 línea, 3 cuadrática → cúbica exacta, 4 cúbica) en coordenadas locales del nodo; orden desconocida o datos cortos → `null` (el nodo se omite con aviso). Luego `pathBounds`, `viewBox` = la caja, redondeo `roundTo2` y topes `MAX_PATH_POINTS`/`MAX_SUBPATHS`/`MAX_COORD` (si pasa, el trazado se omite con aviso «N trazados demasiado complejos se omitieron»).
- **Común a todos**: `name` (`oneLine` ≤ 60; vacío → sin `name`), `visible: false` si está oculto (se importa oculto), `locked`, `opacity` (0–1), `blendMode` (D8a), constraints (`MIN`→`left`/`top`, `MAX`→`right`/`bottom`, `CENTER`, `STRETCH`, `SCALE`), `minWidth`/`maxWidth`/`minHeight`/`maxHeight` si son números ≥ 0. Radios: `cornerRadius` o, con `rectangleCornerRadiiIndependent`, `[tl, tr, br, bl]`; `cornerSmoothing` se ignora.
- **Máscaras**: en Figma `mask: true` recorta a los hermanos que están **encima** dentro del mismo padre. En Jav la máscara es el primer hijo de un `group`: si el padre es un `GROUP` y la máscara es su primer hijo, se marca tal cual; si no, se envuelven la máscara y los hermanos de encima en un `group` nuevo («Grupo de máscara») con la máscara primero. Tipos de Jav admitidos como máscara (`rect`, `ellipse`, `path`, `polygon`, `star`, `image`); si la máscara es otra cosa (frame, texto, grupo), se intenta su `fillGeometry` como `path`; si tampoco, se oculta y aviso «N máscaras no se pudieron aplicar». `maskType: LUMINANCE` → alfa con aviso.

### D7 · Componentes e instancias: reales cuando son fieles, separadas si no
- `SYMBOL` → componente de Jav (`frame` + `reusable: true`) en su página, con id nuevo; se guarda el mapa guid → id.
- `INSTANCE` → `instance` con `ref` al componente **solo si** (1) el componente está en una página importada, (2) la instancia mide lo mismo que el componente (±0,5 px; Jav no reaplica constraints al pintar una instancia, así que una instancia redimensionada se vería mal), (3) no hay intercambios (`overriddenSymbolID` en ella o en `symbolOverrides`), y (4) todos los `symbolOverrides` son de campos que Jav sabe expresar: `textData.characters` → `text`, `fillPaints` → `fill`, `strokePaints` → `stroke`, `visible`, `opacity`, `name`. Las claves salen de `guidPath`: `[g1]` → id Jav del descendiente; `[g1, g2]` → `"${id(g1)}/${id(g2)}"` (Jav ya admite overrides anidados, `expandInstance`).
- Si no se cumple, la instancia **se separa**: `frame` con el nombre de la instancia y el subárbol del componente convertido con ids nuevos, aplicando primero `symbolOverrides` y después `derivedSymbolData` (Figma guarda ahí tamaños, transformaciones y geometría ya calculados de los descendientes tras el layout **(a verificar)**), así se ve como en Figma. Aviso «N instancias se separaron de su componente (tamaño, intercambios u overrides que Jav no admite)». Componente que falta (librería externa o página interna): se separa usando el `SYMBOL` de la página interna si está; si no hay nada, la instancia se convierte en un `frame` vacío con su tamaño, relleno gris `#E5E7EB` y aviso «N instancias de componentes que no están en el archivo se dejaron vacías».
- Aplicar overrides es recursivo (instancias dentro de instancias) con profundidad máx. 8 (como `expandInstance`) y cuenta para el tope de nodos.
- **Al pegar, todas las instancias se separan** (un pegado no crea componentes en el documento, igual que en Figma al pegar en otro archivo sin librería).
- **Por qué no todo separado**: un `.fig` es casi siempre un sistema de diseño; perder los componentes quita lo más valioso. **Por qué no todo real**: una instancia redimensionada o con intercambios se vería distinta en Jav.

### D8 · Pinturas, bordes, efectos y auto layout
**D8a · Pinturas** (`figPaints.ts`, T4), en orden: Figma guarda la lista **de abajo arriba**; Jav, con la primera **arriba** → se invierte. Como mucho `MAX_FILLS` 8 (las de más abajo fuera, aviso) y `MAX_IMAGE_FILLS` 4. `visible: false` → capa con `visible: false`. Se escriben con `compactFill`/`compactStrokes`/`compactShadows`.
- `SOLID`: `color {r,g,b,a}` (0–1, se acotan) × `opacity` de la pintura → hex de 6 u 8 dígitos (siempre pasa `isSafeColor`).
- `GRADIENT_LINEAR`: `transform` de la pintura = paso del espacio de la caja (0–1) al del degradado; se invierte y los extremos `(0, 0.5)` y `(1, 0.5)` se llevan a px de la caja (× w, h). `angle` = dirección CSS (`atan2(dx, −dy)` en grados). Como CSS mide la línea de degradado por las esquinas, cada parada se recoloca: `t' = (proy(inicio) + pos·(proy(fin) − proy(inicio))) / L`, acotada a 0–1. Máx. `MAX_STOPS` 16. Matriz no invertible → la primera parada como sólido.
- `GRADIENT_RADIAL`: `center` = imagen de `(0.5, 0.5)`, `size` = longitudes de los dos ejes (radio 0,5) en fracción de w/h, acotadas a 0–4; elipse girada → se aproxima sin girar (sin aviso: la diferencia es mínima en la mayoría de los casos).
- `GRADIENT_ANGULAR` → `angular` con `center` y `angle` del eje. `GRADIENT_DIAMOND` → radial con aviso.
- `IMAGE`: `image.hash` (20 bytes → hex minúscula) → `src` de `FigImages` (D9b). `imageScaleMode`: `FILL` → `cover`, `FIT` → `contain`, `STRETCH` → `stretch` (`imageTransform` se ignora), `TILE` → `cover` con aviso. Sin imagen → **marcador**: capa sólida `#D9D9D9`.
- `EMOJI`, `VIDEO`, `NOISE`, `TEXTURE`, `PATTERN` y desconocidas → fuera con aviso agrupado.
- `blendMode` (de pintura y de nodo): nombres de Figma a `BLEND_MODES` (`NORMAL`, `MULTIPLY`, `SCREEN`, `OVERLAY`, `DARKEN`, `LIGHTEN`, `COLOR_DODGE`, `COLOR_BURN`, `HARD_LIGHT`, `SOFT_LIGHT`, `DIFFERENCE`, `EXCLUSION`, `HUE`, `SATURATION`, `COLOR`, `LUMINOSITY`); `PASS_THROUGH` → sin `blendMode`; `LINEAR_BURN`, `LINEAR_DODGE` y desconocidos → normal con aviso.
- **Bordes**: `strokePaints` sólidos → `Stroke.color` (degradado → color de su primera parada, aviso; imagen → fuera); `strokeWeight` → `width`; `strokeAlign` `INSIDE`/`CENTER`/`OUTSIDE` → `align`; `dashPattern` no vacío → `style: "dashed"`; con `borderStrokeWeightsIndependent`, `sides` = lados con grosor > 0 y `width` = el mayor (aviso si difieren). `strokeCap`/`strokeJoin` solo en `path`/`polygon`/`star` (`ROUND`, `SQUARE`, `BEVEL`, `MITER`; flechas de Figma → `startArrow`/`endArrow` `triangle`/`line`/`circle`/`diamond` si existen, si no `none`).
- **Efectos**: `DROP_SHADOW` → `Shadow {x, y, blur: radius, spread, color}`; `INNER_SHADOW` → `inset: true`; `FOREGROUND_BLUR` → `blur = radius / 2` **(a verificar: Figma exporta `blur(r/2)`)**; `BACKGROUND_BLUR` → `backdropBlur = radius / 2`; acotados a 250. Máx. `MAX_SHADOWS` 8. Efectos ocultos → `visible: false`.

**D8b · Auto layout**: `stackMode` `HORIZONTAL`/`VERTICAL` → `layout`; `stackSpacing` → `gap`; padding (`stackHorizontalPadding`/`stackVerticalPadding`/`stackPaddingRight`/`stackPaddingBottom`, o `stackPadding`) → `padding` `[t, r, b, l]` compactado; `stackPrimaryAlignItems` `MIN`/`CENTER`/`MAX`/`SPACE_BETWEEN` → `justify` `start`/`center`/`end`/`between` (`SPACE_EVENLY` → `around`); `stackCounterAlignItems` `MIN`/`CENTER`/`MAX`/`BASELINE` → `align`; `stackPrimarySizing` `RESIZE_TO_FIT*` → ese eje `hug`, `stackCounterSizing` `RESIZE_TO_FIT*` → el otro `hug`; `stackWrap: WRAP` → `wrap: true` (con `stackCounterSpacing` distinto de `gap`, aviso). Hijos: `stackChildPrimaryGrow` > 0 → eje principal `fill`; `stackChildAlignSelf: STRETCH` → eje secundario `fill`; `stackPositioning: ABSOLUTE` → `absolute: true` con x/y. `GRID` y desconocidos → `layout: "none"` con los hijos en su posición, aviso «N layouts en cuadrícula se importaron como posiciones fijas». Las posiciones de Figma siempre vienen calculadas, así que el fallo de cualquier mapeo es seguro: sin layout, todo en su sitio.

### D9 · Textos, fuentes e imágenes
**D9a · Texto** (`figText.ts`, T4): `text` = `textData.characters` (≤ 100 000 caracteres; más, se recorta con aviso). Estilo = el del nodo; si `characterStyleIDs` tiene más de un id distinto con estilos distintos en `styleOverrideTable`, se usa el del primer carácter y aviso «N textos con varios estilos: se usó el del primer carácter». `fontSize`; `fontName.style` → `fontWeight` (Thin 100, ExtraLight/UltraLight 200, Light 300, Regular/Book/Normal 400, Medium 500, SemiBold/DemiBold 600, Bold 700, ExtraBold/UltraBold 800, Black/Heavy 900; sin coincidencia 400) y `fontStyle: italic` si contiene «Italic» u «Oblique»; `lineHeight` `PIXELS` → `px / fontSize`, `PERCENT` → `/100`, `RAW` → tal cual, auto → sin `lineHeight`; `letterSpacing` `PIXELS` → px, `PERCENT` → `% × fontSize / 100`; `textAlignHorizontal` `LEFT`/`CENTER`/`RIGHT` (`JUSTIFIED` → izquierda con aviso); `textAlignVertical` → `verticalAlign`; `textAutoResize` `WIDTH_AND_HEIGHT` → ancho y alto `hug`, `HEIGHT` → ancho fijo y alto `hug`, `NONE`/`TRUNCATE` → fijos (`maxLines` si viene); `textCase` `UPPER`/`LOWER`/`TITLE` → `textTransform`; `textDecoration` `UNDERLINE`/`STRIKETHROUGH`. Color = primer relleno sólido visible (otros tipos → su primer color, aviso).
- **Fuentes**: `googleFont(family)` exacta → esa; si no, `closestFamily` (edición ≤ 2, p. ej. «SF Pro Text» no, «Robotto» → «Roboto»); si no, **Inter** y aviso «Fuentes sustituidas por Inter: A, B y N más» (5 nombres, `oneLine`). Las fuentes no vienen en el `.fig`; subirlas sigue siendo cosa de la persona (`doc.fonts`).

**D9b · Imágenes** (solo al abrir un `.fig`; `editor/services/figImages.ts`, dentro del worker):
- La conversión pregunta primero qué imágenes se usan (`figImageUses(message)`: hash → número de usos) y el worker prepara solo esas: bytes de `images/<hash>` → `sniffImage` (PNG, JPEG, WebP, GIF; otra cosa → marcador). Si pesa ≤ 3 MB (`MAX_CANVAS_IMAGE_BYTES`) y sus lados ≤ 8000 px → `data:` tal cual (`encodeBase64`). Si no, **se recomprime en el worker** con `createImageBitmap` + `OffscreenCanvas.convertToBlob({ type: "image/webp", quality: 0.85 })` a lado máx. 4096 px y, si sigue > 3 MB, a 2048 px con calidad 0,75; si aún no cabe o el navegador no tiene `OffscreenCanvas`, marcador. Archivo de imagen > 32 MB → marcador sin decodificar. Máx. 500 imágenes distintas.
- **Presupuesto del documento**: el documento final viaja en **un** `doc:import` (≤ 24 MB serializado). Como cada uso de una imagen se serializa entero, la conversión cuenta caracteres de `src` **por uso** en orden del árbol (páginas en orden, de arriba abajo) con un presupuesto de **16 M caracteres** (≈ 12 MB de imagen); lo que no cabe es un marcador con aviso «N imágenes no cabían en el documento (máx. 3 MB cada una y 16 MB en total): se pusieron marcadores grises». Si aun así el JSON pasa de 24 MB (muchísimos nodos) → error «el documento convertido es demasiado grande (más de 24 MB)».
- **Descartado**: subir las imágenes como adjuntos (`attachment:` es del chat, se resuelve a `data:` en el servidor y está acotado a 12 MB por lote: no ahorra nada en el documento); una tabla de imágenes por documento (cambio de modelo grande: Pregunta abierta 1).

### D10 · Pegar desde Figma
- Orden en `App.tsx · onPaste` (aditivo): 1) archivos; 2) capas de Jav; **2b) Figma**: `text/html` con `(figma)` y `(/figma)`; 3) texto SVG. Va antes del SVG porque Figma también puede poner texto.
- `extractFigmaClipboard(html)` (`core/figma/figClipboard.ts`, T2): `html.length` ≤ 32 M caracteres; busca con `indexOf` (sin expresiones regulares sobre el texto entero) `(figma)` … `(/figma)`, quita espacios y decodifica base64 con `decodeBase64(b64, 24 MB)`; tiene que empezar por `fig-kiwi`. `(figmeta)` se ignora (su `fileKey` **nunca** se usa: no se habla con Figma).
- El worker decodifica (`readFigCanvas`), convierte con `figToPasteNode` y devuelve un `NodeInput`: raíces = hijos del `CANVAS` no interno; una raíz → esa capa; varias → un `group` «Pegado de Figma» con todas (sigue siendo **un** `insert`; ⇧⌘G lo deshace si molesta). Posición: la caja de lo pegado con su esquina en el centro de la vista (como `importSvgTexts`). Instancias separadas (D7), imágenes = marcadores con aviso «Las imágenes no vienen en el portapapeles de Figma: se pusieron N marcadores grises. Para traerlas, importa el archivo .fig.».
- Hilo principal: ids con `newId(collectIds(doc))` en todo el subárbol, `sendOps([insert], "Pegar de Figma")`, selecciona la capa creada, herramienta Seleccionar. Más de 2000 nodos → error (no se corta un pegado a medias). En Interactuar o escribiendo no se pega (como hoy).
- Si el trozo 0 no es un esquema Kiwi válido (posible si el portapapeles no trae esquema, ver «Hechos») → «No se pudo pegar desde Figma: el contenido copiado no se pudo leer. Guarda una copia .fig (Archivo › Guardar copia local) e impórtala.».

### D11 · Entradas en el editor y detección por contenido
- `sniffFig` sobre los 8 primeros bytes (`file.slice(0, 8).arrayBuffer()`), nunca por extensión ni MIME. **Todo ZIP va al camino de Figma** (ningún otro camino acepta ZIP: hoy daría «no es una imagen compatible»), y si no tiene `canvas.fig` sale ese error.
- **Soltar/pegar archivos** (`insertDroppedFiles`, aditivo al principio): `splitFigFiles` antes que `.jav` y SVG. Si en el gesto hay algún `.fig`, se importan **los `.fig` y los `.jav`** del gesto, en su orden, como documentos (máx. 10 en total); el resto se ignora con aviso «Se ignoraron 2 archivos que no son documentos (.fig o .jav). Suéltalos por separado.». Sin `.fig`, todo sigue exactamente igual que en la 024.
- **Menú «Importar…»** (`TopBar.tsx`, aditivo): `accept=".jav,.fig,application/json"`, `data-tip` «Abre archivos .jav o .fig como documentos nuevos», y el `onChange` llama a `importDocumentFiles(files, "menu")` (nuevo, `state/importDocuments.ts`): separa por contenido y manda cada archivo a `importFigFile` o al flujo de `.jav` de siempre, **de uno en uno** y con un solo resumen.
- **Ocupado**: una importación a la vez en todo el editor (`.fig` o `.jav`): `isImportingDocuments()` = `isImportingJav() || isImportingFig()`; el menú lo usa para deshabilitarse; soltar durante una importación → «Espera a que termine la importación en curso» (`IMPORT_BUSY`, el mismo).
- Tope por archivo: **100 MB** (`file.size`, antes de leer). Un `.fig` normal pesa de 1 a 50 MB; casi todo son imágenes, que no caben enteras en el documento (D9b), así que más no aportaría nada.

### D12 · Sin herramienta MCP en esta tarea
- **Por qué no**: (1) un agente tendría que pasar el `.fig` por el MCP (base64 en `POST /api/rpc`, tope de 20 MB) o una **ruta de disco**, que abriría lectura de archivos arbitrarios desde un agente (justo lo que el aislamiento de agentes cierra); (2) descomprimir hasta 200 MB de dato hostil en el proceso del servidor, que también lanza agentes, sin un worker que matar; (3) el agente puede pedirle a la persona que suelte el archivo. **Reversible**: toda la conversión está en `core` y es síncrona; una herramienta futura iría por un `worker_threads` del servidor con los mismos topes y saldría por `importDocument`.

### D13 · Sin dependencias nuevas
- Todo es código propio en TS. Kiwi es MIT pero no se copia su código: solo se usa la descripción del formato. Ningún esquema de Figma va en el repositorio (se usa el que trae cada archivo). Las pruebas generan sus archivos con un codificador Kiwi mínimo propio (`tests/helpers/figFixtures.ts`) y `node:zlib` (solo en `tests/`).

## Viabilidad (qué funciona y qué no)

| Funciona | No funciona (y qué ve la persona) |
|---|---|
| `.fig` ZIP (stored y deflate) y `fig-kiwi` en bruto | FigJam y Slides → error exacto |
| Esquema y mensaje en deflate (bruto o zlib) y en zstd (todos los modos de bloque, literales y secuencias) | zstd con diccionario → error; suma XXH64 sin comprobar (no se ve) |
| Páginas, frames, secciones, grupos, rect, elipse, línea, estrella, polígono, vectores, booleanas aplanadas | Red vectorial original (se usa la geometría calculada) |
| Pinturas sólidas, degradados lineal/radial/angular, imágenes del ZIP; bordes; sombras; desenfoques; opacidad; fusión | Diamante → radial; vídeo, emoji, ruido, textura → aviso; `imageTransform` → se ignora |
| Auto layout horizontal/vertical con wrap, absolutos, fill/hug; constraints; clip; máscaras | Cuadrícula → posiciones fijas con aviso |
| Componentes y variantes; instancias fieles como `instance` | Instancias redimensionadas/con intercambios → separadas con aviso |
| Textos con un estilo, fuentes de Google | Texto enriquecido → primer estilo; otras fuentes → Inter con aviso |
| Pegar capas copiadas de Figma | Imágenes del portapapeles → marcadores; portapapeles sin esquema (a verificar) → error con salida (importar el `.fig`) |

Línea para TASKS.md (si algo no llegara a hacerse, se marca aquí con su motivo):
`### 3.4 Importar Figma · core editor · spec 026` — `- [ ] Abrir un .fig completo con imágenes (ZIP/fig-kiwi, deflate y zstd propios; sin texto enriquecido, variables ni prototipos; imágenes > 3 MB recomprimidas o marcadores).` · `- [ ] Pegar capas copiadas de Figma (un insert; imágenes como marcadores).`

## Experiencia

### Abrir un `.fig`
1. «Documentos» › «Importar…» (o soltar el `.fig` sobre el canvas, con cualquier herramienta).
2. A los 300 ms sin terminar aparece «Convirtiendo «diseño.fig»…» (con varios: «Convirtiendo 2 de 3: «diseño.fig»…»); al pasar al envío, el mismo aviso dice «Importando «diseño.fig»…».
3. Al terminar, el documento nuevo está activo (el último, si eran varios), con sus páginas en la lista de páginas. Aviso: «Figma importado: «Design System» · 4 páginas» y, si hay avisos, « · 6 avisos» con la lista en el `tip`.
4. Nada se pierde del documento actual: importar siempre crea uno nuevo.

### Pegar desde Figma
1. En Figma, ⌘C sobre unas capas. En Jav, con el canvas enfocado, ⌘V.
2. Las capas aparecen en el centro de la vista, seleccionadas, en un lote «Pegar de Figma» (un ⌘Z las quita).
3. Si había imágenes o algo no admitido, un aviso lo dice. Si tarda más de 300 ms, «Pegando desde Figma…».

### Copy exacto
| Dónde | Texto |
|---|---|
| `data-tip` de «Importar…» | «Abre archivos .jav o .fig como documentos nuevos» |
| Progreso, conversión | «Convirtiendo «diseño.fig»…» / «Convirtiendo 2 de 3: «diseño.fig»…» |
| Progreso, envío | «Importando «diseño.fig»…» / «Importando 2 de 3: «diseño.fig»…» |
| Éxito `.fig` | «Figma importado: «Nombre»» + « · 1 página» / « · N páginas» + (si hay) « · 1 aviso» / « · N avisos» + (si el servidor descartó algo) « · N valores no válidos descartados» |
| Éxito, varios documentos | «3 documentos importados · abierto «Nombre»» (+ avisos y descartes sumados) |
| `tip` | «Avisos:» y una línea por aviso (máx. 20), «y N más»; con varios documentos, una cabecera «Nombre:» por documento |
| Error de archivo (aviso rojo) | «No se pudo importar «x.fig»: <motivo>» (varios: el formato de la 024) |
| Ignorados al soltar con `.fig` | «Se ignoró 1 archivo que no es un documento (.fig o .jav). Suéltalo por separado.» / «Se ignoraron N archivos que no son documentos (.fig o .jav). Suéltalos por separado.» |
| Progreso, pegar (> 300 ms) | «Pegando desde Figma…» |
| Pegado con avisos | «Pegado desde Figma · N avisos» (`tip` con la lista); sin avisos, sin aviso (la selección ya lo dice; la región `status` anuncia «Pegado desde Figma») |
| Error de pegado (aviso rojo) | «No se pudo pegar desde Figma: <motivo>» |

Motivos del `.fig` (en minúscula):
| Caso | Motivo | ¿Se lee? |
|---|---|---|
| `file.size` > 100 MB | «pesa más de 100 MB» | No |
| FigJam | «es un archivo de FigJam; solo se importan archivos de diseño de Figma» | Solo 8 bytes |
| Slides | «es una presentación de Figma Slides; solo se importan archivos de diseño de Figma» | Solo 8 bytes |
| ZIP sin `canvas.fig` | «no es un archivo de Figma (falta canvas.fig)» | Sí |
| ZIP roto, ZIP64, cifrado | «el ZIP está dañado o usa un formato que no se admite (cifrado o ZIP64)» | Sí |
| Diccionario zstd | «usa una compresión que no se admite (diccionario zstd)» | Sí |
| Bomba | «descomprimido ocupa más de 200 MB» | Sí (se corta al pasar) |
| Deflate/zstd/Kiwi dañados | «el archivo de Figma está dañado (esquema ilegible)» / «… (datos ilegibles)» / «… (compresión dañada)» | Sí |
| Demasiadas capas | «tiene más de 200 000 capas» | Sí |
| Sin páginas con contenido | «no tiene páginas que importar» | Sí |
| JSON > 24 MB | «el documento convertido es demasiado grande (más de 24 MB)» | Sí |
| Worker > 60 s | «la conversión tardó demasiado (más de 60 s)» | Sí |
| `arrayBuffer()` falla | «no se pudo leer el archivo» | — |
| Sin conexión (antes de leer) | «no hay conexión con el servidor» | No |
| Del servidor / envío | los de la 024 (`importDocumentText`) | — |

Motivos del pegado: «el contenido copiado no se pudo leer. Guarda una copia .fig (Archivo › Guardar copia local) e impórtala.» · «el contenido copiado pesa más de 24 MB» · «tiene más de 2000 capas; copia menos a la vez o importa el archivo .fig» · «no hay capas que pegar» · «la conversión tardó demasiado (más de 60 s)».

Avisos (agrupados, cada uno una vez con su cuenta; textos exactos, `N` ≥ 1 con singular cuando toca): los citados en D5–D10, más «N capas de un tipo no admitido se omitieron (tipos: STICKY, CONNECTOR…)» (como mucho 4 tipos), «N pinturas o efectos no admitidos se omitieron (vídeo, emoji, ruido o textura)», «N degradados de diamante se convirtieron en radiales», «N modos de fusión no admitidos se cambiaron a Normal», «N bordes con grosor distinto por lado: se usó el mayor», «N textos justificados se alinearon a la izquierda», «N capas ilegibles se omitieron», «Se importaron las 50 primeras páginas de N».

Accesibilidad: sin controles nuevos. Avisos por la región `status` de `ToastLayer`; errores con `role="alert"`. El worker no bloquea el hilo principal: el editor sigue respondiendo durante la conversión.

## Estados

| Estado | Qué se ve |
|---|---|
| Menú | Igual que la 024; solo cambia el `data-tip` de «Importar…». |
| Importando / pegando (≤ 300 ms) | Nada nuevo. |
| Convirtiendo (> 300 ms) | Aviso de progreso abajo (`duration: 0`, grupo `jav-import`); «Importar…» deshabilitado con «Ya se está importando un documento». El canvas sigue siendo usable. |
| Éxito sin avisos | Documento nuevo activo; aviso de éxito 4 s. |
| Éxito con avisos o descartes | Aviso 8 s con el `tip`. |
| Error | Aviso rojo; el documento activo no cambia. |
| Mixto (varios archivos) | Aviso de éxito con los que entraron y un aviso rojo con los que no. |
| Pegado | Capas nuevas seleccionadas; aviso solo si hay avisos (6 s). |
| Error de pegado | Aviso rojo; nada se inserta. |
| Sin conexión | «Importar…» deshabilitado (024). Soltar un `.fig` → «no hay conexión con el servidor» sin leerlo. Pegar sin conexión → `sendOps` ya avisa como hoy. |
| Ancho mínimo | Sin UI nueva: avisos con `truncate` y texto completo en `tip` (024). |
| Reduced motion | Ninguna animación nueva. |

## Diseño visual y movimiento
- Sin componentes ni clases nuevas. Cambia solo el `data-tip` y el `accept` del input de `TopBar.tsx`. Avisos con `pushToast` (`tone: "info"`, `group: "jav-import"` para documentos, `group: "figma-paste"` para pegar, `actions: []`) y `showError`.
- Marcadores de imagen: relleno sólido `#D9D9D9` (como el gris de Figma) en el documento importado; no es un token del editor porque es contenido del documento.
- Movimiento: ninguno nuevo. Menú y avisos ya usan `animate-pop-in` con `motion-reduce:animate-none`. El canvas no anima nada al cambiar de documento ni al pegar.

## Técnico

### Núcleo (`src/core`, puro)
- `core/compress/inflate.ts`, `core/compress/zstd.ts` (nuevos, T1): D2.
- `core/figma/zip.ts`, `core/figma/kiwi.ts`, `core/figma/figArchive.ts`, `core/figma/figClipboard.ts` (nuevos, T2): D3, D4, D10. Topes en `FIG_LIMITS` (`figArchive.ts`): `maxFileBytes` 100 MB, `maxZipEntries` 10 000, `maxCanvasBytes` 100 MB (descomprimido), `maxSchemaBytes` 2 MB, `maxMessageBytes` 200 MB, `maxImageBytes` 32 MB, `maxImages` 500, `maxChunks` 8.
- `core/figma/figTypes.ts`, `figPaints.ts`, `figText.ts`, `figGeometry.ts` (nuevos, T4): `KiwiValue`, `FigNode`, `FigMessage`, `toFigMessage`, lectores defensivos; D8a, D9a, geometría de D6.

```ts
// figPaints.ts
export interface FigImages { get(hash: string): { src: string; width: number; height: number } | null }
export interface PaintContext { w: number; h: number; images: FigImages; budget: { chars: number }; warn: (key: WarningKey, detail?: string) => void }
export function figFills(paints: unknown, ctx: PaintContext): Paint[];
export function figStrokes(node: FigNode, ctx: PaintContext): Stroke[];
export function figEffects(effects: unknown, warn: PaintContext["warn"]): { shadows: Shadow[]; blur?: number; backdropBlur?: number };
export function figBlend(mode: unknown, warn: PaintContext["warn"]): BlendMode | undefined;
export function figColor(c: unknown, opacity?: number): string | null;
// figText.ts
export function figTextProps(node: FigNode, warn: PaintContext["warn"]): Partial<NodeProps>;
export function figFont(family: string): { family: string; substituted: boolean };
// figGeometry.ts
export function commandsToPaths(blob: Uint8Array): SubPath[] | null;
export function geometryPath(node: FigNode, blobs: Uint8Array[], which: "fill" | "stroke"): { paths: SubPath[]; fillRule: FillRule; viewBox: [number, number, number, number] } | null;
// figTypes.ts
export type WarningKey = "multiStyleText" | "fontSubstituted" | "imageMissing" | "imageBudget" | "instanceDetached" | "instanceEmpty" | "booleanFlattened" | "diamond" | "unsupportedPaint" | "unsupportedType" | "lumaMask" | "maskFailed" | "gridLayout" | "pagesCapped" | "nodesCapped" | "tooDeep" | "pathTooComplex" | "blend" | "strokeSides" | "justified" | "unreadable" | "orphans" | "transform" | "fillsCapped" | "textTrimmed" | "pasteImages";
export class Warnings { add(key: WarningKey, detail?: string): void; list(max?: number): string[] } // copy exacto aquí
```
- `core/figma/figConvert.ts`, `figTree.ts`, `figTransform.ts`, `figComponents.ts` (nuevos, T3): D5, D6, D7, D8b, montaje del documento y del pegado.

```ts
// figConvert.ts
export const FIG_CONVERT_LIMITS = { maxNodeChanges: 200_000, maxNodes: 20_000, maxPasteNodes: 2000, maxDepth: 64, maxPages: 50, maxPoints: 500_000, imageBudgetChars: 16_000_000, maxWarnings: 20, maxDocChars: 24 * 1024 * 1024 } as const;
export function figImageUses(message: FigMessage): Map<string, number>;
export interface FigDocumentResult { doc: JavDocument; warnings: string[]; stats: { pages: number; nodes: number; images: number; placeholders: number } }
/** Lanza FigImportError («no tiene páginas que importar», «tiene más de 200 000 capas»). Ids con newId propio (documento nuevo). `now` = ISO de meta. */
export function figToDocument(message: FigMessage, opts: { name: string; images: FigImages; now: string }): FigDocumentResult;
/** Sin ids (los pone el editor). Lanza FigImportError («no hay capas que pegar», «tiene más de 2000 capas…»). */
export function figToPasteNode(message: FigMessage, opts: { x: number; y: number }): { node: NodeInput; warnings: string[]; nodes: number };
```
- Nombres de capa y de página: `oneLine` y ≤ 60; nunca se usan como instrucciones ni como HTML.

### Editor
- `editor/services/figWorker.ts` (nuevo, T5): punto de entrada del worker (`self.onmessage`); pide `{ id, kind: "file", bytes: ArrayBuffer, fileName }` o `{ id, kind: "paste", html }`; responde `{ id, ok: true, kind: "file", json, name, warnings, stats }`, `{ id, ok: true, kind: "paste", node, warnings, nodes }` o `{ id, ok: false, error }` (solo el motivo de `FigImportError`/`DecompressError`; otra excepción → «el archivo de Figma está dañado (datos ilegibles)»). Fichero de archivo: `readFigFile` → `figImageUses` → `prepareFigImages` → `figToDocument` → `JSON.stringify` → si > 24 MB, error. No importa `state/` ni `net.ts`.
- `editor/services/figImages.ts` (nuevo, T5): D9b, `prepareFigImages(images, uses): Promise<FigImages>`.
- `editor/services/figClient.ts` (nuevo, T5): `convertFigFile(bytes, fileName)` y `convertFigPaste(html)`: crea `new Worker(new URL("./figWorker.ts", import.meta.url), { type: "module" })`, transfiere el `ArrayBuffer`, 60 s → `terminate()` y error; siempre `terminate()` al acabar.
- `editor/state/importFig.ts` (nuevo, T5): `MAX_FIG_FILE_BYTES`, `splitFigFiles`, `importFigFile(file)` (tamaño y conexión antes de leer, `arrayBuffer()`, `convertFigFile`, `importDocumentText(json, name)`), `isImportingFig`/`onImportingFig`, `pasteFigma(html, at)` (`convertFigPaste` → ids → `sendOps` «Pegar de Figma» → selección), `pastedFigmaHtml(data)`, resúmenes y copy de «Experiencia» (funciones puras exportadas para las pruebas).
- `editor/state/importDocuments.ts` (nuevo, T5): `importDocumentFiles(files, source)` (D11: de uno en uno, progreso, un resumen), `isImportingDocuments`/`onImportingDocuments`.
- `editor/state/importFiles.ts` (T5, aditivo): bloque al principio de `insertDroppedFiles` (D11).
- `editor/app/App.tsx` (T5, aditivo): paso 2b de `onPaste`.
- `editor/app/TopBar.tsx` (T5, aditivo): `accept`, `data-tip`, `onChange` → `importDocumentFiles`, ocupado con `isImportingDocuments`.
- **No se tocan**: `net.ts` (se usa `importDocumentText` tal cual), `store.ts`, `Canvas.tsx` (ya llama a `insertDroppedFiles`), `importJav.ts` (se reutilizan sus exportaciones; si hace falta su flujo por archivo, `importDocuments.ts` llama a `importJavFiles([file], "menu")`, que ya resume y avisa por su cuenta — **preferido**: componer los resúmenes en `importDocuments.ts` con `readJavFile` + `importDocumentText` + `importSummary`, ya exportados).

### Servidor
- **Ningún cambio.** `doc:import` (024) y `applyOps` validan lo convertido. `server/http/static.ts` no cambia: la CSP ya permite el worker del mismo origen (`script-src 'self'`; Vite emite el worker en `assets/`).

### Seguridad (jav-security)
- [x] **Red**: ningún endpoint ni mensaje WS nuevo; el worker no hace `fetch` (nada del archivo es URL: `fileKey`, enlaces, URLs de imágenes y de fuentes se ignoran); las imágenes solo salen del propio ZIP. El estado `fig-import-hostile` registra las peticiones de la página y exige cero nuevas.
- [x] **Procesos y disco**: ninguno. El ZIP vive en memoria; sus nombres nunca son rutas. Nada se escribe salvo el documento, que escribe `DocStore` como en la 024.
- [x] **Dato hostil y topes antes de trabajar**: 100 MB por archivo (`file.size`, sin leer), 8 bytes para decidir, ZIP con ≤ 10 000 entradas y límites comprobados contra el buffer, CRC-32, descompresión con tope de salida que corta en el acto (también por `Frame_Content_Size` declarado), varuint acotados, profundidad 64, strings 1 MB, arrays ≤ bytes restantes, 30 M valores, 200 000 capas, 20 000 nodos, 500 000 puntos, 500 imágenes, 32 MB por imagen, presupuesto de imágenes 16 M caracteres, documento ≤ 24 MB, worker con 60 s y `terminate()`.
- [x] **Prototipos**: objetos de Kiwi con `Object.create(null)`; nombres del esquema con lista blanca y sin `__proto__`/`constructor`/`prototype`; nada de `eval`/`new Function`.
- [x] **Inyección en contenido**: nada del archivo va como HTML ni `dangerouslySetInnerHTML`; el HTML del portapapeles solo se recorre con `indexOf` para sacar el base64 (nunca se inserta en el DOM ni se parsea con `DOMParser`). Colores con `isSafeColor`, `src` con `isSafeSrc` + `sniffImage` (solo raster; SVG nunca), fuentes del catálogo o Inter (`isSafeFont`), nombres con `oneLine` ≤ 60. Luego el servidor vuelve a validar todo (`validateDocument` + `repairDocument`; `applyOps` con zod + `safe.ts`).
- [x] **Imágenes**: las decodifica el navegador dentro del worker (`createImageBitmap`), la misma superficie que pegar una imagen hoy; tamaño y lado acotados antes y después.
- [x] **Agentes**: sin herramienta MCP (D12), sin cambios en `toolsFor`; el `.fig` entra firmado «Tú» por `doc:import` y el pegado por `ops` del editor. Nombres de capas y textos importados son datos que los agentes leerán: mismas reglas que cualquier documento.
- [x] **Dependencias**: ninguna nueva (D13).
- Riesgo residual aceptado: un `.fig` válido pero malicioso entra como documento (igual que un `.jav`), ya validado por `safe.ts`.

### Rendimiento
- Todo en el worker: el hilo principal solo lee el archivo, envía bytes transferidos (sin copia) y recibe el JSON. Objetivo orientativo en un portátil actual: `.fig` de 10 000 capas (zstd, sin imágenes) < 3 s de conversión; lo mide `fig-import-perf` (ms en `report.json`, sin umbral que haga fallar).
- Memoria transitoria del worker ≈ archivo + descomprimido + valores Kiwi + documento (para 100 MB de entrada, del orden de 500 MB en el peor caso permitido): se libera al terminar el worker. Kiwi devuelve `byte[]` como vistas, sin copiar.
- Inflate y zstd sobre `Uint8Array` con salida que crece por duplicación hasta el tope (o reservada si el tamaño viene declarado).

### Riesgos
- **Nombres de campo de Figma (a verificar)**: el formato no es público y cambia. La conversión lee por **nombre** con valores por defecto y nunca falla por un campo que falte: lo peor es una capa con menos propiedades. Cada mapeo dudoso está aislado (`parentMatrix`, `figEffects` para el `/2` del desenfoque, `commandsToPaths`). Prueba manual obligatoria con un `.fig` real antes de cerrar la tarea (abajo).
- **Portapapeles sin esquema**: si se confirma que el buffer no trae esquema, el pegado da su error con salida. Arreglarlo exigiría un esquema fijo de terceros (Pregunta abierta 2).
- **Documentos grandes**: el tope de 24 MB del WS limita imágenes; los marcadores lo dicen. Pregunta abierta 1.
- **Vite y workers en el escritorio**: el worker sale como archivo de `assets/` y lo sirve `serveStatic`; `ui-shots` y `npm start` lo comprueban (el estado `fig-import-menu` falla si el worker no arranca).
- **`ui-shots` comparte página entre estados**: los de importar cambian el documento activo; su `after` vuelve al documento de partida (`openDocument`), como en la 024.

## Tareas

Restricciones del entorno (obligatorias para todos; cópialas tal cual):
- Solo cambios **ADITIVOS y acotados** (bloques nuevos, sin reordenar ni reformatear) en archivos compartidos: `src/editor/state/importFiles.ts`, `src/editor/app/App.tsx`, `src/editor/app/TopBar.tsx`, `scripts/ui-shots.ts`, `AGENTS.md`, `TASKS.md`, `.claude/skills/*`. La lógica nueva va en módulos **NUEVOS**.
- Puertos solo 4800–4899 (para esta spec, `--port 4862`). No ejecutes la suite completa de `ui-shots`: solo `--states <los de esta spec> --port 4862 --out .factory/shots/spec026`.
- Pruebas `node:test` en `tests/` espejo de `src/`. Ningún `.fig` real ni con copyright en el repositorio: solo fixtures sintéticos de `tests/helpers/figFixtures.ts`. `npm run typecheck && npm test` verdes al terminar cada tarea.
- `core` sin `node:`, DOM ni React (`tests/architecture.test.ts`); `node:zlib` solo en `tests/`.
- Ningún archivo en dos tareas de la misma fase.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Fase |
|---|---|---|---|---|
| T1 | security | Inflate (stored, fijo, dinámico, zlib) y zstd completo sin diccionarios (D2); topes de salida; pruebas de ida y vuelta contra `node:zlib` (niveles 1, 3, 19; datos aleatorios, repetitivos y vacíos; varios marcos y skippable) y hostiles (bomba declarada y no declarada, códigos inválidos, distancias fuera de rango, truncados, bloque reservado, diccionario). **Excepción de tamaño** (≈ 900 líneas): algoritmo cerrado del RFC; partirlo crearía un contrato interno sin valor. | `src/core/compress/inflate.ts`, `src/core/compress/zstd.ts`, `tests/core/compress/inflate.test.ts`, `tests/core/compress/zstd.test.ts` (nuevos) | A |
| T4 | ux | Tipos y lectores defensivos, avisos con su copy, pinturas, bordes, efectos, fusión, texto y fuentes, geometría de `commandsBlob` (D6 geometría, D8a, D9a); pruebas con objetos literales. | `src/core/figma/figTypes.ts`, `src/core/figma/figPaints.ts`, `src/core/figma/figText.ts`, `src/core/figma/figGeometry.ts`, `tests/core/figma/figPaints.test.ts`, `tests/core/figma/figText.test.ts`, `tests/core/figma/figGeometry.test.ts` (nuevos) | A |
| T2 | security | ZIP mínimo, Kiwi genérico, `fig-kiwi` y portapapeles (D3, D4, D10 extracción) + **codificador Kiwi y constructores de fixtures** para todo el equipo (esquema sintético con los nombres de «Hechos», mensajes, ZIP stored/deflate, `canvas.fig` deflate/zstd, HTML de portapapeles); pruebas, incluidas las hostiles (EOCD falso, offsets fuera, ZIP64, cifrado, CRC, varuint de 6 bytes, `__proto__` en el esquema, recursión 65, array enorme declarado, string sin terminar, id de campo desconocido, FigJam/Slides). | `src/core/figma/zip.ts`, `src/core/figma/kiwi.ts`, `src/core/figma/figArchive.ts`, `src/core/figma/figClipboard.ts`, `tests/helpers/figFixtures.ts`, `tests/core/figma/zip.test.ts`, `tests/core/figma/kiwi.test.ts`, `tests/core/figma/figArchive.test.ts`, `tests/core/figma/figArchive.security.test.ts`, `tests/core/figma/figClipboard.test.ts` (nuevos) | B (T1; usa `KiwiValue`/`toFigMessage` de T4) |
| T3 | ux | Árbol, páginas, orden, transformaciones, tipos de nodo, máscaras, auto layout, componentes e instancias (fieles/separadas), presupuesto de imágenes, montaje de `JavDocument` y del pegado, topes (D5, D6, D7, D8b, D9b presupuesto, D10 conversión); pruebas con mensajes literales (sin Kiwi) y una prueba de extremo a extremo `readFigFile`→`figToDocument`→`validateDocument` sin descartes. | `src/core/figma/figConvert.ts`, `src/core/figma/figTree.ts`, `src/core/figma/figTransform.ts`, `src/core/figma/figComponents.ts`, `tests/core/figma/figConvert.test.ts`, `tests/core/figma/figTransform.test.ts`, `tests/core/figma/figComponents.test.ts`, `tests/core/figma/figConvert.e2e.test.ts` (nuevos) | B (T4; el e2e también T2: se escribe al final de la fase) |
| T5 | ux | Editor: worker, cliente, imágenes, flujo de importar y pegar, enrutado de documentos, enganches aditivos en soltar, pegar y menú (D1, D9b, D10, D11) y copy; pruebas de funciones puras. | `src/editor/services/figWorker.ts`, `src/editor/services/figClient.ts`, `src/editor/services/figImages.ts`, `src/editor/state/importFig.ts`, `src/editor/state/importDocuments.ts` (nuevos), `src/editor/state/importFiles.ts`, `src/editor/app/App.tsx`, `src/editor/app/TopBar.tsx` (aditivos), `tests/editor/state/importFig.test.ts`, `tests/editor/state/importDocuments.test.ts` (nuevos), `tests/editor/state/importFiles.test.ts` (solo casos nuevos) | C (T2, T3) |
| T6 | ui | Estados de `ui-shots`, revisión de capturas y reduced motion, prueba manual con un `.fig` real (abajo) y documentación: AGENTS.md («Arquitectura»: `core/compress`, `core/figma`, worker; «Convenciones»: importar Figma; «Seguridad»: topes), TASKS.md (3.4 con su commit, o la línea de «Viabilidad» con lo que falte), skills jav-app-ux (importar `.fig` y pegar de Figma), jav-security (fila de la tabla), jav-motion (sin animaciones nuevas). | `scripts/ui-shots.ts`, `AGENTS.md`, `TASKS.md`, `.claude/skills/jav-app-ux/SKILL.md`, `.claude/skills/jav-security/SKILL.md`, `.claude/skills/jav-motion/SKILL.md` (aditivos) | D (T5) |

**Fase A en paralelo: T1, T4 · Fase B en paralelo: T2, T3 · Fase C: T5 · Fase D: T6.**

Notas del reparto:
- T2 y T3 no comparten archivo: T3 trabaja sobre `FigMessage` (de T4) y no necesita Kiwi salvo en su prueba e2e, que importa `tests/helpers/figFixtures.ts` de T2 y se escribe cuando T2 esté fusionada (dentro de la fase B).
- `figTypes.ts` es de T4: si T2 o T3 necesitan un campo más en `FigNode` o una `WarningKey` nueva, lo piden y T4 (o el director) lo añade en un commit aditivo antes de fusionar la fase B.
- El copy de los avisos vive en `Warnings` (T4); el de errores y del editor, en `figArchive.ts`/`figConvert.ts` (motivos) e `importFig.ts` (frases completas).
- T1 supera las ~300 líneas a propósito (ver su fila). El resto cabe en ~300–500 líneas por tarea porque cada una son módulos nuevos de lógica pura con pruebas.

### Estados de `scripts/ui-shots.ts` (T6)
Fixtures construidos en Node con `tests/helpers/figFixtures.ts` (esquema sintético + mensaje + ZIP/zstd), validados antes con `readFigFile` + `figToDocument` + `validateDocument`. El archivo se entrega al input `input[data-jav-import="jav"]` con `DataTransfer` o al canvas con el `drop23` de la spec 023; el pegado, con un `ClipboardEvent("paste")` sintético cuyo `clipboardData` trae `text/html`. Registran `doc:import` y `ops` del socket y **todas las peticiones de red** de la página. `after`: cerrar avisos y volver al documento de partida.
- `fig-import-menu`: `diseño.fig` (ZIP stored; mensaje en zstd, esquema en deflate): 2 páginas («Portada», «Componentes»), frame con auto layout horizontal (gap, padding, hug, un hijo `fill`, uno absoluto), texto Inter y otro «Roboto Mono», rect con imagen PNG del ZIP → `image`, vector con `fillGeometry`, estrella, polígono, línea, elipse con degradado radial, frame girado 30° y volteado, componente + instancia fiel + instancia redimensionada. Capturas `-open` (menú con el nuevo `data-tip`), `-done` (aviso «Figma importado: «Diseño» · 2 páginas · N avisos»), `-page2`, `-layers` (Capas con tipos), `-instance` (Inspector de la instancia fiel con «Componente»). Un solo `doc:import`; el documento activo es el nuevo.
- `fig-import-drop`: suelta `antiguo.fig` (fig-kiwi en bruto con deflate) + `notas.txt`: se importa solo el `.fig`, aviso de ignorados «Se ignoró 1 archivo que no es un documento (.fig o .jav). Suéltalo por separado.»; después `diseño.fig` + `otro.jav` en un gesto: dos `doc:import` en orden, «2 documentos importados · abierto «…»».
- `fig-import-images`: imagen de 5 MB (8000 × 6000 px) recomprimida a WebP ≤ 3 MB; hash sin archivo → marcador; muchas imágenes que pasan los 16 M caracteres → marcadores y el aviso; captura `-tip`.
- `fig-import-error`: uno a uno, FigJam, Slides, ZIP sin `canvas.fig`, ZIP64, `canvas.fig` con Kiwi truncado, bomba zstd (marco que declara 1 GB) y archivo de 100 MB + 1 byte: cada uno con su motivo exacto, **sin** `doc:import`, el documento activo no cambia (captura `-alert` del primero).
- `fig-import-hostile`: nombres de capa con `<script>`, colores fuera de rango, `__proto__` como nombre de campo en un esquema (rechazado), texto con 2 MB, `fileKey` en `figmeta`: ninguna petición de red nueva, ningún nodo con HTML, nombres de una línea ≤ 60.
- `fig-paste`: pega HTML de Figma con 3 capas (una con imagen): un lote «Pegar de Figma» con **una** op `insert` (grupo «Pegado de Figma»), selección, aviso de imágenes; ⌘Z lo quita entero (captura `-done`, `-undo`).
- `fig-paste-error`: base64 roto, 2001 capas, buffer sin esquema: cada uno con su motivo exacto y sin ops.
- `fig-import-perf`: 10 000 capas en zstd sin imágenes: ms de conversión (worker) y hasta `doc:imported` en `report.json`.

### Pruebas mínimas (`node:test`)
- **T1**: ida y vuelta contra `node:zlib` (`deflateRawSync`, `deflateSync`, `zstdCompressSync` con niveles 1, 3 y 19; 0 bytes, 1 byte, 1 MB aleatorio, 5 MB repetitivo, texto); bloques stored, fijos y dinámicos; zstd con bloques raw, RLE y comprimidos, literales de 1 y 4 flujos, modos de secuencias predefinido/RLE/FSE/repetir (forzados con datos y niveles distintos), varios marcos y skippable; tope de salida exacto (N pasa, N + 1 falla) también con `Frame_Content_Size` declarado mayor que el tope sin decodificar; cada mensaje de error exacto.
- **T2**: ida y vuelta del codificador de pruebas para cada tipo Kiwi (varuint en 1–5 bytes, zigzag negativo, float 0/denormal/negativo, string UTF-8 de 4 bytes, `byte[]`, arrays, struct, message con campos ausentes, enum desconocido, int64 seguro e inseguro); `decodeKiwiSchema` con todos sus errores; topes de `KIWI_LIMITS` (cada uno: límite pasa, límite + 1 falla); ZIP stored y deflate, CRC mal, entradas repetidas, nombres de imagen en mayúsculas; `sniffFig` (cada prelude, ZIP, PNG, vacío); `readFigCanvas` con deflate en bruto, zlib y zstd; trozos de más ignorados; `extractFigmaClipboard` (con y sin `figmeta`, espacios dentro del base64, sin cierre, > 24 MB, prefijo que no es `fig-kiwi`).
- **T3**: orden por `position` (incluidas posiciones iguales y caracteres no ASCII), `REMOVED`, huérfanos, ciclo; transformaciones (0°, 90°, 30°, volteos, dentro de grupo y de frame; centro conservado ±0,01); cada tipo de la tabla de D6; máscara al principio, en medio y no admitida; auto layout (cada mapeo y `GRID`); instancia fiel con overrides de texto y relleno (anidados `a/b`), redimensionada → separada con `derivedSymbolData`, con intercambio → separada, sin componente → vacía; presupuesto de imágenes por uso; topes de 20 000, 2000 y 64; e2e: documento que pasa `validateDocument` sin `repairDocument` y JSON ≤ 24 MB.
- **T4**: color y opacidad a hex; lineal horizontal, vertical y a 45° (ángulo y paradas recolocadas), radial descentrado, angular, diamante (aviso), imagen con cada `imageScaleMode` y sin imagen (marcador); orden de capas invertido; tope de 8; fusiones; bordes (alineación, discontinuo, lados); sombras, desenfoques (/2) y topes; texto (cada peso, itálica, unidades de `lineHeight` y `letterSpacing`, auto resize, mayúsculas, varios estilos → aviso); fuentes exactas, cercanas y a Inter; `commandsToPaths` (cada orden, cuadrática → cúbica, datos cortos, orden desconocida, NaN); `Warnings` con singular/plural y tope de 20.
- **T5**: `splitFigFiles` por contenido (un `.fig` llamado `.png` va a Figma; un PNG llamado `.fig`, no; ZIP cualquiera, a Figma); `MAX_FIG_FILE_BYTES` + 1 nunca se lee (`FileLike` cuyo `arrayBuffer()` lanza); sin conexión no lee; resúmenes y copy exacto (uno, varios, con avisos, con descartes); `pastedFigmaHtml`; asignación de ids a todo el subárbol sin repetir con el documento; `importDocumentFiles` enruta `.fig` y `.jav` y respeta el tope de 10 y el ocupado; en `importFiles.test.ts`, un gesto con `.fig` no llama a `insertImages` ni importa SVG.

### Prueba manual con un `.fig` real (T6, no se guarda nada en el repo)
1. En Figma, un archivo propio de prueba (no de terceros) con dos páginas, auto layout, un componente con dos variantes y tres instancias (una redimensionada), un texto en Inter y otro en una fuente que no sea de Google, una imagen grande (> 3 MB), un vector, una booleana y una máscara. «Archivo › Guardar copia local…» → `prueba.fig`.
2. En Jav (navegador y escritorio): «Importar…» → `prueba.fig`. Comparar cada página con Figma a ojo (posiciones ±1 px, colores, textos) y anotar en el informe de T6 qué campos «a verificar» se confirmaron o hubo que corregir (`parentMatrix`, `/2` del desenfoque, `commandsBlob`, nombres de imagen, `derivedSymbolData`).
3. En Figma, copiar tres capas; en Jav, ⌘V. Anotar si el buffer traía esquema (si no, el error de D10 debe salir tal cual).
4. Si algún hecho resulta distinto, el arreglo va en el módulo aislado correspondiente y en esta spec («Hechos»).

## Criterios de aceptación
- [ ] «Importar…» y soltar abren un `.fig` ZIP (esquema deflate, mensaje zstd) y uno `fig-kiwi` en bruto (deflate) como documentos nuevos y activos, con sus páginas y el aviso exacto (`fig-import-menu`, `fig-import-drop`).
- [ ] Frames, secciones, grupos, rect, elipse, línea, estrella, polígono, vectores, booleanas, textos, imágenes, componentes e instancias salen como en D6/D7; transformaciones con giro y volteo conservan el centro (±1 px); auto layout, constraints, clip y máscaras se respetan (pruebas de T3/T4, capturas).
- [ ] Una instancia del mismo tamaño que su componente sale como `instance` con sus overrides; una redimensionada o con intercambio sale separada y con el aviso.
- [ ] Las imágenes del ZIP entran como `data:` ≤ 3 MB (recomprimidas si hace falta); las que faltan o no caben son marcadores con su aviso; el documento enviado nunca pasa de 24 MB (`fig-import-images`).
- [ ] Pegar capas de Figma crea **un** lote con **una** op `insert`, seleccionada, que un ⌘Z quita; las imágenes son marcadores con su aviso (`fig-paste`).
- [ ] Cada error de la tabla de «Copy exacto» sale con su texto, no cambia el documento activo y no envía nada al servidor (`fig-import-error`, `fig-paste-error`).
- [ ] Ningún archivo provoca peticiones de red, HTML en el documento, claves `__proto__` ni bloqueo de la interfaz; una conversión de más de 60 s se corta (`fig-import-hostile`, `figArchive.security.test.ts`).
- [ ] Cada tope de D2–D11 tiene su prueba (límite pasa, límite + 1 falla).
- [ ] `core` sigue sin `node:`, DOM ni React; no hay dependencias nuevas en `package.json`.
- [ ] Ningún cambio en el servidor; `messages.import.test.ts` y las pruebas de la 024 siguen verdes; `.jav` se sigue importando igual (estados `import-jav-*` sin cambios).
- [ ] Ninguna animación nueva; reduced motion igual que antes.
- [ ] `npm run typecheck && npm test` verdes; `npx tsx scripts/ui-shots.ts --port 4862 --out .factory/shots/spec026 --states fig-import-menu,fig-import-drop,fig-import-images,fig-import-error,fig-import-hostile,fig-paste,fig-paste-error,fig-import-perf` sale con 0.
- [ ] Prueba manual con un `.fig` real hecha y anotada (qué «a verificar» se confirmó).
- [ ] AGENTS.md, TASKS.md y las skills jav-app-ux, jav-security y jav-motion lo describen (solo bloques añadidos).

## Preguntas abiertas
Ninguna bloqueante. Reversibles (decididas arriba, se pueden revisar después sin migración):
1. **Imágenes repetidas y tope de 24 MB** (D9b): una tabla de imágenes por documento (`doc.images[id]` + `src: "image:<id>"`) quitaría la repetición y permitiría documentos con muchas fotos; es un cambio de modelo, render y exportación, para otra spec.
2. **Portapapeles sin esquema** (D10): si la prueba manual confirma que no lo trae, la alternativa sería un esquema fijo; habría que escribirlo nosotros desde la descripción (no copiar el de terceros) y versionarlo.
3. **`jav_import_figma`** (D12): con un `worker_threads` en el servidor y los mismos topes, si se pide.
4. **Texto enriquecido**: Jav necesitaría tramos de estilo en `text`; con eso, `characterStyleIDs` se traduciría directo.

Fuentes del formato consultadas: [evanw/kiwi](https://github.com/evanw/kiwi) (`js/bb.ts`, `js/binary.ts`), [fig-reader](https://github.com/AzazelN28/fig-reader), [Grida · .fig Format](https://grida.co/docs/wg/feat-fig/), [Grida · copy paste figma](https://grida.co/docs/editor/features/copy-paste-figma), [easylogic · .fig header](https://easylogic.medium.com/7252bef141da), [openfig-core](https://socket.dev/npm/package/openfig-core/diff/0.3.0), [agent-native · import-figma-clipboard](https://cdn.jsdelivr.net/npm/@agent-native/core@0.124.6/corpus/templates/design/actions/import-figma-clipboard.ts), [Simon Willison · the web's clipboard](https://simonwillison.net/2024/Sep/19/the-webs-clipboard), RFC 1950/1951, RFC 8878.

## Prueba manual con `.fig` reales (2026-11-01)

Cinco UI kits reales de la comunidad (4,9 MB a 193 MB, versiones de `fig-kiwi` actuales, ZIP con `canvas.fig`, `meta.json`, `thumbnail.png` e `images/<sha1>`), por el camino real: «Importar…» del editor en Chrome (worker, recompresión WebP, `doc:import`) y, aparte, en Node (`readFigFile` → `figToDocument` → `validateDocument`).

- **Resultado:** los cinco importan; documentos válidos sin reparaciones, ≤ 24 MB; 0,2–1,5 s de lectura y conversión en Node, 7,9 s de punta a punta para el de 72 MB en el navegador. La portada importada coincide con la miniatura que guarda Figma (posiciones, textos, logos, imágenes, degradados, píldoras).
- **Fallos que encontró y se corrigieron:**
  - `KIWI_LIMITS.maxValues` (4 M tras la revisión de seguridad) rechazaba hasta el de 4,9 MB: los reales traen 6–17 M valores con peso y hasta 2,3 M objetos. Ahora 24 M valores y un tope aparte de **3 M objetos**, que es lo que acota la memoria (la bomba de objetos vacíos sigue cortándose).
  - `uint64`/`int64` fuera de `MAX_SAFE_INTEGER` en datos reales: se leen como texto decimal exacto en vez de fallar.
  - Tope por archivo de 100 MB → **256 MB** (un kit real pesa 193 MB); `canvas.fig` descomprimido hasta 200 MB.
  - Vectores sin geometría precalculada salían como «capas ilegibles» (790–2270 por archivo): son vectores sin relleno ni borde visibles, que Figma no pinta; ahora se omiten sin aviso.
  - Imágenes presentes en el ZIP pero sin preparar se avisaban como «no estaban en el archivo»; ahora cuentan como «no cabían».
- **Puntos «a verificar» confirmados:** `commandsBlob` (0 fallos en ~7300 geometrías), nombres de imagen `images/<sha1>` en minúsculas, transformaciones relativas al padre (posiciones correctas en las portadas) y degradados lineales con su matriz (franja del degradado en su sitio).
- **Límites que se ven con archivos reales (avisados, sin cambio):** los kits grandes pasan de 20 000 capas y se recortan; fuentes que no son de Google (Satoshi, SF Pro…) pasan a Inter y algunos títulos parten distinto; imágenes repetidas agotan el presupuesto de 16 M caracteres y salen como marcadores; textos con varios estilos usan el primero.
