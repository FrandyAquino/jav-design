import { GenerateImageDialog } from "./GenerateImageDialog.tsx";
import { IconDialog } from "./IconDialog.tsx";
import { ProviderSettingsDialog } from "./ProviderSettingsDialog.tsx";
import { StockPhotoDialog } from "./StockPhotoDialog.tsx";
import { VectorizePopover } from "./VectorizePopover.tsx";

/** Diálogos de assets en un solo módulo diferido (lo carga `InsertImageMenu`). */
export default function AssetDialogs({ kind }: { kind: "image" | "stock" | "icon" | "settings" | "vectorize" }) {
  if (kind === "image") return <GenerateImageDialog />;
  if (kind === "stock") return <StockPhotoDialog />;
  if (kind === "icon") return <IconDialog />;
  if (kind === "settings") return <ProviderSettingsDialog />;
  return <VectorizePopover />;
}
