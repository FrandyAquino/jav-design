import { z } from "zod";
import { firstPage, MODE_THEMES } from "../starter.ts";
import { referencedVariables } from "../shared.ts";
import { resolveVariable } from "../../render/resolve.ts";
import type { JavDocument } from "../../model/types.ts";
import { REFERENCE_ENTRIES } from "./index.ts";
import { REF_VARIABLES } from "./parts.ts";

export const ReferenceInput = z.strictObject({
  id: z.string().max(32).regex(/^rf-[a-z]+$/).describe("Id canónico del tema «referencias», por ejemplo rf-set"),
  mode: z.enum(["claro", "oscuro"]).default("claro").describe("Modo de la referencia"),
});

/** El catálogo es la fuente del diseño. Cada lectura obtiene un árbol sin compartir datos editables. */
export function referenceScene({ id, mode }: z.output<typeof ReferenceInput>) {
  const entry = REFERENCE_ENTRIES.find(e => e.node.id === id);
  if (!entry) throw new Error("Referencia desconocida. Consulta la guía «referencias» para ver sus ids.");
  const structure = structuredClone(entry.node);
  structure.theme = { ...structure.theme, modo: mode };
  const names = referencedVariables([structure], REF_VARIABLES);
  const variables = structuredClone(Object.fromEntries(names.map(name => [name, REF_VARIABLES[name]])));
  const doc: JavDocument = {
    format: "jav", version: 2, name: entry.title, variables,
    themes: structuredClone(MODE_THEMES), pages: [firstPage([structure])],
    meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
  };
  const tokens = Object.fromEntries(names.map(name => [name, {
    ...variables[name],
    resolved: resolveVariable(doc, name, structure.theme).value,
  }]));
  return { doc, metadata: { id, mode, title: entry.title, lesson: entry.lesson, structure, tokens } };
}
