/**
 * Ciclos de componentes: un componente que contiene, directamente o a través de otros componentes, una
 * instancia de sí mismo. Expandirlo no acabaría nunca (o crecería de forma exponencial hasta el tope de
 * profundidad), así que el modelo no los admite: `validateDocument` y `applyOps` los rechazan y
 * `repairDocument` corta el ciclo (un `.jav` hostil se importa sin él). Puro y tolerante con datos crudos.
 */
import type { JavNode, JavPage } from "./types.ts";

/** Instancia que cierra un ciclo: está dentro del componente `component` y apunta a `ref`. */
export interface ComponentCycle {
  instanceId: string;
  component: string;
  ref: string;
  /** Componentes del ciclo, desde `ref` hasta `component` (incluidos). */
  path: string[];
}

const isNode = (n: unknown): n is JavNode => !!n && typeof n === "object" && typeof (n as JavNode).id === "string";

/** Recorrido iterativo (sin recursión: un documento hostil puede ser muy profundo). */
function eachNode(roots: readonly unknown[], fn: (node: JavNode) => void) {
  const stack: unknown[] = [...roots].reverse();
  while (stack.length > 0) {
    const n = stack.pop();
    if (!isNode(n)) continue;
    fn(n);
    if (Array.isArray(n.children)) for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
  }
}

/**
 * Instancias que cierran un ciclo (las aristas de retroceso de un DFS sobre el grafo componente → componente
 * de sus instancias). Quitar el `ref` de todas ellas deja el grafo sin ciclos. Vacío si no hay ninguno.
 */
export function componentCycles(pages: readonly JavPage[]): ComponentCycle[] {
  const comps = new Map<string, JavNode>();
  for (const page of pages) {
    if (page && Array.isArray(page.children)) eachNode(page.children, (n) => {
      if (n.reusable === true && !comps.has(n.id)) comps.set(n.id, n);
    });
  }
  if (comps.size === 0) return [];
  // Aristas: componente → (ref → instancias de su subárbol que apuntan a ref). El propio nodo cuenta.
  const edges = new Map<string, Map<string, string[]>>();
  for (const [id, comp] of comps) {
    const out = new Map<string, string[]>();
    eachNode([comp], (n) => {
      if (n.type !== "instance" || typeof n.ref !== "string" || !comps.has(n.ref)) return;
      const list = out.get(n.ref);
      if (list) list.push(n.id);
      else out.set(n.ref, [n.id]);
    });
    edges.set(id, out);
  }
  const cycles: ComponentCycle[] = [];
  const state = new Map<string, 1 | 2>(); // 1 = en la pila, 2 = terminado
  for (const start of comps.keys()) {
    if (state.has(start)) continue;
    const stack: { id: string; next: Iterator<[string, string[]]> }[] = [{ id: start, next: edges.get(start)!.entries() }];
    state.set(start, 1);
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const step = top.next.next();
      if (step.done) {
        state.set(top.id, 2);
        stack.pop();
        continue;
      }
      const [ref, instances] = step.value;
      const s = state.get(ref);
      if (s === 1) {
        const from = stack.findIndex((f) => f.id === ref);
        const path = stack.slice(from).map((f) => f.id);
        for (const instanceId of instances) cycles.push({ instanceId, component: top.id, ref, path });
      } else if (s === undefined) {
        state.set(ref, 1);
        stack.push({ id: ref, next: edges.get(ref)!.entries() });
      }
    }
  }
  return cycles;
}

/** Mensaje de error de un ciclo. */
export function componentCycleMessage(c: ComponentCycle): string {
  const chain = [...c.path, c.ref].map((id) => `"${id}"`).join(" → ");
  return `la instancia "${c.instanceId}" (de "${c.ref}", dentro de "${c.component}") forma un ciclo de componentes ${chain}: un componente no puede contener instancias de sí mismo, ni directamente ni a través de otros`;
}

/**
 * Corta los ciclos: cada instancia que cierra uno pasa a ser un `frame` en su sitio, sin `ref` ni `overrides`
 * (sus hijos se quedan; `repairSlots` les quita `slotOf`). Devuelve las rutas quitadas, para `repairDocument`.
 */
export function breakComponentCycles(pages: readonly JavPage[]): string[] {
  const cycles = componentCycles(pages);
  if (cycles.length === 0) return [];
  const bad = new Set(cycles.map((c) => c.instanceId));
  const dropped: string[] = [];
  for (const page of pages) {
    if (!page || !Array.isArray(page.children)) continue;
    eachNode(page.children, (n) => {
      if (n.type !== "instance" || !bad.has(n.id)) return;
      const raw = n as unknown as Record<string, unknown>;
      raw.type = "frame";
      delete raw.ref;
      delete raw.overrides;
      dropped.push(`${n.id}.ref`);
    });
  }
  return dropped;
}
