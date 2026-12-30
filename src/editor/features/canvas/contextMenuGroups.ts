import type { MenuAction, MenuItem } from "./contextMenuModel.ts";

/*
 * Menú contextual compacto: `buildMenu` sigue dando las secciones planas (también las usa la paleta ⌘K) y aquí
 * se agrupan en submenús las familias de acciones relacionadas. Solo al pintar; ninguna acción cambia.
 */

export interface MenuSubmenu {
  kind: "submenu";
  id: string;
  label: string;
  items: MenuItem[];
  /** Todas sus opciones desactivadas: el motivo de la primera. */
  disabled?: string;
}

export type MenuEntry = ({ kind: "item" } & MenuItem) | MenuSubmenu;

interface GroupDef {
  id: string;
  label: string;
  actions: readonly MenuAction[];
}

/** Orden de las opciones dentro de cada submenú = orden de `buildMenu`. */
const GROUPS: readonly GroupDef[] = [
  { id: "layers", label: "Seleccionar capa", actions: ["selectLayer"] },
  { id: "select", label: "Seleccionar", actions: ["selectParent", "selectChildren", "selectSimilar"] },
  { id: "arrange", label: "Agrupar y envolver", actions: ["group", "wrapFrame", "ungroup", "autoLayout"] },
  { id: "flip", label: "Voltear y girar", actions: ["flipH", "flipV", "rotateRight", "rotateLeft"] },
  { id: "boolean", label: "Operaciones booleanas", actions: ["union", "subtract", "intersect", "exclude"] },
  { id: "order", label: "Orden", actions: ["front", "forward", "backward", "back"] },
  { id: "export", label: "Copiar y exportar", actions: ["copyPng", "copySvg", "copyReact", "copyHtml", "copyHtmlTailwind", "copyTailwindCss", "exportImage"] },
  { id: "agent", label: "Agente", actions: ["requestVariants", "pickVariant", "askAgent"] },
];

const groupOf = new Map<MenuAction, GroupDef>();
for (const group of GROUPS) for (const action of group.actions) groupOf.set(action, group);

/**
 * Agrupa cada sección: las opciones de una misma familia pasan a un submenú en la posición de la primera.
 * Una familia con una sola opción presente se queda plana (un submenú de una opción solo añade un paso).
 */
export function groupMenu(sections: readonly MenuItem[][]): MenuEntry[][] {
  return sections.map((items) => {
    const present = new Map<string, MenuItem[]>();
    for (const item of items) {
      const group = groupOf.get(item.action);
      if (group) present.set(group.id, [...(present.get(group.id) ?? []), item]);
    }
    const out: MenuEntry[] = [];
    const placed = new Set<string>();
    for (const item of items) {
      const group = groupOf.get(item.action);
      const members = group ? present.get(group.id)! : null;
      if (!group || !members || members.length < 2) {
        out.push({ kind: "item", ...item });
        continue;
      }
      if (placed.has(group.id)) continue;
      placed.add(group.id);
      const allDisabled = members.every((m) => m.disabled);
      out.push({ kind: "submenu", id: group.id, label: group.label, items: members, ...(allDisabled ? { disabled: members[0]!.disabled } : {}) });
    }
    return out;
  });
}
