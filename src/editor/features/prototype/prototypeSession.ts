import { activePrototypeFrame, prototypeHotspots, prototypeStart, prototypeStep, type PrototypeLink, type PrototypeState } from "../../../core/model/prototype.ts";
import type { JavDocument } from "../../../core/model/types.ts";

/** Session owns timers and a generation token, including callbacks already queued at cancellation. */
export class PrototypeSession {
  state: PrototypeState;
  private generation = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  constructor(readonly doc: JavDocument, readonly start: string, private changed: (s: PrototypeState) => void,
    private schedule = setTimeout, private unschedule = clearTimeout) {
    this.state = prototypeStart(doc, start);
  }
  enter(): void {
    this.cancel();
    const token = this.generation;
    for (const node of prototypeHotspots(this.doc, activePrototypeFrame(this.state))) {
      const link = node.prototype?.find((l) => l.trigger === "afterDelay");
      if (link) this.timers.push(this.schedule.call(globalThis, () => { if (this.generation === token) this.act(link); }, link.delayMs));
    }
  }
  act(link: PrototypeLink): void {
    const next = prototypeStep(this.doc, this.state, link);
    if (next === this.state) return;
    this.state = next; this.enter(); this.changed(next);
  }
  restart(): void { this.state = prototypeStart(this.doc, this.start); this.enter(); this.changed(this.state); }
  cancel(): void { this.generation++; this.timers.forEach((id) => this.unschedule.call(globalThis, id)); this.timers = []; }
}
