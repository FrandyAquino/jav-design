/**
 * Genera el icono de «Jav Design Nightly» a partir del de producción (`desktop/icon.png` y `desktop/AppIcon.icon`):
 * tonos fríos (violeta/azul) en lugar de naranja y una etiqueta «NIGHTLY» en el PNG. Usa el Chrome local sin red
 * (`CHROME_PATH`) y escribe solo en `desktop/nightly/`.
 *
 *   CHROME_PATH=… npx tsx scripts/gen-nightly-icon.ts
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const chrome = process.env.CHROME_PATH;
if (!chrome) throw new Error("Define CHROME_PATH con un Chrome local.");
const out = join(root, "desktop", "nightly");
const work = mkdtempSync(join(tmpdir(), "jav-nightly-icon-"));
const HUE = 205;

function render(source: string, target: string, label: boolean) {
  const data = readFileSync(source).toString("base64");
  const html = `<!doctype html><html><body style="margin:0;background:transparent"><canvas id="c" width="1024" height="1024"></canvas><script>
const img = new Image();
img.onload = () => {
  const c = document.getElementById("c").getContext("2d");
  c.drawImage(img, 0, 0, 1024, 1024);
  // Giro de tono solo en píxeles saturados: los grises del fondo y de la «J» no se tiñen.
  const im = c.getImageData(0, 0, 1024, 1024), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, delta = max - min;
    if (delta < 0.08) continue;
    const s = delta / (1 - Math.abs(2 * l - 1));
    let h = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    h = ((h * 60 + ${HUE}) % 360 + 360) % 360;
    const k = (n) => { const a = s * Math.min(l, 1 - l); const x = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(x - 3, 9 - x, 1)); };
    d[i] = Math.round(k(0) * 255); d[i + 1] = Math.round(k(8) * 255); d[i + 2] = Math.round(k(4) * 255);
  }
  c.putImageData(im, 0, 0);
  ${label ? `
  const w = 430, h = 108, x = (1024 - w) / 2, y = 826;
  c.fillStyle = "#7c5cff"; c.beginPath(); c.roundRect(x, y, w, h, 54); c.fill();
  c.fillStyle = "#ffffff"; c.font = "800 64px -apple-system, Helvetica, Arial, sans-serif";
  c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("NIGHTLY", 512, y + h / 2 + 3);` : ""}
  document.body.textContent = document.getElementById("c").toDataURL("image/png");
};
img.src = "data:image/png;base64,${data}";
</script></body></html>`;
  const page = join(work, "page.html");
  writeFileSync(page, html);
  const dom = execFileSync(chrome!, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${join(work, "profile")}`,
    "--virtual-time-budget=5000", "--dump-dom", `file://${page}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 });
  const match = /data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(dom);
  if (!match) throw new Error("Chrome no devolvió la imagen.");
  writeFileSync(target, Buffer.from(match[1]!, "base64"));
}

try {
  mkdirSync(out, { recursive: true });
  render(join(root, "desktop", "icon.png"), join(out, "icon.png"), true);
  const bundle = join(out, "AppIcon.icon");
  rmSync(bundle, { recursive: true, force: true });
  cpSync(join(root, "desktop", "AppIcon.icon"), bundle, { recursive: true });
  render(join(root, "desktop", "AppIcon.icon", "Assets", "logo.png"), join(bundle, "Assets", "logo.png"), false);
  // Fondo índigo en lugar del gris: se distingue también en el Dock con el icono de Icon Composer.
  const spec = JSON.parse(readFileSync(join(bundle, "icon.json"), "utf8")) as { fill: { "linear-gradient": string[] } };
  spec.fill["linear-gradient"] = ["srgb:0.22353,0.16471,0.45098,1.00000", "srgb:0.07843,0.05882,0.20000,1.00000"];
  writeFileSync(join(bundle, "icon.json"), `${JSON.stringify(spec, null, 2)}\n`);
  console.log(`Icono Nightly en ${out}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
