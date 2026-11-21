import { createContext, useContext } from "react";
import { defaultModes } from "../../../core/render/theme.ts";
import type { ThemeModes } from "../../../core/model/types.ts";
import { useRenderDocumentState } from "../../state/renderStore.ts";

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
  const themes = useRenderDocumentState((s) => inherited ? undefined : s.doc?.themes);
  return inherited ?? defaultModes({ themes });
}
