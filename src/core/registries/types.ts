import type { JavDocument, JavNode, ThemeAxis, Variable } from '../model/types.ts';

/** Contrato interno acotado; nunca devuelve credenciales ni instrucciones del proveedor. */
export interface RegistryFile { path: string; type: string; content?: string; target?: string }
export interface RegistryItem {
  name: string; type: string; title?: string; description?: string; author?: string;
  categories?: string[]; files?: RegistryFile[]; registryDependencies?: string[];
  dependencies?: string[]; devDependencies?: string[];
  cssVars?: { light?: Record<string, string>; dark?: Record<string, string>; theme?: Record<string, string> };
  css?: Record<string, unknown>; tailwind?: Record<string, unknown>;
  meta?: Record<string, unknown>; docs?: string; license?: string;
}
export interface RegistryCatalog {
  name: string; homepage?: string; items: RegistryItem[];
  include?: string[]; pagination?: { total: number; offset: number; limit: number; hasMore: boolean };
}
export interface RegistryOrigin { id: string; name: string; url: string; namespace?: string; template?: string }
export interface ResolvedRegistryItem { url: string; namespace?: string; revision?: string; item: RegistryItem; hash: string; dependencyHash: string; dependencyUrls: string[] }
export interface RegistryGraph { roots: string[]; items: ResolvedRegistryItem[]; hash: string; warnings: string[] }
export type RegistryCompatibility = 'compatible' | 'partial' | 'unsupported';
export interface RegistrySample { exportName: string; props: Record<string, unknown>; theme: 'light' | 'dark'; originalPreview: string; componentId: string }
export interface RegistryConversion {
  url: string; name: string; hash: string; dependencyHash: string;
  compatibility: RegistryCompatibility; reasons: string[]; samples: RegistrySample[];
  nodes: JavNode[]; variables: Record<string, Variable>; themes: ThemeAxis[];
  coverage: { nativeNodes: number; nativeTexts: number; nativeVectors: number; missingAssets: number; omittedFeatures: string[] };
}
export interface RegistryConvertedKit { document: JavDocument; items: RegistryConversion[]; hash: string; converterVersion: string }
export type RegistryResolution = 'local' | 'remote' | 'both';
export interface RegistryConflict { id: string; kind: 'component' | 'variable' | 'theme' | 'structure'; name: string; reason: string }
export interface RegistryMergeResult { document: JavDocument; conflicts: RegistryConflict[]; changed: boolean; warnings: string[] }
export type RegistryPolicy = 'notify' | 'automatic' | 'paused';
