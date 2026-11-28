import { useState, useSyncExternalStore } from 'react';
import { AlertCircle, LoaderCircle } from 'lucide-react';
import { deliveries } from './deliveries.ts';
import { dismissQueueOperation, reviewUnknownQueueOperation, useQueueOperations } from './queueRecovery.ts';

/** Estado local de transporte; nunca se presenta un timeout como éxito ni se vuelve a enviar. */
export function DeliveryNotice({ tray }: { tray: string }) {
  const entries = useSyncExternalStore(deliveries.subscribe, deliveries.getSnapshot);
  const operations = useQueueOperations(state => state.operations);
  const [blocked, setBlocked] = useState('');
  const mine = entries.filter(entry => entry.tray === tray);
  const queue = Object.values(operations).filter(entry => entry.threadId === tray);
  if (!mine.length && !queue.length) return null;
  return <div className="flex flex-col gap-2 px-3 pt-2 text-[11px] leading-relaxed" aria-label="Estado de entrega">
    {mine.map(entry => <div key={entry.ref} className="flex items-start gap-2 rounded-md border border-line bg-field px-2.5 py-2">
      {entry.status === 'pending' ? <LoaderCircle size={13} aria-hidden className="mt-0.5 shrink-0 animate-spin motion-reduce:animate-none text-muted" /> : <AlertCircle size={13} aria-hidden className="mt-0.5 shrink-0 text-role-critic" />}
      <div className="min-w-0 flex-1">
        <p role="status">{entry.status === 'pending' ? 'Esperando confirmación del servidor…' : entry.message}</p>
        {entry.status !== 'pending' && <>
          <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-muted">{entry.payload.text}</p>
          {entry.status === 'unknown' && <p className="mt-1 text-muted">Comprueba la conversación antes de volver a enviarlo.</p>}
          <div className="mt-1 flex gap-3">
            <button className="text-fg underline underline-offset-2" onClick={() => { if (!deliveries.recover(entry.ref)) setBlocked('Libera espacio en los adjuntos o quita la skill actual para recuperar este mensaje sin perder datos.'); else setBlocked(''); }}>Añadir al borrador</button>
            <button className="text-muted hover:text-fg" onClick={() => deliveries.dismiss(entry.ref)}>Descartar recuperación</button>
          </div>
        </>}
      </div>
    </div>)}
    {queue.map(entry => <div key={entry.key} className="rounded-md border border-line bg-field px-2.5 py-2">
      <p role="status">{entry.status === 'pending' ? 'Confirmando cambio de cola…' : entry.message}</p>
      {entry.status === 'unknown' ? <button className="mt-1 underline underline-offset-2" onClick={() => reviewUnknownQueueOperation(entry.key)}>He revisado el estado de la cola</button> : entry.status === 'rejected' && <button className="mt-1 text-muted hover:text-fg" onClick={() => dismissQueueOperation(entry.key)}>Cerrar aviso</button>}
    </div>)}
    {blocked && <p role="alert" className="text-danger">{blocked}</p>}
  </div>;
}
