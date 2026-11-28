import { lazy, Suspense } from 'react';
import { useEditor } from '../../state/store.ts';
import { requestPlugin, requestBranch, openDocument } from '../../services/net.ts';
const Branches = lazy(() => import("../branches/BranchesDialog.tsx"));
const People = lazy(() => import('./PeoplePanel.tsx'));
const Plugins = lazy(() => import('../plugins/PluginsPanel.tsx').then(m => ({ default: m.PluginsPanel })));
export type CollaborationPanelKind = 'people' | 'plugins' | 'branches';

/** Controlado por la cabecera para que cerrar un menú no destruya un diálogo activo. */
export function CollaborationPanels({ panel, close }: { panel: CollaborationPanelKind | null; close: () => void }) {
  const docId = useEditor(s => s.docId);
  return <Suspense fallback={<span className="sr-only" role="status">Abriendo colaboración…</span>}>
    {panel === 'branches' && <Branches key={docId} docId={docId} request={requestBranch} onOpen={openDocument} onClose={close} />}
    {panel === 'people' && <People close={close} />}
    {panel === 'plugins' && <Plugins key={docId} docId={docId} close={close} request={requestPlugin} />}
  </Suspense>;
}
