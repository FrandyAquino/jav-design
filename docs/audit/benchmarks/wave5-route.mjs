/** Cálculo puro con capacidades ficticias, sin procesos ni llamadas a proveedores. */
import assert from "node:assert/strict";
import { PROVIDERS } from "./src/core/agents/chat.ts";
import { criticProviderFor, defaultSettings } from "./src/core/agents/settings.ts";
import { reviewRoute } from "./src/editor/features/agent/reviewRoute.ts";
const profiles = [[],["codex"],["claude"],["codex","claude"]];
const rows=[];
for(const installed of profiles) for(const preference of ["implicit","same","other"]) for(const review of [0,1]) {
  const providers=PROVIDERS.map(p=>({...p,available:installed.includes(p.id)}));
  const settings=defaultSettings("codex");
  if(preference!=="implicit") settings.criticProvider=preference;
  const route=reviewRoute("codex",settings,providers,review);
  const expected=review && installed.includes("codex") ? criticProviderFor("codex",settings,p=>installed.includes(p)) : null;
  assert.equal(route.available,installed.includes("codex"));
  if(expected) assert.ok(route.summary.toLowerCase().endsWith("revisa "+expected));
  else assert.ok(!route.summary.includes("Revisa "));
  rows.push({installed,preference,review,expected,summary:route.summary});
}
const run=[];
const settings=defaultSettings("codex"),both=PROVIDERS.map(p=>({...p,available:true}));
let check=0;
for(let i=-5;i<30;i++){
  const start=performance.now();
  for(let j=0;j<1000;j++)check+=reviewRoute("codex",settings,both,j%2).summary.length;
  if(i>=0) run.push((performance.now()-start)/1000);
}
assert.ok(check>0);
const sorted=run.toSorted((a,b)=>a-b);
console.log(JSON.stringify({rows,msPerCalculation:{n:30,batch:1000,p50:sorted[14],p95:sorted[28],max:sorted.at(-1)}}));
