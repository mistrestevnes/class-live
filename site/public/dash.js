// Class Live — the student dashboard: past exit tickets, quizzes and the waiting-room trivia.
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
  if (on && !was) { dashLoad(); quizLoad(); }
  if (!on && was) { dashSaveNow(); quizSaveNow(); }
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
document.addEventListener("visibilitychange", () => { if (!document.hidden && dash.on) { dashLoad(); quizLoad(); } });

// ---------------------------------------------------------------- quizzes
// The teacher assigns them to a block or to students. Students see the questions only once they start, and afterwards only "Submitted".
const qz = { list: [], sel: "", typed: {}, skew: 0, chain: Promise.resolve(), saveTimer: null, sending: false, drawn: "", pos: {}, lock: {} };
// One question at a time, in the attempt's own random order (draft.order). Before Submit, a student can go back to any
// question (answered or not). qz.pos = the position shown.
const qzLocked = () => new Set(); // nothing is locked: before Submit, any question can be gone back to
function qzAnswered(x, a) {
  a = String(a || "");
  if (x.type === "num") return qzMissing(x, a).length === 0;
  return a.trim() !== "";
}
// what a typed number answer still lacks: "number", "direction" (a light check; the site reads the answer properly when it is marked)
function qzMissing(x, a) {
  const bar = String(a || "").lastIndexOf("|"), raw = bar >= 0 ? a.slice(0, bar) : String(a || ""), picked = bar >= 0 ? a.slice(bar + 1) : "";
  let t = " " + raw.toLowerCase() + " ";
  const out = [];
  let dirTyped = false;
  for (const d of x.dirs || []) { const re = new RegExp("(^|[^a-z])" + d.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(wards?)?(?![a-z])", "g"); if (re.test(t)) { dirTyped = true; t = t.replace(re, " "); } }
  const numWord = /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b/;
  const m = t.match(/[+-]?(\d[\d,]*\.?\d*|\.\d+)/) || t.match(numWord);
  if (!m) out.push("number"); else t = t.replace(m[0], " ");
  if (x.dirs && !picked && !dirTyped) out.push("direction");
  return out;
}
const qzQuiz = (id) => qz.list.find((q) => q.id === id);
const qzLeft = (q) => Math.max(0, Math.ceil((q.draft.endsAt - (Date.now() + qz.skew)) / 1000));
function qzPut(r) {
  qz.skew = r.now - Date.now();
  const i = qz.list.findIndex((q) => q.id === r.quiz.id);
  if (i >= 0) qz.list[i] = r.quiz;
  if (!r.quiz.draft) { delete qz.typed[r.quiz.id]; delete qz.pos[r.quiz.id]; delete qz.lock[r.quiz.id]; }
}
async function quizLoad() {
  if (!stoken) return;
  const asked = stoken;
  try {
    const r = await api("/api/myquizzes?stoken=" + encodeURIComponent(stoken));
    if (stoken !== asked) return;
    qz.skew = r.now - Date.now();
    qz.list = r.quizzes;
    for (const id of Object.keys(qz.typed)) { const q = qzQuiz(id); if (!q || !q.draft) delete qz.typed[id]; }
    if (!qzQuiz(qz.sel)) qz.sel = "";
    quizDraw();
  } catch (x) {
    if (x.status === 401) return signOut();
    setTimeout(() => { if (dash.on) quizLoad(); }, 5000);
  }
}
function qzPost(id, op, answers, locked) {
  const send = () => api("/api/myquizzes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stoken, id, op, answers, locked }) });
  const run = qz.chain.then(send);
  qz.chain = run.catch(() => {});
  return run;
}
const qzAnswers = (q) => q.draft.qs.map((_, i) => (qz.typed[q.id] || q.draft.answers)[i] || "");
function qzType(q, i, v) { const now = qzAnswers(q); now[i] = v; qz.typed[q.id] = now; clearTimeout(qz.saveTimer); qz.saveTimer = setTimeout(quizSaveNow, 700); }
function quizSaveNow() {
  clearTimeout(qz.saveTimer); qz.saveTimer = null;
  for (const id of Object.keys(qz.typed)) {
    const q = qzQuiz(id);
    if (!q || !q.draft || qz.sending) continue;
    const now = qzAnswers(q), locked = [...qzLocked(q)];
    if (JSON.stringify(now) === JSON.stringify(q.draft.answers) && locked.length === (q.draft.locked || []).length) continue;
    qzPost(id, "save", now, locked).then((r) => {
      if (!r.quiz.draft) { qzPut(r); quizDraw(); } else { q.draft.answers = now; q.draft.locked = r.quiz.draft.locked; }
    }).catch((x) => {
      if (x.status === 401) return signOut();
      if (x.status === 404) return quizLoad();
      showToast("Your work could not be saved. Check your connection.", 4000);
      qz.saveTimer = setTimeout(quizSaveNow, 3000);
    });
  }
}
window.addEventListener("pagehide", () => {
  for (const id of Object.keys(qz.typed)) {
    const q = qzQuiz(id);
    if (q && q.draft) fetch("/api/myquizzes", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ stoken, id, op: "save", answers: qzAnswers(q), locked: [...qzLocked(q)] }) }).catch(() => {});
  }
});
async function quizStart(q, btn) {
  btn.disabled = true;
  try {
    if (!q.draft) qzPut(await qzPost(q.id, "start"));
    quizDraw();
  } catch (x) {
    btn.disabled = false;
    if (x.status === 401) return signOut();
    if (x.status === 404) return quizLoad();
    showToast(x.status === 400 ? x.message : "Could not start. Check your connection.", 4000);
  }
}
async function quizSubmit(id, timeUp, btn) {
  const q = qzQuiz(id);
  if (!q || !q.draft || qz.sending) return;
  qz.sending = true;
  if (btn) { btn.classList.add("flash"); btn.disabled = true; }
  try {
    const r = await qzPost(id, "submit", qzAnswers(q), [...qzLocked(q)]);
    await new Promise((ok) => setTimeout(ok, btn ? 250 : 0)); // the button is seen to turn green
    qzPut(r);
    qz.sending = false;
    quizDraw();
  } catch (x) {
    qz.sending = false;
    if (btn) { btn.classList.remove("flash"); btn.disabled = false; }
    if (x.status === 401) return signOut();
    if (x.status === 404) return quizLoad();
    showToast("Your quiz was not sent. Check your connection.", 4000);
    if (timeUp) setTimeout(() => quizSubmit(id, true), 3000);
  }
}
function qzOpen(id) {
  quizSaveNow();
  qz.sel = qz.sel === id ? "" : id;
  quizDraw();
}
function quizDraw() {
  const list = document.getElementById("qList"), card = document.getElementById("dQuiz");
  list.replaceChildren(...qz.list.map((q) => el("button", { text: q.title, "aria-pressed": String(q.id === qz.sel), onclick: () => qzOpen(q.id) })));
  const q = qzQuiz(qz.sel), taking = !!(q && q.draft);
  document.getElementById("dash").classList.toggle("dash-quizzing", taking);
  card.hidden = !q;
  // rebuilt only when it changes, so typing is never interrupted
  const sig = q ? JSON.stringify([q.id, q.title, q.intro, q.used, q.attempts, q.minutes, !!q.draft, q.started, q.closed, q.draft && q.draft.endsAt, q.draft && q.draft.qs, q.review, q.score, q.draft && q.draft.order, q.draft && qz.pos[q.id], q.draft && [...qzLocked(q)]]) : "";
  if (sig === qz.drawn) return;
  qz.drawn = sig;
  if (!q) return card.replaceChildren();
  const head = el("div", { class: "dash-date", text: q.title });
  const intro = q.intro ? el("div", { class: "qz-intro" }, formatText(q.intro)) : null;
  if (!taking) {
    const left = q.attempts - q.used;
    const facts = el("div", { class: "qz-facts" },
      q.minutes ? el("div", { text: "Time limit: " + q.minutes + " minute" + (q.minutes === 1 ? "" : "s") }) : null,
      el("div", { text: "Attempts: " + q.attempts + (q.used ? " (" + q.used + " used)" : "") }));
    // after handing in: each question with the student's own answer and the correct answer
    // the score sits above the answers (written questions are not in it: the teacher grades those)
    const score = q.score && q.score.of ? el("div", { class: "qz-score", role: "status", text: "Your score: " + q.score.pts + " of " + q.score.of }) : null;
    const review = q.review ? el("div", { class: "qz-review" }, score, ...q.review.map((r, i) => el("div", { class: "dash-q qz-q" },
      el("div", { class: "dash-prompt qz-prompt" }, el("span", { class: "qz-n", text: (i + 1) + "." }), el("div", {}, formatText(r.prompt))),
      r.imageId ? el("div", { class: "dash-media" }, el("img", { src: "/img/" + r.imageId, alt: "" })) : null,
      r.fbdKey ? el("div", { class: "qz-ans qz-fbd" }, el("span", { class: "dash-label", text: "Your answer" }), r.fbdYours && r.fbdYours.arrows.length ? FBD.make({ mode: "view", diagram: r.fbdYours }) : el("span", { text: "(no answer)" })) : null,
      r.fbdKey ? el("div", { class: "qz-ans qz-fbd" }, el("span", { class: "dash-label", text: "Correct answer" }), FBD.make({ mode: "view", diagram: r.fbdKey })) : null,
      r.fbdKey ? null : el("div", { class: "qz-ans" }, el("span", { class: "dash-label", text: "Your answer" }), el("span", { text: r.yours || "(no answer)" })),
      r.correct && !r.fbdKey ? el("div", { class: "qz-ans" }, el("span", { class: "dash-label", text: "Correct answer" }), el("span", { text: r.correct })) : null,
      r.waiting ? el("div", { class: "qz-wait", text: "Waiting for your teacher to grade" }) : null))) : null;
    card.replaceChildren(...[head, q.used ? el("div", { class: "qz-done", text: "Submitted" }) : null, intro, facts,
      // the teacher starts a quiz for the whole class; until then students wait (this page checks every few seconds)
      left > 0 && q.started && !q.closed ? el("button", { class: "dash-go", id: "qGo", text: q.used ? "Start again" : "Start", onclick: (e) => quizStart(qzQuiz(q.id), e.currentTarget) }) : null,
      left > 0 && !(q.started && !q.closed) ? el("div", { class: "qz-facts", role: "status", text: q.closed ? "Time is up for this quiz." : "Waiting for your teacher to start the quiz." }) : null, review].filter(Boolean));
    return;
  }
  const answers = qzAnswers(q), order = q.draft.order, locked = qzLocked(q);
  const open = order.map((_, p) => p).filter((p) => !locked.has(order[p]));
  let pos = qz.pos[q.id];
  if (pos === undefined || locked.has(order[pos])) pos = qz.pos[q.id] = open.length ? open[0] : 0;
  const i = order[pos], x = q.draft.qs[i];
  const warn = el("div", { class: "qz-warn", role: "status" });
  // leaving a typed-number question that lacks a number, unit or direction: a gentle note first; pressing again goes on
  const leave = (p, then) => {
    const miss = x.type === "num" ? qzMissing(x, qzAnswers(qzQuiz(q.id))[i]) : [];
    const k = q.id + ":" + i;
    if (miss.length && qz.warned !== k) { qz.warned = k; warn.textContent = "You haven't entered " + miss.map((m) => "a " + m).join(" or ") .replace(/ or ([^o]*)$/, miss.length > 2 ? ", or $1" : " or $1") + ". Press again to continue anyway."; return; }
    qz.warned = "";
    then ? then() : goTo(p);
  };
  const goTo = (p) => {
    const qq = qzQuiz(q.id);
    qz.pos[q.id] = p;
    quizSaveNow();
    quizDraw();
  };
  const next = pos < order.length - 1 ? pos + 1 : undefined;
  let ans;
  if (x.type === "mc" && x.multi) {
    // "Choose all that apply": checkboxes; the answer is the ticked choice numbers, like "0,2"
    const picked = new Set(String(answers[i] || "").split(",").filter((v) => v !== ""));
    const keep = () => qzType(qzQuiz(q.id), i, [...ans.querySelectorAll("input:checked")].map((b) => b.value).join(","));
    ans = el("div", {}, el("div", { class: "qz-all", text: "Choose all that apply" }), el("div", { class: "qz-choices", role: "group", "aria-label": "Choose all that apply" }, ...x.choices.map((c, k) => el("label", { class: "qz-choice" },
      el("input", { type: "checkbox", value: String(k), checked: picked.has(String(k)), onchange: () => keep() }),
      el("span", { class: "qz-letter", text: LETTERS[k] + "." }), el("span", { text: c })))));
  } else if (x.type === "fbd") {
    // a free body diagram (fbd.js): squares and force arrows; the answer is the drawing as JSON text
    ans = FBD.make({ mode: "student", starter: x.fbd, answer: answers[i], onChange: (t) => qzType(qzQuiz(q.id), i, t) });
  } else if (x.type === "blank") {
    // fill in the blank: one underline box; the answer is the typed text
    ans = el("div", { class: "qz-numrow" }, el("input", { type: "text", autocomplete: "off", spellcheck: false, maxLength: 80, class: "qz-num qz-blank", "aria-label": "Fill in the blank", value: answers[i],
      oninput: (e) => qzType(qzQuiz(q.id), i, e.target.value) }));
  } else if (x.type === "mc") {
    ans = el("div", { class: "qz-choices", role: "radiogroup" }, ...x.choices.map((c, k) => el("label", { class: "qz-choice" },
      el("input", { type: "radio", name: "qz" + i, value: String(k), checked: answers[i] === String(k), onchange: () => qzType(qzQuiz(q.id), i, String(k)) }),
      el("span", { class: "qz-letter", text: LETTERS[k] + "." }), el("span", { text: c }))));
  } else if (x.type === "num") {
    // the answer is kept as "<what was typed>|<direction picked>"; the site reads the typed text (number, unit, a direction word) when it is marked
    const parts = (() => { const k = answers[i].lastIndexOf("|"); return k >= 0 ? [answers[i].slice(0, k), answers[i].slice(k + 1)] : [answers[i], ""]; })(), cur = () => box.value.replace(/\|/g, "") + (x.dirs ? "|" + ((dirs && (dirs.querySelector("input:checked") || {}).value) || "") : "");
    const box = el("input", { type: "text", autocomplete: "off", spellcheck: false, maxLength: 60, class: "qz-num", "aria-label": "Your answer", value: parts[0],
      oninput: () => qzType(qzQuiz(q.id), i, cur()) });
    const dirs = x.dirs ? el("span", { class: "qz-dirs", role: "radiogroup", "aria-label": "Direction" }, ...x.dirs.map((d) => el("label", { class: "qz-choice" },
      el("input", { type: "radio", name: "qzd" + i, value: d, checked: parts[1] === d, onchange: () => qzType(qzQuiz(q.id), i, cur()) }), el("span", { text: d })))) : null;
    ans = el("div", { class: "qz-numrow" }, box, x.unit ? el("span", { class: "qz-unit", text: x.unit }) : null, dirs);
  } else {
    // a character-limited question (x.limit): the box stops at the limit and a counter under it shows how many are used
    const max = x.limit || 5000;
    const count = x.limit ? el("div", { class: "qz-count", "aria-live": "polite" }) : null;
    const tally = () => { if (!count) return; const n = box.value.length; count.textContent = n + " / " + max + " characters"; count.classList.toggle("full", n >= max); };
    const box = el("textarea", { maxLength: max, class: "qz-text", "aria-label": "Your answer", value: answers[i], oninput: () => { tally(); qzType(qzQuiz(q.id), i, box.value); } });
    tally();
    ans = count ? el("div", {}, box, count) : box;
  }
  const ptext = formatText(x.prompt);
  if (x.type === "blank" && blankInline(ptext, ans.firstChild)) ans = null; // the box sits in the sentence
  const row = el("div", { class: "dash-q qz-q" }, el("div", { class: "dash-prompt qz-prompt" }, el("span", { class: "qz-n", text: (pos + 1) + "." }), el("div", {}, ptext)),
    x.imageId ? el("div", { class: "dash-media" }, el("img", { src: "/img/" + x.imageId, alt: "" })) : null, ans, warn);
  // the question numbers: any of them can be gone to
  const strip = el("div", { class: "qz-strip", "aria-label": "Questions" }, ...order.map((qi, p) => el("button", {
    class: "qz-pn" + (p === pos ? " cur" : "") + (locked.has(qi) ? " done" : ""), text: String(p + 1), disabled: p === pos || locked.has(qi),
    "aria-current": p === pos ? "step" : undefined, onclick: () => leave(p) })));
  const go = pos === order.length - 1 || next === undefined ? el("button", { class: "dash-submit", "aria-label": "Submit", onclick: (e) => { const b = e.currentTarget; leave(0, () => quizSubmit(q.id, false, b)); } }, dashCheck()) : null;
  card.replaceChildren(el("div", { class: "qz-top" }, head, q.draft.endsAt ? el("div", { class: "dash-clock", id: "qClock", text: clockText(qzLeft(q)) }) : null,
    el("span", { class: "cl-grow" }), el("button", { class: "qz-back", text: "Back", onclick: () => qzOpen(q.id) })), ...[intro].filter(Boolean), strip, row,
    el("div", { class: "qz-end" }, next !== undefined ? el("button", { class: "qz-next", text: "Next", onclick: () => leave(next) }) : null, go));
}
// while a quiz is waiting for the teacher's Start (and nothing is being taken), look again every few seconds
setInterval(() => {
  if (!dash.on || document.hidden || qz.sending) return;
  if (qz.list.some((q) => q.draft)) return;
  if (qz.list.some((q) => !q.started && q.attempts - q.used > 0)) quizLoad();
}, 3000);
// the time limit: when it runs out, what is typed is handed in
setInterval(() => {
  for (const q of qz.list) {
    if (!q.draft || !q.draft.endsAt) continue;
    const left = qzLeft(q);
    if (q.id === qz.sel) { const c = document.getElementById("qClock"); if (c) c.textContent = clockText(left); }
    if (left <= 0) quizSubmit(q.id, true);
  }
}, 250);
// a fill in the blank question shows its box inside the sentence, where the teacher put the blank (____)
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
