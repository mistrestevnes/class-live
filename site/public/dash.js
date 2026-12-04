// Class Live — the student dashboard: past exit tickets, quizzes (to come) and the waiting-room trivia.
// Used by index.html when no class is running. Uses api, el, formatText, clockText (common.js) and stoken, signOut, showToast (index.html).
const dash = { on: false, list: [], sel: "", editing: false, typed: {}, skew: 0, chain: Promise.resolve(), saveTimer: null, sending: new Set(), drawn: "" };
const dashTicket = (id) => dash.list.find((t) => t.id === id);
const dashNow = () => Date.now() + dash.skew;
const dashLeft = (t) => Math.max(0, Math.ceil((t.draft.endsAt - dashNow()) / 1000));
function dashDate(t) {
  const d = new Date(t.at), day = d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
  // two on the same day: the time tells them apart
  const twice = dash.list.some((x) => x.id !== t.id && new Date(x.at).toDateString() === d.toDateString());
  return twice ? day + ", " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : day;
}

function dashShow(on) {
  const was = dash.on;
  dash.on = on;
  document.getElementById("dash").hidden = !on;
  document.body.classList.toggle("cl-dash", on);
  if (on && !was) dashLoad();
  if (!on && was) dashSaveNow();
}

// one ticket from the server replaces the copy here
function dashPut(r) {
  dash.skew = r.now - Date.now();
  const i = dash.list.findIndex((t) => t.id === r.ticket.id);
  if (i >= 0) dash.list[i] = r.ticket;
  if (!r.ticket.draft) { delete dash.typed[r.ticket.id]; if (dash.sel === r.ticket.id) dash.editing = false; }
}
async function dashLoad() {
  if (!stoken) return;
  const asked = stoken;
  try {
    const r = await api("/api/exits?stoken=" + encodeURIComponent(stoken));
    if (stoken !== asked) return;
    dash.skew = r.now - Date.now();
    dash.list = r.tickets;
    for (const id of Object.keys(dash.typed)) { const t = dashTicket(id); if (!t || !t.draft) delete dash.typed[id]; }
    if (!dashTicket(dash.sel)) { dash.sel = ""; dash.editing = false; }
    else if (!dashTicket(dash.sel).draft) dash.editing = false;
    dashDraw();
  } catch (x) {
    if (x.status === 401) return signOut();
    setTimeout(() => { if (dash.on) dashLoad(); }, 5000);
  }
}

// requests go one at a time, so an older save never lands on top of a newer one
function dashPost(id, op, answers) {
  const send = () => api("/api/exits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stoken, id, op, answers }) });
  const run = dash.chain.then(send);
  dash.chain = run.catch(() => {});
  return run;
}
function dashAnswers(t) { return t.qs.map((_, i) => (dash.typed[t.id] || t.draft.answers)[i] || ""); }
function dashSaveSoon() { clearTimeout(dash.saveTimer); dash.saveTimer = setTimeout(dashSaveNow, 700); }
function dashSaveNow() {
  clearTimeout(dash.saveTimer); dash.saveTimer = null;
  for (const id of Object.keys(dash.typed)) {
    const t = dashTicket(id);
    if (!t || !t.draft || dash.sending.has(id)) continue;
    const now = dashAnswers(t);
    if (JSON.stringify(now) === JSON.stringify(t.draft.answers)) continue;
    dashPost(id, "save", now).then((r) => {
      if (!r.ticket.draft) { dashPut(r); dashDraw(); } else t.draft.answers = now;
    }).catch((x) => {
      if (x.status === 401) return signOut();
      if (x.status === 404) return dashLoad();
      showToast("Your work could not be saved. Check your connection.", 4000);
      dash.saveTimer = setTimeout(dashSaveNow, 3000);
    });
  }
}
window.addEventListener("pagehide", () => { // closing or reloading the page: send what is typed
  for (const id of Object.keys(dash.typed)) {
    const t = dashTicket(id);
    if (t && t.draft) fetch("/api/exits", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ stoken, id, op: "save", answers: dashAnswers(t) }) }).catch(() => {});
  }
});

async function dashStart(t, btn) {
  btn.disabled = true;
  try {
    if (!t.draft) dashPut(await dashPost(t.id, "start"));
    dash.sel = t.id; dash.editing = true;
    dashDraw();
    const box = document.querySelector("#dTicket textarea"); if (box) box.focus();
  } catch (x) {
    btn.disabled = false;
    if (x.status === 401) return signOut();
    if (x.status === 404) return dashLoad();
    showToast("Could not start. Check your connection.", 4000);
  }
}
async function dashSubmit(id, timeUp, btn) {
  const t = dashTicket(id);
  if (!t || !t.draft || dash.sending.has(id)) return;
  const answers = dashAnswers(t);
  if (!timeUp && !answers.some((a) => a.trim())) { const box = document.querySelector("#dTicket textarea"); if (box) box.focus(); return; }
  dash.sending.add(id);
  if (btn) { btn.classList.add("flash"); btn.disabled = true; }
  try {
    const r = await dashPost(id, "submit", answers);
    await new Promise((ok) => setTimeout(ok, btn ? 250 : 0)); // the button is seen to turn green
    dashPut(r);
    dash.sending.delete(id);
    dashDraw();
  } catch (x) {
    dash.sending.delete(id);
    if (btn) { btn.classList.remove("flash"); btn.disabled = false; }
    if (x.status === 401) return signOut();
    if (x.status === 404) return dashLoad();
    showToast("Your answer was not sent. Check your connection.", 4000);
    if (timeUp) setTimeout(() => dashSubmit(id, true), 3000);
    else dashSaveSoon();
  }
}

function dashMedia(q) {
  if (q.imageId) return el("div", { class: "dash-media" }, el("img", { src: "/img/" + q.imageId, alt: "" }));
  if (!q.sim) return null;
  return el("div", { class: "dash-media" }, q.sim.startsWith("/video/") ? el("video", { src: q.sim, controls: true, preload: "metadata" })
    : el("iframe", { src: q.sim, title: "Animation", allow: "autoplay; fullscreen" }));
}
function dashCheck() {
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", "M2 13l4-4 4 4 8-9 4 4-12 13z");
  svg.append(path);
  return svg;
}

function dashDraw() {
  const list = document.getElementById("dList"), card = document.getElementById("dTicket");
  list.replaceChildren(...dash.list.map((t) => el("button", { text: dashDate(t), "aria-pressed": String(t.id === dash.sel), onclick: () => {
    dashSaveNow();
    if (dash.sel !== t.id) { dash.sel = t.id; dash.editing = false; }
    else if (dash.editing) dash.editing = false;
    else dash.sel = "";
    dashDraw();
  } })));
  const t = dashTicket(dash.sel);
  card.hidden = !t;
  // the ticket is rebuilt only when it changes, so typing, videos and animations are never interrupted
  const sig = t ? JSON.stringify([t.id, dashDate(t), dash.editing, t.answered, t.qs, t.retakes, !!t.draft, t.draft && t.draft.endsAt, dash.editing ? null : t.draft && t.draft.answers]) : "";
  if (sig === dash.drawn) return;
  dash.drawn = sig;
  if (!t) return card.replaceChildren();
  const head = el("div", { class: "dash-date", text: dashDate(t) });
  if (dash.editing && t.draft) {
    const answers = dashAnswers(t);
    const rows = t.qs.map((q, i) => {
      const box = el("textarea", { maxLength: 5000, "aria-label": "Your answer", value: answers[i], oninput: () => {
        const now = dashAnswers(t); now[i] = box.value; dash.typed[t.id] = now; dashSaveSoon();
      } });
      const go = i === t.qs.length - 1 ? el("button", { class: "dash-submit", "aria-label": "Submit", onclick: (e) => dashSubmit(t.id, false, e.currentTarget) }, dashCheck()) : null;
      return el("div", { class: "dash-q" }, el("div", { class: "dash-prompt" }, formatText(q.prompt)), dashMedia(q), el("div", { class: "dash-row" }, box, go));
    });
    card.replaceChildren(head, ...(t.draft.endsAt ? [el("div", { class: "dash-clock", id: "dClock", text: clockText(dashLeft(t)) })] : []), ...rows);
    return;
  }
  const qs = t.qs.map((q, i) => el("div", { class: "dash-q" },
    el("div", { class: "dash-prompt" }, formatText(q.prompt)), dashMedia(q),
    q.text.trim() ? [el("div", { class: "dash-label", text: "Your answer" }), el("div", { class: "dash-ans", text: q.text })] : null,
    q.fb ? el("div", { class: "dash-fb", text: "Feedback from your teacher: " + (q.fb.thumb ? "👍 " : "") + q.fb.text }) : null,
    ...t.retakes.flatMap((r, k) => !r.answers[i].trim() ? [] : [el("div", { class: "dash-label", text: "Retake " + (k + 1) }), el("div", { class: "dash-ans", text: r.answers[i] })])));
  const label = t.draft ? (t.draft.endsAt ? "Continue (" + clockText(dashLeft(t)) + " left)" : "Continue") : t.answered ? "Retake" : "Answer (5 minutes)";
  card.replaceChildren(head, ...qs, el("button", { class: "dash-go", id: "dGo", text: label, onclick: (e) => dashStart(dashTicket(t.id), e.currentTarget) }));
}

// the 5-minute clock: when it runs out, what is typed is sent
setInterval(() => {
  for (const t of dash.list) {
    if (!t.draft || !t.draft.endsAt) continue;
    const left = dashLeft(t);
    if (t.id === dash.sel) {
      const clock = document.getElementById("dClock"), go = document.getElementById("dGo");
      if (clock) clock.textContent = clockText(left);
      if (go && !dash.editing) go.textContent = "Continue (" + clockText(left) + " left)";
    }
    if (left <= 0) dashSubmit(t.id, true);
  }
}, 250);
document.addEventListener("visibilitychange", () => { if (!document.hidden && dash.on) dashLoad(); });
