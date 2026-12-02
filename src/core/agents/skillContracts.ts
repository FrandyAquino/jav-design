import type { JavNode } from "../model/types.ts";
import type { BuiltinSkillName } from "./skills.ts";

/** Semillas sintéticas de evaluación, no ejemplos aprobados por personas ni guardas del RPC. */
export const SKILL_CONTRACT_VERSION = "1";

/** Forma compatible con los briefs de evaluación; core no depende del harness de scripts. */
export interface SkillEditCase {
  id: string;
  title: string;
  skill: BuiltinSkillName;
  frames: { id: string; width: number; height: number; children: JavNode[] }[];
  prompt: string;
  edits: { id: string; props: Partial<JavNode> }[];
}

export const SKILL_EDIT_CASES: SkillEditCase[] = [
  {
    id: "skill-copy", title: "Copy de un botón de perfil", skill: "copy",
    frames: [{ id: "b-skill-copy", width: 1280, height: 720, children: [
      { id: "skill-copy-title", type: "text", text: "Mi perfil", x: 24, y: 24, width: 320, height: 32, fontFamily: "Inter", fontSize: 24, color: "#172b4d" },
      { id: "skill-copy-email", type: "text", text: "ana@example.test", x: 24, y: 80, width: 320, height: 24, fontFamily: "Inter", fontSize: 16, color: "#172b4d" },
      { id: "skill-copy-button", type: "frame", x: 24, y: 128, width: 180, height: 44, fill: "#163c36", radius: 8, children: [
        { id: "skill-copy-label", type: "text", text: "OK", x: 16, y: 12, width: 148, height: 20, fontFamily: "Inter", fontSize: 16, color: "#ffffff" },
      ] },
    ] }],
    prompt: "Aplica copy solo al botón OK de este perfil de escritorio: cambia únicamente text de skill-copy-label a «Guardar perfil». Conserva exactamente ids, orden, texto restante, email, geometría, colores, tipografía y todos los vecinos. No cambies variables ni temas. Comprueba el resultado con una captura.",
    edits: [{ id: "skill-copy-label", props: { text: "Guardar perfil" } }],
  },
  {
    id: "skill-review", title: "Revisión acotada de un cartel", skill: "revisar-rapido",
    frames: [{ id: "b-skill-review", width: 1280, height: 720, children: [
      { id: "skill-review-panel", type: "rect", x: 0, y: 0, width: 480, height: 720, fill: "#163c36" },
      { id: "skill-review-title", type: "text", text: "Encuentro de diseño", x: 540, y: 160, width: 650, height: 64, fontFamily: "Lora", fontSize: 40, color: "#172b4d" },
      { id: "skill-review-date", type: "text", name: "Fecha", text: "21 de mayo · 18:00", x: 540, y: 260, width: 80, height: 32, fontFamily: "Inter", fontSize: 20, color: "#172b4d" },
      { id: "skill-review-cta", type: "text", text: "Reserva tu plaza", x: 540, y: 360, width: 400, height: 32, fontFamily: "Inter", fontSize: 20, color: "#8c3517" },
    ] }],
    prompt: "Aplica revisar-rapido a este cartel. Revisa y corrige solo el ancho de Fecha (skill-review-date): cambia únicamente width de 80 a 240 px para acomodar el texto. Conserva exactamente todos los textos, ids, orden, posiciones, alturas, tamaños, fuentes y los dos acentos verde y terracota. No añadas ni borres nodos ni cambies variables o temas. Otros hallazgos se informan sin modificarlos. Comprueba el resultado con una captura.",
    edits: [{ id: "skill-review-date", props: { width: 240 } }],
  },
];
