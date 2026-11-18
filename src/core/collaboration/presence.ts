/** Presencia efímera; nunca forma parte del documento ni de una exportación. */
export interface HumanPeer {
  id: string;
  name: string;
  color: number;
  docId: string | null;
  pageId: string | null;
  cursor: { x: number; y: number } | null;
  selection: string[];
}
export const HUMAN_COLORS = ['#2563eb', '#9333ea', '#db2777', '#059669', '#d97706', '#0891b2'] as const;
export const humanName = (value: unknown): string => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40) || 'Persona' : 'Persona';
