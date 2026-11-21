import type { RegistryCatalog, RegistryItem, RegistryOrigin, RegistryPolicy } from '../../../core/registries/types.ts';
export interface CatalogView extends RegistryCatalog { url: string; individual: boolean; itemUrls: Record<string, string> }
export interface OriginView extends RegistryOrigin { configured: boolean; credentialOrigin: string; policy: RegistryPolicy }
export const REGISTRY_BUTTON = 'rounded-md border border-line px-3 py-1.5 text-xs text-fg transition-colors hover:bg-field disabled:cursor-not-allowed disabled:opacity-40';
export const REGISTRY_INPUT = 'min-w-0 rounded-md border border-line bg-field px-2 py-2 text-xs text-fg';
export function registrySelection(values: string[]): string[] {
  const unique = [...new Set(values)];
  if (unique.length > 64) throw new Error('Selecciona como máximo 64 elementos por importación.');
  if (!unique.length) throw new Error('Selecciona al menos un elemento.');
  return unique;
}
export function registryEstimate(items: RegistryItem[]) {
  return { items: items.length, files: items.reduce((sum, item) => sum + (item.files?.length ?? 0), 0), registryDependencies: new Set(items.flatMap(item => item.registryDependencies ?? [])).size, packages: new Set(items.flatMap(item => [...(item.dependencies ?? []), ...(item.devDependencies ?? [])])).size };
}
export const compatibilityLabel = { compatible: 'Compatible', partial: 'Parcial · revisar', unsupported: 'No compatible' } as const;
