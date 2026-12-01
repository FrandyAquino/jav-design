import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "../parts.ts";
import { box, card, floating, gradient, iconBtn, initials, mono, option, picture, root, secondary } from "./kit.ts";

/**
 * Edición, archivos y superficies de Arc: Rich Text Editor, Signature Pad, File Dropzone, Avatar Upload (Pro),
 * Mega Menu Morph (Pro, abierto), Scroll Area, Resizable Panels, Expandable Text, Toast Stack,
 * Undo Toast (Pro) y Presence Stack (Pro).
 */

const tool = (id: string, glyph: string, on = false): JavNode => iconBtn(id, glyph, 30, on ? "$arc.foreground" : "$arc.text-secondary", { radius: 10, ...(on ? { fill: "$arc.surface-muted" } : {}) });
const vrule = (id: string): JavNode => box(id, "Divisor", 1, 18, { fill: "$arc.border" });

const richTextEditor = col(
  "arc-rich-text-editor",
  0,
  [
    line("arc-rich-text-editor-toolbar", 2, [
      tool("arc-rich-text-editor-bold", "bold", true),
      tool("arc-rich-text-editor-italic", "italic"),
      tool("arc-rich-text-editor-underline", "underline"),
      tool("arc-rich-text-editor-strike", "strikethrough"),
      vrule("arc-rich-text-editor-v1"),
      tool("arc-rich-text-editor-h2", "heading-2"),
      tool("arc-rich-text-editor-list", "list"),
      tool("arc-rich-text-editor-quote", "text-quote"),
      tool("arc-rich-text-editor-link", "link"),
      tool("arc-rich-text-editor-code", "code"),
    ], { width: "fill", padding: 6, stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
    col("arc-rich-text-editor-body", "$arc.space.2", [
      t("arc-rich-text-editor-h", "Notas de la reunión", { fontSize: "$arc.text.size.lg", fontWeight: "$arc.text.weight.medium" }),
      t("arc-rich-text-editor-p", "Lanzamos la beta el 12 de noviembre. Marta prepara la nota de prensa y el equipo de soporte revisa las respuestas guardadas.", { width: "fill", color: "$arc.text-secondary" }),
      line("arc-rich-text-editor-slash", 0, [secondary("arc-rich-text-editor-slash-t", "/li"), box("arc-rich-text-editor-caret", "Cursor", 1.5, 18, { fill: "$arc.accent" })]),
      col("arc-rich-text-editor-menu", 2, [
        option("arc-rich-text-editor-m1", "Lista con viñetas", { glyph: "list", active: true, meta: "-" }),
        option("arc-rich-text-editor-m2", "Lista numerada", { glyph: "list-ordered", meta: "1." }),
        option("arc-rich-text-editor-m3", "Lista de tareas", { glyph: "list-checks", meta: "[ ]" }),
      ], { width: 240, padding: 5, ...floating("$arc.radius.control") }),
    ], { width: "fill", padding: "$arc.space.4" }),
    line("arc-rich-text-editor-foot", "$arc.space.2", [small("arc-rich-text-editor-count", "28 palabras", { width: "fill" }), small("arc-rich-text-editor-format", "Markdown")], { width: "fill", padding: ["$arc.space.2", "$arc.space.4"], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
  ],
  root("RichTextEditor", { width: 440, ...card() }),
);

const signaturePad = col(
  "arc-signature-pad",
  "$arc.space.3",
  [
    line("arc-signature-pad-head", 2, [medium("arc-signature-pad-title", "Firma", { width: "fill" }), iconBtn("arc-signature-pad-replay", "play"), iconBtn("arc-signature-pad-undo", "undo-2"), iconBtn("arc-signature-pad-clear", "eraser")], { width: "fill" }),
    {
      id: "arc-signature-pad-canvas",
      type: "frame",
      name: "Lienzo",
      width: "fill",
      height: 150,
      layout: "none",
      radius: "$arc.radius.control",
      fill: "$arc.surface-muted",
      stroke: { color: "$arc.border", width: 1 },
      children: [
        t("arc-signature-pad-ink", "Lucía Campos", { x: 44, y: 34, fontFamily: "Dancing Script", fontSize: 46, letterSpacing: 0, lineHeight: 1.2, rotation: -4 }),
        small("arc-signature-pad-x", "×", { x: 20, y: 104, fontSize: "$arc.text.size.base" }),
        box("arc-signature-pad-line", "Línea base", 300, 1, { x: 36, y: 116, fill: "$arc.border-strong" }),
      ],
    },
    line("arc-signature-pad-foot", "$arc.space.2", [small("arc-signature-pad-hint", "Firma con el dedo o el ratón", { width: "fill" }), mono("arc-signature-pad-png", "PNG", { fontSize: "$arc.text.size.xs", color: "$arc.foreground" }), mono("arc-signature-pad-svg", "SVG", { fontSize: "$arc.text.size.xs", color: "$arc.text-muted" })], { width: "fill" }),
  ],
  root("SignaturePad", { width: 380, padding: "$arc.space.4", ...card() }),
);

const fileRow = (id: string, name: string, meta: string, progress?: number): JavNode =>
  line(id, "$arc.space.3", [
    line(`${id}-icon`, 0, [icon(`${id}-i`, "file-text", 16, "$arc.foreground")], { width: 36, height: 36, justify: "center", radius: 12, fill: "$arc.surface-muted" }),
    col(`${id}-copy`, 4, [
      line(`${id}-top`, "$arc.space.2", [medium(`${id}-name`, name, { width: "fill", maxLines: 1 }), small(`${id}-meta`, meta)], { width: "fill" }),
      ...(progress !== undefined
        ? [{ id: `${id}-bar`, type: "frame" as const, name: "Progreso", width: "fill" as const, height: 4, layout: "none" as const, radius: 2, fill: "$arc.control-track", children: [box(`${id}-bar-fill`, "Relleno", Math.round(progress * 2.6), 4, { x: 0, y: 0, radius: 2, fill: "$arc.control-fill" })] }]
        : []),
    ], { width: "fill" }),
    progress !== undefined ? iconBtn(`${id}-x`, "x", 28) : icon(`${id}-ok`, "circle-check", 16, "$arc.success"),
  ], { name, width: "fill" });

const fileDropzone = col(
  "arc-file-dropzone",
  "$arc.space.4",
  [
    col("arc-file-dropzone-target", "$arc.space.2", [
      line("arc-file-dropzone-icon", 0, [icon("arc-file-dropzone-icon-i", "upload", 18, "$arc.foreground")], { width: 44, height: 44, justify: "center", radius: 999, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
      line("arc-file-dropzone-copy", 4, [medium("arc-file-dropzone-title", "Arrastra archivos aquí o"), medium("arc-file-dropzone-pick", "elígelos", { color: "$arc.accent-strong", textDecoration: "underline" })]),
      small("arc-file-dropzone-hint", "PDF, PNG o JPG · hasta 20 MB"),
    ], { width: "fill", align: "center", padding: ["$arc.space.8", "$arc.space.4"], radius: "$arc.radius.panel", fill: "$arc.surface-muted", stroke: { color: "$arc.border-strong", width: 1, style: "dashed" } }),
    fileRow("arc-file-dropzone-f1", "contrato-firmado.pdf", "64 %", 64),
    fileRow("arc-file-dropzone-f2", "portada-noviembre.png", "2,4 MB"),
  ],
  root("FileDropzone", { width: 400 }),
);

const avatarUpload = line(
  "arc-avatar-upload",
  "$arc.space.4",
  [
    {
      id: "arc-avatar-upload-stage",
      type: "frame",
      name: "Avatar",
      width: 88,
      height: 88,
      layout: "none",
      children: [
        picture("arc-avatar-upload-photo", 76, 76, "user", 135, { x: 6, y: 6, radius: 999 }),
        { id: "arc-avatar-upload-track", type: "ellipse", name: "Anillo", x: 0, y: 0, width: 88, height: 88, stroke: { color: "$arc.control-track", width: 3 } },
        { id: "arc-avatar-upload-ring", type: "ellipse", name: "Progreso", x: 0, y: 0, width: 88, height: 88, stroke: { color: "$arc.accent", width: 3 } },
      ],
    },
    col("arc-avatar-upload-copy", 4, [
      medium("arc-avatar-upload-title", "Foto de perfil"),
      small("arc-avatar-upload-status", "Subiendo… 64 %"),
      line("arc-avatar-upload-zoom", "$arc.space.2", [icon("arc-avatar-upload-zoom-out", "zoom-out", 14), { id: "arc-avatar-upload-zoom-track", type: "frame", name: "Zoom", width: 120, height: 4, layout: "none", radius: 2, fill: "$arc.control-track", children: [box("arc-avatar-upload-zoom-fill", "Relleno", 48, 4, { x: 0, y: 0, radius: 2, fill: "$arc.control-fill" })] }, icon("arc-avatar-upload-zoom-in", "zoom-in", 14)], { padding: [6, 0, 0, 0] }),
    ]),
  ],
  root("AvatarUpload", { padding: "$arc.space.4", ...card() }),
);

const navTab = (id: string, text: string, on = false): JavNode =>
  line(id, 4, [t(`${id}-t`, text, { color: on ? "$arc.foreground" : "$arc.text-secondary", ...(on ? { fontWeight: "$arc.text.weight.medium" } : {}) }), icon(`${id}-i`, on ? "chevron-up" : "chevron-down", 14)], { name: text, height: 34, padding: [0, 12], radius: 12, ...(on ? { fill: "$arc.surface-muted" } : {}) });

const megaLink = (id: string, glyph: string, title: string, desc: string): JavNode =>
  line(id, "$arc.space.3", [
    line(`${id}-icon`, 0, [icon(`${id}-i`, glyph, 16, "$arc.foreground")], { width: 34, height: 34, justify: "center", radius: 11, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } }),
    col(`${id}-copy`, 0, [medium(`${id}-t`, title), small(`${id}-d`, desc, { width: "fill" })], { width: "fill" }),
  ], { name: title, width: "fill", align: "start", padding: 8, radius: 14 });

const megaMenuMorph = col(
  "arc-mega-menu-morph",
  "$arc.space.2",
  [
    line("arc-mega-menu-morph-bar", "$arc.space.1", [
      line("arc-mega-menu-morph-brand", 0, [medium("arc-mega-menu-morph-brand-t", "Atlas", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.lg" })], { padding: [0, 12, 0, 6] }),
      navTab("arc-mega-menu-morph-product", "Producto", true),
      navTab("arc-mega-menu-morph-solutions", "Soluciones"),
      navTab("arc-mega-menu-morph-resources", "Recursos"),
      line("arc-mega-menu-morph-pricing", 0, [secondary("arc-mega-menu-morph-pricing-t", "Precios")], { height: 34, padding: [0, 12] }),
    ], { height: 48, padding: [0, 7], radius: "$arc.radius.control", ...card("$arc.radius.control") }),
    line("arc-mega-menu-morph-panel", "$arc.space.2", [
      col("arc-mega-menu-morph-links", 2, [
        megaLink("arc-mega-menu-morph-l1", "layout-dashboard", "Paneles", "Métricas en tiempo real"),
        megaLink("arc-mega-menu-morph-l2", "workflow", "Automatizaciones", "Flujos sin código"),
        megaLink("arc-mega-menu-morph-l3", "shield-check", "Seguridad", "SSO, auditoría y roles"),
        megaLink("arc-mega-menu-morph-l4", "plug", "Integraciones", "Más de 80 conectores"),
      ], { width: 260 }),
      col("arc-mega-menu-morph-feature", "$arc.space.2", [
        picture("arc-mega-menu-morph-feature-img", "fill", 96, "sparkles", 120, { radius: 14 }),
        medium("arc-mega-menu-morph-feature-t", "Novedades de otoño"),
        small("arc-mega-menu-morph-feature-d", "Informes compartidos y un editor de paneles más rápido.", { width: "fill" }),
      ], { width: 200, padding: 8, radius: "$arc.radius.control", fill: "$arc.surface-muted" }),
    ], { padding: 8, align: "start", ...floating() }),
  ],
  root("MegaMenuMorph"),
);

const scrollItems = ["Bandeja de entrada", "Destacados", "Enviados", "Borradores", "Programados", "Archivados", "Spam", "Papelera"];

const scrollArea = {
  id: "arc-scroll-area",
  type: "frame" as const,
  layout: "none" as const,
  clip: true,
  width: 260,
  height: 200,
  ...root("ScrollArea", card(20)),
  children: [
    col("arc-scroll-area-content", 0, scrollItems.map((s, i) => line(`arc-scroll-area-i${i}`, 0, [t(`arc-scroll-area-i${i}-t`, s, { color: i === 0 ? "$arc.foreground" : "$arc.text-secondary" })], { name: s, width: "fill", height: 36, padding: [0, 16] })), { x: 0, y: -18, width: 260, padding: [0, 0, 8, 0] }),
    box("arc-scroll-area-fade-top", "Desvanecido", 260, 28, { x: 0, y: 0, fill: gradient("$arc.surface", "rgba(255,255,255,0)", 180) }),
    box("arc-scroll-area-fade-bottom", "Desvanecido", 260, 36, { x: 0, y: 164, fill: gradient("rgba(255,255,255,0)", "$arc.surface", 180) }),
    box("arc-scroll-area-thumb", "Barra", 4, 64, { x: 250, y: 30, radius: 2, fill: "$arc.border-strong" }),
  ],
};

const fileItem = (id: string, glyph: string, text: string, on = false): JavNode =>
  line(id, "$arc.space.2", [icon(`${id}-i`, glyph, 14), t(`${id}-t`, text, { color: on ? "$arc.foreground" : "$arc.text-secondary" })], { name: text, width: "fill", height: 30, padding: [0, 8], radius: 10, ...(on ? { fill: "$arc.surface-muted" } : {}) });

const codeLine = (id: string, w: number, color = "$arc.border-strong"): JavNode => box(id, "Línea", w, 6, { radius: 3, fill: color });

const resizablePanels = line(
  "arc-resizable-panels",
  0,
  [
    col("arc-resizable-panels-left", 2, [
      small("arc-resizable-panels-left-t", "Archivos", { fontWeight: "$arc.text.weight.medium" }),
      fileItem("arc-resizable-panels-f1", "folder", "src"),
      fileItem("arc-resizable-panels-f2", "file-code", "app.tsx", true),
      fileItem("arc-resizable-panels-f3", "file-code", "theme.ts"),
    ], { width: 170, height: "fill", padding: "$arc.space.3" }),
    line("arc-resizable-panels-handle", 0, [box("arc-resizable-panels-grip", "Asa", 6, 32, { radius: 3, fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } })], { width: 9, height: "fill", justify: "center", stroke: { color: "$arc.border", width: 1, sides: ["left"] } }),
    col("arc-resizable-panels-right", 10, [
      small("arc-resizable-panels-right-t", "app.tsx", { fontWeight: "$arc.text.weight.medium" }),
      codeLine("arc-resizable-panels-c1", 180, "$arc.code.keyword"),
      codeLine("arc-resizable-panels-c2", 240),
      codeLine("arc-resizable-panels-c3", 140, "$arc.code.string"),
      codeLine("arc-resizable-panels-c4", 200),
    ], { width: "fill", height: "fill", padding: "$arc.space.3" }),
  ],
  root("ResizablePanels", { width: 520, height: 200, align: "stretch", clip: true, ...card(20) }),
);

const expandableText = col(
  "arc-expandable-text",
  "$arc.space.2",
  [
    t("arc-expandable-text-body", "Atlas nació en 2021 como una hoja de cálculo compartida entre tres amigos que querían saber en qué se les iba el tiempo. Hoy lo usan más de cuatro mil equipos para planificar, medir y contar lo que hacen, sin reuniones de seguimiento ni informes a mano.", { width: "fill", color: "$arc.text-secondary", maxLines: 3 }),
    line("arc-expandable-text-more", 4, [medium("arc-expandable-text-more-t", "Leer más"), icon("arc-expandable-text-more-i", "chevron-down", 14, "$arc.foreground")]),
  ],
  root("ExpandableText", { width: 380 }),
);

const toast = (id: string, extra: Partial<JavNode>, content: JavNode[]): JavNode =>
  line(id, "$arc.space.3", content, { width: 340, height: 64, padding: [0, 10, 0, 14], radius: 20, fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED, ...extra });

const toastStack = {
  id: "arc-toast-stack",
  type: "frame" as const,
  layout: "none" as const,
  width: 340,
  height: 92,
  ...root("ToastStack"),
  children: [
    toast("arc-toast-stack-back2", { x: 28, y: 0, width: 284, height: 56, opacity: 0.6 }, []),
    toast("arc-toast-stack-back1", { x: 14, y: 12, width: 312, height: 60, opacity: 0.85 }, []),
    toast("arc-toast-stack-front", { x: 0, y: 26, shadow: SHADOW_FLOATING }, [
      icon("arc-toast-stack-icon", "circle-check", 18, "$arc.success"),
      col("arc-toast-stack-copy", 0, [medium("arc-toast-stack-title", "Cambios guardados"), small("arc-toast-stack-desc", "y 2 avisos más")], { width: "fill" }),
      iconBtn("arc-toast-stack-close", "x", 28),
    ]),
  ],
};

const undoToast = line(
  "arc-undo-toast",
  "$arc.space.3",
  [
    line("arc-undo-toast-timer", 0, [mono("arc-undo-toast-timer-t", "5", { fontSize: "$arc.text.size.xs", color: "$arc.background" })], { name: "Cuenta atrás", width: 24, height: 24, justify: "center", radius: 999, stroke: { color: "$arc.background", width: 2 } }),
    t("arc-undo-toast-text", "3 conversaciones archivadas", { color: "$arc.background" }),
    medium("arc-undo-toast-undo", "Deshacer", { color: "$arc.background", textDecoration: "underline" }),
    line("arc-undo-toast-kbd", 0, [mono("arc-undo-toast-kbd-t", "⌘Z", { fontSize: 11, color: "$arc.background" })], { height: 22, padding: [0, 6], radius: 6, stroke: { color: "$arc.inverse-border", width: 1 } }),
  ],
  root("UndoToast", { height: 52, padding: [0, 16, 0, 14], radius: "$arc.radius.pill", fill: "$arc.foreground", stroke: { color: "$arc.inverse-border", width: 1 }, shadow: SHADOW_FLOATING }),
);

const PEOPLE = [
  { ini: "LC", status: "$arc.success", fill: "$arc.accent-tint" },
  { ini: "MR", status: "$arc.success", fill: "$arc.success-subtle" },
  { ini: "AS", status: "$arc.warning", fill: "$arc.warning-subtle" },
  { ini: "JV", status: "$arc.text-muted", fill: "$arc.danger-subtle" },
];

const presenceStack = col(
  "arc-presence-stack",
  6,
  [
    line("arc-presence-stack-label", 6, [box("arc-presence-stack-typing", "Escribiendo", 6, 6, { radius: 999, fill: "$arc.success" }), small("arc-presence-stack-label-t", "Lucía está escribiendo…", { color: "$arc.text-secondary" })], { height: 26, padding: [0, 10], radius: "$arc.radius.pill", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED }),
    {
      id: "arc-presence-stack-avatars",
      type: "frame",
      name: "Avatares",
      width: 4 * 26 + 36 + 4,
      height: 40,
      layout: "none",
      children: [
        ...PEOPLE.flatMap((p, i) => [
          initials(`arc-presence-stack-p${i}`, p.ini, 36, p.fill, { x: i * 26, y: 2, stroke: { color: "$arc.background", width: 2 } }),
          box(`arc-presence-stack-p${i}-dot`, "Estado", 10, 10, { x: i * 26 + 27, y: 29, radius: 999, fill: p.status, stroke: { color: "$arc.background", width: 2 } }),
        ]),
        line("arc-presence-stack-more", 0, [small("arc-presence-stack-more-t", "+3", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { x: 4 * 26, y: 2, width: 36, height: 36, justify: "center", radius: 999, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
      ],
    },
    small("arc-presence-stack-hint", "7 personas en este documento"),
  ],
  root("PresenceStack", { align: "start" }),
);

export const ARC_FORMS_SURFACES = { richTextEditor, signaturePad, fileDropzone, avatarUpload, megaMenuMorph, scrollArea, resizablePanels, expandableText, toastStack, undoToast, presenceStack };
