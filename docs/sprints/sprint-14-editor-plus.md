# Sprint 14 · Editor+ (specs 058–061)

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

## Sprint 14 · Editor+

- `table` es nodo nativo con `table.columns/rows/header`. Tabla HTML con columnas proporcionales; datos editables en inspector diferido `features/data`. `chart` pertenece a frames sin hijos propios, conserva CSV/JSON embebido y configuración barras/líneas; SVG compacto adaptable con geometría Arc y un path por serie. Cambiar fuente actualiza el gráfico; no observa archivos ni accede a red.
- `pathText` en path conserva texto/tamaño/familia/color/desplazamiento. `vectorRender` comparte geometría y tipografía entre editor/HTML/React; React exportado usa `useId` para referencias SVG de cada instancia. Lápiz/pincel conservan el trazo hasta confirmar un batch al soltar, con reintento explícito e id estable; Escape/pointercancel no escriben. Herramienta Escala y copias de formato escalan texto y desplazamiento.
- `expectedTable`, `expectedChart`, `expectedPathText` comparan el valor efectivo original, también en descendientes de instancias, antes del batch (JSON o huella SHA-256). Se usan batch/get_nodes existentes con permisos, zonas, undo/redo y persistencia. El editor espera `sendConfirmedOps` y conserva borradores ante conflicto/error. `getNodes.dataRead` pagina un campo con huella estable; guía MCP `data`. Gráficos no pueden ocultar hijos propios/de componentes ni coexistir con `code`.
- Minimapa y vista general en `features/overview`, diferidos y apagados por defecto (`localStorage["jav.minimap"] = "1"` los monta); cámara local, páginas visibles, raíces fuera del DOM materializadas/liberadas para medir. No se exportan.
- Tablas/gráficos generados llevan `data-jav-data` para rasterizar su contenido completo en PPTX con aviso. `defs` SVG no cuenta como caja pintada al medir la rasterización. No confundir esta evidencia con fidelidad en PowerPoint nativo.
- QA aislada: `ui-shots --states s14-data,s14-draw,s14-overview,s14-export,s14-review-drawing,s14-review-file,s14-review-layout --blank-docs --port 4970`; export React real: `npx tsx scripts/check-sprint14-export.ts`. Contratos en specs 058–061; evidencia y límites en `docs/sprint14-status.md`.
