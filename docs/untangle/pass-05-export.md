# Pasada 5 · Exportación

Alcance: `src/core/export/` (`exportReact.ts` 1743 líneas, `exportHtml.ts`, `shareHtml.ts`, `code.ts`) y su relación
con `src/core/render/` (el lienzo).

Red de seguridad: además de `legacy-exports.json` (tres salidas de un documento antiguo, sin instancias, variantes,
vectores ni máscaras) y `scripts/check-react-export.ts` (compilación real con Vite + Tailwind v4), esta pasada añade
`scripts/untangle-export-golden.ts`: exporta todos los kits y demos (105 salidas, ≈ 42 MB, en los tres formatos de
código, documento completo y fragmento, más el HTML de siempre) y la foto de antes y después se compara byte a byte.
**Resultado: idéntico tras cada cambio.**

## Arreglos (cada uno encima de los problemas que resuelve)

- **F1 · Primitivas de CSS compartidas (`render/cssPrimitives.ts`)**: `px`, `blendOf`, `legacyEdges`, `simpleFill`,
  `isInset`. Las usan el lienzo (`style.ts`, `paint.ts`) y los exportadores.
  - `px` estaba 3 veces; la validación de modo de fusión, 5 (`paint.ts`, dos en línea en `style.ts`, `exportHtml.ts`,
    `exportReact.ts`); `legacyEdges`, `simpleFill` e `isInset`, 2 cada una («byte a byte» en ambos comentarios).
  - `inlineCss` de `exportReact.ts` era el cuerpo exacto de `cssText` de `style.ts`.
- **F2 · `INSTANCE_ROOT_PROPS` derivada de `INSTANCE_PROPS`** (`render/resolve.ts`) menos lo que coloca `sized`: una
  propiedad visual nueva de instancia ya no puede llegar al lienzo y perderse en el TSX exportado.
- **F3 · Reglas compartidas entre exportadores HTML y React**: `DEFAULT_PAGE_BACKGROUND` (el `#f4f3ef` estaba en 4
  sitios, también en `shareHtml.ts`), `EXTERNAL_LINK_ATTRS`/`isExternalHref` (la reescritura de `shareHtml.ts` dependía
  del texto exacto), `OMITTED_LINK_NOTE`; la rama de vectores de `exportHtml.ts` usa `isVector` en vez de listar
  `path`/`polygon`/`star`.

## Diferencias de comportamiento encontradas (sin tocar: cambiarían la salida)

- **Espacios en blanco del texto**: el TSX decide `whitespace-nowrap` con `(node.width ?? "hug") === "hug" &&
  node.maxWidth === undefined` (`exportReact.ts` ~823); el lienzo, con el ancho ajustado al grupo y
  `sizeLimits(node).maxW` (`style.ts:213`). Difieren con un `maxWidth` no numérico y con un texto `fill` dentro de un grupo.
- **Interletraje con variable**: el TSX emite `tracking-*` aunque la variable valga 0; el lienzo lo omite.
Las dos son candidatas a arreglo con su propia prueba y una foto nueva aceptada a propósito.

## Fuera de esta pasada (anotado)

- `exportReact.ts` sigue en ~1700 líneas: separar tokens/tema, `Builder` (nodo → clases) y `Generator` (marcado,
  componentes, variantes) en archivos es mecánico, pero cada decisión de CSS del `Builder` duplica una de
  `nodeStyle` (posición/tamaño, flex, padding, texto, grupo, vectores): el arreglo de fondo es un modelo intermedio
  de estilo común a lienzo y exportación, no partir el archivo.
- Copias internas de `exportReact.ts`: el objeto `sized` de la instancia (2), la raíz de componente en
  `componentSource` y `variantRoot`, el nombre automático de props de texto en `spec` y `propSpec`.
- Acoplamiento por formato de texto: `shareHtml.ts` exige que `exportHtmlCode` empiece con un `<div>` concreto y
  reconoce los `<i data-lucide>` por expresión regular; `omitFontData.ts` reconoce `@font-face` por expresión regular.
