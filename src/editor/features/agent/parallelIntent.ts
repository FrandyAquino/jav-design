/**
 * «Haz 3 variantes», «que 6 agentes se repartan la landing»: el compositor prepara el lanzador con lo que pide el
 * texto, sin abrir ningún menú. Solo cuentan peticiones claras (verbo + número + nombre); «una tarjeta con 3
 * variantes de precio» es contenido, no un encargo en paralelo. Puro: el compositor decide si lo aplica.
 */
import { MAX_GROUP_AGENTS } from "../../../core/agents/group.ts";
import type { VariantAxis } from "../../../core/agents/variants.ts";
import { foldText } from "../../../core/model/text.ts";

export interface ParallelIntent {
  /** `variants`: propuestas distintas; `split`: un solo diseño repartido. */
  kind: "variants" | "split";
  count: number;
  axis: VariantAxis;
  /** El texto lo dice sin dudas. Si no (una negación delante, «pon 3 agentes» como contenido), solo se ofrece. */
  certain: boolean;
}

const WORDS: Record<string, number> = { dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, varias: 3, varios: 3, two: 2, three: 3, four: 4, five: 5, six: 6, several: 3 };
const NUMBER = `(\\d{1,2}|${Object.keys(WORDS).join("|")})`;
const ASK = "(?:haz(?:me)?|hacer(?:me)?|haga(?:s|n)?|crea(?:me|r|rme)?|dame|genera(?:me|r)?|disena(?:me|r)?|quiero|necesito|prueba|explora|propon(?:me)?|ensename|muestrame|saca(?:me)?|make|create|give me|generate|show me|explore|design|i want)";
const PROPOSAL = "(?:variantes|variaciones|versiones|propuestas|alternativas|variants|variations|versions|alternatives)";
// Lo que convierte «3 versiones» en contenido de la pantalla y no en propuestas del diseño.
const CONTENT = "(?!\\s+(?:de|del|of)\\s+(?:color|talla|precio|producto|tamano|plan|idioma|app|software|size|price|product)s?\\b)";
const VARIANTS = new RegExp(`\\b${ASK}\\s+(?:(?:unas|como|otras|me|the|some)\\s+)?${NUMBER}\\s+(?:\\p{L}+\\s+)?${PROPOSAL}\\b${CONTENT}`, "u");
const AGENTS = new RegExp(`\\b(?:con|usa(?:ndo)?|usar|invoca(?:r)?|lanza(?:r)?|pon|entre|que|quiero|necesito|with|use|launch|spawn)\\s+(?:a\\s+)?(?:los\\s+|the\\s+)?${NUMBER}\\s+(?:sub)?agent(?:e)?s\\b(?!\\s+(?:de|del|of|activ|conectad|disponible|en linea|online|inmobiliari|comercial|active|available))`, "u");

const countOf = (raw: string): number => Math.min(MAX_GROUP_AGENTS, WORDS[raw] ?? Number(raw));

/** Qué cambia: «de estilo», «de layout»; sin decirlo, creativas. */
const axisOf = (text: string): VariantAxis =>
  /\b(?:de|en|in)\s+(?:layout|disposicion|composicion|estructura)\b/.test(text) ? "layout" : /\b(?:de|en|in)\s+(?:estilo|style|estetica)\b/.test(text) ? "style" : "creative";

/** «con un solo agente»: manda sobre el número de propuestas, salvo que hable de uno por propuesta. */
const SINGLE = /\b(?:(?:con|usa(?:ndo)?|por|with|using|use)\s+(?:un|1|one|a)(?:\s+(?:solo|unico|mismo|single))?|un\s+(?:solo|unico|mismo)|el\s+mismo|solo\s+un|(?:a|one)\s+single|the\s+same)\s+agent(?:e)?\b/;
const ONE_PROPOSAL = "(?:una?|one|variante|variacion|version|propuesta|alternativa|variant|variation|alternative)";
/** Un agente por propuesta: «cada una con un agente», «un agente por variante». «Cada tarjeta» habla del contenido. */
const EACH = new RegExp(`\\b(?:cada|each|every)\\s+${ONE_PROPOSAL}\\b[^.;,]*\\bagent|\\bagent(?:e)?\\s+(?:(?:distint[oa]|diferente|propio|nuevo|aparte|separado)\\s+)?(?:por|per|(?:para|for|en|on)\\s+(?:cada|each|every))\\s+(?:cada\\s+)?${ONE_PROPOSAL}\\b`);

/** Lo que va entre comillas o como código es texto del diseño, no una orden. */
const QUOTED = /«[^»]*»|“[^”]*”|"[^"]*"|`[^`]*`|(?<![\p{L}\p{N}])['‘][^'’\n]*['’](?![\p{L}\p{N}])/gu;
const NEGATED = /\b(?:no|nunca|jamas|tampoco|sin|evita(?:r)?|not|never|without|avoid|don['’]?t|dont)\b[^,.;:!?]*$/;

export function parallelIntent(raw: string): ParallelIntent | null {
  const text = foldText(raw.slice(0, 2_000).replace(QUOTED, " … ").replace(/\n+/g, ". ")).replace(/\s+/g, " ");
  const agents = AGENTS.exec(text);
  const variants = VARIANTS.exec(text);
  const count = countOf((agents ?? variants)?.[1] ?? "0");
  if (count < 2 || (!agents && SINGLE.test(text) && !EACH.test(text))) return null;
  // «6 agentes que me creen variantes»: el número es de agentes, pero lo que se pide son propuestas.
  const proposals = !!variants || (!!agents && new RegExp(`\\b${PROPOSAL}\\b${CONTENT}`, "u").test(text) && !/\b(?:repart|divid|split)/.test(text));
  const found = (agents ?? variants)!;
  const certain = !NEGATED.test(text.slice(0, found.index)) && !(agents && !variants && /^pon\b/.test(agents[0]));
  return { kind: proposals ? "variants" : "split", count, axis: axisOf(text), certain };
}
