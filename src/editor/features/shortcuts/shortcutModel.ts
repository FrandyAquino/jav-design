import { foldText } from "../../../core/model/text.ts";
import { formatShortcut } from "../../ui/tooltipModel.ts";
import { shortcutCatalog } from "./shortcutCatalog.ts";

const toolNames: Record<string, string> = {
  R: "Rect.", T: "Texto", I: "Interac.", O: "Elipse", P: "Pluma", F: "Frame", H: "Mano",
  K: "Escala", L: "Línea", Shift: "+L flecha", Z: "Zoom", V: "Selec.", N: "Nota", Space: "Mover lienzo",
};

function normalizedKeys(value: string) {
  // El último + de «Ctrl++» o «⌘+» es una tecla, no un separador.
  const text = foldText(value).trim().replace(/\+$/, " plus").replace(/-$/, " minus");
  // Ctrl equivale a ⌘ salvo cuando ambos forman parte del mismo acorde de Mac (⌃⌘M).
  const hasCommand = /⌘|\b(cmd|command|comando|meta)\b/.test(text);
  return text
    .replace(/\b(ctrl|control)\b/g, hasCommand ? " control " : " meta ")
    .replace(/⌃/g, " control ")
    .replace(/⌘|\b(cmd|command|comando|meta)\b/g, " meta ")
    .replace(/⌥|\b(option|opcion|alt)\b/g, " alt ")
    .replace(/⇧|\b(mayus|shift)\b/g, " shift ")
    .replace(/⌫|\b(retroceso|backspace|supr)\b/g, " backspace ")
    .replace(/↵|\b(intro|enter)\b/g, " enter ")
    .replace(/\b(esc|escape)\b/g, " escape ")
    .replace(/\b(espacio|space)\b/g, " space ")
    .trim().split(/[+\s]+/).filter(Boolean).sort().join(" ");
}

export interface Shortcut {
  title: string;
  label: string;
  detail?: string;
  chips: { text: string; keys: string[]; combo: string }[];
  words: string;
}
interface Group { title: string; items: Shortcut[] }
function index(groups: Group[]) {
  return { groups, total: groups.reduce((n, group) => n + group.items.length, 0) };
}
type Index = ReturnType<typeof index>;

/** Ambas vistas comparten las mismas acciones. Al escribir solo se filtran cadenas ya normalizadas. */
export function indexShortcuts(mac: boolean) {
  const { groups, extra } = shortcutCatalog(mac);
  function prepare({ title, items }: typeof groups[number]): Group {
    return { title, items: items.map(([label, bindings, detail]) => {
      const chips = bindings.map(binding => {
        const { text, keys } = typeof binding === "string"
          ? { text: formatShortcut(binding, mac), keys: binding.split("+") } : binding;
        const physical = mac ? keys : keys.map(key => key === "Control" ? "Meta" : key);
        return { text, keys: physical, combo: normalizedKeys(text) };
      });
      return { label, detail, chips, title, words: foldText([label, detail, ...chips.map(chip => chip.text)].join(" ")) };
    }) };
  }
  const main = groups.map(prepare);
  const full = main.map((group, i) => {
    const more = groups[i]!.more;
    if (!more) return group;
    const tail = prepare({ title: group.title, items: more });
    return { title: group.title, items: [...group.items, ...tail.items] };
  });
  return { main: index(main), full: index([...full, ...extra.map(prepare)]) };
}

const specialKeys = new Set(["shift", "meta", "control", "alt", "space", "enter", "escape", "backspace"]);
const zoomCombos = new Set(["meta plus", "meta minus"]);
export const isZoomShortcut = (query: string) => /[+-]$/.test(query) && zoomCombos.has(normalizedKeys(query));

export function findShortcuts(index: Index, query: string) {
  const token = query.trim().toLowerCase();
  const term = foldText(token);
  // La Ñ es una tecla distinta aunque se ignoren las tildes al buscar una acción.
  const combination = token === "ñ" ? token : normalizedKeys(query);
  const single = /^[a-zñ]$/.test(token) || specialKeys.has(combination);
  const groups = index.groups.map(group => {
    const items = term ? group.items.filter(item => single
      ? item.chips.some(chip => chip.keys.some(key => key.toLowerCase() === combination))
      : (!zoomCombos.has(combination) && item.words.includes(term)) || (!!combination && item.chips.some(chip => chip.combo === combination))
    ) : group.items;
    return { title: group.title, items, total: group.items.length };
  });
  return { groups, count: groups.reduce((n, group) => n + group.items.length, 0), combination, single };
}

const modifiers = new Set(["Alt", "Meta", "Shift", "Control"]);
export function highlightedKeys(actions: Shortcut[], search: ReturnType<typeof findShortcuts>) {
  const keys = new Map<string, string>();
  for (const action of actions) {
    const exact = search.combination ? action.chips.filter(chip => chip.combo === search.combination) : [];
    const relevant = exact.length ? exact : search.single
      ? action.chips.filter(chip => chip.keys.some(key => key.toLowerCase() === search.combination))
      : action.chips;
    for (const chip of relevant) {
      for (const key of chip.keys) {
        if (keys.has(key)) continue;
        const tool = action.title === "Herramientas" && toolNames[key];
        const label = action.label.split(/,\s*| · /)[action.chips.indexOf(chip)] ?? action.label;
        keys.set(key, tool || (modifiers.has(key) ? "mantén" : label.split(" ")[0]!));
      }
    }
  }
  return keys;
}

export function shortcutHint(action: Shortcut) {
  return action.detail || `${action.chips.map(chip => chip.text).join(" · ")} — ${action.label}`;
}

export function suggestionsFor(index: Index, query: string) {
  const tools = index.groups[0]!.items;
  const tokens = foldText(query).split(/\s+/).filter(word => word.length > 1);
  const near = index.groups.flatMap(group => group.items).filter(item => tokens.some(word => item.words.includes(word)));
  return [...new Set([...near, ...tools.slice(-3).reverse()])].slice(0, 3);
}
