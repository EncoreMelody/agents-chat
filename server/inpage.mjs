// These functions run inside the web page (see Chrome.run), so each one stands alone: nothing from outside may be used in it.

/** The page as text: headings, lists, tables and numbered links ⟦12⟧. What is typed in forms is left out. */
export function readPage(max) {
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "CANVAS", "HEAD", "OBJECT", "EMBED", "VIDEO", "AUDIO"]);
  const links = [], numbers = new Map(), out = [], view = [];
  let size = 0, seen = 0, cut = false;
  const put = (s) => { if (cut || !s) return; size += s.length; if (size > max) { cut = true; return; } out.push(s); };
  const flat = (s) => s.replace(/\s+/g, " ");
  const number = (href) => { if (!numbers.has(href)) { if (links.length >= 2000) return null; links.push(href); numbers.set(href, links.length); } return numbers.get(href); };
  const kids = (e) => (e.shadowRoot ? e.shadowRoot : e.tagName === "SLOT" && e.assignedNodes().length ? { childNodes: e.assignedNodes() } : e).childNodes;
  const grab = (e, pre) => { const from = out.length; for (const c of kids(e)) walk(c, pre); return out.splice(from).join(""); };
  const boxes = new WeakMap();
  const onScreen = (e) => {
    if (!boxes.has(e)) { const b = e.getBoundingClientRect(); boxes.set(e, b.width > 0 && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth); }
    return boxes.get(e);
  };
  function table(e) {
    const rows = [...e.rows];
    if (!rows.length || e.querySelector("table") || rows.some((r) => [...r.cells].some((c) => c.textContent.length > 600))) return false;
    put("\n\n");
    rows.forEach((r, i) => {
      const cells = [...r.cells].map((c) => flat(grab(c)).trim().replaceAll("|", "\\|"));
      put(`| ${cells.join(" | ")} |\n`);
      if (!i) put(`|${cells.map(() => " --- |").join("")}\n`);
    });
    put("\n");
    return true;
  }
  function walk(n, pre) {
    if (cut) return;
    if (n.nodeType === 3) {
      const t = pre ? n.data : flat(n.data);
      put(t);
      if (seen < 1500 && t.trim() && n.parentElement && onScreen(n.parentElement)) { view.push(t.trim()); seen += t.length; }
      return;
    }
    if (n.nodeType !== 1 || SKIP.has(n.tagName)) return;
    const css = getComputedStyle(n);
    if (css.display === "none" || css.visibility === "hidden") return;
    const tag = n.tagName.toUpperCase();
    if (tag === "BR") return put("\n");
    if (tag === "HR") return put("\n\n---\n\n");
    if (tag === "IMG" || tag === "SVG") { const alt = flat(n.getAttribute("alt") ?? n.getAttribute("aria-label") ?? "").trim(); if (alt) put(`［圖：${alt}］`); return; }
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") { const name = n.getAttribute("aria-label") ?? n.placeholder ?? n.name; if (n.type !== "hidden" && name) put(`［欄位：${flat(name).trim()}］`); return; }
    if (tag === "IFRAME" || tag === "FRAME") { try { if (n.contentDocument?.body) { put("\n\n"); walk(n.contentDocument.body); put("\n\n"); } } catch { /* another site */ } return; }
    if (tag === "TABLE" && table(n)) return;
    if (tag === "PRE") { put(`\n\n\`\`\`\n${grab(n, true).trim().replaceAll(" ", "\u0001")}\n\`\`\`\n\n`); return; } // these spaces mean something
    if (tag === "BUTTON" || n.getAttribute("role") === "button") { const t = flat(grab(n) || n.getAttribute("aria-label") || n.title || "").trim(); if (t) put(t.length < 60 ? `［按鈕：${t}］` : t); return; }
    if (/^H[1-6]$/.test(tag)) { const t = flat(grab(n)).trim(); if (t) put(`\n\n${"#".repeat(Number(tag[1]))} ${t}\n\n`); return; }
    if (tag === "LI") { put(`\n- ${grab(n).trim().replace(/\n{2,}/g, "\n")}\n`); return; }
    if (tag === "A" && /^https?:/.test(n.href)) {
      const t = grab(n) || flat(n.getAttribute("aria-label") ?? n.title ?? "");
      const same = n.href.split("#")[0] === location.href.split("#")[0];
      const no = t.trim() && !same ? number(n.href) : null;
      put(no ? `${t.trimEnd()}⟦${no}⟧` : t);
      return;
    }
    const block = !/^(inline|contents|ruby)/.test(css.display);
    if (block) put("\n");
    for (const c of kids(n)) walk(c, pre);
    if (block) put(tag === "P" ? "\n\n" : "\n");
  }
  if (document.body) walk(document.body);
  const tidy = (s) => s.replace(/[ \t\u00a0]+\n/g, "\n").replace(/\n[ \t]+(?!-)/g, "\n").replace(/^-[ \t]*$/gm, "").replace(/\n{3,}/g, "\n\n").replace(/^(- .*)\n\n(?=- )/gm, "$1\n").replaceAll("\u0001", " ").trim();
  const high = document.documentElement.scrollHeight - innerHeight;
  return {
    title: document.title, url: location.href, text: tidy(out.join("")), cut, links, view: flat(view.join(" ")).slice(0, 1500), selected: String(getSelection() ?? "").trim().slice(0, 6000),
    where: high > 40 ? Math.round((scrollY / high) * 100) : null,
  };
}

/** to: up, down, top, bottom. Tells how far down the page is now, in percent. */
export async function scrollPage(to) {
  const step = innerHeight * 0.85;
  const before = document.documentElement.scrollHeight;
  if (to === "top") scrollTo(0, 0); else if (to === "bottom") scrollTo(0, before); else scrollBy(0, to === "up" ? -step : step);
  await new Promise((r) => setTimeout(r, 1200)); // some pages load more when they get there
  const all = document.documentElement.scrollHeight;
  return { where: Math.min(100, Math.round((scrollY / Math.max(1, all - innerHeight)) * 100)), more: all > before + 20 };
}

/** Marks these words on the page like a highlighter, and brings them into view. Spaces and line breaks do not count. */
export function findText(text, color, name) {
  const bare = (s) => s.replace(/\s+/g, "").toLowerCase();
  const want = bare(text);
  const parts = [];
  let all = "";
  const look = (root) => {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 1) { if (n.shadowRoot) look(n.shadowRoot); continue; }
      const p = n.parentElement;
      if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(p.tagName) || !p.getClientRects().length) continue;
      const t = bare(n.data);
      if (t) { parts.push({ n, at: all.length, long: t.length }); all += t; }
    }
  };
  look(document.body);
  const from = want ? all.indexOf(want) : -1;
  if (from < 0) return { found: false };
  const point = (i, end) => { // the i-th letter that counts, back in its own text
    const p = parts.find((x) => i >= x.at && i < x.at + x.long);
    let k = i - p.at, at = 0;
    for (; at < p.n.data.length; at++) if (/\S/.test(p.n.data[at]) && k-- === 0) break;
    return [p.n, end ? at + 1 : at];
  };
  const r = document.createRange();
  r.setStart(...point(from)); r.setEnd(...point(from + want.length - 1, true));
  const id = `agents-chat-${name}`;
  const marks = CSS.highlights.get(id) ?? new Highlight();
  marks.add(r); CSS.highlights.set(id, marks);
  if (![...document.adoptedStyleSheets].some((x) => x.cssRules[0]?.selectorText === `::highlight(${id})`)) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`::highlight(${id}) { background-color: color-mix(in srgb, ${color} 38%, #fff59a); color: #111; }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  r.startContainer.parentElement.scrollIntoView({ block: "center", behavior: "smooth" });
  return { found: true };
}

/** Would an arrow key change a field of the page instead of turning it? */
export function inField() {
  let e = document.activeElement;
  for (let next; e && (next = e.shadowRoot?.activeElement ?? (e.tagName === "IFRAME" && e.contentDocument?.activeElement)); ) e = next;
  return Boolean(e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT|VIDEO|AUDIO|IFRAME)$/.test(e.tagName) || /^(slider|spinbutton|radio|tab|menuitem|option|listbox|combobox|textbox|treeitem|gridcell)/.test(e.getAttribute("role") ?? "")));
}

/** Finds what can be clicked and carries these words, and brings it into view. It clicks nothing: the caller decides.
 *  nth counts from the top when several carry them. x and y are where to click. */
export async function findButton(text, nth) {
  const bare = (s) => (s ?? "").replace(/\s+/g, "").toLowerCase(), flat = (s) => (s ?? "").replace(/\s+/g, " ").trim();
  const CAN = "button,a[href],summary,[onclick],input[type=button],input[type=submit],input[type=reset],input[type=checkbox],input[type=radio],"
    + ["button", "link", "tab", "menuitem", "option", "checkbox", "radio", "switch"].map((r) => `[role=${r}]`).join();
  const names = (e) => [e.innerText, e.getAttribute("aria-label"), e.title, /^(button|submit|reset)$/.test(e.type) ? e.value : "", e.labels?.[0]?.innerText, e.querySelector("img[alt]")?.alt, e.querySelector("svg[aria-label]")?.getAttribute("aria-label")].map(flat).filter(Boolean);
  const all = [], want = bare(text);
  const look = (root) => {
    for (const e of root.querySelectorAll("*")) {
      if (e.shadowRoot) look(e.shadowRoot);
      if (/^I?FRAME$/.test(e.tagName)) { try { if (e.contentDocument) look(e.contentDocument); } catch { /* another site */ } continue; }
      if (e.matches(CAN) && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden") all.push({ e, names: names(e) });
    }
  };
  look(document);
  let hits = all.filter((x) => x.names.some((n) => bare(n) === want));
  if (!hits.length && want.length > 1) hits = all.filter((x) => x.names.some((n) => n.length < 80 && bare(n).includes(want)));
  hits = hits.filter((x) => !hits.some((y) => y !== x && x.e.contains(y.e))); // the inner one of two
  const hit = hits[(nth ?? 1) - 1];
  if (!hit || (hits.length > 1 && nth === null)) return { count: hits.length };
  const { e } = hit, link = e.closest("a[href]");
  e.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  await new Promise((r) => setTimeout(r, 400));
  const b = e.getClientRects()[0];
  if (!b) return { count: 0 };
  let x = b.left + b.width / 2, y = b.top + b.height / 2;
  const top = e.getRootNode().elementFromPoint(x, y);
  for (let w = e.ownerDocument.defaultView; w !== window; w = w.parent) { const f = w.frameElement, r = f.getBoundingClientRect(); x += r.left + f.clientLeft; y += r.top + f.clientTop; }
  return {
    count: hits.length, x, y, names: hit.names, href: link && /^(?!javascript:)/i.test(link.href) ? link.href : null,
    off: Boolean(e.disabled || e.getAttribute("aria-disabled") === "true"), covered: !(top && (top === e || e.contains(top) || top.getRootNode().host === e)),
    login: Boolean(!link && e.closest("form")?.querySelector("input[type=password]")),
  };
}
