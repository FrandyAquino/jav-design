import pptxgen from "pptxgenjs";
import { PPTX_LIMITS, parsePptxScene } from "../../core/export/pptxScene.ts";
import { sniffImage } from "../../core/model/imageInfo.ts";

/** Solo Node: pptxgenjs nunca recibe una ruta ni una URL, ni calcula layout. */
export async function serializePptx(input: unknown, notes?: ReadonlyMap<string, string>) {
  const scene = parsePptxScene(input);
  const pptx = new pptxgen();
  const first = scene.slides[0]!;
  const inches = 13.333333;
  const deckHeight = inches * first.height / first.width;
  if (deckHeight > 56 || deckHeight < 1 || inches > 56) throw new Error("Proporción de diapositiva no admitida por PowerPoint");
  pptx.defineLayout({ name: "JAV", width: inches, height: deckHeight });
  pptx.layout = "JAV";
  pptx.author = "Jav Design";
  pptx.subject = "Generado por Jav Design";
  const warnings = new Set(scene.warnings);
  for (const source of scene.slides) {
    const slide = pptx.addSlide();
    const scale = Math.min(inches / source.width, deckHeight / source.height);
    const dx = (inches - source.width * scale) / 2;
    const dy = (deckHeight - source.height * scale) / 2;
    if (Math.abs(source.width / source.height - first.width / first.height) > 0.00001) warnings.add(`«${source.name}»: tamaño adaptado al formato del deck sin deformación`);
    for (const o of source.objects) {
      const box = { x: dx + o.x * scale, y: dy + o.y * scale, w: o.width * scale, h: o.height * scale, rotate: ((o.rotation % 360) + 360) % 360, objectName: o.name };
      if (o.kind === "text") slide.addText(o.parts ? o.parts.map((part) => ({ text: part.text, options: { bold: part.bold, italic: part.italic, underline: part.underline ? { style: "sng" as const } : undefined } })) : o.text, { ...box, margin: o.margin ? o.margin.map((n) => n * scale * 72) as [number, number, number, number] : 0, fontFace: o.fontFace, fontSize: o.fontSize * scale * 72, color: o.color, bold: o.bold, italic: o.italic, underline: o.underline ? { style: "sng" } : undefined, strike: o.strike, align: o.align, valign: o.valign ?? "top", breakLine: false, transparency: (1 - o.opacity) * 100, ...(o.lineSpacing ? { lineSpacingMultiple: o.lineSpacing / o.fontSize } : {}), ...(o.charSpacing ? { charSpacing: o.charSpacing * scale * 72 } : {}) });
      else if (o.kind === "image") {
        const data = Buffer.from(o.data.split(",")[1]!, "base64");
        const info = sniffImage(data);
        if (!info || info.type !== "png" || info.width > PPTX_LIMITS.side || info.height > PPTX_LIMITS.side || info.width * info.height > 32000000) throw new Error("Imagen PNG inválida en escena PPTX");
        slide.addImage({ ...box, data: o.data, transparency: (1 - o.opacity) * 100 });
      } else slide.addShape(pptx.ShapeType[o.shape], { ...box, rectRadius: o.radius ? o.radius * scale : undefined, fill: o.fill ? { color: o.fill, transparency: (1 - o.opacity * (o.fillOpacity ?? 1)) * 100 } : { color: "FFFFFF", transparency: 100 }, line: o.stroke ? { color: o.stroke, width: (o.strokeWidth ?? 1) * scale * 72, transparency: (1 - o.opacity * (o.strokeOpacity ?? 1)) * 100 } : { color: "FFFFFF", transparency: 100 } });
    }
    const note = notes?.get(source.id);
    if (note) slide.addNotes(note);
  }
  const output = await pptx.write({ outputType: "nodebuffer", compression: true });
  return { data: Buffer.from(output as Buffer), warnings: [...warnings] };
}
