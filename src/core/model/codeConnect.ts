import { isVariantSet, ownRecord, setOfVariant } from "./componentVariants.ts";
import { RESERVED_PROP_IDS } from "./componentProps.ts";
import { RESERVED_KEYS } from "./safe.ts";
import { locate, walk } from "./tree.ts";
import type { JavDocument, JavNode } from "./types.ts";

/** Datos de enlace; nunca se cargan ni ejecutan módulos del repositorio en Jav. */
export interface CodeConnectDef {
  module: string;
  export: string;
  /** Id de propiedad/eje (o nombre de prop automática) → prop del componente del repo. */
  props?: Record<string, string>;
  /** Nombre visible del slot → prop del componente del repo. */
  slots?: Record<string, string>;
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
const RESERVED = new Set([...RESERVED_PROP_IDS, "dangerouslySetInnerHTML"]);
const safeKey = (value: string) => value.length > 0 && value.length <= 100 && !/[\p{Cc}\p{Cf}]/u.test(value) && !RESERVED_KEYS.has(value);
const safeProp = (value: unknown): value is string => typeof value === "string" && IDENTIFIER.test(value) && (value === "children" || !RESERVED.has(value));

export function codeConnectProblem(value: unknown): string | null {
  const raw = ownRecord(value);
  if (!raw || Object.keys(raw).some(k => !["module", "export", "props", "slots"].includes(k))) return "Code Connect: objeto de módulo, export y mapeos";
  const module = raw.module;
  if (typeof module !== "string" || module.length > 256 || !/^(?:\.{1,2}\/|@\/|@?[A-Za-z0-9_])[A-Za-z0-9@._/-]*$/.test(module) || module.endsWith("/") || module.includes("//")) {
    return "Code Connect: módulo relativo o de paquete, sin URL ni código";
  }
  if (typeof raw.export !== "string" || !IDENTIFIER.test(raw.export) || (raw.export !== "default" && RESERVED.has(raw.export))) return "Code Connect: export debe ser un identificador o default";
  const targets = new Set<string>();
  for (const field of ["props", "slots"] as const) {
    if (raw[field] === undefined) continue;
    const map = ownRecord(raw[field]);
    if (!map || Object.keys(map).length > 64) return "Code Connect: máximo 64 mapeos por grupo";
    for (const [key, target] of Object.entries(map)) {
      if (!safeKey(key) || !safeProp(target)) return "Code Connect: nombre de propiedad no permitido";
      if (targets.has(target)) return "Code Connect: dos mapeos no pueden escribir la misma prop";
      targets.add(target);
    }
  }
  return null;
}

/** El patch puede no incluir reusable: el dueño se comprueba al terminar el lote. */
export function codeConnectPropProblem(type: string, props: object): string | null {
  const value = (props as { codeConnect?: unknown }).codeConnect;
  if (value === undefined || value === null) return null;
  if (type !== "frame") return "Code Connect: solo un frame de componente o conjunto";
  return codeConnectProblem(value);
}

export function checkCodeConnect(doc: JavDocument): string | null {
  let problem: string | null = null;
  for (const page of doc.pages) walk(page.children, node => {
    if (problem || node.codeConnect === undefined) return;
    problem = codeConnectPropProblem(node.type, node);
    if (!problem && !(node.reusable || isVariantSet(node))) problem = "Code Connect: requiere un componente reutilizable o conjunto de variantes";
    if (!problem && setOfVariant(doc, node.id)) problem = "Code Connect: configura la conexión en el conjunto de variantes";
  });
  return problem;
}

/** Una variante comparte conexión con su conjunto, igual que las propiedades. */
export function codeConnectOwner(doc: JavDocument, compId: string): JavNode | null {
  const comp = locate(doc, compId)?.node;
  if (!comp?.reusable && !isVariantSet(comp)) return null;
  return setOfVariant(doc, compId) ?? comp!;
}

export function codeConnectOf(doc: JavDocument, compId: string): CodeConnectDef | null {
  const value = codeConnectOwner(doc, compId)?.codeConnect;
  return value && !codeConnectProblem(value) ? value : null;
}
