export interface NativeProcessRow { pid: number; parent: number; command: string; started: string }
/** La ruta del ejecutable no acredita propiedad: otras ventanas pueden usar el mismo paquete. */
export function nativeOwnedProcesses(rows: readonly NativeProcessRow[], known: ReadonlyMap<number, NativeProcessRow>, temporaryDirectory: string): NativeProcessRow[] {
  const ids = new Set(rows.filter(row => {
    const prior = known.get(row.pid);
    return prior?.command === row.command && prior.started === row.started || row.command.includes(temporaryDirectory + '/');
  }).map(row => row.pid));
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) if (ids.has(row.parent) && !ids.has(row.pid)) { ids.add(row.pid); changed = true; }
  }
  return rows.filter(row => ids.has(row.pid));
}
