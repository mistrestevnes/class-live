// Class Live — tells a signed-in student when a new quiz or exit ticket is ready (a banner at the top of the page, no sound).
// Uses api, el (common.js) and stoken, dash, qz, qzOpen (index.html, dash.js). It only reads; nothing is changed on the server.
(function () {
  const KEY = "cl_notice", EVERY = 10000;
  let timer = null, flash = null, baseTitle = "";
  const css = document.createElement("style");
  css.textContent = "body .cl-notice{position:fixed;top:8px;left:50%;transform:translateX(-50%);width:min(720px,calc(100vw - 520px));min-width:320px;box-sizing:border-box;z-index:99999;display:flex;align-items:center;gap:12px;padding:12px 16px;background:#0b3d2e;color:#fff;font:600 18px/1.3 system-ui,sans-serif;border:3px solid #34d399;border-radius:12px;box-shadow:0 4px 16px rgba(0,0,0,.4)}"
    + "body .cl-notice .cl-notice-text{flex:1;font:inherit;color:#fff}body .cl-notice button{font:600 18px system-ui,sans-serif!important;padding:8px 16px;border-radius:8px;border:2px solid #fff!important;background:#0b3d2e!important;color:#fff!important;cursor:pointer}"
    + "body .cl-notice .cl-notice-go{background:#fff!important;color:#0b3d2e!important}body .cl-notice button:focus-visible{outline:3px solid #fde047;outline-offset:2px}";
  document.head.appendChild(css);
  const tail = () => String(stoken || "").slice(-10);
  function load() {
    try { const o = JSON.parse(localStorage.getItem(KEY) || "null"); if (o && o.t === tail() && Array.isArray(o.seen) && Array.isArray(o.pend)) return o; } catch {}
    return null;
  }
  function save(o) { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch {} }

  function draw() {
    const o = load(), old = document.getElementById("noticeBar");
    if (!o || !o.pend.length || !stoken) { if (old) old.remove(); stopFlash(); return; }
    const what = o.pend.length === 1 ? (o.pend[0].kind === "quiz" ? "A quiz is ready: " : "An exit ticket is ready: ") + o.pend[0].title : o.pend.length + " new things are ready: " + o.pend.map((p) => p.title).join(", ");
    const canOpen = !!(window.dash && dash.on);
    const bar = el("div", { id: "noticeBar", class: "cl-notice", role: "status", "aria-live": "polite" },
      el("span", { class: "cl-notice-text", text: what + (canOpen ? "" : ". Find it on your dashboard after class.") }),
      canOpen ? el("button", { class: "cl-notice-go", text: "Open", onclick: openIt }) : null,
      el("button", { class: "cl-notice-x", text: "Dismiss", onclick: dismiss }));
    if (old) old.replaceWith(bar); else document.body.appendChild(bar);
    startFlash();
  }
  function dismiss() { const o = load(); if (o) { o.pend = []; save(o); } draw(); }
  function openIt() {
    const o = load(), first = o && o.pend[0];
    dismiss();
    if (!first) return;
    try { if (first.kind === "quiz" && window.qz && qz.sel !== first.id) qzOpen(first.id); } catch {}
  }
  // the tab title flashes while the page is in another tab
  function startFlash() {
    if (flash) return;
    baseTitle = document.title;
    flash = setInterval(() => {
      if (!document.hidden) { if (document.title.startsWith("New quiz")) document.title = baseTitle; return; }
      document.title = document.title.startsWith("New quiz") ? baseTitle : "New quiz ready";
    }, 1000);
  }
  function stopFlash() { if (flash) { clearInterval(flash); flash = null; if (document.title.startsWith("New quiz")) document.title = baseTitle; } }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { if (document.title.startsWith("New quiz")) document.title = baseTitle; poll(); } });

  async function poll() {
    if (!stoken) { const b = document.getElementById("noticeBar"); if (b) b.remove(); return; }
    const asked = stoken;
    let quizzes, tickets;
    try {
      quizzes = (await api("/api/myquizzes?stoken=" + encodeURIComponent(stoken))).quizzes || [];
      tickets = (await api("/api/exits?stoken=" + encodeURIComponent(stoken))).tickets || [];
    } catch { return; }
    if (stoken !== asked) return;
    const items = [
      ...quizzes.filter((q) => q.started).map((q) => ({ id: "q:" + q.id, kind: "quiz", title: q.title, fresh: !q.draft && !q.used })),
      ...tickets.map((t) => ({ id: "x:" + t.id, kind: "exit", title: "Exit ticket", fresh: !t.draft && !t.answered && !t.retakes.length })),
    ];
    let o = load();
    if (!o) { // first look for this student on this computer: nothing counts as new yet
      save({ t: tail(), seen: items.map((i) => i.id), pend: [] });
      draw();
      return;
    }
    for (const i of items) {
      if (o.seen.includes(i.id)) continue;
      o.seen.push(i.id);
      if (i.fresh) o.pend.push({ id: i.id.slice(2), kind: i.kind, title: i.title });
    }
    // something taken already no longer needs a banner
    o.pend = o.pend.filter((p) => { const i = items.find((x) => x.id === (p.kind === "quiz" ? "q:" : "x:") + p.id); return i && i.fresh; });
    o.seen = o.seen.slice(-400);
    save(o);
    draw();
  }
  function start() { if (timer) return; poll(); timer = setInterval(poll, EVERY); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
