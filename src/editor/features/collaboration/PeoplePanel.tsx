import { useEffect, useRef, useState } from 'react';
import { HUMAN_COLORS, humanName } from '../../../core/collaboration/presence.ts';
import { useHumanPresence } from '../../state/humanPresence.ts';
import { joinHuman } from '../../services/net.ts';
import { DialogClose } from '../../ui/DialogClose.tsx';

export default function PeoplePanel({ close }: { close: () => void }) {
  const peers = useHumanPresence(s => s.peers), self = useHumanPresence(s => s.self);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); dialog.current?.querySelector('input')?.focus(); }, []);
  const [name, setName] = useState(() => peers.find(p => p.id === self)?.name ?? 'Persona');
  return <dialog ref={dialog} aria-label="Personas" onCancel={close} className="m-auto w-[min(420px,94vw)] rounded-xl border border-line bg-panel p-5 text-fg shadow-xl backdrop:bg-black/50">
      <div className="mb-4 flex items-center justify-between"><h2 className="text-sm font-semibold">Personas</h2><DialogClose label="Cerrar personas" onClose={close} /></div>
      <p className="mb-3 text-xs text-muted">Sesión local en este equipo. Abre otra ventana del editor para trabajar juntos. El documento activo y el historial de deshacer son compartidos; página, cámara y selección son personales.</p>
      <form onSubmit={e => { e.preventDefault(); const next = humanName(name); setName(next); try { sessionStorage.setItem('jav.person.name', next); } catch {} joinHuman(next); }} className="mb-4 flex gap-2">
        <input aria-label="Tu nombre" maxLength={40} value={name} onChange={e => setName(e.target.value)} className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-field px-3 text-[13px] focus-visible:border-focus" />
        <button type="submit" className="h-9 rounded-lg bg-accent px-3 text-[13px] font-medium text-white">Guardar</button>
      </form>
      <ul className="space-y-2">{peers.map(p => <li key={p.id} className="flex items-center gap-2 text-sm"><span className="size-2 rounded-full" style={{ background: HUMAN_COLORS[p.color % 6] }} />{p.name}{p.id === self ? ' (tú)' : ''}</li>)}</ul>
      {!self && <p className="text-sm text-muted">Sin conexión.</p>}
      <p className="mt-4 text-xs text-muted">Los lotes se aplican en orden. Si dos personas cambian el mismo campo, prevalece el último cambio aceptado. El nombre no verifica identidad.</p>
  </dialog>;
}
