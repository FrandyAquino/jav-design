/**
 * Resumen en Markdown de un `report.json` de `scripts/perf/ultrareview.ts`.
 *   npx tsx scripts/perf/summarize.ts docs/perf/evidence/<id>/report.json > summary.md
 * Agregación: por tamaño y escenario, mediana entre corridas del p50 y del p95 de cada corrida (y rango de p50).
 */
import { readFileSync } from "node:fs";

// Informe propio, JSON sin tipar.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const med = (v: number[]) => {
  const s = v.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) * 10) / 10;
};
const range = (v: number[]) => {
  const s = v.filter((x) => typeof x === "number" && Number.isFinite(x));
  return s.length > 1 ? `${Math.min(...s)}–${Math.max(...s)}` : "";
};

/** Métrica principal de cada escenario: latencia hasta el frame (continuo), hasta asentarse (discreto) o reloj (RPC). */
function headline(r: Json): { p50: number; p95: number; label: string } | null {
  if (!r) return null;
  if (r.kind === "continuous") return { p50: r.frameLatency.p50, p95: r.frameLatency.p95, label: "evento→frame" };
  if (r.kind === "discrete") return { p50: r.settled.p50, p95: r.settled.p95, label: "evento→frame asentado" };
  if (r.kind === "wall") return { p50: r.wall.p50, p95: r.wall.p95, label: "reloj (harness)" };
  return null;
}

export function summarizeReport(report: Json): string {
  const lines: string[] = [];
  const e = report.env;
  lines.push(`# Resultados ultrareview · ${e.date}`, "");
  lines.push(`- Hardware: ${e.cpu}, ${e.cores} núcleos, ${e.memGB} GB · ${e.os}`);
  lines.push(`- Pantallas: ${(e.displays ?? []).join(" · ")}`);
  lines.push(`- App: ${e.app} · recibo commit ${e.receipt?.commit?.slice(0, 7)} (dirty ${e.receipt?.dirty}) · Electron ${e.receipt?.electron}`);
  lines.push(`- Carga media al empezar ${e.loadAvgStart?.join(" / ")} · al terminar ${e.loadAvgEnd?.join(" / ")}`);
  lines.push(`- Corridas por tamaño: ${report.config.runs} · arranques en frío: ${report.config.cold}`, "");

  const cold = (report.cold as Json[]).filter((c) => !c.error);
  if (cold.length) {
    lines.push("## Arranque en frío (ms desde spawn)", "", "| Hito | primera | mediana resto | rango resto |", "|---|---|---|---|");
    const rest = cold.slice(1);
    for (const k of ["report:starting", "health", "report:server-ready", "cdpTarget", "rendererNavStart", "rendererResponseEnd", "rendererDCL", "fcp", "lcp", "rendererLoad", "report:renderer-loaded"]) {
      if (cold.every((c) => c[k] === undefined)) continue;
      lines.push(`| ${k} | ${cold[0]?.[k] ?? "—"} | ${med(rest.map((c) => c[k])) ?? "—"} | ${range(rest.map((c) => c[k]))} |`);
    }
    const rss = cold[cold.length - 1]?.rss;
    if (rss) lines.push("", `RSS en Inicio (última corrida, MB): ${Object.entries(rss).map(([k, v]) => `${k} ${v}`).join(" · ")}`);
    lines.push("");
  }

  const sizes = Object.keys(report.sizes).map(Number).sort((a, b) => a - b);
  const names = new Set<string>();
  for (const n of sizes) for (const run of report.sizes[n]) for (const k of Object.keys(run.results ?? {})) names.add(k);
  lines.push("## Latencia por interacción (ms, p50 / p95; mediana entre corridas)", "");
  lines.push(`| Interacción | métrica | ${sizes.map((n) => `${n.toLocaleString("es")} nodos`).join(" | ")} |`, `|---|---|${sizes.map(() => "---").join("|")}|`);
  const openRow = sizes.map((n) => {
    const runs = (report.sizes[n] as Json[]).filter((r) => r.meta);
    return `${med(runs.map((r) => r.meta.open?.open)) ?? "—"} (${range(runs.map((r) => r.meta.open?.open))})`;
  });
  lines.push(`| abrir documento | navegación→mundo pintado | ${openRow.join(" | ")} |`);
  for (const name of names) {
    let label = "";
    const cells = sizes.map((n) => {
      const hs = (report.sizes[n] as Json[]).map((r) => headline(r.results?.[name])).filter(Boolean) as { p50: number; p95: number; label: string }[];
      if (!hs.length) return "—";
      label = hs[0]!.label;
      return `${med(hs.map((h) => h.p50)) ?? "—"} / ${med(hs.map((h) => h.p95)) ?? "—"}`;
    });
    lines.push(`| ${name} | ${label} | ${cells.join(" | ")} |`);
  }
  lines.push("");

  lines.push("## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)", "");
  lines.push(`| Gesto | ${sizes.map((n) => `${n}`).join(" | ")} |`, `|---|${sizes.map(() => "---").join("|")}|`);
  for (const name of names) {
    const cont = sizes.map((n) => (report.sizes[n] as Json[]).map((r) => r.results?.[name]).filter((r) => r?.kind === "continuous"));
    if (!cont.some((c) => c.length)) continue;
    lines.push(`| ${name} | ${cont.map((rs) => (rs.length ? `${med(rs.map((r: Json) => r.frames.p50))} / ${med(rs.map((r: Json) => r.frames.p95))} / ${med(rs.map((r: Json) => r.frames.over16_7))}` : "—")).join(" | ")} |`);
  }
  lines.push("");

  lines.push("## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)", "");
  lines.push(`| Interacción | ${sizes.map((n) => `${n}`).join(" | ")} |`, `|---|${sizes.map(() => "---").join("|")}|`);
  for (const name of names) {
    const cells = sizes.map((n) => {
      const rs = (report.sizes[n] as Json[]).map((r) => r.results?.[name]).filter((r) => r?.handler?.n);
      if (!rs.length) return "—";
      const q = rs.filter((r: Json) => r.queue?.n);
      return `${q.length ? `${med(q.map((r: Json) => r.queue.p50))} / ${med(q.map((r: Json) => r.queue.p95))}` : "?"} · ${med(rs.map((r: Json) => r.handler.p50))} / ${med(rs.map((r: Json) => r.handler.p95))}`;
    });
    if (cells.some((c) => c !== "—")) lines.push(`| ${name} | ${cells.join(" | ")} |`);
  }
  lines.push("");

  lines.push("## Memoria (RSS MB por proceso; mediana entre corridas)", "");
  lines.push("| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |", "|---|---|---|---|---|---|---|---|---|---|");
  for (const n of sizes) {
    for (const when of ["home", "afterOpen", "afterScenarios"]) {
      const ms = (report.sizes[n] as Json[]).map((r) => r.memory?.[when]).filter(Boolean);
      if (!ms.length) continue;
      const rss = (k: string) => med(ms.map((m: Json) => (m.rss ?? m)[k]));
      lines.push(`| ${n} | ${when} | ${rss("main")} | ${rss("renderer")} | ${rss("gpu")} | ${rss("server")} | ${rss("utility")} | ${rss("total")} | ${med(ms.map((m: Json) => (m.heap?.usedSize ?? NaN) / 1048576)) ?? "—"} | ${med(ms.map((m: Json) => m.dom?.nodes)) ?? "—"} |`);
    }
  }
  lines.push("");
  lines.push("## Montaje y otros datos por tamaño (corrida 0)", "");
  for (const n of sizes) {
    const r0 = (report.sizes[n] as Json[])[0];
    if (!r0?.meta) { lines.push(`- ${n}: error ${r0?.error?.slice(0, 300)}`); continue; }
    lines.push(`- **${n}**: doc ${(r0.meta.docBytes / 1e6).toFixed(2)} MB · abrir ${JSON.stringify(r0.meta.open)} · montado al abrir ${JSON.stringify(r0.meta.mountedAfterOpen)} · tras encajar ${JSON.stringify(r0.meta.mountedAfterFit)} · guardado ${JSON.stringify(r0.results?.nudge?.extra)} · fugas ${JSON.stringify({ before: r0.memory?.leakCycle?.before?.dom, after: r0.memory?.leakCycle?.after?.dom })} · trazas ${JSON.stringify(r0.traces)} · errores ${JSON.stringify(r0.meta.errors)}`);
  }
  return lines.join("\n") + "\n";
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(summarizeReport(JSON.parse(readFileSync(process.argv[2]!, "utf8"))));
}
