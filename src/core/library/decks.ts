import { z } from "zod";
import type { NodeInput } from "../model/schema.ts";
import type { Op } from "../operations/ops.ts";
import { styleById } from "./styles/index.ts";

export const DECK_TEMPLATES = ["portada", "seccion", "contenido", "cierre"] as const;
export const DECK_LABELS = { portada: "Portada", seccion: "Sección", contenido: "Contenido", cierre: "Cierre" } as const;
export const DECK_LIMITS = { slides: 30, title: 80, body: 240, bullet: 120, bullets: 4, brief: 6000 } as const;
const text = (max: number) => z.string().trim().min(1, "Escribe un texto").max(max).refine((s) => !/[\x00-\x1f\x7f]/.test(s), "Usa texto en una sola línea, sin controles");
export const DeckSlideSchema = z.object({
  template: z.enum(DECK_TEMPLATES),
  title: text(DECK_LIMITS.title),
  body: text(DECK_LIMITS.body).optional(),
  bullets: z.array(text(DECK_LIMITS.bullet)).max(DECK_LIMITS.bullets).default([]),
}).strict().refine((s) => s.template === "contenido" || s.bullets.length === 0, "Las viñetas son solo para contenido")
.refine((s) => s.template !== "contenido" || !s.body || s.body.length <= 120, "Contexto de contenido: máximo 120 caracteres");
export const DeckSchema = z.object({
  style: z.string().refine((s) => !!styleById(s), "Elige un estilo del catálogo"),
  mode: z.enum(["claro", "oscuro"]).optional(),
  slides: z.array(DeckSlideSchema).min(1).max(DECK_LIMITS.slides),
}).strict();
export type Deck = z.infer<typeof DeckSchema>;
export type DeckSlide = z.infer<typeof DeckSlideSchema>;
export interface DeckTarget { page: string; x: number; y: number }

/** Sin ids propios: applyOps los reserva contra TODO el documento bajo el candado de batch. */
export function deckOps(input: unknown, target: DeckTarget): Op[] {
  const deck = DeckSchema.parse(input);
  if (!target.page || !Number.isFinite(target.x) || !Number.isFinite(target.y) || Math.abs(target.x) > 1_000_000 || Math.abs(target.y) > 1_000_000) throw new Error("Destino del deck inválido");
  const style = styleById(deck.style)!;
  const palette = style.palette[deck.mode ?? style.defaultMode];
  return deck.slides.map((slide, i): Op => {
    const content = slide.template === "contenido";
    const section = slide.template === "seccion";
    const closing = slide.template === "cierre";
    const titleY = content ? 104 : section ? 230 : closing ? 208 : 168;
    const label = DECK_LABELS[slide.template];
    const txt = (name: string, value: string, x: number, y: number, width: number, size: number, color = palette.ink, display = false): NodeInput => ({
      type: "text", name, text: value, x, y, width,
      fontFamily: display ? style.fonts.display : style.fonts.body,
      fontWeight: display ? style.type.weight.display : style.type.weight.body,
      fontSize: size, lineHeight: 1.15, color, ...(closing ? { textAlign: "center" } : {}),
    });
    const children: NodeInput[] = [
      { type: "rect", name: "Acento", x: 64, y: 64, width: section ? 112 : 48, height: 6, fill: palette.accent, radius: style.radius.sm },
      txt("Tipo", label.toLocaleUpperCase("es"), 64, 78, 1100, 16, palette.muted),
      txt("Título", slide.title, 64, titleY, 1100, content ? 36 : 44, palette.ink, true),
    ];
    if (section) children.push({ type: "rect", name: "Separador de sección", x: 32, y: 230, width: 6, height: 280, fill: palette.accent });
    if (closing) children.push({ type: "rect", name: "Línea de cierre", x: 64, y: 620, width: 1100, height: 4, fill: palette.accent });
    if (slide.body) children.push(txt("Contexto", slide.body, 64, content ? 250 : titleY + 224, 1100, 22, palette.muted));
    if (content) slide.bullets.forEach((bullet, j) => children.push(txt(`Idea ${j + 1}`, `• ${bullet}`, 64, 358 + j * 74, 1100, 22)));
    children.push(txt("Número", String(i + 1).padStart(2, "0"), 1160, 660, 56, 16, palette.muted));
    return { op: "insert", parent: null, page: target.page, as: `slide${i + 1}`, node: {
      type: "frame", name: `${label} · ${slide.title}`, x: target.x + i * 1360, y: target.y,
      width: 1280, height: 720, layout: "none", fill: palette.bg, children,
    } };
  });
}
