import { createContext, useContext } from "react";
import { defaultModes } from "../../../core/render/theme.ts";
import type { ThemeModes } from "../../../core/model/types.ts";
import { useEditor } from "../../state/store.ts";

/**
 * Modos de tema que hereda el subárbol del canvas. `null` = sin ancestro con `theme`: se usan los
 * predeterminados del documento. Solo los nodos con `theme` crean un Provider nuevo.
 */
export const ThemeModesContext = createContext<ThemeModes | null>(null);

/**
 * Modos heredados por el nodo que se pinta. `defaultModes` devuelve el mismo objeto mientras
 * `doc.themes` no cambie, así los `memo` del canvas no se rompen en cada render.
 */
export function useInheritedModes(): ThemeModes {
  const inherited = useContext(ThemeModesContext);
  const doc = useEditor((s) => s.doc);
  if (inherited) return inherited;
  return doc ? defaultModes(doc) : NO_MODES;
}

const NO_MODES: ThemeModes = Object.freeze({});
