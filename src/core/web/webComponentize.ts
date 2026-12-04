/**
 * Repeticiones de una importación web → componente + instancias (spec 066 · D7, F3-T2). Puro.
 *
 * Trabaja sobre la salida de `webTreeToNode` (nodos sin ids). Bajo cada padre, los hermanos `frame` con hijos que
 * comparten **firma** se agrupan; con `min` (8) o más, el primero pasa a componente principal en su sitio
 * (`reusable: true`, la misma forma que «Crear componente», spec 031) y el resto a instancias suyas con `overrides`
 * solo de `text` (el contenido de un texto) y `src` (una imagen) donde difieren del principal.
 *
 * Firma = tipo, propiedades normalizadas (estilo), número de hijos y forma recursiva, y geometría redondeada a 1 px:
 * tamaño de la raíz y cajas de los descendientes relativas a ella. Nunca entran `text` ni `src` (son lo que cambia
 * entre repeticiones), ni la posición, el nombre o `absolute` de la raíz (cada instancia lleva los suyos). Dos filas
 * que se diferencian en el estilo o en la caja de un hijo no se agrupan.
 *
 * Seguridad: nada de la página da nombres. Componente e instancias se llaman «Repetición {n}» y los ids son
 * `web-c{n}` (raíz del componente) y `web-c{n}-{k}` (sus descendientes), con `n` que salta los prefijos que ya use el
 * documento (`taken`). Las instancias no llevan id (lo da `applyOps`). No se desciende en un grupo ya agrupado: no
 * hay componentes anidados ni ciclos. Pila explícita, sin recursión. No muta la entrada.
 */
import type { NodeInput } from "../model/schema.ts";

export interface ComponentizeResult {
  root: NodeInput;
  /** Componentes principales creados. */
  components: number;
  /** Instancias que sustituyen a las repeticiones. */
  instances: number;
}

export interface ComponentizeOptions {
  /** Repeticiones mínimas bajo un mismo padre (por defecto `COMPONENTIZE_MIN`). */
  min?: number;
  /**
   * Ids que ya existen en el documento de destino: ningún `web-c{n}` nuevo choca con ellos. Sin él, los ids solo son
   * únicos dentro de esta importación.
   */
  taken?: ReadonlySet<string>;
}

export const COMPONENTIZE_MIN = 8;
/** Nombre fijo de componente e instancias (sin texto de la página). */
export const componentName = (n: number) => `Repetición ${n}`;

/** Claves que la firma no mira en ningún nodo: el contenido que cambia entre repeticiones. */
const CONTENT_KEYS = new Set(["text", "src", "children", "id", "as"]);
/** Claves de la raíz que no son de la firma: cada instancia conserva las suyas. */
const ROOT_KEYS = new Set(["x", "y", "name", "absolute"]);
const GEOMETRY_KEYS = new Set(["x", "y", "width", "height"]);
const ID_PREFIX = /^web-c(\d+)(?:-|$)/;

const geometry = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : v);

/** Propiedades de un nodo en orden fijo, sin contenido (y sin lo propio de la raíz si `root`). */
function propsKey(node: NodeInput, root: boolean): string {
  const keys = Object.keys(node).filter((k) => !CONTENT_KEYS.has(k) && !(root && ROOT_KEYS.has(k))).sort();
  const parts: string[] = [];
  for (const k of keys) {
    const v = (node as Record<string, unknown>)[k];
    parts.push(`${JSON.stringify(k)}:${JSON.stringify(GEOMETRY_KEYS.has(k) ? geometry(v) : v)}`);
  }
  return `{${parts.join(",")}}`;
}

/** Firma del subárbol con raíz en `node` (ver el comentario del módulo). */
function signature(node: NodeInput): string {
  const out: string[] = [];
  const stack: (NodeInput | ")")[] = [node];
  let first = true;
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n === ")") {
      out.push(")");
      continue;
    }
    out.push(propsKey(n, first), `(${n.children?.length ?? 0}`);
    first = false;
    stack.push(")");
    const kids = n.children ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
  return out.join("");
}

/** ¿Puede ser la raíz de un componente? Un frame con hijos y sin componentes, instancias ni ids dentro. */
function candidate(node: NodeInput): boolean {
  if (node.type !== "frame" || !node.children || node.children.length === 0) return false;
  const stack: NodeInput[] = [node];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.type === "instance" || n.reusable !== undefined || n.ref !== undefined || n.overrides !== undefined || n.id !== undefined) return false;
    if (n.children) stack.push(...n.children);
  }
  return true;
}

/** Recorre `main` y `copy` (misma forma) a la vez, en preorden: `[nodo del principal, nodo de la copia]`. */
function* pairs(main: NodeInput, copy: NodeInput): Generator<[NodeInput, NodeInput]> {
  const stack: [NodeInput, NodeInput][] = [[main, copy]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    yield [a, b];
    const ak = a.children ?? [], bk = b.children ?? [];
    for (let i = Math.min(ak.length, bk.length) - 1; i >= 0; i--) stack.push([ak[i]!, bk[i]!]);
  }
}

/** Siguiente `n` libre: ni `web-c{n}` ni ningún `web-c{n}-…` en `used`. */
function nextFree(used: Set<number>, from: number): number {
  let n = from;
  while (used.has(n)) n++;
  used.add(n);
  return n;
}

/** D7: agrupa repeticiones en componentes. Ver el comentario del módulo. */
export function componentizeImport(root: NodeInput, opts: ComponentizeOptions = {}): ComponentizeResult {
  const min = Number.isInteger(opts.min) && opts.min! >= 2 ? opts.min! : COMPONENTIZE_MIN;
  const used = new Set<number>();
  for (const id of opts.taken ?? []) {
    const m = ID_PREFIX.exec(id);
    if (m) used.add(Number(m[1]));
  }
  const out = structuredClone(root);
  let components = 0, instances = 0, n = 0;

  const stack: NodeInput[] = [out];
  while (stack.length > 0) {
    const parent = stack.pop()!;
    const kids = parent.children;
    if (!kids || kids.length === 0) continue;
    const groups = new Map<string, number[]>();
    if (kids.length >= min) {
      kids.forEach((kid, i) => {
        if (!candidate(kid)) return;
        const sig = signature(kid);
        const list = groups.get(sig);
        if (list) list.push(i);
        else groups.set(sig, [i]);
      });
    }
    const grouped = new Set<number>();
    for (const members of groups.values()) {
      if (members.length < min) continue;
      n = nextFree(used, n + 1);
      components++;
      const compId = `web-c${n}`;
      const name = componentName(n);
      const main = kids[members[0]!]!;
      // Ids del principal en preorden: la clave de cada override es el id de su hijo en el componente.
      let k = 0;
      for (const [node] of pairs(main, main)) node.id = node === main ? compId : `${compId}-${++k}`;
      main.reusable = true;
      main.name = name;
      grouped.add(members[0]!);
      for (const index of members.slice(1)) {
        const copy = kids[index]!;
        const overrides: Record<string, Record<string, unknown>> = {};
        for (const [a, b] of pairs(main, copy)) {
          if (a === main) continue;
          const patch: Record<string, unknown> = {};
          if (typeof b.text === "string" && b.text !== a.text) patch.text = b.text;
          if (typeof b.src === "string" && b.src !== a.src) patch.src = b.src;
          if (Object.keys(patch).length > 0) overrides[a.id!] = patch;
        }
        const instance: NodeInput = { type: "instance", ref: compId, name };
        if (copy.x !== undefined) instance.x = copy.x;
        if (copy.y !== undefined) instance.y = copy.y;
        if (copy.absolute !== undefined) instance.absolute = copy.absolute;
        if (Object.keys(overrides).length > 0) instance.overrides = overrides as NodeInput["overrides"];
        kids[index] = instance;
        grouped.add(index);
        instances++;
      }
    }
    for (let i = kids.length - 1; i >= 0; i--) if (!grouped.has(i)) stack.push(kids[i]!);
  }
  return { root: out, components, instances };
}
