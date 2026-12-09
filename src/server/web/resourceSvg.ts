import { parseSvgXml, type SvgElement } from "../../core/model/svgXml.ts";
import { parseSvgColor } from "../../core/operations/svgStyle.ts";
import { WEB_SVG_ATTRS, WEB_SVG_ELEMENTS, cleanWebSvg } from "../../core/web/webSvg.ts";
import { WEB_LIMITS } from "../../core/web/webTree.ts";

const ELEMENTS = new Set(WEB_SVG_ELEMENTS);
const ATTRS = new Set(WEB_SVG_ATTRS);
const DESCRIPTIVE = new Set(["title", "desc", "metadata"]);
// El parser conserva el nombre local: xmlns:xlink → xlink, xml:space → space.
const INERT_ATTRS = new Set(["xmlns", "xlink", "version", "baseprofile", "space", "clip-rule", "role"]);
const COLOR_ATTRS = new Set(["fill", "stroke", "color"]);
const PAINT_SERVERS = new Set(["lineargradient", "radialgradient", "stop"]);
const LOCAL_REF = /^#[^\s"'<>]+$/;

/** Solo SVG de imagen autocontenido que el conversor puede representar sin ejecutar CSS ni resolver URLs. */
export function cleanStaticSvg(bytes: Uint8Array): Uint8Array | null {
  if (bytes.byteLength > WEB_LIMITS.maxSvgChars * 4) return null;
  try {
    const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (xml.length > WEB_LIMITS.maxSvgChars || /<\?(?!xml\s)/i.test(xml)) return null;
    const root = parseSvgXml(xml, { externalImage: true });
    if (root.name !== "svg") return null;
    const ids = new Map<string, string>();
    const refs = new Set<string>();
    const pending: SvgElement[] = [root];
    while (pending.length) {
      const el = pending.pop()!;
      if (DESCRIPTIVE.has(el.name)) continue;
      // El conversor usa solo la primera parada de un degradado SVG. La imagen se avisa en vez de cambiar su pintura.
      if (!ELEMENTS.has(el.name) || el.name === "image" || PAINT_SERVERS.has(el.name)) return null;
      for (const [key, value] of Object.entries(el.attrs)) {
        const lower = key.toLowerCase();
        if (INERT_ATTRS.has(lower) || key.startsWith("aria-") || key.startsWith("data-")) continue;
        if (!ATTRS.has(lower)) return null;
        if (key === "id") {
          if (ids.has(value)) return null;
          ids.set(value, el.name);
        } else if (key === "href" && el.name !== "a") {
          const href = value.trim();
          if (el.name !== "use" || !LOCAL_REF.test(href)) return null;
          refs.add(href.slice(1));
        } else if (COLOR_ATTRS.has(key)) {
          const paint = value.trim().toLowerCase();
          if (paint !== "none" && paint !== "inherit" && paint !== "currentcolor" && !parseSvgColor(paint)) return null;
        } else if (key === "stroke-dasharray" && !/^(?:none|inherit)$/i.test(value.trim())) {
          // Un nodo solo guarda un patrón discontinuo fijo, no las longitudes originales.
          return null;
        }
      }
      if (el.name === "use" && !el.attrs.href) return null;
      pending.push(...el.children);
    }
    if ([...refs].some((id) => !ids.has(id) || ids.get(id) === "defs")) return null;
    const clean = cleanWebSvg(xml);
    return clean && clean.length <= WEB_LIMITS.maxSvgChars ? new TextEncoder().encode(clean) : null;
  } catch {
    return null;
  }
}
