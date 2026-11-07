/**
 * Sprint 7 · materializa un snapshot: a partir de una copia **ya congelada** del documento (clonada bajo el candado
 * por `shareRpc`), arma el HTML autocontenido. Lo lento (glifos de iconos, fuentes de la caché o de Google Fonts por
 * el proxy fijo de `GoogleFontCache`) pasa aquí, sin candado. No hay ninguna otra red: las imágenes tienen que estar
 * ya en `data:`; si alguna no lo está, se rechaza con un error accionable en lugar de omitirla.
 */
import { fontFaceCss, fontUsage } from "../../core/export/fonts.ts";
import { fontMissingError, remoteImagesError, SHARE_ERRORS, ShareError } from "../../core/export/share.ts";
import { embeddedFaceCss, googleNeeds, parseCachedFaces, selectFaces } from "../../core/export/shareFonts.ts";
import {
  prepareShareDocument,
  remoteImageLayers,
  renderShareBody,
  shareDocument,
  snapshotRoots,
  validateShareHtml,
  type ShareBody,
} from "../../core/export/shareHtml.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { iconRefsIn } from "../../core/render/iconRefs.ts";
import { ensureIconCatalogs, preloadIconGlyphs, type IconResolver } from "../../core/render/iconSets.ts";
import type { GoogleFontCache } from "../storage/fontCache.ts";

export type ShareFonts = Pick<GoogleFontCache, "css" | "file">;

export interface MaterializedShare {
  html: Buffer;
  pages: number;
}

/** Comprueba el HTML y lanza el error para la persona (imágenes remotas) o el genérico (cualquier otra cosa). */
function assertSafe(html: string, doc: JavDocument): void {
  const check = validateShareHtml(html);
  if (check.remote > 0) {
    const { names, count } = remoteImageLayers(doc);
    throw new ShareError(remoteImagesError(names, Math.max(count, check.remote)));
  }
  if (check.problems.length) {
    console.error("[jav] snapshot rechazado por el validador:", check.problems.slice(0, 10));
    throw new ShareError(SHARE_ERRORS.unsafe);
  }
}

async function iconResolver(doc: JavDocument): Promise<IconResolver> {
  try {
    await ensureIconCatalogs();
    return await preloadIconGlyphs(iconRefsIn(doc, snapshotRoots(doc).map((r) => r.node)));
  } catch (err) {
    console.error("[jav] snapshot: iconos:", err);
    throw new ShareError(SHARE_ERRORS.icons);
  }
}

function renderBody(doc: JavDocument, icons: IconResolver, createdAt: string): ShareBody {
  try {
    return renderShareBody(doc, icons, createdAt);
  } catch (err) {
    if (err instanceof Error && /faltan los trazados/.test(err.message)) throw new ShareError(SHARE_ERRORS.icons);
    throw err;
  }
}

/** `@font-face` en `data:` de las familias de Google que pintan los textos (de la caché local o descargadas por ella). */
async function googleFaces(doc: JavDocument, body: ShareBody, fonts: ShareFonts, budget: number): Promise<string[]> {
  const out: string[] = [];
  let bytes = 0;
  for (const need of googleNeeds(doc, snapshotRoots(doc))) {
    const sheet = await fonts.css(need.font.slug, false).catch(() => ({ reason: "error" as const }));
    if ("reason" in sheet) throw new ShareError(fontMissingError(need.font.family));
    const faces = parseCachedFaces(sheet.css, need.font.family);
    if (!faces.length) throw new ShareError(fontMissingError(need.font.family));
    for (const face of selectFaces(faces, need.usage, body.chars)) {
      const file = await fonts.file(face.fileId).catch(() => null);
      if (!file) throw new ShareError(fontMissingError(need.font.family));
      bytes += file.byteLength;
      if (bytes > budget) throw new ShareError(SHARE_ERRORS.tooBig);
      out.push(embeddedFaceCss(face, file.toString("base64")));
    }
  }
  return out;
}

/**
 * HTML final del snapshot de `frozen` (una copia que nadie más toca). Lanza `ShareError` con un texto para la
 * persona si falta algo (imagen remota, fuente, icono) o si pasa del tope de bytes.
 */
export async function materializeShare(frozen: JavDocument, deps: { fonts: ShareFonts; createdAt: string; maxBytes: number }): Promise<MaterializedShare> {
  const doc = prepareShareDocument(frozen);
  const icons = await iconResolver(doc);
  const body = renderBody(doc, icons, deps.createdAt);
  // Primero sin fuentes: las imágenes remotas se avisan antes de descargar nada.
  assertSafe(shareDocument({ title: doc.name, body, fontFaces: [] }), doc);
  if (Buffer.byteLength(body.html, "utf8") > deps.maxBytes) throw new ShareError(SHARE_ERRORS.tooBig);
  const own = fontFaceCss(doc, fontUsage(doc, snapshotRoots(doc)).keys());
  const ownBytes = own.reduce((n, f) => n + f.length, 0);
  const google = await googleFaces(doc, body, deps.fonts, deps.maxBytes - ownBytes);
  const html = shareDocument({ title: doc.name, body, fontFaces: [...google, ...own] });
  assertSafe(html, doc);
  const bytes = Buffer.from(html, "utf8");
  if (bytes.byteLength > deps.maxBytes) throw new ShareError(SHARE_ERRORS.tooBig);
  return { html: bytes, pages: body.pages };
}
