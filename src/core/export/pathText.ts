import type { VectorRender } from '../render/vector.ts';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function pathTextHtml(v: VectorRender, id: string): string {
  if (!v.text) return '';
  const t = v.text;
  return `<defs><path id="${esc(id)}" d="${esc(v.d)}"/></defs><text fill="${esc(t.color)}" font-family="${esc(t.font)}" font-size="${t.size}"><textPath href="#${esc(id)}" startOffset="${t.offset}">${esc(t.text)}</textPath></text>`;
}

export const PATH_TEXT_COMPONENT = `
function JavPathText({ d, text, color, font, size, offset }: { d: string; text: string; color: string; font: string; size: number; offset: number }) {
  const id = useId();
  return <><defs><path id={id} d={d} /></defs><text fill={color} fontFamily={font} fontSize={size}><textPath href={"#" + id} startOffset={offset}>{text}</textPath></text></>;
}
`;
