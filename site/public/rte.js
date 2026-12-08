// Text editing for text and heading boxes in the builder (select words, then use the Text panel).
// The box is edited as it looks: it is the same drawing students see. It is saved as the text markup described in common.js.
const RTE = (() => {
  const px = (n) => Math.round(n * 10) / 10;
  const hex2 = (n) => ("0" + Math.max(0, Math.min(255, n | 0)).toString(16)).slice(-2);
  const rgbToHex = (c) => { const m = /rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(c || ""); return m ? "#" + hex2(+m[1]) + hex2(+m[2]) + hex2(+m[3]) : (/^#[0-9a-f]{6}$/i.test(c || "") ? c : ""); };
  const esc = (t) => t.replace(/[\\{}*^_]/g, "\\$&");
  const first = (family) => (family || "").split(",")[0].replace(/["']/g, "").trim();
  let cur = null; // { ed, b, head, side, wrap, lastRange }
  let onState = null; // the panel's refresh

  // ---------- reading the box back into text
  function fmtOf(n, f) {
    const o = { ...f }, tag = n.tagName, st = n.style || {};
    if (tag === "B" || tag === "STRONG") o.b = 1;
    if (tag === "I" || tag === "EM") o.i = 1;
    if (tag === "U") o.u = 1;
    if (tag === "S" || tag === "STRIKE" || tag === "DEL") o.s = 1;
    if (tag === "SUB") { o.sub = 1; delete o.sup; }
    if (tag === "SUP") { o.sup = 1; delete o.sub; }
    if (tag === "FONT") {
      const c = rgbToHex(n.getAttribute("color")) || (/^#[0-9a-f]{3}$/i.test(n.getAttribute("color") || "") ? n.getAttribute("color") : "");
      if (c) o.c = c;
      const face = first(n.getAttribute("face")); if (face && FONT_LIST.some((x) => x[0] === face)) o.f = face;
    }
    if (st.fontWeight && /^(bold|[6-9]00)$/.test(st.fontWeight)) o.b = 1;
    if (st.fontStyle === "italic") o.i = 1;
    const td = (st.textDecorationLine || st.textDecoration || "");
    if (/underline/.test(td)) o.u = 1;
    if (/line-through/.test(td)) o.s = 1;
    if (st.verticalAlign === "sub") { o.sub = 1; delete o.sup; }
    if (st.verticalAlign === "super") { o.sup = 1; delete o.sub; }
    if (st.color) { const c = rgbToHex(st.color); if (c) o.c = c; }
    if (st.fontFamily) { const fn = first(st.fontFamily); if (FONT_LIST.some((x) => x[0] === fn)) o.f = fn; }
    if (st.fontSize && /px$/.test(st.fontSize)) { const z = Math.round(parseFloat(st.fontSize)); if (z > 0) o.z = z; }
    return o;
  }
  const fkey = (f) => ["z", "f", "c", "b", "i", "u", "s", "sub", "sup"].map((k) => k + "=" + (f[k] || "")).join("|");
  function wrapRun(text, f) {
    let out = esc(text);
    if (f.sup) out = "{sup|" + out + "}";
    if (f.sub) out = "{sub|" + out + "}";
    if (f.s) out = "{s|" + out + "}";
    if (f.u) out = "{u|" + out + "}";
    if (f.i) out = "{i|" + out + "}";
    if (f.b) out = "{b|" + out + "}";
    if (f.c) out = "{c=" + f.c.toLowerCase() + "|" + out + "}";
    if (f.f) out = "{f=" + f.f + "|" + out + "}";
    if (f.z) out = "{z=" + f.z + "|" + out + "}";
    return out;
  }
  // nodes -> lines of marked-up text (a <br> starts a new line)
  function linesOf(nodes, softJoin) {
    const runs = [];
    const walk = (n, f) => {
      if (n.nodeType === 3) { const t = n.nodeValue.replace(/[ ​]/g, " ").replace(/\n/g, " "); if (t) runs.push([t, f]); return; }
      if (n.nodeType !== 1) return;
      if (n.tagName === "BR") { runs.push(["\n", f]); return; }
      const f2 = fmtOf(n, f);
      for (const c of n.childNodes) walk(c, f2);
    };
    for (const n of nodes) walk(n, {});
    const lines = [[]];
    for (const [t, f] of runs) {
      if (t === "\n") { if (softJoin) { lines[lines.length - 1].push([" ", f]); } else lines.push([]); continue; }
      lines[lines.length - 1].push([t, f]);
    }
    return lines.map((ln) => {
      const merged = [];
      for (const [t, f] of ln) { const l = merged[merged.length - 1]; if (l && fkey(l[1]) === fkey(f)) l[0] += t; else merged.push([t, f]); }
      return merged.map(([t, f]) => wrapRun(t, f)).join("");
    });
  }
  function attrPrefix(n) {
    if (!n || !n.dataset) return "";
    const d = n.dataset, parts = [];
    if (d.a) parts.push("a=" + d.a);
    if (d.l) parts.push("l=" + d.l);
    if (d.sb !== undefined && d.sb !== "") parts.push("sb=" + d.sb);
    if (d.sa !== undefined && d.sa !== "") parts.push("sa=" + d.sa);
    if (d.in && d.in !== "0") parts.push("in=" + d.in);
    return parts;
  }
  const guardLine = (l) => l.replace(/^(\s*)([-•]\s)/, "$1\\$2").replace(/^(\s*\d+)([.)]\s)/, "$1\\$2").replace(/^(\s*)<</, "$1\\<<");
  function serialize(ed, head) {
    if (head) return linesOf(ed.childNodes, false).join("\n").replace(/\s+$/, "");
    const groups = [];
    const isBlock = (n) => n.nodeType === 1 && /^(P|DIV|UL|OL|H[1-6]|BLOCKQUOTE|LI)$/.test(n.tagName);
    const hasBlockKid = (n) => [...n.childNodes].some((c) => c.nodeType === 1 && /^(P|DIV|UL|OL)$/.test(c.tagName));
    const para = (nodes, elm) => {
      const lines = linesOf(nodes, false).map((l) => (l.trim() ? guardLine(l) : ""));
      while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop();
      const at = attrPrefix(elm), body = lines.join("\n");
      if (!body.trim()) { groups.push("<<" + ["e"].concat(at).join(";") + ">>"); return; }
      groups.push((at.length ? "<<" + at.join(";") + ">>" : "") + body);
    };
    const list = (el2) => {
      const ordered = el2.tagName === "OL", at = attrPrefix(el2);
      const items = [...el2.children].filter((c) => c.tagName === "LI").map((li) => linesOf(li.childNodes, true)[0] || "");
      const rows = items.map((t, i) => (ordered ? i + 1 + ". " : "- ") + t);
      if (!rows.length) return;
      groups.push((at.length ? "<<" + at.join(";") + ">>" : "") + rows.join("\n"));
    };
    const walkBlocks = (parent) => {
      let buf = [];
      const flush = () => { if (buf.some((n) => n.nodeType === 1 || (n.nodeValue || "").trim())) para(buf, null); buf = []; };
      for (const n of parent.childNodes) {
        if (n.nodeType === 1 && (n.tagName === "UL" || n.tagName === "OL")) { flush(); list(n); }
        else if (isBlock(n)) { flush(); if (hasBlockKid(n)) walkBlocks(n); else para([...n.childNodes], n); }
        else buf.push(n);
      }
      flush();
    };
    walkBlocks(ed);
    return groups.join("\n\n").replace(/(\n\n<<e>>)+$/, "");
  }

  // ---------- the editing box
  function fillBox(ed, b, head) {
    ed.replaceChildren();
    if (head) { ed.append(inline(b.text || "")); return; }
    const w = formatText(b.text || "");
    while (w.firstChild) ed.append(w.firstChild);
    if (!ed.firstChild) ed.append(el("p", {}, el("br")));
  }
  // returns the editing box for a text or heading block. opts.side: in the student sidebar
  function box(b, opts = {}) {
    const head = b.type === "heading", side = !!opts.side;
    const ed = el("div", { class: "cl-text t-rte" + (head ? " t-rte-head" : ""), contenteditable: "true", spellcheck: "true", "data-ph": head ? "Heading" : "Type here…", "aria-label": head ? "Heading text" : "Text" });
    fillBox(ed, b, head);
    const state = { ed, b, head, side, wrap: null, lastRange: null };
    const empty = () => ed.classList.toggle("t-empty", !ed.textContent.trim() && !ed.querySelector("li"));
    const save = () => {
      b.text = serialize(ed, head);
      empty(); if (opts.onSave) opts.onSave(ed); else { changed(); refreshPageLabels(); markOverflow(); }
    };
    empty();
    ed.addEventListener("input", () => { if (ed.querySelector("p ul, p ol, p p, p div")) flatten(); save(); });
    ed.addEventListener("focus", () => { cur = state; try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch {} if (onState) onState(); });
    ed.addEventListener("keydown", (e) => {
      if (head && e.key === "Enter") { e.preventDefault(); document.execCommand("insertLineBreak"); }
    });
    ed.addEventListener("paste", (e) => {
      e.preventDefault();
      const t = (e.clipboardData || window.clipboardData).getData("text/plain").replace(/\r/g, "");
      document.execCommand("insertText", false, head ? t.replace(/\n+/g, " ") : t);
    });
    state.save = save;
    ed._rte = state;
    return ed;
  }
  document.addEventListener("selectionchange", () => {
    const s = getSelection();
    if (!s.rangeCount) return;
    const r = s.getRangeAt(0);
    const host = (r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement);
    const ed = host && host.closest && host.closest(".t-rte");
    if (!ed || !ed._rte) return;
    cur = ed._rte; cur.lastRange = r.cloneRange();
    if (onState) onState();
  });

  // ---------- applying a change
  function select() {
    if (!cur) return null;
    cur.ed.focus();
    const s = getSelection();
    if (cur.lastRange && cur.ed.contains(cur.lastRange.commonAncestorContainer)) { s.removeAllRanges(); s.addRange(cur.lastRange); }
    return s;
  }
  const selectAll = (ed) => { const r = document.createRange(); r.selectNodeContents(ed); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
  // run fn on the selected words; with nothing selected, on the whole box
  function onWords(fn) {
    if (!cur) return;
    const s = select(); if (!s) return;
    const all = s.isCollapsed;
    if (all) selectAll(cur.ed);
    document.execCommand("styleWithCSS", false, false);
    fn();
    if (all) s.collapseToEnd();
    cur.lastRange = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
    cur.save(); if (onState) onState();
  }
  const toggle = (cmd) => onWords(() => document.execCommand(cmd));
  function setWrapStyle() { if (cur && cur.wrap) cur.wrap.style.cssText = textStyle(cur.b); }
  function setColor(c) {
    if (!cur) return;
    const s = select();
    if (!cur.side && s && s.isCollapsed) { if (c) cur.b.color = c; else delete cur.b.color; setWrapStyle(); changed(); if (onState) onState(); return; }
    onWords(() => { document.execCommand("styleWithCSS", false, true); document.execCommand("foreColor", false, c || "#1D1D1F"); });
  }
  function setFont(name) {
    if (!cur) return;
    const s = select();
    if (!cur.side && s && s.isCollapsed) { if (name && name !== "Inter") cur.b.font = name; else delete cur.b.font; setWrapStyle(); changed(); markOverflow(); if (onState) onState(); return; }
    onWords(() => { document.execCommand("styleWithCSS", false, true); document.execCommand("fontName", false, name); });
  }
  function setSize(n) {
    if (!cur) return;
    n = Math.max(MIN_FONT, Math.round(n) || MIN_FONT);
    const s = select();
    if (!cur.side && s && s.isCollapsed) { cur.b.size = n; setWrapStyle(); changed(); markOverflow(); if (onState) onState(); return; }
    onWords(() => {
      document.execCommand("fontSize", false, "7");
      const ed = cur.ed, made = [];
      for (const f of [...ed.querySelectorAll("font[size='7']")]) { const sp = el("span", { style: "font-size:" + n + "px" }); while (f.firstChild) sp.append(f.firstChild); f.replaceWith(sp); made.push(sp); }
      for (const sp of ed.querySelectorAll("span[style]")) if (/font-size:\s*xxx-large/.test(sp.getAttribute("style"))) sp.style.fontSize = n + "px";
      if (made.length) { const r = document.createRange(); r.setStartBefore(made[0]); r.setEndAfter(made[made.length - 1]); const s2 = getSelection(); s2.removeAllRanges(); s2.addRange(r); }
    });
  }
  // the paragraphs (or lists) the selection touches
  function targets() {
    if (!cur) return [];
    const ed = cur.ed, s = getSelection(), out = [];
    if (!s.rangeCount) return out;
    const r = s.getRangeAt(0);
    const top = (n) => { while (n && n.parentNode !== ed) n = n.parentNode; return n; };
    let a = top(r.startContainer.nodeType === 3 ? r.startContainer : r.startContainer.childNodes[r.startOffset] || r.startContainer), z = top(r.endContainer.nodeType === 3 ? r.endContainer : r.endContainer.childNodes[Math.max(0, r.endOffset - 1)] || r.endContainer);
    if (!a || !z) return out;
    for (let n = a; n; n = n.nextSibling) { if (n.nodeType === 1) out.push(n); if (n === z) break; }
    return out;
  }
  function setPara(key, val) {
    if (!cur) return;
    if (cur.head) { if (key === "a") { if (val && val !== "l") cur.b.align = val; else delete cur.b.align; setWrapStyle(); changed(); if (onState) onState(); } return; }
    const s = select(); if (!s) return;
    let ts = targets();
    if (!ts.length) { const p = cur.ed.firstElementChild; if (p) ts = [p]; }
    for (const t of ts) {
      if (val === "" || val === null || val === undefined) delete t.dataset[key]; else t.dataset[key] = String(val);
      const d = t.dataset, list = t.tagName === "UL" || t.tagName === "OL";
      t.style.textAlign = { l: "left", c: "center", r: "right", j: "justify" }[d.a] || "";
      t.style.lineHeight = d.l || "";
      t.style.marginTop = d.sb !== undefined && d.sb !== "" ? d.sb + "px" : "";
      t.style.marginBottom = d.sa !== undefined && d.sa !== "" ? d.sa + "px" : "";
      t.style.paddingLeft = !list && d.in && d.in !== "0" ? d.in * 40 + "px" : "";
      t.style.marginLeft = list && d.in && d.in !== "0" ? d.in * 40 + "px" : "";
    }
    cur.save(); if (onState) onState();
  }
  function indent(d) {
    if (!cur || cur.head) return;
    select();
    const t = targets()[0]; if (!t) return;
    const n = Math.max(0, Math.min(8, (parseInt(t.dataset.in || "0", 10) || 0) + d));
    setPara("in", n || "");
  }
  // Chrome can leave a list (or a paragraph) inside a <p>; lift them out so the box is a plain row of paragraphs and lists
  function flatten() {
    if (!cur) return;
    const sel = getSelection(), keepA = sel.anchorNode, keepO = sel.anchorOffset;
    for (let guard = 0; guard < 20; guard++) {
      const bad = [...cur.ed.querySelectorAll("p")].find((x) => x.querySelector("ul,ol,p,div"));
      if (!bad) break;
      const kids = [...bad.childNodes], at = { ...bad.dataset };
      const frag = document.createDocumentFragment();
      let buf = null;
      for (const k of kids) {
        if (k.nodeType === 1 && /^(UL|OL|P|DIV)$/.test(k.tagName)) { buf = null; frag.append(k); }
        else { if (!buf) { buf = document.createElement("p"); Object.assign(buf.dataset, at); buf.style.cssText = bad.style.cssText; frag.append(buf); } buf.append(k); }
      }
      bad.replaceWith(frag);
    }
    // lists carry no leftover paragraph look from the paragraph they came from
    for (const l of cur.ed.querySelectorAll("ul,ol")) { if (l.style.textAlign || l.style.marginTop || l.style.lineHeight) { l.removeAttribute("style"); for (const k of Object.keys(l.dataset)) delete l.dataset[k]; } }
    if (keepA && cur.ed.contains(keepA)) { try { const r = document.createRange(); r.setStart(keepA, keepOffsetSafe(keepA, keepO)); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); } catch {} }
  }
  const keepOffsetSafe = (n, o) => Math.min(o, n.nodeType === 3 ? n.length : n.childNodes.length);
  function setList(kind) {
    if (!cur || cur.head) return;
    select();
    const inList = (n) => { const s = getSelection(); const a = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement); return a && a.closest("li") ? a.closest("ul,ol").tagName : ""; };
    const now = inList();
    if (kind === "none") { if (now) document.execCommand(now === "UL" ? "insertUnorderedList" : "insertOrderedList"); }
    else if (kind === "ul") { if (now !== "UL") document.execCommand("insertUnorderedList"); }
    else if (kind === "ol") { if (now !== "OL") document.execCommand("insertOrderedList"); }
    flatten();
    cur.lastRange = getSelection().rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
    cur.save(); if (onState) onState();
  }

  // ---------- what the caret is on now, for the panel
  function look() {
    if (!cur) return null;
    const s = getSelection();
    let n = s.anchorNode && cur.ed.contains(s.anchorNode) ? s.anchorNode : null;
    if (n && n.nodeType === 3) n = n.parentElement;
    if (!n) n = cur.ed.firstElementChild || cur.ed;
    const cs = getComputedStyle(n);
    const blockEl = (() => { let x = n; while (x && x.parentNode !== cur.ed && x !== cur.ed) x = x.parentNode; return x && x !== cur.ed ? x : cur.ed.firstElementChild; })();
    const d = (blockEl && blockEl.dataset) || {};
    const q = (c) => { try { return document.queryCommandState(c); } catch { return false; } };
    return {
      b: q("bold"), i: q("italic"), u: q("underline"), s: q("strikeThrough"), sub: q("subscript"), sup: q("superscript"),
      font: (() => { const f = first(cs.fontFamily); return FONT_LIST.some((x) => x[0] === f) ? f : "Inter"; })(),
      size: Math.round(parseFloat(cs.fontSize)) || TEXT_SIZE, color: rgbToHex(cs.color),
      a: cur.head ? (cur.b.align || "l") : (d.a || "l"), l: d.l || "", sb: d.sb || "", sa: d.sa || "", in: parseInt(d.in || "0", 10) || 0,
      list: blockEl && blockEl.tagName === "UL" ? "ul" : blockEl && blockEl.tagName === "OL" ? "ol" : "none",
    };
  }
  return {
    box, serialize, look, toggle, setColor, setFont, setSize, setPara, indent, setList,
    attach(wrap) { if (cur) cur.wrap = wrap; },
    hook(fn) { onState = fn; },
    get cur() { return cur; },
    reset() { cur = null; },
  };
})();
