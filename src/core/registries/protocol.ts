import type { JavDocument } from '../model/types.ts';
import type { RegistryCompatibility, RegistryConflict, RegistryPolicy } from './types.ts';
export interface RegistryPreviewView {
  token: string; subscriptionId?: string; hash: string; name: string; document: JavDocument;
  items: { name: string; url: string; compatibility: RegistryCompatibility; reasons: string[]; preview?: string; componentId?: string; author?: string; license?: string; dependencies?: string[]; nodes: number }[];
  conflicts: RegistryConflict[]; warnings: string[]; changed: boolean;
  consumers: { docId: string; name: string; conflicts: RegistryConflict[]; error?: string; changed: boolean }[];
}
export interface RegistrySubscriptionView {
  id: string; name: string; url: string; docId: string; libraryId: string;
  policy: RegistryPolicy; installedHash: string; availableHash?: string; pinnedHash?: string;
  lastCheckedAt?: string; error?: string; revision: number;
}
