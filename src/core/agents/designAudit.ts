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
import { isFreeChild } from "../model/layout.ts";
import { overflowOf } from "../model/overflow.ts";
import { oneLine } from "../model/text.ts";
import { walk } from "../model/tree.ts";
import { expandInstance } from "../render/resolve.ts";
import {
  fixedBox, isCompactLabel, isDecorative, isGlyphLabel, isTouchTarget, MAX_OVERLAP_SIBLINGS, MOBILE_MAX_WIDTH, nearAlignedGroups, overlappingSibling, radiusKey, SPACING_SCALE, tokenIndex, TOUCH_MIN, type TokenIndex,
} from "./designAuditRules.ts";
import { withAlternateModes } from "./designAuditModes.ts";
import { autoLayoutOverflow, createLiteralCollector, newRootStats, recordRadius, recordText, rootFindings, type RootStats } from "./designAuditCraft.ts";

export type AuditKind = "contrast" | "contrast-unknown" | "small-text" | "image-description" |
  "missing-token" | "unused-token" | "typography-inconsistency" | "color-inconsistency" | "instance-unchecked" |
  "spacing-off-scale" | "literal-instead-of-token" | "radius-inconsistency" | "clipped-content" | "text-overflow" |
  "touch-target" | "type-scale" | "near-alignment";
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
  /** Valor medido (px, «44×32», nº de tamaños…) del hallazgo. */
  value?: number | string;
  /** `estimated`: heurística sin medir el DOM (texto desbordado). */
  measurement?: "estimated";
  /** Modo de tema («Modo · Oscuro») donde aparece el fallo, si no es el predeterminado. */
  mode?: string;
  /** Capas afectadas que no caben en `nodeIds` (tope de 100 por hallazgo). Opcional y aditivo. */
  omittedNodeIds?: number;
}
export interface AuditOptions { page?: string; ids?: string[] }
export interface DesignAudit {
  findings: AuditFinding[];
  summary: {
    nodes: number; texts: number; contrastChecked: number; contrastUnknown: number; errors: number; warnings: number; info: number;
    /** Instancias auditadas sobre su expansión (variante, overrides y slots). */
    instancesExpanded: number;
    /** Hallazgos por tipo, incluidos los que no caben en `findings`. */
    byKind: Partial<Record<AuditKind, number>>;
  };
  scope: { page: string | null; ids: string[] | null };
  limitations: string[];
  truncated: boolean;
  /** Alguna regla con tope por tipo omitió hallazgos (`summary.byKind` los cuenta). Opcional y aditivo. */
  kindCapped?: true;
}

type RGB = [number, number, number];
const MAX_FINDINGS = 500;
const MAX_COLOR_GROUPS = 128;
/** Tope por tipo para las reglas de oficio: un problema sistemático no debe tapar los demás. */
const MAX_PER_KIND = 60;
const CRAFT_KINDS = new Set<AuditKind>(["contrast-unknown", "spacing-off-scale", "literal-instead-of-token", "radius-inconsistency", "clipped-content", "text-overflow", "touch-target", "type-scale", "near-alignment"]);
/** Nodos expandidos de instancias en toda la auditoría. */
const MAX_AUDIT_EXPANDED = 20_000;
/** Hallazgos retenidos antes de ordenar por gravedad (los recuentos siguen contando todos). */
const MAX_PENDING = 5000;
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
const over = (fg: RGB, bg: RGB, alpha: number): RGB => fg.map((v, i) => v * alpha + bg[i]! * (1 - alpha)) as RGB;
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
function outsideParent(node: JavNode, parent: JavNode | null): boolean {
  if (!parent || (parent.layout && parent.layout !== "none" && !node.absolute)) return false;
  if (node.rotation) return true;
  const x = node.x ?? 0, y = node.y ?? 0;
  return x < 0 || y < 0 ||
    (typeof parent.width === "number" && (x >= parent.width || (typeof node.width === "number" && x + node.width > parent.width))) ||
    (typeof parent.height === "number" && (y >= parent.height || (typeof node.height === "number" && y + node.height > parent.height)));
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

interface VisitContext { root: RootStats | null; inTarget: boolean }
const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => { const list = map.get(key); if (!list) map.set(key, [value]); else if (!list.includes(value)) list.push(value); };
const rgbKey = (value: unknown) => rgb(value)?.join(",") ?? null;
/**
 * Hoja de componentes: raíz que es o contiene componentes reutilizables o conjuntos de variantes. No es una pantalla,
 * así que la escala tipográfica y los radios por raíz no aplican (cada componente trae los suyos; Arc · Kit).
 */
const isCatalog = (node: JavNode): boolean => !!node.reusable || !!node.variantSet || (node.children ?? []).some(isCatalog);
/** Nombre de capa en un mensaje: dato del documento, nunca texto libre (una línea, sin delimitadores, acotado). */
const layerName = (node: JavNode) => oneLine(node.name ?? "", 60) || oneLine(node.id, 60);

/**
 * Comprobaciones estáticas sobre capas concretas e instancias expandidas. No genera operaciones, no tiene efectos
 * en el renderer ni muta el documento.
 */
export function auditDesign(doc: JavDocument, options: AuditOptions = {}): DesignAudit {
  const base = auditInModes(doc, options, defaultModes(doc));
  return withAlternateModes(doc, base, (modes) => auditInModes(doc, options, modes), MAX_FINDINGS);
}

function auditInModes(doc: JavDocument, options: AuditOptions, baseModes: ThemeModes): DesignAudit {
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
    summary: { nodes: 0, texts: 0, contrastChecked: 0, contrastUnknown: 0, errors: 0, warnings: 0, info: 0, instancesExpanded: 0, byKind: {} },
    scope: { page: page?.id ?? null, ids: ids ? [...ids] : null },
    limitations: [
      "Análisis estático de capas visibles: no certifica accesibilidad completa, semántica, teclado ni lectores de pantalla.",
      "El contraste se calcula con sRGB opaco (hex, rgb y nombres básicos), en el tema efectivo de cada capa (modos predeterminados más una pasada de contraste por cada otro modo). Pintura compleja, efectos o composición incierta requieren revisión visual.",
      `Con más de ${MAX_OVERLAP_SIBLINGS} hermanos fuera de flujo, las superposiciones se consideran inciertas para mantener acotado el análisis.`,
      "El nombre de una imagen sirve como descripción de diseño; no acredita un atributo alt en el código exportado.",
      "Las instancias se auditan sobre su expansión (variante, overrides y slots) para contraste, texto pequeño, áreas táctiles y recortes; tokens, espaciado y radios se informan en el componente.",
      "Recortes y desbordes salen de cajas fijas del modelo; tamaños hug/fill y el texto (estimado por caracteres) requieren comprobarlo con jav_screenshot.",
      `Escala de referencia (guía ui-craft): espaciado ${SPACING_SCALE.join("/")}; áreas táctiles ≥ ${TOUCH_MIN} px en frames de ≤ ${MOBILE_MAX_WIDTH} px de ancho.`,
    ],
    truncated: false,
  };
  const perKind = new Map<AuditKind, number>();
  let kindCapped = false;
  // Se reúnen y al final se ordenan por gravedad: los avisos informativos numerosos no deben tapar errores y advertencias.
  const pending: Omit<AuditFinding, "id">[] = [];
  const add = (finding: Omit<AuditFinding, "id">) => {
    result.summary[finding.severity === "error" ? "errors" : finding.severity === "warning" ? "warnings" : "info"]++;
    result.summary.byKind[finding.kind] = (result.summary.byKind[finding.kind] ?? 0) + 1;
    const shown = perKind.get(finding.kind) ?? 0;
    if (CRAFT_KINDS.has(finding.kind) && shown >= MAX_PER_KIND) { kindCapped = true; return; }
    if (pending.length >= MAX_PENDING) { result.truncated = true; return; }
    perKind.set(finding.kind, shown + 1);
    const omitted = finding.nodeIds.length - 100;
    pending.push({ ...finding, nodeIds: finding.nodeIds.slice(0, 100), ...(omitted > 0 ? { omittedNodeIds: (finding.omittedNodeIds ?? 0) + omitted } : {}) });
  };
  const used = new Set<string>();
  // Capas reales del documento (por identidad): el contenido de un slot sigue siéndolo dentro de una expansión.
  const real = new WeakSet<JavNode>();
  const absent = new Map<string, Set<string>>();
  // Iterativo: cada variable se visita una vez y la pila no crece con la longitud de las cadenas de alias.
  const allRefs = (start: string) => {
    const pendingRefs = [start];
    while (pendingRefs.length) {
      const name = pendingRefs.pop()!;
      if (used.has(name)) continue;
      used.add(name);
      const variable = Object.hasOwn(doc.variables, name) ? doc.variables[name] : undefined;
      if (!variable) continue;
      for (const value of [variable.value, ...Object.values(variable.values ?? {})]) {
        const target = aliasTarget(value);
        if (target !== null && !used.has(target)) pendingRefs.push(target);
      }
    }
  };
  const usage = (nodes: JavNode[]) => nodes.forEach((node) => { nodeReferences(node).forEach((ref) => allRefs(ref)); real.add(node); usage(node.children ?? []); });
  for (const p of doc.pages) { const ref = aliasTarget(p.background); if (ref) allRefs(ref); usage(p.children); }

  const tokens: TokenIndex = tokenIndex(doc, defaultModes(doc), rgbKey);
  const roles = new Map<string, { id: string; signature: string }[]>();
  const colors = new Map<string, { rgb: RGB; ids: Set<string> }>();
  let colorsOmitted = false;
  const literals = createLiteralCollector(doc, tokens, rgbKey);
  const roots: RootStats[] = [];
  const activeTexts = new Set<string>();
  let expandedNodes = 0;
  let expansionCapped = false;

  const checkRefs = (refs: Set<string>, nodeIds: string[], modes: ThemeModes) => {
    for (const ref of refs) {
      const resolved = resolveVariable(doc, ref, modes);
      if (!resolved.problem) continue;
      const variable = resolved.chain.at(-1) ?? ref;
      const affected = absent.get(variable) ?? new Set<string>();
      nodeIds.forEach((id) => affected.add(id)); absent.set(variable, affected);
    }
  };
  /** Instancia → su árbol expandido (mismo id); `null` si no se puede (sin ref, ciclo, presupuesto). */
  const rendered = (node: JavNode): JavNode | null => {
    if (node.type !== "instance") return node;
    if (expandedNodes >= MAX_AUDIT_EXPANDED) { expansionCapped = true; return null; }
    const tree = expandInstance(doc, node);
    if (!tree || tree.type === "instance") return null;
    walk([tree], () => { expandedNodes++; });
    result.summary.instancesExpanded++;
    return tree;
  };
  const visit = (nodes: JavNode[], parent: JavNode | null, inherited: RGB | null, modes: ThemeModes, unsafe: boolean, selected: boolean, ctx: VisitContext) => {
    const concrete = nodes.filter((node) => node.visible !== false && node.opacity !== 0 && !node.note);
    const inScope = (node: JavNode) => selected || ids === null || ids.has(node.id);
    // Solo se expanden instancias del alcance: las de fuera no se auditan y gastarían el presupuesto de expansión.
    // Las copias clonadas de un componente ya vienen expandidas; el contenido real de un slot, no.
    const visible = concrete.map((node) => (!real.has(node) || !inScope(node) ? node : rendered(node) ?? node));
    const flowSeparated = !!parent?.layout && parent.layout !== "none" && visible.every((node) => !node.absolute && !node.rotation && !node.shadow);
    // Hermanos concretos (también el contenido de un slot): sus reglas de oficio se informan aquí.
    if (parent && selected && nodes.some((node) => real.has(node))) {
      // Las capas con opacity 0 no se pintan pero ocupan sitio en el flujo: cuentan para el desborde.
      const shown = new Map(concrete.map((node, i) => [node, visible[i]!] as const));
      const overflow = autoLayoutOverflow(doc, parent, nodes.filter((node) => !node.note).map((node) => shown.get(node) ?? node), modes);
      if (overflow) add(overflow);
      if ((parent.layout ?? "none") === "none" && visible.length <= MAX_OVERLAP_SIBLINGS) {
        for (const group of nearAlignedGroups(visible)) {
          add({ kind: "near-alignment", severity: "warning", nodeIds: group.ids, value: group.delta, message: `Bordes izquierdos casi alineados (a ${group.delta} px): parece un error, no una decisión.`, suggestion: "Iguala la x de estas capas o sepáralas al menos un paso de la escala; considera auto layout para alinearlas por construcción." });
        }
      }
      // `raw`: el mismo radio de origen recortado a píldora por una caja algo menor (barras de histograma) no es incoherente.
      const bySize = new Map<string, { id: string; radius: string; raw: string }[]>();
      for (const n of visible) {
        const box = fixedBox(n); const radius = radiusKey(doc, n, applyTheme(doc, modes, n.theme));
        if (box && radius !== null) push(bySize, `${n.type}|${Math.round(box.w / 4)}|${Math.round(box.h / 4)}`, { id: n.id, radius, raw: JSON.stringify(n.radius ?? 0) });
      }
      for (const group of bySize.values()) {
        const distinct = new Set(group.map((g) => g.radius));
        if (group.length >= 2 && distinct.size > 1 && new Set(group.map((g) => g.raw)).size > 1) add({ kind: "radius-inconsistency", severity: "warning", nodeIds: group.map((g) => g.id), value: [...distinct].join(", "), message: `Hermanos del mismo tipo y tamaño con radios distintos (${[...distinct].join(", ")}).`, suggestion: "Si cumplen el mismo rol, usa un único radio (idealmente un token de radio)." });
      }
    }
    concrete.forEach((original, index) => {
      const node = visible[index]!;
      // Capas que vienen de un componente: sus tokens, literales y roles se informan en el componente, no en cada copia.
      const cloned = !real.has(original);
      const fromInstance = cloned || original.type === "instance";
      const active = inScope(original);
      const ownModes = applyTheme(doc, modes, node.theme);
      // La opacidad propia de un texto sobre un fondo sólido conocido se compone como el navegador (sRGB): es medible.
      const textOpacity = node.type === "text" ? resolveNumber(doc, node.opacity, 1, ownModes) : 1;
      const fadedText = textOpacity > 0 && textOpacity < 1;
      const uncertain = unsafe || uncertainEffects(doc, fadedText ? { ...node, opacity: 1 } : node, ownModes) || outsideParent(node, parent) || overlappingSibling(node, visible, flowSeparated);
      const ownBackground = background(doc, node, inherited, ownModes);
      let root = ctx.root;
      if (!parent) {
        root = newRootStats(node.id, layerName(node), node.type === "frame" && typeof node.width === "number" && node.width <= MOBILE_MAX_WIDTH, isCatalog(node));
        roots.push(root);
      }
      let inTarget = ctx.inTarget;
      if (active) {
        result.summary.nodes++;
        if (!cloned) checkRefs(nodeReferences(original), [node.id], ownModes);
        if (node.type === "instance") add({ kind: "instance-unchecked", severity: "info", nodeIds: [node.id], message: "Instancia sin evaluar visualmente: no se pudo expandir.", suggestion: "Revisa su componente, la variante, los overrides y el contraste en su contexto renderizado." });
        if (node.type === "image" && (!node.name?.trim() || /^(?:imagen|image|foto|photo)(?:\s*\d+)?$/i.test(node.name.trim()))) {
          add({ kind: "image-description", severity: "warning", nodeIds: [node.id], message: "La imagen carece de una descripción de diseño útil.", suggestion: "Asigna un nombre descriptivo y especifica si es informativa o decorativa; comprueba su alternativa textual en la implementación." });
        }
        if (root?.mobile && !inTarget && parent && isTouchTarget(node)) {
          inTarget = true;
          const w = node.width, h = node.height;
          if (typeof w === "number" && typeof h === "number" && (w < TOUCH_MIN || h < TOUCH_MIN)) {
            add({ kind: "touch-target", severity: "warning", nodeIds: [node.id], value: `${w}×${h}`, message: `Área táctil de ${w}×${h} px en una pantalla móvil; el mínimo recomendado es ${TOUCH_MIN}×${TOUCH_MIN}.`, suggestion: `Lleva el control a ≥ ${TOUCH_MIN} px de alto y ancho (padding o una caja táctil mayor), sin cambiar su tamaño visual si no hace falta.` });
          }
        }
        if (parent && overflowOf(parent) === "hidden" && isFreeChild(node, parent)) {
          const own = fixedBox(node), frame = fixedBox({ ...parent, x: 0, y: 0 });
          if (own && frame) {
            const cut = Math.max(-own.x, -own.y, own.x + own.w - frame.w, own.y + own.h - frame.h);
            // Una forma o imagen decorativa a sangre suele ser deliberada: se informa sin advertir.
            const decorative = isDecorative(node);
            if (cut > 0.5) add({ kind: "clipped-content", severity: decorative ? "info" : "warning", nodeIds: [node.id], value: Math.round(cut), message: `Capa recortada ${Math.round(cut)} px por un frame con recorte («${layerName(parent)}»)${decorative ? "; al ser decorativa, puede ser una sangría intencional" : ""}.`, suggestion: "Muévela dentro del frame, agranda el frame o quita el recorte si el corte no es intencional (p. ej. una imagen a sangre)." });
          }
        }
        if (node.type === "text" && node.text?.trim()) {
          result.summary.texts++;
          if (!fromInstance) activeTexts.add(node.id);
          const size = resolveNumber(doc, node.fontSize, 16, ownModes);
          const weight = resolveNumber(doc, node.fontWeight, 400, ownModes);
          const family = String(resolveValue(doc, node.fontFamily ?? "Inter", ownModes));
          if (root) recordText(root, node.id, size, weight, family);
          const compact = size < 12 && (isGlyphLabel(node.text) || isCompactLabel(node, parent, size, resolveNumber(doc, node.letterSpacing, 0, ownModes)));
          if (size < 12) add({ kind: "small-text", severity: compact ? "info" : "warning", nodeIds: [node.id], value: size, message: `Texto de ${size} px: puede resultar difícil de leer.`, suggestion: "Revisa su legibilidad a tamaño real y considera al menos 12 px; no es un umbral de conformidad WCAG." });
          const ink = rgb(resolveValue(doc, node.color ?? simpleFill(node) ?? "#111111", ownModes));
          const foreground = ink && fadedText && ownBackground ? over(ink, ownBackground, textOpacity) : ink;
          if (uncertain || !foreground || !ownBackground) {
            result.summary.contrastUnknown++;
            add({ kind: "contrast-unknown", severity: "info", nodeIds: [node.id], message: "Contraste no evaluable con certeza desde las propiedades estáticas.", suggestion: "Mide los colores renderizados: revisa fondos, superposiciones, transparencias y efectos antes de aprobar." });
          } else {
            result.summary.contrastChecked++;
            const ratio = contrast(foreground, ownBackground);
            const requiredRatio = size >= 24 || (size >= 14 * 96 / 72 && weight >= 700) ? 3 : 4.5;
            if (ratio < requiredRatio) add({ kind: "contrast", severity: "error", nodeIds: [node.id], ratio, requiredRatio, message: `Contraste ${ratio.toFixed(2)}:1${fadedText ? ` (con opacidad ${Math.round(textOpacity * 100)} %)` : ""}; WCAG AA requiere ${requiredRatio}:1 para este texto.`, suggestion: "Ajusta el color del texto o del fondo y vuelve a medir; conserva la intención de los tokens de marca." });
          }
          if (node.name?.trim() && !fromInstance) {
            const role = oneLine(node.name, 60).toLowerCase();
            const group = roles.get(role) ?? [];
            group.push({ id: node.id, signature: `${family}|${size}|${weight}` });
            roles.set(role, group);
          }
        }
        if (!fromInstance) {
          literals.collect(node, ownModes);
          const radius = radiusKey(doc, node, ownModes);
          if (root && radius !== null && radius !== "0") recordRadius(root, node.id, radius);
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
      }
      visit(node.children ?? [], node, ownBackground, ownModes, uncertain, active, { root, inTarget });
    });
  };
  const pages = page ? [page] : doc.pages.filter((p) => !p.library);
  for (const p of pages) {
    const modes = baseModes;
    const pageRefs = new Set<string>(); references(p.background, pageRefs); checkRefs(pageRefs, [], modes);
    visit(p.children, null, rgb(resolveValue(doc, p.background ?? DEFAULT_PAGE_BACKGROUND, modes)), modes, false, false, { root: null, inTarget: false });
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
  literals.report(add);
  rootFindings(doc, roots, activeTexts, add);
  const rank = { error: 0, warning: 1, info: 2 } as const;
  const ordered = pending.map((f, i) => [f, i] as const).sort((a, b) => rank[a[0].severity] - rank[b[0].severity] || a[1] - b[1]);
  if (ordered.length > MAX_FINDINGS) result.truncated = true;
  result.findings = ordered.slice(0, MAX_FINDINGS).map(([f], i) => ({ id: `audit-${i + 1}`, ...f }));
  if (colorsOmitted) result.limitations.push(`La comparación de colores próximos se limita a los primeros ${MAX_COLOR_GROUPS} colores.`);
  if (expansionCapped) result.limitations.push(`Se expandieron instancias hasta ${MAX_AUDIT_EXPANDED} capas; el resto figura como instance-unchecked.`);
  if (kindCapped) result.kindCapped = true;
  if (kindCapped) result.limitations.push(`Cada regla de oficio (y «contraste no evaluable») muestra como mucho ${MAX_PER_KIND} hallazgos; summary.byKind cuenta todos.`);
  if (result.truncated) result.limitations.push(`Se muestran los primeros ${MAX_FINDINGS} hallazgos. Los recuentos incluyen los demás.`);
  return result;
}
