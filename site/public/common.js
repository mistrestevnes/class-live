// Class Live — code shared by the student and teacher pages.

// ---------------------------------------------------------------- connection
// Tries a live WebSocket first. If the school network blocks it, switches to
// checking the server every couple of seconds with ordinary requests.
class Link {
  constructor({ wsUrl, poll, post, onMessage, onMode, pollMs = 2000, refreshMs = 0 }) {
    Object.assign(this, { wsUrl, poll, post, onMessage, onMode, pollMs, refreshMs });
    this.ws = null;
    this.mode = "connecting";
    this.wsFails = 0;
    this.pollTimer = null;
    this.lastProbe = 0;
  }

  start() {
    this.tryWs();
    // a live connection can go quiet without closing (wifi blip, Chromebook asleep): it then gets no updates
    // until the page is refreshed. Check it all the time and reconnect when it stops answering.
    this.heard = Date.now(); this.graceUntil = 0; this.seq = 0;
    setInterval(() => this.watch(), 2000);
    const wake = () => { this.graceUntil = Date.now() + 6000; this.ping(); this.refresh(); };
    document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    if (this.refreshMs) setInterval(() => { if (!document.hidden) this.refresh(); }, this.refreshMs);
  }

  ping() {
    const ws = this.ws;
    if (ws && ws.readyState === 1) try { ws.send("ping"); } catch {}
  }

  watch() {
    const ws = this.ws;
    if (!ws || document.hidden || Date.now() < this.graceUntil) return;
    if (Date.now() - this.heard > 12000) {
      // nothing back for 12 seconds, not even an answer to a ping: drop it and connect again
      ws.onclose = ws.onmessage = null; clearInterval(ws._ping);
      try { ws.close(); } catch {}
      this.ws = null;
      this.wsFails = 0;
      this.setMode("connecting");
      this.tryWs();
    }
  }

  // safety net while live: ask for the whole state now and then; used only if no update arrived meanwhile
  async refresh() {
    if (!this.ws || this.polling) return;
    const before = this.seq;
    try {
      const data = await this.poll();
      if (this.seq === before && this.ws) this.onMessage(data);
    } catch {}
  }

  setMode(m) {
    if (this.mode !== m) {
      this.mode = m;
      this.onMode && this.onMode(m);
    }
  }

  tryWs(probe = false) {
    let ws;
    try {
      ws = new WebSocket(this.wsUrl());
    } catch {
      return this.wsFailed(false, probe);
    }
    let opened = false;
    const timer = setTimeout(() => {
      if (!opened) {
        try { ws.close(); } catch {}
      }
    }, 6000);
    ws.onopen = () => {
      opened = true;
      this.everOpen = true;
      clearTimeout(timer);
      this.ws = ws;
      this.wsFails = 0;
      this.heard = Date.now();
      this.stopPolling();
      this.setMode("live");
      ws._ping = setInterval(() => {
        try { ws.send("ping"); } catch {}
      }, 4000);
    };
    ws.onmessage = (e) => {
      if (this.ws === ws) this.heard = Date.now();
      if (e.data === "pong") return;
      this.seq = (this.seq || 0) + 1;
      try { this.onMessage(JSON.parse(e.data)); } catch (err) { console.error(err); }
    };
    ws.onclose = () => {
      clearTimeout(timer);
      clearInterval(ws._ping);
      if (this.ws === ws) this.ws = null;
      this.wsFailed(opened, probe);
    };
  }

  wsFailed(wasOpen, probe) {
    if (probe && !wasOpen) return; // a quiet retry while polling didn't work; keep polling
    if (!wasOpen && !this.everOpen) return this.startPolling(); // blocked from the start: poll right away
    this.wsFails++;
    if (this.wsFails >= 3) return this.startPolling();
    this.setMode("connecting");
    setTimeout(() => this.tryWs(), wasOpen ? 1000 : 1500);
  }

  startPolling() {
    this.setMode("polling");
    if (this.polling) return;
    this.polling = true;
    const gen = (this.pollGen = (this.pollGen || 0) + 1);
    this.lastProbe = Date.now();
    const loop = async () => {
      if (gen !== this.pollGen) return;
      try {
        const data = await this.poll();
        if (gen !== this.pollGen) return; // switched to live while waiting
        this.onMessage(data);
        this.setMode("polling");
      } catch {
        if (gen !== this.pollGen) return;
        this.setMode("offline");
      }
      // every 90 seconds, quietly see whether a live connection works now
      if (Date.now() - this.lastProbe > 90000) {
        this.lastProbe = Date.now();
        this.tryWs(true);
      }
      this.pollTimer = setTimeout(loop, document.hidden ? this.pollMs * 2.5 : this.pollMs);
    };
    loop();
  }

  stopPolling() {
    this.polling = false;
    this.pollGen = (this.pollGen || 0) + 1;
    clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  async send(msg) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    try {
      this.onMessage(await this.post(msg));
    } catch {
      this.setMode("offline");
    }
  }
}

async function api(path, opts = {}) {
  const res = await fetch(path, { cache: "no-store", ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "Request failed (" + res.status + ")");
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------------------------------------------------------------- small helpers
const LETTERS = "ABCDEFGHIJ";

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k in n && k !== "list" && k !== "style") n[k] = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(kid);
  return n;
}

function randomId(n = 8) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
}

function store(key, val) {
  try {
    if (val === undefined) return localStorage.getItem(key);
    if (val === null) localStorage.removeItem(key);
    else localStorage.setItem(key, val);
  } catch {}
  return null;
}

// Text formatting the teacher can type:
//   blank line  -> new paragraph
//   - item      -> bullet list
//   **words**   -> bold
//   *words*     -> italics
//   v_f, v_i    -> subscript after an underscore (letters/numbers)
//   x^2         -> superscript after a caret

// ---- choices with pictures: a choice is its text, then (if it has a picture) an invisible separator and the picture's id.
// Kept as one string so every place that stores or passes choices along (pages, polls, live questions) needs no other change.
const OPT_SEP = "\u2063";
function optText(o) { return String(o == null ? "" : o).split(OPT_SEP)[0]; }
function optImg(o) { const i = String(o == null ? "" : o).split(OPT_SEP)[1] || ""; return /^[A-Za-z0-9_-]{4,64}$/.test(i) ? i : ""; }
function optPack(text, img) { return img ? String(text || "") + OPT_SEP + img : String(text || ""); }
function optAnswer(o, i) { return LETTERS[i] + ". " + (optText(o).trim() || "(picture)"); }
function anyPics(list) { return (list || []).some((o) => optImg(o)); }
// click a picture to see it large; click anywhere or press Esc to close
function enlargeImage(src) {
  const close = () => { ov.remove(); document.removeEventListener("keydown", onKey, true); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const ov = el("div", { class: "cl-lightbox", role: "dialog", "aria-label": "Picture", onclick: close },
    el("img", { src, alt: "" }), el("button", { class: "cl-lightbox-x", type: "button", text: "Close", onclick: close }));
  document.body.append(ov);
  document.addEventListener("keydown", onKey, true);
}
// wide pictures go one per row; square or tall ones sit side by side
function layoutPics(list) {
  const imgs = [...list.querySelectorAll("img.cl-optimg")];
  if (!imgs.length) return;
  const done = imgs.filter((i) => i.naturalWidth);
  if (!done.length) return;
  const ratio = done.reduce((t, i) => t + i.naturalWidth / i.naturalHeight, 0) / done.length;
  list.classList.toggle("cl-pics-wide", ratio > 1.45);
}
// what goes inside a choice: its picture (clickable to enlarge) above its text
function optBody(o, plain) {
  const t = optText(o), im = optImg(o);
  const txt = t.trim() ? el("span", { class: "cl-option-text" }, inline(t)) : null;
  if (!im) return txt || el("span", { class: "cl-option-text" });
  const pic = el("img", { class: "cl-optimg", src: "/img/" + im, alt: "", title: plain ? "" : "Click to enlarge", loading: "lazy",
    onclick: plain ? null : (e) => { e.stopPropagation(); e.preventDefault(); enlargeImage("/img/" + im); },
    onload: (e) => { const l = e.target.closest(".cl-options"); if (l) layoutPics(l); } });
  return el("span", { class: "cl-optbody" }, pic, txt);
}
function markPics(list, options) { if (anyPics(options)) list.classList.add("cl-haspics"); return list; }
// ---- text markup. Stored as plain text so old lessons keep working:
//   **bold**  *italic*  v_f (subscript)  ^2 (superscript)   (the old marks, still read)
//   {b|..} {i|..} {u|..} {s|..} {sub|..} {sup|..} {c=#1D1D1F|..} {f=Lora|..} {z=40|..}   (the text panel writes these; they nest)
//   \x writes the character x as it is (so \{ \} \* \^ \_ \\ show as typed)
//   a paragraph or list starts on a new line after a blank line; a line starting "- " is a bullet, "1. " a numbered item;
//   <<a=c;l=1.6;sb=0;sa=12;in=2>> at the start of a paragraph sets align (l c r j), line height, space before and after (px), indent (steps of 40px);
//   <<e>> alone is an empty paragraph.
const FONT_LIST = [
  ["Inter", "'Inter AeroLab','Inter',system-ui,sans-serif"],
  ["Arial", "Arial,Arimo,'Helvetica Neue',sans-serif"],
  ["Source Sans 3", "'Source Sans 3',Arial,sans-serif"],
  ["Atkinson Hyperlegible", "'Atkinson Hyperlegible',Arial,sans-serif"],
  ["Georgia", "Georgia,Tinos,'Times New Roman',serif"],
  ["Lora", "Lora,Georgia,serif"],
  ["Times New Roman", "'Times New Roman',Tinos,Times,serif"],
  ["Courier New", "'Courier New',Cousine,monospace"],
  ["Roboto Mono", "'Roboto Mono','Courier New',monospace"],
];
const fontCss = (name) => { const f = FONT_LIST.find((x) => x[0] === name); return f ? f[1] : ""; };
const INLINE_OPEN = /^\{(b|i|u|s|sub|sup|c=#[0-9a-fA-F]{3,8}|f=[A-Za-z0-9 ]{1,40}|z=\d{1,3})\|/;
const PH = { "*": "", "_": "", "^": "" }, PH_BACK = { "": "*", "": "_", "": "^" };
const unPH = (t) => t.replace(/[-]/g, (c) => PH_BACK[c]);
function tokenNode(tag) {
  if (tag === "b") return el("strong");
  if (tag === "i") return el("em");
  if (tag === "u" || tag === "s" || tag === "sub" || tag === "sup") return el(tag);
  const [k, v] = [tag[0], tag.slice(2)];
  if (k === "c") { const c = safeColor(v); return el("span", c ? { style: "color:" + c } : {}); }
  if (k === "f") return el("span", fontCss(v) ? { style: "font-family:" + fontCss(v).replace(/"/g, "'") } : {});
  return el("span", { style: "font-size:" + Math.max(MIN_FONT, +v) + "px" });
}
function legacyMarks(parent, text) {
  const parts = text.split(/(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|[A-Za-zΔ]_[A-Za-z0-9]+|\^-?[0-9A-Za-z]+)/g);
  for (const part of parts) {
    if (!part) continue;
    if (/^\*\*\*[^*]+\*\*\*$/.test(part)) parent.append(el("strong", {}, el("em", { text: unPH(part.slice(3, -3)) })));
    else if (/^\*\*[^*]+\*\*$/.test(part)) parent.append(el("strong", { text: unPH(part.slice(2, -2)) }));
    else if (/^\*[^*\s][^*]*\*$/.test(part)) parent.append(el("em", { text: unPH(part.slice(1, -1)) }));
    else if (/^[A-Za-zΔ]_[A-Za-z0-9]+$/.test(part)) parent.append(unPH(part[0]), el("sub", { text: unPH(part.slice(2)) }));
    else if (/^\^-?[0-9A-Za-z]+$/.test(part)) parent.append(el("sup", { text: unPH(part.slice(1)) }));
    else parent.append(unPH(part));
  }
}
function parseInline(src, parent) {
  let buf = "", i = 0;
  const flush = () => { if (buf) { legacyMarks(parent, buf); buf = ""; } };
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length) { const n = src[i + 1]; buf += PH[n] || n; i += 2; continue; }
    if (ch === "{") {
      const m = INLINE_OPEN.exec(src.slice(i, i + 60));
      if (m) {
        let depth = 1, j = i + m[0].length;
        while (j < src.length && depth) { const c = src[j]; if (c === "\\") { j += 2; continue; } if (c === "{") depth++; else if (c === "}") depth--; j++; }
        if (!depth) { flush(); const node = tokenNode(m[1]); parseInline(src.slice(i + m[0].length, j - 1), node); parent.append(node); i = j; continue; }
      }
    }
    buf += ch; i++;
  }
  flush();
}
function inline(text) {
  const frag = document.createDocumentFragment();
  parseInline(String(text == null ? "" : text), frag);
  return frag;
}
// the plain words of a piece of text, without any marks (for page names)
function plainText(src) {
  const line = String(src || "").replace(/\r/g, "").split("\n").map((l) => l.replace(/^<<[a-z0-9=.;-]*>>/, "").replace(/^\s*(?:[-•]|\d+[.)])\s+/, "")).find((l) => l.trim()) || "";
  const d = el("div"); d.append(inline(line)); return d.textContent;
}
const ATTR_RE = /^<<([a-z0-9=.;-]*)>>/;
function parseAttrs(str) { const o = {}; for (const kv of String(str || "").split(";")) { const [k, v] = kv.split("="); if (k) o[k] = v === undefined ? true : v; } return o; }
function applyAttrs(node, at, list) {
  const st = [];
  const al = { l: "left", c: "center", r: "right", j: "justify" }[at.a];
  if (al) st.push("text-align:" + al);
  const lh = parseFloat(at.l); if (lh > 0 && lh <= 4) st.push("line-height:" + lh);
  const sb = parseFloat(at.sb), sa = parseFloat(at.sa);
  if (sb >= 0 && sb <= 400) st.push("margin-top:" + sb + "px");
  if (sa >= 0 && sa <= 400) st.push("margin-bottom:" + sa + "px");
  const ind = Math.round(parseFloat(at.in)); if (ind > 0 && ind <= 8) st.push((list ? "margin-left:" : "padding-left:") + ind * 40 + "px");
  if (st.length) node.style.cssText += st.join(";") + ";";
  return node;
}
function formatText(src, steps) {
  const wrap = el("div", { class: "cl-text" });
  const paras = String(src || "").replace(/\r/g, "").split(/\n\s*\n/);
  let si = -1;
  const mark = (node, own) => { if (steps === "bullet" || steps === "para") node.dataset.si = String(own); return node; };
  for (const para of paras) {
    let lines = para.split("\n").filter((l) => l.trim() !== "");
    if (!lines.length) continue;
    let at = {};
    const am = ATTR_RE.exec(lines[0].trim());
    if (am) { at = parseAttrs(am[1]); lines[0] = lines[0].trim().slice(am[0].length); if (!lines[0].trim()) lines = lines.slice(1); }
    if (!lines.length) { if (at.e) wrap.append(applyAttrs(el("p", {}, el("br")), at)); continue; }
    if (steps === "para") ++si;
    let list = null, listKind = "";
    let p = null;
    for (const line of lines) {
      const bullet = line.match(/^\s*[-•]\s+(.*)$/), numbered = bullet ? null : line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (bullet || numbered) {
        p = null;
        const kind = bullet ? "ul" : "ol";
        if (!list || listKind !== kind) { list = applyAttrs(mark(el(kind), steps === "para" ? si : -1), at, true); listKind = kind; wrap.append(list); }
        list.append(mark(el("li", {}, inline((bullet || numbered)[1])), steps === "bullet" ? ++si : si));
        if (steps === "bullet") delete list.dataset.si;
      } else {
        list = null;
        if (!p) { if (steps === "bullet") ++si; wrap.append((p = applyAttrs(mark(el("p"), si), at))); }
        else p.append(el("br"));
        p.append(inline(line));
      }
    }
  }
  return wrap;
}
// how many steps a text box has (0 when it isn't step by step)
function stepCount(b) {
  if (!b || b.type !== "text" || (b.steps !== "bullet" && b.steps !== "para") || !String(b.text || "").trim()) return 0;
  return new Set([...formatText(b.text, b.steps).querySelectorAll("[data-si]")].map((e) => e.dataset.si)).size;
}
// the step by step text boxes showing in a state, in the order their steps come: top to bottom, then left to right
function stepBlocks(page, sid) {
  return (page.blocks || []).filter((b) => stepCount(b) && blockShowsIn(b, sid)).sort((a, c) => Math.round(a.y || 0) - Math.round(c.y || 0) || Math.round(a.x || 0) - Math.round(c.x || 0));
}
function stepTotal(page, sid) { return stepBlocks(page, sid).reduce((t, b) => t + stepCount(b), 0); }

// ---------------------------------------------------------------- freeform pages
// A page is a 1366 x 599 canvas. Every block has x, y, w, h in canvas units and the whole canvas is scaled to fit
// the screen showing it, so text wraps the same way everywhere. Text sizes are canvas units too, which on a Chromebook are real pixels.
// The page is the real Chromebook page area: 1366 x 599 px (units are Chromebook pixels). Older pages were 1600 x 900 (no cv)
// or 1600 x 702 (cv 2); canvasify converts them once.
const CANVAS_W = 1366, CANVAS_H = 599, CANVAS_BG = "#FFFFFF", MIN_FONT = 1, HEAD_SIZE = 55, TEXT_SIZE = 31;
const OLD_W = 1600, OLD_HEAD = 64, OLD_TEXT = 36;
// width, height (and place) a new block starts at: a sim is 1020 x 599 at the left, the question fills the rest on the right
const BLOCK_START = { heading: [1025, 94], text: [854, 239], image: [546, 342], sim: [1020, 599, 0, 0], video: [820, 461], poll: [939, 478], question: [500, 300, 840, 280], table: [346, 110] };

// A page can have a background picture for each of its states: page.bgImg = { stateId: { imageId } }.
// It covers the page area, centered, and is trimmed at the edges (never stretched); the background color is under it.
const bgImageOf = (page, sid) => { const v = page && page.bgImg && page.bgImg[sid] && page.bgImg[sid].imageId; return /^[A-Za-z0-9_-]{4,40}$/.test(v || "") ? v : ""; };
const bgCss = (color, imageId) => (imageId ? 'url("/img/' + imageId + '") center / cover no-repeat ' : "") + color;
const safeColor = (c) => (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c || "") ? c : "");
// dark ink on a light page, white on a dark one
function autoInk(bg) {
  let h = safeColor(bg).slice(1);
  if (!h) return "#1D1D1F";
  if (h.length === 3) h = h.replace(/./g, "$&$&");
  const [r, g, b] = [0, 2, 4].map((i) => { const v = parseInt(h.substr(i, 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.22 ? "#1D1D1F" : "#FFFFFF";
}

function newCanvasPage() {
  return { id: randomId(8), name: "", layout: "canvas", bg: CANVAS_BG, blocks: [
    { type: "heading", text: "", x: 51, y: 30, w: 1264, h: 84, size: HEAD_SIZE, color: "" },
    { type: "text", text: "", x: 51, y: 124, w: 1264, h: 440, size: TEXT_SIZE, color: "" },
  ] };
}

// a rough height for some text, used only when an older stacked page is turned into a canvas page
function textHeight(text, size, width, bold) {
  const perLine = Math.max(6, Math.floor((width - 28) / (size * (bold ? 0.56 : 0.5))));
  let lines = 0, paras = 0;
  for (const para of String(text || "").replace(/\r/g, "").split(/\n\s*\n/)) {
    const ls = para.split("\n").filter((l) => l.trim() !== "");
    if (!ls.length) continue;
    paras++;
    for (const l of ls) lines += Math.max(1, Math.ceil(l.length / perLine));
  }
  return Math.ceil(Math.max(1, lines) * size * (bold ? 1.25 : 1.4) + Math.max(0, paras - 1) * size * 0.7 + 20);
}

// the real height some text takes in a box of this width, measured in the browser (null if there is no page to measure on)
function measureText(b, size, width) {
  if (typeof document === "undefined" || !document.body) return null;
  const head = b.type === "heading";
  const probe = el("div", { class: "cl-canvas", style: "left:-9999px;top:0;visibility:hidden;transform:none;height:auto;width:" + width + "px" },
    el("div", { class: "cl-ctextin" + (head ? " cl-chead" : ""), style: "height:auto;font-size:" + size + "px" }, head ? inline(b.text || "") : formatText(b.text)));
  document.body.append(probe);
  const h = probe.firstChild.offsetHeight;
  probe.remove();
  return h || null;
}

// Turns an older page (blocks stacked top to bottom) into a canvas page, once. Blocks keep their order and
// go where they were, top to bottom; a sim or a full-screen picture on its own fills the whole canvas.
function canvasify(page) {
  if (page.layout === "canvas") {
    // pages made on the older 1600-wide pages get the Chromebook page (1366 x 599): every box keeps its place and shape
    if (page.cv !== 3) {
      const ky = CANVAS_H / (page.cv === 2 ? 702 : 900), kx = CANVAS_W / OLD_W;
      for (const b of page.blocks || []) {
        if (!b) continue;
        b.x = Math.round((b.x || 0) * kx); b.w = Math.max(20, Math.round((b.w || 200) * kx));
        b.y = Math.round((b.y || 0) * ky); b.h = Math.max(17, Math.round((b.h || 100) * ky));
        if (b.size) b.size = Math.max(MIN_FONT, Math.round(b.size * kx));
        if (b.qsize) b.qsize = Math.max(MIN_FONT, Math.round(b.qsize * kx));
      }
      page.cv = 3;
    }
    // sims used to be told the page state's number when nothing was set; write those numbers in once, so page states and sim states are separate
    if (!page.sm) {
      const sts = pageStates(page);
      if (sts.length > 1) for (const b of page.blocks || []) {
        if (!b || b.type !== "sim") continue;
        for (const [i, x] of sts.entries()) { if (!blockShowsIn(b, x.id)) continue; b.simStates ||= {}; if (!String(b.simStates[x.id] || "").trim()) b.simStates[x.id] = String(i + 1); }
      }
      page.sm = 1;
    }
    return page;
  }
  page.cv = 2;
  page.layout = "canvas";
  page.bg = safeColor(page.bg) || CANVAS_BG;
  // blank text boxes were never shown to students, so they don't take a place
  const bs = (page.blocks || []).filter((b) => b && !((b.type === "heading" || b.type === "text") && !(b.text || "").trim()));
  page.blocks = bs;
  const fills = (b) => (b.type === "sim" && (b.height || "tall") === "tall") || (b.type === "image" && b.size === "full");
  if (bs.length === 1 && fills(bs[0])) { Object.assign(bs[0], { x: 0, y: 0, w: OLD_W, h: 702 }); return canvasify(page); }
  const L = 60, W = OLD_W - 2 * L, GAP = 26, TOP = 36, AVAIL = 702 - TOP - 36;
  const plan = (f) => {
    const rows = bs.map((b) => {
      const r = { b, x: L, w: W, h: 0, fill: false, size: 0 };
      if (b.type === "heading") { r.size = Math.max(MIN_FONT, Math.round(OLD_HEAD * f)); r.h = Math.ceil((measureText(b, r.size, W) || textHeight(b.text, r.size, W, true)) * 1.06) + 4; }
      else if (b.type === "text") { r.size = Math.max(MIN_FONT, Math.round(OLD_TEXT * f)); r.h = Math.ceil((measureText(b, r.size, W) || textHeight(b.text, r.size, W, false)) * 1.06) + 4; }
      else if (b.type === "image") {
        if (b.size === "full") r.fill = true;
        else { r.w = Math.round(({ small: 360, medium: 560, large: 840 }[b.size] || 560) * f); r.h = Math.round(r.w * 0.66) + (b.caption ? 50 : 0); r.x = Math.round((OLD_W - r.w) / 2); }
      } else if (b.type === "sim") { if ((b.height || "tall") === "tall") r.fill = true; else r.h = Math.round(440 * f); }
      else if (b.type === "video") { r.w = Math.round(840 * f); r.h = Math.round((r.w * 9) / 16) + (b.caption ? 50 : 0); r.x = Math.round((OLD_W - r.w) / 2); }
      else if (b.type === "poll") { r.w = 1200; r.x = 200; r.h = textHeight(b.question, 36, 1200, false) + (b.options || []).length * 92 + 60; }
      else if (b.type === "question") r.h = 440 + (b.kind === "mc" ? (b.options || []).length * 84 : b.kind === "fbd" ? 360 : 0);
      else r.h = 200;
      return r;
    });
    const fixed = rows.reduce((n, r) => n + r.h, 0) + Math.max(0, rows.length - 1) * GAP;
    return { rows, fixed, nFill: rows.filter((r) => r.fill).length };
  };
  let p = plan(1);
  if (p.fixed + p.nFill * 320 > AVAIL) p = plan(Math.max(0.55, AVAIL / (p.fixed + p.nFill * 320)));
  const fillH = p.nFill ? Math.max(300, Math.floor((AVAIL - p.fixed) / p.nFill)) : 0;
  let y = TOP;
  for (const r of p.rows) {
    if (r.fill) { r.h = fillH; r.x = 30; r.w = OLD_W - 60; }
    Object.assign(r.b, { x: r.x, y, w: r.w, h: r.h });
    if (r.size) { r.b.size = r.size; r.b.color = r.b.color || ""; }
    y += r.h + GAP;
  }
  return canvasify(page);
}

const blockBox = (b) => "left:" + Math.round(b.x || 0) + "px;top:" + Math.round(b.y || 0) + "px;width:" + Math.round(b.w || 200) + "px;height:" + Math.round(b.h || 100) + "px";
function textStyle(b) {
  const c = safeColor(b.color);
  const ff = b.font ? fontCss(b.font) : "", al = b.type === "heading" ? { l: "left", c: "center", r: "right", j: "justify" }[b.align] : "";
  return "font-size:" + Math.max(MIN_FONT, b.size || (b.type === "heading" ? HEAD_SIZE : TEXT_SIZE)) + "px" + (c ? ";color:" + c : "") + (ff ? ";font-family:" + ff.replace(/"/g, "'") : "") + (al ? ";text-align:" + al : "");
}

// question text formatting: size (px on the 1366-wide canvas), bold, italic
const QSIZE = 22;
function qFormat(b) { return { size: Math.max(MIN_FONT, Number(b && b.qsize) || QSIZE), bold: !!(b && b.qbold), italic: !!(b && b.qital) }; }
function applyQFormat(box, b) {
  const f = qFormat(b);
  if (b && b.qsize) box.style.setProperty("--qfs", f.size + "px"); else box.style.removeProperty("--qfs");
  box.classList.toggle("qb", f.bold); box.classList.toggle("qi", f.italic);
}
function clockText(sec) { return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0"); }
// the box a question block shows in the builder and the Control room: the same box a student gets when it is open
function questionCard(b, qn) {
  const mc = b.kind === "mc" ? (b.options || []).filter((o) => String(o).trim()) : [];
  const box = el("section", { class: "aero-panel cl-cover-box cl-inline cl-qcard" },
        el("div", { class: "cl-ask-prompt" }, formatText(b.prompt || "(No question typed yet)")),
    mc.length ? markPics(el("div", { class: "cl-options" }, ...mc.map((o, i) => el("div", { class: "cl-option" }, el("span", { class: "cl-letter", text: LETTERS[i] }), optBody(o)))), mc)
      : b.kind === "blank" ? el("input", { type: "text", "aria-label": "Your answer", disabled: true, style: "width:60%" })
      : b.kind === "fbd" && typeof FBD !== "undefined" ? FBD.make({ mode: "view", diagram: b.fbd || { forces: [], boxes: [], arrows: [] } })
      : el("textarea", { rows: 6, "aria-label": "Your answer", disabled: true }),
    el("div", { class: "cl-ask-foot" }, el("span", { class: "aero-muted" }), mc.length ? null : el("button", { class: "aero-btn-primary", text: "Submit", disabled: true })));
  applyQFormat(box, b);
  return box;
}

// What goes inside a block's box (null: nothing to show students).
// opts.edit = { simName(url), videoName(id) } makes sims and videos plain labelled boxes, for the builder.
function blockInner(b, opts = {}) {
  const ph = (kind, text) => [el("div", { class: "cl-ph" }, el("div", { class: "cl-ph-kind", text: kind }), el("div", { text }))];
  if (b.type === "heading" || b.type === "text") {
    if (!(b.text || "").trim()) return null; // blank boxes aren't shown
    const head = b.type === "heading";
    return [el("div", { class: "cl-ctextin" + (head ? " cl-chead" : ""), style: textStyle(b) }, head ? inline(b.text) : formatText(b.text, b.steps))];
  }
  if (b.type === "image") {
    if (!b.imageId) return opts.edit ? ph("Picture", "Choose a picture in the window on the right") : null;
    return [el("figure", { class: "cl-figure" + (b.fit === "fill" ? " fit-fill" : "") }, el("img", { src: "/img/" + b.imageId, alt: b.caption || "" }), b.caption ? el("figcaption", {}, inline(b.caption)) : null)];
  }
  if (b.type === "sim") {
    const ok = /^(https:\/\/|\/sim\/[a-z0-9]+$)/.test(b.url || "");
    // the builder's page thumbnails: a still picture of the sim (taken when that page was open), not a running copy
    const snap = opts.edit && opts.edit.simSnap && ok ? opts.edit.simSnap(b) : "";
    if (snap) return [el("div", { class: "cl-sim aero-stage cl-simsnap" }, el("img", { src: snap, alt: "", "data-snap": b.url, "data-saved": snap.startsWith("/sim/") ? "1" : null }))];
    if (opts.edit && opts.edit.simPreview && ok) { const f = el("iframe", { src: b.url, title: "Simulation", allow: "autoplay", tabindex: "-1" }); f._clBlock = b; return [el("div", { class: "cl-sim aero-stage" }, f)]; }
    if (opts.edit) return ph("Sim", ok ? (opts.edit.simName ? opts.edit.simName(b.url) : b.url) : "Choose a sim in the window on the right");
    if (!ok) return null;
    const f = el("iframe", { src: b.url, title: "Simulation", allow: "fullscreen; autoplay", allowfullscreen: true, loading: "lazy" });
    f._clBlock = b;
    return [el("div", { class: "cl-sim aero-stage" }, f)];
  }
  if (b.type === "video") {
    const ok = /^[a-z0-9]{6,24}$/.test(b.videoId || "");
    if (opts.edit) return ph("Video", ok ? (opts.edit.videoName ? opts.edit.videoName(b.videoId) : "Video chosen") : "Choose a video in the window on the right");
    if (!ok) return null;
    return [el("figure", { class: "cl-figure cl-video" },
      el("video", { src: "/video/" + b.videoId, controls: true, controlsList: "nodownload", disablePictureInPicture: true, playsinline: true, preload: "metadata", "data-video-id": b.videoId }),
      b.caption ? el("figcaption", {}, inline(b.caption)) : null)];
  }
  if (b.type === "poll") return [renderPoll(b, opts)];
  if (b.type === "question") return opts.edit ? [questionCard(b, opts.qn)] : null;
  // a data table is not drawn on the page: students get it in the column beside the page (see index.html)
  if (b.type === "table") return opts.edit ? ph("Data table", (b.title || "Untitled") + " · shows beside the page") : null;
  return null;
}
// ---- page states: a page can have several, the teacher moves the class from one to the next.
// page.states = [{id, name}] (none: one state). A block's states (list of ids) says where it shows (none: all of them);
// a sim's lock (list of ids) says where it is locked.
function pageStates(page) { return Array.isArray(page.states) && page.states.length ? page.states : [{ id: "s1", name: "Page 1" }]; }
// what a step of a lesson is called on screen: "Page 2", or the name you gave it
function stepName(x, i) { return x && x.name && !/^(State|Page) \d+$/.test(x.name) ? x.name : "Page " + (i + 1); }
// a state the teacher greyed out (off) is never shown to students: they get the first state that is on
function stateOfPage(page, wanted) { const all = pageStates(page), on = all.filter((x) => !x.off), st = on.length ? on : all; return st.some((x) => x.id === wanted) ? wanted : st[0].id; }
// fill in the blank (a lesson question of kind "blank"): does a typed answer match one of the teacher's accepted answers? (capitals, extra spaces and end punctuation ignored; numbers by value)
function blankOk(accepted, text) {
  const norm = (s) => String(s == null ? "" : s).normalize("NFKC").toLowerCase().replace(/\s+/g, " ").replace(/^[\s.,;:!?"'()]+|[\s.,;:!?"'()]+$/g, "");
  const num = (v) => (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(v.replace(/,/g, "")) ? Number(v.replace(/,/g, "")) : null);
  const t = norm(text);
  return !!t && (accepted || []).some((k) => { const n = norm(k); return !!n && (n === t || (num(n) !== null && num(n) === num(t))); });
}
function blockShowsIn(b, sid) { return !Array.isArray(b.states) || !b.states.length || b.states.includes(sid); }
function blockLockedIn(b, sid) { return Array.isArray(b.lock) && b.lock.includes(sid); }
const stateAttrs = (b) => ({ "data-bs": Array.isArray(b.states) ? b.states.join(",") : "", "data-lk": Array.isArray(b.lock) ? b.lock.join(",") : "", "data-lq": b.lockQ ? "1" : "" });
// Tells each sim on the page which state the page is in: {classlive:"state", state:"closeup"} when the sim has
// a setting for this state (b.simStates[stateId], a number or a name). Page states and sim states are separate things:
// a page state with no setting tells the sim nothing.
// Sent when the state changes, every time the sim finishes loading, and when the sim asks with {classlive:"getState"}.
const simOverride = new WeakMap(); // builder only: a state picked with the "Sim shows" buttons, kept until the page state changes
// A sim's information page is never shown in a lesson: it is left out of the state lists, and a sim with nothing set opens on its first other state.
const INFO_STATE = /^(info|information|intro|introduction|about)$/i;
function defaultSimMsg(b) { const x = simList(b)[0]; return x && !/^\d+$/.test(x.label) ? x.msg : null; }
function simStateMsg(page, b, sid) {
  if (b && simOverride.has(b)) return simOverride.get(b);
  let word = b && b.simStates && String(b.simStates[sid] || "").trim();
  if (INFO_STATE.test(word || "")) word = "";
  if (/^\d+$/.test(word || "")) return { classlive: "state", n: +word };
  if (word) return { classlive: "state", state: word };
  return null; // nothing set for this page state: the sim is told nothing and keeps what it is showing
}
function postSimState(f) { if (!f._clMsg) return; try { f.contentWindow.postMessage(f._clMsg, "*"); f._clSent = JSON.stringify(f._clMsg); } catch {} }
function syncSimStates(root, page, sid) {
  for (const f of root.querySelectorAll(".cl-sim iframe")) {
    if (!f._clBlock) continue;
    f._clMsg = simStateMsg(page, f._clBlock, sid);
    if (!f._clMsg && !f._clSent) f._clMsg = defaultSimMsg(f._clBlock); // first load with nothing set: never the information page
    if (!f._clDecl && f._clBlock.url) { f._clDecl = 1; loadDeclared(f._clBlock.url, () => syncSimStates(root, page, sid)); }
    if (!f._clHooked) { f._clHooked = true; f.addEventListener("load", () => { f._clLoaded = true; postSimState(f); }); }
    if (f._clMsg && f._clLoaded && f._clSent !== JSON.stringify(f._clMsg)) postSimState(f);
  }
}
window.addEventListener("message", (e) => {
  if (!e.data || e.data.classlive !== "getState") return;
  for (const f of document.querySelectorAll(".cl-sim iframe")) if (f.contentWindow === e.source && f._clMsg) postSimState(f);
});
// shows the blocks of the chosen state and locks the sims, right in the page (nothing reloads)
// stepN: how many steps of the step by step text are showing (undefined: show everything)
function applyStates(root, sid, stepN) {
  for (const c of root.querySelectorAll(".cl-canvas[data-bgi]")) { // each state can have its own background picture
    let m = {}; try { m = JSON.parse(c.dataset.bgi) || {}; } catch {}
    const id = bgImageOf({ bgImg: m }, sid), want = bgCss(c.dataset.bg, id);
    if (c._bg !== want) { c._bg = want; c.style.background = want; }
  }
  for (const n of root.querySelectorAll(".cl-cblock")) {
    const bs = n.dataset.bs, lk = n.dataset.lk;
    n.classList.toggle("cl-nostate", !!bs && !bs.split(",").includes(sid));
    const locked = (!!lk && lk.split(",").includes(sid)) || (n.dataset.lq === "1" && window.clQOpen === false); // lockQ: locked until a question on the page opens (student page sets clQOpen)
    n.classList.toggle("cl-locked", locked);
    if (locked) n.setAttribute("inert", ""); else n.removeAttribute("inert");
  }
  // step by step text: steps not yet revealed stay hidden but keep their space, so nothing moves when one appears
  const geoOf = (n) => (n.dataset.g || "0,0").split(",").map(Number); // x, y, w, h
  const sb = [...root.querySelectorAll(".cl-cblock[data-steps]")].filter((n) => !n.classList.contains("cl-nostate"))
    .sort((a, c) => (geoOf(a)[1] - geoOf(c)[1]) || (geoOf(a)[0] - geoOf(c)[0]));
  let off = 0;
  for (const n of sb) {
    const items = [...n.querySelectorAll("[data-si]")];
    for (const it of items) it.style.visibility = typeof stepN === "number" && off + Number(it.dataset.si) >= stepN ? "hidden" : "";
    off += new Set(items.map((x) => x.dataset.si)).size;
  }
}
const BLOCK_CLASS = { heading: "cl-ctext", text: "cl-ctext", image: "cl-cimg", sim: "cl-csim", video: "cl-cvid", poll: "cl-cpoll", question: "cl-cq" };

// a question box reaching the bottom of the page: its Submit sits above the floating Back / Next buttons
const qLow = (b) => ((b.y || 0) + (b.h || 0) >= CANVAS_H - 12 ? " cl-qlow" : "");
const geo = (b) => [b.x || 0, b.y || 0, b.w || 200, b.h || 100].map((v) => Math.round(v)).join(",");
// ---- the student sidebar: questions (not group chat), data tables, and text or headings the teacher put there, stacked in the page's order
const isSideText = (b) => !!(b && b.side && (b.type === "heading" || b.type === "text"));
const isSideBlock = (b) => !!b && (b.type === "table" || (b.type === "question" && b.kind !== "gc" && !b.float) || isSideText(b));
// a text or heading in the sidebar: full width, its own height, the sidebar's text size (a heading is larger)
function sideTextEl(b) {
  return el("div", { class: "cl-cblock aero-panel cl-sidetext" + (b.type === "heading" ? " cl-sidehead" : ""), ...stateAttrs(b) }, formatText(b.text || ""));
}
function renderBlock(b, opts = {}) {
  const box = blockBox(b);
  // a question block stays hidden until the teacher opens it; the question then appears right in this box
  if (b.type === "question" && (b.kind === "gc" || !opts.preview)) return el("div", { class: "cl-cblock cl-qblock" + qLow(b), "data-id": b.id || "", ...stateAttrs(b), "data-g": geo(b), hidden: true, style: box });
  const inner = b.type === "question" ? [questionCard(b, opts.qn)] : blockInner(b, opts.preview ? { ...opts, edit: opts.edit || {} } : opts);
  if (!inner) return null;
  // a sim set to fill the page until a question opens: wider than it is drawn while no question is open (see fqWidth)
  const fq = b.type === "sim" && b.fullUntilQ && !opts.preview && !opts.edit;
  return el("div", { class: "cl-cblock " + (BLOCK_CLASS[b.type] || "") + (b.type === "question" ? " cl-qblock" + qLow(b) : "") + (fq ? " cl-fq" : ""), ...stateAttrs(b), ...(b.type === "text" && !b.side && (b.steps === "bullet" || b.steps === "para") ? { "data-steps": b.steps } : {}), "data-g": geo(b), style: box }, inner);
}

// A sim that fills the page until a question opens: its drawn width while a question is open, otherwise from its left edge
// to the right edge of the page. fit.dataset.fqfull is "0" while a question is open; anything else means no question is open.
const fqIsFull = (fit) => fit.dataset.fqfull !== "0";
function setFullSim(container, full) {
  const fit = container.querySelector(".cl-canvas-fit");
  if (!fit || !fit.querySelector(".cl-fq")) return;
  const v = full ? "1" : "0";
  if (fit.dataset.fqfull === v) return;
  fit.dataset.fqfull = v;
  if (fit._fit) fit._fit();
}

// opts: { myChoice, closed, onVote(choice), results: {counts,total}, preview }
// Returns the page as a box that keeps its 16:9 shape. Mount it with mountPage (or fitCanvasBox) so it scales to fit.
function renderPage(page, opts = {}) {
  canvasify(page);
  const bg = safeColor(page.bg) || CANVAS_BG;
  const canvas = el("div", { class: "cl-canvas", style: "background:" + bgCss(bg, bgImageOf(page, stateOfPage(page, opts.stateId))) + ";color:" + autoInk(bg), "data-bg": bg, "data-bgi": JSON.stringify(page.bgImg || {}) });
  let qn = 0;
  const side = []; // questions that belong in the student's sidebar instead of on the page
  for (const b of page.blocks || []) {
    if (opts.noSide && isSideBlock(b)) { if (b.type === "question") ++qn; continue; } // builder thumbnails: these live in the sidebar
    if (isSideText(b)) { if (opts.sideQ) side.push(sideTextEl(b)); continue; } // text and headings put in the student sidebar: only the student page shows them
    if (opts.sideQ && b.type === "table") { side.push(el("div", { class: "cl-cblock cl-sidetbl", "data-id": b.id || "", ...stateAttrs(b) })); continue; } // where the table goes in the sidebar
    const n = renderBlock(b, b.type === "question" ? { ...opts, qn: ++qn } : opts);
    if (!n) continue;
    if (opts.sideQ && b.type === "question" && b.kind !== "gc" && !b.float && n.classList.contains("cl-qblock")) side.push(n);
    else canvas.append(n);
  }
  const fit = el("div", { class: "cl-canvas-fit" + (opts.stretch ? " cl-stretch" : "") }, canvas);
  if (opts.fillSim) fit.dataset.fillsim = "1"; // the student page: the page's one sim fills the whole page
  fit._side = side;
  return fit;
}

// Makes a canvas box the biggest 16:9 that fits inside parent, and tells it how much it is scaled (--s).
// Returns the observer, so a caller that replaces the box can disconnect it.
function fitCanvasBox(fit, parent) {
  let ro = null;
  const go = () => {
    if (!fit.isConnected && ro) { ro.disconnect(); return; }
    const cs = getComputedStyle(parent);
    const w = parent.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const h = parent.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const s = Math.max(0.1, Math.min(w / CANVAS_W, h / CANVAS_H));
    const extra = +fit.dataset.extra || 0; // a question box that grew past the bottom makes the page taller
    if (fit.classList.contains("cl-stretch")) {
      // the page fills the whole space: each box keeps its place against the edges and grows with the page;
      // nothing inside is stretched (text keeps its size, pictures and sims keep their shape)
      const cw = w / s, ch = h / s, kx = cw / CANVAS_W, ky = ch / CANVAS_H;
      fit.style.width = Math.floor(w) + "px";
      fit.style.height = Math.floor((ch + extra) * s) + "px";
      fit.dataset.ch = String(ch);
      const cv = fit.querySelector(".cl-canvas");
      if (cv) { cv.style.width = cw + "px"; cv.style.height = (ch + extra) + "px"; }
      const simsOn = fit.dataset.fillsim ? [...fit.querySelectorAll(".cl-csim[data-g]")].filter((n) => !n.classList.contains("cl-nostate")) : [];
      const fillN = simsOn.length === 1 ? simsOn[0] : null; // exactly one sim showing: it takes the whole page
      for (const n of fit.querySelectorAll(".cl-cblock[data-g]")) {
        if (n === fillN) { n.style.left = "0px"; n.style.top = "0px"; n.style.width = cw + "px"; n.style.height = (ch + extra) + "px"; continue; }
        const [x, y, bw, bh] = n.dataset.g.split(",").map(Number);
        n.style.left = x * kx + "px"; n.style.top = y * ky + "px"; n.style.width = (n.classList.contains("cl-fq") && fqIsFull(fit) ? Math.max(bw, CANVAS_W - x) : bw) * kx + "px";
        const h0 = bh * ky;
        if (n.classList.contains("cl-qblock")) { n.dataset.h0 = String(h0); n.style.height = Math.max(parseFloat(n.style.height) || 0, h0) + "px"; }
        else n.style.height = h0 + "px";
      }
      fit.style.setProperty("--s", String(s));
      fit.style.setProperty("--is", String(1 / s));
      return;
    }
    fit.style.width = Math.floor(CANVAS_W * s) + "px";
    fit.style.height = Math.floor((CANVAS_H + extra) * s) + "px";
    const cv = fit.querySelector(".cl-canvas");
    if (cv) cv.style.height = extra ? (CANVAS_H + extra) + "px" : "";
    for (const n of fit.querySelectorAll(".cl-fq[data-g]")) {
      const [x, , bw] = n.dataset.g.split(",").map(Number);
      n.style.width = (fqIsFull(fit) ? Math.max(bw, CANVAS_W - x) : bw) + "px";
    }
    fit.style.setProperty("--s", String(s));
    fit.style.setProperty("--is", String(1 / s));
  };
  fit._fit = go;
  ro = new ResizeObserver(go);
  ro.observe(parent);
  go();
  return ro;
}

// A button under a sim or image that shows it on the whole screen. Esc comes back.
function fullscreenButton(target) {
  const go = target.requestFullscreen || target.webkitRequestFullscreen;
  if (!go) return null;
  return el("div", { class: "cl-fs-row" },
    el("button", { class: "cl-fs-btn", text: "⛶ Fullscreen", onclick: () => { try { go.call(target); } catch {} } }));
}

// Puts a page into a container without reloading sims or images when only
// the poll changed (a vote, results shown, etc.).
function mountPage(container, page, opts = {}, decoratePoll) {
  canvasify(page);
  const key = JSON.stringify(page);
  if (container._key !== key) {
    container._key = key;
    const fit = renderPage(page, opts);
    if (opts.beforeReplace) opts.beforeReplace(); // e.g. the student page takes its question box out first, so it isn't thrown away
    container.replaceChildren(fit);
    if (opts.sideBox) opts.sideBox.replaceChildren(...(fit._side || []));
    if (container._ro) container._ro.disconnect();
    container._ro = fitCanvasBox(fit, container);
  }
  if (opts.sideBox) applyStates(opts.sideBox, stateOfPage(page, opts.stateId));
  applyStates(container, stateOfPage(page, opts.stateId), opts.stepN);
  syncSimStates(container, page, stateOfPage(page, opts.stateId));
  if (opts.fillSim) { const f = container.querySelector(".cl-canvas-fit"); if (f && f._fit) f._fit(); } // a state change can change which sim shows
  // each poll on the page (one per page of the lesson) gets its own votes: opts.forPoll(block, key) gives its choice, results, etc.
  const doms = [...container.querySelectorAll(".cl-poll")], polls = pollsOf(page);
  polls.forEach((b, i) => {
    const old = doms[i];
    if (!old) return;
    const o = opts.forPoll ? { ...opts, ...opts.forPoll(b, pollKey(page, b)) } : opts;
    const fresh = renderPoll(b, o);
    if (decoratePoll) decoratePoll(fresh, b, o);
    old.replaceWith(fresh);
  });
}
// Thumbnails of a lesson's pages: only that page's elements (fast to draw and to compare), and sims never run in them:
// edit.simSnap gives a still picture of the sim when there is one, otherwise the sim shows as a box with its name.
function statePage(pg, sid) { canvasify(pg); return { ...pg, blocks: ((pg && pg.blocks) || []).filter((b) => blockShowsIn(b, sid)) }; } // (older pages are converted once, on the page itself, before the copy)
// a small still picture of what a running sim (an iframe from this site) is showing: its biggest canvas, placed where it sits
function snapSimCanvas(f) {
  try {
    const doc = f.contentDocument;
    if (!doc) return "";
    const cvs = [...doc.querySelectorAll("canvas")].filter((c) => c.width > 40 && c.height > 40).sort((a, c) => c.width * c.height - a.width * a.height);
    if (!cvs.length) return "";
    const src = cvs[0], fw = Math.max(1, f.clientWidth), fh = Math.max(1, f.clientHeight), w = 320, h = Math.max(1, Math.round(320 * fh / fw));
    const out = document.createElement("canvas"); out.width = w; out.height = h;
    const g = out.getContext("2d");
    g.fillStyle = "#FFFFFF"; g.fillRect(0, 0, w, h);
    const r = src.getBoundingClientRect();
    g.drawImage(src, r.left / fw * w, r.top / fh * h, r.width / fw * w, r.height / fh * h);
    // a sim that hasn't drawn anything yet gives an empty picture: no picture then
    const d = g.getImageData(0, 0, w, h).data;
    let diff = 0;
    for (let i = 4; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 30) diff++;
    if (diff < (w * h) / 500) return "";
    return out.toDataURL("image/jpeg", 0.7);
  } catch { return ""; } // a sim from another website can't be copied
}
// Saved sim pictures: the server keeps small pictures of each uploaded sim, one for each sim state a page puts it in
// (sims list entry .snaps = {key: time}), so page thumbnails show the sim at once, as it looks on that page, with nothing running.
const simIdOf = (url) => (/^\/sim\/([a-z0-9]+)$/.exec(url || "") || [])[1] || "";
const snapKeyOf = (msg) => !msg ? "_" : msg.n != null ? "n" + msg.n : "w" + String(msg.state).toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 40);
// the sim state a sim shows on a page: that page's setting, or the last one set on an earlier page (the sim keeps what it shows)
function pageSimWord(page, b, sid) {
  let word = "";
  for (const x of pageStates(page)) {
    if (blockShowsIn(b, x.id)) { const w = b.simStates && String(b.simStates[x.id] || "").trim(); if (w) word = w; }
    if (x.id === sid) break;
  }
  return word;
}
function pageSimMsg(page, b, sid) {
  let word = pageSimWord(page, b, sid);
  if (INFO_STATE.test(word)) word = "";
  if (!word) return defaultSimMsg(b);
  return /^\d+$/.test(word) ? { classlive: "state", n: +word } : word ? { classlive: "state", state: word } : null;
}
// the states a sim lists in its head: <meta name="classlive-states" content="ball,both,closeup">
const declaredDone = new Set(); // urls whose sim has been read (so "lists no states" can be told from "not read yet")
const declaredStates = new Map(); // url -> [names] (empty when the sim lists none or can't be read)
const declaredWait = new Map(); // url -> callbacks waiting for the sim to be read (a second asker used to be dropped)
function loadDeclared(url, then) {
  if (!url) return;
  if (declaredStates.has(url)) { if (then && !declaredDone.has(url)) declaredWait.get(url).push(then); return; }
  declaredStates.set(url, []); declaredWait.set(url, then ? [then] : []);
  fetch(url, { cache: "no-cache" }).then((r) => (r.ok ? r.text() : "")).then((html) => {
    const m = /<meta[^>]+name=["']classlive-states["'][^>]*>/i.exec(html) || [""];
    const c = /content=["']([^"']*)["']/i.exec(m[0]);
    const list = c ? c[1].split(",").map((w) => w.trim()).filter(Boolean) : [];
    // also the "states" in the sim's classlive-events block: ["a","b"], [{name,label}] or {a:"text"}
    const ev = /<script[^>]*id=["']classlive-events["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
    if (ev) { try { const j = JSON.parse(ev[1]), st = j && j.states; const names = Array.isArray(st) ? st.map((x) => (x && typeof x === "object" ? x.name || x.id || x.label : x)) : st && typeof st === "object" ? Object.keys(st) : [];
      for (const n of names) { const w = String(n == null ? "" : n).trim(); if (w && !w.includes(",") && !list.includes(w)) list.push(w); } } catch {} }
    declaredStates.set(url, list); declaredDone.add(url);
    const ws = declaredWait.get(url) || []; declaredWait.delete(url);
    for (const w of ws) { try { if (list.length || w.always) w(); } catch {} }
  }).catch(() => { declaredDone.add(url); declaredWait.delete(url); });
}
// a sim block's states: the list typed in the builder, or the one the sim gives
function simList(b) {
  const t = String(b.simList || "").trim() || (declaredStates.get(b.url) || []).join(",");
  if (/^\d+$/.test(t)) return Array.from({ length: Math.min(+t, 30) }, (_, i) => ({ label: String(i + 1), msg: { classlive: "state", n: i + 1 } }));
  return t.split(",").map((w) => w.trim()).filter((w) => w && !INFO_STATE.test(w)).map((w) => ({ label: w, msg: /^\d+$/.test(w) ? { classlive: "state", n: +w } : { classlive: "state", state: w } }));
}
// under a page thumbnail: the sim state each sim shows on that page ("2. closeup"), carried over from an earlier page
// when the page sets none; then() runs when a sim's own list of states has been read
function pageSimLabel(page, sid, simName, then) {
  const sims = (page.blocks || []).filter((b) => b && b.type === "sim" && b.url && blockShowsIn(b, sid));
  const parts = [];
  for (const b of sims) {
    if (!String(b.simList || "").trim()) loadDeclared(b.url, then);
    const word = pageSimWord(page, b, sid);
    if (!word) continue;
    const list = simList(b), i = list.findIndex((x) => x.label === word);
    const text = i >= 0 ? (i + 1) + ". " + word : word;
    parts.push(sims.length > 1 && simName ? simName(b.url) + ": " + text : text);
  }
  return parts.join(" · ");
}
function savedSnap(list, url, key) {
  const id = simIdOf(url), e = id && (list || []).find((x) => x.id === id), t = e && e.snaps && e.snaps[key || "_"];
  return t ? "/sim/" + id + ".jpg?s=" + encodeURIComponent(key || "_") + "&v=" + t : "";
}
// the saved picture for a sim block on a page (as it looks on that page)
const pageSnap = (list, page, b, sid) => savedSnap(list, b.url, snapKeyOf(pageSimMsg(page, b, sid)));
async function saveSnap(tapi, e, key, dataUrl) {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const r = await tapi("/api/sims/" + e.id + "/snap?s=" + encodeURIComponent(key), { method: "PUT", headers: { "content-type": "image/jpeg" }, body: blob });
    if (r && r.snap) { (e.snaps ||= {})[key] = r.snap; return true; }
  } catch {}
  return false;
}
const snapTried = new Set();
let snapMaking = false;
// a hidden copy of the sim, put in the page's sim state, copied once it has drawn
async function snapOne(tapi, e, key, msg) {
  const f = document.createElement("iframe");
  f.src = "/sim/" + e.id; f.tabIndex = -1; f.setAttribute("aria-hidden", "true");
  // inside the window (a browser stops animating a frame that is outside it) but invisible and behind everything
  f.style.cssText = "position:fixed;left:0;top:0;width:1366px;height:599px;border:0;opacity:0.01;pointer-events:none;z-index:-1";
  f._clMsg = msg; // a sim that asks for its state ({classlive:"getState"}) is told it too
  document.body.appendChild(f);
  await new Promise((ok) => { f.addEventListener("load", ok, { once: true }); setTimeout(ok, 10000); });
  f._clLoaded = true;
  if (msg) postSimState(f);
  let pic = "";
  for (let i = 0; i < 6 && !pic; i++) { await new Promise((ok) => setTimeout(ok, msg ? 900 : 700)); if (msg && i === 0) postSimState(f); pic = i || !msg ? snapSimCanvas(f) : ""; }
  f.remove();
  return pic ? saveSnap(tapi, e, key, pic) : false;
}
// makes the missing pictures: the sims on the lesson's pages, each in the sim state of every page it is on
// (items: [{url, msg}]), then a plain picture of every other uploaded sim. Two hidden copies at a time;
// done() runs after each picture is saved. A picture that can't be made (no canvas) is not tried again.
async function makeSnaps(tapi, list, items, done) {
  if (snapMaking || !list) return;
  snapMaking = true;
  try {
    const all = [...items, ...list.map((x) => ({ url: "/sim/" + x.id, msg: null }))], seen = new Set(), todo = [];
    for (const it of all) {
      const id = simIdOf(it.url), e = id && list.find((x) => x.id === id);
      if (!e) continue;
      const key = snapKeyOf(it.msg), tk = id + ":" + (e.updated || 0) + ":" + key;
      if (seen.has(tk)) continue;
      seen.add(tk);
      if ((e.snaps && e.snaps[key]) || snapTried.has(tk)) continue;
      try { if (localStorage.getItem("cl-nosnap3:" + tk)) continue; } catch {}
      todo.push({ e, key, msg: it.msg, tk });
    }
    const work = async () => {
      for (let t; (t = todo.shift()); ) {
        snapTried.add(t.tk);
        if (await snapOne(tapi, t.e, t.key, t.msg)) { if (done) done(); }
        else { try { localStorage.setItem("cl-nosnap3:" + t.tk, "1"); } catch {} }
      }
    };
    await Promise.all([work(), work()]);
  } finally { snapMaking = false; }
}
// every sim on every page of a lesson, with the sim state it shows there
function lessonSnapItems(pages, firstPage) {
  const out = [];
  for (const pg of [firstPage, ...pages].filter(Boolean)) for (const x of pageStates(pg)) for (const b of pg.blocks || [])
    if (b && b.type === "sim" && simIdOf(b.url) && blockShowsIn(b, x.id)) out.push({ url: b.url, msg: pageSimMsg(pg, b, x.id) });
  return out;
}
// Polls: a screen holds the lesson's pages as its states, and each page can have its own poll.
// A poll's votes are kept under its key: the screen's id for the first poll made before polls had ids (so old votes and
// results still match), otherwise screen id + ":" + the poll's id.
function pollsOf(pg) { return ((pg && pg.blocks) || []).filter((b) => b && b.type === "poll"); }
function pollKey(pg, b) {
  if (b.id) return pg.id + ":" + b.id;
  const n = pollsOf(pg).filter((x) => !x.id).indexOf(b);
  return n <= 0 ? pg.id : pg.id + ":#" + n;
}
// the poll showing in a state of the screen
function pollIn(pg, sid) { return pollsOf(pg).find((b) => blockShowsIn(b, sid)) || null; }

const PSIZE = 31;
function renderPoll(b, opts) {
  const box = el("div", { class: "cl-poll" });
  if (b.psize) box.style.fontSize = Math.max(MIN_FONT, Number(b.psize) || PSIZE) + "px"; // the teacher's chosen text size for the poll
  if (b.question) box.append(el("div", { class: "cl-question" }, formatText(b.question)));
  const options = b.options || [];
  const res = opts.results;
  const list = el("div", { class: "cl-options" });
  options.forEach((text, i) => {
    if (res) {
      const n = res.counts[i] || 0;
      const pct = res.total ? Math.round((100 * n) / res.total) : 0;
      list.append(
        el(
          "div",
          { class: "cl-result" },
          el("span", { class: "cl-letter", text: LETTERS[i] }),
          el(
            "div",
            { class: "cl-result-main" },
            el("div", { class: "cl-result-text" }, optBody(text)),
            el("div", { class: "cl-bar-track" }, el("div", { class: "cl-bar", style: "width:" + pct + "%" }))
          ),
          el("span", { class: "cl-result-num aero-data", text: n + " · " + pct + "%" })
        )
      );
    } else {
      list.append(
        el(
          "button",
          {
            class: "cl-option",
            "aria-pressed": opts.myChoice === i ? "true" : "false",
            disabled: !!opts.closed || !opts.onVote,
            onclick: () => opts.onVote && opts.onVote(i),
          },
          el("span", { class: "cl-letter", text: LETTERS[i] }),
          optBody(text)
        )
      );
    }
  });
  markPics(list, options);
  box.append(list);
  return box;
}


// ---------------------------------------------------------------- data tables and graphs
// A "table" block is a data table students fill in (or a sim fills in) with a graph that opens in a window.
// b = { id, title, cols: ["Time (s)", "Position (m)"], entry: "student" | "sim", axes: "auto" | "student", simKey }.
// A student's table is { rows: [["1", "2.5"], ...], ax: { x, y } (the labels they typed), line: true/false (best-fit line on) }.
const DT_MAX_ROWS = 10, DT_MAX_COLS = 4, DT_CELL = 12, DT_NAME = 30;
const DT_STARTER = ["", ""]; // a new table starts with two blank column names
// a "trials in order" table (entry "trials"): the student types every cell, one trial at a time. b.trialCount = how many trials (blank: all 10 rows)
const dtTrialN = (b) => { const n = parseInt(b && b.trialCount, 10); return n >= 1 && n <= DT_MAX_ROWS ? n : DT_MAX_ROWS; };
const dtStateWord = (b) => String((b && b.trialState) || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
// a typed cell as a number, or null when it isn't one
function dtNum(s) {
  const t = String(s == null ? "" : s).trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}
// the column names of a table block (two to four; a blank name becomes "Column 1")
function dtCols(b) {
  const c = (Array.isArray(b && b.cols) ? b.cols : DT_STARTER).slice(0, b && b.entry === "trials" ? 2 : DT_MAX_COLS).map((x) => String(x == null ? "" : x).trim().slice(0, DT_NAME));
  while (c.length < 2) c.push("");
  return c.map((n, i) => n || "Column " + (i + 1));
}
// keep only what a table may hold: up to 10 rows of up to 4 short text cells
function dtCleanRows(rows, ncols) {
  const n = Math.max(2, Math.min(DT_MAX_COLS, ncols || DT_MAX_COLS));
  return (Array.isArray(rows) ? rows : []).slice(0, DT_MAX_ROWS).map((r) => {
    const row = Array.isArray(r) ? r : [];
    return Array.from({ length: n }, (_, i) => String(row[i] == null ? "" : row[i]).replace(/[^0-9eE.+-]/g, "").slice(0, DT_CELL));
  });
}
const dtBlank = (b) => ({ rows: [], ax: { x: "", y: "" }, line: false });
// the points of a table for a graph: rows where both chosen columns are numbers
function dtPoints(rows, xi, yi) {
  const out = [];
  for (const r of rows || []) { const x = dtNum((r || [])[xi]), y = dtNum((r || [])[yi]); if (x !== null && y !== null) out.push({ x, y }); }
  return out;
}
// least squares straight line through the points: { m, b, r2 }, or null with fewer than two different x values
function dtFit(pts) {
  const n = pts.length;
  if (n < 2) return null;
  const mx = pts.reduce((a, p) => a + p.x, 0) / n, my = pts.reduce((a, p) => a + p.y, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) { sxx += (p.x - mx) ** 2; sxy += (p.x - mx) * (p.y - my); syy += (p.y - my) ** 2; }
  if (sxx === 0) return null;
  const m = sxy / sxx;
  return { m, b: my - m * mx, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy) };
}
// an axis from lo to hi with round tick values; a range that starts near zero is started at zero
function dtAxis(lo, hi, approx) {
  if (lo > 0 && lo < hi * 0.6) lo = 0;
  if (hi < 0 && hi > lo * 0.6) hi = 0;
  if (lo === hi) { const d = Math.abs(lo) || 1; lo -= d / 2; hi += d / 2; }
  const raw = (hi - lo) / Math.max(2, approx), mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag;
  const a = Math.floor(lo / step + 1e-9) * step, z = Math.ceil(hi / step - 1e-9) * step, ticks = [];
  for (let v = a; v <= z + step / 2; v += step) ticks.push(+v.toFixed(12));
  return { lo: a, hi: z, step, ticks };
}
function dtFmt(v, step) {
  if (v === 0) return "0";
  if (Math.abs(v) >= 1e6 || Math.abs(v) < 1e-3) return v.toExponential(1).replace("e+", "e");
  const dec = Math.max(0, Math.min(6, -Math.floor(Math.log10(step) + 1e-9)));
  return v.toFixed(dec);
}
const dtSig = (v) => (v === 0 ? "0" : Math.abs(v) >= 1e5 || Math.abs(v) < 1e-3 ? v.toExponential(2).replace("e+", "e") : String(+v.toPrecision(3)));
// "y = 2.05x + 0.1" for the best-fit line
function dtEquation(f) {
  if (!f) return "";
  const b = dtSig(Math.abs(f.b));
  return "y = " + dtSig(f.m) + "x " + (f.b < 0 ? "− " : "+ ") + b + "   (R² = " + (+f.r2.toFixed(3)) + ")";
}
// Draws the scatter plot into host at its real pixel size (so the text is never smaller than o.fs).
// o = { pts, xLabel, yLabel, line (draw the best-fit line), w, h, fs }
function dtDraw(host, o) {
  const NS = "http://www.w3.org/2000/svg", fs = o.fs || 18;
  const w = Math.max(160, Math.round(o.w)), h = Math.max(120, Math.round(o.h));
  const node = (tag, attrs, text) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v)); if (text != null) n.textContent = text; return n; };
  const svg = node("svg", { width: w, height: h, viewBox: "0 0 " + w + " " + h, role: "img", "aria-label": "Scatter graph of " + (o.yLabel || "y") + " against " + (o.xLabel || "x") + ", " + o.pts.length + " points" });
  svg.append(node("rect", { x: 0, y: 0, width: w, height: h, fill: "#FFFFFF" }));
  const pts = o.pts || [];
  if (!pts.length) {
    svg.append(node("text", { x: w / 2, y: h / 2, "text-anchor": "middle", "font-size": fs, "font-family": "Helvetica, Arial, sans-serif", fill: "#35564A" }, "Type numbers in the table to see the graph"));
    host.replaceChildren(svg);
    return;
  }
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  // a little room around the data so no point sits on the frame (an edge at zero stays at zero)
  const room = (lo, hi) => { const d = (hi - lo) * 0.04 || Math.abs(hi) * 0.04; return [lo === 0 ? 0 : lo - d, hi === 0 ? 0 : hi + d]; };
  const ml0 = Math.round(fs * 3.4);
  const ax0 = dtAxis(...room(Math.min(...xs), Math.max(...xs)), Math.max(3, Math.floor((w - ml0) / (fs * 4.5))));
  const ay0 = dtAxis(...room(Math.min(...ys), Math.max(...ys)), Math.max(3, Math.floor((h - fs * 4) / (fs * 2.4))));
  const widest = Math.max(...ay0.ticks.map((v) => dtFmt(v, ay0.step).length));
  const ml = Math.round(fs * 1.9 + widest * fs * 0.62 + 6), mr = Math.round(fs * 0.8), mt = Math.round(fs * 0.8), mb = Math.round(fs * 3.1);
  const pw = w - ml - mr, ph = h - mt - mb;
  const X = (v) => ml + ((v - ax0.lo) / (ax0.hi - ax0.lo)) * pw, Y = (v) => mt + ph - ((v - ay0.lo) / (ay0.hi - ay0.lo)) * ph;
  const ink = "#0B2A1F", grid = "#D3E2DA", font = "Helvetica, Arial, sans-serif";
  for (const v of ax0.ticks) {
    svg.append(node("line", { x1: X(v), y1: mt, x2: X(v), y2: mt + ph, stroke: grid, "stroke-width": 1 }));
    svg.append(node("text", { x: X(v), y: mt + ph + fs * 1.15, "text-anchor": "middle", "font-size": fs, "font-family": font, fill: ink }, dtFmt(v, ax0.step)));
  }
  for (const v of ay0.ticks) {
    svg.append(node("line", { x1: ml, y1: Y(v), x2: ml + pw, y2: Y(v), stroke: grid, "stroke-width": 1 }));
    svg.append(node("text", { x: ml - 6, y: Y(v) + fs * 0.35, "text-anchor": "end", "font-size": fs, "font-family": font, fill: ink }, dtFmt(v, ay0.step)));
  }
  svg.append(node("rect", { x: ml, y: mt, width: pw, height: ph, fill: "none", stroke: ink, "stroke-width": 2 }));
  svg.append(node("text", { x: ml + pw / 2, y: h - 6, "text-anchor": "middle", "font-size": fs, "font-weight": 700, "font-family": font, fill: ink }, o.xLabel || ""));
  svg.append(node("text", { x: fs * 0.85, y: mt + ph / 2, "text-anchor": "middle", "font-size": fs, "font-weight": 700, "font-family": font, fill: ink, transform: "rotate(-90 " + fs * 0.85 + " " + (mt + ph / 2) + ")" }, o.yLabel || ""));
  const fit = o.line ? dtFit(pts) : null;
  if (fit) { // dashed, so it never depends on its color alone
    const x1 = ax0.lo, x2 = ax0.hi, clip = "dtclip" + Math.random().toString(36).slice(2, 8);
    const cp = node("clipPath", { id: clip }); cp.append(node("rect", { x: ml, y: mt, width: pw, height: ph })); svg.append(cp);
    svg.append(node("line", { x1: X(x1), y1: Y(fit.m * x1 + fit.b), x2: X(x2), y2: Y(fit.m * x2 + fit.b), stroke: "#B3411B", "stroke-width": 3, "stroke-dasharray": "10 6", "clip-path": "url(#" + clip + ")" }));
  }
  for (const p of pts) {
    const c = node("circle", { cx: X(p.x), cy: Y(p.y), r: Math.max(5, fs * 0.33), fill: "#0F6B4B", stroke: "#FFFFFF", "stroke-width": 1.5 });
    c.append(node("title", {}, "(" + p.x + ", " + p.y + ")"));
    svg.append(c);
  }
  host.replaceChildren(svg);
}
// a fill in the blank question (quiz or lesson) shows its box inside the sentence, where the teacher put the blank (____)
function blankInline(node, box) {
  const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  for (let t; (t = w.nextNode()); ) {
    const m = /_{3,}/.exec(t.nodeValue);
    if (!m) continue;
    const rest = t.splitText(m.index); rest.nodeValue = rest.nodeValue.slice(m[0].length);
    t.parentNode.insertBefore(box, rest);
    return true;
  }
  return false;
}

// Resizable popups: a grip at the bottom-right corner of a fixed-position popup (mouse, touch or pen).
// The popup is turned into left/top/width/height on the first drag; onResize runs while dragging.
function makeResizable(box, opts) {
  opts = opts || {};
  const minW = opts.minW || 320, minH = opts.minH || 200;
  const grip = document.createElement("div");
  grip.className = "cl-rzgrip"; grip.title = "Drag to resize"; grip.setAttribute("aria-label", "Resize");
  document.body.append(grip);
  const place = () => {
    const r = box.getBoundingClientRect(), on = !box.hidden && r.width > 0 && getComputedStyle(box).display !== "none";
    grip.style.display = on ? "block" : "none";
    if (on) { grip.style.left = (r.right - 30) + "px"; grip.style.top = (r.bottom - 30) + "px"; }
  };
  grip.onpointerdown = (e) => {
    e.preventDefault(); grip.setPointerCapture(e.pointerId);
    const r = box.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
    box.style.inset = "auto"; box.style.left = r.left + "px"; box.style.top = r.top + "px";
    box.style.right = "auto"; box.style.bottom = "auto"; box.style.maxHeight = "none";
    const move = (ev) => {
      box.style.width = Math.max(minW, Math.min(innerWidth - r.left - 4, r.width + ev.clientX - x0)) + "px";
      box.style.height = Math.max(minH, Math.min(innerHeight - r.top - 4, r.height + ev.clientY - y0)) + "px";
      place(); if (opts.onResize) opts.onResize();
    };
    const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up); };
    grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
  };
  new ResizeObserver(place).observe(box);
  new MutationObserver(place).observe(box, { attributes: true });
  window.addEventListener("resize", place); setInterval(place, 400); place();
  return grip;
}
