import { targetsOf } from "../../../core/operations/flip.ts";
import type { AlignMode, DistributeAxis } from "../../../core/operations/edit.ts";
import { NO_DOC, OFFLINE } from "./commandCatalog.ts";
import type { Command, CommandContext } from "./commandModel.ts";

/** Alinear, repartir y dar formato al texto: acciones con atajo propio que no están en el menú contextual. */
export type ArrangeRun =
  | { kind: "align"; mode: AlignMode }
  | { kind: "distribute"; axis: DistributeAxis }
  | { kind: "textStyle"; style: "bold" | "italic" | "underline" };

const ALIGN: [AlignMode, string, string, string][] = [
  ["left", "Alinear a la izquierda", "Alt+A", "borde"],
  ["hcenter", "Centrar horizontalmente", "Alt+H", "alinear centro medio"],
  ["right", "Alinear a la derecha", "Alt+D", "borde"],
  ["top", "Alinear arriba", "Alt+W", "borde superior"],
  ["vcenter", "Centrar verticalmente", "Alt+V", "alinear centro medio"],
  ["bottom", "Alinear abajo", "Alt+S", "borde inferior"],
];

export function arrangeCommands(ctx: CommandContext): Command[] {
  const base = !ctx.doc ? NO_DOC : !ctx.connected ? OFFLINE : undefined;
  const count = ctx.selection.length;
  const texts = !!ctx.doc && count > 0 && targetsOf(ctx.doc, ctx.selection).some((t) => t.node.type === "text");
  const command = (id: string, label: string, keywords: string, reason: string | undefined, run: ArrangeRun, keys?: string): Command => {
    const disabled = base ?? reason;
    return { id: `arrange:${id}`, label, group: run.kind === "textStyle" ? "Edición" : "Organizar", keywords, onSelection: true, ...(keys ? { keys } : {}), ...(disabled ? { disabled } : {}), run };
  };
  const text = texts ? undefined : "Selecciona un texto";
  return [
    ...ALIGN.map(([mode, label, keys, words]) => command(mode, label, words, count ? undefined : "Selecciona una capa", { kind: "align", mode }, keys)),
    command("distribute-h", "Distribuir horizontalmente", "repartir espacio separación", count > 2 ? undefined : "Selecciona al menos tres capas", { kind: "distribute", axis: "h" }),
    command("distribute-v", "Distribuir verticalmente", "repartir espacio separación", count > 2 ? undefined : "Selecciona al menos tres capas", { kind: "distribute", axis: "v" }),
    command("bold", "Negrita", "texto peso bold formato", text, { kind: "textStyle", style: "bold" }, "Meta+B"),
    command("italic", "Cursiva", "texto itálica italic formato", text, { kind: "textStyle", style: "italic" }, "Meta+I"),
    command("underline", "Subrayado", "texto underline formato", text, { kind: "textStyle", style: "underline" }, "Meta+U"),
  ];
}
