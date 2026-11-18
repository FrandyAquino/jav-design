import { lazy, Suspense, useCallback, useState } from 'react';
import { Popover } from '../../ui/Popover.tsx';
import { useEditor } from '../../state/store.ts';
import { requestPlugin, requestBranch, openDocument } from '../../services/net.ts';
const Branches = lazy(() => import("../branches/BranchesDialog.tsx"));
const People = lazy(() => import('./PeoplePanel.tsx'));
const Plugins = lazy(() => import('../plugins/PluginsPanel.tsx').then(m => ({ default: m.PluginsPanel })));
export default function CollaborationMenu() {
  const [panel, setPanel] = useState<'people' | 'plugins' | 'branches' | null>(null);
  const docId = useEditor(s => s.docId);
  const close = useCallback(() => setPanel(null), []);
  return <>
    <Popover trigger={() => <button aria-label="Colaboración" className="rounded px-2 py-1 text-xs text-muted hover:bg-field">Colaboración</button>}>
      {dismiss => <div className="w-48 p-1" role="menu">
        <button role="menuitem" className="w-full rounded p-2 text-left text-sm hover:bg-field" onClick={() => { dismiss(); setPanel('branches'); }}>Ramas de documento</button>
        <button role="menuitem" className="w-full rounded p-2 text-left text-sm hover:bg-field" onClick={() => { dismiss(); setPanel('people'); }}>Personas</button>
        <button role="menuitem" className="w-full rounded p-2 text-left text-sm hover:bg-field" onClick={() => { dismiss(); setPanel('plugins'); }}>Plugins</button>
      </div>}
    </Popover>
    <Suspense fallback={<span className="sr-only" role="status">Abriendo colaboración…</span>}>
      {panel === 'branches' && <Branches key={docId} docId={docId} request={requestBranch} onOpen={openDocument} onClose={close} />}
      {panel === 'people' && <People close={close} />}
      {panel === 'plugins' && <Plugins key={docId} docId={docId} close={close} request={requestPlugin} />}
    </Suspense>
  </>;
}
