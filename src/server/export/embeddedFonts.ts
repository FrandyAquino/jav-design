import { fontMissingError, SHARE_ERRORS, ShareError } from "../../core/export/share.ts";
import { embeddedFaceCss, googleNeeds, parseCachedFaces, selectFaces } from "../../core/export/shareFonts.ts";
import type { JavDocument, JavNode, ThemeModes } from "../../core/model/types.ts";
import type { GoogleFontCache } from "../storage/fontCache.ts";

export type EmbeddedFonts = Pick<GoogleFontCache, "css" | "file">;

export async function embeddedGoogleFonts(
  doc: JavDocument,
  roots: { node: JavNode; modes: ThemeModes }[],
  chars: Set<number>,
  fonts: EmbeddedFonts | undefined,
  budget: number,
  tooBigMessage: string = SHARE_ERRORS.tooBig,
  verifyFile = false,
): Promise<string[]> {
  const out: string[] = [];
  let bytes = 0;
  for (const need of googleNeeds(doc, roots)) {
    if (!fonts) throw new ShareError(fontMissingError(need.font.family));
    const sheet = await fonts.css(need.font.slug, false).catch(() => ({ reason: "error" as const }));
    if ("reason" in sheet) throw new ShareError(fontMissingError(need.font.family));
    const faces = parseCachedFaces(sheet.css, need.font.family);
    if (!faces.length) throw new ShareError(fontMissingError(need.font.family));
    for (const face of selectFaces(faces, need.usage, chars)) {
      const file = await fonts.file(face.fileId).catch(() => null);
      if (!file) throw new ShareError(fontMissingError(need.font.family));
      if (bytes + 4 * Math.ceil(file.byteLength / 3) > budget) throw new ShareError(tooBigMessage);
      if (verifyFile && (file.length < 48 || file.toString("latin1", 0, 4) !== "wOF2" || file.readUInt32BE(8) !== file.length)) {
        throw new ShareError(`No se pudo incrustar la fuente «${need.font.family}»: el archivo WOFF2 de la caché está incompleto o dañado. Vuelve a cargar la fuente o sustitúyela en el documento.`);
      }
      const css = embeddedFaceCss(face, file.toString("base64"));
      bytes += Buffer.byteLength(css) + 1;
      if (bytes > budget) throw new ShareError(tooBigMessage);
      out.push(css);
    }
  }
  return out;
}
