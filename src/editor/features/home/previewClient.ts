import { withRequestDeadline } from "../../services/requestDeadline.ts";
export interface HomePreview { html: string | null; width: number; height: number; name: string; frameName: string | null; empty: boolean; limited: boolean; pageCount: number; componentCount: number | null; updatedAt: string }
type Input = { docId: string } | { kitId: string };
type Listener = { resolve: (value: HomePreview) => void; reject: (reason: unknown) => void };
type Job = { input: Input; key: string; listeners: Set<Listener>; abort: AbortController; running: boolean };
const cache = new Map<string, HomePreview>();
const jobs = new Map<string, Job>();
const queue: Job[] = [];
let active = 0;
const bytes = (value: HomePreview) => (value.html?.length ?? 0) * 2;
function remember(key: string, value: HomePreview) {
  cache.delete(key); cache.set(key, value);
  let total = [...cache.values()].reduce((sum, item) => sum + bytes(item), 0);
  while (cache.size > 12 || total > 6 * 1024 * 1024) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    total -= bytes(cache.get(oldest)!); cache.delete(oldest);
  }
}
function valid(value: unknown): value is HomePreview {
  if (!value || typeof value !== "object") return false;
  const r = value as HomePreview;
  return (r.html === null || typeof r.html === "string" && r.html.length <= 600_000) && typeof r.width === "number" && r.width > 0 && r.width <= 4096 && typeof r.height === "number" && r.height > 0 && r.height <= 4096 && typeof r.name === "string" && typeof r.empty === "boolean" && typeof r.limited === "boolean";
}
async function run(job: Job) {
  active++; job.running = true;
  try {
    const preview = await withRequestDeadline(async signal => {
      const response = await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "editor" }, body: JSON.stringify({ method: "getHomePreview", params: job.input }), signal });
      const body = await response.json() as { ok?: boolean; result?: unknown; error?: string };
      if (!response.ok || body.ok !== true || !valid(body.result)) throw new Error(body.error ?? "Vista previa no disponible");
      return body.result;
    }, job.abort.signal);
    if (!job.abort.signal.aborted) { remember(job.key, preview); job.listeners.forEach(listener => listener.resolve(preview)); }
  } catch (error) { job.listeners.forEach(listener => listener.reject(error)); }
  finally { active--; if (jobs.get(job.key) === job) jobs.delete(job.key); pump(); }
}
function pump() { while (active < 2 && queue.length) { const job = queue.shift()!; if (job.listeners.size && !job.abort.signal.aborted) void run(job); } }
export function loadHomePreview(input: Input, key: string, signal: AbortSignal): Promise<HomePreview> {
  signal.throwIfAborted();
  const found = cache.get(key);
  if (found) { cache.delete(key); cache.set(key, found); return Promise.resolve(found); }
  let job = jobs.get(key);
  if (!job) {
    job = { input, key, listeners: new Set(), abort: new AbortController(), running: false };
    jobs.set(key, job); queue.push(job);
  }
  const owned = job;
  return new Promise((resolve, reject) => {
    const listener: Listener = { resolve: value => { signal.removeEventListener("abort", cancel); resolve(value); }, reject: error => { signal.removeEventListener("abort", cancel); reject(error); } };
    const cancel = () => {
      owned.listeners.delete(listener); reject(signal.reason);
      if (!owned.listeners.size) { owned.abort.abort(); if (jobs.get(key) === owned) jobs.delete(key); const index = queue.indexOf(owned); if (index >= 0) queue.splice(index, 1); }
    };
    owned.listeners.add(listener); signal.addEventListener("abort", cancel, { once: true }); pump();
  });
}
