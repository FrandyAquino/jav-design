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
5. **Construir por secciones**: un `jav_batch_design` por bloque lógico, con `intent` corto (el usuario lo lee en el feed). Usa `as` y `@alias` para encadenar. La respuesta trae `summary` (una frase por op), `created` (árbol con ids y alias), `bindings`, `changed` y `warnings`.
6. **Verificar**: `jav_screenshot` de la sección después de construirla, con `context: 120` para ver cómo encaja con sus vecinas (el texto dice dónde queda el nodo en la imagen). Si algo se ve mal (texto cortado, alineación, contraste), corrígelo antes de seguir.
7. **Autocrítica**: antes de cerrar, revisa tu captura con `jav_get_guidelines("critique")` y corrige los problemas de severidad alta y media.
8. **Cerrar**: captura final y resumen breve de lo que hiciste y los ids principales.

## Reglas de oro

- Auto-layout siempre dentro de pantallas (`layout: "vertical" | "horizontal"`, `gap`, `padding`). `x`/`y` solo en la raíz o en frames `layout: "none"`.
- `width: "fill"` para ocupar el ancho del padre; `"hug"` para ajustarse al contenido. Texto que debe hacer salto de línea → `width: "fill"` o número.
- Colores, radios, espaciados y tipografía con variables `$jav.*`: `fontSize: "$jav.text.size.h2"` (display, h1–h4, lg, body, sm, eyebrow), `fontWeight: "$jav.text.weight.bold"` (regular, medium, semibold, bold, extrabold), `lineHeight: "$jav.text.leading.tight"` (tight 1.15, snug 1.3, normal 1.4, relaxed 1.5, loose 2) y `letterSpacing: "$jav.text.tracking.tight"` (px: tight -0.8, normal 0, wide 0.6); en shadcn, `$text.size.*`, `$text.weight.*`, `$text.leading.*` (escala de Tailwind: none, tight, snug, normal, relaxed, loose) y `$text.tracking.{h1–h4, normal}`. Si falta un token, créalo con `jav_set_variables`.
- Repetición local (tarjetas, filas): crea una y usa `repeat` con `items` (máx. 20) y `overrides` por `name`, id o `@alias` del hijo; `"as":"t2"` crea `@t2` y `@t2.<clave>`. Patrón que se repite en varias pantallas → componente + instancias.
- Encabezados de sección: instancia de `jav-section-heading` (o `sh-section-heading`) con overrides de eyebrow, title y description.
- Divisores con `stroke.sides` (`["bottom"]` en una nav), no con rectángulos de 1 px.
- Revisa `warnings`: un icono que no existe en Lucide se ve como un signo de interrogación (el lote se aplica igual). Lucide no tiene logotipos de marcas (chrome, github, twitter): usa una imagen o un texto.
- Personaliza instancias con `overrides` o con `update` sobre `"idInstancia/idHijo"`.
- `name` descriptivo en cada frame: es lo que el usuario ve en Capas.
- Los lotes son atómicos (máx. 40 ops y 2000 nodos creados): si falla una op no se aplica nada. Lee el error (`op[n]: …`), corrige y reintenta.
- Si `jav_screenshot` dice que el editor no está abierto, pide al usuario que abra http://localhost:4573 y sigue trabajando mientras tanto.
- Para entregar código: `jav_export_react` (React + Tailwind v4) con `dir` absoluto; escribe `<Nombre>.tsx` y `<documento>.theme.css`. Las instancias que solo cambian textos salen como `<Componente label="…" />`, así que construir con instancias da mejor código. `jav_export_html` sigue disponible para una página estática.

## Ejemplo mínimo

```json
{
  "intent": "Testimonios",
  "ops": [
    { "op": "insert", "as": "sec", "node": { "type": "frame", "name": "Testimonios", "x": 0, "y": 0, "width": 1120, "layout": "vertical", "gap": 32, "padding": 48, "fill": "$jav.paper" } },
    { "op": "insert", "parent": "@sec", "node": { "type": "instance", "ref": "jav-section-heading", "overrides": { "jav-sechead-eyebrow": { "text": "Testimonios" }, "jav-sechead-title": { "text": "Equipos que ya diseñan con Jav" } } } },
    { "op": "insert", "parent": "@sec", "as": "row", "node": { "type": "frame", "name": "Fila", "width": "fill", "layout": "horizontal", "gap": 16 } },
    { "op": "insert", "parent": "@row", "as": "t1", "node": { "type": "frame", "name": "Tarjeta", "width": "fill", "layout": "vertical", "gap": 12, "padding": 24, "radius": "$jav.radius.md", "fill": "$jav.surface", "stroke": { "color": "$jav.line", "width": 1 }, "children": [
      { "type": "text", "name": "Cita", "text": "Pasamos de boceto a código en un día.", "width": "fill", "fontSize": "$jav.text.size.lg", "color": "$jav.ink" },
      { "type": "text", "name": "Autor", "text": "Marta Gil", "fontSize": "$jav.text.size.sm", "fontWeight": "$jav.text.weight.semibold", "color": "$jav.muted" }
    ] } },
    { "op": "repeat", "id": "@t1", "items": [
      { "as": "t2", "overrides": { "Cita": { "text": "Lo montamos en una tarde." }, "Autor": { "text": "Ana Ruiz" } } },
      { "as": "t3", "overrides": { "Cita": { "text": "Por fin el diseño y el código coinciden." }, "Autor": { "text": "Luis Pardo" } } }
    ] },
    { "op": "update", "id": "@t2.Cita", "props": { "color": "$jav.violet" } }
  ]
}
```

Después: `jav_screenshot({ "id": "<id de @sec>", "context": 120 })`.
