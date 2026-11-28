import type { Page } from "./page.ts";

export const HEADER_ACTIONS = "[data-jav-more-trigger]";

/** Follow the visible menu route with pointer input; never click a hidden former header control. */
async function clickMenuLabel(p: Page, label: string) {
  const found = await p.eval<boolean>(`(()=>{for(const e of document.querySelectorAll('[data-header-qa-target]'))e.removeAttribute('data-header-qa-target');const e=[...document.querySelectorAll('.jav-popover[data-state="open"] button,.jav-popover[data-state="open"] [role="menuitem"]')].find(e=>e.getClientRects().length&&!e.closest('[inert]')&&(e.getAttribute('aria-label')===${JSON.stringify(label)}||e.textContent.trim().startsWith(${JSON.stringify(label)})));if(!e)return false;e.dataset.headerQaTarget='';return true})()`);
  if (!found || !(await p.click("[data-header-qa-target]"))) throw new Error(`No se pudo pulsar «${label}» en Más acciones`);
  await p.wait(180);
}

export async function openHeaderMenu(p: Page, category: string) {
  const expanded = await p.eval<boolean>(`document.querySelector('${HEADER_ACTIONS}')?.getAttribute('aria-expanded')==='true'`);
  if (!expanded) {
    if (!(await p.click(HEADER_ACTIONS))) throw new Error("No apareció Más acciones");
    await p.wait(180);
  }
  await clickMenuLabel(p, category);
}

export async function clickHeaderAction(p: Page, category: string, action: string) {
  await openHeaderMenu(p, category);
  await clickMenuLabel(p, action);
}
