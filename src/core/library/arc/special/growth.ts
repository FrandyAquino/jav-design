import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "../parts.ts";
import { at, band, box, button, CARD, con, disc, display, mono, monogram, oval, pill, spacer, stage } from "./kit.ts";

/**
 * Widgets de crecimiento de Arc (Pro): Upgrade Prompt, Referral Card, Trial Banner, Team Switcher,
 * Live Visitors y Social Proof Toast. Diseñados a partir de su descripción, en su estado principal; lo que
 * en Arc se mueve (contadores que ruedan, avisos que llegan) se ve como el instante en que acaba de pasar.
 */

// Upgrade Prompt: el límite alcanzado (50 de 50), precio con conmutador mensual/anual y tres desbloqueos.
const upgradePrompt = col("arc-upgrade-prompt", 16, [
  col("arc-upgrade-prompt-usage", 8, [
    line("arc-upgrade-prompt-usage-h", 6, [icon("arc-upgrade-prompt-usage-i", "sparkles", 14, "$arc.warning"), small("arc-upgrade-prompt-usage-t", "Créditos de IA", { width: "fill", color: "$arc.foreground" }), mono("arc-upgrade-prompt-usage-n", "50 / 50", { color: "$arc.warning" })], { width: "fill" }),
    line("arc-upgrade-prompt-meter", 0, [box("arc-upgrade-prompt-meter-fill", 0, 0, 0, 6, { width: "fill", radius: 999, fill: "$arc.warning" })], { width: "fill", height: 6, radius: 999, fill: "$arc.control-track" }),
  ], { width: "fill", padding: 12, radius: 14, fill: "$arc.warning-subtle", stroke: { color: "$arc.warning-border", width: 1 } }),
  col("arc-upgrade-prompt-copy", 4, [display("arc-upgrade-prompt-title", "Has llegado al límite de este mes", 20, { width: "fill" }), small("arc-upgrade-prompt-sub", "Pasa a Pro y sigue generando sin esperar al día 1.", { width: "fill" })], { width: "fill" }),
  line("arc-upgrade-prompt-price", 10, [line("arc-upgrade-prompt-amount", 2, [display("arc-upgrade-prompt-eur", "16 €", 32), small("arc-upgrade-prompt-per", "/mes")], { width: "fill", align: "end" }), line("arc-upgrade-prompt-toggle", 0, ["Mensual", "Anual −20 %"].map((x, i) => line(`arc-upgrade-prompt-tg-${i}`, 0, [small(`arc-upgrade-prompt-tg-${i}-t`, x, { color: i ? "$arc.foreground" : "$arc.text-muted", fontWeight: "$arc.text.weight.medium" })], { height: 28, padding: [0, 10], radius: 999, ...(i ? { fill: "$arc.surface", shadow: SHADOW_RAISED } : {}) })), { padding: 3, radius: 999, fill: "$arc.surface-muted" })], { width: "fill" }),
  col("arc-upgrade-prompt-unlocks", 8, ([["C", "#D97757", "Claude Opus 5 y GPT-6 sin cola"], ["∞", "$arc.foreground", "Créditos ilimitados en borradores"], ["G", "#0562EF", "Imágenes en 4K con Gemini"]] as const).map(([l, c, x], i) => line(`arc-upgrade-prompt-u${i}`, 10, [monogram(`arc-upgrade-prompt-u${i}-m`, l, c, 22, "#FFFFFF", 6), t(`arc-upgrade-prompt-u${i}-t`, x, { width: "fill" })], { width: "fill" })), { width: "fill" }),
  line("arc-upgrade-prompt-actions", 8, [button("arc-upgrade-prompt-later", "arc-button-ghost", "Quizá luego"), spacer("arc-upgrade-prompt-s"), button("arc-upgrade-prompt-go", "arc-button", "Pasar a Pro")], { width: "fill" }),
], { name: "Arc/UpgradePrompt", reusable: true, width: 380, padding: "$arc.space.5", ...CARD, shadow: SHADOW_FLOATING });

// Referral Card: enlace para copiar, invitaciones como chips, el embudo de estados y el hito de recompensa.
const STEPS: [string, string, string][] = [["Invitados", "6", "$arc.text-secondary"], ["Registrados", "3", "$arc.foreground"], ["Ganados", "2", "$arc.success"]];
const referralCard = col("arc-referral-card", 14, [
  line("arc-referral-card-head", 10, [disc("arc-referral-card-gift", 36, "$arc.accent-subtle", "gift", "$arc.accent-strong"), col("arc-referral-card-copy", 2, [medium("arc-referral-card-title", "Da 20 € y recibe 20 €"), small("arc-referral-card-sub", "Por cada amigo que pague su primer mes.")], { width: "fill" })], { width: "fill" }),
  line("arc-referral-card-link", 8, [mono("arc-referral-card-url", "arc.app/r/lucia-7KQ", { width: "fill", color: "$arc.text-secondary" }), button("arc-referral-card-copy-btn", "arc-button-sm", "Copiar")], { width: "fill", padding: [6, 6, 6, 12], radius: 14, fill: "$arc.surface-muted" }),
  line("arc-referral-card-chips", 6, [...["marta@lumen.io", "pablo@kiro.es"].map((x, i) => pill(`arc-referral-card-chip-${i}`, x, { stroke: { color: "$arc.border", width: 1 }, fill: "$arc.surface" })), small("arc-referral-card-chip-add", "+ Añadir correo")], { width: "fill", wrap: true }),
  line("arc-referral-card-funnel", 8, STEPS.map(([name, n, c], i) => col(`arc-referral-card-st-${i}`, 2, [display(`arc-referral-card-st-${i}-n`, n, 22, { color: c }), small(`arc-referral-card-st-${i}-t`, name)], { width: "fill", padding: 10, radius: 12, fill: "$arc.surface-muted" })), { width: "fill" }),
  col("arc-referral-card-milestone", 6, [
    line("arc-referral-card-ms-h", 6, [small("arc-referral-card-earned", "40 € ganados", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium", width: "fill" }), small("arc-referral-card-next", "Un mes gratis al llegar a 3")], { width: "fill" }),
    line("arc-referral-card-ms-track", 0, [box("arc-referral-card-ms-fill", 0, 0, 220, 6, { radius: 999, fill: "$arc.success" })], { width: "fill", height: 6, radius: 999, fill: "$arc.control-track" }),
  ], { width: "fill" }),
], { name: "Arc/ReferralCard", reusable: true, width: 380, padding: "$arc.space.5", ...CARD });

// Trial Banner: anillo con los días que quedan, en tono de aviso (últimos días), y la mejora a un clic.
const trialBanner = line("arc-trial-banner", 12, [
  box("arc-trial-banner-ring", 0, 0, 40, 40, { layout: "horizontal", align: "center", justify: "center", radius: 999, fill: con([...band("$arc.warning", 0, 3 / 14), ...band("$arc.warning-border", 3 / 14, 1)]), children: [line("arc-trial-banner-hole", 0, [mono("arc-trial-banner-days", "3", { fontSize: 14, fontWeight: "$arc.text.weight.medium", color: "$arc.warning" })], { width: 32, height: 32, justify: "center", radius: 999, fill: "$arc.warning-subtle" })] }),
  col("arc-trial-banner-copy", 2, [medium("arc-trial-banner-title", "Te quedan 3 días de prueba"), small("arc-trial-banner-sub", "Después perderás el historial de versiones y los agentes.", { width: "fill" })], { width: "fill" }),
  button("arc-trial-banner-later", "arc-button-ghost", "Recordar mañana"),
  button("arc-trial-banner-go", "arc-button-sm", "Mejorar plan"),
  icon("arc-trial-banner-x", "x", 16),
], { name: "Arc/TrialBanner", reusable: true, width: 720, padding: [12, 16, 12, 12], radius: "$arc.radius.control", fill: "$arc.warning-subtle", stroke: { color: "$arc.warning-border", width: 1 } });

// Team Switcher: disparador y menú abierto con búsqueda, rol, atajos y crear/unirse; resaltado en la segunda fila.
const TEAMS: [string, string, string, string][] = [["L", "#7747FF", "Lumen", "Propietaria · Pro"], ["K", "#0DB879", "Kiro Studio", "Editora · Equipo"], ["M", "#F48120", "Marea", "Lectora · Gratis"]];
const teamSwitcher = col("arc-team-switcher", 8, [
  line("arc-team-switcher-trigger", 10, [monogram("arc-team-switcher-trigger-m", "L", "#7747FF", 28, "#FFFFFF", 8), col("arc-team-switcher-trigger-copy", 0, [medium("arc-team-switcher-trigger-name", "Lumen"), small("arc-team-switcher-trigger-plan", "Plan Pro")], { width: "fill" }), icon("arc-team-switcher-trigger-i", "chevrons-up-down", 16)], { width: 280, height: 52, padding: [0, 12, 0, 10], radius: 16, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
  col("arc-team-switcher-menu", 2, [
    line("arc-team-switcher-search", 8, [icon("arc-team-switcher-search-i", "search", 15), small("arc-team-switcher-search-t", "Buscar espacio…", { width: "fill" })], { width: "fill", height: 38, padding: [0, 10], stroke: { color: "$arc.border-subtle", width: 1, sides: ["bottom"] } }),
    ...TEAMS.map(([l, c, name, role], i) => line(`arc-team-switcher-t${i}`, 10, [monogram(`arc-team-switcher-t${i}-m`, l, c, 26, "#FFFFFF", 7), col(`arc-team-switcher-t${i}-copy`, 0, [t(`arc-team-switcher-t${i}-n`, name), small(`arc-team-switcher-t${i}-r`, role)], { width: "fill" }), ...(i === 0 ? [icon(`arc-team-switcher-t${i}-ok`, "check", 15, "$arc.foreground")] : []), mono(`arc-team-switcher-t${i}-k`, `⌘${i + 1}`, { color: "$arc.text-muted" })], { width: "fill", height: 48, padding: [0, 10], radius: 12, ...(i === 1 ? { fill: "$arc.surface-muted" } : {}) })),
    line("arc-team-switcher-new", 10, [disc("arc-team-switcher-new-i", 26, "$arc.surface-muted", "plus", "$arc.foreground", { radius: 7 }), t("arc-team-switcher-new-t", "Crear o unirse a un espacio", { color: "$arc.text-secondary" })], { width: "fill", height: 44, padding: [0, 10], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
  ], { width: 280, padding: 6, radius: "$arc.radius.control", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING }),
], { name: "Arc/TeamSwitcher", reusable: true });

// Live Visitors: contador en vivo, mapa de puntos con llegadas (pings), páginas con barras y eventos recientes.
const PINGS: [number, number, boolean][] = [[78, 40, true], [150, 34, false], [168, 52, true], [200, 72, false], [96, 84, false], [250, 44, true], [270, 90, false], [120, 60, false]];
const liveVisitors = col("arc-live-visitors", 14, [
  line("arc-live-visitors-head", 8, [oval("arc-live-visitors-live", 0, 0, 8, 8, "$arc.success", { shadow: { x: 0, y: 0, blur: 0, spread: 3, color: "$arc.success-subtle" } }), small("arc-live-visitors-label", "En vivo ahora", { width: "fill" }), display("arc-live-visitors-count", "1.284", 28)], { width: "fill" }),
  box("arc-live-visitors-map", 0, 0, 0, 124, {
    width: "fill", layout: "none", radius: 14, fill: "$arc.surface-muted",
    children: [
      ...[[30, 20, 90, 60], [130, 14, 60, 54], [180, 30, 120, 70], [60, 70, 60, 40], [230, 84, 50, 30]].map(([x, y, w, h], i) => box(`arc-live-visitors-land-${i}`, x, y, w, h, { radius: 24, stroke: { color: "$arc.border-strong", width: 2, style: "dotted" } })),
      ...PINGS.map(([x, y, fresh], i) => oval(`arc-live-visitors-ping-${i}`, x, y, fresh ? 10 : 6, fresh ? 10 : 6, fresh ? "$arc.accent" : "$arc.text-muted", fresh ? { shadow: { x: 0, y: 0, blur: 0, spread: 5, color: "$arc.accent-subtle" } } : {})),
    ],
  }),
  col("arc-live-visitors-pages", 6, ([["/precios", 0.9, "412"], ["/blog/arc-2", 0.6, "276"], ["/docs", 0.35, "158"]] as const).map(([p, w, n], i) => line(`arc-live-visitors-pg-${i}`, 8, [box(`arc-live-visitors-pg-${i}-bar`, 0, 0, Math.round(240 * w), 26, { layout: "horizontal", align: "center", padding: [0, 8], radius: 8, fill: "$arc.accent-subtle", children: [mono(`arc-live-visitors-pg-${i}-p`, p, { color: "$arc.foreground" })] }), spacer(`arc-live-visitors-pg-${i}-s`), mono(`arc-live-visitors-pg-${i}-n`, n, { color: "$arc.text-secondary" })], { width: "fill" })), { width: "fill" }),
  line("arc-live-visitors-event", 8, [t("arc-live-visitors-flag", "🇲🇽"), small("arc-live-visitors-ev-t", "Alguien de Monterrey pasó a Pro", { color: "$arc.foreground", width: "fill" }), small("arc-live-visitors-ev-time", "ahora")], { width: "fill", padding: [10, 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
], { name: "Arc/LiveVisitors", reusable: true, width: 360, padding: 18, ...CARD });

// Social Proof Toast: pila de avisos en abanico (pausada al pasar el ratón), el de delante con su cierre.
const proofToast = (id: string, l: string, c: string, who: string, what: string, when: string): JavNode =>
  line(id, 10, [monogram(`${id}-m`, l, c, 34), col(`${id}-copy`, 0, [small(`${id}-who`, who, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }), small(`${id}-what`, what)], { width: "fill" }), col(`${id}-meta`, 4, [icon(`${id}-x`, "x", 13), small(`${id}-when`, when)], { align: "end" })], { width: 320, padding: [10, 12], radius: 16, fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED });
const socialProofToast = stage("arc-social-proof-toast", "Arc/SocialProofToast", 380, 250, [
  at(proofToast("arc-social-proof-toast-3", "N", "#0B0B0B", "Nubo · empresa", "Compró 25 puestos", "hace 6 min"), 30, 20),
  at(proofToast("arc-social-proof-toast-2", "P", "#0DB879", "Pablo, Sevilla", "Empezó la prueba gratis", "hace 2 min"), 30, 92),
  at(proofToast("arc-social-proof-toast-1", "A", "#7747FF", "Ana, Bogotá", "Pasó a Pro anual · compra verificada", "ahora"), 30, 164),
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

export const ARC_SPECIAL_GROWTH = { upgradePrompt, referralCard, trialBanner, teamSwitcher, liveVisitors, socialProofToast };
