// Inspección con la vista Electron real. Los eventos llegan en DIP de la vista, incluso en pantallas Retina.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { jpegSize } from "../../src/server/web/liveExtract.ts";
import type { CaptureInspection } from "../../src/core/editorProtocol.ts";

type Msg = Record<string, unknown>;
interface Page {
  eval<T>(expression: string): Promise<T>;
  send<T>(method: string, params?: Msg): Promise<T>;
  close(): void;
}
interface Context {
  editor: Page;
  url: string;
  openGuest(): Promise<Page>;
  send(body: Msg): Promise<{ ref: string }>;
  reply(type: string, ref: string): Promise<{m: Msg}>;
  lastState(): Promise<Msg | undefined>;
}
async function until<T>(label: string, read: () => Promise<T | false | undefined>): Promise<T> {
  const end = Date.now() + 12_000;
  while (Date.now() < end) { const value = await read(); if (value) return value; await delay(30); }
  throw new Error("Tiempo agotado: " + label);
}

export async function checkInspector({ editor, url, send, reply, lastState, openGuest }: Context) {
  const command = async (body: Msg, type: string) => (await reply(type, (await send(body)).ref)).m;
  const clicked = async (selector: string) => until(selector, () => editor.eval<boolean>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
    el.click(); return true;
  })()`));
  await clicked('[aria-label="Navegador web"]');
  await until("vista abierta", async () => { const s = await lastState(); return s?.embedded === true && s.state === "open"; });
  const navigation = await command({ type: "capture:navigate", url }, "capture:navigated");
  assert.equal(navigation.ok, true, JSON.stringify(navigation));
  const page = await openGuest();
  const inspect = async () => (await lastState())?.inspection as CaptureInspection | undefined;
  const waitSelection = (locked: boolean, tag: string) => until(tag, async () => {
    const s = await inspect();
    const i = s ? s.keys.indexOf(s.activeKey) : -1;
    return s?.locked === locked && s.path[i]?.split(/[.# :([]/)[0] === tag ? s : undefined;
  });
  const choose = async (s: CaptureInspection, tag: string) => {
    const index = s.path.findIndex(t => t.split(/[.# :([]/)[0] === tag);
    assert.ok(index >= 0, JSON.stringify(s.path));
    const response = await command({ type: "capture:parent", targetKey: s.keys[index] }, "capture:picked");
    assert.equal(response.ok, true, JSON.stringify(response));
    assert.equal(response.activeKey, s.keys[index]);
    return waitSelection(true, tag);
  };
  const point = async (selector: string, scale: number) => {
    const rect = await page.eval<{x:number;y:number;width:number;height:number}>(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
    return { x: (rect.x + rect.width / 2) * scale, y: (rect.y + rect.height / 2) * scale };
  };
  const mouse = async (pt: {x:number;y:number}, lock = false) => {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...pt });
    if (lock) for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, ...pt, button: "left", clickCount: 1 });
  };
  try {
    await until("página lista", async () => (await page.eval("document.readyState")) === "complete" && ((await lastState())?.readiness as {phase:string})?.phase === "ready");
    const natural = await page.eval<number>("innerWidth");
    await page.eval("document.querySelector('main').scrollTop=88; true");
    const z = await command({ type: "capture:zoom", mode: 75 }, "capture:zoomChanged");
    assert.ok(z.ok, JSON.stringify(z));
    assert.equal(await page.eval("innerWidth"), natural);
    const seek = await send({ type: "capture:pick" });
    const icon = await point("button path", .75);
    await until("botón bajo el puntero", async () => { await mouse(icon); const s = await inspect(); return s && !s.locked && s.label.startsWith("button") ? s : undefined; });
    await mouse(icon, true);
    const picked = (await reply("capture:picked", seek.ref)).m;
    assert.ok(picked.ok, JSON.stringify(picked));
    const trail = await waitSelection(true, "button");
    assert.ok(trail.path.some(t => t.startsWith("section#pricing")) && trail.path.some(t => t.startsWith("article.plan")));
    assert.equal(await page.eval("clicks"), 0);
    const card = await choose(trail, "article");
    const body = await choose(card, "body");
    const shape = await choose(body, "path");
    const saved = await command({ type: "capture:take", region: "element", delayMs: 0, targetKey: shape.activeKey }, "capture:done");
    assert.ok(saved.ok, JSON.stringify(saved));
    const ghost = await editor.eval<{w:number;h:number;data:string} | undefined>(`window.__f4.msgs.find(x => x.m.type==='capture:ghost' && x.m.ref===${JSON.stringify(saved.ref)})?.m`);
    assert.ok(ghost);
    assert.deepEqual([ghost.w, ghost.h], [14, 14]);
    const bitmap = jpegSize(Buffer.from(ghost.data, "base64"));
    const dpr = await page.eval<number>("devicePixelRatio");
    assert.deepEqual(bitmap, { w: Math.round(14*dpr), h: Math.round(14*dpr) });
    assert.equal(saved.width, 14); assert.equal(saved.height, 14);
    assert.equal(saved.svgs, 1);
    assert.equal(saved.texts, 0);
    // El cambio de escala conserva la hoja y el ancho con el que se va a exportar.
    assert.equal((await command({ type: "capture:zoom", mode: 50 }, "capture:zoomChanged")).ok, true);
    assert.equal((await waitSelection(true, "path")).activeKey, shape.activeKey);
    assert.equal(await page.eval("innerWidth"), natural);
    const link = await point("article a", .5);
    await mouse(link, true);
    assert.equal(await page.eval("location.hash"), "");
    await page.eval("const p=document.querySelector('button path'); p.replaceWith(p.cloneNode(true)); true");
    await until("selección eliminada", async () => !(await inspect())?.locked);
    const stale = await command({ type: "capture:take", region: "element", delayMs: 0, targetKey: shape.activeKey }, "capture:done");
    assert.equal(stale.ok, false);
    const previousGeneration = ((await lastState())!.readiness as {generation: number}).generation;
    await command({ type: "capture:parent", action: "clear" }, "capture:picked");
    await mouse(link, true);
    await until("navegación normal", async () => (await page.eval("location.hash")) === "#destino");
    await until("ruta lista", async () => { const r=(await lastState())?.readiness as {phase:string;generation:number}; return r?.phase === "ready" && r.generation > previousGeneration; });
    await until("foco inicial de inspección", () => editor.eval<boolean>(`(() => {
      const b=document.querySelector('[aria-label="Elegir elemento"]'); if (!b || b.getAttribute('aria-disabled')==='true') return false;
      b.focus();return document.activeElement === b;
    })()`));
    const press = async (key: string, code: number) => {
      await editor.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode: code, ...(key === "Enter" ? { text: "\r" } : {}) });
      await editor.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code });
    };
    await press("Enter", 13);
    await waitSelection(true, "body");
    for (const tag of ["main", "section", "article", "button", "svg", "path"]) {
      await until("foco en miga", () => editor.eval<boolean>("document.activeElement?.getAttribute('aria-current')==='location'"));
      await press("ArrowDown", 40);
      const labels = await until("hijos de " + tag, async () => {
        const items = await editor.eval<string[]>("Array.from(document.querySelectorAll('nav [role=menuitem]'), e=>e.textContent)");
        return items.some(name => name.split(/[.# :([]/)[0] === tag) ? items : undefined;
      });
      for (let i = 0; i < labels.length; i++) {
        if ((await editor.eval<string>("document.activeElement?.textContent || ''")).split(/[.# :([]/)[0] === tag) break;
        await press("ArrowDown", 40);
      }
      await press("Enter", 13);
      await waitSelection(true, tag);
    }
    const fromKeys = await inspect();
    assert.equal((await command({ type: "capture:take", region: "element", targetKey: fromKeys!.activeKey, delayMs: 0 }, "capture:done")).width, 14);
    const geometry = await page.eval<{width:number;height:number;visualWidth:number}>(`(() => {
      const card=document.querySelector('article'); card.style.transform='rotate(8deg)';
      const css=getComputedStyle(card); return {width:parseFloat(css.width), height:parseFloat(css.height),visualWidth:card.getBoundingClientRect().width};
    })()`);
    assert.ok(Math.abs(geometry.visualWidth - geometry.width) > 1);
    const turned = await choose(fromKeys!, "article");
    assert.ok(turned.label.endsWith(`${Math.round(geometry.width)}×${Math.round(geometry.height)}`), turned.label);
    const turnedFrame = await command({ type: "capture:take", region: "element", targetKey: turned.activeKey, delayMs: 0 }, "capture:done");
    assert.ok(turnedFrame.ok && Math.abs(Number(turnedFrame.width) - geometry.width) <= 2);
    assert.ok(Math.abs(Number(turnedFrame.height) - geometry.height) <= 2);
    await command({ type: "capture:parent", action: "clear" }, "capture:picked");
    const iframePick = await send({ type: "capture:pick" });
    const framePoint = await point("iframe", .5);
    await until("marco bajo el puntero", async () => { await mouse(framePoint); return (await inspect())?.label.includes("(marco)"); });
    await mouse(framePoint, true);
    assert.ok((await reply("capture:picked", iframePick.ref)).m.ok);
    const frame = await waitSelection(true, "iframe");
    const opaque = await command({ type: "capture:take", region: "element", targetKey: frame.activeKey, delayMs: 0 }, "capture:done");
    assert.equal(opaque.placeholders, 1);
    await page.eval("document.querySelector('iframe').src='/opened.html'; true");
    await until("marco navegado", async () => !(await inspect())?.locked);
    assert.equal((await command({ type: "capture:zoom", mode: 100 }, "capture:zoomChanged")).ok, true);
    const resizedWidth = natural === 460 ? 440 : 460;
    await send({ type: "capture:viewRect", x: 80, y: 130, w: resizedWidth, h: 520 });
    await until("ancho natural tras quitar la escala", async () => await page.eval("innerWidth") === resizedWidth);
    await page.eval(`(() => {
      const host = document.createElement('aside');
      Object.assign(host.style, {position:'fixed', left:'16px', top:'16px', zIndex:'9999'});
      document.body.append(host);
      let parent = host;
      for (let i=0; i<70; i++) parent = parent.appendChild(document.createElement('div'));
      const control = parent.appendChild(document.createElement('button'));
      control.id = 'moving'; control.appendChild(document.createTextNode('Control'));
      control.appendChild(document.createElement('i'));
      control.animate([{transform:'translateX(0)'},{transform:'translateX(6px)'}],
        {duration:200, direction:'alternate', iterations:Infinity});
      const other = host.cloneNode(true);
      other.style.left = '160px';
      other.querySelector('button').id = 'other-branch';
      document.body.append(other);
      return true;
    })()`);
    const deepPick = await send({ type: "capture:pick" });
    const other = await point("#other-branch", 1);
    await until("primera rama profunda", async () => { await mouse(other); return (await inspect())?.label.startsWith("button"); });
    const firstKey = (await inspect())!.activeKey;
    const moving = await point("#moving", 1);
    await until("control animado", async () => { await mouse(moving); const s=await inspect(); return s && !s.locked && s.activeKey !== firstKey && s.label.startsWith("button"); });
    await mouse(moving, true);
    assert.ok((await reply("capture:picked", deepPick.ref)).m.ok);
    const deep = await waitSelection(true, "button");
    assert.equal(deep.path.length, 32);
    assert.ok(deep.path.some(label => label.startsWith("body")));
    const children = await command({ type:"capture:parent", action:"children", targetKey:deep.activeKey }, "capture:picked");
    assert.ok(children.ok);
    const child = (children.children as {key:string;label:string}[]).find(item => item.label === "i");
    assert.ok(child);
    assert.ok((await command({ type:"capture:parent", targetKey:child.key }, "capture:picked")).ok);
    assert.equal((await waitSelection(true, "i")).activeKey, child.key);
    const movedButton = await choose((await inspect())!, "button");
    const buttonTake = { type: "capture:take", region: "element", targetKey: movedButton.activeKey, delayMs: 0 };
    assert.equal((await command(buttonTake, "capture:done")).ok, true);
    await page.eval(`(() => {
      const old = document.querySelector('aside > div');
      const replacement = document.createElement('div');
      old.replaceWith(replacement); replacement.append(...old.childNodes); return true;
    })()`);
    const replaced = await command(buttonTake, "capture:done");
    assert.equal(replaced.ok, false);
    await command({ type:"capture:parent", action:"clear" }, "capture:picked");
    const device = await command({ type: "capture:device", device: "tablet" }, "capture:deviceChanged");
    assert.equal(device.ok, true);
    const fit = await command({ type: "capture:zoom", mode: "fit" }, "capture:zoomChanged");
    assert.equal(fit.ok, true);
    assert.equal(await page.eval("innerWidth"), 768);
    const fitted = await until("escala ajustada al panel", async () => {
      const setting = (await lastState())?.preview as {scale:number;mode:unknown;width:number} | undefined;
      return setting?.mode === "fit" && setting.width === 768 && setting.scale < 1 ? setting.scale : undefined;
    });
    return { naturalWidth: natural, resizedWidth, movingDeepControl: true, replacedAncestorRejected: true, bitmap, dpr, previewScales: [.5,.75,"fit"], path: trail.path, exactVector: [saved.width, saved.height], staleRejected: true, browseLink: true, keyboardExactPath: true, frameHostInvalidated: true, rotatedBorderBox: geometry.width,
      rotatedGeometry: { ...geometry, importedWidth: turnedFrame.width, importedHeight: turnedFrame.height },
      fitWidth: 768, fitScale: fitted };
  } catch (err) {
    console.error("Estado del fixture al fallar:", JSON.stringify(await editor.eval(`({focus:document.activeElement?.outerHTML.slice(0,240), messages:window.__f4.msgs.slice(-8).map(({m})=>({type:m.type, code:m.code, phase:m.readiness?.phase, label:m.label ?? m.inspection?.label, locked:m.inspection?.locked}))})`)));
    throw err;
  } finally { page.close(); }
}
