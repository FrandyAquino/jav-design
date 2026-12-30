import { expandInstance } from "../render/resolve.ts";
import { reservedSegment } from "./schema.ts";
import { locate, walk } from "./tree.ts";
import type { JavDocument, JavNode } from "./types.ts";

/**
 * Slots de componentes (spec 030). Un slot es un frame vacío con `slot` dentro de un componente; cada
 * instancia lo rellena con hijos reales (`instance.children`) marcados con `slotOf`. Aquí viven las reglas
 * puras: qué es un slot válido, dónde va el contenido, quién es su padre de layout y qué valida cada lote.
 */

export const MAX_SLOT_SUGGESTED = 8;

export interface SlotInfo {
  id: string;
  name: string;
  suggested: string[];
}

/** Nombre para mensajes: una línea, sin «» (van alrededor) y recortado. */
function nameOf(node: Pick<JavNode, "id" | "name">): string {
  const raw = typeof node.name === "string" ? node.name : "";
  // `\s` ya cubre saltos y los separadores de línea y párrafo de Unicode.
  const clean = raw
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .replace(/[«»]/g, "'")
    .trim()
    .slice(0, 60)
    .trim();
  return clean || node.id;
}

/** Nombre de un nodo para los mensajes de slots (sin «», una línea, máx. 60; sin nombre, su id). */
export const slotLabel = nameOf;

/** Nodos desde la raíz de su página hasta `id` (incluido), o null. */
function pathTo(doc: JavDocument, id: string): JavNode[] | null {
  const stack: JavNode[] = [];
  const visit = (nodes: JavNode[]): boolean => {
    for (const n of nodes) {
      stack.push(n);
      if (n.id === id || (n.children && visit(n.children))) return true;
      stack.pop();
    }
    return false;
  };
  for (const page of doc.pages) if (visit(page.children)) return stack;
  return null;
}

/** ¿Es un frame marcado como slot? (no comprueba que sea válido). */
export function isSlotFrame(node: JavNode | null | undefined): boolean {
  return !!node && node.type === "frame" && !!node.slot && typeof node.slot === "object";
}

/**
 * Quita `slot` de los frames cuyo componente (ancestro reusable más cercano, estricto) está en `owners`: van a
 * dejar de ser componentes y sus huecos pasan a capas normales. Llamar antes de quitarles `reusable`.
 */
export function clearSlotsOf(nodes: readonly JavNode[], owners: ReadonlySet<string>): void {
  const visit = (list: readonly JavNode[], owner: string | null) => {
    for (const n of list) {
      if (owner !== null && owners.has(owner)) delete n.slot;
      if (n.children) visit(n.children, n.reusable ? n.id : owner);
    }
  };
  visit(nodes, null);
}

/** Componente (ancestro reusable más cercano, estricto) dueño del frame `id`, o null. */
export function slotOwner(doc: JavDocument, id: string): JavNode | null {
  const path = pathTo(doc, id);
  if (!path) return null;
  for (let i = path.length - 2; i >= 0; i--) if (path[i].reusable) return path[i];
  return null;
}

function infoOf(node: JavNode): SlotInfo {
  const suggested = Array.isArray(node.slot?.suggested) ? [...node.slot.suggested] : [];
  return { id: node.id, name: nameOf(node), suggested };
}

/** Slots válidos bajo `comp` (que ya se sabe componente): sin entrar en componentes anidados ni en instancias. */
function collectSlots(comp: JavNode): SlotInfo[] {
  const out: SlotInfo[] = [];
  walk(comp.children ?? [], (n) => {
    if (n.reusable || n.type === "instance") return false;
    if (isSlotFrame(n)) {
      // Un slot no se anida: lo de dentro de un slot nunca es slot. Con hijos, no es válido.
      if (!n.children || n.children.length === 0) out.push(infoOf(n));
      return false;
    }
  });
  return out;
}

/** Slots válidos del componente en orden de documento (sin entrar en componentes anidados). [] si no es componente. */
export function slotsOf(doc: JavDocument, compId: string): SlotInfo[] {
  return slotsOfComponent(locate(doc, compId)?.node);
}

/** `slotsOf` con el componente ya localizado. */
export function slotsOfComponent(comp: JavNode | undefined): SlotInfo[] {
  return comp?.reusable ? collectSlots(comp) : [];
}

/**
 * Contenido de la instancia por slot válido (en orden) y lo que no tiene slot válido. `bySlot` solo tiene
 * claves para los slots con contenido, en el orden de los slots del componente.
 */
export function slotContent(doc: JavDocument, inst: JavNode): { bySlot: Map<string, JavNode[]>; orphans: JavNode[] } {
  const bySlot = new Map<string, JavNode[]>();
  const orphans: JavNode[] = [];
  const children = inst.children ?? [];
  if (children.length === 0) return { bySlot, orphans };
  const slots = inst.type === "instance" && inst.ref ? slotsOf(doc, inst.ref) : [];
  const valid = new Set(slots.map((s) => s.id));
  const groups = new Map<string, JavNode[]>();
  for (const c of children) {
    const slot = c.slotOf;
    if (typeof slot === "string" && valid.has(slot)) {
      const list = groups.get(slot);
      if (list) list.push(c);
      else groups.set(slot, [c]);
    } else {
      orphans.push(c);
    }
  }
  for (const s of slots) {
    const list = groups.get(s.id);
    if (list) bySlot.set(s.id, list);
  }
  return { bySlot, orphans };
}

/** "inst/slot" (o "@alias" ya resuelto) → instancia y slot si es un slot válido de su componente; si no, null. */
export function parseSlotRef(doc: JavDocument, ref: string): { inst: JavNode; slot: SlotInfo } | null {
  if (typeof ref !== "string") return null;
  const parts = ref.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  if (reservedSegment(ref) !== undefined) return null;
  const inst = locate(doc, parts[0])?.node;
  if (!inst || inst.type !== "instance" || !inst.ref) return null;
  const slot = slotsOf(doc, inst.ref).find((s) => s.id === parts[1]);
  return slot ? { inst, slot } : null;
}

/** Para contenido de un slot: id del frame slot expandido ("inst/slot"); para lo demás, null. */
export function slotHostId(doc: JavDocument, id: string): string | null {
  const found = locate(doc, id);
  const parent = found?.parent;
  if (!found || !parent || parent.type !== "instance" || !parent.ref) return null;
  const slot = found.node.slotOf;
  if (typeof slot !== "string") return null;
  return slotsOf(doc, parent.ref).some((s) => s.id === slot) ? `${parent.id}/${slot}` : null;
}

/** Contenedor de un nodo para ops: "inst/slot" si es contenido de un slot; si no, el id del padre (null en la raíz). */
export function containerRefOf(doc: JavDocument, id: string): string | null {
  const host = slotHostId(doc, id);
  if (host) return host;
  return locate(doc, id)?.parent?.id ?? null;
}

function findIn(root: JavNode, id: string): JavNode | null {
  let hit: JavNode | null = null;
  walk([root], (n) => {
    if (hit) return false;
    if (n.id === id) hit = n;
  });
  return hit;
}

function parentIn(root: JavNode, id: string): JavNode | null {
  let hit: JavNode | null = null;
  walk([root], (n) => {
    if (hit) return false;
    if (n.children?.some((c) => c.id === id)) hit = n;
  });
  return hit;
}

/**
 * Padre de layout: el frame slot expandido para el contenido; si no, el padre real (null en la raíz).
 * También acepta ids internos de instancia (`inst/hijo`): su padre en el árbol expandido.
 */
export function layoutParentOf(doc: JavDocument, id: string): JavNode | null {
  const found = locate(doc, id);
  if (found) {
    const parent = found.parent;
    if (!parent || parent.type !== "instance") return parent;
    const host = slotHostId(doc, id);
    if (!host) return parent;
    const expanded = expandInstance(doc, parent);
    return (expanded && findIn(expanded, host)) ?? parent;
  }
  const slash = id.indexOf("/");
  if (slash <= 0) return null;
  const inst = locate(doc, id.slice(0, slash))?.node;
  if (!inst || inst.type !== "instance") return null;
  const expanded = expandInstance(doc, inst);
  return expanded ? parentIn(expanded, id) : null;
}

/** Por qué `id` no puede pasar a ser slot (copy de UI de «Experiencia»), o null. */
export function slotProblem(doc: JavDocument, id: string): string | null {
  const path = pathTo(doc, id);
  if (!path) {
    if (id.includes("/")) return "Está dentro de una instancia: hazlo en el componente principal";
    return "Solo un frame puede ser slot";
  }
  const node = path[path.length - 1];
  if (node.type !== "frame") return "Solo un frame puede ser slot";
  const ancestors = path.slice(0, -1);
  if (ancestors.some((a) => a.type === "instance")) return "Está dentro de una instancia: hazlo en el componente principal";
  if (node.reusable) return "El componente entero no puede ser slot: elige un frame de dentro";
  let ownerAt = -1;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    if (ancestors[i].reusable) {
      ownerAt = i;
      break;
    }
  }
  if (ownerAt < 0) return "Solo un frame dentro de un componente puede ser slot";
  for (let i = ancestors.length - 1; i > ownerAt; i--) {
    if (isSlotFrame(ancestors[i])) return `Ya está dentro del slot «${nameOf(ancestors[i])}»`;
  }
  if (node.children && node.children.length > 0) return "Vacía el frame: el contenido del slot lo pone cada instancia";
  return null;
}

/**
 * Índice en `children` (plano) para la posición `index` dentro del slot; sin índice o fuera de rango, tras el
 * último del slot (o al final).
 */
export function flatSlotIndex(children: readonly JavNode[], slotId: string, index?: number): number {
  const positions: number[] = [];
  children.forEach((c, i) => {
    if (c.slotOf === slotId) positions.push(i);
  });
  if (positions.length === 0) return children.length;
  if (typeof index === "number" && Number.isInteger(index) && index >= 0 && index < positions.length) return positions[index];
  return positions[positions.length - 1] + 1;
}

/** Instancias con contenido en el slot `slotId` del componente `compId` (para «Quitar slot»). */
export function instancesFilling(doc: JavDocument, compId: string, slotId: string): number {
  let count = 0;
  for (const page of doc.pages) {
    walk(page.children, (n) => {
      if (n.type === "instance" && n.ref === compId && n.children?.some((c) => c.slotOf === slotId)) count++;
    });
  }
  return count;
}

const capas = (n: number) => (n === 1 ? "1 capa" : `${n} capas`);

/**
 * Reglas de D2 para lo tocado (`touched`: id → índice de op); errores con su op, avisos sueltos.
 * Un `slotOf` tocado fuera de una instancia se borra del documento (que es el del lote, ya clonado).
 */
export function checkSlots(
  doc: JavDocument,
  touched: ReadonlyMap<string, number>,
): { errors: { opIndex: number; message: string }[]; warnings: string[] } {
  const errors: { opIndex: number; message: string }[] = [];
  const warnings: string[] = [];
  const slotCache = new Map<string, SlotInfo[]>();
  const slotsFor = (compId: string | undefined): SlotInfo[] => {
    if (!compId) return [];
    let s = slotCache.get(compId);
    if (!s) {
      s = slotsOf(doc, compId);
      slotCache.set(compId, s);
    }
    return s;
  };
  // Componentes con algo tocado dentro (o ellos mismos): sus instancias avisan de huérfanos nuevos.
  const touchedComps = new Set<string>();
  const instances: JavNode[] = [];

  const stack: JavNode[] = [];
  const visit = (nodes: JavNode[]) => {
    for (const n of nodes) {
      const parent = stack.length ? stack[stack.length - 1] : null;
      const opIndex = touched.get(n.id);
      if (opIndex !== undefined) {
        if (n.reusable) touchedComps.add(n.id);
        for (let i = stack.length - 1; i >= 0; i--) {
          if (stack[i].reusable) {
            touchedComps.add(stack[i].id);
            break;
          }
        }
      }
      if (n.type === "instance" && n.children?.length) instances.push(n);
      if (n.slot !== undefined) checkSlotFrame(n, opIndex);
      if (n.slotOf !== undefined && (!parent || parent.type !== "instance") && opIndex !== undefined) {
        warnings.push(`slotOf ignorado en «${nameOf(n)}»: no está dentro de una instancia`);
        delete n.slotOf;
      }
      if (n.children) {
        stack.push(n);
        visit(n.children);
        stack.pop();
      }
    }
  };

  const checkSlotFrame = (n: JavNode, opIndex: number | undefined) => {
    // Un hijo tocado de un slot (insert dentro del frame) también cuenta como tocar el slot.
    let at = opIndex;
    for (const c of n.children ?? []) {
      const ci = touched.get(c.id);
      if (ci !== undefined && (at === undefined || ci > at)) at = ci;
    }
    if (at === undefined) return;
    const error = (message: string) => errors.push({ opIndex: at!, message });
    if (n.type !== "frame") return error(`slot: solo un frame puede ser slot (tipo "${n.type}")`);
    let owner: JavNode | null = null;
    let ownerAt = -1;
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].reusable) {
        owner = stack[i];
        ownerAt = i;
        break;
      }
    }
    if (n.reusable || !owner) {
      return error(`slot: «${nameOf(n)}» no está dentro de un componente; un slot es un frame de dentro de un frame con "reusable": true`);
    }
    for (let i = stack.length - 1; i > ownerAt; i--) {
      if (isSlotFrame(stack[i])) return error(`slot: «${nameOf(n)}» está dentro del slot «${nameOf(stack[i])}»; no se anidan slots`);
    }
    if (n.children && n.children.length > 0) {
      return error(`«${nameOf(n)}» es un slot: déjalo vacío; su contenido lo pone cada instancia (insert con parent "<idInstancia>/${n.id}")`);
    }
    if (opIndex !== undefined) {
      const seen = new Set<string>();
      for (const id of n.slot?.suggested ?? []) {
        if (seen.has(id)) return error(`slot.suggested: "${id}" está repetido`);
        seen.add(id);
        if (id === owner.id) return error(`slot.suggested: un slot no puede sugerir su propio componente («${nameOf(owner)}»)`);
        const comp = locate(doc, id)?.node;
        if (!comp || !comp.reusable) return error(`slot.suggested: "${id}" no es un componente (reusable: true)`);
      }
      const hug = [n.width === "hug" ? "ancho" : null, n.height === "hug" ? "alto" : null].filter(Boolean);
      if (hug.length) {
        warnings.push(
          `«${nameOf(n)}» es un slot con ${hug.join(" y ")} "hug": vacío mide 0 en el componente y en las instancias sin contenido; dale un tamaño fijo o "fill"`,
        );
      }
    }
  };

  for (const page of doc.pages) visit(page.children);

  for (const inst of instances) {
    const slots = slotsFor(inst.ref);
    const valid = new Set(slots.map((s) => s.id));
    const comp = inst.ref ? locate(doc, inst.ref)?.node : undefined;
    const instTouched = touched.has(inst.id);
    const orphans = new Map<string, number>();
    for (const c of inst.children ?? []) {
      if (typeof c.slotOf === "string" && valid.has(c.slotOf)) continue;
      const opIndex = touched.get(c.id);
      if (opIndex !== undefined) {
        const message = slots.length
          ? `«${nameOf(c)}» está dentro de la instancia «${nameOf(inst)}» sin un slot válido; usa parent "${inst.id}/${slots[0].id}" (slots: ${slots.map((s) => s.id).join(", ")})`
          : `«${comp ? nameOf(comp) : (inst.ref ?? inst.id)}» no tiene slots: sus instancias no admiten contenido propio`;
        errors.push({ opIndex, message });
        continue;
      }
      // Huérfano que el lote causa sin tocarlo: se conserva y se avisa (una vez por slot perdido).
      if (instTouched || (comp && touchedComps.has(comp.id))) {
        const key = typeof c.slotOf === "string" ? c.slotOf : "";
        orphans.set(key, (orphans.get(key) ?? 0) + 1);
      }
    }
    for (const [slot, n] of orphans) {
      warnings.push(`«${nameOf(inst)}» tiene ${capas(n)} en un slot que ya no existe ("${slot}"): no se ven; muévelas o bórralas`);
    }
  }

  errors.sort((a, b) => a.opIndex - b.opIndex);
  return { errors, warnings };
}
