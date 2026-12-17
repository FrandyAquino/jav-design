import { readFileSync } from "node:fs";
import type { JavDocument } from "../../src/core/model/types.ts";
import { encodePng } from "../../src/server/cli/png.ts";

// Dos páginas para que una selección implícita no pueda acertar usando siempre la primera.
export function fixture(): JavDocument {
  const time = "2026-12-16T12:00:00Z";
  const font = readFileSync(new URL("../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2", import.meta.url));
  const data = new Uint8Array(24 * 24 * 4);
  for (let i = 0; i < 24 * 24; i++) {
    const x = i % 24, y = Math.floor(i / 24);
    const light = (x < 12) !== (y < 12);
    data.set(light ? [226, 232, 240, 255] : [30, 64, 175, 255], i * 4);
  }
  const src = "data:image/png;base64," + Buffer.from(encodePng({ width: 24, height: 24, data })).toString("base64");
  return {
    format: "jav", version: 2, name: "Proyecto",
    meta: { createdWith: "Jav Design", createdAt: time, updatedAt: time },
    fonts: { "f-abcdef123456": { family: "PruebaLocal", style: "normal", weight: 400, weightRange: [100, 900],
      format: "woff2", data: font.toString("base64") } },
    variables: {
      paper: { type: "color", value: "#ffffff" }, ink: { type: "color", value: "#172554" },
      action: { type: "color", value: "#1e40af" }, surface: { type: "color", value: "#e2e8f0" },
    },
    pages: [
      { id: "library", name: "Biblioteca", children: [{
        id: "button", type: "frame", name: "Button", reusable: true, width: 144, height: 48, radius: 8,
        layout: "horizontal", justify: "center", align: "center", fill: "$action",
        codeConnect: { module: "./Button", export: "Button" },
        componentProps: [{ id: "label", name: "Texto", type: "text", default: "Abrir" }],
        children: [{ id: "label", type: "text", text: "Abrir", bind: { text: "label" }, color: "$paper",
          fontFamily: "PruebaLocal", fontSize: 16, lineHeight: 1.5, fontWeight: 400 }],
      }] },
      { id: "screens", name: "Pantallas", children: [
        { id: "card", type: "frame", name: "Tarjeta", width: 384, height: "hug",
          layout: "vertical", padding: 24, gap: 16, fill: "$surface", children: [
            { id: "pattern", type: "image", name: "Muestra", src, width: 24, height: 24 },
            { id: "symbol", type: "icon", icon: "plus", width: 24, height: 24, color: "$action" },
            { id: "title", type: "text", text: "Paleta de color", fontFamily: "PruebaLocal",
              fontSize: 24, lineHeight: 1.5, fontWeight: 700, color: "$ink" },
            { id: "save", type: "instance", ref: "button", propValues: { label: "Guardar" } },
          ] },
        { id: "responsive", type: "frame", name: "Adaptable", y: 320, width: 1280, height: "hug",
          responsive: { enabled: true }, layout: "vertical", fill: "$surface", padding: 32,
          breakpoints: { tablet: { padding: 24 }, mobile: { padding: 16 } },
          children: [{ id: "stripe", type: "rect", width: "fill", height: 48, fill: "$action",
            breakpoints: { tablet: { height: 40 }, mobile: { fill: "$ink" } } }] },
      ] },
    ],
  };
}

export const projectFiles = {
  "src/Button.tsx": `export function Button({ label, className }: { label: string; className?: string }) {
    return <button type="button" data-component="project" className={className}>
      <span>{label}</span>
    </button>;
  }`,
  "src/legacy/Button.tsx": `export function Button(props: { label: number; className?: string }) {
    return <button className={props.className}>{props.label}</button>;
  }`,
};

export const projectCss = `
body { -webkit-font-smoothing: antialiased; }
button[data-component="project"] {
  display: flex; justify-content: center; align-items: center;
  background: var(--color-action); color: var(--color-paper); border-radius: 8px;
  font: 400 16px/1.5 PruebaLocal, sans-serif;
}
*, *::before, *::after { animation: none !important; transition: none !important; }
`;
