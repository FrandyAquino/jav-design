/**
 * Banco del cambio de tema de la cabecera (app/ThemeToggle.tsx) con clics reales: --dist ruta/dist --iterations 6 --cpu 1|4.
 * Exige que cada cambio use el humo (falla si no). Mide por cambio: clic → fin (atributo `data-jav-theme-reveal` retirado), cuadros durante la animación (intervalos de
 * rAF, peor cuadro, cuadros > 33 ms), tareas largas y recálculos de estilo/layout (Performance.getMetrics).
 * Documento y perfil aislados; JSON en .factory/perf/.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { blankDocument } from "../../src/core/library/starter.ts";
import { startSession, sleep, until } from "../benchmark/harness.ts";
import { assertSafePorts } from "../safePorts.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const iterations = Number(arg("iterations") ?? 6);
const cpu = Number(arg("cpu") ?? 4);
if (!Number.isInteger(iterations) || iterations < 1 || iterations > 40) throw new Error("--iterations debe estar entre 1 y 40");
if (![1, 4].includes(cpu)) throw new Error("--cpu debe ser 1 o 4");
const outDir = resolve(".factory/perf");
await mkdir(outDir, { recursive: true });

const doc = blankDocument("Tema");
doc.pages[0]!.children = Array.from({ length: 12 }, (_, i) => ({
  id: `f${i}`, type: "frame" as const, name: `Pantalla ${i + 1}`, x: (i % 4) * 440, y: Math.floor(i / 4) * 340, width: 400, height: 300, fill: "#ffffff",
  children: [{ id: `t${i}`, type: "text" as const, name: "Título", x: 24, y: 24, text: "Panel de métricas", fontSize: 28 }],
}));
const session = await startSession({ docs: { benchmark: doc }, distDir: arg("dist") });
const ev = <T>(js: string) => session.page.evaluate<T>(js);
const metric = async () => Object.fromEntries(((await session.page.send("Performance.getMetrics")).metrics as { name: string; value: number }[]).map((m) => [m.name, m.value]));

interface Sample { smoke: boolean; totalMs: number; frames: number; worstFrameMs: number; slowFrames: number; longTaskMs: number; recalcStyle: number; layout: number; scriptMs: number }
const samples: Sample[] = [];
try {
  assertSafePorts({ server: session.port, ...(session.debugPort ? { browser: session.debugPort } : {}) });
  await until(() => ev("document.readyState === 'complete'"), 30_000);
  await session.open("localStorage.setItem('jav.editorPrefs', JSON.stringify({theme:'light'}))");
  await session.page.send("Performance.enable", {});
  await until(() => ev("!!document.querySelector('[data-jav-theme-toggle]')"), 15_000);
  // Solo cuenta si el efecto de humo está listo: medir el círculo de reserva daría cifras engañosas.
  await until(() => ev("!!document.querySelector('style[data-jav-theme-smoke]')"), 15_000);
  await sleep(1500);
  await session.page.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  for (let i = 0; i < iterations; i++) {
    const before = await metric();
    const r = await ev<{ smoke: boolean; totalMs: number; frames: number[]; longTaskMs: number }>(`new Promise(done=>{
      const root=document.documentElement, frames=[]; let long=0, last=0, raf=0;
      const obs=new PerformanceObserver(l=>{for(const e of l.getEntries())long+=e.duration});obs.observe({type:'longtask'});
      const tick=t=>{if(last)frames.push(t-last);last=t;raf=requestAnimationFrame(tick)};
      const t0=performance.now();
      document.querySelector('[data-jav-theme-toggle]').click();
      const smoke=root.dataset.javThemeSmoke!==undefined&&!!root.dataset.javThemeReveal;
      raf=requestAnimationFrame(tick);
      const check=()=>{if(root.dataset.javThemeReveal===undefined&&performance.now()-t0>50){cancelAnimationFrame(raf);obs.disconnect();done({smoke,totalMs:performance.now()-t0,frames,longTaskMs:long})}else setTimeout(check,5)};
      setTimeout(check,5);
    })`);
    const after = await metric();
    const d = (k: string) => (after[k] ?? 0) - (before[k] ?? 0);
    samples.push({
      smoke: r.smoke, totalMs: Math.round(r.totalMs), frames: r.frames.length, worstFrameMs: Math.round(Math.max(0, ...r.frames)),
      slowFrames: r.frames.filter((f) => f > 33).length, longTaskMs: Math.round(r.longTaskMs),
      recalcStyle: Math.round(d("RecalcStyleDuration") * 1000), layout: Math.round(d("LayoutDuration") * 1000), scriptMs: Math.round(d("ScriptDuration") * 1000),
    });
    await sleep(300);
  }
} finally {
  await session.close();
}
const med = (k: Exclude<keyof Sample, "smoke">) => { const v = samples.map((s) => s[k]).sort((a, b) => a - b); return v[Math.floor((v.length - 1) / 2)]; };
const summary = Object.fromEntries((["totalMs", "frames", "worstFrameMs", "slowFrames", "longTaskMs", "recalcStyle", "layout", "scriptMs"] as const).map((k) => [k, med(k)]));
const file = join(outDir, `theme-toggle-cpu${cpu}-${Date.now()}.json`);
await writeFile(file, JSON.stringify({ cpu, iterations, summary, samples }, null, 2));
console.log(JSON.stringify({ cpu, summary }, null, 2));
console.log(file);
if (samples.some((x) => !x.smoke)) { console.error("FALLA: algún cambio no usó el humo"); process.exitCode = 1; }
