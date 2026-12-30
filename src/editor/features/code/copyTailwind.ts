import { locateInEditor } from "../../lib/documentLookup.ts";
import { codeSelection } from "../../lib/codeTarget.ts";
import { exportIconResolver } from "../../lib/canvasIcons.ts";
import { writeExportText } from "../../services/copyExportText.ts";
import { showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { pushToast } from "../../state/toasts.ts";

const NO_CSS = Symbol("no-css");

function notify(message: string) {
  pushToast({ message, tone: "info", actions: [], duration: 4500, group: "copy-tailwind" });
}

export async function copyTailwind(part: "html" | "css") {
  const { doc, selection } = useEditor.getState();
  if (!doc) return;
  const { ids } = codeSelection(doc, selection);
  if (!ids.length) return;
  const roots = ids.flatMap(id => {
    const node = locateInEditor(doc, id)?.node;
    return node ? [node] : [];
  });
  const source = Promise.all([import("../../../core/export/code.ts"), exportIconResolver(doc, roots)]).then(([{ exportCode }, icons]) => {
    const result = exportCode(doc, { ids }, "html-tailwind", undefined, icons);
    if (part === "html") return result.code;
    // Un tema sin tokens aún incluye un comentario y un bloque @theme vacío.
    if (!result.css?.replace(/^\s*\/\*[\s\S]*?\*\//, "").replace(/@theme\s*\{\s*\}/, "").trim()) throw NO_CSS;
    return result.css;
  });
  try {
    await writeExportText(source);
    notify(part === "html" ? "HTML + Tailwind copiado" : "CSS de Tailwind copiado");
  } catch (error) {
    if (error === NO_CSS) notify("La selección no requiere CSS de Tailwind");
    else showError(`No se pudo copiar el código Tailwind: ${error instanceof Error ? error.message : String(error)}`);
  }
}
