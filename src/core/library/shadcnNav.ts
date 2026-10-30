import type { JavNode } from "../model/types.ts";
import { SHADOW_MD, SHADOW_XS, t } from "./shadcnParts.ts";

/**
 * Navegación de shadcn/ui: Breadcrumb, Pagination, Navigation Menu (abierto), Menubar (con un menú abierto)
 * y Sidebar (barra lateral completa de una app).
 */

const icon = (id: string, name: string, size = 16, color = "$muted-foreground", extra: Partial<JavNode> = {}): JavNode => ({ id, type: "icon", icon: name, width: size, height: size, color, ...extra });

// ── Breadcrumb ───────────────────────────────────────────────────────────────

const crumbSep = (id: string): JavNode => icon(id, "chevron-right", 14);

const breadcrumb: JavNode = {
  id: "sh-breadcrumb",
  type: "frame",
  name: "shadcn/Breadcrumb",
  reusable: true,
  layout: "horizontal",
  align: "center",
  gap: 10,
  children: [
    t("sh-breadcrumb-home", "Inicio", { color: "$muted-foreground" }),
    crumbSep("sh-breadcrumb-sep-1"),
    {
      id: "sh-breadcrumb-ellipsis",
      type: "frame",
      name: "Ellipsis",
      width: 36,
      height: 36,
      layout: "horizontal",
      align: "center",
      justify: "center",
      children: [icon("sh-breadcrumb-ellipsis-icon", "ellipsis", 16, "$foreground")],
    },
    crumbSep("sh-breadcrumb-sep-2"),
    t("sh-breadcrumb-components", "Componentes", { color: "$muted-foreground" }),
    crumbSep("sh-breadcrumb-sep-3"),
    t("sh-breadcrumb-page", "Breadcrumb", { color: "$foreground" }),
  ],
};

// ── Pagination ───────────────────────────────────────────────────────────────

const pageLink = (id: string, label: string, active = false): JavNode => ({
  id,
  type: "frame",
  name: active ? `Página ${label} · activa` : `Página ${label}`,
  width: 36,
  height: 36,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: "$radius.md",
  ...(active ? { fill: "$background", stroke: { color: "$border", width: 1 }, shadow: SHADOW_XS } : {}),
  children: [t(`${id}-label`, label, { fontWeight: "$text.weight.medium" })],
});

const pageStep = (id: string, label: string, chevron: string, iconFirst: boolean): JavNode => {
  const glyph = icon(`${id}-icon`, chevron, 16, "$foreground");
  const text = t(`${id}-label`, label, { fontWeight: "$text.weight.medium" });
  return {
    id,
    type: "frame",
    name: label,
    height: 36,
    layout: "horizontal",
    align: "center",
    gap: 4,
    padding: iconFirst ? [8, 16, 8, 10] : [8, 10, 8, 16],
    radius: "$radius.md",
    children: iconFirst ? [glyph, text] : [text, glyph],
  };
};

const pagination: JavNode = {
  id: "sh-pagination",
  type: "frame",
  name: "shadcn/Pagination",
  reusable: true,
  layout: "horizontal",
  align: "center",
  gap: 4,
  children: [
    pageStep("sh-pagination-prev", "Anterior", "chevron-left", true),
    pageLink("sh-pagination-1", "1"),
    pageLink("sh-pagination-2", "2", true),
    pageLink("sh-pagination-3", "3"),
    {
      id: "sh-pagination-ellipsis",
      type: "frame",
      name: "Ellipsis",
      width: 36,
      height: 36,
      layout: "horizontal",
      align: "center",
      justify: "center",
      children: [icon("sh-pagination-ellipsis-icon", "ellipsis", 16, "$foreground")],
    },
    pageStep("sh-pagination-next", "Siguiente", "chevron-right", false),
  ],
};

// ── Navigation Menu ──────────────────────────────────────────────────────────

const navTrigger = (id: string, label: string, open: boolean, chevron = true): JavNode => ({
  id,
  type: "frame",
  name: label,
  height: 36,
  layout: "horizontal",
  align: "center",
  gap: 4,
  padding: [8, 16],
  radius: "$radius.md",
  ...(open ? { fill: "$accent" } : {}),
  children: [
    t(`${id}-label`, label, { fontWeight: "$text.weight.medium", color: open ? "$accent-foreground" : "$foreground" }),
    ...(chevron ? [icon(`${id}-chevron`, open ? "chevron-up" : "chevron-down", 12, "$foreground")] : []),
  ],
});

const navLink = (id: string, title: string, description: string): JavNode => ({
  id,
  type: "frame",
  name: title,
  width: "fill",
  layout: "vertical",
  gap: 4,
  padding: 8,
  radius: "$radius.sm",
  children: [
    t(`${id}-title`, title, { fontWeight: "$text.weight.medium", lineHeight: "$text.leading.none" }),
    t(`${id}-description`, description, { color: "$muted-foreground", lineHeight: "$text.leading.snug", width: "fill", maxLines: 2 }),
  ],
});

const navigationMenu: JavNode = {
  id: "sh-navigation-menu",
  type: "frame",
  name: "shadcn/NavigationMenu",
  reusable: true,
  layout: "vertical",
  gap: 6,
  children: [
    {
      id: "sh-navigation-menu-list",
      type: "frame",
      name: "List",
      layout: "horizontal",
      align: "center",
      gap: 4,
      children: [
        navTrigger("sh-navigation-menu-start", "Primeros pasos", true),
        navTrigger("sh-navigation-menu-components", "Componentes", false),
        navTrigger("sh-navigation-menu-docs", "Documentación", false, false),
      ],
    },
    {
      id: "sh-navigation-menu-viewport",
      type: "frame",
      name: "Viewport",
      width: 500,
      layout: "horizontal",
      gap: 8,
      padding: 8,
      radius: "$radius.md",
      fill: "$popover",
      stroke: { color: "$border", width: 1 },
      shadow: SHADOW_MD,
      children: [
        {
          id: "sh-navigation-menu-hero",
          type: "frame",
          name: "Destacado",
          width: 200,
          height: "fill",
          layout: "vertical",
          justify: "end",
          gap: 8,
          padding: 24,
          radius: "$radius.md",
          fill: "$muted",
          children: [
            t("sh-navigation-menu-hero-title", "shadcn/ui", { fontSize: "$text.size.lg", fontWeight: "$text.weight.medium", lineHeight: 1.56 }),
            t("sh-navigation-menu-hero-description", "Componentes bonitos hechos con Radix UI y Tailwind CSS.", { color: "$muted-foreground", lineHeight: "$text.leading.tight", width: "fill" }),
          ],
        },
        {
          id: "sh-navigation-menu-links",
          type: "frame",
          name: "Enlaces",
          width: "fill",
          layout: "vertical",
          gap: 8,
          children: [
            navLink("sh-navigation-menu-intro", "Introducción", "Componentes reutilizables que puedes copiar y pegar en tus apps."),
            navLink("sh-navigation-menu-install", "Instalación", "Cómo instalar las dependencias y estructurar tu app."),
            navLink("sh-navigation-menu-type", "Tipografía", "Estilos para títulos, párrafos, listas y más."),
          ],
        },
      ],
    },
  ],
};

// ── Menubar ──────────────────────────────────────────────────────────────────

const barTrigger = (id: string, label: string, open = false): JavNode => ({
  id,
  type: "frame",
  name: label,
  height: "fill",
  layout: "horizontal",
  align: "center",
  padding: [4, 8],
  radius: "$radius.sm",
  ...(open ? { fill: "$accent" } : {}),
  children: [t(`${id}-label`, label, { fontWeight: "$text.weight.medium", color: open ? "$accent-foreground" : "$foreground" })],
});

const barItem = (id: string, label: string, opts: { shortcut?: string; submenu?: boolean; disabled?: boolean; active?: boolean } = {}): JavNode => ({
  id,
  type: "frame",
  name: label,
  width: "fill",
  layout: "horizontal",
  align: "center",
  gap: 8,
  padding: [6, 8],
  radius: "$radius.sm",
  ...(opts.active ? { fill: "$accent" } : {}),
  ...(opts.disabled ? { opacity: 0.5 } : {}),
  children: [
    t(`${id}-label`, label, { color: opts.active ? "$accent-foreground" : "$popover-foreground", width: "fill" }),
    ...(opts.shortcut ? [t(`${id}-shortcut`, opts.shortcut, { fontSize: "$text.size.xs", color: "$muted-foreground", letterSpacing: 1.2 })] : []),
    ...(opts.submenu ? [icon(`${id}-chevron`, "chevron-right", 16)] : []),
  ],
});

const barSep = (id: string): JavNode => ({ id, type: "frame", name: "Separator", width: "fill", layout: "vertical", padding: [4, 0], children: [{ id: `${id}-line`, type: "frame", width: "fill", height: 1, fill: "$border" }] });

const menubar: JavNode = {
  id: "sh-menubar",
  type: "frame",
  name: "shadcn/Menubar",
  reusable: true,
  layout: "vertical",
  gap: 8,
  children: [
    {
      id: "sh-menubar-bar",
      type: "frame",
      name: "Barra",
      height: 36,
      layout: "horizontal",
      align: "center",
      gap: 4,
      padding: 4,
      radius: "$radius.md",
      fill: "$background",
      stroke: { color: "$border", width: 1 },
      shadow: SHADOW_XS,
      children: [
        barTrigger("sh-menubar-file", "Archivo", true),
        barTrigger("sh-menubar-edit", "Editar"),
        barTrigger("sh-menubar-view", "Ver"),
        barTrigger("sh-menubar-profiles", "Perfiles"),
      ],
    },
    {
      id: "sh-menubar-menu",
      type: "frame",
      name: "Menú · Archivo",
      width: 224,
      layout: "vertical",
      padding: 4,
      radius: "$radius.md",
      fill: "$popover",
      stroke: { color: "$border", width: 1 },
      shadow: SHADOW_MD,
      children: [
        barItem("sh-menubar-new-tab", "Nueva pestaña", { shortcut: "⌘T", active: true }),
        barItem("sh-menubar-new-window", "Nueva ventana", { shortcut: "⌘N" }),
        barItem("sh-menubar-incognito", "Ventana privada", { disabled: true }),
        barSep("sh-menubar-sep-1"),
        barItem("sh-menubar-share", "Compartir", { submenu: true }),
        barSep("sh-menubar-sep-2"),
        barItem("sh-menubar-print", "Imprimir…", { shortcut: "⌘P" }),
      ],
    },
  ],
};

// ── Sidebar ──────────────────────────────────────────────────────────────────

const sideItem = (id: string, label: string, glyph: string, active = false): JavNode => ({
  id,
  type: "frame",
  name: label,
  width: "fill",
  height: 32,
  layout: "horizontal",
  align: "center",
  gap: 8,
  padding: 8,
  radius: "$radius.md",
  ...(active ? { fill: "$accent" } : {}),
  children: [
    icon(`${id}-icon`, glyph, 16, active ? "$accent-foreground" : "$foreground"),
    t(`${id}-label`, label, { color: active ? "$accent-foreground" : "$foreground", width: "fill", maxLines: 1, ...(active ? { fontWeight: "$text.weight.medium" } : {}) }),
  ],
});

const sideGroup = (id: string, label: string, items: JavNode[]): JavNode => ({
  id,
  type: "frame",
  name: `Grupo · ${label}`,
  width: "fill",
  layout: "vertical",
  gap: 4,
  padding: 8,
  children: [
    {
      id: `${id}-label`,
      type: "frame",
      name: "Label",
      width: "fill",
      height: 32,
      layout: "horizontal",
      align: "center",
      padding: [0, 8],
      children: [t(`${id}-label-text`, label, { fontSize: "$text.size.xs", fontWeight: "$text.weight.medium", color: "$muted-foreground" })],
    },
    ...items,
  ],
});

/** Botón grande de la cabecera y el pie (`SidebarMenuButton size="lg"`). */
const sideLarge = (id: string, name: string, media: JavNode, title: string, subtitle: string): JavNode => ({
  id,
  type: "frame",
  name,
  width: "fill",
  height: 48,
  layout: "horizontal",
  align: "center",
  gap: 8,
  padding: 8,
  radius: "$radius.md",
  children: [
    media,
    {
      id: `${id}-text`,
      type: "frame",
      width: "fill",
      layout: "vertical",
      children: [
        t(`${id}-title`, title, { fontWeight: "$text.weight.medium", lineHeight: "$text.leading.tight", width: "fill", maxLines: 1 }),
        t(`${id}-subtitle`, subtitle, { fontSize: "$text.size.xs", lineHeight: "$text.leading.tight", color: "$muted-foreground", width: "fill", maxLines: 1 }),
      ],
    },
    icon(`${id}-chevrons`, "chevrons-up-down", 16, "$foreground"),
  ],
});

const sidebar: JavNode = {
  id: "sh-sidebar",
  type: "frame",
  name: "shadcn/Sidebar",
  reusable: true,
  width: 256,
  height: 720,
  layout: "vertical",
  fill: "$card",
  stroke: { color: "$border", width: 1, sides: ["right"] },
  clip: true,
  children: [
    {
      id: "sh-sidebar-header",
      type: "frame",
      name: "SidebarHeader",
      width: "fill",
      layout: "vertical",
      padding: 8,
      children: [
        sideLarge(
          "sh-sidebar-team",
          "Equipo",
          {
            id: "sh-sidebar-team-logo",
            type: "frame",
            name: "Logo",
            width: 32,
            height: 32,
            layout: "horizontal",
            align: "center",
            justify: "center",
            radius: "$radius.lg",
            fill: "$primary",
            children: [icon("sh-sidebar-team-logo-icon", "gallery-vertical-end", 16, "$primary-foreground")],
          },
          "Jav Studio",
          "Empresa",
        ),
      ],
    },
    {
      id: "sh-sidebar-content",
      type: "frame",
      name: "SidebarContent",
      width: "fill",
      height: "fill",
      layout: "vertical",
      children: [
        sideGroup("sh-sidebar-platform", "Plataforma", [
          sideItem("sh-sidebar-dashboard", "Panel", "layout-dashboard", true),
          sideItem("sh-sidebar-projects", "Proyectos", "folder"),
          sideItem("sh-sidebar-agents", "Agentes", "bot"),
          sideItem("sh-sidebar-docs", "Documentación", "book-open"),
          sideItem("sh-sidebar-settings", "Ajustes", "settings-2"),
        ]),
        sideGroup("sh-sidebar-work", "Proyectos", [
          sideItem("sh-sidebar-web", "Diseño web", "frame"),
          sideItem("sh-sidebar-sales", "Ventas y marketing", "chart-pie"),
          sideItem("sh-sidebar-travel", "Viajes", "map"),
          {
            id: "sh-sidebar-more",
            type: "frame",
            name: "Más",
            width: "fill",
            height: 32,
            layout: "horizontal",
            align: "center",
            gap: 8,
            padding: 8,
            radius: "$radius.md",
            children: [icon("sh-sidebar-more-icon", "ellipsis", 16), t("sh-sidebar-more-label", "Más", { color: "$muted-foreground" })],
          },
        ]),
      ],
    },
    {
      id: "sh-sidebar-footer",
      type: "frame",
      name: "SidebarFooter",
      width: "fill",
      layout: "vertical",
      padding: 8,
      children: [
        sideLarge(
          "sh-sidebar-user",
          "Usuario",
          { id: "sh-sidebar-user-avatar", type: "instance", ref: "sh-avatar", radius: "$radius.lg", overrides: { "sh-avatar-initials": { text: "FA" } } },
          "Frandy Aquino",
          "frandy@jav.studio",
        ),
      ],
    },
  ],
};

/** Componentes de navegación, en el orden en que aparecen en el kit. */
export const SHADCN_NAV = { breadcrumb, pagination, navigationMenu, menubar, sidebar };
