import { safeBaseName } from "../model/safe.ts";

export const FILE_FORMATS = { png: "PNG", jpeg: "JPEG", webp: "WebP", svg: "SVG", pdf: "PDF" } as const;
export const FILE_SCALES = [0.5, 1, 2, 3, 4] as const;
export const MAX_FILE_SIDE = 4000;
export type FileFormat = keyof typeof FILE_FORMATS;
export type ExportSize = { kind: "scale" | "width" | "height"; value: number };
export type FileVariant = { format: FileFormat; size: ExportSize };
export type CodeFileFormat = "html" | "react" | "theme";
export type FileTarget = { id?: string; page: string; name: string; width?: number; height?: number };

const extension: Record<FileFormat, string> = { png: "png", jpeg: "jpg", webp: "webp", svg: "svg", pdf: "pdf" };
const codeExtension = { html: "html", react: "tsx", theme: "theme.css" } as const;

export function windowsSafeBase(base: string): string {
  return /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(base) ? `_${base}` : base;
}

export function outputScale(size: ExportSize, width: number, height: number) {
  if (!Number.isFinite(size.value) || size.value <= 0) throw new Error("El tamaño de exportación debe ser mayor que cero");
  return size.kind === "scale" ? size.value : size.value / Math.max(1, size.kind === "width" ? width : height);
}

export function outputDimensions(size: ExportSize, width: number, height: number) {
  const requested = outputScale(size, width, height);
  const scale = Math.min(requested, MAX_FILE_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), reduced: scale < requested };
}

export function newExportNames() {
  const used = new Set<string>();
  return (name: string, variant?: FileVariant | CodeFileFormat) => {
    const base = windowsSafeBase(safeBaseName(name, "capa"));
    const size = typeof variant === "object" ? variant.size : undefined;
    // Un SVG no tiene píxeles: «@2x» en su nombre no significaría nada (el PDF sí: sus páginas son imágenes).
    const vector = typeof variant === "object" && variant.format === "svg";
    const suffix = !size || size.kind === "scale" && (vector || size.value === 1) ? ""
      : size.kind === "scale" ? `@${size.value}x` : `@${size.value}${size.kind === "width" ? "w" : "h"}`;
    const ending = `${suffix}.${typeof variant === "string" ? codeExtension[variant] : variant ? extension[variant.format] : "zip"}`;
    let candidate = base + ending;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})${ending}`;
    used.add(candidate.toLowerCase());
    return candidate;
  };
}

export type ExportProgress = { name: string; status: "running" | "done" | "failed"; message?: string };
export async function renderExportItems<T, R>(
  items: readonly { name: string; value: T }[],
  render: (value: T) => Promise<{ result: R; message?: string }>,
  report: (update: ExportProgress, index: number) => void,
  signal: AbortSignal,
): Promise<R[]> {
  const results: R[] = [];
  for (const [index, item] of items.entries()) {
    signal.throwIfAborted();
    report({ name: item.name, status: "running" }, index);
    try {
      const { result, message } = await render(item.value);
      signal.throwIfAborted();
      results.push(result);
      report({ name: item.name, status: "done", message }, index);
    } catch (error) {
      signal.throwIfAborted();
      report({ name: item.name, status: "failed", message: error instanceof Error ? error.message : String(error) }, index);
    }
  }
  return results;
}
