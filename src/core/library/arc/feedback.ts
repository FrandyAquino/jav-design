import type { JavNode } from "../../model/types.ts";
import { icon, SHADOW_FLOATING, SHADOW_RESTING, t } from "./parts.ts";

/**
 * Feedback de Arc: Alert (4 tonos), Toast, Progress, Skeleton, Stepper, Usage Meter, Onboarding
 * Checklist, Countdown, Announcement Bar y Cookie Consent.
 */

const small = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontSize: "$arc.text.size.xs", letterSpacing: 0, color: "$arc.text-muted", ...extra });
const medium = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontWeight: "$arc.text.weight.medium", ...extra });
const col = (id: string, gap: number | string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", layout: "vertical", gap, children, ...extra });
const line = (id: string, gap: number | string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", layout: "horizontal", align: "center", gap, children, ...extra });
const dismiss = (id: string, size: number): JavNode => ({ id, type: "frame", name: "Cerrar", width: size, height: size, layout: "horizontal", align: "center", justify: "center", radius: 999, children: [icon(`${id}-icon`, "x", 16)] });
const sized = (id: string, ref: string, text: string): JavNode => ({ id, type: "instance", ref, overrides: { [`${ref}-label`]: { text } } });

type Tone = "info" | "success" | "warning" | "danger";
const ALERTS: Record<Tone, { name: string; glyph: string; color: string; title: string; text: string }> = {
  info: { name: "Info", glyph: "info", color: "$arc.accent", title: "Hay una versión nueva", text: "Recarga para usar los componentes actualizados." },
  success: { name: "Success", glyph: "circle-check", color: "$arc.success", title: "Cambios guardados", text: "Tu equipo ya ve la nueva versión." },
  warning: { name: "Warning", glyph: "triangle-alert", color: "$arc.warning", title: "Te quedan 3 días de prueba", text: "Elige un plan para no perder el acceso." },
  danger: { name: "Danger", glyph: "circle-alert", color: "$arc.danger", title: "No se pudo publicar", text: "Revisa la conexión y vuelve a intentarlo." },
};

const alert = (tone: Tone): JavNode => {
  const a = ALERTS[tone];
  const id = tone === "info" ? "arc-alert" : `arc-alert-${tone}`;
  return line(
    id,
    "$arc.space.3",
    [
      { id: `${id}-icon-box`, type: "frame", name: "Icono", width: 18, height: 20, layout: "horizontal", align: "center", children: [icon(`${id}-icon`, a.glyph, 18, a.color)] },
      col(`${id}-copy`, "$arc.space.1", [medium(`${id}-title`, a.title, { width: "fill" }), small(`${id}-description`, a.text, { color: "$arc.text-secondary", width: "fill" })], { width: "fill" }),
      dismiss(`${id}-dismiss`, 28),
    ],
    { name: `Arc/Alert/${a.name}`, reusable: true, width: 420, align: "start", padding: "$arc.space.4", radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING },
  );
};

const toast = line(
  "arc-toast",
  12,
  [
    { id: "arc-toast-icon", type: "frame", name: "Icono", width: 30, height: 30, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.success-subtle", stroke: { color: "$arc.success-border", width: 1 }, children: [icon("arc-toast-check", "check", 16, "$arc.success")] },
    col("arc-toast-copy", 2, [medium("arc-toast-title", "Invitación enviada", { width: "fill" }), t("arc-toast-description", "Lucía recibirá un correo en unos segundos.", { color: "$arc.text-secondary", width: "fill" })], { width: "fill", padding: [5, 0, 0, 0] }),
    dismiss("arc-toast-close", 32),
  ],
  { name: "Arc/Toast", reusable: true, width: 416, align: "start", padding: [14, 14, 14, 16], radius: "$arc.radius.panel", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING },
);

const progress = col(
  "arc-progress",
  8,
  [
    line("arc-progress-meta", 12, [t("arc-progress-label", "Subiendo archivos", { color: "$arc.text-secondary", width: "fill" }), t("arc-progress-value", "64 %", { color: "$arc.text-muted" })], { width: "fill" }),
    {
      id: "arc-progress-track",
      type: "frame",
      name: "Pista",
      width: "fill",
      height: 7,
      layout: "horizontal",
      radius: 99,
      fill: "$arc.surface-muted",
      stroke: { color: "$arc.border", width: 1 },
      clip: true,
      children: [{ id: "arc-progress-fill", type: "frame", name: "Relleno", width: 205, height: "fill", radius: 99, fill: "$arc.accent" }],
    },
  ],
  { name: "Arc/Progress", reusable: true, width: 320 },
);

const bone = (id: string, width: number | "fill", height: number, radius = 6): JavNode => ({ id, type: "frame", name: "Hueso", width, height, radius, fill: "$arc.surface-muted" });

const skeleton = line(
  "arc-skeleton",
  "$arc.space.4",
  [bone("arc-skeleton-avatar", 44, 44, 999), col("arc-skeleton-lines", "$arc.space.3", [bone("arc-skeleton-line-1", 154, 16), bone("arc-skeleton-line-2", "fill", 12), bone("arc-skeleton-line-3", 230, 12)], { width: "fill", padding: ["$arc.space.1", 0, 0, 0] })],
  { name: "Arc/Skeleton", reusable: true, width: 360, align: "start" },
);

type StepStatus = "complete" | "current" | "upcoming";

function step(id: string, n: number, status: StepStatus, title: string, description: string, last = false): JavNode {
  const disc: JavNode = {
    id: `${id}-disc`,
    type: "frame",
    name: "Marcador",
    width: 28,
    height: 28,
    layout: "horizontal",
    align: "center",
    justify: "center",
    radius: 999,
    ...(status === "complete"
      ? { fill: "$arc.accent" }
      : { fill: "$arc.surface", stroke: { color: status === "current" ? "$arc.accent" : "$arc.border-strong", width: status === "current" ? 1.5 : 1 } }),
    children: [
      status === "complete"
        ? icon(`${id}-check`, "check", 14, "$arc.accent-foreground")
        : small(`${id}-number`, String(n), { fontWeight: "$arc.text.weight.medium", color: status === "current" ? "$arc.foreground" : "$arc.text-muted" }),
    ],
  };
  // El halo de 4px del paso actual va en un marco de 36 que también tienen los demás, para alinear las líneas.
  const marker: JavNode = { id: `${id}-marker`, type: "frame", name: "Halo", width: 36, height: 36, layout: "horizontal", align: "center", justify: "center", radius: 999, ...(status === "current" ? { fill: "$arc.accent-subtle" } : {}), children: [disc] };
  const head = line(`${id}-head`, "$arc.space.1", [marker, ...(last ? [] : [{ id: `${id}-connector`, type: "frame" as const, name: "Conector", width: "fill" as const, height: 2, radius: 999, fill: status === "complete" ? "$arc.accent" : "$arc.border" }])], { width: "fill" });
  return col(id, "$arc.space.2", [head, col(`${id}-copy`, 2, [medium(`${id}-title`, title, { color: status === "upcoming" ? "$arc.text-secondary" : "$arc.foreground", width: "fill" }), small(`${id}-description`, description, { width: "fill" })], { width: "fill", padding: [0, "$arc.space.4", 0, 0] })], { name: title, width: "fill" });
}

const stepper = line(
  "arc-stepper",
  0,
  [step("arc-step-1", 1, "complete", "Cuenta", "Correo y contraseña"), step("arc-step-2", 2, "complete", "Equipo", "Invita a tu gente"), step("arc-step-3", 3, "current", "Plan", "Elige cómo pagar"), step("arc-step-4", 4, "upcoming", "Listo", "Empieza a diseñar", true)],
  { name: "Arc/Stepper", reusable: true, width: 480, align: "start" },
);

const METER = [
  { key: "design", label: "Diseño", value: "3.360", width: 160, fill: "$arc.accent" },
  { key: "code", label: "Código", value: "1.850", width: 88, fill: "$arc.meter-2" },
  { key: "review", label: "Revisión", value: "1.180", width: 56, fill: "$arc.meter-3" },
  { key: "other", label: "Otros", value: "640", width: 32, fill: "$arc.meter-4" },
];

const usageMeter = col(
  "arc-usage-meter",
  "$arc.space.4",
  [
    line("arc-usage-meter-top", "$arc.space.3", [
      t("arc-usage-meter-title", "Uso de este mes", { fontSize: "$arc.text.size.base", fontWeight: "$arc.text.weight.medium", width: "fill" }),
      line("arc-usage-meter-badge", 6, [icon("arc-usage-meter-badge-icon", "triangle-alert", 14, "$arc.warning"), small("arc-usage-meter-badge-text", "Cerca del límite", { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" })], { height: 28, padding: [0, "$arc.space.3"], radius: "$arc.radius.pill", fill: "$arc.warning-subtle" }),
    ], { width: "fill" }),
    line("arc-usage-meter-total", "$arc.space.2", [
      t("arc-usage-meter-amount", "7.030", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.3xl", fontWeight: "$arc.text.weight.medium", letterSpacing: "$arc.text.tracking.display", lineHeight: "$arc.text.leading.display" }),
      t("arc-usage-meter-caption", "de 8.000 créditos", { color: "$arc.text-secondary" }),
    ], { align: "end" }),
    {
      id: "arc-usage-meter-track",
      type: "frame",
      name: "Pista",
      width: "fill",
      height: 14,
      layout: "horizontal",
      radius: "$arc.radius.pill",
      fill: "$arc.track",
      clip: true,
      children: METER.map((m) => ({ id: `arc-usage-meter-seg-${m.key}`, type: "frame" as const, name: m.label, width: m.width, height: "fill" as const, fill: m.fill })),
    },
    {
      id: "arc-usage-meter-legend",
      type: "frame",
      name: "Leyenda",
      width: "fill",
      layout: "horizontal",
      wrap: true,
      gap: "$arc.space.4",
      children: METER.map((m) =>
        line(`arc-usage-meter-key-${m.key}`, 6, [{ id: `arc-usage-meter-swatch-${m.key}`, type: "ellipse", name: "Muestra", width: 8, height: 8, fill: m.fill }, small(`arc-usage-meter-key-${m.key}-label`, m.label, { color: "$arc.text-secondary" }), small(`arc-usage-meter-key-${m.key}-value`, m.value)]),
      ),
    },
  ],
  { name: "Arc/UsageMeter", reusable: true, width: 420, padding: "$arc.space.6", radius: "$arc.radius.surface", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } },
);

function checklistStep(id: string, title: string, done: boolean, current = false): JavNode {
  return line(
    id,
    "$arc.space.3",
    [
      {
        id: `${id}-check`,
        type: "frame",
        name: "Marca",
        width: 40,
        height: 40,
        layout: "horizontal",
        align: "center",
        justify: "center",
        children: [
          {
            id: `${id}-visual`,
            type: "frame",
            width: 22,
            height: 22,
            layout: "horizontal",
            align: "center",
            justify: "center",
            radius: 999,
            ...(done ? { fill: "$arc.accent" } : { fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1.5 } }),
            children: done ? [icon(`${id}-tick`, "check", 14, "$arc.accent-foreground")] : [],
          },
        ],
      },
      col(`${id}-copy`, 2, [
        medium(`${id}-title`, title, done ? { color: "$arc.text-muted", textDecoration: "line-through" } : {}),
        ...(current ? [small(`${id}-description`, "Elige una plantilla o empieza en blanco.", { color: "$arc.text-secondary" })] : []),
      ], { width: "fill" }),
      ...(current ? [sized(`${id}-action`, "arc-button-sm", "Empezar")] : []),
    ],
    { name: title, width: "fill", padding: ["$arc.space.1", "$arc.space.3"], radius: "$arc.radius.panel", ...(current ? { fill: "$arc.surface-muted" } : {}) },
  );
}

const onboardingChecklist = col(
  "arc-checklist",
  0,
  [
    line("arc-checklist-header", "$arc.space.3", [
      { id: "arc-checklist-ring", type: "frame", name: "Progreso", width: 40, height: 40, layout: "horizontal", align: "center", justify: "center", radius: 999, stroke: { color: "$arc.accent-subtle", width: 3 }, children: [small("arc-checklist-ring-text", "50%", { fontWeight: "$arc.text.weight.medium", color: "$arc.accent-strong" })] },
      col("arc-checklist-heading", 1, [t("arc-checklist-title", "Pon en marcha tu espacio", { fontSize: "$arc.text.size.base", fontWeight: "$arc.text.weight.medium" }), t("arc-checklist-count", "2 de 4 hechos", { color: "$arc.text-muted" })], { width: "fill" }),
      line("arc-checklist-hide", "$arc.space.1", [t("arc-checklist-hide-label", "Ocultar", { color: "$arc.text-secondary" }), icon("arc-checklist-hide-icon", "chevron-up", 16)], { height: 36, padding: [0, "$arc.space.2", 0, "$arc.space.3"] }),
    ], { width: "fill", padding: "$arc.space.5" }),
    col("arc-checklist-body", 0, [
      checklistStep("arc-checklist-account", "Crea tu cuenta", true),
      checklistStep("arc-checklist-invite", "Invita a tu equipo", true),
      checklistStep("arc-checklist-project", "Crea tu primer proyecto", false, true),
      checklistStep("arc-checklist-share", "Comparte un enlace", false),
    ], { width: "fill", padding: "$arc.space.2", stroke: { color: "$arc.border", width: 1, sides: ["top"] } }),
  ],
  { name: "Arc/OnboardingChecklist", reusable: true, width: 440, radius: "$arc.radius.surface", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } },
);

const unit = (id: string, value: string, name: string): JavNode =>
  col(id, 6, [t(`${id}-value`, value, { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.4xl", fontWeight: "$arc.text.weight.medium", letterSpacing: -1.56, lineHeight: 1 }), small(`${id}-name`, name)], { name, align: "center", width: 76 });
const colon = (id: string): JavNode => t(id, ":", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.4xl", lineHeight: 1, color: "$arc.text-muted", opacity: 0.6 });

const countdown = line(
  "arc-countdown",
  0,
  [unit("arc-countdown-days", "02", "Días"), colon("arc-countdown-c1"), unit("arc-countdown-hours", "14", "Horas"), colon("arc-countdown-c2"), unit("arc-countdown-minutes", "37", "Min"), colon("arc-countdown-c3"), unit("arc-countdown-seconds", "09", "Seg")],
  { name: "Arc/Countdown", reusable: true, align: "start" },
);

const countdownCompact = line(
  "arc-countdown-compact",
  6,
  [icon("arc-countdown-compact-icon", "clock", 14), medium("arc-countdown-compact-text", "2d 14h 37m")],
  { name: "Arc/Countdown/Compact", reusable: true, height: 32, padding: [0, "$arc.space.3"], radius: "$arc.radius.pill", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } },
);

const announcementBar = line(
  "arc-announcement",
  "$arc.space.3",
  [
    { id: "arc-announcement-spacer", type: "frame", name: "Hueco", width: 32, height: 32 },
    line("arc-announcement-message", 12, [
      t("arc-announcement-text", "Arc 2.0 ya está aquí", { color: "$arc.background" }),
      t("arc-announcement-countdown", "Oferta: 2d 14h", { color: "$arc.text-muted" }),
      line("arc-announcement-cta", 4, [medium("arc-announcement-cta-label", "Ver novedades", { color: "$arc.background" }), icon("arc-announcement-cta-icon", "arrow-right", 14, "$arc.background")]),
    ], { width: "fill", justify: "center", wrap: true }),
    dismiss("arc-announcement-close", 32),
  ],
  { name: "Arc/AnnouncementBar", reusable: true, width: 480, padding: [6, "$arc.space.2"], fill: "$arc.foreground" },
);

const cookieConsent = line(
  "arc-cookie-consent",
  "$arc.space.4",
  [
    t("arc-cookie-consent-message", "Usamos cookies para medir el uso y mejorar Arc. Lee la política.", { color: "$arc.text-secondary", width: "fill" }),
    line("arc-cookie-consent-actions", 6, [sized("arc-cookie-consent-reject", "arc-button-ghost", "Rechazar"), { id: "arc-cookie-consent-accept", type: "instance", ref: "arc-button-sm", overrides: { "arc-button-sm-label": { text: "Aceptar" } } }]),
  ],
  { name: "Arc/CookieConsent", reusable: true, width: 480, padding: [10, 10, 10, 18], radius: "$arc.radius.panel", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING },
);

export const ARC_ALERTS = (["info", "success", "warning", "danger"] as const).map(alert);
export const ARC_FEEDBACK = { toast, progress, skeleton, stepper, usageMeter, onboardingChecklist, countdown, countdownCompact, announcementBar, cookieConsent };
