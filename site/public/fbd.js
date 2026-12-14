// Class Live: free body diagram questions in quizzes. Used by the student dashboard (index.html) and the teacher page.
// A diagram: { forces: ["W", "N", ...] (the forces students can drag), boxes: [{ id, x, y, given }],
//              arrows: [{ box, side: "top"|"right"|"bottom"|"left", force, value: "20" or "", given, valueGiven }] }
// given: students see it already drawn; valueGiven: students also see its number. Everything else is for students to add.
// A student's answer is JSON text: { boxes: [{ id, x, y }], arrows: [{ box, side, force, value }] } (the given parts included).
// x and y are the middle of a square, on a stage 720 wide and 340 tall.
const FBD = (() => {
  const W = 720, H = 340, BOX = 70, LEN = 70, MAXB = 6, MAXA = 24, PER_SIDE = 2;
  const FORCES = [
    { k: "W", name: "Weight", s: "W" },
    { k: "N", name: "Normal", s: "N" },
    { k: "f", name: "Friction", s: "f" },
    { k: "Fa", name: "Applied", s: "F", sub: "a" },
    { k: "T", name: "Tension", s: "T" },
    { k: "Fair", name: "Air resistance", s: "F", sub: "air" },
    { k: "Fs", name: "Spring", s: "F", sub: "s" },
    { k: "Fb", name: "Buoyant", s: "F", sub: "b" },
    { k: "Fm", name: "Magnetic", s: "F", sub: "m" },
  ];
  const FK = Object.fromEntries(FORCES.map((f) => [f.k, f]));
  const SIDES = ["top", "right", "bottom", "left"];
  const WAY = { top: "up", right: "right", bottom: "down", left: "left" };
  const NS = "http://www.w3.org/2000/svg";
  const isNum = (v) => /^[+-]?(\d+\.?\d*|\.\d+)$/.test(String(v).trim());

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) e[k] = v;
      else if (k === "text") e.textContent = v;
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids) if (c != null) e.append(c);
    return e;
  }
  const sym = (k) => { const f = FK[k] || { s: k }; return h("span", { class: "fbd-sym" }, f.s, f.sub ? h("sub", { text: f.sub }) : null); };

  // problems with a teacher's diagram (quiz file import and Save); [] = fine
  function check(d) {
    const p = [];
    if (!d || typeof d !== "object" || Array.isArray(d)) return ["the answer key has no free body diagram."];
    const forces = Array.isArray(d.forces) ? d.forces : [];
    if (!forces.length) p.push("the diagram has no forces for students to drag.");
    for (const f of forces) if (!FK[f]) p.push("the diagram has an unknown force (" + f + ").");
    const boxes = Array.isArray(d.boxes) ? d.boxes : [], arrows = Array.isArray(d.arrows) ? d.arrows : [], ids = new Set();
    if (!boxes.length) p.push("the diagram has no square.");
    if (boxes.length > MAXB) p.push("the diagram has more than " + MAXB + " squares.");
    for (const b of boxes) {
      if (!b || !/^[A-Za-z0-9]{1,8}$/.test(String(b.id || "")) || ids.has(String(b.id))) { p.push("a square has a missing or repeated id."); continue; }
      ids.add(String(b.id));
      if (!(Number(b.x) >= 0 && Number(b.x) <= W && Number(b.y) >= 0 && Number(b.y) <= H)) p.push("square " + b.id + " is off the drawing (x 0 to " + W + ", y 0 to " + H + ").");
    }
    if (!arrows.length) p.push("the diagram has no force arrows.");
    if (arrows.length > MAXA) p.push("the diagram has more than " + MAXA + " arrows.");
    const seen = new Set(), per = {};
    for (const a of arrows) {
      if (!a || !ids.has(String(a.box))) { p.push("an arrow is not on one of the squares."); continue; }
      if (!SIDES.includes(a.side)) { p.push("an arrow has no side (top, right, bottom or left)."); continue; }
      if (!FK[a.force] || !forces.includes(a.force)) { p.push("an arrow's force (" + a.force + ") is not in the forces list."); continue; }
      const k = a.box + ":" + a.side + ":" + a.force;
      if (seen.has(k)) p.push("the same force is on the same side twice.");
      seen.add(k);
      per[a.box + ":" + a.side] = (per[a.box + ":" + a.side] || 0) + 1;
      if (per[a.box + ":" + a.side] > PER_SIDE) p.push("a side of a square has more than " + PER_SIDE + " arrows.");
      const v = a.value == null ? "" : String(a.value).trim();
      if (v !== "" && !isNum(v)) p.push("the arrow for " + (FK[a.force].name) + " has a size that is not a number (" + v + ").");
      if (a.valueGiven && (!a.given || v === "")) p.push("the number for " + FK[a.force].name + " is shown to students but its arrow is not, or it has no number.");
    }
    if (!p.length && !arrows.some((a) => !a.given || (String(a.value == null ? "" : a.value).trim() !== "" && !a.valueGiven)))
      p.push("everything in the diagram is shown to students, so there is nothing for them to add.");
    return [...new Set(p)];
  }
  // the parts students see before they start
  function starter(d) {
    return { ...(d.mass ? { mass: true } : {}), forces: d.forces.slice(), boxes: d.boxes.filter((b) => b.given).map((b) => ({ id: b.id, x: b.x, y: b.y })),
      arrows: d.arrows.filter((a) => a.given).map((a) => ({ box: a.box, side: a.side, force: a.force, ...(a.valueGiven ? { value: a.value } : {}) })) };
  }
  const readAnswer = (t) => { try { const v = JSON.parse(t); return v && typeof v === "object" ? v : null; } catch { return null; } };

  // o.mode: "student" (o.starter, o.answer = saved JSON text, o.onChange(text)), "teacher" (o.diagram, o.onChange(diagram)), "view" (o.diagram, read only)
  function make(o) {
    const mode = o.mode, massOn = !!(mode === "student" ? (o.starter || {}).mass : (o.diagram || {}).mass), live = mode !== "view", start = !!o.start; // start: teacher mode where every item is shown to students (a lesson question has no key)
    let boxes = [], arrows = [];
    const extra = new Set(); // teacher: forces offered to students though no arrow uses them
    if (mode === "student") {
      const st = o.starter || { forces: [], boxes: [], arrows: [] }, ans = readAnswer(o.answer) || {};
      boxes = st.boxes.map((b) => ({ ...b, given: true }));
      for (const b of boxes) { const m = (Array.isArray(ans.boxes) ? ans.boxes : []).find((x) => x && String(x.id) === b.id); b.mass = m && m.mass != null ? String(m.mass).slice(0, 12) : ""; }
      const ab = Array.isArray(ans.boxes) ? ans.boxes : [], aa = (Array.isArray(ans.arrows) ? ans.arrows : []).slice();
      for (const b of ab) if (b && !boxes.some((x) => x.id === String(b.id)) && /^s\d{1,3}$/.test(String(b.id)) && boxes.length < MAXB + st.boxes.length)
        boxes.push({ id: String(b.id), x: clampX(Number(b.x) || W / 2), y: clampY(Number(b.y) || H / 2), mass: b.mass != null ? String(b.mass).slice(0, 12) : "" });
      arrows = st.arrows.map((a) => {
        const i = aa.findIndex((x) => x && x.box === a.box && x.side === a.side && x.force === a.force);
        const mine = i >= 0 ? aa.splice(i, 1)[0] : null;
        return { ...a, given: true, valueGiven: a.value != null, value: a.value != null ? String(a.value) : mine ? String(mine.value || "").slice(0, 12) : "" };
      });
      for (const a of aa) if (a && boxes.some((b) => b.id === a.box) && SIDES.includes(a.side) && st.forces.includes(a.force) && arrows.length < MAXA)
        arrows.push({ box: a.box, side: a.side, force: a.force, value: String(a.value || "").slice(0, 12) });
    } else {
      const d = o.diagram || { forces: [], boxes: [], arrows: [] };
      boxes = (d.boxes || []).map((b) => ({ ...b }));
      arrows = (d.arrows || []).map((a) => ({ ...a, value: a.value == null ? "" : String(a.value) }));
      for (const f of d.forces || []) if (!arrows.some((a) => a.force === f)) extra.add(f);
    }
    const offered = () => (mode === "teacher" ? FORCES.map((f) => f.k).filter((k) => extra.has(k) || arrows.some((a) => a.force === k)) : mode === "student" ? (o.starter || {}).forces || [] : []);
    const palForces = mode === "teacher" ? FORCES.map((f) => f.k) : offered();
    function out() {
      if (mode === "teacher") return { ...(massOn ? { mass: true } : {}), forces: offered(), boxes: boxes.map((b) => ({ id: b.id, x: Math.round(b.x), y: Math.round(b.y), given: start || !!b.given })),
        arrows: arrows.map((a) => ({ box: a.box, side: a.side, force: a.force, value: a.value.trim(), given: start || !!a.given, valueGiven: start ? a.value.trim() !== "" : !!(a.given && a.valueGiven && a.value.trim()) })) };
      return JSON.stringify({ boxes: boxes.map((b) => ({ id: b.id, x: Math.round(b.x), y: Math.round(b.y), ...(massOn ? { mass: b.mass || "" } : {}) })), arrows: arrows.map((a) => ({ box: a.box, side: a.side, force: a.force, value: a.value })) });
    }
    const changed = () => { if (o.onChange) o.onChange(out()); };

    const root = h("div", { class: "fbd fbd-" + mode });
    const pal = h("div", { class: "fbd-pal", role: "toolbar", "aria-label": "Squares and forces" });
    const stage = h("div", { class: "fbd-stage" });
    const wrap = h("div", { class: "fbd-wrap" }, stage);
    if (o.grow) wrap.style.maxWidth = "none"; // o.grow: fill the width it is given (the enlarged view), even above 720
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H); svg.setAttribute("width", W); svg.setAttribute("height", H); svg.setAttribute("class", "fbd-svg");
    stage.append(svg);
    const tools = h("div", { class: "fbd-tools" }), hint = h("div", { class: "fbd-hint", role: "status" }), offerBox = h("div", { class: "fbd-offer" });
    root.append(...(live ? [pal] : []), wrap, ...(live ? [tools, hint] : []), ...(mode === "teacher" ? [offerBox] : []));
    let scale = 1, sel = null, armed = null;
    const fit = () => { const w = wrap.clientWidth; if (!w) return; scale = o.grow ? w / W : Math.min(1, w / W); stage.style.transform = "scale(" + scale + ")"; };
    if (window.ResizeObserver) new ResizeObserver(fit).observe(wrap);
    requestAnimationFrame(fit);
    const at = (ev) => { const r = stage.getBoundingClientRect(), k = r.width / W || 1; return { x: (ev.clientX - r.left) / k, y: (ev.clientY - r.top) / k }; }; // (k also covers a scaled page around it)
    const inStage = (p) => p.x >= -20 && p.x <= W + 20 && p.y >= -20 && p.y <= H + 20;
    function clampX(x) { return Math.max(BOX / 2 + 2, Math.min(W - BOX / 2 - 2, x)); }
    function clampY(y) { return Math.max(BOX / 2 + 2, Math.min(H - BOX / 2 - 2, y)); }
    const say = (t) => { hint.textContent = t || ""; };
    const mineBox = (b) => mode === "teacher" || (mode === "student" && !b.given);
    const mineArrow = (a) => mode === "teacher" || (mode === "student" && !a.given);

    // drag from something (a palette chip, a square); a press without moving is a tap
    function press(e, { ghost, move, drop, tap }) {
      if (e.button > 0) return;
      e.preventDefault();
      const t = e.currentTarget, sx = e.clientX, sy = e.clientY;
      let moved = false, g = null;
      try { t.setPointerCapture(e.pointerId); } catch {}
      const mv = (ev) => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
        moved = true;
        if (ghost && !g) { g = ghost(); document.body.append(g); }
        if (g) { g.style.left = ev.clientX + "px"; g.style.top = ev.clientY + "px"; }
        if (move) move(ev);
      };
      const up = (ev) => {
        t.removeEventListener("pointermove", mv); t.removeEventListener("pointerup", up); t.removeEventListener("pointercancel", up);
        if (g) g.remove();
        if (ev.type === "pointercancel") return;
        if (moved) { if (drop) drop(ev); } else if (tap) tap(ev);
      };
      t.addEventListener("pointermove", mv); t.addEventListener("pointerup", up); t.addEventListener("pointercancel", up);
    }
    function addBox(p) {
      if (!inStage(p)) return false;
      if (boxes.filter(mineBox).length >= MAXB) { say("That is the most squares."); return false; }
      const pre = mode === "teacher" ? "b" : "s";
      let n = 1; while (boxes.some((b) => b.id === pre + n)) n++;
      boxes.push({ id: pre + n, x: clampX(p.x), y: clampY(p.y), ...(mode === "teacher" ? { given: true } : {}) });
      say(""); refresh(); changed(); return true;
    }
    // the square and side nearest a point: the side the point is toward from the square's middle
    function spot(p) {
      let best = null;
      for (const b of boxes) {
        const dx = p.x - b.x, dy = p.y - b.y, d = Math.max(Math.abs(dx), Math.abs(dy));
        if (d <= BOX / 2 + 60 && (!best || d < best.d)) best = { b, d, side: Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "bottom" : "top" };
      }
      return best;
    }
    function addArrow(p, force) {
      if (!inStage(p)) return false;
      const s = spot(p);
      if (!s) { say(boxes.length ? "Drop the force on a side of a square." : "Put a square down first."); return false; }
      if (arrows.some((a) => a.box === s.b.id && a.side === s.side && a.force === force)) { say("That force is already on that side."); return false; }
      if (arrows.filter((a) => a.box === s.b.id && a.side === s.side).length >= PER_SIDE) { say("That side already has " + PER_SIDE + " forces."); return false; }
      if (arrows.length >= MAXA) { say("That is the most arrows."); return false; }
      const a = { box: s.b.id, side: s.side, force, value: "", ...(mode === "teacher" ? { given: start } : {}) };
      arrows.push(a);
      say(""); sel = null; refresh(); changed();
      const inp = stage.querySelector('.fbd-lab[data-k="' + key(a) + '"] input');
      if (inp && mode === "student") inp.focus({ preventScroll: true });
      return true;
    }
    const placeArmed = (p) => { const a = armed; armed = null; if (a === "box") addBox(p); else addArrow(p, a); drawPal(); };
    const key = (a) => a.box + ":" + a.side + ":" + a.force;

    function drawPal() {
      if (!live) return;
      const chip = (what, label) => {
        const b = h("button", { type: "button", class: "fbd-chip" + (armed === what ? " armed" : ""), "aria-pressed": String(armed === what) }, ...label);
        b.onpointerdown = (e) => press(e, {
          ghost: () => h("div", { class: "fbd-ghost" + (what === "box" ? " fbd-ghost-box" : "") }, what === "box" ? null : sym(what)),
          drop: (ev) => { armed = null; if (what === "box") addBox(at(ev)); else addArrow(at(ev), what); drawPal(); },
          tap: () => { armed = armed === what ? null : what; say(armed === "box" ? "Now tap where the square goes." : armed ? "Now tap a side of a square." : ""); drawPal(); } });
        b.onclick = (e) => { if (e.detail === 0) { armed = armed === what ? null : what; drawPal(); } }; // keyboard
        return b;
      };
      pal.replaceChildren(chip("box", [h("span", { class: "fbd-sq" }), " Square"]),
        ...palForces.map((k) => chip(k, [FK[k] ? FK[k].name : k, " (", sym(k), ")"])));
    }

    const boxEls = new Map(), labEls = new Map();
    function drawStage() {
      for (const e of stage.querySelectorAll(".fbd-box, .fbd-lab")) e.remove();
      boxEls.clear(); labEls.clear();
      for (const b of boxes) {
        const e = h("div", { class: "fbd-box" + (b.given ? " fbd-given" : "") + (sel && sel.box === b ? " sel" : "") + (mode === "teacher" && !b.given ? " fbd-hide" : "") });
        if (live) e.onpointerdown = (ev) => {
          ev.stopPropagation();
          let ox = 0, oy = 0;
          const start = at(ev); ox = start.x - b.x; oy = start.y - b.y;
          press(ev, {
            move: mineBox(b) && !armed ? (m) => { const p = at(m); b.x = clampX(p.x - ox); b.y = clampY(p.y - oy); layout(); } : null,
            drop: mineBox(b) && !armed ? () => changed() : null,
            tap: (t) => { if (armed) return placeArmed(at(t)); if (mineBox(b) || mode === "teacher") { sel = sel && sel.box === b ? null : { box: b }; refresh(); } } });
        };
        if (massOn || (mode === "view" && String(b.mass || "").trim())) {
          let mv;
          if (mode === "view") mv = h("span", { class: "fbd-v", text: String(b.mass || "").trim() });
          else {
            mv = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", spellcheck: "false", maxlength: "12", class: "fbd-in fbd-mass", "aria-label": "Mass of the object in kilograms", value: b.mass || "" });
            if (mode === "teacher") mv.disabled = true;
            mv.oninput = () => { b.mass = mv.value; changed(); };
            mv.onpointerdown = (ev) => ev.stopPropagation();
          }
          e.append(h("div", { class: "fbd-mrow" }, h("span", { text: "m" }), mv), h("div", { class: "fbd-mkg", text: "kg" }));
        }
        boxEls.set(b, e); stage.append(e);
      }
      for (const a of arrows) {
        const f = FK[a.force] || { name: a.force };
        let val;
        if (mode === "view" || (mode === "student" && a.valueGiven)) { const v = String(a.value || "").trim().replace(/\s*(n|newtons?)\.?$/i, ""); val = h("span", { class: "fbd-v" + (v ? "" : " fbd-blank"), text: v || "     " }); }
        else {
          val = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", spellcheck: "false", maxlength: "12", class: "fbd-in", "aria-label": f.name + " size in newtons", value: a.value });
          val.oninput = () => { a.value = val.value; changed(); if (mode === "teacher") drawTools(); };
          val.onpointerdown = (ev) => ev.stopPropagation();
        }
        const e = h("div", { class: "fbd-lab fbd-" + a.side + (mode === "teacher" && !a.given ? " fbd-hide" : "") + (sel && sel.arrow === a ? " sel" : ""), "data-k": key(a) }, sym(a.force), " = ", val, " N");
        if (live) e.onpointerdown = (ev) => { if (ev.target.tagName === "INPUT") return; ev.stopPropagation(); if (mineArrow(a)) { sel = sel && sel.arrow === a ? null : { arrow: a }; refresh(); } };
        labEls.set(a, e); stage.append(e);
      }
      layout();
    }
    // where each arrow goes: from the middle of its side, outward; two on one side sit side by side
    function geo(a) {
      const b = boxes.find((x) => x.id === a.box), same = arrows.filter((x) => x.box === a.box && x.side === a.side), i = same.indexOf(a), n = same.length;
      const off = n > 1 ? (i === 0 ? -16 : 16) : 0, half = BOX / 2;
      const u = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] }[a.side];
      const sx = b.x + u[0] * half + (u[0] === 0 ? off : 0), sy = b.y + u[1] * half + (u[1] === 0 ? off : 0);
      return { sx, sy, tx: sx + u[0] * LEN, ty: sy + u[1] * LEN, u, off };
    }
    function layout() {
      for (const [b, e] of boxEls) { e.style.left = b.x - BOX / 2 + "px"; e.style.top = b.y - BOX / 2 + "px"; }
      svg.replaceChildren();
      for (const a of arrows) {
        const g = geo(a), hide = mode === "teacher" && !a.given, s = sel && sel.arrow === a;
        const grp = document.createElementNS(NS, "g");
        grp.setAttribute("class", "fbd-arrow" + (hide ? " fbd-hide" : "") + (s ? " sel" : ""));
        const hx = g.tx - g.u[0] * 16, hy = g.ty - g.u[1] * 16, px = -g.u[1] * 8, py = g.u[0] * 8;
        const line = document.createElementNS(NS, "line");
        for (const [k, v] of Object.entries({ x1: g.sx, y1: g.sy, x2: hx, y2: hy })) line.setAttribute(k, v);
        const head = document.createElementNS(NS, "polygon");
        head.setAttribute("points", [g.tx, g.ty, hx + px, hy + py, hx - px, hy - py].join(" "));
        grp.append(line, head);
        if (live && mineArrow(a)) {
          const hit = document.createElementNS(NS, "line");
          for (const [k, v] of Object.entries({ x1: g.sx, y1: g.sy, x2: g.tx, y2: g.ty })) hit.setAttribute(k, v);
          hit.setAttribute("class", "fbd-hit");
          hit.onpointerdown = (ev) => { ev.stopPropagation(); ev.preventDefault(); sel = sel && sel.arrow === a ? null : { arrow: a }; refresh(); };
          grp.append(hit);
        }
        svg.append(grp);
        const e = labEls.get(a);
        if (e) {
          // the label beside the arrow's tip: to the right of an up or down arrow (left for the left one of two), above a sideways one (below for the lower of two)
          let x = g.tx, y = g.ty, tr;
          if (a.side === "top" || a.side === "bottom") { tr = g.off < 0 ? "translate(calc(-100% - 6px), -50%)" : "translate(6px, -50%)"; y = g.ty + (a.side === "top" ? 12 : -12); }
          else { tr = g.off > 0 ? "translate(" + (a.side === "left" ? "-100%" : "0") + ", 4px)" : "translate(" + (a.side === "left" ? "-100%" : "0") + ", calc(-100% - 4px))"; }
          e.style.left = x + "px"; e.style.top = y + "px"; e.style.transform = tr;
        }
      }
    }
    function drawTools() {
      if (!live) return;
      const kids = [];
      if (sel && sel.box && (mineBox(sel.box))) {
        if (mode === "teacher" && !start) kids.push(h("label", {}, check1(sel.box.given, (v) => { sel.box.given = v; refresh(); changed(); }), " Students see this square"));
        kids.push(h("button", { type: "button", class: "fbd-rm", text: "Remove square", onclick: () => { const b = sel.box; boxes = boxes.filter((x) => x !== b); arrows = arrows.filter((a) => a.box !== b.id); sel = null; refresh(); changed(); } }));
      } else if (sel && sel.arrow) {
        const a = sel.arrow;
        if (mode === "teacher" && !start) {
          kids.push(h("label", {}, check1(a.given, (v) => { a.given = v; if (!v) a.valueGiven = false; refresh(); changed(); }), " Students see this arrow"));
          if (a.given) kids.push(h("label", {}, check1(a.valueGiven && a.value.trim() !== "", (v) => { a.valueGiven = v; refresh(); changed(); }, !a.value.trim()), " Students see its number"));
        }
        kids.push(h("button", { type: "button", class: "fbd-rm", text: "Remove arrow", onclick: () => { arrows = arrows.filter((x) => x !== a); sel = null; refresh(); changed(); } }));
      }
      tools.replaceChildren(...kids);
    }
    function check1(on, set, off) { const c = h("input", { type: "checkbox" }); c.checked = !!on; c.disabled = !!off; c.onchange = () => set(c.checked); return c; }
    function drawOffer() {
      if (mode !== "teacher") return;
      offerBox.replaceChildren(h("div", { class: "fbd-offer-h", text: "Forces students can drag (the ones in the diagram are always there):" }),
        ...FORCES.map((f) => {
          const used = arrows.some((a) => a.force === f.k);
          return h("label", {}, check1(used || extra.has(f.k), (v) => { if (v) extra.add(f.k); else extra.delete(f.k); changed(); }, used), " " + f.name);
        }));
    }
    function refresh() { drawPal(); drawStage(); drawTools(); drawOffer(); }
    if (live) stage.onpointerdown = (ev) => {
      press(ev, { tap: (t) => { if (armed) return placeArmed(at(t)); if (sel) { sel = null; refresh(); } } });
    };
    refresh();
    if (mode === "student") say("Drag a square onto the space. Drag each force onto a side of a square, then type its size.");
    if (start) say("Draw what students start with, and choose the forces they can drag. A number you type by an arrow is shown to students; leave it blank for them to fill in.");
    else if (mode === "teacher") say("Draw the whole answer. Solid black: students see it. Dashed blue: students add it. Click a square or arrow to change that. Type each force's size by its arrow.");
    return root;
  }
  // a short description: "Weight down 20 N; Normal up 20 N" (squares in order)
  function describe(d) {
    if (!d || !Array.isArray(d.arrows)) return "";
    const multi = (d.boxes || []).length > 1, order = (d.boxes || []).map((b) => b.id);
    return d.arrows.slice().sort((p, q) => order.indexOf(p.box) - order.indexOf(q.box)).map((a) => (multi ? "square " + (order.indexOf(a.box) + 1) + ": " : "") + ((FK[a.force] || {}).name || a.force) + " " + WAY[a.side] + (String(a.value || "").trim() ? " " + String(a.value).trim() + " N" : "")).join("; ") + (d.boxes || []).filter((b) => String(b.mass || "").trim()).map((b, i) => "; " + (multi ? "square " + (order.indexOf(b.id) + 1) + " " : "") + "mass " + String(b.mass).trim() + " kg").join("");
  }

  const css = `
.fbd { font-size: 18px; font-weight: 400; color: #111; margin: 8px 0 0 28px; max-width: 740px; }
.fbd-view { margin: 4px 0 0 0; max-width: 600px; }
.fbd-teacher { background: #fff; padding: 8px; border-radius: 6px; margin-left: 0; }
.fbd-pal { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
html body .fbd .fbd-chip { font: inherit; font-size: 17px; font-weight: 400; height: auto; min-height: 34px; padding: 3px 10px; border: 2px solid #111; border-radius: 6px; background: #fff; color: #111; cursor: grab; touch-action: none; user-select: none; display: inline-block; }
html body .fbd .fbd-chip:hover { background: #eef3fb; color: #111; }
html body .fbd .fbd-chip.armed { background: #1450B8; border-color: #1450B8; color: #fff; }
.fbd-sq { display: inline-block; width: 14px; height: 14px; border: 2px solid currentColor; vertical-align: -2px; margin-right: 2px; }
.fbd-sym sub { font-size: 70%; }
.fbd-wrap { position: relative; width: 100%; max-width: 720px; aspect-ratio: 720 / 340; overflow: visible; }
.fbd-stage { position: absolute; left: 0; top: 0; width: 720px; height: 340px; transform-origin: 0 0; background: #fff; border: 2px solid #9aa3ad; border-radius: 6px; touch-action: none; user-select: none; }
.fbd-view .fbd-stage { border-color: #ccd; }
.fbd-svg { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
.fbd-svg .fbd-hit { pointer-events: stroke; stroke: transparent; stroke-width: 22; cursor: pointer; }
.fbd-arrow line { stroke: #111; stroke-width: 4; }
.fbd-arrow polygon { fill: #111; }
.fbd-arrow.sel line:not(.fbd-hit) { stroke: #1450B8; } .fbd-arrow.sel polygon { fill: #1450B8; }
.fbd-arrow.fbd-hide line:not(.fbd-hit) { stroke: #6b8fd6; stroke-dasharray: 7 5; } .fbd-arrow.fbd-hide polygon { fill: #6b8fd6; }
.fbd-box { position: absolute; width: 70px; height: 70px; box-sizing: border-box; border: 3px solid #111; background: #f3f5f8; cursor: move; touch-action: none; }
.fbd-box.fbd-given { cursor: default; background: #e6e9ee; }
.fbd-teacher .fbd-box.fbd-given { cursor: move; }
.fbd-box { display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 15px; line-height: 1.1; }
.fbd-mrow { display: flex; align-items: baseline; gap: 3px; }
.fbd .fbd-in.fbd-mass { font-size: 15px; width: 36px; }
.fbd-box .fbd-v { min-width: 0; font-size: 15px; }
.fbd-box.fbd-hide { border-style: dashed; border-color: #6b8fd6; background: #f5f8ff; }
.fbd-box.sel { outline: 3px solid #1450B8; outline-offset: 3px; }
.fbd-lab { position: absolute; white-space: nowrap; background: rgba(255,255,255,.9); padding: 0 3px; line-height: 1.2; touch-action: none; }
.fbd-lab.fbd-hide { color: #3a63b8; }
.fbd-lab.sel { outline: 2px solid #1450B8; }
.fbd .fbd-in { font: inherit; font-size: 18px; width: 4.2em; height: auto; min-height: 0; padding: 0 2px; border: 0; border-bottom: 2px solid #111; border-radius: 0; background: #fff; color: #111; text-align: center; box-shadow: none; }
.fbd .fbd-in:focus { outline: none; border-bottom-color: #1450B8; }
.fbd-v { display: inline-block; min-width: 2em; text-align: center; }
.fbd-blank { border-bottom: 2px solid #111; white-space: pre; }
.fbd-tools { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; min-height: 34px; margin-top: 6px; }
html body .fbd label { display: inline-flex; align-items: center; gap: 4px; font-size: 16px; font-weight: 400; color: #111; margin: 0; }
html body .fbd input[type=checkbox] { width: 16px; height: 16px; margin: 0; }
html body .fbd .fbd-rm { font: inherit; font-size: 16px; height: auto; min-height: 30px; padding: 2px 10px; border: 2px solid #b00020; border-radius: 6px; background: #fff; color: #b00020; }
.fbd .fbd-hint { font-size: 16px; color: #444; min-height: 20px; }
.fbd-offer { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 8px; }
.fbd .fbd-offer-h { width: 100%; font-size: 16px; color: #111; }
html.teacher .t-answers .t-ans-body:has(.fbd) { height: auto; max-width: 560px; }
.cl-myans-text .fbd, .cl-card .fbd, .t-ans-text .fbd { margin: 4px 0 0 0; }
.cl-card .fbd { max-width: 520px; }
.cl-askfbd { margin: 8px 0; }
.cl-askfbd .fbd { margin: 0; max-width: none; }
.cl-qcard .fbd, .t-qedit .fbd { margin: 4px 0; max-width: none; }
.qz-ans.qz-fbd { flex-direction: column; align-items: stretch; }
.fbd-ghost { position: fixed; z-index: 99999; pointer-events: none; transform: translate(-50%, -50%); font-size: 20px; padding: 2px 8px; border: 2px solid #1450B8; border-radius: 6px; background: #fff; }
.fbd-ghost-box { width: 70px; height: 70px; padding: 0; border: 3px solid #1450B8; border-radius: 0; background: rgba(20,80,184,.08); }
`;
  if (typeof document !== "undefined" && !document.getElementById("fbd-css")) document.head.append(h("style", { id: "fbd-css" }, css));
  // a student's saved answer (JSON text) as a drawing, for the teacher and for the student's own closed answer; null when the text is not one
  const isAnswer = (t) => /^\s*\{"boxes":\[/.test(String(t || "")) && !!readAnswer(t);
  const node = (t, grow) => { const v = readAnswer(t); if (!(v && Array.isArray(v.boxes))) return null; const n = make({ mode: "view", grow: !!grow, diagram: { forces: [], boxes: v.boxes, arrows: v.arrows || [] } }); n.fbdAnswer = t; return n; };
  const text = (t) => { const v = readAnswer(t); return v && Array.isArray(v.boxes) ? describe({ boxes: v.boxes, arrows: v.arrows || [] }) || "(empty drawing)" : String(t || ""); };
  return { make, check, starter, describe, isAnswer, node, text, FORCES, W, H };
})();
