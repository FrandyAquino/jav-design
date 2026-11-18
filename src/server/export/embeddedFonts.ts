import { fontMissingError, SHARE_ERRORS, ShareError } from "../../core/export/share.ts";
import { embeddedFaceCss, googleNeeds, parseCachedFaces, selectFaces } from "../../core/export/shareFonts.ts";
import type { JavDocument, JavNode, ThemeModes } from "../../core/model/types.ts";
import type { GoogleFontCache } from "../storage/fontCache.ts";

export type EmbeddedFonts = Pick<GoogleFontCache, "css" | "file">;

export async function embeddedGoogleFonts(doc: JavDocument, roots: { node: JavNode; modes: ThemeModes }[], chars: Set<number>, fonts: EmbeddedFonts | undefined, budget: number, tooBigMessage: string = SHARE_ERRORS.tooBig): Promise<string[]> {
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
      bytes += file.byteLength;
      if (bytes > budget) throw new ShareError(tooBigMessage);
      out.push(embeddedFaceCss(face, file.toString("base64")));
    }
  }
  return out;
}
