import { isPenClipboardHtml } from "../../core/pen/penClipboard.ts";

/** `text/html` del portapapeles si trae el atributo de Pen (no decodifica nada), o null. */
export function pastedPenHtml(data: { getData(type: string): string }): string | null {
  const html = data.getData("text/html");
  return html && isPenClipboardHtml(html) ? html : null;
}
