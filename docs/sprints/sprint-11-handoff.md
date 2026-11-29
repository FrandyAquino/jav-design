# Sprint 11 · Handoff (specs 047–049)

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

### Sprint 11 · Handoff (specs 047–049)

- Panel Dev y overlay diferidos en `editor/features/handoff/`: hover mide el DOM montado, anotaciones `devAnnotation` por capa y `devReady` solo frame. No son comentarios conversacionales. No se exportan; el overlay se oculta a zoom <0.5. `expectedDev` compara metadatos bajo batch.
- Historial → Comparar versiones lee snapshots privados por WS `history:request` (`snapshot`), máximo 12 MiB cada uno. Dos versiones o guardada/actual; visual mediante exportador compartido en iframe sin scripts/red y código React/CSS. No restaura, no reemplaza el store vivo. Antes/después de un encargo usa versiones nombradas.
- `core/handoff/` importa/exporta globals.css, Style Dictionary y DTCG/W3C; nunca evalúa código. Panel Dev revisa conflictos antes de aplicar un batch único; `expectedVariables`/`expectedThemes` se comparan dentro del candado. `sendConfirmedOps` usa `ops:result` y retiene borrador ante error.
- `scripts/sync-tokens.ts` sincroniza archivos explícitos del repo con un `.jav` cerrado. Sin `--out` solo valida; reemplazar exige `--overwrite`. No watcher ni ejecución de componentes.
- `codeConnect` en componente/conjunto declara módulo, export y mapeos de props/slots; validación final en `checkCodeConnect`, `expectedCodeConnect` bajo batch. React importa el componente del repo; HTML conserva la representación visual. Casos no representables conservan render generado y emiten avisos. No se ejecuta código del repo dentro de Jav.
- QA aislado: estados `handoff-dev` y `handoff-versions` de `ui-shots`. Mantener bundle inicial diferido y límite existente.
