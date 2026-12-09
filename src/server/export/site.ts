import { fontFaceCss, fontUsage } from "../../core/export/fonts.ts";
import { textChars, validateShareHtml } from "../../core/export/shareHtml.ts";
import { SITE_MAX_BYTES, SITE_SCOPE, prepareSiteDocument, siteBody, siteDocument, siteFrame } from "../../core/export/site.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { iconRefsIn } from "../../core/render/iconRefs.ts";
import { ensureIconCatalogs, preloadIconGlyphs } from "../../core/render/iconSets.ts";
import { defaultModes } from "../../core/render/theme.ts";
import { embeddedGoogleFonts, type EmbeddedFonts } from "./embeddedFonts.ts";

export async function materializeSite(frozen: JavDocument, id: string, fonts?: EmbeddedFonts) {
  const doc = prepareSiteDocument(frozen, id);
  const frame = siteFrame(doc, id);
  const roots = [{ node: frame, modes: defaultModes(doc) }];
  await ensureIconCatalogs();
  const icons = await preloadIconGlyphs(iconRefsIn(doc, [frame]));
  const body = siteBody(doc, id, icons);
  const tooBig = "El sitio supera 16 MiB. Reduce sus imágenes o fuentes.";
  const validate = (html: string) => {
    if (Buffer.byteLength(html) > SITE_MAX_BYTES) throw new Error(tooBig);
    const check = validateShareHtml(html, { responsive: true });
    if (check.remote) {
      throw new Error("El sitio usa imágenes externas o rutas locales. Súbelas al documento antes de publicar: no se descargan imágenes de Internet.");
    }
    if (check.problems.length) throw new Error(`El sitio contiene contenido no compatible: ${check.problems.slice(0, 3).join(", ")}`);
  };
  const title = frame.name || doc.name;
  validate(siteDocument(title, body, []));
  const own = fontFaceCss(doc, fontUsage(doc, roots).keys());
  const withOwn = siteDocument(title, body, own);
  validate(withOwn);
  const google = await embeddedGoogleFonts(doc, roots, textChars(body), fonts, SITE_MAX_BYTES - Buffer.byteLength(withOwn), tooBig, true);
  const html = siteDocument(title, body, [...google, ...own]);
  validate(html);
  return { html, name: title, bytes: Buffer.byteLength(html), warnings: [SITE_SCOPE] };
}
