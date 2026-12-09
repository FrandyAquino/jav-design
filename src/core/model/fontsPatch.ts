// Alta y baja de fuentes propias del documento (RPC `setFonts`, solo desde el editor). El id lo calcula
// quien llama (`idsFor`, SHA-256 de los bytes) para que el núcleo no dependa de `crypto`.
import { expandInstance } from "../render/resolve.ts";
import { safeFont } from "../render/style.ts";
import { applyTheme, defaultModes } from "../render/theme.ts";
import { cloneDocumentData } from "./clone.ts";
import { decodeBase64, fontFaceKey, fontWeightBounds, fontWeightDescriptor, FONT_WEIGHT_RANGE_MESSAGE, isFontWeightRange, MAX_FONT_BYTES, MAX_FONTS, MAX_FONTS_TOTAL_BYTES, sniffFont } from "./fontInfo.ts";
import { isSafeFont, isSafeFontFile, RESERVED_KEYS } from "./safe.ts";
import { base64Bytes, FONT_ID, JavValidationError } from "./schema.ts";
import type { DocumentFont, FontFormat, JavDocument, JavNode, ThemeModes } from "./types.ts";

export interface FontInput extends Pick<DocumentFont, "family" | "weight" | "weightRange" | "style" | "data"> {
  file: string;
}
export interface FontsPatch {
  add?: FontInput[];
  remove?: string[];
}
export interface FontsPatchResult {
  doc: JavDocument;
  ids: string[];
  warnings: string[];
  summary: string;
}

const EXTENSION: Record<string, FontFormat> = { ttf: "ttf", otf: "otf", woff: "woff", woff2: "woff2" };
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const sameFamily = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Nombre de archivo saneado (≤ 80, sin barras ni control): se guarda para mostrarlo, nunca se usa como ruta. */
function cleanFileName(file: string): string {
  const base = file.split(/[/\\]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f\u007f\u2028\u2029\\<>{}`"';*]/g, "").trim().slice(-80).trim();
  return isSafeFontFile(clean) ? clean : "fuente";
}

/** Valida una entrada y detecta el formato por magic bytes (el que diga el cliente no cuenta). */
function checkInput(input: FontInput, where: string): Omit<DocumentFont, "file"> & { file: string } {
  if (!input || typeof input !== "object") throw new JavValidationError(`${where}: entrada de fuente inválida`);
  const file = typeof input.file === "string" ? cleanFileName(input.file) : "fuente";
  const label = `«${file}»`;
  const { family, weight, weightRange, style, data } = input;
  if (typeof family !== "string" || !isSafeFont(family.trim()) || family.trim().startsWith("$")) {
    throw new JavValidationError(`${label}: Familia: solo letras, números, espacios, puntos, _ y - (máx. 64).`);
  }
  if (typeof weight !== "number" || !Number.isInteger(weight) || weight < 1 || weight > 1000) {
    throw new JavValidationError(`${label}: el peso debe ser un entero entre 1 y 1000`);
  }
  if (weightRange !== undefined && !isFontWeightRange(weightRange)) {
    throw new JavValidationError(`${label}: ${FONT_WEIGHT_RANGE_MESSAGE}`);
  }
  if (style !== "normal" && style !== "italic") throw new JavValidationError(`${label}: style debe ser "normal" o "italic"`);
  if (typeof data !== "string" || !BASE64.test(data)) throw new JavValidationError(`${label}: El archivo no es una fuente válida (TTF, OTF, WOFF o WOFF2).`);
  if (base64Bytes(data) > MAX_FONT_BYTES) throw new JavValidationError(`${label}: La fuente pesa más de 4 MB.`);
  const bytes = decodeBase64(data, MAX_FONT_BYTES);
  const info = bytes ? sniffFont(bytes) : "invalid";
  if (info === "collection") throw new JavValidationError(`${label}: Las colecciones (.ttc) no se admiten: exporta cada estilo por separado.`);
  if (info === "invalid") throw new JavValidationError(`${label}: El archivo no es una fuente válida (TTF, OTF, WOFF o WOFF2).`);
  const ext = /\.([A-Za-z0-9]+)$/.exec(file)?.[1]?.toLowerCase();
  if (!ext || !Object.hasOwn(EXTENSION, ext) || EXTENSION[ext] !== info.format) {
    throw new JavValidationError(`${label}: La extensión no coincide con el contenido del archivo.`);
  }
  return { family: family.trim(), weight, ...(weightRange ? { weightRange: [...weightRange] } : {}), style, format: info.format, data, file };
}

/** «Acme Sans (400, 700), Beta (400)». */
function describe(fonts: DocumentFont[]): string {
  const byFamily = new Map<string, DocumentFont[]>();
  for (const f of fonts) {
    const key = [...byFamily.keys()].find((k) => sameFamily(k, f.family)) ?? f.family;
    byFamily.set(key, [...(byFamily.get(key) ?? []), f]);
  }
  return [...byFamily].map(([family, faces]) => {
    const labels = faces.sort((a, b) => fontWeightBounds(a)[0] - fontWeightBounds(b)[0])
      .map((f) => f.weightRange?.join("–") ?? String(f.weight));
    return `${family} (${[...new Set(labels)].join(", ")})`;
  }).join(", ");
}

/**
 * Aplica un parche de fuentes sobre una copia: primero quita (`remove`, ids) y luego añade (`add`).
 * Lanza JavValidationError con el copy del editor; el documento de entrada no se toca.
 */
export function applyFontsPatch(source: JavDocument, patch: FontsPatch, idsFor: (input: FontInput) => string): FontsPatchResult {
  const add = patch?.add ?? [];
  const remove = patch?.remove ?? [];
  if (!Array.isArray(add) || !Array.isArray(remove)) throw new JavValidationError("fonts: add y remove deben ser listas");
  if (add.length === 0 && remove.length === 0) throw new JavValidationError("fonts: no hay nada que añadir ni quitar");
  const doc = cloneDocumentData(source);
  const fonts: Record<string, DocumentFont> = { ...(doc.fonts ?? {}) };
  const warnings: string[] = [];
  const summary: string[] = [];
  const ids: string[] = [];

  const removedFamilies: string[] = [];
  for (const id of remove) {
    if (typeof id !== "string" || RESERVED_KEYS.has(id) || !Object.hasOwn(fonts, id)) {
      throw new JavValidationError(`fonts.remove: la fuente ${typeof id === "string" ? id : "?"} no existe en el documento`);
    }
    const { family } = fonts[id];
    delete fonts[id];
    if (!removedFamilies.some((f) => sameFamily(f, family))) removedFamilies.push(family);
  }

  const added: DocumentFont[] = [];
  add.forEach((input, i) => {
    const font = checkInput(input, `fonts.add[${i}]`);
    const id = idsFor(input);
    if (typeof id !== "string" || !FONT_ID.test(id)) throw new JavValidationError(`fonts.add[${i}]: id de fuente inválido`);
    if (Object.hasOwn(fonts, id)) {
      // El mismo archivo subido otra vez: no se duplica.
      const old = fonts[id];
      warnings.push(`«${font.file}» ya está en el documento como «${old.family}» ${fontWeightDescriptor(old)} ${old.style}.`);
      ids.push(id);
      return;
    }
    const key = fontFaceKey(font);
    if (Object.values(fonts).some((f) => fontFaceKey(f) === key)) {
      throw new JavValidationError(`«${font.file}»: Ya existe «${font.family}» ${fontWeightDescriptor(font)} ${font.style} en este documento.`);
    }
    fonts[id] = font;
    added.push(font);
    ids.push(id);
  });

  if (Object.keys(fonts).length > MAX_FONTS) {
    throw new JavValidationError(`Este documento ya tiene ${MAX_FONTS} archivos de fuente; quita alguno antes.`);
  }
  const total = Object.values(fonts).reduce((sum, f) => sum + base64Bytes(f.data), 0);
  if (total > MAX_FONTS_TOTAL_BYTES) throw new JavValidationError("Las fuentes del documento superarían 24 MB.");

  if (Object.keys(fonts).length === 0) delete doc.fonts;
  else doc.fonts = fonts;

  // Aviso solo si la familia se queda sin ningún archivo (quitar un peso no deja textos sin fuente).
  for (const family of removedFamilies) {
    if (Object.values(fonts).some((f) => sameFamily(f.family, family))) continue;
    const uses = fontUses(doc, family).length;
    if (uses > 0) {
      warnings.push(`${uses} ${uses === 1 ? "texto usa" : "textos usan"} «${family}»: se verán con la fuente de reserva.`);
    }
  }
  if (added.length) summary.push(`Fuentes: ${describe(added)}`);
  if (removedFamilies.length) {
    summary.push(removedFamilies.length === 1 ? `Quitada la fuente ${removedFamilies[0]}` : `Quitadas las fuentes ${removedFamilies.join(", ")}`);
  }
  return { doc, ids, warnings, summary: summary.join(" · ") || "Fuentes sin cambios" };
}

/**
 * Ids de los textos que pintan con `family` (sin distinguir mayúsculas), resolviendo `$variables` con
 * los modos de cada nodo. Los textos dentro de instancias cuentan con su id `instancia/hijo` (overrides incluidos).
 */
export function fontUses(doc: JavDocument, family: string): string[] {
  const out = new Set<string>();
  const visit = (node: JavNode, inherited: ThemeModes, depth: number) => {
    const modes = applyTheme(doc, inherited, node.theme);
    if (node.type === "instance") {
      const expanded = depth < 16 ? expandInstance(doc, node) : null;
      if (expanded) visit(expanded, inherited, depth + 1);
      return;
    }
    if (node.type === "text" && sameFamily(safeFont(doc, node.fontFamily, modes), family)) out.add(node.id);
    node.children?.forEach((c) => visit(c, modes, depth));
  };
  const base = defaultModes(doc);
  for (const page of doc.pages) page.children.forEach((n) => visit(n, base, 0));
  return [...out];
}
