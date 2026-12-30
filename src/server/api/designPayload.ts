import { createHash } from "node:crypto";
import { DESIGN_LIMITS } from "../../core/agents/toolLimits.ts";
import { exportCode } from "../../core/export/code.ts";
import { externalizeImages } from "../../core/export/exportHtml.ts";
import { omitFontData } from "../../core/export/omitFontData.ts";
import { designSource } from "../../core/handoff/designContext.ts";
import { designComponents } from "../../core/handoff/componentMatch.ts";
import { requirementLinks } from "../../core/model/devRequirements.ts";
import { FONT_MIME } from "../../core/model/fontInfo.ts";
import { cleanWebSvg } from "../../core/web/webSvg.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import type { IconResolver } from "../../core/render/iconSets.ts";

export type Format = "react" | "html" | "structure";
export const digest = (input: string | Buffer) => createHash("sha256").update(input).digest("hex");
export interface DesignAsset {
  id: string;
  name: string;
  bytes: number;
  sha256: string;
  mime: string;
}

export function handoffSource(doc: JavDocument, frame: JavNode, page: string) {
  const { source, modes, fonts } = designSource(doc, frame, page);
  const files = new Map<string, { meta: DesignAsset; data: string }>();
  const resourceWarnings: string[] = [];
  let total = 0;
  const add = (name: string, mime: string, data: string) => {
    if (files.has(name)) return;
    const bytes = Buffer.byteLength(data, "base64");
    total += bytes;
    if (total > DESIGN_LIMITS.assetBytes || files.size >= 1024) throw Error("Demasiados recursos. Selecciona un frame más pequeño.");
    const sha256 = digest(Buffer.from(data, "base64"));
    files.set(name, { meta: { name, bytes, mime, sha256, id: digest(name + sha256) }, data });
  };
  const { doc: clean } = externalizeImages(source, (name, url) => {
    const start = url.indexOf(",");
    const mime = url.slice(5, url.indexOf(";")).toLowerCase();
    let data = url.slice(start + 1);
    if (mime === "image/svg+xml") {
      // Un SVG que antes era un relleno de imagen pasa a poder abrirse como documento.
      const input = Buffer.from(data, "base64").toString("utf8");
      const cleanSvg = cleanWebSvg(input);
      if (!cleanSvg) {
        resourceWarnings.push(`No se pudo trasladar ${name} de forma segura.`);
        return;
      }
      if (cleanSvg !== input) resourceWarnings.push(`Se normalizó ${name} como imagen SVG estática. Comprueba su apariencia.`);
      data = Buffer.from(cleanSvg).toString("base64");
    }
    add(name, mime, data);
  });
  const fontUrls = new Map<string, string>();
  for (const f of Object.values(clean.fonts ?? {})) {
    const name = "font-" + digest(f.data).slice(0, 20) + "." + f.format;
    add(name, FONT_MIME[f.format], f.data);
    fontUrls.set(f.data, "./assets/" + name);
  }
  return { clean, modes, fonts, files, fontUrls, resourceWarnings };
}

export function designCode(input: ReturnType<typeof handoffSource>, format: Format, icons?: IconResolver) {
  const { clean, files, fontUrls } = input;
  const root = clean.pages[0]!.children[0]!;
  const result =
    format === "structure"
      ? undefined
      : exportCode(
          clean,
          { ids: [root.id] },
          format === "react" ? "react-tailwind" : "html-css",
          { fullDocument: true, layerAttrs: "ids" },
          icons,
        );
  // Las fuentes propias llegan al generador para conservar su métrica y el descriptor de peso.
  // En la respuesta solo se permiten referencias al manifiesto, incluso en HTML completo.
  const safeText = (value: string) =>
    omitFontData(
      value.replace(/data:font\/[\w.+-]+;base64,([a-zA-Z0-9+/=]+)/gi, (url: string, data: string) => fontUrls.get(data) ?? url),
    ).text;
  const code = result && { ...result, code: safeText(result.code), css: result.css && safeText(result.css) };
  return {
    assets: [...files.values()].map((f) => f.meta),
    resourceWarnings: input.resourceWarnings,
    code,
    dependencies:
      code?.language === "tsx"
        ? ["react", "tailwindcss@4", ...["lucide-react", "@phosphor-icons/react"].filter((p) => code.code.includes('"' + p + '"'))]
        : [],
  };
}

export function designPayload(input: ReturnType<typeof handoffSource>, format: Format, icons?: IconResolver) {
  const { clean, modes, fonts } = input;
  const root = clean.pages[0]!.children[0]!;
  const layers = JSON.parse(
    JSON.stringify(root, (key, value: unknown) => (key === "code" || key === "speakerNotes" || key === "devRequirements" ? undefined : value)),
  ) as unknown;
  // U11: requisitos del frame entregado con el estado de su capa. Son datos; la aceptación humana nunca viaja aquí.
  const links = requirementLinks(root);
  const requirements = root.devRequirements?.map((r) => ({ id: r.id, text: r.text, ...(r.layer && { layer: r.layer }), link: links.get(r.id)!.state }));
  return {
    layers,
    ...(requirements && { requirements }),
    tokens: clean.variables,
    modes,
    fonts,
    components: designComponents(clean, root),
    ...designCode(input, format, icons),
  };
}

/** El cursor referencia el JSON completo de una revisión, no partes de la imagen ni de otro turno. */
export interface ContextPage {
  serialized: string;
  hash: string;
}
export function boundedPayload(
  header: Record<string, unknown>,
  content: object,
  cache: (page: ContextPage) => void,
  cursor?: string,
  page?: ContextPage,
) {
  const serialized = page?.serialized ?? JSON.stringify(content);
  if (!page) {
    if (Buffer.byteLength(serialized) > 16 * 1024 * 1024) throw Error("El contexto supera 16 MiB. Elige una sección más pequeña.");
    if (!cursor && Buffer.byteLength(serialized) + Buffer.byteLength(JSON.stringify(header)) <= DESIGN_LIMITS.jsonBytes)
      return { ...header, ...content };
  }
  const hash = page?.hash ?? digest(serialized);
  const [previous, offset] = cursor?.split(".") ?? [hash, "0"];
  const start = Number(offset);
  if (previous !== hash || !Number.isSafeInteger(start) || start < 0 || start >= serialized.length)
    throw Error("El cursor del contexto ya no es válido.");
  if (!page) cache({ serialized, hash });
  // Al incluir un fragmento como cadena JSON sus comillas y barras vuelven a escaparse.
  const budget = DESIGN_LIMITS.jsonBytes - Buffer.byteLength(JSON.stringify(header)) - 512;
  if (budget < 1024) throw Error("El encabezado supera el límite de contexto.");
  let end = Math.min(start + Math.floor(budget / 2), serialized.length);
  while (Buffer.byteLength(JSON.stringify(serialized.slice(start, end))) > budget) end = start + Math.floor((end - start) * 0.8);
  if (end < serialized.length && /[\uD800-\uDBFF]/.test(serialized[end - 1]!)) end--;
  return {
    ...header,
    encoding: "json",
    sha256: hash,
    offset: start,
    part: serialized.slice(start, end),
    cursor: end < serialized.length ? hash + "." + end : null,
  };
}
