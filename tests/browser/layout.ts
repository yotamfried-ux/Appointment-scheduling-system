import type { Page } from "@playwright/test";

/** What a Hebrew reader would call crooked, measured on the drawn page: direction, reading order of numbers, equal side margins, level rows. */
export const crooked = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    const HE = /[\u0590-\u05FF]/;
    const shown = (e: Element) => !e.closest(".sr-only, nextjs-portal, script, style, svg") && (e as HTMLElement).checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const say = (why: string, e: Element, text = e.textContent ?? "") => out.push(`${why}: <${e.tagName.toLowerCase()} class="${String(e.getAttribute("class") ?? "").slice(0, 50)}"> "${text.trim().replace(/\s+/g, " ").slice(0, 60)}"`);

    // 1. Hebrew is laid out right to left and starts at the right; 2. ranges, phones, addresses read left to right
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      const e = n.parentElement!;
      const text = n.data;
      if (!text.trim() || !shown(e)) continue;
      const cs = getComputedStyle(e);
      if (HE.test(text)) {
        if (cs.direction === "ltr") say("Hebrew laid out left to right", e, text);
        else if (cs.textAlign === "left") say("Hebrew aligned to the left", e, text);
      }
      for (const m of text.matchAll(/\d{1,2}:\d{2}\s?[-–]\s?\d{1,2}:\d{2}|\+?\d[\d-]{7,}\d|[\w.+-]+@[\w-]+\.[\w.]+|https?:\/\/\S+/g)) {
        const at = (i: number) => { const r = document.createRange(); r.setStart(n!, i); r.setEnd(n!, i + 1); return r.getBoundingClientRect(); };
        const a = at(m.index), b = at(m.index + m[0].length - 1);
        if (a.width && b.width && Math.abs(a.top - b.top) < 4 && a.left > b.left) say("number or address drawn backwards", e, m[0]);
      }
    }
    for (const i of document.querySelectorAll<HTMLInputElement>("input[placeholder], textarea[placeholder]")) if (shown(i) && HE.test(i.placeholder) && getComputedStyle(i).direction === "ltr") say("Hebrew placeholder left to right", i, i.placeholder);

    // 3. the page column has the same margin on both sides
    const framed = (e: Element) => { const c = getComputedStyle(e); return parseFloat(c.borderTopWidth) > 0 && parseFloat(c.borderInlineStartWidth) > 0 && parseFloat(c.borderTopLeftRadius) > 4; };
    const w = document.documentElement.clientWidth;
    for (const e of document.querySelectorAll("header > div, main, main > *, main > * > *")) {
      const r = e.getBoundingClientRect();
      const wrapper = e.matches("header > div, main");
      if (!shown(e) || e.closest("[aria-hidden=true]") || r.width < w * 0.6 || r.height < 8 || !(wrapper || framed(e))) continue;
      const p = e.parentElement!; // a frame beside something else in a row may sit to one side
      if (!e.matches("main") && [...p.children].some((k) => k !== e && k.getBoundingClientRect().top < r.bottom && k.getBoundingClientRect().bottom > r.top)) continue;
      if (Math.abs(r.left - (w - r.right)) > 2) say(`side margins ${Math.round(r.left)} / ${Math.round(w - r.right)}`, e);
    }
    // 4. framed neighbours in one row have one height; controls in one row share a line
    for (const p of document.querySelectorAll("body *")) {
      if (p.children.length < 2 || !shown(p)) continue;
      const d = getComputedStyle(p).display;
      if (!d.includes("grid") && !d.includes("flex")) continue;
      const kids = [...p.children].filter(shown);
      const groups = [kids.filter((k) => framed(k) && getComputedStyle(k).position !== "sticky" && k.getBoundingClientRect().height > 60), kids.filter((k) => k.matches("button, a[data-slot=button], input, select, [role=combobox]"))];
      groups.forEach((g, gi) => g.slice(1).forEach((k, i) => {
        const a = g[i].getBoundingClientRect(), b = k.getBoundingClientRect();
        const row = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.height, b.height) / 2;
        if (row && (Math.abs(a.height - b.height) > 2 || Math.abs(a.top - b.top) > 2)) say(`${gi ? "controls" : "cards"} not level (${Math.round(a.height)}@${Math.round(a.top)} / ${Math.round(b.height)}@${Math.round(b.top)})`, k);
      }));
    }
    return [...new Set(out)];
  });
