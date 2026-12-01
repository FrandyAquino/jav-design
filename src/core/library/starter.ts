import type { JavDocument, JavNode, JavPage, ThemeAxis, Variable } from "../model/types.ts";

/** Eje «Modo» con Claro (predeterminado) y Oscuro: lo comparten el documento inicial y los kits. */
export const MODE_THEMES: ThemeAxis[] = [
  { id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] },
];
export const JAV_THEMES: ThemeAxis[] = MODE_THEMES;

export const JAV_VARIABLES: Record<string, Variable> = {
  "jav.ink": { type: "color", value: "#14131A", description: "Texto principal", axis: "modo", values: { oscuro: "#F4F3EF" } },
  "jav.paper": { type: "color", value: "#FAF9F6", description: "Fondo de pantallas", axis: "modo", values: { oscuro: "#121117" } },
  "jav.surface": { type: "color", value: "#FFFFFF", description: "Tarjetas y paneles", axis: "modo", values: { oscuro: "#1C1B22" } },
  "jav.violet": { type: "color", value: "#5B4BFF", description: "Color de marca Jav", axis: "modo", values: { oscuro: "#8478FF" } },
  "jav.violet.soft": { type: "color", value: "#ECE9FF", description: "Fondo suave de marca", axis: "modo", values: { oscuro: "#1F1B3D" } },
  // En Oscuro el violeta es claro: el texto encima va oscuro para llegar a AA (blanco daba 3,4:1).
  "jav.on-violet": { type: "color", value: "#FFFFFF", description: "Texto e iconos sobre violeta", axis: "modo", values: { oscuro: "#121117" } },
  "jav.coral": { type: "color", value: "#FF7A45", description: "Acento cálido", axis: "modo", values: { oscuro: "#FF8A5C" } },
  "jav.mint": { type: "color", value: "#0D805B", description: "Éxito / positivo", axis: "modo", values: { oscuro: "#2BD49E" } },
  "jav.muted": { type: "color", value: "#6E6B7B", description: "Texto secundario", axis: "modo", values: { oscuro: "#A09DAE" } },
  "jav.line": { type: "color", value: "#E7E4DC", description: "Bordes y divisores", axis: "modo", values: { oscuro: "#2E2C36" } },
  "jav.radius.sm": { type: "number", value: 8 },
  "jav.radius.md": { type: "number", value: 14 },
  "jav.radius.lg": { type: "number", value: 22 },
  "jav.space.sm": { type: "number", value: 8 },
  "jav.space.md": { type: "number", value: 16 },
  "jav.space.lg": { type: "number", value: 28 },
  "jav.text.size.display": { type: "number", value: 56, description: "Título de hero" },
  "jav.text.size.h1": { type: "number", value: 40, description: "Título de página" },
  "jav.text.size.h2": { type: "number", value: 32, description: "Título de sección" },
  "jav.text.size.h3": { type: "number", value: 24, description: "Subsección" },
  "jav.text.size.h4": { type: "number", value: 20, description: "Título de tarjeta" },
  "jav.text.size.lg": { type: "number", value: 16, description: "Cuerpo destacado y descripciones" },
  "jav.text.size.body": { type: "number", value: 14, description: "Cuerpo" },
  "jav.text.size.sm": { type: "number", value: 13, description: "Texto secundario" },
  "jav.text.size.eyebrow": { type: "number", value: 12, description: "Antetítulos y etiquetas" },
  "jav.text.weight.regular": { type: "number", value: 400, description: "Peso regular" },
  "jav.text.weight.medium": { type: "number", value: 500, description: "Peso medio" },
  "jav.text.weight.semibold": { type: "number", value: 600, description: "Peso seminegrita" },
  "jav.text.weight.bold": { type: "number", value: 700, description: "Peso negrita" },
  "jav.text.weight.extrabold": { type: "number", value: 800, description: "Peso extranegrita" },
  "jav.text.leading.tight": { type: "number", value: 1.15, description: "Interlineado de títulos grandes" },
  "jav.text.leading.snug": { type: "number", value: 1.3, description: "Interlineado de subtítulos y tarjetas" },
  "jav.text.leading.normal": { type: "number", value: 1.4, description: "Interlineado de cuerpo (el valor por defecto)" },
  "jav.text.leading.relaxed": { type: "number", value: 1.5, description: "Interlineado de párrafos y descripciones" },
  "jav.text.leading.loose": { type: "number", value: 2, description: "Interlineado amplio para filas y listas" },
  "jav.text.tracking.tight": { type: "number", value: -0.8, description: "Espaciado de títulos grandes (px)" },
  "jav.text.tracking.normal": { type: "number", value: 0, description: "Espaciado normal (px)" },
  "jav.text.tracking.wide": { type: "number", value: 0.6, description: "Espaciado de antetítulos y etiquetas (px)" },
};

const text = (id: string, value: string, extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "text",
  name: value.slice(0, 24),
  text: value,
  fontSize: "$jav.text.size.body",
  color: "$jav.ink",
  ...extra,
});

export const JAV_KIT: JavNode = {
  id: "jav-kit",
  type: "frame",
  name: "Jav Kit · Componentes",
  x: 0,
  y: 0,
  width: 420,
  height: "hug",
  layout: "vertical",
  gap: "$jav.space.lg",
  padding: 32,
  fill: "$jav.surface",
  radius: "$jav.radius.lg",
  stroke: { color: "$jav.line", width: 1 },
  children: [
    text("kit-title", "Jav Kit", { fontSize: 22, fontWeight: "$jav.text.weight.bold" }),
    {
      id: "jav-button",
      type: "frame",
      name: "Jav/Button",
      reusable: true,
      layout: "horizontal",
      align: "center",
      gap: 8,
      padding: [12, 20],
      radius: "$jav.radius.sm",
      fill: "$jav.violet",
      children: [
        { id: "btn-icon", type: "icon", icon: "sparkles", width: 16, height: 16, color: "$jav.on-violet" },
        text("btn-label", "Crear con Jav", { color: "$jav.on-violet", fontWeight: "$jav.text.weight.semibold" }),
      ],
    },
    {
      id: "jav-badge",
      type: "frame",
      name: "Jav/Badge",
      reusable: true,
      layout: "horizontal",
      align: "center",
      padding: [4, 10],
      radius: 999,
      fill: "$jav.violet.soft",
      children: [text("badge-label", "Nuevo", { fontSize: "$jav.text.size.eyebrow", fontWeight: "$jav.text.weight.semibold", color: "$jav.violet" })],
    },
    {
      id: "jav-stat",
      type: "frame",
      name: "Jav/StatCard",
      reusable: true,
      width: 240,
      layout: "vertical",
      gap: 10,
      padding: 20,
      radius: "$jav.radius.md",
      fill: "$jav.surface",
      stroke: { color: "$jav.line", width: 1 },
      children: [
        {
          id: "stat-head",
          type: "frame",
          width: "fill",
          layout: "horizontal",
          justify: "between",
          align: "center",
          children: [
            text("stat-title", "Diseños creados", { color: "$jav.muted", fontSize: "$jav.text.size.sm" }),
            { id: "stat-icon", type: "icon", icon: "layers", width: 18, height: 18, color: "$jav.violet" },
          ],
        },
        text("stat-value", "128", { fontSize: "$jav.text.size.h2", fontWeight: "$jav.text.weight.bold", letterSpacing: "$jav.text.tracking.tight" }),
        text("stat-delta", "+12% esta semana", { fontSize: "$jav.text.size.eyebrow", color: "$jav.mint", fontWeight: "$jav.text.weight.semibold" }),
      ],
    },
    {
      id: "jav-section-heading",
      type: "frame",
      name: "Jav/Encabezado de sección",
      reusable: true,
      width: "fill",
      layout: "vertical",
      gap: 12,
      align: "start",
      children: [
        text("jav-sechead-eyebrow", "Antetítulo", {
          fontSize: "$jav.text.size.eyebrow",
          fontWeight: "$jav.text.weight.semibold",
          color: "$jav.violet",
          letterSpacing: "$jav.text.tracking.wide",
        }),
        text("jav-sechead-title", "Título de la sección", {
          fontSize: "$jav.text.size.h2",
          fontWeight: "$jav.text.weight.bold",
          color: "$jav.ink",
          letterSpacing: "$jav.text.tracking.tight",
          lineHeight: "$jav.text.leading.tight",
          width: "fill",
        }),
        text("jav-sechead-description", "Una o dos frases que explican por qué importa esta sección.", {
          fontSize: "$jav.text.size.lg",
          color: "$jav.muted",
          lineHeight: "$jav.text.leading.relaxed",
          width: "fill",
        }),
      ],
    },
  ],
};

const navItem = (id: string, icon: string, label: string, active = false): JavNode => ({
  id,
  type: "frame",
  name: `Nav · ${label}`,
  width: "fill",
  layout: "horizontal",
  align: "center",
  gap: 10,
  padding: [10, 12],
  radius: "$jav.radius.sm",
  ...(active ? { fill: "$jav.violet.soft" } : {}),
  children: [
    { id: `${id}-i`, type: "icon", icon, width: 18, height: 18, color: active ? "$jav.violet" : "$jav.muted" },
    text(`${id}-t`, label, { fontWeight: active ? "$jav.text.weight.semibold" : "$jav.text.weight.medium", color: active ? "$jav.violet" : "$jav.ink" }),
  ],
});

export const JAV_DEMO: JavNode = {
  id: "jav-dashboard",
  type: "frame",
  name: "Jav Studio · Dashboard",
  x: 520,
  y: 0,
  width: 1280,
  height: 800,
  layout: "horizontal",
  fill: "$jav.paper",
  radius: 18,
  clip: true,
  stroke: { color: "$jav.line", width: 1 },
  children: [
    {
      id: "sidebar",
      type: "frame",
      name: "Sidebar",
      width: 248,
      height: "fill",
      layout: "vertical",
      gap: 6,
      padding: ["$jav.space.lg", "$jav.space.md"],
      fill: "$jav.surface",
      stroke: { color: "$jav.line", width: 1 },
      children: [
        {
          id: "brand",
          type: "frame",
          name: "Marca",
          layout: "horizontal",
          align: "center",
          gap: 10,
          padding: [0, 8, 20, 8],
          children: [
            {
              id: "brand-mark",
              type: "frame",
              width: 32,
              height: 32,
              radius: 10,
              fill: "linear-gradient(135deg, #5B4BFF, #FF7A45)",
              layout: "horizontal",
              align: "center",
              justify: "center",
              children: [text("brand-j", "J", { color: "#FFFFFF", fontWeight: "$jav.text.weight.extrabold", fontSize: "$jav.text.size.lg" })],
            },
            text("brand-name", "Jav Studio", { fontSize: "$jav.text.size.lg", fontWeight: "$jav.text.weight.bold" }),
          ],
        },
        navItem("nav-home", "layout-dashboard", "Inicio", true),
        navItem("nav-proj", "folder-kanban", "Proyectos Jav"),
        navItem("nav-agents", "bot", "Agentes"),
        navItem("nav-kit", "component", "Jav Kit"),
        navItem("nav-settings", "settings", "Ajustes"),
      ],
    },
    {
      id: "main",
      type: "frame",
      name: "Contenido",
      width: "fill",
      height: "fill",
      layout: "vertical",
      gap: "$jav.space.lg",
      padding: 40,
      children: [
        {
          id: "header",
          type: "frame",
          name: "Encabezado",
          width: "fill",
          layout: "horizontal",
          align: "center",
          justify: "between",
          children: [
            {
              id: "header-copy",
              type: "frame",
              layout: "vertical",
              gap: 6,
              children: [
                text("hello", "Hola, Jav 👋", { fontSize: 30, fontWeight: "$jav.text.weight.bold", letterSpacing: -0.6 }),
                text("sub", "Tus agentes diseñaron 14 pantallas hoy.", { color: "$jav.muted", fontSize: "$jav.text.size.body" }),
              ],
            },
            { id: "cta", type: "instance", ref: "jav-button", overrides: { "btn-label": { text: "Nuevo diseño" } } },
          ],
        },
        {
          id: "stats",
          type: "frame",
          name: "Métricas",
          width: "fill",
          layout: "horizontal",
          gap: 20,
          children: [
            { id: "stat-1", type: "instance", ref: "jav-stat", width: "fill" },
            {
              id: "stat-2",
              type: "instance",
              ref: "jav-stat",
              width: "fill",
              overrides: {
                "stat-title": { text: "Componentes Jav" },
                "stat-value": { text: "42" },
                "stat-icon": { icon: "component", color: "$jav.coral" },
                "stat-delta": { text: "+3 nuevos" },
              },
            },
            {
              id: "stat-3",
              type: "instance",
              ref: "jav-stat",
              width: "fill",
              overrides: {
                "stat-title": { text: "Sesiones de agente" },
                "stat-value": { text: "9" },
                "stat-icon": { icon: "bot", color: "$jav.mint" },
                "stat-delta": { text: "2 activas ahora" },
              },
            },
          ],
        },
        {
          id: "recent",
          type: "frame",
          name: "Recientes",
          width: "fill",
          height: "fill",
          layout: "vertical",
          gap: 4,
          padding: 24,
          radius: "$jav.radius.md",
          fill: "$jav.surface",
          stroke: { color: "$jav.line", width: 1 },
          children: [
            text("recent-title", "Proyectos recientes", { fontSize: "$jav.text.size.lg", fontWeight: 650, lineHeight: "$jav.text.leading.loose" }),
            ...[
              ["Jav Budget · App móvil", "Editado por Jav Agent", "Nuevo"],
              ["Landing Jav Studio", "Editado hace 2 h", "Revisión"],
              ["Jav Kit · Iconografía", "Editado ayer", "Listo"],
            ].map(([title, meta, badge], i): JavNode => ({
              id: `row-${i}`,
              type: "frame",
              name: `Fila · ${title}`,
              width: "fill",
              layout: "horizontal",
              align: "center",
              justify: "between",
              padding: [12, 0],
              children: [
                {
                  id: `row-${i}-copy`,
                  type: "frame",
                  layout: "vertical",
                  gap: 2,
                  children: [
                    text(`row-${i}-t`, title, { fontWeight: "$jav.text.weight.semibold" }),
                    text(`row-${i}-m`, meta, { fontSize: "$jav.text.size.sm", color: "$jav.muted" }),
                  ],
                },
                { id: `row-${i}-b`, type: "instance", ref: "jav-badge", overrides: { "badge-label": { text: badge } } },
              ],
            })),
          ],
        },
      ],
    },
  ],
};

/**
 * Página única de una plantilla: «Página 1» con id `page-1`. Ningún nodo de las plantillas ni de los kits
 * usa ese id (lo comprueba kits.test.ts).
 */
export function firstPage(children: JavNode[]): JavPage {
  return { id: "page-1", name: "Página 1", children };
}

export function starterDocument(name = "Jav Starter"): JavDocument {
  const now = new Date().toISOString();
  return {
    format: "jav",
    version: 2,
    name,
    variables: structuredClone(JAV_VARIABLES),
    themes: structuredClone(JAV_THEMES),
    pages: [firstPage(structuredClone([JAV_KIT, JAV_DEMO]))],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  };
}

export function blankDocument(name: string): JavDocument {
  const now = new Date().toISOString();
  return {
    format: "jav",
    version: 2,
    name,
    variables: structuredClone(JAV_VARIABLES),
    themes: structuredClone(JAV_THEMES),
    pages: [firstPage([])],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  };
}
