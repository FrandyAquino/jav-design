import type { JavDocument, JavNode } from "../../core/model/types.ts";
import { walk } from "../../core/model/tree.ts";
import { addTarget, type HomeTargets } from "./homeSearch.ts";

// Identidades de las raíces y de un hijo canónico. Importar un kit conserva ambos ids.
// Una prueba contrasta este manifiesto ligero con el catálogo completo.
const kitMarkers = [
  ["arc", "arc-kit", "arc-kit-head"], ["shadcn", "sh-kit", "sh-kit-head"], ["jav", "jav-kit", "jav-button"],
  ["folio", "fo-kit", "fo-kit-title"], ["pulso", "pu-kit", "pu-kit-title"], ["brote", "br-kit", "br-kit-title"],
  ["arc-blocks", "arc-blocks-kit", "arc-blocks-kit-head"], ["arc-ai", "arc-ai-kit", "arc-ai-kit-head"],
  ["arc-forms", "arc-forms-kit", "arc-forms-kit-head"], ["arc-ai-plus", "arc-ai-plus-kit", "arc-ai-plus-kit-head"],
  ["arc-charts", "arc-charts-kit", "arc-charts-kit-head"], ["arc-special", "arc-special-kit", "arc-special-kit-head"],
  ["arc-pages", "arc-pages-kit", "arc-pages-kit-head"], ["arc-site", "arc-site-kit", "arc-site-kit-head"],
  ["referencias", "rf-index", "rf-index-head"],
] as const;
const markers = new Map<string, typeof kitMarkers[number]>(kitMarkers.map(marker => [marker[1], marker]));
export const HOME_KIT_IDS = kitMarkers.map(([id]) => id);
export const HOME_SYSTEMS = [
  { id: "arc", name: "Arc", components: 80 },
  { id: "shadcn", name: "shadcn/ui", components: 72 },
  { id: "jav", name: "Jav Kit", components: 4 },
] as const;

export function homeCover(doc: JavDocument, preferred?: string): JavNode | undefined {
  const frames = doc.pages.filter(page => !page.library).flatMap(page => page.children)
    .filter(node => node.type === "frame" && node.visible !== false && !node.note);
  const regular = frames.filter(node => !node.reusable && !node.children?.some(child => child.reusable));
  return frames.find(node => node.id === preferred)
    ?? regular.find(node => node.children?.some(child => child.visible !== false && child.type !== "text"))
    ?? regular[0] ?? frames.find(node => !node.reusable) ?? frames[0];
}

export interface HomeFacts {
  pages: number;
  screens: number;
  kits: string[];
  updatedAt?: string;
  width?: number;
  height?: number;
}

export function homeFacts(doc: JavDocument, search?: HomeTargets): HomeFacts {
  let screens = 0;
  const kits = new Set<string>();
  for (const page of doc.pages) {
    screens += page.children.filter(node => node.type === "frame").length;
    if (search && !page.library) addTarget(search, "page", page.id, page.name);
    walk(page.children, (node, parent) => {
      if (search && !page.library) {
        if (node.reusable) addTarget(search, "component", page.id, node.name, node.id);
        else if (!parent && node.type === "frame") addTarget(search, "screen", page.id, node.name, node.id);
      }
      const marker = markers.get(node.id);
      if (marker && node.type === "frame" && node.children?.some(child => child.id === marker[2])) kits.add(marker[0]);
    });
  }
  const cover = homeCover(doc);
  const timestamp = doc.meta?.updatedAt;
  const date = typeof timestamp === "string" && timestamp.length <= 40 ? Date.parse(timestamp) : NaN;
  return {
    pages: doc.pages.length, screens, kits: [...kits].sort(),
    ...(Number.isFinite(date) ? { updatedAt: new Date(date).toISOString() } : {}),
    ...(typeof cover?.width === "number" && cover.width > 0 ? { width: cover.width } : {}),
    ...(typeof cover?.height === "number" && cover.height > 0 ? { height: cover.height } : {}),
  };
}

export function homeMetadata(doc: JavDocument) {
  const search: HomeTargets = { entries: [], complete: true };
  return { facts: homeFacts(doc, search), search };
}
