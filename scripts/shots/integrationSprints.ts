import type { S8Ctx, S8State } from "./sprint8Present.ts";
export function statesIntegration(ctx: S8Ctx): Record<string, S8State> {
  return { "integration-responsive-comments": { about: "Comment pins follow ephemeral responsive root and child geometry", run: async p => {
    const name = "integration-responsive-comments";
    const { id: docId } = await ctx.rpc<{ id: string }>("createDocument", { name: "Integración responsive y comentarios", template: "blank" });
    await ctx.rpc("batch", { docId, ops: [{ op: "insert", node: { id: "web", type: "frame", width: 1440, height: 600, responsive: { enabled: true }, layout: "vertical", padding: 40, breakpoints: { mobile: { padding: 16 } }, children: [{ id: "title", type: "text", text: "Un árbol, tres perfiles", width: "fill", height: 60, fontSize: 40 }] } }] });
    for (const nodeId of ["web", "title"]) await ctx.rpc("createComment", { docId, anchor: { kind: "node", nodeId }, body: `Pin ${nodeId}` });
    await p.reload(); await p.wait(500); await p.tab("Diseño"); await p.click('[data-layer-id="web"]'); await p.wait(250);
    const aligned = () => p.eval<boolean>(`['web','title'].every(id=>{const n=document.querySelector('[data-jav-world] [data-jav-id="'+id+'"]'),p=document.querySelector('[aria-label="Abrir comentario: Pin '+id+'"]');if(!n||!p)return false;const a=n.getBoundingClientRect(),b=p.getBoundingClientRect();return Math.abs(a.right-b.left)<2&&Math.abs(a.top-b.top)<2;})`);
    ctx.expect(name, await aligned(), "pins base alineados");
    for (const profile of ["mobile", "tablet", "desktop"]) {
      await p.eval(`(()=>{const e=document.querySelector('select[aria-label="Perfil responsive"]');e.value=${JSON.stringify(profile)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await p.wait(400); ctx.expect(name, await aligned(), `pins alineados en ${profile}`);
      await ctx.shotAs(p, `integration-pins-${profile}`);
    }
    await p.clickText("Salir de responsive"); await p.wait(300);
    ctx.expect(name, await aligned(), "pins restaurados al salir");
    ctx.notes[name] = "Perfiles efímeros sin pan/resize externo; root y child medidos contra sus pins.";
  } } };
}
