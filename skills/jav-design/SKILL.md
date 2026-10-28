---
name: jav-design
description: Diseña pantallas, componentes y sistemas visuales en Jav Design (canvas local con MCP `jav-design`). Úsalo cuando el usuario pida diseñar, maquetar o iterar UI "en Jav", "en Jav Design" o en el canvas, o cuando estén disponibles las herramientas jav_*.
---

# Jav Design

Jav Design es el canvas de diseño local del usuario. Tú diseñas a través de las herramientas MCP `jav_*`; el usuario ve cada cambio en vivo en el editor (http://localhost:4573) con tu nombre de agente resaltado.

## Flujo

1. **Orientarte**: `jav_get_state`. Mira el documento activo, la selección del usuario (si seleccionó algo, probablemente quiere que trabajes sobre eso), las pantallas y los componentes.
2. **Leer reglas**: `jav_get_guidelines` con `workflow` la primera vez; `ui-craft` (oficio visual) y `ux` (flujos, estados, copy) para diseñar bien; `jav-style`, `layout`, `components`, `landing` o `mobile` según la tarea; `ops` si dudas del formato.
3. **Reutilizar**: `jav_get_variables` y `jav_get_nodes` (con `resolveInstances: true` si necesitas ver los hijos de una instancia). Usa los componentes `reusable` existentes antes de crear nuevos. Si el documento no tiene los que necesitas, trae un kit con `jav_import_kit` (`shadcn` o `jav`; ver `jav_get_guidelines("kits")`).
4. **Ubicar**: `jav_find_space` para colocar pantallas nuevas sin solaparlas.
5. **Construir por secciones**: un `jav_batch_design` por bloque lógico, con `intent` corto (el usuario lo lee en el feed). Usa `as` y `@alias` para encadenar.
6. **Verificar**: `jav_screenshot` del frame después de cada sección. Si algo se ve mal (texto cortado, alineación, contraste), corrígelo antes de seguir.
7. **Autocrítica**: antes de cerrar, revisa tu captura con `jav_get_guidelines("critique")` y corrige los problemas de severidad alta y media.
8. **Cerrar**: captura final y resumen breve de lo que hiciste y los ids principales.

## Reglas de oro

- Auto-layout siempre dentro de pantallas (`layout: "vertical" | "horizontal"`, `gap`, `padding`). `x`/`y` solo en la raíz o en frames `layout: "none"`.
- `width: "fill"` para ocupar el ancho del padre; `"hug"` para ajustarse al contenido. Texto que debe hacer salto de línea → `width: "fill"` o número.
- Colores, radios y espaciados con variables `$jav.*`. Si falta un token, créalo con `jav_set_variables`.
- Personaliza instancias con `overrides` o con `update` sobre `"idInstancia/idHijo"`.
- `name` descriptivo en cada frame: es lo que el usuario ve en Capas.
- Los lotes son atómicos: si falla una op no se aplica nada. Lee el error (`op[n]: …`), corrige y reintenta.
- Si `jav_screenshot` dice que el editor no está abierto, pide al usuario que abra http://localhost:4573 y sigue trabajando mientras tanto.
- Para entregar código: `jav_export_react` (React + Tailwind v4) con `dir` absoluto; escribe `<Nombre>.tsx` y `<documento>.theme.css`. Las instancias que solo cambian textos salen como `<Componente label="…" />`, así que construir con instancias da mejor código. `jav_export_html` sigue disponible para una página estática.

## Ejemplo mínimo

```json
{
  "intent": "Tarjeta de bienvenida",
  "ops": [
    { "op": "insert", "as": "card", "node": { "type": "frame", "name": "Bienvenida", "x": 0, "y": 0, "width": 360, "layout": "vertical", "gap": 12, "padding": 24, "radius": "$jav.radius.md", "fill": "$jav.surface", "stroke": { "color": "$jav.line", "width": 1 } } },
    { "op": "insert", "parent": "@card", "node": { "type": "text", "text": "Hola, Jav", "fontSize": 24, "fontWeight": 700, "color": "$jav.ink" } },
    { "op": "insert", "parent": "@card", "as": "cta", "node": { "type": "instance", "ref": "jav-button" } },
    { "op": "update", "id": "@cta", "props": { "width": "fill", "justify": "center" } }
  ]
}
```
