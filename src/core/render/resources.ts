import type { JavDocument } from '../model/types.ts';

/** Recursos del estilo. No expone páginas ni componentes: resolver instancias necesita el documento completo. */
export type RenderResources = Readonly<Pick<JavDocument, 'variables' | 'themes'>>;
