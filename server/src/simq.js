// The questions a teacher writes in the Sim editor run inside the sim's own page, so they never use the student sidebar.
// This script is added to /sim/<id> when the sim's active setup has questions. It reads nothing from the sim: it only draws a
// small panel at the bottom right, saves answers on the server under the student's login, and sends the sim the unlock
// command the teacher chose, as { classliveCommand: "unlock-earth" }.
// It stays quiet unless the page around the sim says which lesson it is in (the mode message carries lessonId) and the teacher
// chose that lesson. Test mode (the editor's "Try the questions", or a teacher without a student login) saves nothing.
// Written as plain text (no backticks and no dollar-brace inside) so it can sit in a template string.
export const SIMQ_JS = String.raw`/* Class Live sim questions */
(function () {
  var SIM = window.__clSimQ && window.__clSimQ.sim, TEST = !!(window.__clSimQ && window.__clSimQ.test);
  var OWN = !!(window.__clSimQ && window.__clSimQ.own); // the sim draws its own question card (it says so with "questions": {"version": 1}); then no panel is drawn here
  if (!SIM) return;
  var stoken = ""; try { stoken = localStorage.getItem("cl_stoken") || ""; } catch (e) {}
  var lesson = "", questions = [], answers = {}, events = {}, started = false, panel = null, open = null, saving = false, curOwn = null;
  function el(tag, css, text) { var n = document.createElement(tag); if (css) n.style.cssText = css; if (text) n.textContent = text; return n; }
  function post(body) {
    body.sim = SIM; body.lesson = lesson; body.stoken = stoken;
    return fetch("/api/simq", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(function (r) { return r.json(); });
  }
  function sendCommand(c) { if (c) { try { window.postMessage({ classliveCommand: c }, "*"); } catch (e) {} } }
  function resendUnlocks() { for (var i = 0; i < questions.length; i++) if (answers[questions[i].id]) sendCommand(questions[i].unlock); }
  function eligible(i) { // may question i be on screen now? (the first one right away, or when the teacher chose after the previous one or an event)
    var q = questions[i], w = q.when || {};
    if (answers[q.id]) return false;
    if (w.type === "event") return !!events[w.event];
    if (w.type === "after") return i === 0 || !!answers[questions[i - 1].id];
    return true;
  }
  function next() { for (var i = 0; i < questions.length; i++) if (eligible(i)) return questions[i]; return null; }
  // messages to the sim go through the page around it, so the sim sees them come from its parent, as the format says
  function relay(m) { try { parent.postMessage({ classlive: "relayToSim", msg: m }, "*"); } catch (e) {} }
  function saveAnswer(q, a, ok, fail) { // a is the text, or the choice number
    if (saving) return;
    saving = true;
    var done = function () { saving = false; answers[q.id] = { a: a }; sendCommand(q.unlock); ok(); };
    if (TEST) return done();
    post({ kind: "answer", qid: q.id, a: a }).then(function (r) {
      if (r && (r.ok || r.already)) done(); else { saving = false; fail((r && r.error) || "That did not save. Try again."); }
    }).catch(function () { saving = false; fail("That did not save. Try again."); });
  }
  function drawOwn() { // ask the sim to show its own card for the next question
    var q = next();
    if (!q || curOwn === q.id) return;
    curOwn = q.id;
    relay({ classlive: "question", qid: q.id, kind: q.kind === "choice" ? "choice" : "text", text: q.text, choices: q.kind === "choice" ? q.choices : undefined, maxLength: 2000 });
  }
  function ownAnswer(d) { // { sim, qid, kind, value } from the sim's card: the letter for a choice, the typed text for text
    var q = null;
    for (var i = 0; i < questions.length; i++) if (questions[i].id === (d && d.qid)) q = questions[i];
    if (!q || answers[q.id] || curOwn !== q.id) return;
    var v = d.value, a;
    if (q.kind === "choice") { a = String(v || "").toUpperCase().charCodeAt(0) - 65; if (!(a >= 0 && a < q.choices.length)) return; }
    else { a = String(v === undefined || v === null ? "" : v).trim().slice(0, 2000); if (!a) return; }
    saveAnswer(q, a, function () {
      relay({ classlive: "answer-result", qid: q.id, correct: null, retry: false }); // nothing is graded: the card just closes
      curOwn = null; setTimeout(draw, 300);
    }, function (msg) { relay({ classlive: "answer-result", qid: q.id, correct: null, retry: true, note: msg }); });
  }
  function draw() {
    if (OWN) return drawOwn();
    var q = next();
    if (!q) { if (panel) { panel.remove(); panel = null; open = null; } return; }
    if (open === q.id && panel) return;
    open = q.id;
    if (panel) panel.remove();
    panel = el("div", "position:fixed;right:12px;bottom:" + (TEST ? "110px" : "12px") + ";z-index:2147483000;width:min(440px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;background:#fff;color:#111;border:2px solid #0b6b4f;border-radius:8px;padding:12px;font:18px/1.35 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3)");
    if (TEST) panel.append(el("div", "font-size:16px;color:#555;margin-bottom:6px", "Test only: answers are not saved."));
    panel.append(el("div", "white-space:pre-wrap;margin-bottom:10px;font-weight:600", q.text));
    var get;
    if (q.kind === "choice") {
      var chosen = -1, btn;
      (q.choices || []).forEach(function (c, i) {
        var lab = el("label", "display:flex;gap:8px;align-items:flex-start;margin:6px 0;cursor:pointer");
        var r = el("input"); r.type = "radio"; r.name = "clq"; r.style.cssText = "margin-top:6px;width:18px;height:18px";
        r.onchange = function () { chosen = i; btn.disabled = false; };
        lab.append(r, el("span", "", String.fromCharCode(65 + i) + ". " + c));
        panel.append(lab);
      });
      get = function () { return chosen; };
    } else {
      var ta = el("textarea", "width:100%;box-sizing:border-box;min-height:90px;font:18px/1.3 system-ui,sans-serif;padding:6px");
      ta.maxLength = 2000;
      ta.addEventListener("paste", function (e) { e.preventDefault(); });
      ta.oninput = function () { btn.disabled = !ta.value.trim(); };
      panel.append(ta);
      get = function () { return ta.value.trim(); };
    }
    var msg = el("div", "color:#a00;font-size:16px;min-height:20px");
    btn = el("button", "margin-top:8px;font:600 18px system-ui,sans-serif;padding:6px 18px;background:#0b6b4f;color:#fff;border:0;border-radius:6px;cursor:pointer", "Submit");
    btn.disabled = true;
    btn.onclick = function () {
      var a = get();
      if (saving || a === "" || a === -1) return;
      btn.disabled = true; msg.textContent = "";
      saveAnswer(q, a, function () { open = null; draw(); }, function (m) { btn.disabled = false; msg.textContent = m; });
    };
    panel.append(msg, btn);
    document.body.append(panel);
  }
  function begin(qs, ans, ev) {
    questions = qs || []; answers = ans || {}; events = ev || {}; started = true; open = null; curOwn = null;
    if (panel) { panel.remove(); panel = null; }
    draw(); resendUnlocks(); setTimeout(resendUnlocks, 1500); setTimeout(resendUnlocks, 4000);
  }
  function load() { // the page told us the lesson: ask the server whether the teacher chose it
    fetch("/api/simq?sim=" + encodeURIComponent(SIM) + "&lesson=" + encodeURIComponent(lesson) + "&stoken=" + encodeURIComponent(stoken))
      .then(function (r) { return r.json(); }).then(function (r) {
        if (!r || !r.questions || !r.questions.length) return;
        if (!stoken || r.signedIn === false) TEST = true;
        begin(r.questions, r.answers, r.events);
      }).catch(function () {});
  }
  window.addEventListener("message", function (e) {
    var d = e.data || {};
    if (d.classlive === "mode" && d.lessonId && !lesson && !TEST) { lesson = String(d.lessonId); load(); }
    else if (d.classlive === "event" && d.name === "sim-answer") { if (OWN && started) ownAnswer(d.data); }
    else if (d.classlive === "event" && typeof d.name === "string") { // the page tells us the sim reported an event
      var n = d.name.slice(0, 40);
      if (!events[n]) { events[n] = Date.now(); if (!TEST && lesson && stoken) post({ kind: "event", name: n }).catch(function () {}); if (started) draw(); }
    }
    else if (d.classlive === "simQuestionsTest" && TEST) { // the Sim editor: try the questions as they stand, nothing saved
      begin(Array.isArray(d.questions) ? d.questions : [], {}, {});
    }
  });
  if (!TEST) {
    var ask = function () { try { parent.postMessage({ classlive: "getState" }, "*"); } catch (e) {} };
    ask(); setTimeout(function () { if (!lesson) ask(); }, 1200); setTimeout(function () { if (!lesson) ask(); }, 4000);
  }
})();
`;
