import type { JavNode } from "../model/types.ts";
import { SHADOW_LG, SHADOW_MD, t } from "./shadcnParts.ts";

/**
 * Overlays de shadcn/ui: Dialog, Alert Dialog, Sheet, Drawer, Popover, Tooltip, Hover Card, Dropdown Menu,
 * Context Menu, Command y Sonner. Se dibujan abiertos y sin la capa oscura de fondo (eso va en la pantalla).
 */

const icon = (id: string, name: string, size = 16, color = "$muted-foreground"): JavNode => ({ id, type: "icon", icon: name, width: size, height: size, color });

const button = (id: string, ref: string, label: string, extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "instance",
  ref,
  ...extra,
  overrides: { [`${ref}-label`]: { text: label } },
});

const header = (id: string, title: string, description: string, extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "frame",
  name: "Header",
  width: "fill",
  layout: "vertical",
  gap: 8,
  ...extra,
  children: [
    t(`${id}-title`, title, { fontSize: "$text.size.lg", fontWeight: "$text.weight.semibold", lineHeight: "$text.leading.none", width: "fill" }),
    t(`${id}-description`, description, { color: "$muted-foreground", width: "fill" }),
  ],
});

/** Cabecera con la X de cerrar a la derecha (Dialog, Sheet). */
const closableHeader = (id: string, title: string, description: string): JavNode => ({
  id,
  type: "frame",
  name: "Header",
  width: "fill",
  layout: "horizontal",
  align: "start",
  gap: 16,
  children: [header(`${id}-text`, title, description), icon(`${id}-close`, "x", 16, "$foreground")],
});

const footer = (id: string, children: JavNode[]): JavNode => ({ id, type: "frame", name: "Footer", width: "fill", layout: "horizontal", justify: "end", gap: 8, children });

const labeledInput = (id: string, label: string, value: string): JavNode => ({
  id,
  type: "frame",
  name: `Campo · ${label}`,
  width: "fill",
  layout: "vertical",
  gap: 8,
  children: [
    t(`${id}-label`, label, { fontWeight: "$text.weight.medium", lineHeight: "$text.leading.none" }),
    { id: `${id}-input`, type: "instance", ref: "sh-input", width: "fill", overrides: { "sh-input-value": { text: value, color: "$foreground" } } },
  ],
});

/** Superficie flotante de Popover, menús y Command (`bg-popover`, borde y `shadow-md`). */
const floating = (radius = "$radius.md"): Partial<JavNode> => ({ fill: "$popover", stroke: { color: "$border", width: 1 }, shadow: SHADOW_MD, radius });

const dialog: JavNode = {
  id: "sh-dialog",
  type: "frame",
  name: "shadcn/Dialog",
  reusable: true,
  width: 420,
  layout: "vertical",
  gap: 16,
  padding: 24,
  radius: "$radius.lg",
  fill: "$background",
  stroke: { color: "$border", width: 1 },
  shadow: SHADOW_LG,
  children: [
    closableHeader("sh-dialog-header", "Editar perfil", "Cambia los datos de tu perfil. Guarda cuando termines."),
    {
      id: "sh-dialog-content",
      type: "frame",
      name: "Content",
      width: "fill",
      layout: "vertical",
      gap: 16,
      children: [labeledInput("sh-dialog-name", "Nombre", "Jav Studio"), labeledInput("sh-dialog-user", "Usuario", "@jav")],
    },
    footer("sh-dialog-footer", [button("sh-dialog-cancel", "sh-button-outline", "Cancelar"), button("sh-dialog-save", "sh-button", "Guardar cambios")]),
  ],
};

const alertDialog: JavNode = {
  id: "sh-alert-dialog",
  type: "frame",
  name: "shadcn/AlertDialog",
  reusable: true,
  width: 420,
  layout: "vertical",
  gap: 16,
  padding: 24,
  radius: "$radius.lg",
  fill: "$background",
  stroke: { color: "$border", width: 1 },
  shadow: SHADOW_LG,
  children: [
    header("sh-alert-dialog-header", "¿Seguro que quieres continuar?", "Esta acción no se puede deshacer. Se borrará tu cuenta y sus datos de nuestros servidores."),
    footer("sh-alert-dialog-footer", [button("sh-alert-dialog-cancel", "sh-button-outline", "Cancelar"), button("sh-alert-dialog-action", "sh-button", "Continuar")]),
  ],
};

const sheet: JavNode = {
  id: "sh-sheet",
  type: "frame",
  name: "shadcn/Sheet",
  reusable: true,
  width: 320,
  height: 480,
  layout: "vertical",
  gap: 16,
  fill: "$background",
  stroke: { color: "$border", width: 1, sides: ["left"] },
  shadow: SHADOW_LG,
  children: [
    { id: "sh-sheet-top", type: "frame", name: "Top", width: "fill", layout: "vertical", padding: 16, children: [closableHeader("sh-sheet-header", "Editar perfil", "Cambia tus datos y guarda al terminar.")] },
    {
      id: "sh-sheet-content",
      type: "frame",
      name: "Content",
      width: "fill",
      height: "fill",
      layout: "vertical",
      gap: 24,
      padding: [0, 16],
      children: [labeledInput("sh-sheet-name", "Nombre", "Jav Studio"), labeledInput("sh-sheet-user", "Usuario", "@jav")],
    },
    {
      id: "sh-sheet-footer",
      type: "frame",
      name: "Footer",
      width: "fill",
      layout: "vertical",
      gap: 8,
      padding: 16,
      children: [button("sh-sheet-save", "sh-button", "Guardar cambios", { width: "fill" }), button("sh-sheet-close", "sh-button-outline", "Cerrar", { width: "fill" })],
    },
  ],
};

const drawer: JavNode = {
  id: "sh-drawer",
  type: "frame",
  name: "shadcn/Drawer",
  reusable: true,
  width: 440,
  layout: "vertical",
  align: "center",
  padding: [16, 0, 0, 0],
  radius: ["$radius.lg", "$radius.lg", 0, 0],
  fill: "$background",
  stroke: { color: "$border", width: 1, sides: ["top", "left", "right"] },
  children: [
    { id: "sh-drawer-handle", type: "frame", name: "Handle", width: 100, height: 8, radius: 999, fill: "$muted" },
    {
      id: "sh-drawer-header",
      type: "frame",
      name: "Header",
      width: "fill",
      layout: "vertical",
      align: "center",
      gap: 6,
      padding: 16,
      children: [
        t("sh-drawer-title", "Objetivo diario", { fontWeight: "$text.weight.semibold", lineHeight: "$text.leading.none" }),
        t("sh-drawer-description", "Define cuántas pantallas quieres diseñar hoy.", { color: "$muted-foreground" }),
      ],
    },
    {
      id: "sh-drawer-content",
      type: "frame",
      name: "Content",
      width: "fill",
      layout: "vertical",
      align: "center",
      padding: [8, 16],
      children: [
        t("sh-drawer-value", "12", { fontSize: 72, fontWeight: "$text.weight.bold", letterSpacing: -1.8, lineHeight: "$text.leading.none" }),
        t("sh-drawer-unit", "pantallas/día", { fontSize: "$text.size.xs", color: "$muted-foreground", textTransform: "uppercase" }),
      ],
    },
    {
      id: "sh-drawer-footer",
      type: "frame",
      name: "Footer",
      width: "fill",
      layout: "vertical",
      gap: 8,
      padding: 16,
      children: [button("sh-drawer-submit", "sh-button", "Guardar", { width: "fill" }), button("sh-drawer-cancel", "sh-button-outline", "Cancelar", { width: "fill" })],
    },
  ],
};

const popoverRow = (id: string, label: string, value: string): JavNode => ({
  id,
  type: "frame",
  name: `Fila · ${label}`,
  width: "fill",
  layout: "horizontal",
  align: "center",
  gap: 16,
  children: [
    t(`${id}-label`, label, { fontWeight: "$text.weight.medium", width: 72 }),
    { id: `${id}-input`, type: "instance", ref: "sh-input", width: "fill", height: 32, overrides: { "sh-input-value": { text: value, color: "$foreground" } } },
  ],
});

const popover: JavNode = {
  id: "sh-popover",
  type: "frame",
  name: "shadcn/Popover",
  reusable: true,
  width: 288,
  layout: "vertical",
  gap: 16,
  padding: 16,
  ...floating(),
  children: [
    {
      id: "sh-popover-head",
      type: "frame",
      width: "fill",
      layout: "vertical",
      gap: 8,
      children: [
        t("sh-popover-title", "Dimensiones", { fontWeight: "$text.weight.medium", lineHeight: "$text.leading.none", color: "$popover-foreground" }),
        t("sh-popover-description", "Ajusta el tamaño de la capa.", { color: "$muted-foreground" }),
      ],
    },
    popoverRow("sh-popover-width", "Ancho", "100%"),
    popoverRow("sh-popover-height", "Alto", "25px"),
  ],
};

const tooltip: JavNode = {
  id: "sh-tooltip",
  type: "frame",
  name: "shadcn/Tooltip",
  reusable: true,
  layout: "horizontal",
  align: "center",
  padding: [6, 12],
  radius: "$radius.md",
  fill: "$primary",
  children: [t("sh-tooltip-label", "Añadir a la librería", { fontSize: "$text.size.xs", lineHeight: 1.33, color: "$primary-foreground" })],
};

const hoverCard: JavNode = {
  id: "sh-hover-card",
  type: "frame",
  name: "shadcn/HoverCard",
  reusable: true,
  width: 320,
  layout: "horizontal",
  align: "start",
  gap: 16,
  padding: 16,
  ...floating(),
  children: [
    { id: "sh-hover-card-avatar", type: "instance", ref: "sh-avatar", width: 40, height: 40 },
    {
      id: "sh-hover-card-body",
      type: "frame",
      width: "fill",
      layout: "vertical",
      gap: 4,
      children: [
        t("sh-hover-card-handle", "@jav", { fontWeight: "$text.weight.semibold", color: "$popover-foreground" }),
        t("sh-hover-card-bio", "Canvas de diseño local donde personas y agentes diseñan juntos.", { width: "fill", color: "$popover-foreground" }),
        {
          id: "sh-hover-card-meta",
          type: "frame",
          layout: "horizontal",
          align: "center",
          gap: 8,
          padding: [4, 0, 0, 0],
          children: [icon("sh-hover-card-meta-icon", "calendar-days", 16), t("sh-hover-card-meta-text", "Se unió en octubre de 2026", { fontSize: "$text.size.xs", color: "$muted-foreground" })],
        },
      ],
    },
  ],
};

interface MenuItem {
  key: string;
  label: string;
  icon?: string;
  shortcut?: string;
  /** Resaltado (hover o foco de teclado): `bg-accent`. */
  active?: boolean;
  destructive?: boolean;
  checked?: boolean;
  submenu?: boolean;
}

type MenuEntry = MenuItem | "separator" | { heading: string };

function menuItem(prefix: string, item: MenuItem): JavNode {
  const color = item.destructive ? "$destructive" : item.active ? "$accent-foreground" : "$popover-foreground";
  const lead: JavNode[] = [];
  if (item.checked !== undefined) {
    lead.push({ id: `${prefix}-${item.key}-mark`, type: "frame", name: "Indicador", width: 16, height: 16, layout: "horizontal", align: "center", justify: "center", children: item.checked ? [icon(`${prefix}-${item.key}-check`, "check", 16, color)] : [] });
  } else if (item.icon) {
    lead.push(icon(`${prefix}-${item.key}-icon`, item.icon, 16, item.destructive ? "$destructive" : "$muted-foreground"));
  }
  const tail: JavNode[] = [];
  if (item.shortcut) tail.push(t(`${prefix}-${item.key}-shortcut`, item.shortcut, { fontSize: "$text.size.xs", color: "$muted-foreground", letterSpacing: 1.2 }));
  if (item.submenu) tail.push(icon(`${prefix}-${item.key}-chevron`, "chevron-right", 16));
  return {
    id: `${prefix}-${item.key}`,
    type: "frame",
    name: item.label,
    width: "fill",
    layout: "horizontal",
    align: "center",
    gap: 8,
    padding: [6, 8],
    radius: "$radius.sm",
    ...(item.active ? { fill: "$accent" } : {}),
    children: [...lead, t(`${prefix}-${item.key}-label`, item.label, { color, width: "fill" }), ...tail],
  };
}

function menuEntries(prefix: string, entries: MenuEntry[]): JavNode[] {
  return entries.map((e, i) => {
    if (e === "separator") {
      // Sin márgenes negativos: la línea queda 4px más corta por lado que el `-mx-1` de shadcn.
      return { id: `${prefix}-sep-${i}`, type: "frame", name: "Separator", width: "fill", layout: "vertical", padding: [4, 0], children: [{ id: `${prefix}-sep-${i}-line`, type: "frame", width: "fill", height: 1, fill: "$border" }] };
    }
    if ("heading" in e) {
      return { id: `${prefix}-heading-${i}`, type: "frame", name: "Label", width: "fill", layout: "horizontal", padding: [6, 8], children: [t(`${prefix}-heading-${i}-text`, e.heading, { fontWeight: "$text.weight.medium", color: "$popover-foreground" })] };
    }
    return menuItem(prefix, e);
  });
}

const menu = (id: string, name: string, width: number, entries: MenuEntry[]): JavNode => ({
  id,
  type: "frame",
  name,
  reusable: true,
  width,
  layout: "vertical",
  padding: 4,
  ...floating(),
  children: menuEntries(id, entries),
});

const dropdownMenu = menu("sh-dropdown-menu", "shadcn/DropdownMenu", 224, [
  { heading: "Mi cuenta" },
  "separator",
  { key: "profile", label: "Perfil", icon: "user", shortcut: "⇧⌘P", active: true },
  { key: "billing", label: "Facturación", icon: "credit-card", shortcut: "⌘B" },
  { key: "settings", label: "Ajustes", icon: "settings", shortcut: "⌘S" },
  { key: "shortcuts", label: "Atajos", icon: "keyboard", submenu: true },
  "separator",
  { key: "logout", label: "Cerrar sesión", icon: "log-out", shortcut: "⇧⌘Q", destructive: true },
]);

const contextMenu = menu("sh-context-menu", "shadcn/ContextMenu", 256, [
  { key: "back", label: "Atrás", shortcut: "⌘[" },
  { key: "reload", label: "Recargar", shortcut: "⌘R", active: true },
  { key: "more", label: "Más herramientas", submenu: true },
  "separator",
  { key: "bookmarks", label: "Mostrar marcadores", checked: true },
  { key: "urls", label: "Mostrar URL completas", checked: false },
  "separator",
  { heading: "Personas" },
  { key: "jav", label: "Jav", checked: true },
  { key: "codex", label: "Codex", checked: false },
]);

const command: JavNode = {
  id: "sh-command",
  type: "frame",
  name: "shadcn/Command",
  reusable: true,
  width: 440,
  layout: "vertical",
  clip: true,
  ...floating("$radius.lg"),
  children: [
    {
      id: "sh-command-search",
      type: "frame",
      name: "Input",
      width: "fill",
      height: 40,
      layout: "horizontal",
      align: "center",
      gap: 8,
      padding: [0, 12],
      stroke: { color: "$border", width: 1, sides: ["bottom"] },
      children: [icon("sh-command-search-icon", "search", 16), t("sh-command-search-text", "Escribe un comando o busca…", { color: "$muted-foreground", width: "fill" })],
    },
    {
      id: "sh-command-list",
      type: "frame",
      name: "List",
      width: "fill",
      layout: "vertical",
      padding: 4,
      children: menuEntries("sh-command", [
        { heading: "Sugerencias" },
        { key: "calendar", label: "Calendario", icon: "calendar", active: true },
        { key: "emoji", label: "Buscar emoji", icon: "smile" },
        { key: "calculator", label: "Calculadora", icon: "calculator" },
        "separator",
        { heading: "Ajustes" },
        { key: "profile", label: "Perfil", icon: "user", shortcut: "⌘P" },
        { key: "settings", label: "Ajustes", icon: "settings", shortcut: "⌘S" },
      ]),
    },
  ],
};

const toast: JavNode = {
  id: "sh-toast",
  type: "frame",
  name: "shadcn/Sonner",
  reusable: true,
  width: 356,
  layout: "horizontal",
  align: "center",
  gap: 12,
  padding: 16,
  radius: "$radius.lg",
  fill: "$popover",
  stroke: { color: "$border", width: 1 },
  shadow: SHADOW_LG,
  children: [
    {
      id: "sh-toast-body",
      type: "frame",
      width: "fill",
      layout: "vertical",
      gap: 2,
      children: [
        t("sh-toast-title", "Evento creado", { fontSize: 13, fontWeight: "$text.weight.medium", color: "$popover-foreground" }),
        t("sh-toast-description", "Domingo, 3 de diciembre a las 9:00", { fontSize: 13, color: "$muted-foreground", width: "fill" }),
      ],
    },
    {
      id: "sh-toast-action",
      type: "frame",
      name: "Acción",
      height: 24,
      layout: "horizontal",
      align: "center",
      padding: [0, 8],
      radius: 4,
      fill: "$primary",
      children: [t("sh-toast-action-label", "Deshacer", { fontSize: "$text.size.xs", fontWeight: "$text.weight.medium", color: "$primary-foreground" })],
    },
  ],
};

/** Componentes de overlays, en el orden en que aparecen en el kit. */
export const SHADCN_OVERLAYS = { dialog, alertDialog, sheet, drawer, popover, tooltip, hoverCard, dropdownMenu, contextMenu, command, toast };
