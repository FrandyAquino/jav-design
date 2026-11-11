/** Escenarios aislados de la spec 037. Se registran con la infraestructura de Presentar; no se ejecutan al importar. */
import type { Page } from "./page.ts";
import type { S8Ctx, S8State } from "./sprint8Present.ts";

type Audience = { eval<T>(expression: string): Promise<T> };
interface Helpers {
  ctx: S8Ctx;
  createFixture(p: Page): Promise<string>;
  startSingle(p: Page): Promise<void>;
  startPresenter(p: Page): Promise<Audience | null>;
  st(about: string, run: (p: Page) => Promise<void>): S8State;
}
export function transitionStates({ ctx, createFixture, startSingle, startPresenter, st }: Helpers): Record<string, S8State> {
  const { rpc, expect, shotAs } = ctx;
  async function seed(p: Page, kind: "smart" | "fade" | "slide") {
    const id = await createFixture(p);
    await rpc("batch", { docId: id, agent: "ui-shots", ops: [
      ...[1, 2, 3].map((n) => ({ op: "update", id: `s8-${n}`, props: { layout: "none", slideTransition: { kind, durationMs: 2000 } } })),
      ...[1, 2, 3].flatMap((n) => [
        { op: "update", id: `s8-${n}-t`, props: { x: 96, y: 96 } },
        { op: "update", id: `s8-${n}-s`, props: { x: 96, y: 220 } },
      ]),
      { op: "update", id: "s8-1-b", props: { name: "Caja compartida", x: 30, y: 350, width: 100 } },
      { op: "update", id: "s8-2-b", props: { name: "Caja compartida", x: 700, y: 480, width: 400, fill: "#f36203" } },
    ] });
    await p.wait(300);
    await ctx.takeOps(p);
  }
  const next = (p: Page) => p.key("ArrowRight", "ArrowRight", 39);
  const query = `document.querySelector('[data-jav-transition]')`;
  const out: Record<string, S8State> = {};
  for (const kind of ["fade", "slide", "smart"] as const) {
    const name = `present-transition-${kind}`;
    out[name] = st(`${kind}: estado intermedio, geometría Smart y ausencia de ops`, async (p) => {
      await seed(p, kind);
      await startSingle(p);
      await next(p);
      await p.wait(350);
      const sample = await p.eval<{ kind: string; progress: number; x: number; width: number }>(`(() => { const e = ${query}; const n = e?.querySelector('[data-jav-id="s8-2-b"]'); return { kind: e?.getAttribute('data-jav-transition'), progress: Number(e?.getAttribute('data-jav-transition-progress')), x: parseFloat(n?.style.left), width: parseFloat(n?.style.width) }; })()`);
      expect(name, sample.kind === kind && sample.progress > 0 && sample.progress < 1, JSON.stringify(sample));
      if (kind === "smart") expect(name, sample.x > 30 && sample.x < 700 && sample.width > 100 && sample.width < 400, `geometría interpolada: ${JSON.stringify(sample)}`);
      await shotAs(p, `${name}-intermediate`);
      await p.wait(2100);
      expect(name, !(await p.eval<boolean>(`!!${query}`)), "limpia el árbol temporal al terminar");
      expect(name, (await ctx.takeOps(p)).length === 0, "navegar no envía ops");
    });
  }
  out["present-transition-interrupt"] = st("navegación rápida y movimiento reducido limpian la transición", async (p) => {
    const name = "present-transition-interrupt";
    await seed(p, "smart");
    await startSingle(p);
    await next(p); await p.wait(100); await next(p);
    const ids = await p.eval<string[]>(`[...${query}.querySelectorAll('[data-jav-type="frame"]')].map((e) => e.getAttribute('data-jav-id'))`);
    expect(name, ids.includes("s8-2") && ids.includes("s8-3") && !ids.includes("s8-1"), JSON.stringify(ids));
    await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await p.wait(100);
    expect(name, !(await p.eval<boolean>(`!!${query}`)), "reducir movimiento salta al final");
    await shotAs(p, name);
  });
  out["present-transition-audience"] = st("presentador y público comparten progreso; siguiente no se anima", async (p) => {
    const name = "present-transition-audience";
    await seed(p, "smart");
    const audience = await startPresenter(p);
    await next(p); await p.wait(200);
    const progress = `Number(${query}?.getAttribute('data-jav-transition-progress'))`;
    const here = await p.eval<number>(progress), there = await audience?.eval<number>(progress);
    expect(name, here > 0 && here < 1 && there !== undefined && Math.abs(here - there) < .15, `progreso ${here}/${there}`);
    expect(name, (await p.eval<number>(`document.querySelectorAll('[data-jav-transition]').length`)) === 1, "solo el escenario actual tiene transición");
    await shotAs(p, name);
  });
  return out;
}
