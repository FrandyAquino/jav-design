import { randomUUID } from 'node:crypto';
import { humanName, type HumanPeer } from '../../core/collaboration/presence.ts';
import { walk } from '../../core/model/tree.ts';
import { findResolved } from '../../core/render/resolve.ts';
import type { JavDocument } from '../../core/model/types.ts';

/** Las claves son conexiones, jamás identidades elegidas por el cliente. */
export class HumanPresence {
  private peers = new Map<object, HumanPeer>();
  private rates = new Map<object, { at: number; count: number }>();
  private indexed?: { doc: JavDocument; pages: Map<string, string> };
  private selections = new Map<object, { doc: JavDocument; page: string; key: string; ids: string[] }>();
  private selected(owner: object, raw: unknown, page: string, doc: JavDocument): string[] {
    const candidates = Array.isArray(raw) ? raw.slice(0, 100).filter((id): id is string => typeof id === 'string' && id.length <= 256) : [];
    const key = JSON.stringify(candidates), cached = this.selections.get(owner);
    if (cached?.doc === doc && cached.page === page && cached.key === key) return [...cached.ids];
    if (this.indexed?.doc !== doc) {
      const pages = new Map<string, string>();
      for (const p of doc.pages) walk(p.children, node => { pages.set(node.id, p.id); });
      this.indexed = { doc, pages };
    }
    const ids = [...new Set(candidates)].filter(id => this.indexed!.pages.get(id.split('/')[0]) === page && (!id.includes('/') || !!findResolved(doc, id)));
    this.selections.set(owner, { doc, page, key, ids });
    return ids;
  }
  setPage(owner: object, docId: string, pageId: string, doc: JavDocument) {
    const peer = this.peers.get(owner);
    if (!peer) return;
    if (!doc.pages.some(p => p.id === pageId && !p.library)) throw new Error('La página ya no existe.');
    peer.docId = docId; peer.pageId = pageId; peer.cursor = null; peer.selection = [];
    this.selections.delete(owner); this.changed();
  }
  setSelection(owner: object, raw: unknown, docId: string, doc: JavDocument) {
    const peer = this.peers.get(owner);
    if (!peer || peer.docId !== docId || !peer.pageId) return;
    peer.selection = this.selected(owner, raw, peer.pageId, doc); this.changed();
  }
  constructor(private changed: () => void) {}
  list(): HumanPeer[] { return [...this.peers.values()].map(p => ({ ...p, selection: [...p.selection], cursor: p.cursor && { ...p.cursor } })); }
  get(owner: object) { return this.peers.get(owner); }
  join(owner: object, name: unknown): HumanPeer {
    const existing = this.peers.get(owner);
    if (!existing && this.peers.size >= 32) throw new Error('Ya hay 32 personas conectadas.');
    const peer: HumanPeer = existing ?? { id: randomUUID(), name: '', color: this.peers.size % 6, docId: null, pageId: null, cursor: null, selection: [] };
    peer.name = humanName(name);
    this.peers.set(owner, peer);
    this.changed();
    return peer;
  }
  update(owner: object, raw: Record<string, unknown>, docId: string, doc: JavDocument) {
    const peer = this.peers.get(owner);
    if (!peer || raw.docId !== docId || typeof raw.pageId !== 'string' || !doc.pages.some(p => p.id === raw.pageId && !p.library)) return;
    const now = Date.now(), rate = this.rates.get(owner);
    if (rate && now - rate.at < 1000) { if (++rate.count > 30) return; }
    else this.rates.set(owner, { at: now, count: 1 });
    peer.docId = docId;
    peer.pageId = raw.pageId;
    const cursor = raw.cursor as { x?: unknown; y?: unknown } | null;
    peer.cursor = cursor && typeof cursor.x === 'number' && typeof cursor.y === 'number' && Number.isFinite(cursor.x) && Number.isFinite(cursor.y) && Math.abs(cursor.x) <= 1e7 && Math.abs(cursor.y) <= 1e7 ? { x: cursor.x, y: cursor.y } : null;
    peer.selection = this.selected(owner, raw.selection, raw.pageId, doc);
    this.changed();
  }
  clearDocument() {
    this.selections.clear(); this.indexed = undefined;
    for (const p of this.peers.values()) { p.docId = null; p.pageId = null; p.selection = []; p.cursor = null; }
    this.changed();
  }
  remove(owner: object) { this.rates.delete(owner); this.selections.delete(owner); if (this.peers.delete(owner)) this.changed(); }
}
