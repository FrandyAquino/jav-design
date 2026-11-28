export interface Delivery<T> {
  ref: string;
  tray: string;
  threadId?: string;
  launch?: boolean;
  payload: T;
}
export type DeliveryRecord<T> = Delivery<T> & { status: 'pending' | 'unknown' | 'rejected'; message?: string };

/** El recibo pertenece al envío, no al montaje del compositor. Nunca repite una escritura. */
export function createDeliveryLedger<T>(effects: { release: (entry: Delivery<T>) => void; recover: (entry: Delivery<T>, explicit: boolean) => boolean }) {
  let entries: readonly DeliveryRecord<T>[] = [];
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach(listener => listener());
  const remove = (ref: string) => { entries = entries.filter(entry => entry.ref !== ref); emit(); };
  const recover = (ref: string, explicit = true): boolean => {
    const entry = entries.find(value => value.ref === ref);
    if (!entry || entry.status === 'pending' || !effects.recover(entry, explicit)) return false;
    remove(ref); return true;
  };
  return {
    getSnapshot: () => entries,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    track(entry: Delivery<T>) {
      if (entries.some(value => value.ref === entry.ref)) throw new Error('El envío ya está registrado');
      entries = [...entries, { ...entry, status: 'pending' }]; emit();
    },
    accept(ref: string, threadId?: string, launch = false) {
      const entry = entries.find(value => value.ref === ref);
      if (!entry || !!entry.launch !== launch || (entry.threadId && threadId !== entry.threadId)) return;
      effects.release(entry); remove(ref);
    },
    reject(ref: string, message: string) {
      if (!entries.some(entry => entry.ref === ref)) return;
      entries = entries.map(entry => entry.ref === ref ? { ...entry, status: 'rejected', message } : entry);
      if (!recover(ref, false)) emit();
    },
    expire(ref: string) {
      if (!entries.some(entry => entry.ref === ref && entry.status === 'pending')) return;
      entries = entries.map(entry => entry.ref === ref ? { ...entry, status: 'unknown', message: 'No se recibió confirmación. El agente podría haber recibido el mensaje.' } : entry); emit();
    },
    connectionLost() {
      if (!entries.some(entry => entry.status === 'pending')) return;
      entries = entries.map(entry => entry.status === 'pending' ? { ...entry, status: 'unknown', message: 'Conexión perdida antes de confirmar. No se reenviará automáticamente.' } : entry); emit();
    },
    recover,
    dismiss(ref: string) {
      const entry = entries.find(value => value.ref === ref);
      if (!entry || entry.status === 'pending') return;
      effects.release(entry); remove(ref);
    },
  };
}
