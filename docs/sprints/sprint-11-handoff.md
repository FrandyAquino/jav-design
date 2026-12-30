# Sprint 11 · Handoff (specs 047–049)

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

### Sprint 11 · Handoff (specs 047–049)

El [flujo MCP y CLI](../agents/design-handoff.md) comparte la descripción de props del generador React. `componentInventory.ts` analiza el proyecto local. `componentMatch.ts` valida coincidencias. La adaptación opera sobre una copia. El único vínculo persistente sigue pasando por el contrato de Code Connect. `compareDesign.ts` informa por ancho y región con los cálculos puros de `core/handoff/pixelDiff.ts`.

La selección externa de `jav_get_state` y el destino implícito de `jav_get_design_context` excluyen las ventanas en Inicio. Con una sola ventana que tenga selección, el estado usa su página y sus capas vigentes. Si ninguna o varias tienen una selección, el estado devuelve una lista vacía y la consulta de diseño distingue `selection_required` de `ambiguous`. Se conserva el contexto propio de los encargos del chat. Abrir Inicio invalida el contexto implícito anterior, incluso si luego se vuelve al mismo frame.

- Panel Dev y overlay diferidos en `editor/features/handoff/`: hover mide el DOM montado, anotaciones `devAnnotation` por capa y `devReady` solo frame. No son comentarios conversacionales. No se exportan; el overlay se oculta a zoom <0.5. `expectedDev` compara metadatos bajo batch.
- Historial → Comparar versiones lee snapshots privados por WS `history:request` (`snapshot`), máximo 12 MiB cada uno. Dos versiones o guardada/actual; visual mediante exportador compartido en iframe sin scripts/red y código React/CSS. No restaura, no reemplaza el store vivo. Antes/después de un encargo usa versiones nombradas. Cada lado se representa por separado: una página vacía se explica sin anular el otro, y el fondo es el de la página en esa versión.
- `core/handoff/` importa/exporta globals.css, Style Dictionary y DTCG/W3C; nunca evalúa código. Panel Dev revisa conflictos antes de aplicar un batch único; `expectedVariables`/`expectedThemes` se comparan dentro del candado. `sendConfirmedOps` usa `ops:result` y retiene borrador ante error.
- `scripts/sync-tokens.ts` sincroniza archivos explícitos del repo con un `.jav` cerrado. Sin `--out` solo valida; reemplazar exige `--overwrite`. No watcher ni ejecución de componentes.
- `codeConnect` en componente/conjunto declara módulo, export y mapeos de props/slots; validación final en `checkCodeConnect`, `expectedCodeConnect` bajo batch. React importa el componente del repo; HTML conserva la representación visual. Casos no representables conservan render generado y emiten avisos. No se ejecuta código del repo dentro de Jav.
- QA aislado: estados `handoff-dev` y `handoff-versions` de `ui-shots`. Mantener bundle inicial diferido y límite existente.
