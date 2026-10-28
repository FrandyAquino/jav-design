import { expandInstance, MISSING_COLOR, resolveColor, resolveNumber, resolveValue } from "../render/resolve.ts";
import { commentSafe, cssSafe } from "../model/safe.ts";
import { iconComponent } from "../render/icons.ts";
import { DEFAULT_FONT, defaultSize, safeFont, safeSrc, SIDE_OFFSET } from "../render/style.ts";
import { locate, walk } from "../model/tree.ts";
import type { JavDocument, JavNode, NodeProps, NumValue, ParentLayout, Size, Stroke } from "../model/types.ts";

/**
 * Exporta un nodo como componente React + Tailwind v4. Los componentes Jav usados
 * se convierten en funciones con props para sus textos; los tokens van a `@theme`.
 */
export interface ReactExport {
  name: string;
  tsx: string;
  css: string;
  /** Nombre sugerido para el tema; es el mismo para todo el documento, así exportar varias pantallas no lo pisa. */
  themeFile: string;
}

type Context = ParentLayout | "standalone";

// ── Tokens ─────────────────────────────────────────────────────────────

const slug = (name: string) => name.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();

type TokenKind = "color" | "radius" | "spacing" | "fontSize" | "fontWeight" | "lineHeight" | "letterSpacing" | "raw";

/**
 * Namespace del tema de Tailwind v4 para cada tipo de token (`--text-*` da `text-*`, `--font-weight-*` da `font-*`,
 * `--leading-*` da `leading-*`, `--tracking-*` da `tracking-*`).
 */
const NAMESPACE: Record<Exclude<TokenKind, "raw">, string> = {
  color: "color",
  radius: "radius",
  spacing: "spacing",
  fontSize: "text",
  fontWeight: "font-weight",
  lineHeight: "leading",
  letterSpacing: "tracking",
};

const FONT_SIZE_NAME = /(^|-)(text|font)-size(-|$)/;
const FONT_WEIGHT_NAME = /(^|-)(text|font)-weight(-|$)/;
// Exigen prefijo tipográfico (`text.leading.*`, `font.tracking.*`) o el nombre CSS completo (`line-height`):
// "leading" a secas es palabra común (`pad.leading`, `icon.leading.gap`) y no debe salir sin unidad.
const LINE_HEIGHT_NAME = /(^|-)((text|font)-leading|line-height)(-|$)/;
const LETTER_SPACING_NAME = /(^|-)((text|font)-tracking|letter-spacing)(-|$)/;

function tokenKind(doc: JavDocument, name: string): TokenKind {
  const v = Object.hasOwn(doc.variables, name) ? doc.variables[name] : undefined;
  if (!v) return "raw";
  if (v.type === "color") return "color";
  if (v.type !== "number") return "raw";
  // Los tipográficos van antes que `size → spacing`: `jav.text.size.h2` es un tamaño de letra, no un espacio.
  const s = slug(name);
  if (FONT_SIZE_NAME.test(s)) return "fontSize";
  if (FONT_WEIGHT_NAME.test(s)) return "fontWeight";
  if (LINE_HEIGHT_NAME.test(s)) return "lineHeight";
  if (LETTER_SPACING_NAME.test(s)) return "letterSpacing";
  if (/radius|round/i.test(name)) return "radius";
  if (/space|spacing|gap|pad|size/i.test(name)) return "spacing";
  return "raw";
}

/**
 * Nombre de utilidad dentro de su namespace: `jav.radius.md` → `jav-md` (rounded-jav-md),
 * `jav.text.size.h2` → `jav-h2` (text-jav-h2), `text.weight.semibold` → `semibold` (font-semibold),
 * `jav.text.leading.tight` → `jav-tight` (leading-jav-tight), `text.tracking.h2` → `h2` (tracking-h2).
 */
function tokenSlug(name: string, kind: TokenKind): string {
  const s = slug(name);
  const strip = (re: RegExp) => s.replace(re, "-").replace(/^-|-$/g, "") || s;
  if (kind === "radius") return strip(/-?(radius|round)-?/);
  if (kind === "spacing") return strip(/-?(spacing|space)-?/);
  if (kind === "fontSize") return strip(/-?(text|font)-size-?/);
  if (kind === "fontWeight") return strip(/-?(text|font)-weight-?/);
  if (kind === "lineHeight") return strip(/-?((text|font)-leading|line-height)-?/);
  if (kind === "letterSpacing") return strip(/-?((text|font)-tracking|letter-spacing)-?/);
  return s;
}

/** `var(--…)` de cualquier token, con el nombre que tiene en el tema (o en :root si es raw). */
function tokenVar(name: string, kind: TokenKind): string {
  return kind === "raw" ? `var(--${slug(name)})` : `var(--${NAMESPACE[kind]}-${tokenSlug(name, kind)})`;
}

export function themeCss(doc: JavDocument): string {
  const theme: string[] = [];
  const root: string[] = [];
  for (const [name, v] of Object.entries(doc.variables).sort(([a], [b]) => a.localeCompare(b))) {
    const kind = tokenKind(doc, name);
    // Pesos e interlineados son números sin unidad (600, 1.5); el resto de números son píxeles.
    const unitless = kind === "fontWeight" || kind === "lineHeight";
    const value = typeof v.value === "number" ? (unitless ? `${v.value}` : `${v.value}px`) : cssSafe(String(v.value));
    if (kind === "raw") root.push(`  --${slug(name)}: ${v.type === "string" ? JSON.stringify(String(v.value)) : value};`);
    else theme.push(`  --${NAMESPACE[kind]}-${tokenSlug(name, kind)}: ${value};`);
  }
  let css = `/* Tokens de ${commentSafe(doc.name)} · generado por Jav Design */\n@theme {\n${theme.join("\n")}\n}\n`;
  if (root.length) css += `\n:root {\n${root.join("\n")}\n}\n`;
  return css;
}

// ── Utilidades de clases ───────────────────────────────────────────────

/** Valor arbitrario de Tailwind (`bg-[…]`): sin caracteres que escapen del className ni del template literal. */
const arb = (v: string) => cssSafe(v).trim().replace(/,\s+/g, ",").replace(/\s+/g, "_");
const px = (n: number) => `${Math.round(n * 100) / 100}px`;

class Builder {
  icons = new Set<string>();
  constructor(public doc: JavDocument) {}

  varName(v: unknown): string | null {
    return typeof v === "string" && v.startsWith("$") && Object.hasOwn(this.doc.variables, v.slice(1)) ? v.slice(1) : null;
  }

  /** Utilidad de espaciado (p, gap…) con escala de Tailwind o token. */
  space(prefix: string, v: NumValue): string {
    const name = this.varName(v);
    if (name) {
      const kind = tokenKind(this.doc, name);
      return kind === "spacing" ? `${prefix}-${tokenSlug(name, kind)}` : `${prefix}-[${tokenVar(name, kind)}]`;
    }
    const n = resolveNumber(this.doc, v);
    return Number.isInteger(n) && n >= 0 && n <= 384 ? `${prefix}-${n / 4}` : `${prefix}-[${px(n)}]`;
  }

  color(prefix: string, v: string): string {
    const name = this.varName(v);
    if (name) {
      const kind = tokenKind(this.doc, name);
      return kind === "color" ? `${prefix}-${slug(name)}` : `${prefix}-[${tokenVar(name, kind)}]`;
    }
    const resolved = resolveColor(this.doc, v) ?? MISSING_COLOR;
    return `${prefix}-[${arb(resolved)}]`;
  }

  /** Color dentro de un valor arbitrario (sombras): `var(--color-…)` si es token, literal si no. */
  colorValue(v: string): string {
    const name = this.varName(v);
    if (name) return tokenVar(name, tokenKind(this.doc, name));
    return arb(resolveColor(this.doc, v) ?? MISSING_COLOR);
  }

  /**
   * Borde interior. Completo: `inset-ring`. Por lado: una sola `inset-shadow-[…]` con una sombra por
   * lado (Tailwind añade `inset` a cada una), igual que `strokeShadows` en el canvas y el HTML.
   */
  stroke(stroke: Stroke): string[] {
    const raw = resolveNumber(this.doc, stroke.width, 1);
    const w = Number.isFinite(raw) ? Math.max(0, raw) : 1;
    const sides = [...new Set((stroke.sides ?? []).filter((side) => Object.hasOwn(SIDE_OFFSET, side)))];
    if (sides.length === 0 || sides.length === 4) {
      const width = w === 1 ? "inset-ring" : Number.isInteger(w) ? `inset-ring-${w}` : `inset-ring-[${px(w)}]`;
      return [width, this.color("inset-ring", stroke.color)];
    }
    const color = this.colorValue(stroke.color);
    const shadows = sides.map((side) => `${SIDE_OFFSET[side](px(w), px(-w)).join("_")}_0_0_${color}`);
    return [`inset-shadow-[${shadows.join(",")}]`];
  }

  /**
   * `leading-*` / `tracking-*`: token del tema (`leading-jav-tight`) si la variable es de ese tipo; si no, el
   * valor resuelto como valor arbitrario (otra variable numérica lleva `px` en el tema y el interlineado no).
   */
  typeToken(prefix: string, kind: "lineHeight" | "letterSpacing", v: NumValue, literal: (n: number) => string): string {
    const name = this.varName(v);
    if (name && tokenKind(this.doc, name) === kind) return `${prefix}-${tokenSlug(name, kind)}`;
    const fallback = kind === "lineHeight" ? 1.4 : 0;
    const raw = resolveNumber(this.doc, v, fallback);
    // Mismo criterio que `nodeStyle`: un interlineado ≤ 0 o no finito vuelve al de por defecto.
    const valid = Number.isFinite(raw) && (kind !== "lineHeight" || raw > 0);
    return `${prefix}-[${literal(valid ? raw : fallback)}]`;
  }

  radius(v: NonNullable<NodeProps["radius"]>): string[] {
    if (Array.isArray(v)) {
      return (["tl", "tr", "br", "bl"] as const).map((corner, i) => this.oneRadius(`rounded-${corner}`, v[i]));
    }
    return [this.oneRadius("rounded", v)];
  }

  private oneRadius(prefix: string, v: NumValue): string {
    const name = this.varName(v);
    if (name) {
      const kind = tokenKind(this.doc, name);
      return kind === "radius" ? `${prefix}-${tokenSlug(name, kind)}` : `${prefix}-[${tokenVar(name, kind)}]`;
    }
    const n = resolveNumber(this.doc, v);
    if (n === 0) return `${prefix}-none`;
    if (n >= 999) return `${prefix}-full`;
    return `${prefix}-[${px(n)}]`;
  }

  /** Clases que dependen del padre: posición, flex y tamaño. */
  box(node: JavNode, ctx: Context): string[] {
    const c: string[] = [];
    if (ctx === "root" || ctx === "none") c.push("absolute", `left-[${px(node.x ?? 0)}]`, `top-[${px(node.y ?? 0)}]`);
    const width: Size = node.width ?? defaultSize(node, "width");
    const height: Size = node.height ?? defaultSize(node, "height");
    const fillsMain = (ctx === "horizontal" && width === "fill") || (ctx === "vertical" && height === "fill");
    if (ctx === "horizontal" || ctx === "vertical") {
      if (!fillsMain) c.push("shrink-0");
    } else if (ctx === "standalone") c.push("relative");
    if (node.type === "icon" && typeof width === "number" && width === height) {
      c.push(`size-[${px(width)}]`);
      return c;
    }
    if (typeof width === "number") c.push(`w-[${px(width)}]`);
    else if (width === "fill") c.push(...(ctx === "horizontal" ? ["flex-1", "min-w-0"] : ctx === "vertical" ? ["self-stretch"] : ["w-full"]));
    else c.push(node.type === "text" ? "w-max" : "w-fit");
    if (typeof height === "number") c.push(`h-[${px(height)}]`);
    else if (height === "fill") c.push(...(ctx === "vertical" ? ["flex-1", "min-h-0"] : ctx === "horizontal" ? ["self-stretch"] : ["h-full"]));
    return c;
  }

  /** Clases propias del nodo, independientes del padre. */
  intrinsic(node: JavNode): string[] {
    const c: string[] = [];
    if (node.visible === false) c.push("hidden");
    if (node.opacity !== undefined && node.opacity < 1) c.push(`opacity-[${node.opacity}]`);
    if (node.clip) c.push("overflow-hidden");

    if (node.type === "frame") {
      const layout = node.layout ?? "none";
      if (layout === "none") c.push("relative");
      else {
        c.push("flex", layout === "horizontal" ? "flex-row" : "flex-col");
        const align = node.align ?? "start";
        c.push(`items-${align}`);
        const justify = node.justify ?? "start";
        if (justify !== "start") c.push(`justify-${justify}`);
        if (node.wrap) c.push("flex-wrap");
        if (node.gap !== undefined) c.push(this.space("gap", node.gap));
      }
      if (node.padding !== undefined) c.push(...this.padding(node.padding));
    }

    if (node.fill && node.type !== "text" && node.type !== "icon" && node.type !== "image") c.push(this.color("bg", node.fill));
    if (node.type === "image") c.push(node.fit === "contain" ? "object-contain" : "object-cover");
    if (node.type === "ellipse") c.push("rounded-full");
    else if (node.radius !== undefined) c.push(...this.radius(node.radius));

    if (node.stroke && node.type !== "text") c.push(...this.stroke(node.stroke));
    if (node.shadow) {
      const s = node.shadow;
      const color = resolveColor(this.doc, s.color) ?? MISSING_COLOR;
      c.push(`shadow-[${arb(`${px(s.x)} ${px(s.y)} ${px(s.blur)} ${px(s.spread ?? 0)} ${color}`)}]`);
    }

    if (node.type === "text") {
      const size = node.fontSize ?? 16;
      const sizeVar = this.varName(size);
      if (sizeVar) {
        const kind = tokenKind(this.doc, sizeVar);
        // Token tipográfico → `text-jav-h2`; cualquier otro número → la variable con el nombre que tiene en el tema.
        c.push(kind === "fontSize" ? `text-${tokenSlug(sizeVar, kind)}` : `text-[length:${tokenVar(sizeVar, kind)}]`);
      } else c.push(`text-[${px(resolveNumber(this.doc, size, 16))}]`);
      const weightVar = this.varName(node.fontWeight);
      if (weightVar && tokenKind(this.doc, weightVar) === "fontWeight") c.push(`font-${tokenSlug(weightVar, "fontWeight")}`);
      else {
        const weight = resolveNumber(this.doc, node.fontWeight ?? 400, 400);
        const named: Record<number, string> = { 100: "thin", 200: "extralight", 300: "light", 400: "normal", 500: "medium", 600: "semibold", 700: "bold", 800: "extrabold", 900: "black" };
        if (weight !== 400) c.push(named[weight] ? `font-${named[weight]}` : `font-[${weight}]`);
      }
      const font = safeFont(this.doc, node.fontFamily);
      if (font !== DEFAULT_FONT) c.push(`font-['${arb(font)}']`);
      c.push(this.typeToken("leading", "lineHeight", node.lineHeight ?? 1.4, String));
      if (node.letterSpacing !== undefined && (this.varName(node.letterSpacing) || resolveNumber(this.doc, node.letterSpacing) !== 0)) {
        c.push(this.typeToken("tracking", "letterSpacing", node.letterSpacing, px));
      }
      c.push(this.color("text", node.color ?? node.fill ?? "#111111"));
      if (node.textAlign && node.textAlign !== "left") c.push(`text-${node.textAlign}`);
      c.push((node.width ?? "hug") === "hug" ? "whitespace-pre" : "whitespace-pre-wrap", "wrap-anywhere");
    }
    if (node.type === "icon") c.push(this.color("text", node.color ?? node.fill ?? "currentColor"));
    return c;
  }

  padding(p: NonNullable<NodeProps["padding"]>): string[] {
    const v = Array.isArray(p) ? p : [p];
    const [t, r = t, b = t, l = r] = v.length === 2 ? [v[0], v[1], v[0], v[1]] : v;
    if (t === r && r === b && b === l) return [this.space("p", t)];
    if (t === b && l === r) return [this.space("py", t), this.space("px", l)];
    return [this.space("pt", t), this.space("pr", r), this.space("pb", b), this.space("pl", l)];
  }
}

// ── JSX ────────────────────────────────────────────────────────────────

const pascal = (name: string) => {
  const p = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("");
  return /^[A-Za-z]/.test(p) ? p : `Jav${p || "Design"}`;
};

const camel = (id: string) => {
  const p = pascal(id);
  return p[0].toLowerCase() + p.slice(1);
};

const jsxText = (text: string) => (/[{}<>&\n]/.test(text) || text !== text.trim() ? `{${JSON.stringify(text)}}` : text);
/** Clase sin comillas, llaves, $ ni barras: va dentro de className="…" y de template literals. */
const cleanClass = (c: string) => c.replace(/["`$\\{}<>]/g, "");
const attr = (classes: string[]) => `className="${[...new Set(classes.filter(Boolean).map(cleanClass))].join(" ")}"`;
/**
 * Atributo JSX. JSX no admite escapes con \ dentro de "…": si el valor trae comillas, & o saltos
 * de línea se emite como expresión `{"…"}`; si no, como cadena normal (más legible).
 */
const jsxAttr = (name: string, value: string) => (/["&\\\n\r]/.test(value) ? `${name}={${JSON.stringify(value)}}` : `${name}="${value}"`);

interface ComponentSpec {
  id: string;
  fn: string;
  textProps: Map<string, string>; // id del hijo de texto → nombre de prop
}

const INSTANCE_ROOT_PROPS: (keyof NodeProps)[] = ["visible", "opacity", "fill", "stroke", "radius", "shadow", "clip", "layout", "gap", "padding", "align", "justify", "wrap"];

class Generator {
  b: Builder;
  specs = new Map<string, ComponentSpec>();
  order: string[] = [];
  names = new Set<string>();

  constructor(public doc: JavDocument) {
    this.b = new Builder(doc);
  }

  uniqueName(base: string): string {
    let name = base;
    for (let i = 2; this.names.has(name); i++) name = `${base}${i}`;
    this.names.add(name);
    return name;
  }

  spec(compId: string, register = true): ComponentSpec | null {
    const existing = this.specs.get(compId);
    if (existing) return existing;
    const comp = locate(this.doc, compId)?.node;
    if (!comp?.reusable) return null;
    const textProps = new Map<string, string>();
    const taken = new Set(["className"]);
    walk(comp.children ?? [], (n) => {
      if (n.type === "instance") return false;
      if (n.type === "text") {
        // `btn-label` → `label`; si choca, se usa el id completo.
        const short = camel(n.id.split(/[-_]/).pop() ?? n.id);
        let prop = taken.has(short) ? camel(n.id) : short;
        for (let i = 2; taken.has(prop); i++) prop = `${camel(n.id)}${i}`;
        taken.add(prop);
        textProps.set(n.id, prop);
      }
    });
    if (!register) return { id: compId, fn: "", textProps };
    const spec = { id: compId, fn: this.uniqueName(pascal(comp.name ?? comp.id)), textProps };
    this.specs.set(compId, spec);
    this.order.push(compId);
    return spec;
  }

  /** Una instancia se exporta como llamada al componente si solo cambia textos y tamaño. */
  callable(inst: JavNode, spec: ComponentSpec): boolean {
    if (INSTANCE_ROOT_PROPS.some((k) => inst[k] !== undefined)) return false;
    return Object.entries(inst.overrides ?? {}).every(
      ([key, patch]) => spec.textProps.has(key) && Object.keys(patch).every((k) => k === "text"),
    );
  }

  node(node: JavNode, ctx: Context, indent: string, textBinding?: Map<string, string>): string {
    if (node.type === "instance") {
      const comp = node.ref ? locate(this.doc, node.ref)?.node : null;
      const probe = node.ref ? this.spec(node.ref, false) : null;
      const spec = comp && probe && this.callable(node, probe) ? this.spec(node.ref!) : null;
      if (comp && spec) {
        const sized = { ...comp, x: node.x, y: node.y, width: node.width ?? comp.width, height: node.height ?? comp.height };
        const props = [...spec.textProps].flatMap(([childId, prop]) => {
          const text = node.overrides?.[childId]?.text;
          return typeof text === "string" ? [jsxAttr(prop, text)] : [];
        });
        return `${indent}<${spec.fn} ${[...props, attr(this.b.box(sized, ctx))].join(" ")} />`;
      }
      const expanded = expandInstance(this.doc, node);
      if (!expanded) return `${indent}{/* componente "${commentSafe(node.ref ?? "")}" no encontrado */}`;
      return this.node(expanded, ctx, indent);
    }

    const classes = [...this.b.box(node, ctx), ...this.b.intrinsic(node)];
    const label = node.name && node.type === "frame" ? ` ${jsxAttr("data-name", node.name)}` : "";
    if (node.type === "text") {
      const prop = textBinding?.get(node.id);
      return `${indent}<p ${attr(classes)}>${prop ? `{${prop}}` : jsxText(node.text ?? "")}</p>`;
    }
    if (node.type === "icon") {
      // Solo nombres de la lista de Lucide: un icono inexistente rompería el import.
      const icon = iconComponent(node.icon);
      this.b.icons.add(icon);
      return `${indent}<${icon} ${attr(classes)} aria-hidden />`;
    }
    if (node.type === "image") {
      return `${indent}<img ${jsxAttr("src", safeSrc(this.doc, node.src) ?? "")} ${jsxAttr("alt", node.name ?? "")} ${attr(classes)} />`;
    }
    const kids = node.children ?? [];
    if (!kids.length) return `${indent}<div ${attr(classes)}${label} />`;
    const inner = kids.map((k) => this.node(k, node.layout ?? "none", indent + "  ", textBinding)).join("\n");
    return `${indent}<div ${attr(classes)}${label}>\n${inner}\n${indent}</div>`;
  }

  componentSource(spec: ComponentSpec): string {
    const comp = locate(this.doc, spec.id)!.node;
    const defaults = this.b.box(comp, "standalone");
    const texts = new Map<string, string>();
    walk(comp.children ?? [], (n) => {
      if (n.type === "text") texts.set(n.id, n.text ?? "");
    });
    const params = [...spec.textProps].map(([childId, prop]) => {
      const text = texts.get(childId) ?? "";
      return { prop, def: JSON.stringify(text) };
    });
    // La raíz combina sus clases propias con las de tamaño/posición que decide quien la usa.
    const rootClasses = this.b.intrinsic({ ...comp, reusable: false }).map(cleanClass).join(" ");
    const inner = (comp.children ?? []).map((k) => this.node(k, comp.layout ?? "none", "      ", spec.textProps)).join("\n");
    const sig = [...params.map((p) => `${p.prop} = ${p.def}`), `className = ${JSON.stringify(defaults.join(" "))}`].join(", ");
    const types = [...params.map((p) => `${p.prop}?: string`), "className?: string"].join("; ");
    const open = `<div className={\`${rootClasses} \${className}\`}>`;
    const body = inner ? `    ${open}\n${inner}\n    </div>` : `    <div className={\`${rootClasses} \${className}\`} />`;
    return `export function ${spec.fn}({ ${sig} }: { ${types} }) {\n  return (\n${body}\n  );\n}`;
  }
}

export const themeFileName = (doc: JavDocument) => `${slug(doc.name) || "jav"}.theme.css`;

export function exportReact(doc: JavDocument, nodeId: string): ReactExport {
  const found = locate(doc, nodeId);
  if (!found) throw new Error(`nodo "${nodeId}" no existe`);
  const g = new Generator(doc);
  const root = found.node;
  const name = g.uniqueName(pascal(root.name ?? root.id));

  const body = g.node({ ...root, x: undefined, y: undefined }, "standalone", "    ");
  // Los componentes pueden usar otros componentes: se generan hasta que no aparezcan nuevos.
  const sources = new Map<string, string>();
  for (let i = 0; i < g.order.length; i++) sources.set(g.order[i], g.componentSource(g.specs.get(g.order[i])!));

  const imports = g.b.icons.size ? `import { ${[...g.b.icons].sort().join(", ")} } from "lucide-react";\n\n` : "";
  const components = g.order.map((id) => sources.get(id)).join("\n\n");
  const tsx =
    `// Generado por Jav Design · ${commentSafe(doc.name)} · ${commentSafe(root.name ?? root.id)}\n` +
    `// Estilos: Tailwind CSS v4. Importa ${themeFileName(doc)} en tu CSS global, después de @import "tailwindcss".\n` +
    imports +
    (components ? `${components}\n\n` : "") +
    `export function ${name}() {\n  return (\n${body}\n  );\n}\n`;
  return { name, tsx, css: themeCss(doc), themeFile: themeFileName(doc) };
}
