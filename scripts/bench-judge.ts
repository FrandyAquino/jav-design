/**
 * Juez ciego por pares para dos ejecuciones de `bench-design.ts` (A/B entre ramas o configuraciones).
 *
 * Por cada encargo presente en ambas, manda las capturas finales de A y B a Codex (solo lectura, sin config del
 * usuario, efímero) **dos veces con el orden invertido** para anular el sesgo de posición, y pide una rúbrica JSON
 * con esquema fijo. Con `--passes N` (por defecto 2) alterna los órdenes N veces; un encargo lo gana quien gane más de
 * la mitad de las pasadas válidas (con 2, las dos), y si no, empate. 3 pasadas reducen el ruido del juez.
 *
 * Gasta cuota de Codex. Uso:
 *   npx tsx scripts/bench-judge.ts <dirA> <dirB> [--labels main,rama] [--only pricing,login] [--concurrency 2] [--passes 3]
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ALL_BRIEFS } from "./benchmark/briefs.ts";

const argv = process.argv.slice(2);
const opt = (name: string) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
const positional = argv.filter((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
const CRITERIA = ["jerarquia", "layout", "tipografia", "color", "pulido", "encargo"] as const;
type Criterion = (typeof CRITERIA)[number];

interface Summary { results: { id: string; title: string; status: string; screenshots: string[] }[] }
interface Verdict { winner: "1" | "2" | "empate"; scores: { "1": Record<Criterion, number>; "2": Record<Criterion, number> }; reason: string }

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["winner", "scores", "reason"],
  properties: {
    winner: { type: "string", enum: ["1", "2", "empate"] },
    reason: { type: "string" },
    scores: {
      type: "object", additionalProperties: false, required: ["1", "2"],
      properties: Object.fromEntries(["1", "2"].map((k) => [k, {
        type: "object", additionalProperties: false, required: [...CRITERIA],
        properties: Object.fromEntries(CRITERIA.map((c) => [c, { type: "integer", minimum: 0, maximum: 10 }])),
      }])),
    },
  },
};

const prompt = (title: string, brief: string, n1: number, n2: number) => `Eres un director de arte exigente. Evalúa dos propuestas de diseño para el mismo encargo.

Encargo: «${title}». ${brief}

Las primeras ${n1} imagen(es) son la PROPUESTA 1; las ${n2} siguientes, la PROPUESTA 2. No sabes quién hizo cada una.

Puntúa cada propuesta de 0 a 10 en: jerarquia (qué se lee primero y por qué), layout (alineación, ritmo, espaciado), tipografia (escala, pesos, legibilidad), color (contraste, coherencia, intención), pulido (detalles, consistencia, ausencia de errores visibles: texto cortado, solapes, elementos desalineados) y encargo (cumple todos los elementos pedidos). Sé estricto: 7 = profesional correcto; 9 = excelente.

Elige ganadora ("1", "2" o "empate" solo si son de verdad equivalentes) y explica en una frase la diferencia decisiva. No uses herramientas: responde solo con el JSON del esquema.`;

function codex(images: string[], text: string, schemaFile: string, outFile: string, cwd: string): Promise<void> {
  return new Promise((ok, fail) => {
    const args = ["exec", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check", "-s", "read-only", "-C", cwd,
      "--output-schema", schemaFile, "-o", outFile, ...images.flatMap((i) => [`--image=${i}`]), "-"];
    const child = spawn("codex", args, { stdio: ["pipe", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    const timer = setTimeout(() => child.kill("SIGTERM"), 8 * 60_000);
    child.on("close", (code) => { clearTimeout(timer); // stderr repite el prompt: solo las líneas de error dicen la causa real.
      const cause = err.split("\n").filter((l) => /^(error|ERROR)|stream error|rate limit|usage limit/i.test(l)).slice(-3).join(" | ");
      code === 0 ? ok() : fail(new Error(`codex salió con ${code}: ${cause || err.slice(-400)}`)); });
    child.stdin.end(text);
  });
}

const avg = (r: Record<string, number>) => Math.round((Object.values(r).reduce((a, b) => a + b, 0) / Object.values(r).length) * 10) / 10;

async function main() {
  const [dirA, dirB] = positional.map((p) => resolve(p));
  if (!dirA || !dirB) throw new Error("uso: bench-judge.ts <dirA> <dirB> [--labels a,b]");
  const [la, lb] = (opt("--labels") ?? "A,B").split(",");
  const only = opt("--only")?.split(",");
  const conc = Math.max(1, Math.min(4, Number(opt("--concurrency") ?? 2)));
  const nPasses = Math.max(2, Math.min(5, Number(opt("--passes") ?? 2)));
  const load = async (d: string) => JSON.parse(await readFile(join(d, "summary.json"), "utf8")) as Summary;
  const [A, B] = [await load(dirA), await load(dirB)];
  const briefText = new Map(ALL_BRIEFS.map((b) => [b.id, b.prompt]));
  const ids = A.results.map((r) => r.id).filter((id) => B.results.some((r) => r.id === id) && (!only || only.includes(id)));
  const work = await mkdtemp(join(tmpdir(), "jav-judge-"));
  const schemaFile = join(work, "schema.json");
  await writeFile(schemaFile, JSON.stringify(SCHEMA));
  const rows: { id: string; winner: string; a: number; b: number; reasons: string[]; passes: string[] }[] = [];
  const queue = [...ids];
  const judgeOne = async (id: string) => {
    const ra = A.results.find((r) => r.id === id)!, rb = B.results.find((r) => r.id === id)!;
    const ia = ra.screenshots.filter(existsSync), ib = rb.screenshots.filter(existsSync);
    if (!ia.length || !ib.length) { rows.push({ id, winner: "sin capturas", a: 0, b: 0, reasons: [], passes: [] }); return; }
    const passes: string[] = [], reasons: string[] = [];
    let sa = 0, sb = 0;
    for (let p = 0; p < nPasses; p++) {
      const [first, second, order] = p % 2 === 0 ? [ia, ib, "AB"] : [ib, ia, "BA"];
      const out = join(work, `${id}-${order}-${p}.json`);
      try {
        const run = () => codex([...first, ...second], prompt(ra.title, briefText.get(id) ?? "", first.length, second.length), schemaFile, out, work);
        // Codex responde 429 cuando hay varias pasadas a la vez: dos reintentos con espera creciente antes de dar error.
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        await run().catch(() => wait(60_000).then(run)).catch(() => wait(180_000).then(run));
        const v = JSON.parse(await readFile(out, "utf8")) as Verdict;
        const [scoreA, scoreB] = order === "AB" ? [v.scores["1"], v.scores["2"]] : [v.scores["2"], v.scores["1"]];
        sa += avg(scoreA); sb += avg(scoreB);
        const w = v.winner === "empate" ? "=" : (v.winner === "1") === (order === "AB") ? la! : lb!;
        passes.push(w); reasons.push(v.reason);
      } catch (err) { passes.push("error"); reasons.push(String(err).slice(0, 200)); }
    }
    const ok = passes.filter((p) => p !== "error").length || 1;
    const valid = passes.filter((x) => x !== "error");
    const winner = [la!, lb!].find((l) => valid.filter((x) => x === l).length * 2 > valid.length && valid.length >= 2) ?? "empate";
    rows.push({ id, winner, a: Math.round((sa / ok) * 10) / 10, b: Math.round((sb / ok) * 10) / 10, reasons, passes });
    console.log(`[${id}] ${passes.join(" / ")} → ${winner}`);
  };
  await Promise.all(Array.from({ length: conc }, async () => { for (let id = queue.shift(); id; id = queue.shift()) await judgeOne(id); }));
  rows.sort((x, y) => ids.indexOf(x.id) - ids.indexOf(y.id));
  const pad = (s: unknown, n: number) => String(s).padEnd(n);
  console.log(`\n${pad("encargo", 12)} ${pad(la, 6)} ${pad(lb, 6)} ${pad("pasadas", 22)} ganador`);
  for (const r of rows) console.log(`${pad(r.id, 12)} ${pad(r.a, 6)} ${pad(r.b, 6)} ${pad(r.passes.join("/"), 22)} ${r.winner}`);
  const wins = (l: string) => rows.filter((r) => r.winner === l).length;
  const mean = (k: "a" | "b") => Math.round((rows.reduce((s, r) => s + r[k], 0) / (rows.length || 1)) * 10) / 10;
  console.log(`\n${la} gana ${wins(la!)} · ${lb} gana ${wins(lb!)} · empates ${rows.filter((r) => r.winner === "empate").length} · nota media ${la} ${mean("a")} vs ${lb} ${mean("b")}`);
  const outFile = join(dirB, `judge-vs-${la}.json`);
  await writeFile(outFile, JSON.stringify({ labels: [la, lb], dirs: [dirA, dirB], rows }, null, 2));
  console.log(`detalle: ${outFile}`);
  await rm(work, { recursive: true, force: true });
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
