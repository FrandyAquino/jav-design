import { paintsOf, colorUses, shadowsOf } from "../model/paints.ts";
import { resolvePage } from "../model/pages.ts";
import { aliasTarget } from "../model/themes.ts";
import { locate } from "../model/tree.ts";
import type { JavDocument, JavNode, ThemeModes } from "../model/types.ts";
import { simpleFill } from "../render/cssPrimitives.ts";
import { resolveNumber, resolveValue, resolveVariable } from "../render/resolve.ts";
import { applyTheme, defaultModes } from "../render/theme.ts";
import { DEFAULT_PAGE_BACKGROUND } from "../export/exportHtml.ts";
import { BRAND_GUIDE_PREFIX } from "../library/brandStyle.ts";

export type AuditKind = "contrast" | "contrast-unknown" | "small-text" | "image-description" |
  "missing-token" | "unused-token" | "typography-inconsistency" | "color-inconsistency" | "instance-unchecked";
export interface AuditFinding {
  id: string;
  kind: AuditKind;
  severity: "error" | "warning" | "info";
  nodeIds: string[];
  message: string;
  suggestion: string;
  variable?: string;
  ratio?: number;
  requiredRatio?: number;
}
export interface AuditOptions { page?: string; ids?: string[] }
export interface DesignAudit {
  findings: AuditFinding[];
  summary: { nodes: number; texts: number; contrastChecked: number; contrastUnknown: number; errors: number; warnings: number; info: number };
  scope: { page: string | null; ids: string[] | null };
  limitations: string[];
  truncated: boolean;
}

type RGB = [number, number, number];
const MAX_FINDINGS = 500;
const MAX_COLOR_GROUPS = 128;
const MAX_OVERLAP_SIBLINGS = 200;
const REFERENCE_KEYS = new Set(["fill", "color", "stroke", "shadow", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing",
  "width", "height", "x", "y", "gap", "padding", "radius", "blur", "backdropBlur", "minWidth", "maxWidth", "minHeight", "maxHeight", "src"]);

function rgb(value: unknown): RGB | null {
  if (typeof value !== "string") return null;
  let color = value.trim().toLowerCase();
  color = ({ black: "#000000", white: "#ffffff", red: "#ff0000", blue: "#0000ff", green: "#008000" } as Record<string, string>)[color] ?? color;
  if (/^#[0-9a-f]{3}$/.test(color)) color = `#${[...color.slice(1)].map((s) => s + s).join("")}`;
  if (/^#[0-9a-f]{4}$/.test(color) && color.endsWith("f")) color = `#${[...color.slice(1, 4)].map((s) => s + s).join("")}`;
  if (/^#[0-9a-f]{8}$/.test(color) && color.endsWith("ff")) color = color.slice(0, 7);
  if (/^#[0-9a-f]{6}$/.test(color)) return [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16)) as RGB;
  const match = /^rgba?\(\s*([\d.]+)(%)?[,\s]+([\d.]+)(%)?[,\s]+([\d.]+)(%)?(?:\s*[,/]\s*(1|100%))?\s*\)$/.exec(color);
  if (!match) return null;
  const channels = [1, 3, 5].map((i) => Number(match[i]) * (match[i + 1] ? 2.55 : 1));
  return channels.every((n) => Number.isFinite(n) && n >= 0 && n <= 255) ? channels as RGB : null;
}
function luminance(color: RGB): number {
  const channels = color.map((channel) => {
    const n = channel / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
function contrast(a: RGB, b: RGB): number {
  const l1 = luminance(a), l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function background(doc: JavDocument, node: JavNode, inherited: RGB | null, modes: ThemeModes): RGB | null {
  if (node.type === "text" || node.type === "icon") return inherited;
  if (node.type === "image" || node.type === "instance") return null;
  const paints = paintsOf(node.fill).filter((p) => p.visible !== false);
  if (paints.length === 0) return inherited;
  if (paints.length !== 1) return null;
  const paint = paints[0];
  if (paint.type !== "solid" || (paint.opacity ?? 1) !== 1 || (paint.blendMode ?? "normal") !== "normal") return null;
  const value = resolveValue(doc, paint.color, modes);
  if (value === "transparent") return inherited;
  return rgb(value);
}

function uncertainEffects(doc: JavDocument, node: JavNode, modes: ThemeModes): boolean {
  return (node.opacity ?? 1) !== 1 || (node.blendMode ?? "normal") !== "normal" ||
    resolveNumber(doc, node.blur, 0, modes) !== 0 || resolveNumber(doc, node.backdropBlur, 0, modes) !== 0 ||
    !!node.mask || shadowsOf(node.shadow).some((s) => s.visible !== false && s.inset === true);
}
function box(node: JavNode): [number, number, number, number] | null {
  if ((node.rotation ?? 0) !== 0 || typeof node.width !== "number" || typeof node.height !== "number") return null;
  return [node.x ?? 0, node.y ?? 0, node.width, node.height];
}
function outsideParent(node: JavNode, parent: JavNode | null): boolean {
  if (!parent || (parent.layout && parent.layout !== "none" && !node.absolute)) return false;
  if (node.rotation) return true;
  const x = node.x ?? 0, y = node.y ?? 0;
  return x < 0 || y < 0 ||
    (typeof parent.width === "number" && (x >= parent.width || (typeof node.width === "number" && x + node.width > parent.width))) ||
    (typeof parent.height === "number" && (y >= parent.height || (typeof node.height === "number" && y + node.height > parent.height)));
}
function overlappingSibling(node: JavNode, visible: JavNode[], flowSeparated: boolean): boolean {
  if (visible.length <= 1 || flowSeparated) return false;
  if (visible.length > MAX_OVERLAP_SIBLINGS) return true;
  const own = box(node);
  return visible.some((peer) => {
    if (peer === node) return false;
    const other = box(peer);
    if (!own || !other || peer.shadow) return true;
    return own[0] < other[0] + other[2] && own[0] + own[2] > other[0] && own[1] < other[1] + other[3] && own[1] + own[3] > other[1];
  });
}

function references(value: unknown, out: Set<string>): void {
  const alias = aliasTarget(value);
  if (alias !== null) out.add(alias);
  else if (Array.isArray(value)) value.forEach((item) => references(item, out));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => references(item, out));
}
function nodeReferences(node: JavNode): Set<string> {
  const refs = new Set<string>();
  for (const [key, value] of Object.entries(node)) {
    if (REFERENCE_KEYS.has(key) || key === "motion") references(value, refs);
    if (key === "overrides" && value && typeof value === "object") {
      for (const patch of Object.values(value)) {
        if (!patch || typeof patch !== "object") continue;
        for (const [prop, content] of Object.entries(patch)) if (REFERENCE_KEYS.has(prop)) references(content, refs);
      }
    }
  }
  return refs;
}

/** Static checks on concrete layers. No operations, renderer side effects or document mutation. */
export function auditDesign(doc: JavDocument, options: AuditOptions = {}): DesignAudit {
  const page = options.page === undefined ? null : resolvePage(doc, options.page);
  if (options.page !== undefined && !page) throw new Error("La página de la auditoría no existe.");
  const ids = options.ids === undefined ? null : new Set(options.ids);
  if (ids?.size === 0) throw new Error("Selecciona al menos una capa para auditar.");
  for (const id of ids ?? []) {
    const found = locate(doc, id);
    if (!found || (page && found.page !== page)) throw new Error(`La capa «${id}» no existe en el alcance de la auditoría.`);
  }
  const result: DesignAudit = {
    findings: [],
    summary: { nodes: 0, texts: 0, contrastChecked: 0, contrastUnknown: 0, errors: 0, warnings: 0, info: 0 },
    scope: { page: page?.id ?? null, ids: ids ? [...ids] : null },
    limitations: [
      "Análisis estático de capas visibles: no certifica accesibilidad completa, semántica, teclado ni lectores de pantalla.",
      "El contraste se calcula con sRGB opaco (hex, rgb y nombres básicos), en el tema efectivo de cada capa. Pintura compleja, efectos o composición incierta requieren revisión visual.",
      `Con más de ${MAX_OVERLAP_SIBLINGS} hermanos fuera de flujo, las superposiciones se consideran inciertas para mantener acotado el análisis.`,
      "El nombre de una imagen sirve como descripción de diseño; no acredita un atributo alt en el código exportado.",
      "Las instancias requieren revisar su render: no se expanden variantes ni overrides para certificar contraste.",
    ],
    truncated: false,
  };
  const add = (finding: Omit<AuditFinding, "id">) => {
    result.summary[finding.severity === "error" ? "errors" : finding.severity === "warning" ? "warnings" : "info"]++;
    if (result.findings.length >= MAX_FINDINGS) { result.truncated = true; return; }
    result.findings.push({ id: `audit-${result.findings.length + 1}`, ...finding, nodeIds: finding.nodeIds.slice(0, 100) });
  };
  const used = new Set<string>();
  const absent = new Map<string, Set<string>>();
  const allRefs = (name: string) => {
    if (used.has(name)) return;
    used.add(name);
    const variable = Object.hasOwn(doc.variables, name) ? doc.variables[name] : undefined;
    if (!variable) return;
    for (const value of [variable.value, ...Object.values(variable.values ?? {})]) {
      const target = aliasTarget(value);
      if (target !== null) allRefs(target);
    }
  };
  const usage = (nodes: JavNode[]) => nodes.forEach((node) => { nodeReferences(node).forEach((ref) => allRefs(ref)); usage(node.children ?? []); });
  for (const p of doc.pages) { const ref = aliasTarget(p.background); if (ref) allRefs(ref); usage(p.children); }

  const roles = new Map<string, { id: string; signature: string }[]>();
  const colors = new Map<string, { rgb: RGB; ids: Set<string> }>();
  let colorsOmitted = false;
  const checkRefs = (refs: Set<string>, nodeIds: string[], modes: ThemeModes) => {
    for (const ref of refs) {
      const resolved = resolveVariable(doc, ref, modes);
      if (!resolved.problem) continue;
      const variable = resolved.chain.at(-1) ?? ref;
      const affected = absent.get(variable) ?? new Set<string>();
      nodeIds.forEach((id) => affected.add(id)); absent.set(variable, affected);
    }
  };
  const visit = (nodes: JavNode[], parent: JavNode | null, inherited: RGB | null, modes: ThemeModes, unsafe: boolean, selected: boolean) => {
    const visible = nodes.filter((node) => node.visible !== false && node.opacity !== 0 && !node.note);
    const flowSeparated = !!parent?.layout && parent.layout !== "none" && visible.every((node) => !node.absolute && !node.rotation && !node.shadow);
    for (const node of visible) {
      const active = selected || ids === null || ids.has(node.id);
      const ownModes = applyTheme(doc, modes, node.theme);
      const uncertain = unsafe || uncertainEffects(doc, node, ownModes) || outsideParent(node, parent) || overlappingSibling(node, visible, flowSeparated);
      const ownBackground = background(doc, node, inherited, ownModes);
      if (active) {
        result.summary.nodes++;
        checkRefs(nodeReferences(node), [node.id], ownModes);
        if (node.type === "instance") add({ kind: "instance-unchecked", severity: "info", nodeIds: [node.id], message: "Instancia sin evaluar visualmente.", suggestion: "Revisa la variante, los overrides y el contraste en su contexto renderizado." });
        if (node.type === "image" && (!node.name?.trim() || /^(?:imagen|image|foto|photo)(?:\s*\d+)?$/i.test(node.name.trim()))) {
          add({ kind: "image-description", severity: "warning", nodeIds: [node.id], message: "La imagen carece de una descripción de diseño útil.", suggestion: "Asigna un nombre descriptivo y especifica si es informativa o decorativa; comprueba su alternativa textual en la implementación." });
        }
        if (node.type === "text" && node.text?.trim()) {
          result.summary.texts++;
          const size = resolveNumber(doc, node.fontSize, 16, ownModes);
          const weight = resolveNumber(doc, node.fontWeight, 400, ownModes);
          if (size < 12) add({ kind: "small-text", severity: "warning", nodeIds: [node.id], message: `Texto de ${size} px: puede resultar difícil de leer.`, suggestion: "Revisa su legibilidad a tamaño real y considera al menos 12 px; no es un umbral de conformidad WCAG." });
          const foreground = rgb(resolveValue(doc, node.color ?? simpleFill(node) ?? "#111111", ownModes));
          if (uncertain || !foreground || !ownBackground) {
            result.summary.contrastUnknown++;
            add({ kind: "contrast-unknown", severity: "info", nodeIds: [node.id], message: "Contraste no evaluable con certeza desde las propiedades estáticas.", suggestion: "Mide los colores renderizados: revisa fondos, superposiciones, transparencias y efectos antes de aprobar." });
          } else {
            result.summary.contrastChecked++;
            const ratio = contrast(foreground, ownBackground);
            const requiredRatio = size >= 24 || (size >= 14 * 96 / 72 && weight >= 700) ? 3 : 4.5;
            if (ratio < requiredRatio) add({ kind: "contrast", severity: "error", nodeIds: [node.id], ratio, requiredRatio, message: `Contraste ${ratio.toFixed(2)}:1; WCAG AA requiere ${requiredRatio}:1 para este texto.`, suggestion: "Ajusta el color del texto o del fondo y vuelve a medir; conserva la intención de los tokens de marca." });
          }
          if (node.name?.trim()) {
            const role = node.name.trim().toLowerCase();
            const group = roles.get(role) ?? [];
            group.push({ id: node.id, signature: `${resolveValue(doc, node.fontFamily ?? "Inter", ownModes)}|${size}|${weight}` });
            roles.set(role, group);
          }
        }
        for (const use of colorUses(node)) {
          const color = rgb(resolveValue(doc, use.value, ownModes));
          if (!color) continue;
          const key = color.join(",");
          const group = colors.get(key);
          if (group) group.ids.add(node.id);
          else if (colors.size < MAX_COLOR_GROUPS) colors.set(key, { rgb: color, ids: new Set([node.id]) });
          else colorsOmitted = true;
        }
      }
      visit(node.children ?? [], node, ownBackground, ownModes, uncertain, active);
    }
  };
  for (const p of page ? [page] : doc.pages.filter((p) => !p.library)) {
    const modes = defaultModes(doc);
    const pageRefs = new Set<string>(); references(p.background, pageRefs); checkRefs(pageRefs, [], modes);
    visit(p.children, null, rgb(resolveValue(doc, p.background ?? DEFAULT_PAGE_BACKGROUND, modes)), modes, false, false);
  }
  for (const [variable, nodeIds] of absent) add({ kind: "missing-token", severity: "error", nodeIds: [...nodeIds], variable, message: `La referencia «$${variable}» no se puede resolver (ausente, ciclo o tipo incompatible).`, suggestion: "Repara la referencia o define un token compatible antes de ajustar el diseño." });
  if (!page && !ids) for (const variable of Object.keys(doc.variables).sort()) {
    if (variable.startsWith(BRAND_GUIDE_PREFIX)) continue;
    if (!used.has(variable)) add({ kind: "unused-token", severity: "info", nodeIds: [], variable, message: `«$${variable}» no tiene consumidores en las capas del documento.`, suggestion: "Comprueba si se reserva para futuros diseños o consumidores externos antes de eliminarlo." });
  }
  else result.limitations.push("Los tokens sin uso se comprueban solo al auditar el documento completo.");
  for (const [role, entries] of roles) {
    if (entries.length < 3) continue;
    const groups = new Map<string, string[]>();
    for (const entry of entries) {
      let group = groups.get(entry.signature);
      if (!group) { group = []; groups.set(entry.signature, group); }
      group.push(entry.id);
    }
    const ranked = [...groups.values()].sort((a, b) => b.length - a.length);
    if (ranked.length > 1 && ranked[0].length > entries.length / 2) add({ kind: "typography-inconsistency", severity: "info", nodeIds: ranked.slice(1).flat(), message: `Posible inconsistencia tipográfica entre capas llamadas «${role}».`, suggestion: "Comprueba si cumplen el mismo rol; si lo hacen, unifica familia, tamaño y peso mediante tokens." });
  }
  const palette = [...colors.values()];
  for (let i = 0; i < palette.length; i++) for (let j = i + 1; j < palette.length; j++) {
    const a = palette[i], b = palette[j];
    const distance = Math.hypot(...a.rgb.map((value, index) => value - b.rgb[index]));
    if (distance > 0 && distance <= 10 && (a.ids.size >= 2 || b.ids.size >= 2)) add({ kind: "color-inconsistency", severity: "info", nodeIds: [...new Set([...a.ids, ...b.ids])], message: "Dos colores usados son muy próximos; podrían representar el mismo rol.", suggestion: "Comprueba si la diferencia es intencional. Si no, usa el mismo token de color; no cambies estados o matices deliberados." });
  }
  if (colorsOmitted) result.limitations.push(`La comparación de colores próximos se limita a los primeros ${MAX_COLOR_GROUPS} colores.`);
  if (result.truncated) result.limitations.push(`Se muestran los primeros ${MAX_FINDINGS} hallazgos. Los recuentos incluyen los demás.`);
  return result;
}
