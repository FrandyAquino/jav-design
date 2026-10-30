import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_RAISED, SHADOW_RESTING, small, t } from "../parts.ts";

/**
 * Bloques de app de Arc (composiciones con instancias del kit): Sign In, Workspace Sidebar y Page Header.
 * Siguen la descripción y el lenguaje visual de cada bloque de uiarc.dev, en estado de reposo.
 */

export type Overrides = Record<string, Record<string, unknown>>;

/** Instancia de un componente del kit, con overrides opcionales. */
export const use = (id: string, ref: string, overrides?: Overrides, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "instance", ref, ...extra, ...(overrides ? { overrides } : {}) });

/** Botón del kit con otro texto. */
export const button = (id: string, ref: string, text: string, extra: Partial<JavNode> = {}): JavNode => use(id, ref, { [`${ref}-label`]: { text } }, extra);

export const heading = (id: string, text: string, size = "$arc.text.size.xl"): JavNode =>
  t(id, text, { fontFamily: "$arc.font.display", fontSize: size, fontWeight: "$arc.text.weight.medium", letterSpacing: -0.66, lineHeight: "$arc.text.leading.display" });

/** Marca de producto: cuadrado redondeado con la inicial sobre el acento. */
export const mark = (id: string, letter: string, size = 28): JavNode => ({
  id,
  type: "frame",
  name: "Marca",
  width: size,
  height: size,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: Math.round(size * 0.32),
  fill: "$arc.accent",
  children: [medium(`${id}-letter`, letter, { color: "$arc.accent-foreground", fontSize: Math.round(size * 0.5), letterSpacing: 0, lineHeight: 1 })],
});

const signIn = col(
  "arc-block-sign-in",
  "$arc.space.6",
  [
    col("arc-block-sign-in-head", "$arc.space.3", [mark("arc-block-sign-in-mark", "A", 40), heading("arc-block-sign-in-title", "Entra en Arc"), t("arc-block-sign-in-description", "Te mandamos un código de seis cifras a tu correo.", { color: "$arc.text-secondary", width: "fill" })], { width: "fill" }),
    col("arc-block-sign-in-form", "$arc.space.3", [
      use("arc-block-sign-in-email", "arc-input", { "arc-input-label": { text: "Correo" }, "arc-input-value": { text: "nombre@empresa.com", color: "$arc.text-muted" }, "arc-input-hint": { visible: false } }, { width: "fill" }),
      button("arc-block-sign-in-continue", "arc-button", "Continuar", { width: "fill" }),
    ], { width: "fill" }),
    line("arc-block-sign-in-divider", "$arc.space.3", [
      { id: "arc-block-sign-in-divider-l", type: "frame", name: "Línea", width: "fill", height: 1, fill: "$arc.border" },
      small("arc-block-sign-in-divider-text", "o"),
      { id: "arc-block-sign-in-divider-r", type: "frame", name: "Línea", width: "fill", height: 1, fill: "$arc.border" },
    ], { width: "fill" }),
    button("arc-block-sign-in-passkey", "arc-button-secondary", "Usar una passkey", { width: "fill" }),
    t("arc-block-sign-in-footer", "¿Aún no tienes cuenta? Regístrate", { color: "$arc.text-muted", width: "fill", textAlign: "center" }),
  ],
  { name: "Arc/Block/SignIn", reusable: true, width: 400, padding: "$arc.space.8", radius: "$arc.radius.surface", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED },
);

const navItem = (id: string, glyph: string, text: string, active = false, count?: string): JavNode =>
  line(id, "$arc.space.3", [icon(`${id}-icon`, glyph, 16, active ? "$arc.foreground" : "$arc.text-secondary"), t(`${id}-label`, text, { color: active ? "$arc.foreground" : "$arc.text-secondary", width: "fill", ...(active ? { fontWeight: "$arc.text.weight.medium" } : {}) }), ...(count ? [small(`${id}-count`, count)] : [])], {
    name: text,
    width: "fill",
    height: 36,
    padding: [0, 10],
    radius: 12,
    ...(active ? { fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING } : {}),
  });

const favorite = (id: string, color: string, text: string): JavNode =>
  line(id, "$arc.space.3", [{ id: `${id}-dot`, type: "ellipse", name: "Color", width: 8, height: 8, fill: color }, t(`${id}-label`, text, { color: "$arc.text-secondary", width: "fill" })], { name: text, width: "fill", height: 32, padding: [0, 14] });

const workspaceSidebar = col(
  "arc-block-sidebar",
  "$arc.space.4",
  [
    line("arc-block-sidebar-switcher", 10, [mark("arc-block-sidebar-mark", "A"), col("arc-block-sidebar-workspace", 0, [medium("arc-block-sidebar-workspace-name", "Atlas"), small("arc-block-sidebar-workspace-plan", "Plan Pro · 6 miembros")], { width: "fill" }), icon("arc-block-sidebar-switch", "chevrons-up-down", 16)], { width: "fill", padding: [6, 6] }),
    line("arc-block-sidebar-search", "$arc.space.2", [icon("arc-block-sidebar-search-icon", "search"), t("arc-block-sidebar-search-text", "Buscar", { color: "$arc.text-muted", width: "fill" }), small("arc-block-sidebar-search-kbd", "⌘K")], { width: "fill", height: 36, padding: [0, 10], radius: 12, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
    col("arc-block-sidebar-nav", 2, [
      navItem("arc-block-sidebar-home", "house", "Inicio", true),
      navItem("arc-block-sidebar-inbox", "inbox", "Bandeja", false, "4"),
      navItem("arc-block-sidebar-projects", "folder", "Proyectos"),
      navItem("arc-block-sidebar-reports", "chart-column", "Informes"),
      navItem("arc-block-sidebar-team", "users", "Equipo"),
    ], { width: "fill" }),
    col("arc-block-sidebar-favorites", 2, [
      small("arc-block-sidebar-favorites-title", "Favoritos", { fontWeight: "$arc.text.weight.medium" }),
      favorite("arc-block-sidebar-fav-1", "$arc.accent", "Rediseño web"),
      favorite("arc-block-sidebar-fav-2", "$arc.success", "App móvil"),
      favorite("arc-block-sidebar-fav-3", "$arc.warning", "Lanzamiento Q4"),
    ], { width: "fill", height: "fill" }),
    line("arc-block-sidebar-footer", "$arc.space.2", [use("arc-block-sidebar-user", "arc-user-menu-trigger"), { id: "arc-block-sidebar-spacer", type: "frame", name: "Hueco", width: "fill", height: 1 }, icon("arc-block-sidebar-settings", "settings", 16, "$arc.text-secondary")], { width: "fill" }),
  ],
  { name: "Arc/Block/WorkspaceSidebar", reusable: true, width: 264, height: 720, padding: "$arc.space.3", fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1, sides: ["right"] } },
);

const headerTab = (id: string, text: string, active = false, count?: string): JavNode =>
  line(id, 6, [t(`${id}-label`, text, { color: active ? "$arc.foreground" : "$arc.text-secondary", ...(active ? { fontWeight: "$arc.text.weight.medium" } : {}) }), ...(count ? [{ id: `${id}-count`, type: "frame" as const, name: "Contador", height: 20, layout: "horizontal" as const, align: "center" as const, padding: [0, 6] as [number, number], radius: 999, fill: "$arc.surface-muted", children: [small(`${id}-count-text`, count, { fontWeight: "$arc.text.weight.medium", color: "$arc.text-secondary" })] }] : [])], {
    name: text,
    height: 44,
    ...(active ? { stroke: { color: "$arc.foreground", width: 2, sides: ["bottom"] } } : {}),
  });

const pageHeader = col(
  "arc-block-page-header",
  "$arc.space.4",
  [
    use("arc-block-page-header-crumbs", "arc-breadcrumb"),
    line("arc-block-page-header-row", "$arc.space.4", [
      line("arc-block-page-header-title-row", "$arc.space.3", [heading("arc-block-page-header-title", "Atlas", "$arc.text.size.2xl"), use("arc-block-page-header-status", "arc-badge-success", { "arc-badge-success-label": { text: "En producción" } })], { width: "fill" }),
      button("arc-block-page-header-share", "arc-button-secondary", "Compartir"),
      button("arc-block-page-header-deploy", "arc-button", "Desplegar"),
    ], { width: "fill" }),
    line("arc-block-page-header-tabs", "$arc.space.6", [headerTab("arc-block-page-header-tab-overview", "Resumen", true), headerTab("arc-block-page-header-tab-deploys", "Despliegues", false, "12"), headerTab("arc-block-page-header-tab-logs", "Registros"), headerTab("arc-block-page-header-tab-settings", "Ajustes")], { width: "fill", align: "end", stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
  ],
  { name: "Arc/Block/PageHeader", reusable: true, width: 960, padding: ["$arc.space.6", "$arc.space.8", 0, "$arc.space.8"], fill: "$arc.background" },
);

export const ARC_SHELL_BLOCKS = { signIn, workspaceSidebar, pageHeader };
