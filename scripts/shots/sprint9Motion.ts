/** Authorized isolated Chromium scenarios; no manual browser, real documents or external services. */
import { clickHeaderAction } from "./headerActions.ts";
import {
  mkdirSync,
  rmSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { Page } from "./page.ts";
import type { S8Ctx, S8State } from "./sprint8Present.ts";
const motion = {
  durationMs: 1000,
  fps: 10,
  tracks: [
    {
      nodeId: "motion-box",
      property: "x",
      keyframes: [
        { timeMs: 0, value: 20, easing: "ease-in-out" },
        { timeMs: 1000, value: 220, easing: "linear" },
      ],
    },
    {
      nodeId: "motion-box",
      property: "fill",
      keyframes: [
        { timeMs: 0, value: "#ff0000", easing: "linear" },
        { timeMs: 1000, value: "#0000ff", easing: "linear" },
      ],
    },
  ],
};
export function statesSprint9Motion(ctx: S8Ctx): Record<string, S8State> {
  const { rpc, expect, shotAs, notes } = ctx;
  async function seed(p: Page, timeline = true) {
    const { id } = await rpc<{ id: string }>("createDocument", {
      name: "S9.2 Motion aislado",
      template: "blank",
    });
    await rpc("batch", {
      docId: id,
      ops: [
        {
          op: "insert",
          node: {
            id: "motion-root",
            type: "frame",
            name: "Motion fixture",
            width: 320,
            height: 200,
            fill: "#ffffff",
            speakerNotes: "MOTION_NOTES_CANARY",
            ...(timeline ? { motion } : {}),
            children: [
              {
                id: "motion-box",
                name: "Box",
                type: "rect",
                x: 20,
                y: 50,
                width: 60,
                height: 60,
                fill: "#ff0000",
              },
            ],
          },
        },
      ],
    });
    await p.reload();
    await p.wait(300);
    await p.eval(ctx.watchOps);
    return id;
  }
  async function input(p: Page, label: string, value: string) {
    await p.eval(
      `(()=>{const e=document.querySelector('[aria-label="${label}"]');e.focus();e.select();})()`,
    );
    await p.keyMod("a", "KeyA", 65, 4);
    await p.send("Input.insertText", { text: value });
    await p.key("Tab", "Tab", 9);
    await p.wait(70);
  }
  async function select(p: Page, label: string, value: string) {
    await p.eval(
      `(()=>{const e=document.querySelector('[aria-label="${label}"]');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    await p.wait(60);
  }
  return {
    "motion-editor": {
      about:
        "Timeline visual UI, edición/movimiento/eliminación, preview, loop, cero ops, conflicto y foco",
      timeout: 90000,
      run: async (p) => {
        const name = "motion-editor",
          id = await seed(p, false);
        await p.click('[data-layer-id="motion-root"]');
        await clickHeaderAction(p, "Diseñar", "Motion");
        await p.wait(300);
        await input(p, "FPS Motion", "10");
        await select(p, "Nodo Motion", "motion-box");
        await select(p, "Propiedad Motion", "x");
        await p.clickText("Añadir keyframe");
        await input(p, "Valor keyframe", "20");
        await input(p, "Tiempo Motion", "1000");
        await p.clickText("Añadir keyframe");
        await input(p, "Valor keyframe", "220");
        await select(p, "Easing keyframe", "ease-in-out");
        await input(p, "Tiempo keyframe", "900");
        await input(p, "Tiempo keyframe", "1000");
        await p.clickText("Guardar Motion");
        await p.wait(300);
        const saved = await rpc<{ motion: typeof motion }>("getMotion", {
          docId: id,
          id: "motion-root",
        });
        expect(
          name,
          saved.motion.fps === 10 &&
            saved.motion.tracks[0]?.keyframes[1]?.value === 220,
          "UI guarda timeline real",
        );
        await ctx.takeOps(p);
        await input(p, "Tiempo Motion", "0");
        const start = await p.eval<string>(
          `document.querySelector('[data-motion-preview] [data-jav-id="motion-box"]').style.left`,
        );
        await input(p, "Tiempo Motion", "500");
        const middle = await p.eval<string>(
          `document.querySelector('[data-motion-preview] [data-jav-id="motion-box"]').style.left`,
        );
        await shotAs(p, "motion-middle");
        await input(p, "Tiempo Motion", "1000");
        const end = await p.eval<string>(
          `document.querySelector('[data-motion-preview] [data-jav-id="motion-box"]').style.left`,
        );
        expect(
          name,
          new Set([start, middle, end]).size === 3,
          `renderer inicio/medio/final: ${start}/${middle}/${end}`,
        );
        await p.clickText("Reproducir");
        await p.wait(180);
        await p.clickText("Pausar");
        expect(
          name,
          await p.eval<boolean>(
            `(()=>{const t=Number(document.querySelector('[aria-label="Tiempo actual"]').textContent.replace(' ms',''));return t>0&&t<1000;})()`,
          ),
          "play avanza reloj y pause lo detiene",
        );
        await p.click('input[type="checkbox"]');
        await p.clickText("Reproducir");
        await p.wait(1200);
        expect(
          name,
          await p.eval<boolean>(
            `[...document.querySelectorAll('[role="dialog"][aria-label="Motion"] button')].some(b=>b.textContent==='Pausar')`,
          ),
          "loop sigue reproduciendo tras la duración",
        );
        await p.clickText("Pausar");
        expect(
          name,
          (await ctx.takeOps(p)).length === 0,
          "playback/scrub/loop sin ops",
        );
        await p.click('[aria-label^="Keyframe 1.2"]');
        await p.clickText("Eliminar keyframe");
        expect(
          name,
          (await p.eval<number>(
            `document.querySelectorAll('[aria-label^="Keyframe "]').length`,
          )) === 1,
          "elimina keyframe del borrador",
        );
        expect(
          name,
          await p.eval<boolean>(
            `!document.querySelector('[role="dialog"][aria-label="Motion"]').textContent.includes('Las pistas cambiaron')`,
          ),
          "guardar y reproducir no produce conflicto propio",
        );
        await p.viewport(500, 800);
        await shotAs(p, "motion-narrow");
        expect(
          name,
          await p.eval<boolean>(
            `document.querySelector('[role="dialog"][aria-label="Motion"]').scrollWidth<=innerWidth`,
          ),
          "dialog no ensancha viewport",
        );
        await p.viewport();
        await rpc("setMotion", { docId: id, id: "motion-root", motion });
        await p.wait(180);
        await p.clickText("Guardar Motion");
        expect(
          name,
          await p.eval<boolean>(
            `document.querySelector('[role="dialog"][aria-label="Motion"]').textContent.includes('Las pistas cambiaron')`,
          ),
          "aviso concurrente conserva borrador",
        );
        expect(
          name,
          (
            await rpc<{ motion: typeof motion }>("getMotion", {
              docId: id,
              id: "motion-root",
            })
          ).motion.tracks.length === 2,
          "no pisa pistas concurrentes",
        );
        await shotAs(p, "motion-conflict");
        await p.clickText("Recargar pistas");
        await rpc("batch", {
          docId: id,
          ops: [
            {
              op: "insert",
              parent: "motion-root",
              node: {
                id: "motion-new",
                type: "rect",
                width: 10,
                height: 10,
                fill: "#00ff00",
              },
            },
          ],
        });
        await p.wait(100);
        expect(
          name,
          await p.eval<boolean>(
            `!!document.querySelector('[aria-label="Nodo Motion"] option[value="motion-new"]')`,
          ),
          "nodos concurrentes disponibles sin perder identidad del borrador",
        );
        await p.clickText("Cerrar Motion");
        expect(
          name,
          await p.eval<boolean>(
            `document.activeElement?.getAttribute('aria-label')==='Más acciones'`,
          ),
          "restaura foco",
        );
        notes[name] =
          "Timeline UI real, preview NodeView y cero ops comprobados. Narrow 500 px.";
      },
    },
    "motion-cancellation": {
      about:
        "Fault injection explícita: raster pendiente, revisión, cierre/documento y reexport sin cola bloqueada",
      timeout: 120000,
      run: async (p) => {
        const name = "motion-cancellation",
          id = await seed(p);
        const freeze = async () =>
          p.eval(
            `(()=>{window.__MotionRasterEntered=false;window.__MotionRealImage=window.Image;window.Image=class extends window.__MotionRealImage{set src(value){if(value.startsWith('data:image/svg')){window.__MotionRasterEntered=true;return;}super.src=value;}get src(){return super.src;}};})()`,
          );
        const restore = async () =>
          p.eval(`window.Image=window.__MotionRealImage`);
        const entered = async () => {
          for (let i = 0; i < 30; i++) {
            if (await p.eval<boolean>("window.__MotionRasterEntered"))
              return true;
            await p.wait(70);
          }
          return false;
        };
        await freeze();
        await p.eval(
          `(()=>{window.__MotionAbort=new AbortController();window.__MotionPending=fetch('/api/rpc',{method:'POST',headers:{'x-jav-client':'fixture','content-type':'application/json'},body:JSON.stringify({method:'exportMotion',params:{docId:${JSON.stringify(id)},id:'motion-root',format:'gif'}}),signal:window.__MotionAbort.signal}).then(r=>r.json()).catch(e=>({error:e.name}));})()`,
        );
        expect(
          name,
          await entered(),
          "entra en raster real cuyo onload se retiene por fault injection",
        );
        await p.eval("window.__MotionAbort.abort()");
        await restore();
        await p.wait(180);
        expect(
          name,
          (await p.eval<{ error: string }>("window.__MotionPending")).error ===
            "AbortError",
          "aborta espera de raster pendiente",
        );
        expect(
          name,
          (await p.eval<number>(
            `document.querySelectorAll('[data-motion-capture]').length`,
          )) === 0,
          "abort retira DOM sin esperar al raster",
        );
        await rpc("exportMotion", {
          docId: id,
          id: "motion-root",
          format: "gif",
        });
        await freeze();
        await p.eval(
          `(()=>{window.__MotionPending=fetch('/api/rpc',{method:'POST',headers:{'x-jav-client':'fixture','content-type':'application/json'},body:JSON.stringify({method:'exportMotion',params:{docId:${JSON.stringify(id)},id:'motion-root',format:'gif'}})}).then(r=>r.json());})()`,
        );
        expect(name, await entered(), "segundo raster entra tras cancelación");
        await rpc("batch", {
          docId: id,
          ops: [{ op: "update", id: "motion-box", props: { y: 55 } }],
        });
        await restore();
        await p.wait(150);
        const changed = await p.eval<{ ok: boolean; error: string }>(
          "window.__MotionPending",
        );
        expect(
          name,
          !changed.ok && /cancel|cambi/i.test(changed.error),
          "revisión cancela puente pendiente",
        );
        await rpc("exportMotion", {
          docId: id,
          id: "motion-root",
          format: "gif",
        });
        await p.click('[data-layer-id="motion-root"]');
        await clickHeaderAction(p, "Diseñar", "Motion");
        await p.wait(150);
        await select(p, "Formato Motion", "gif");
        await freeze();
        await p.clickText("Descargar Motion");
        expect(name, await entered(), "UI inicia exportación real");
        await p.clickText("Cerrar Motion");
        await restore();
        await p.wait(100);
        expect(
          name,
          (await p.eval<number>(
            `document.querySelectorAll('[data-motion-capture]').length`,
          )) === 0,
          "cerrar libera DOM de exportación",
        );
        await rpc("exportMotion", {
          docId: id,
          id: "motion-root",
          format: "gif",
        });
        await clickHeaderAction(p, "Diseñar", "Motion");
        await p.wait(150);
        await p.clickText("Reproducir");
        await rpc("createDocument", {
          name: "Motion documento distinto",
          template: "blank",
        });
        await p.wait(180);
        expect(
          name,
          !(await p.eval<boolean>(
            `!!document.querySelector('[role="dialog"][aria-label="Motion"]')`,
          )),
          "cambio de documento cierra sesión",
        );
        notes[name] =
          "Fault injection declarada de Image.src para mantener raster pendiente; cancelación, revisión, cierre y tres reexportaciones reales correctas.";
      },
    },
    "motion-formats": {
      about:
        "MP4/WebM/GIF/Lottie reales con decodificadores, movimiento y cancelación/reexport",
      timeout: 240000,
      run: async (p) => {
        const name = "motion-formats",
          id = await seed(p);
        const report: Record<string, unknown> = {};
        const downloads = resolve(ctx.out, "downloads");
        mkdirSync(downloads, { recursive: true });
        await p.send("Browser.setDownloadBehavior", {
          behavior: "allow",
          downloadPath: downloads,
        });
        await p.click('[data-layer-id="motion-root"]');
        await clickHeaderAction(p, "Diseñar", "Motion");
        await p.wait(150);
        await p.eval(
          readFileSync(
            join(
              process.cwd(),
              "node_modules/lottie-web/build/player/lottie.min.js",
            ),
            "utf8",
          ),
        );
        for (const format of ["mp4", "webm", "gif", "lottie"]) {
          const result = await rpc<{
            data: string;
            format: string;
            mimeType: string;
            width: number;
            height: number;
            durationMs: number;
            frames: number;
            warnings: string[];
          }>("exportMotion", { docId: id, id: "motion-root", format });
          const oldDownload = join(
            downloads,
            `motion.${format === "lottie" ? "json" : format}`,
          );
          rmSync(oldDownload, { force: true });
          await select(p, "Formato Motion", format);
          await p.clickText("Descargar Motion");
          const downloaded = join(
            downloads,
            `motion.${format === "lottie" ? "json" : format}`,
          );
          for (let wait = 0; wait < 150 && !existsSync(downloaded); wait++)
            await p.wait(100);
          expect(
            name,
            existsSync(downloaded),
            `${format}: descarga UI real completada`,
          );
          if (existsSync(downloaded))
            result.data = readFileSync(downloaded).toString("base64");
          const data = Buffer.from(result.data, "base64");
          const codec =
            format === "mp4"
              ? data.includes(Buffer.from("avc1"))
                ? "AVC/avc1"
                : "missing AVC"
              : format === "webm"
                ? data.includes(Buffer.from("V_VP9"))
                  ? "VP9/V_VP9"
                  : "missing VP9"
                : format;
          expect(
            name,
            !codec.startsWith("missing"),
            `${format}: códec real en contenedor ${codec}`,
          );

          writeFileSync(
            join(ctx.out, `motion.${format === "lottie" ? "json" : format}`),
            data,
          );
          expect(
            name,
            !data.includes(Buffer.from("MOTION_NOTES_CANARY")),
            `${format}: omite notas`,
          );
          const decoded = await p.eval<Record<string, unknown>>(`(async()=>{
     const result=${JSON.stringify(result)}, bytes=Uint8Array.from(atob(result.data),c=>c.charCodeAt(0)),canvas=document.createElement('canvas');canvas.width=320;canvas.height=200;const c=canvas.getContext('2d',{willReadFrequently:true});
     const hash=()=>{const a=c.getImageData(0,0,320,200).data;let n=2166136261;for(let i=0;i<a.length;i++)n=Math.imul(n^a[i],16777619);return n>>>0;};
     const timeout=new Promise((_,reject)=>setTimeout(()=>reject(Error('decoder timeout')),15000));
     return Promise.race([timeout,(async()=>{
      if(result.format==='gif'){
       const decoder=new ImageDecoder({data:bytes,type:'image/gif'});await decoder.tracks.ready;const track=decoder.tracks.selectedTrack;const hashes=[],delays=[];let total=0;
       try{for(let i=0;i<track.frameCount;i++){const {image}=await decoder.decode({frameIndex:i});c.clearRect(0,0,320,200);c.drawImage(image,0,0);hashes.push(hash());delays.push(image.duration);total+=image.duration;image.close();}return{frames:track.frameCount,width:canvas.width,height:canvas.height,durationMs:total/1000,hashes,delays,repeat:Number.isFinite(track.repetitionCount)?track.repetitionCount:'infinite'};}finally{decoder.close();}
      }
      if(result.format==='lottie'){
       const holder=document.createElement('div');holder.style.cssText='position:fixed;left:0;top:0;width:320px;height:200px;z-index:999';document.body.append(holder);
       const animation=lottie.loadAnimation({container:holder,renderer:'canvas',loop:false,autoplay:false,animationData:JSON.parse(new TextDecoder().decode(bytes)),rendererSettings:{clearCanvas:true,dpr:1}});
       try{await new Promise((resolve,reject)=>{animation.addEventListener('DOMLoaded',resolve);animation.addEventListener('data_failed',()=>reject(Error('Lottie data failed')));});const hashes=[];for(const t of [0,5,9]){animation.goToAndStop(t,true);await new Promise(r=>setTimeout(r,60));c.clearRect(0,0,320,200);c.drawImage(holder.querySelector('canvas'),0,0);hashes.push(hash());}return{frames:animation.totalFrames,width:canvas.width,height:canvas.height,durationMs:animation.getDuration(false)*1000,hashes};}finally{animation.destroy();holder.remove();}
      }
      const url=URL.createObjectURL(new Blob([bytes],{type:result.mimeType})),v=document.createElement('video');v.muted=true;v.preload='auto';v.src=url;document.body.append(v);
      try{await new Promise((resolve,reject)=>{v.onloadeddata=resolve;v.onerror=()=>reject(Error(v.error?.message));});const hashes=[];for(const t of [.001,.5,.9]){v.currentTime=t;await new Promise((resolve,reject)=>{v.onseeked=resolve;v.onerror=reject;});c.drawImage(v,0,0);hashes.push(hash());}return{width:v.videoWidth,height:v.videoHeight,durationMs:v.duration*1000,hashes};}finally{v.removeAttribute('src');v.load();v.remove();URL.revokeObjectURL(url);}
     })()]).catch(e=>({error:String(e),stack:e.stack}));})()`);
          if (decoded?.error)
            expect(
              name,
              false,
              `${format}: decoder error ${JSON.stringify(decoded)}`,
            );
          report[format] = {
            bytes: data.length,
            codec,
            magic: data.subarray(0, 12).toString("hex"),
            warnings: result.warnings,
            ...decoded,
          };
          expect(
            name,
            new Set(decoded.hashes as number[]).size >= 3,
            `${format}: reproducción real con frames distintos`,
          );
          expect(
            name,
            decoded.width === 320 &&
              decoded.height === 200 &&
              Math.abs(Number(decoded.durationMs) - 1000) < 35,
            `${format}: duración/dimensiones ${JSON.stringify(decoded)}`,
          );
        }
        await p.clickText("Cerrar Motion");
        const positions: Record<string, number[]> = {};
        for (const kind of ["ease-in-out", "hold"]) {
          const keys =
            kind === "hold"
              ? [
                  { timeMs: 0, value: 20, easing: "hold" },
                  { timeMs: 500, value: 120, easing: "linear" },
                  { timeMs: 1000, value: 220, easing: "linear" },
                ]
              : motion.tracks[0]!.keyframes;
          await rpc("setMotion", {
            docId: id,
            id: "motion-root",
            motion: {
              ...motion,
              tracks: [
                { nodeId: "motion-box", property: "x", keyframes: keys },
              ],
            },
          });
          await p.wait(100);
          const proof = await rpc<{ data: string }>("exportMotion", {
            docId: id,
            id: "motion-root",
            format: "lottie",
          });
          const pixels = await p.eval<number[]>(
            `(async()=>{const h=document.createElement('div');h.style.cssText='width:320px;height:200px';document.body.append(h);const a=lottie.loadAnimation({container:h,renderer:'canvas',autoplay:false,loop:false,animationData:JSON.parse(atob(${JSON.stringify(proof.data)})),rendererSettings:{dpr:1}});try{await new Promise(r=>a.addEventListener('DOMLoaded',r));const positions=[];for(const frame of [0,2.5,5,7.5]){a.goToAndStop(frame,true);const c=h.querySelector('canvas').getContext('2d'),d=c.getImageData(0,0,320,200).data;let sum=0,count=0;for(let i=0;i<d.length;i+=4){if(d[i]>200&&d[i+1]<40&&d[i+2]<40){sum+=(i/4)%320;count++;}}positions.push(sum/count);}return positions;}finally{a.destroy();h.remove();}})()`,
          );
          positions[kind] = pixels;
          const expected =
            kind === "hold"
              ? [49.5, 49.5, 149.5, 199.5]
              : [49.5, 74.5, 149.5, 224.5];
          expect(
            name,
            Array.isArray(pixels) &&
              pixels.every((v, i) => Math.abs(v - expected[i]!) < 1),
            `Lottie ${kind}: fidelidad por centroide real ${JSON.stringify(pixels)}`,
          );
        }
        report.lottieEasingPixels = positions;
        const dimensionsMotion = {
          ...motion,
          tracks: (["width", "height"] as const).map((property) => ({
            nodeId: "motion-box",
            property,
            keyframes: [
              { timeMs: 0, value: 60, easing: "linear" },
              {
                timeMs: 1000,
                value: property === "width" ? 120 : 100,
                easing: "linear",
              },
            ],
          })),
        };
        await rpc("setMotion", {
          docId: id,
          id: "motion-root",
          motion: dimensionsMotion,
        });
        await p.wait(100);
        const dimensionsResult = await rpc<{
          data: string;
          warnings: string[];
        }>("exportMotion", { docId: id, id: "motion-root", format: "lottie" });
        const geometry = await p.eval<number[][]>(
          `(async()=>{const h=document.createElement('div');h.style.cssText='width:320px;height:200px';document.body.append(h);const a=lottie.loadAnimation({container:h,renderer:'canvas',autoplay:false,loop:false,animationData:JSON.parse(atob(${JSON.stringify(dimensionsResult.data)})),rendererSettings:{dpr:1}});try{await new Promise(r=>a.addEventListener('DOMLoaded',r));const sizes=[];for(const frame of [0,5,9]){a.goToAndStop(frame,true);const d=h.querySelector('canvas').getContext('2d').getImageData(0,0,320,200).data;let minX=320,maxX=-1,minY=200,maxY=-1;for(let i=0;i<d.length;i+=4)if(d[i]>200&&d[i+1]<40&&d[i+2]<40){const x=(i/4)%320,y=Math.floor(i/4/320);minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}sizes.push([maxX-minX+1,maxY-minY+1]);}return sizes;}finally{a.destroy();h.remove();}})()`,
        );
        expect(
          name,
          JSON.stringify(geometry) ===
            JSON.stringify([
              [60, 60],
              [90, 80],
              [114, 96],
            ]) &&
            dimensionsResult.warnings.some((w) => w.includes("editables")),
          "Lottie: width/height nativos fieles al renderer",
        );
        report.lottieDimensionsPixels = geometry;
        await rpc("setMotion", { docId: id, id: "motion-root", motion });
        await p.wait(100);
        // Complex content deliberately requires the real raster sequence, not a fabricated JSON.
        await rpc("batch", {
          docId: id,
          ops: [
            {
              op: "update",
              id: "motion-box",
              props: { shadow: { x: 2, y: 2, blur: 4, color: "#000000" } },
            },
          ],
        });
        await p.wait(180);
        const raster = await rpc<{ data: string; warnings: string[] }>(
          "exportMotion",
          { docId: id, id: "motion-root", format: "lottie" },
        );
        writeFileSync(
          join(ctx.out, "motion-raster.json"),
          Buffer.from(raster.data, "base64"),
        );
        const rasterProof = await p.eval<{ hashes: string[]; assets: number }>(
          `(async()=>{const data=JSON.parse(atob(${JSON.stringify(raster.data)})),holder=document.createElement('div');holder.style.cssText='width:320px;height:200px';document.body.append(holder);const a=lottie.loadAnimation({container:holder,renderer:'canvas',autoplay:false,loop:false,animationData:data,rendererSettings:{dpr:1}});try{await new Promise(r=>a.addEventListener('DOMLoaded',r));const hashes=[];for(const t of [0,5,9]){a.goToAndStop(t,true);await new Promise(r=>setTimeout(r,80));const d=holder.querySelector('canvas').getContext('2d').getImageData(0,0,320,200).data;let hash=2166136261;for(let i=0;i<d.length;i++)hash=Math.imul(hash^d[i],16777619);hashes.push(String(hash>>>0));}return{hashes,assets:data.assets.length};}finally{a.destroy();holder.remove();}})()`,
        );
        expect(
          name,
          raster.warnings.some(
            (w) => w.includes("motion-box") && w.includes("rasterizada"),
          ) &&
            rasterProof.assets === 10 &&
            new Set(rasterProof.hashes).size === 3,
          "Lottie raster reproducido con cambios y avisos",
        );
        report.raster = {
          warnings: raster.warnings,
          assets: rasterProof.assets,
          hashes: rasterProof.hashes,
        };
        // Abort real capture via HTTP disconnect, then export again through the same bridge/queue.
        const cancellation = await p.eval(
          `(async()=>{const c=new AbortController();const work=fetch('/api/rpc',{method:'POST',headers:{'x-jav-client':'fixture','content-type':'application/json'},body:JSON.stringify({method:'exportMotion',params:{docId:${JSON.stringify(id)},id:'motion-root',format:'gif'}}),signal:c.signal});setTimeout(()=>c.abort(),30);try{await work;return false;}catch(e){return e.name==='AbortError';}})()`,
        );
        expect(
          name,
          cancellation === true,
          "cancela trabajo real por señal HTTP",
        );
        await p.wait(200);
        const again = await rpc<{ data: string }>("exportMotion", {
          docId: id,
          id: "motion-root",
          format: "gif",
        });
        expect(
          name,
          Buffer.from(again.data, "base64").subarray(0, 6).toString() ===
            "GIF89a",
          "reexport funcional tras cancelación",
        );
        expect(
          name,
          (await p.eval<number>(
            `document.querySelectorAll('[data-motion-capture]').length`,
          )) === 0,
          "limpieza DOM tras trabajos",
        );
        report.cancellation = {
          aborted: cancellation,
          reexportBytes: Buffer.from(again.data, "base64").length,
          remainingStages: 0,
        };
        writeFileSync(
          join(ctx.out, "motion-decode-report.json"),
          JSON.stringify(report, null, 2),
        );
        notes[name] = JSON.stringify(report);
      },
    },
  };
}
