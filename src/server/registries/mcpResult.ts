import { sniffImage } from '../../core/model/imageInfo.ts';
type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
/** Las imágenes se entregan como bloques multimodales; el texto conserva token/avisos sin base64. */
export function registryToolResult(raw: unknown): { content: Content[] } {
  const data = structuredClone(raw);
  const record = (v: unknown): Record<string, unknown> | undefined => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
  const body = record(data), result = record(body?.result) ?? body;
  const images: Content[] = [];
  if (Array.isArray(result?.items)) {
    for (const [index, entry] of result.items.entries()) {
      const item = record(entry); if (!item || typeof item.preview !== 'string') continue;
      const preview = item.preview; delete item.preview;
      item.previewAvailable = preview.startsWith('data:image/png;base64,'); item.previewIndex = typeof item.previewIndex === 'number' ? item.previewIndex : index;
      if (index >= 4 || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(preview) || preview.length > 6 * 1024 * 1024) continue;
      const encoded = preview.slice('data:image/png;base64,'.length), bytes = Buffer.from(encoded, 'base64');
      if (sniffImage(bytes)?.type !== 'png') continue;
      item.previewImageBlock = images.length + 1;
      images.push({ type: 'image', data: encoded, mimeType: 'image/png' });
    }
  }
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }, ...images] };
}
