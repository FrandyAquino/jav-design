import { documentNameProblem, DOCUMENT_NAME_MAX } from "../../../../core/model/documentName.ts";
import { searchMatches, type HomeDocument } from "../homeModel.ts";
import type { ProjectSummary } from "../useHomeSummary.ts";

export const KITS = [
  { id: "all", label: "Todos" },
  { id: "jav", label: "Jav Kit" },
  { id: "arc", label: "Arc UI" },
  { id: "shadcn", label: "shadcn/ui" },
  { id: "blank", label: "En blanco" },
  { id: "other", label: "Otros" },
] as const;
export type Filter = typeof KITS[number]["id"];
export const SORTS = {
  newest: ["Modificado · reciente primero", "última modificación"],
  oldest: ["Modificado · antiguo primero", "fecha más antigua"],
  az: ["Nombre · A a Z", "nombre de A a Z"],
  za: ["Nombre · Z a A", "nombre de Z a A"],
};
export type ProjectSort = keyof typeof SORTS;
export interface Project extends HomeDocument {
  info?: ProjectSummary;
  kit: Exclude<Filter,"all"> | null;
  label: string;
  modified: number;
  nameKey: string;
}
const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
const nameKey = (name: string) => name.normalize("NFC").trim().toLocaleLowerCase("es");

function primaryKit(kits?: string[] | null): Project["kit"] {
  if (!kits) return null;
  if (kits.some(id => id === "arc" || id.startsWith("arc-"))) return "arc";
  if (kits.includes("shadcn")) return "shadcn";
  if (kits.includes("jav")) return "jav";
  return kits.length ? "other" : "blank";
}

export function projectIndex(documents: HomeDocument[], summaries: ProjectSummary[] | undefined, sort: ProjectSort) {
  const infoById = new Map(summaries?.map(info => [info.id, info]));
  const rows = documents.map((doc): Project => {
    const record = infoById.get(doc.id);
    const modified = Date.parse(doc.updatedAt);
    const info = record && (record.updatedAt === doc.updatedAt || Date.parse(record.updatedAt) === modified) ? record : undefined;
    const kit = primaryKit(info?.kits);
    const label = kit === "other" ? info!.kits!.join(", ") : KITS.find(item => item.id === kit)?.label ?? "Sin datos";
    return { ...doc, info, kit, label, modified: Number.isFinite(modified) ? modified : 0, nameKey: nameKey(doc.name) };
  });
  rows.sort((a,b) => {
    const delta = sort === "az" || sort === "za" ? collator.compare(a.name, b.name) : b.modified - a.modified;
    return (sort === "oldest" || sort === "za" ? -delta : delta) || a.id.localeCompare(b.id);
  });
  const groups = new Map<string, Project[]>();
  for (const row of rows) {
    const group = groups.get(row.nameKey);
    if (group) group.push(row);
    else groups.set(row.nameKey, [row]);
  }
  return { rows, groups };
}

export function filterProjects(rows: Project[], query: string, filter: Filter) {
  const matches = query.trim() ? rows.filter(row => searchMatches(row.name, query)) : rows;
  const counts = new Map<Filter, number>([["all", matches.length]]);
  for (const row of matches) if (row.kit) counts.set(row.kit, (counts.get(row.kit) ?? 0) + 1);
  return { counts, visible: filter === "all" ? matches : matches.filter(row => row.kit === filter) };
}

export function suggestNames(batch: Project[], all: Project[], coverName: (id: string, updatedAt: string) => string | null | undefined) {
  const used = new Set(all.map(row => row.nameKey));
  const nextNumber = new Map<string, number>();
  return batch.map(row => {
    const title = coverName(row.id, row.updatedAt)?.replace(/\s+/g, " ").trim();
    const fallback = row.kit && row.kit !== "blank" ? row.label : row.name;
    const base = title && !documentNameProblem(title) && nameKey(title) !== row.nameKey ? title : fallback;
    let proposal = base;
    const key = nameKey(base);
    let i = nextNumber.get(key) ?? 2;
    while (used.has(nameKey(proposal))) {
      const suffix = " " + i++;
      proposal = base.slice(0, DOCUMENT_NAME_MAX - suffix.length).trimEnd() + suffix;
    }
    nextNumber.set(key, i);
    used.add(nameKey(proposal));
    return proposal;
  });
}

export function renameProblem(batch: Project[], all: Project[], names: string[]) {
  const ids = new Set(batch.map(row => row.id));
  const occupied = new Set(all.filter(row => !ids.has(row.id)).map(row => row.nameKey));
  const current = new Map(all.map(row => [row.id, row.name]));
  for (const [i, row] of batch.entries()) {
    if (current.get(row.id) !== row.name) return "La biblioteca cambió. Cierra el diálogo y revisa los proyectos.";
    const name = names[i]!;
    const issue = documentNameProblem(name);
    if (issue) return issue;
    const key = nameKey(name);
    if (occupied.has(key)) return "Elige un nombre diferente para cada proyecto.";
    occupied.add(key);
  }
  return null;
}
