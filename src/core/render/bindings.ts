import { withRemappedRuns } from "../model/textRuns.ts";
import { ownRecord } from "../model/componentVariants.ts";
import { effectivePropValues } from "../model/componentProps.ts";
import { locate } from "../model/tree.ts";
import type { JavDocument, JavNode } from "../model/types.ts";

/**
 * Spec 031 · D8: vínculos de propiedades al expandir una instancia. Puro: solo escribe en el clon que le pasa
 * `expandInstance` (nodos recién copiados); nunca toca el documento.
 *
 * Atajo: `expandInstance` solo la llama si al clonar vio alguna capa con `bind` (lo apunta en el mismo recorrido
 * del clon, sin caché). Una caché por nodo o por documento se quedaría vieja dentro de `applyOps`, que muta en
 * sitio el documento clonado del lote; mirar `bind` mientras se clona cuesta una comparación por nodo.
 */

/** D8: aplica los vínculos de `comp` con los valores de `inst` sobre el clon `root` (sin entrar en anidadas). */
export function bindProps(doc: JavDocument, inst: JavNode, comp: JavNode, root: JavNode): void {
  if (inst.type !== "instance" || inst.ref !== comp.id) return;
  const values = effectivePropValues(doc, inst);
  if (values.size === 0) return;
  const stack: JavNode[] = [...(root.children ?? [])];
  while (stack.length > 0) {
    const n = stack.pop()!;
    // Un componente dentro de otro no es una capa vinculable (`bindingOwnerOf` tampoco lo cruza).
    if (n.reusable) continue;
    const bind = ownRecord(n.bind);
    if (bind) {
      const visible = Object.hasOwn(bind, "visible") ? bind.visible : undefined;
      if (typeof visible === "string" && values.has(visible)) {
        const v = values.get(visible);
        if (typeof v === "boolean") n.visible = v;
      }
      const text = Object.hasOwn(bind, "text") ? bind.text : undefined;
      if (n.type === "text" && typeof text === "string" && values.has(text)) {
        const v = values.get(text);
        // U9: la prop sustituye el texto y las marcas se remapean con la misma regla (mismo texto = mismas marcas).
        if (typeof v === "string") {
          Object.assign(n, withRemappedRuns(n, { text: v }));
          if (!n.textRuns?.length) delete n.textRuns;
        }
      }
      const ref = Object.hasOwn(bind, "ref") ? bind.ref : undefined;
      if (n.type === "instance" && typeof ref === "string" && values.has(ref)) {
        const v = values.get(ref);
        // Un id que no es un componente deja el de la capa; los ciclos los corta la cadena de `expandInstance`.
        if (typeof v === "string" && locate(doc, v)?.node.reusable) n.ref = v;
      }
    }
    // Las anidadas aplican sus propias propiedades en su expansión.
    if (n.type === "instance" || !n.children) continue;
    for (const c of n.children) stack.push(c);
  }
}
