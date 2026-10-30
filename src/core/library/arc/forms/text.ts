import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, small, t } from "../parts.ts";
import { root } from "./kit.ts";

/**
 * Texto animado de Arc, en un fotograma intermedio: Text Reveal, In View Title, Text Morph y Text Shimmer.
 * La parte que aún está entrando lleva menos opacidad.
 */

const display = (id: string, text: string, extra: Partial<JavNode> = {}): JavNode =>
  t(id, text, { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.3xl", fontWeight: "$arc.text.weight.medium", letterSpacing: "$arc.text.tracking.display", lineHeight: "$arc.text.leading.display", ...extra });

const textReveal = col(
  "arc-text-reveal",
  "$arc.space.2",
  [
    medium("arc-text-reveal-title", "Todo tu equipo, en un solo sitio", { fontSize: "$arc.text.size.lg" }),
    t("arc-text-reveal-shown", "Planifica, comenta y publica sin cambiar de herramienta.", { color: "$arc.text-secondary", width: "fill" }),
    t("arc-text-reveal-entering", "Los cambios llegan a todos al instante.", { color: "$arc.text-secondary", width: "fill", opacity: 0.35 }),
  ],
  root("TextReveal", { width: 380 }),
);

const inViewTitle = col(
  "arc-in-view-title",
  "$arc.space.3",
  [
    small("arc-in-view-title-kicker", "Al hacer scroll", { color: "$arc.text-muted" }),
    line("arc-in-view-title-words", 10, [
      display("arc-in-view-title-w1", "Diseñado"),
      display("arc-in-view-title-w2", "para"),
      col("arc-in-view-title-w3-wrap", 0, [display("arc-in-view-title-w3", "durar", { opacity: 0.4 })], { padding: [10, 0, 0, 0] }),
    ], { align: "start" }),
  ],
  root("InViewTitle"),
);

const textMorph = line(
  "arc-text-morph",
  "$arc.space.2",
  [
    icon("arc-text-morph-icon", "check", 16, "$arc.foreground"),
    line("arc-text-morph-label", 0, [medium("arc-text-morph-kept", "Guardad"), medium("arc-text-morph-new", "o", { opacity: 0.45 })]),
  ],
  root("TextMorph", { height: 40, padding: [0, 16], radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
);

const textShimmer = line(
  "arc-text-shimmer",
  0,
  [
    t("arc-text-shimmer-a", "Buscando en ", { color: "$arc.text-muted" }),
    t("arc-text-shimmer-b", "tus documen", { color: "$arc.foreground" }),
    t("arc-text-shimmer-c", "tos…", { color: "$arc.text-muted" }),
  ],
  root("TextShimmer"),
);

export const ARC_FORMS_TEXT = { textReveal, inViewTitle, textMorph, textShimmer };
