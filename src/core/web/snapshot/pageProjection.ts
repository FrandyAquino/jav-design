// Solo para la captura en vivo de página. Las cajas del snapshot ya incluyen el scroll de los paneles,
// pero las cajas en flujo del documento usan coordenadas de documento.
import { WEB_LIMITS, WEB_MAX_COORD } from "../webTree.ts";
import { webClipsOverflow } from "./snapshotStyle.ts";
import { snapshotStyle, type SnapshotDocument, type SnapshotLayout, type SnapshotRect } from "./snapshotTypes.ts";

export interface PageProjection {
  extent: number;
  viewportScroll?: { x: number; y: number };
  owner?: { id: number; scroll: number; growth: number; scrollRect?: SnapshotRect };
  sticky: { id: number; dx: number; dy: number }[];
}

const numberIn = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const id = (v: unknown): v is number => numberIn(v, 1, 0x7fffffff) && Number.isInteger(v);
const record = (v: unknown): Record<string, unknown> | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const coordinate = (v: unknown): v is number => numberIn(v, -WEB_MAX_COORD, WEB_MAX_COORD);

export const MAX_STICKY_ANCHORS = 128;
export const MAX_PAGE_PANES = 8;

export function readPageProjection(raw: unknown): PageProjection | null {
  const p = record(raw);
  if (!p || !numberIn(p.extent, 1, WEB_MAX_COORD) || !Array.isArray(p.sticky) || p.sticky.length > MAX_STICKY_ANCHORS) return null;
  const sticky: PageProjection["sticky"] = [];
  const seen = new Set<number>();
  for (const value of p.sticky) {
    const s = record(value);
    if (!s || !id(s.id) || seen.has(s.id) || !numberIn(s.dx, -WEB_MAX_COORD, WEB_MAX_COORD) || !numberIn(s.dy, -WEB_MAX_COORD, WEB_MAX_COORD)) return null;
    sticky.push({ id: s.id, dx: s.dx, dy: s.dy });
    seen.add(s.id);
  }
  const result: PageProjection = { extent: p.extent, sticky };
  if (p.viewportScroll !== undefined) {
    const scroll = record(p.viewportScroll);
    if (!scroll || !coordinate(scroll.x) || !coordinate(scroll.y)) return null;
    result.viewportScroll = { x: scroll.x, y: scroll.y };
  }
  if (p.owner === undefined) return result;
  const owner = record(p.owner);
  if (!owner || !id(owner.id) || !coordinate(owner.scroll) || !numberIn(owner.growth, 0, WEB_LIMITS.maxPageHeight)) return null;
  result.owner = { id: owner.id, scroll: owner.scroll, growth: owner.growth };
  if (owner.scrollRect !== undefined) {
    const rect = record(owner.scrollRect);
    if (!rect || !coordinate(rect.x) || rect.y !== owner.scroll || !numberIn(rect.w, 1, WEB_MAX_COORD) || !numberIn(rect.h, 1, WEB_MAX_COORD)) return null;
    result.owner.scrollRect = { x: rect.x, y: owner.scroll, w: rect.w, h: rect.h };
  }
  return result;
}

// Chromium puede redondear scrollRects y el scroll del viewport de forma distinta a CSSOM.
const withinCssPixel = (a: number, b: number) => Math.abs(a - b) <= 1;

function paneFitsClip(layout: SnapshotLayout, pane: number, ancestor: number): boolean {
  const paneClient = layout.clientRects?.[pane];
  const clipClient = layout.clientRects?.[ancestor];
  const scrolled = layout.scrollRects?.[ancestor];
  if (!paneClient || !clipClient || !scrolled) return false;
  const paneBounds = layout.bounds[pane];
  const clipBounds = layout.bounds[ancestor];
  const x = paneBounds.x + paneClient.x - (clipBounds.x + clipClient.x);
  const y = paneBounds.y + paneClient.y - (clipBounds.y + clipClient.y);
  const overflowX = snapshotStyle(layout, ancestor, "overflow-x");
  const overflowY = snapshotStyle(layout, ancestor, "overflow-y");
  return (!overflowX || overflowX === "visible" || x >= -1 && x + paneClient.w <= clipClient.w + 1) &&
    (!overflowY || overflowY === "visible" || withinCssPixel(scrolled.y, 0) && scrolled.h <= clipClient.h + 1 &&
      y >= -1 && y + paneClient.h <= clipClient.h + 1);
}

/** Crece la línea de ancestros que contiene el panel y desplaza solo el flujo que queda debajo. */
export function projectPage(doc: SnapshotDocument, spec: PageProjection) {
  const { nodes, layout } = doc;
  const anchors = new Map(spec.sticky.map(s => [s.id, s]));
  let foundAnchors = 0;
  if (anchors.size) {
    for (let i = 0; i < nodes.count; i++) {
      if (anchors.has(nodes.backendId[i]) && snapshotStyle(layout, layout.firstOfNode[i], "position") === "sticky") foundAnchors++;
    }
  }
  const expanded = new Map<number, number>();
  const following = new Set<number>();
  const scroll = spec.viewportScroll;
  let matches = !scroll || withinCssPixel(doc.scroll.x, scroll.x) && withinCssPixel(doc.scroll.y, scroll.y);
  let ownerIndex = -1;
  if (spec.owner) {
    ownerIndex = nodes.backendId.indexOf(spec.owner.id);
    const ownerLayout = layout.firstOfNode[ownerIndex] ?? -1;
    if (ownerLayout >= 0) {
      const measured = spec.owner.scrollRect;
      const actual = layout.scrollRects?.[ownerLayout];
      if (measured) matches = matches && /^(auto|scroll|overlay)$/.test(snapshotStyle(layout, ownerLayout, "overflow-y")) &&
        !!actual && withinCssPixel(actual.x, measured.x) && withinCssPixel(actual.y, measured.y) &&
        withinCssPixel(actual.w, measured.w) && withinCssPixel(actual.h, measured.h);
      const box = layout.bounds[ownerLayout];
      const growth = spec.owner.growth;
      expanded.set(ownerIndex, growth);
      const branches = new Map<number, { child: number; bottom: number }>();
      let bottom = box.y + box.h;
      for (let child = ownerIndex, p = nodes.parent[child]; p >= 0; child = p, p = nodes.parent[p]) {
        branches.set(p, { child, bottom });
        const ancestor = layout.firstOfNode[p];
        if (measured && webClipsOverflow(doc, ancestor) && !paneFitsClip(layout, ownerLayout, ancestor)) matches = false;
        const bounds = layout.bounds[ancestor];
        if (bounds) {
          expanded.set(p, Math.max(0, bottom + growth - (bounds.y + bounds.h), growth));
          bottom = Math.max(bottom, bounds.y + bounds.h);
        }
      }
      for (let i = ownerIndex + 1; i < nodes.count; i++) {
        const branch = branches.get(nodes.parent[i]);
        if (!branch || i <= branch.child) continue;
        const l = layout.firstOfNode[i];
        const b = layout.bounds[l];
        if (!b || b.y < branch.bottom - 1) continue;
        const position = snapshotStyle(layout, l, "position");
        if (position !== "absolute" && position !== "fixed") following.add(i);
      }
    }
  }
  return {
    extent: spec.extent,
    found: matches && foundAnchors === anchors.size && (!spec.owner || expanded.has(ownerIndex)),
    ownerIndex,
    offset(i: number) {
      const anchor = anchors.get(nodes.backendId[i]);
      return { dx: anchor?.dx ?? 0, dy: (anchor?.dy ?? 0) + (following.has(i) ? spec.owner!.growth : 0) };
    },
    grow: (i: number) => expanded.get(i) ?? 0,
    childShift: (i: number) => i === ownerIndex ? spec.owner!.scroll : 0,
  };
}
