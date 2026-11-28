import { createContext, useContext } from "react";

/** Solo presencia visual; los borradores y solicitudes siguen en los stores existentes. */
export const AssetDialogPresence = createContext<{ open: boolean; onExitComplete: () => void } | null>(null);
export const useAssetDialogPresence = () => useContext(AssetDialogPresence);
