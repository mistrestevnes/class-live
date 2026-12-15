// Class Live — server.
// One Durable Object ("main") holds everything: the teacher passcode,
// saved lessons, uploaded images, and the live class session.
// Students and the teacher connect by WebSocket when the network allows it,
// and fall back to ordinary requests every couple of seconds when it doesn't.

import { DurableObject } from "cloudflare:workers";
import { FREEZE_JS } from "./freeze.js";
import { SIMQ_JS } from "./simq.js";

// Class Live roundRect: draws rounded rectangles on browsers that lack ctx.roundRect
const ROUNDRECT_JS = `/* Class Live roundRect */(function () {
  for (const P of [window.CanvasRenderingContext2D, window.Path2D, window.OffscreenCanvasRenderingContext2D]) {
    if (!P || P.prototype.roundRect) continue;
    P.prototype.roundRect = function (x, y, w, h, r) {
      r = Array.isArray(r) ? r[0] : r; r = (r && typeof r === "object") ? (r.x || 0) : r;
      r = Math.max(0, Math.min(+r || 0, Math.abs(w) / 2, Math.abs(h) / 2));
      this.moveTo(x + r, y); this.lineTo(x + w - r, y); this.arcTo(x + w, y, x + w, y + r, r);
      this.lineTo(x + w, y + h - r); this.arcTo(x + w, y + h, x + w - r, y + h, r);
      this.lineTo(x + r, y + h); this.arcTo(x, y + h, x, y + h - r, r);
      this.lineTo(x, y + r); this.arcTo(x, y, x + r, y, r); this.closePath();
    };
  }
})();`;

const snapKey = (k) => String(k || "_").replace(/[^a-z0-9_-]/gi, "_").slice(0, 42) || "_";


// ---- The feed students open when no class is live (/beta): topics > entries.
// An entry is an item (a sim, a video, a downloadable document or a link) or a text header. Items after a header are shown indented under it.
const FEED_TYPES = ["sim", "video", "lesson", "practice", "exit", "doc", "header"];
const FEED_ID = /^[a-z0-9]{1,16}$/;
// Older feeds are converted on the way in: sections are dropped (their topics kept) and each subtopic becomes a header followed by its items.
const flatFeed = (tree) => (Array.isArray(tree) ? tree : []).flatMap((n) => (n && Array.isArray(n.topics) ? n.topics : [n])).map((t) => {
  if (!t || typeof t !== "object") return t;
  const items = Array.isArray(t.items) ? t.items.slice() : [];
  if (!Array.isArray(t.subs)) return { ...t, items };
  t.subs.forEach((u) => {
    if (!u || typeof u !== "object") return;
    const hide = u.visible === false;
    items.push({ id: u.id, type: "header", title: u.name, visible: !hide });
    (Array.isArray(u.items) ? u.items : []).forEach((i) => items.push(hide ? { ...i, visible: false } : i));
  });
  const { subs, ...rest } = t;
  return { ...rest, items };
});
const DOC_TYPES = { pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv", txt: "text/plain", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
const MAX_DOC_BYTES = 25_000_000;
// a number of steps showing: a whole number, 0 to 999 (999 means all)
const stepNum = (v) => Math.max(0, Math.min(999, Math.floor(Number(v)) || 0));

function cleanFeed(raw) {
  let count = 0;
  const bad = () => { throw new Error("The feed is too big or malformed."); };
  const clean = (v, n) => String(v || "").replace(/\s+/g, " ").trim().slice(0, n);
  return flatFeed(raw && raw.tree).map((t0) => {
    if (!t0 || typeof t0 !== "object" || !FEED_ID.test(String(t0.id || "")) || ++count > 1500) bad();
    const top = { id: String(t0.id), name: clean(t0.name, 80), visible: t0.visible !== false, items: [] };
    if (!top.name) bad();
    top.items = (Array.isArray(t0.items) ? t0.items : []).map((i0) => {
      if (!i0 || typeof i0 !== "object" || !FEED_ID.test(String(i0.id || "")) || !FEED_TYPES.includes(i0.type) || ++count > 1500) bad();
      const title = clean(i0.title, 120);
      if (!title) bad();
      const it = { id: String(i0.id), type: i0.type, title, visible: i0.visible !== false };
      if (i0.type === "header") return it;
      it.detail = clean(i0.detail, 80);
      if (i0.ref && /^[a-z0-9]{4,24}$/.test(String(i0.ref))) it.ref = String(i0.ref);
      if (i0.type === "doc" && i0.url) {
        const u = String(i0.url).trim().slice(0, 600);
        if (/^https:\/\/[^\s"'<>]+$/i.test(u)) it.url = u;
      }
      return it;
    });
    return top;
  });
}
// What students are allowed to see: nothing marked hidden, at any level.
function feedForStudents(tree) {
  const vis = (n) => n.visible !== false;
  return flatFeed(tree).filter(vis).map((t0) => ({ ...t0, items: t0.items.filter(vis) }));
}
// A document from the R2 bucket, always sent as a download.
async function serveDoc(request, env, rawId) {
  const id = rawId.replace(/\.[a-z0-9]+$/i, "");
  if (!env.VIDEOS || !/^[a-z0-9]{6,24}$/.test(id)) return new Response("not found", { status: 404 });
  const obj = request.method === "HEAD" ? await env.VIDEOS.head("d/" + id) : await env.VIDEOS.get("d/" + id);
  if (!obj) return new Response("not found", { status: 404 });
  const name = ((obj.customMetadata && obj.customMetadata.name) || "document").replace(/[\r\n"]/g, "");
  return new Response(request.method === "HEAD" ? null : obj.body, { headers: {
    "content-type": (obj.httpMetadata && obj.httpMetadata.contentType) || "application/octet-stream",
    "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(name),
    "x-content-type-options": "nosniff",
    "cache-control": "private, max-age=300",
    "content-length": String(obj.size),
  } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    if (p.startsWith("/api/") || p === "/ws" || p.startsWith("/img/") || p.startsWith("/sim/")) {
      const stub = env.ROOM.get(env.ROOM.idFromName("main"));
      return stub.fetch(request);
    }
    if (p.startsWith("/video/") && ["GET", "HEAD"].includes(request.method)) return serveVideo(request, env, p.slice(7));
    if (p.startsWith("/doc/") && ["GET", "HEAD"].includes(request.method)) return serveDoc(request, env, p.slice(5));
    return new Response("Class Live server. Students use classlive.scienceworks.xyz.", { status: 404 });
  },
};

// A video from the R2 bucket. Range requests are answered so the player can skip around and start quickly.
async function serveVideo(request, env, rawId) {
  const id = rawId.replace(/\.[a-z0-9]+$/, "");
  if (!env.VIDEOS || !/^[a-z0-9]{6,24}$/.test(id)) return new Response("not found", { status: 404 });
  const range = request.headers.get("range");
  const obj = request.method === "HEAD" ? await env.VIDEOS.head("v/" + id) : await env.VIDEOS.get("v/" + id, range ? { range: request.headers } : undefined);
  if (!obj) return new Response("not found", { status: 404 });
  const size = obj.size;
  const headers = new Headers({
    "content-type": (obj.httpMetadata && obj.httpMetadata.contentType) || "video/mp4",
    "accept-ranges": "bytes",
    "cache-control": "public, max-age=86400",
    etag: obj.httpEtag,
  });
  const r = obj.range;
  if (range && r && "offset" in r) {
    const start = r.offset ?? 0, len = r.length ?? size - start;
    headers.set("content-range", "bytes " + start + "-" + (start + len - 1) + "/" + size);
    headers.set("content-length", String(len));
    return new Response(request.method === "HEAD" ? null : obj.body, { status: 206, headers });
  }
  headers.set("content-length", String(size));
  return new Response(request.method === "HEAD" ? null : obj.body, { headers });
}

const POLL_PRESENT_MS = 12000; // a polling student counts as connected for this long after each check
const MAX_IMAGE_BYTES = 1_800_000;
const QUIZ_REPO = "mistrestevnes/class-live-quizzes"; // private; Joseph's quiz files
const QUIZ_LETTERS = "ABCDEFGHIJ";
// A student's answer, and the key, as plain text (multiple choice: letter and choice; typed number: number, unit, direction).
// The key (correct) is "" for written questions, which have none.

// ---- reading a typed number answer: "5 m/s right", "five meters", "5", plus a picked direction ("<typed>|<picked>")
const QUIZ_WORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
function quizUnitNorm(u) {
  return String(u || "").toLowerCase().replace(/[²]/g, "2").replace(/\^/g, "").replace(/\bsquared\b/g, "2").replace(/\bmet(er|re)s?\b/g, "m").replace(/\bseconds?\b|\bsecs?\b/g, "s")
    .replace(/\bper\b/g, "/").replace(/\bcentimet(er|re)s?\b/g, "cm").replace(/[\s.·*]/g, "");
}
function quizSplitAnswer(a) { a = String(a == null ? "" : a); const bar = a.lastIndexOf("|"); return bar >= 0 ? [a.slice(0, bar), a.slice(bar + 1).trim()] : [a, ""]; }
// -> { number (or null), unit (text left over), dir (a direction, "" none, null if the typed and picked ones disagree), typedDir, pickedDir }
function quizReadNum(x, a) {
  const [raw, picked] = quizSplitAnswer(a);
  let t = " " + raw.replace(/[−–—]/g, "-").toLowerCase() + " ";
  const dirs = Array.isArray(x.dirs) ? x.dirs : [], found = new Set();
  const esc = (w) => w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const d of dirs) {
    const re = new RegExp("(^|[^a-z])" + esc(d) + "(wards?)?(?![a-z])", "g");
    if (re.test(t)) { found.add(d); t = t.replace(new RegExp("(^|[^a-z])" + esc(d) + "(wards?)?(?![a-z])", "g"), " "); }
  }
  t = t.replace(/\b(to the|towards?|heading|going|direction|in the)\b/g, " ");
  let number = null, m = t.match(/[+-]?(\d[\d,]*\.?\d*|\.\d+)([eE][+-]?\d+)?/);
  if (m) { number = Number(m[0].replace(/,/g, "")); t = t.replace(m[0], " "); if (x.dirs) number = Math.abs(number); }
  else {
    const w = t.match(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)([\s-]+(one|two|three|four|five|six|seven|eight|nine))?\b/);
    if (w) { const p = w[0].split(/[\s-]+/); number = QUIZ_WORDS[p[0]] + (p[1] ? QUIZ_WORDS[p[1]] : 0); t = t.replace(w[0], " "); }
  }
  const typedDir = found.size === 1 ? [...found][0] : "";
  const pickedDir = dirs.includes(picked) ? picked : "";
  let dir = pickedDir || typedDir;
  if (found.size > 1 || (typedDir && pickedDir && typedDir !== pickedDir)) dir = null;
  return { number, unit: t.replace(/\s+/g, " ").trim(), dir, typedDir, pickedDir, raw: raw.trim(), picked: pickedDir };
}
// the typed answer as the teacher sees it, and how the site read it
function quizReadText(x, a) {
  if (x.type !== "num") return "";
  const r = quizReadNum(x, a);
  if (r.number == null) return "";
  return [String(r.number), r.unit, r.dir === null ? "(directions disagree)" : r.dir].filter(Boolean).join(" ");
}
// "Choose all that apply" (x.multi): the key is a list of choice indexes and the student's answer is the picked indexes, like "0,2"
const quizPicks = (a) => [...new Set(String(a == null ? "" : a).split(",").map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number))].sort((p, q) => p - q);
function quizShow(x, a, v) {
  a = String(a == null ? "" : a).trim();
  if (x.type === "fbd") return fbdDescribe(fbdRead(a));
  if (x.type === "mc" && x.multi) return quizPicks(a).filter((k) => x.choices[k] != null).map((k) => QUIZ_LETTERS[k] + ". " + x.choices[k]).join("; ");
  if (x.type === "mc") { const k = Number(a); return a !== "" && Number.isInteger(k) && x.choices[k] != null ? QUIZ_LETTERS[k] + ". " + x.choices[k] : ""; }
  if (x.type === "num") { const [n, d] = quizSplitAnswer(a), t = n.trim(); return [t, t && x.unit && !/[a-z]/i.test(t) ? x.unit : "", d && !t.toLowerCase().includes(d.toLowerCase()) ? d : ""].filter(Boolean).join(" "); }
  return a;
}
function quizKeyText(x) {
  if (x.type === "fbd") return fbdDescribe(x.fbd);
  if (x.type === "mc" && x.multi) return x.answer.map((k) => QUIZ_LETTERS[k] + ". " + x.choices[k]).join("; ");
  if (x.type === "mc") return QUIZ_LETTERS[x.answer] + ". " + x.choices[x.answer];
  if (x.type === "num") return [x.answer, x.unit, x.dir].filter((v) => v !== "" && v != null).join(" ");
  if (x.type === "blank") return x.answers.join(" or ");
  return "";
}
// ---- fill in the blank (type "blank"): x.answers = the accepted answers; a typed answer counts if it matches one, ignoring capitals, extra spaces and end punctuation
const blankNorm = (s) => String(s == null ? "" : s).normalize("NFKC").toLowerCase().replace(/\s+/g, " ").replace(/^[\s.,;:!?"'()]+|[\s.,;:!?"'()]+$/g, "");
function blankMark(x, a) {
  const t = blankNorm(a);
  if (!t) return false;
  const num = (v) => (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(v.replace(/,/g, "")) ? Number(v.replace(/,/g, "")) : null);
  return x.answers.some((k) => { const n = blankNorm(k); return n === t || (num(n) !== null && num(n) === num(t)); });
}
// ---- free body diagram questions (type "fbd"; the drawing itself is in site/public/fbd.js)
// x.fbd = { forces: [...], boxes: [{ id, x, y, given }], arrows: [{ box, side, force, value, given, valueGiven }] } (the whole answer; given = students see it)
// A student's answer is JSON text: { boxes: [{ id, x, y }], arrows: [{ box, side, force, value }] }.
const FBD_FORCES = { W: "Weight", N: "Normal", f: "Friction", Fa: "Applied", T: "Tension", Fair: "Air resistance", Fs: "Spring", Fb: "Buoyant", Fm: "Magnetic" };
const FBD_SIDES = ["top", "right", "bottom", "left"], FBD_WAY = { top: "up", right: "right", bottom: "down", left: "left" };
const fbdIsNum = (v) => /^[+-]?(\d+\.?\d*|\.\d+)$/.test(String(v).trim());
// the teacher's diagram, cleaned; { error } if it can't be used
function fbdClean(d) {
  if (!d || typeof d !== "object") return { error: "it has no free body diagram." };
  const forces = [...new Set((Array.isArray(d.forces) ? d.forces : []).map(String))].filter((k) => FBD_FORCES[k]);
  const boxes = [], ids = new Set();
  for (const b of Array.isArray(d.boxes) ? d.boxes.slice(0, 6) : []) {
    const id = String((b && b.id) || "");
    if (!/^[A-Za-z0-9]{1,8}$/.test(id) || ids.has(id)) continue;
    ids.add(id);
    boxes.push({ id, x: Math.max(0, Math.min(720, Math.round(Number(b.x) || 0))), y: Math.max(0, Math.min(340, Math.round(Number(b.y) || 0))), given: !!b.given });
  }
  const arrows = [], seen = new Set();
  for (const a of Array.isArray(d.arrows) ? d.arrows.slice(0, 24) : []) {
    if (!a || !ids.has(String(a.box)) || !FBD_SIDES.includes(a.side) || !FBD_FORCES[a.force]) continue;
    const k = a.box + ":" + a.side + ":" + a.force;
    if (seen.has(k) || arrows.filter((x) => x.box === String(a.box) && x.side === a.side).length >= 2) continue;
    seen.add(k);
    const value = String(a.value == null ? "" : a.value).trim().slice(0, 12);
    if (value !== "" && !fbdIsNum(value)) return { error: "the size of " + FBD_FORCES[a.force] + " must be a number (or blank)." };
    if (!forces.includes(a.force)) forces.push(a.force);
    arrows.push({ box: String(a.box), side: a.side, force: a.force, value, given: !!a.given, valueGiven: !!(a.given && a.valueGiven && value !== "") });
  }
  if (!boxes.length) return { error: "its free body diagram has no square." };
  if (!arrows.length) return { error: "its free body diagram has no force arrows." };
  if (!arrows.some((a) => !a.given || (a.value !== "" && !a.valueGiven))) return { error: "everything in its free body diagram is shown to students, so there is nothing for them to add." };
  return { forces, boxes, arrows };
}
// a lesson question's starting diagram (no key: everything in it is shown to students; sizes typed by the teacher are shown, blank ones are for students to fill in)
function fbdCleanStart(d) {
  if (!d || typeof d !== "object") return null;
  const forces = [...new Set((Array.isArray(d.forces) ? d.forces : []).map(String))].filter((k) => FBD_FORCES[k]);
  const boxes = [], ids = new Set();
  for (const b of Array.isArray(d.boxes) ? d.boxes.slice(0, 6) : []) {
    const id = String((b && b.id) || "");
    if (!/^[A-Za-z0-9]{1,8}$/.test(id) || ids.has(id)) continue;
    ids.add(id);
    boxes.push({ id, x: Math.max(0, Math.min(720, Math.round(Number(b.x) || 0))), y: Math.max(0, Math.min(340, Math.round(Number(b.y) || 0))), given: true });
  }
  const arrows = [], seen = new Set();
  for (const a of Array.isArray(d.arrows) ? d.arrows.slice(0, 24) : []) {
    if (!a || !ids.has(String(a.box)) || !FBD_SIDES.includes(a.side) || !FBD_FORCES[a.force]) continue;
    const k = a.box + ":" + a.side + ":" + a.force;
    if (seen.has(k) || arrows.filter((x) => x.box === String(a.box) && x.side === a.side).length >= 2) continue;
    seen.add(k);
    const value = fbdIsNum(a.value == null ? "" : a.value) ? String(a.value).trim().slice(0, 12) : "";
    if (!forces.includes(a.force)) forces.push(a.force);
    arrows.push({ box: String(a.box), side: a.side, force: a.force, value, given: true, valueGiven: value !== "" });
  }
  return { ...(d.mass ? { mass: true } : {}), forces, boxes, arrows };
}
// what students see before they start (no key)
const fbdStarter = (d) => ({ ...(d.mass ? { mass: true } : {}), forces: d.forces, boxes: d.boxes.filter((b) => b.given).map((b) => ({ id: b.id, x: b.x, y: b.y })),
  arrows: d.arrows.filter((a) => a.given).map((a) => ({ box: a.box, side: a.side, force: a.force, ...(a.valueGiven ? { value: a.value } : {}) })) });
function fbdRead(a) {
  let v; try { v = JSON.parse(String(a || "")); } catch { v = null; }
  if (!v || typeof v !== "object") return { boxes: [], arrows: [] };
  const boxes = (Array.isArray(v.boxes) ? v.boxes : []).slice(0, 20).filter((b) => b && /^[A-Za-z0-9]{1,8}$/.test(String(b.id))).map((b) => ({ id: String(b.id), x: Number(b.x) || 0, y: Number(b.y) || 0, ...(b.mass != null && fbdIsNum(b.mass) ? { mass: String(b.mass).trim().slice(0, 12) } : {}) }));
  const arrows = (Array.isArray(v.arrows) ? v.arrows : []).slice(0, 40).filter((x) => x && FBD_SIDES.includes(x.side) && FBD_FORCES[x.force] && boxes.some((b) => b.id === String(x.box)))
    .map((x) => ({ box: String(x.box), side: x.side, force: x.force, value: String(x.value == null ? "" : x.value).slice(0, 12) }));
  return { boxes, arrows };
}
// a size counts within 5%, like typed numbers ("20", "20 N", "20N" all read as 20)
function fbdValOk(key, typed) {
  const m = String(typed || "").replace(/,/g, "").match(/[+-]?(\d+\.?\d*|\.\d+)/);
  if (!m) return false;
  const k = Number(key);
  return Math.abs(Math.abs(Number(m[0])) - Math.abs(k)) <= Math.abs(k) * 0.05 + 1e-9;
}
// marking: each arrow students must add is worth 1 (half for the arrow on the right side of the right square, half for its size when the key has one);
// a size students must fill in on an arrow they were shown is worth 1; each extra arrow takes off half. Squares students draw are matched to the key's
// squares in whatever way scores best. -> true (all right), false (nothing earned), or the part of 1 earned
function fbdMark(x, a) {
  const K = x.fbd, S = fbdRead(a);
  const need = (k) => k.value !== "" && !k.valueGiven;
  const worth = (k) => (k.given ? (need(k) ? 1 : 0) : 1);
  const total = K.arrows.reduce((t, k) => t + worth(k), 0);
  if (!total) return null;
  const givenIds = new Set(K.boxes.filter((b) => b.given).map((b) => b.id));
  const keyFree = K.boxes.filter((b) => !b.given).map((b) => b.id), stuFree = S.boxes.filter((b) => !givenIds.has(b.id)).map((b) => b.id).slice(0, 8);
  const score = (map) => { // map: student square id -> key square id
    const used = new Set();
    let earned = 0, extras = 0;
    for (const s of S.arrows) {
      const kb = givenIds.has(s.box) ? s.box : map[s.box];
      const i = kb ? K.arrows.findIndex((k, j) => !used.has(j) && k.box === kb && k.side === s.side && k.force === s.force) : -1;
      if (i < 0) { extras++; continue; }
      used.add(i);
      const k = K.arrows[i], vOk = need(k) && fbdValOk(k.value, s.value);
      if (k.given) earned += vOk ? 1 : 0;
      else earned += need(k) ? 0.5 + (vOk ? 0.5 : 0) : 1;
    }
    return earned - 0.5 * extras;
  };
  let best = -Infinity;
  const tryMaps = (ki, map, taken) => { // each key square goes to one of the student's squares, or to none
    if (ki === keyFree.length) { best = Math.max(best, score(map)); return; }
    tryMaps(ki + 1, map, taken);
    for (const s of stuFree) if (!taken.has(s)) { taken.add(s); map[s] = keyFree[ki]; tryMaps(ki + 1, map, taken); delete map[s]; taken.delete(s); }
  };
  tryMaps(0, {}, new Set());
  const f = Math.max(0, best) / total;
  return f >= 1 - 1e-9 ? true : f <= 0 ? false : Math.round(f * 100) / 100;
}
function fbdDescribe(d) {
  const order = d.boxes.map((b) => b.id), multi = order.length > 1;
  return d.arrows.filter((a) => order.includes(a.box)).sort((p, q) => order.indexOf(p.box) - order.indexOf(q.box))
    .map((a) => (multi ? "square " + (order.indexOf(a.box) + 1) + ": " : "") + FBD_FORCES[a.force] + " " + FBD_WAY[a.side] + (String(a.value).trim() ? " " + String(a.value).trim().replace(/\s*(n|newtons?)\.?$/i, "") + " N" : "")).join("; ") + d.boxes.filter((b) => b.mass).map((b) => "; " + (multi ? "square " + (order.indexOf(b.id) + 1) + " " : "") + "mass " + b.mass + " kg").join("");
}
// a random order of n questions, and a check that a saved order still fits the quiz
function quizShuffle(n) {
  const o = [...Array(n).keys()], r = new Uint32Array(n);
  crypto.getRandomValues(r);
  for (let i = n - 1; i > 0; i--) { const j = r[i] % (i + 1); [o[i], o[j]] = [o[j], o[i]]; }
  return o;
}
const quizOrderOk = (o, n) => Array.isArray(o) && o.length === n && new Set(o).size === n && o.every((i) => Number.isInteger(i) && i >= 0 && i < n);
// does a block show in this page state? (no list: every state)
const showsIn = (b, sid) => !Array.isArray(b.states) || !b.states.length || !sid || b.states.includes(sid);
// Polls: each page of a lesson (a state of its screen) can have its own poll, and each poll's votes are kept under its key.
// The first poll made before polls had ids keeps the screen's id as its key, so old votes and results still match.
const pollsOf = (pg) => ((pg && pg.blocks) || []).filter((b) => b && b.type === "poll");
function pollKey(pg, b) {
  if (b.id) return pg.id + ":" + b.id;
  const n = pollsOf(pg).filter((x) => !x.id).indexOf(b);
  return n <= 0 ? pg.id : pg.id + ":#" + n;
}
const tallyOf = (poll, v) => { const counts = (poll.options || []).map(() => 0); for (const c of Object.values(v || {})) if (c < counts.length) counts[c]++; return { counts, total: Object.keys(v || {}).length }; };
const MAX_SIM_BYTES = 1_900_000; // one uploaded sim file when it has to live in the database (no video bucket)
const MAX_SIM_BYTES_R2 = 20_000_000; // sims are kept in the R2 bucket when it is connected
// Group chat: every student gets a made-up name for each chat, like BlueParrot (hand-picked words, so no pairing is rude)
const GC_ADJ = ["Blue","Cubic","Red","Green","Swift","Quiet","Bright","Lucky","Brave","Calm","Gentle","Happy","Jolly","Mighty","Noble","Sunny","Witty","Clever","Cosmic","Golden","Silver","Amber","Coral","Misty","Rapid","Sleepy","Snowy","Stormy","Velvet","Wild","Round","Tiny","Proud","Cozy","Dusty","Fuzzy","Zesty","Hidden","Polar","Lunar"];
const GC_ANI = ["Parrot","Lion","Otter","Falcon","Panda","Tiger","Koala","Dolphin","Fox","Heron","Lynx","Moose","Newt","Owl","Penguin","Rabbit","Seal","Turtle","Walrus","Zebra","Badger","Crane","Gecko","Hedgehog","Ibis","Jaguar","Lemur","Narwhal","Quokka","Raven","Beaver","Camel","Eagle","Ferret","Goat","Hippo","Iguana","Koi","Llama","Mole"];
const GC_MAX_MSGS = 800;
const ASK_GRACE = 6000; // students' answers are still saved for 5 s after time runs out
const MAX_VIDEO_BYTES = 90_000_000; // one uploaded video (the site passes requests up to 100 MB)
const VIDEO_TYPES = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
const LATE_MS = 4000;        // a student's last save may arrive this long after the timer hits zero
const MAX_ANSWER = 3000;     // characters
const DT_MAX_ROWS = 10, DT_MAX_COLS = 4, DT_CELL = 12, DT_NAME = 30; // data tables: rows, columns, characters in a cell, characters in a name
// how many trials a "trials in order" table has (the teacher's number; blank means all 10 rows)
const dtTrialN = (b) => { const n = parseInt(b && b.trialCount, 10); return n >= 1 && n <= DT_MAX_ROWS ? n : DT_MAX_ROWS; };
const MAX_STUDENT_TOKENS = 600;
// quiz names are kept without the word "Quiz" at the end ("Motion Practice Quiz" is "Motion Practice")
const quizTitle = (t) => { const c = String(t || "").trim().replace(/\s+quiz$/i, "").trim(); return c || String(t || "").trim(); };
const CODE_RE = /^\d{3}[a-z]{4,5}$/; // a student login, like 504cloud

// "Jordan Smith" or "Smith, Jordan" becomes "Jordan S." so full names are never stored.
function cleanName(line) {
  let s = String(line || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  let first, last;
  const comma = s.match(/^([^,]+),\s*(.+)$/);
  if (comma) { last = comma[1].trim(); first = comma[2].trim().split(" ")[0]; }
  else {
    const parts = s.split(" ");
    first = parts[0];
    last = parts.length > 1 ? parts[parts.length - 1] : "";
  }
  if (!last) return first;
  const bare = last.replace(/\.$/, "");
  return first + " " + (bare.length <= 2 ? bare : bare[0]).replace(/^./, (c) => c.toUpperCase()) + ".";
}

const randomPin = () => {
  const a = new Uint16Array(1);
  crypto.getRandomValues(a);
  return String(1000 + (a[0] % 9000));
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const rid = (n = 10) => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
};

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

// When each block's class turns itself off (Central time). The block is found by the first number in its name: "1st Block" -> 1.
const AUTO_END = { 1: { mt: [10, 13], f: [10, 7] }, 2: { mt: [11, 58], f: [11, 48] }, 5: { mt: [16, 5], f: [16, 5] } };
const TZ = "America/Chicago";
function zoneParts(ms) {
  const o = {};
  for (const p of new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23", weekday: "short" }).formatToParts(ms)) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second, wd: o.weekday };
}
// a wall-clock time in Central time -> milliseconds
function zoneTime(y, mo, d, h, mi) {
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let k = 0; k < 2; k++) {
    const p = zoneParts(guess);
    const shown = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    guess += Date.UTC(y, mo - 1, d, h, mi) - shown;
  }
  return guess;
}
// the next end of this block's class on a school day (Monday to Friday), or null for a block without a set time
function autoEndTime(periodName, now) {
  const m = String(periodName || "").match(/\d/);
  const sch = m && AUTO_END[m[0]];
  if (!sch) return null;
  for (let k = 0; k < 8; k++) {
    const p = zoneParts(now + k * 86400000);
    if (p.wd === "Sat" || p.wd === "Sun") continue;
    const [h, mi] = p.wd === "Fri" ? sch.f : sch.mt;
    const t = zoneTime(p.y, p.mo, p.d, h, mi);
    if (t > now) return t;
  }
  return null;
}

// ---------------------------------------------------------------- lesson plans
// A lesson has pages (what students see) and a plan: the list of things done in class. A plan item can send students
// to a page and can hold the questions for that part of the class. Older lessons kept questions on pages; those
// become plan items the first time the lesson is read.
function cleanPlan(plan, pages) {
  const ids = new Set((pages || []).map((p) => p.id));
  return (Array.isArray(plan) ? plan : []).slice(0, 80).filter((x) => x && typeof x === "object").map((x) => ({
    id: String(x.id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20) || rid(8),
    title: String(x.title || "").slice(0, 200),
    notes: String(x.notes || "").slice(0, 4000),
    pageId: ids.has(x.pageId) ? x.pageId : "",
    questions: Array.isArray(x.questions) ? x.questions.slice(0, 40) : [],
    ...(x.kind === "exit" ? { kind: "exit" } : {}),
  }));
}
function withPlan(lesson) {
  if (!lesson) return lesson;
  if (Array.isArray(lesson.plan)) return lesson;
  const pages = Array.isArray(lesson.pages) ? lesson.pages : [];
  const plan = [];
  pages.forEach((pg, i) => {
    if (Array.isArray(pg.questions) && pg.questions.length) plan.push({ id: rid(8), title: pg.name || "Page " + (i + 1), notes: "", pageId: pg.id, questions: pg.questions });
  });
  return { ...lesson, plan, pages: pages.map(({ questions, ...pg }) => pg) };
}
// ---- exit tickets: questions sent from a plan item made with "+ Exit Ticket" (or named like one)
const isExitItem = (it) => !!it && (it.kind === "exit" || /exit\s*ticket/i.test(String(it.title || "")));
const EXIT_FIRST_MS = 5 * 60000; // a student who missed it gets 5 minutes for the first answer; retakes have no limit
const EXIT_LATE_MS = 5000;       // text still on its way when time runs out is accepted

// which level a block teaches: the first number in its name (1st and 5th honors, 2nd enriched)
const BLOCK_LEVEL = { 1: "honors", 5: "honors", 2: "enriched" };
function levelOfBlock(name) { const m = String(name || "").match(/\d/); return (m && BLOCK_LEVEL[m[0]]) || ""; }

// Waiting-room trivia: {on, list:[{id, text, imageId, options[2-5], answer, why}]}. Kept in one record.
function cleanTrivia(t) {
  const clip = (x, n) => String(x == null ? "" : x).replace(/\s+/g, " ").trim().slice(0, n);
  const list = [];
  for (const q of (t && Array.isArray(t.list) ? t.list : []).slice(0, 300)) {
    const options = (Array.isArray(q && q.options) ? q.options : []).map((o) => clip(o, 140)).slice(0, 5);
    if (options.length < 2) continue;
    const answer = Number.isInteger(q.answer) && q.answer >= 0 && q.answer < options.length ? q.answer : 0;
    list.push({ id: /^[a-z0-9]{4,24}$/.test(q.id || "") ? q.id : rid(8), text: clip(q.text, 400), options, answer, why: clip(q.why, 400),
      imageId: /^[a-z0-9]{6,24}$/.test(q.imageId || "") ? q.imageId : "" });
  }
  return { on: !(t && t.on === false), list };
}

// What a sim can tell Class Live (events) and be told by it (commands).
// A sim may list them in <script type="application/json" id="classlive-events">{"events":{"name":"what it means"},"commands":{...}}</script>.
// The file is also scanned for names it sends or listens for, so sims without a list still work.
// Each item: {name, says, listed (in the sim's list), found (in the sim's code)}.
function simManifest(html) {
  const out = { events: [], commands: [] };
  let listed = { events: {}, commands: {} };
  const m = html.match(/<script[^>]*id=["']classlive-events["'][^>]*>([\s\S]*?)<\/script>/i);
  if (m) { try { const j = JSON.parse(m[1]); listed = { events: j.events || {}, commands: j.commands || {} }; if (j.questions && Number(j.questions.version) === 1) out.questions = true; } catch {} } // "questions": {"version": 1}: the sim draws its own question card
  const name = (x) => /^[A-Za-z][\w-]{0,40}$/.test(x);
  const scan = (res) => { const set = new Set(); for (const re of res) for (const r of html.matchAll(re)) if (name(r[1])) set.add(r[1]); return set; };
  const foundE = scan([/classliveEvent\s*:\s*["'`]([\w-]+)["'`]/g]);
  const foundC = scan([/classliveCommand\s*={2,3}\s*["'`]([\w-]+)["'`]/g, /["'`]([\w-]+)["'`]\s*={2,3}\s*[\w.$\[\]]*classliveCommand/g]);
  const cases = scan([/case\s*["'`]([\w-]+)["'`]\s*:/g]); // a switch label only counts for a command the sim lists
  const build = (kind, found) => {
    const l = Array.isArray(listed[kind]) ? Object.fromEntries(listed[kind].map((x) => [x.name, x.says])) : listed[kind];
    const names = new Set([...Object.keys(l).filter(name), ...found]);
    return [...names].map((n) => ({ name: n, says: typeof l[n] === "string" ? l[n].slice(0, 200) : "", listed: n in l, found: found.has(n) || (kind === "commands" && n in l && cases.has(n)) }));
  };
  out.events = build("events", foundE); out.commands = build("commands", foundC);
  return out;
}

// ---- sim settings: the teacher edits a sim's values on the Sim editor tab; saved per sim, applied when the sim is served
const SET_KEY = /^[A-Za-z0-9_.-]{1,40}$/;
function cleanSettingDefs(list) {
  const out = [];
  for (const v of Array.isArray(list) ? list.slice(0, 60) : []) {
    if (!v || !SET_KEY.test(String(v.key))) continue;
    const type = ["number", "toggle", "choice", "text"].includes(v.type) ? v.type : "number";
    const d = { key: String(v.key), label: String(v.label || v.key).slice(0, 80), type, help: String(v.help || "").slice(0, 200), unit: String(v.unit || "").slice(0, 12) };
    if (type === "number") for (const k of ["min", "max", "step", "default"]) { const n = Number(v[k]); if (v[k] !== undefined && v[k] !== null && v[k] !== "" && Number.isFinite(n)) d[k] = n; }
    if (type === "toggle") d.default = !!v.default;
    if (type === "text") d.default = String(v.default || "").slice(0, 200);
    if (type === "choice") {
      d.options = (Array.isArray(v.options) ? v.options : []).slice(0, 30).map((o) => (o && typeof o === "object" ? { value: String(o.value).slice(0, 60), label: String(o.label || o.value).slice(0, 60) } : { value: String(o).slice(0, 60), label: String(o).slice(0, 60) }));
      d.default = v.default === undefined ? "" : String(v.default).slice(0, 60);
    }
    out.push(d);
  }
  return out;
}
function cleanSettingsSchema(sc) {
  sc = sc && typeof sc === "object" ? sc : {};
  const objects = [];
  for (const o of Array.isArray(sc.objects) ? sc.objects.slice(0, 30) : []) {
    if (o && SET_KEY.test(String(o.id))) objects.push({ id: String(o.id), label: String(o.label || o.id).slice(0, 80), values: cleanSettingDefs(o.values) });
  }
  const events = (Array.isArray(sc.events) ? sc.events.slice(0, 60) : []).filter((e) => e && SET_KEY.test(String(e.name))).map((e) => ({ name: String(e.name), label: String(e.label || "").slice(0, 120) }));
  const states = (Array.isArray(sc.states) ? sc.states.slice(0, 40) : []).map((x) => (x && typeof x === "object" ? { name: String(x.name || "").slice(0, 40), label: String(x.label || "").slice(0, 80) } : { name: String(x).slice(0, 40), label: "" })).filter((x) => x.name);
  // areas of the sim that can start locked, each opened by a command the sim accepts (for example unlock-earth)
  const areas = (Array.isArray(sc.areas) ? sc.areas.slice(0, 30) : []).filter((a) => a && SET_KEY.test(String(a.id)) && SET_KEY.test(String(a.command))).map((a) => ({ id: String(a.id), label: String(a.label || a.id).slice(0, 80), command: String(a.command), locked: !!a.locked }));
  return { version: 1, values: cleanSettingDefs(sc.values), objects, events, states, areas };
}
// keep only keys the schema lists, as the right type and inside its limits
function cleanSettingValues(defs, vals) {
  const out = {};
  vals = vals && typeof vals === "object" ? vals : {};
  for (const d of defs) {
    if (!(d.key in vals)) continue;
    const v = vals[d.key];
    if (d.type === "number") {
      let n = Number(v);
      if (!Number.isFinite(n)) continue;
      if (d.min !== undefined) n = Math.max(d.min, n);
      if (d.max !== undefined) n = Math.min(d.max, n);
      out[d.key] = n;
    } else if (d.type === "toggle") out[d.key] = !!v;
    else if (d.type === "choice") { if (d.options.some((o) => o.value === String(v))) out[d.key] = String(v); }
    else out[d.key] = String(v).slice(0, 200);
  }
  return out;
}
// questions written in the Sim editor: text, the kind of answer, when it shows (right away, after the one before it, or when the sim
// reports an event) and the command sent to the sim once it is submitted
function cleanSimQuestions(list) {
  const out = [];
  const seen = new Set();
  const word = (v) => (/^[A-Za-z0-9_.-]{1,40}$/.test(String(v || "")) ? String(v) : "");
  for (const q of Array.isArray(list) ? list.slice(0, 30) : []) {
    const text = String((q && q.text) || "").trim().slice(0, 1500);
    if (!text) continue;
    let id = String((q && q.id) || "").replace(/[^a-z0-9]/g, "").slice(0, 12);
    if (id.length < 4 || seen.has(id)) id = rid(8).toLowerCase().replace(/[^a-z0-9]/g, "a");
    seen.add(id);
    const kind = q.kind === "choice" ? "choice" : "written";
    const choices = kind === "choice" ? (Array.isArray(q.choices) ? q.choices : []).map((c) => String(c).trim().slice(0, 200)).filter(Boolean).slice(0, 6) : [];
    if (kind === "choice" && choices.length < 2) continue;
    const wt = q.when && q.when.type;
    const when = wt === "event" && word(q.when.event) ? { type: "event", event: word(q.when.event) } : wt === "after" ? { type: "after" } : wt === "manual" ? { type: "manual" } : { type: "first" };
    const wait = Math.max(0, Math.min(Math.round(Number(q.wait) || 0), 600)); // seconds the student can read the question before the answer box opens
    out.push({ id, text, kind, choices, when, wait, show: q.show === "popup" ? "popup" : "panel", unlock: word(q.unlock) });
  }
  return out;
}
function cleanSimSettings(b) {
  b = b && typeof b === "object" ? b : {};
  const schema = cleanSettingsSchema(b.schema);
  const setups = [];
  const seen = new Set();
  for (const u of Array.isArray(b.setups) ? b.setups.slice(0, 20) : []) {
    let id = String((u && u.id) || "").replace(/[^a-z0-9]/g, "").slice(0, 12);
    if (!id || seen.has(id)) id = rid(8).toLowerCase().replace(/[^a-z0-9]/g, "a");
    seen.add(id);
    const objects = {};
    for (const o of schema.objects) {
      const vals = cleanSettingValues(o.values, u && u.objects && u.objects[o.id]);
      if (Object.keys(vals).length) objects[o.id] = vals;
    }
    setups.push({ id, name: String((u && u.name) || "Setup").replace(/\s+/g, " ").trim().slice(0, 40) || "Setup", values: cleanSettingValues(schema.values, u && u.values), objects,
      questions: cleanSimQuestions(u && u.questions), lessons: (Array.isArray(u && u.lessons) ? u.lessons : []).map((x) => String(x)).filter((x) => /^[a-z0-9]{1,20}$/.test(x)).slice(0, 60) });
  }
  const active = setups.some((u) => u.id === b.active) ? b.active : "";
  return { schema, setups, active, updated: Date.now() };
}
async function simHash(html) { // tells identical uploads apart from different ones
  const d = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(html));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const jsonInScript = (o) => JSON.stringify(o).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

// ---- sim leaderboards (best times with gamer tags)
const simSlug = (name) => String(name || "").replace(/\s+/g, " ").trim().slice(0, 60).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const TAG_OK = /^[A-Za-z0-9 _.\-]{3,14}$/;
const BEST_MIN = 0.5, BEST_MAX = 3600, BEST_GAP_MS = 3000; // times outside this are ignored; one submission per student per sim every 3 seconds

const AWAY_MIN_MS = 2000; // shorter trips away from the tab are not logged or shown to the student
export class Classroom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.pollers = new Map(); // sid -> { page, t }
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => {
      this.live = (await ctx.storage.get("live")) || null;
      this.votes = this.live ? (await ctx.storage.get("votes:" + this.live.sessionId)) || {} : {};
      this.watch = this.live ? (await ctx.storage.get("watch:" + this.live.sessionId)) || {} : {};
      this.qs = (await ctx.storage.get("qs")) || [];   // every question asked: { id, prompt, seconds, startedAt, lesson } (kept until deleted)
      this.qa = {};                                       // qid -> { code: { text, at } }, loaded as needed from "qa:<qid>"
      if (this.live && this.live.ask) await this.loadQA(this.live.ask.id);
      if (this.live && this.live.show) await this.loadQA(this.live.show.qid);
      this.sq = this.live ? (await ctx.storage.get("sq:" + this.live.sessionId)) || [] : [];
      this.act = this.live ? (await ctx.storage.get("act:" + this.live.sessionId)) || {} : {};
      this.tbl = this.live ? (await ctx.storage.get("tbl:" + this.live.sessionId)) || {} : {};   // block id -> code -> { rows, ax, line, at }: students' data tables this lesson
      this.sev = this.live ? (await ctx.storage.get("sev:" + this.live.sessionId)) || {} : {}; // code -> pageId -> event name -> first time the sim reported it   // code -> { n, away, since, log }   // questions students sent the teacher this class: { id, code, text, at, reply, replyAt }
      if (this.live) for (const q of this.qs) if (q.sessionId === this.live.sessionId) await this.loadQA(q.id);
      this.liveLesson = this.live ? withPlan((await ctx.storage.get("lesson:" + this.live.lessonId)) || null) : null;
      if (this.live && !Array.isArray(this.live.plan)) this.live.plan = (this.liveLesson && this.liveLesson.plan) || [];
      this.tokens = (await ctx.storage.get("tokens")) || [];
      this.observers = (await ctx.storage.get("observers")) || [];   // view-only teacher accounts: { username, salt, hash }
      this.otokens = (await ctx.storage.get("otokens")) || {};       // observer token -> lowercase username
      this.sky = (await ctx.storage.get("sky")) || 1;
      this.roster = (await ctx.storage.get("roster")) || { periods: [] };
      this.stokens = (await ctx.storage.get("stokens")) || {};
      const savedQ = await ctx.storage.get("skyq");
      this.skyq = savedQ || {
        1: [{ id: "observeday", type: "written", prompt: "Describe what you observe in the night sky over the course of one full day.", options: [], seconds: 180 }],
        5: [{ id: "rankspeed", type: "rank", prompt: "Drag the planets into order of apparent speed, fastest at the top.", options: ["Jupiter", "Mercury", "Mars", "Saturn", "Venus"], seconds: 180 }],
        15: [{ id: "ballwants", type: "written", prompt: "What does the ball seem to \"want\" to do? How does this conflict with what Aristotle says the ball should \"want\" to do?", options: [], seconds: 180 }],
      };
      // One time only: new pages were added (page 3, Zodiac, and page 13, Four Elements),
      // so saved questions and the current page move to their new numbers.
      if (!(await ctx.storage.get("pages16"))) {
        const had15 = await ctx.storage.get("pages15");
        const renum = (k) => had15 ? (k >= 13 ? k + 1 : k) : (k >= 12 ? k + 2 : k >= 3 ? k + 1 : k);
        if (savedQ) {
          const moved = {};
          for (const [k, list] of Object.entries(savedQ)) moved[renum(Number(k))] = list;
          this.skyq = moved;
          await ctx.storage.put("skyq", moved);
        }
        const n = renum(this.sky);
        if (n !== this.sky) { this.sky = n; await ctx.storage.put("sky", n); }
        await ctx.storage.put("pages16", true);
      }
      // One time only: the three questions for the Slope page (page 16).
      if (!(await ctx.storage.get("slopeq1"))) {
        const qs = [
          { id: "slopepredict", type: "written", prompt: "What do you think will happen if the slope of ramp 2 is reduced to 0°?", options: [], seconds: 180 },
          { id: "slopedescribe", type: "written", prompt: "Describe the motion of the ball.", options: [], seconds: 180 },
          { id: "slopeforce", type: "written", prompt: "What force is causing the ball to move to the right?", options: [], seconds: 180 },
        ];
        const have = new Set((this.skyq[16] || []).map((q) => q.id));
        this.skyq[16] = [...(this.skyq[16] || []), ...qs.filter((q) => !have.has(q.id))];
        await ctx.storage.put("skyq", this.skyq);
        await ctx.storage.put("slopeq1", true);
      }
      this.period = (await ctx.storage.get("skyPeriod")) || null;
      this.run = (await ctx.storage.get("run")) || null;
      this.focus = (await ctx.storage.get("focus")) || null;
      this.shown = (await ctx.storage.get("shown")) || { ids: [], chart: false };
      this.zodiac = (await ctx.storage.get("zodiac")) || { on: false, free: false, points: 0 };
      this.cur = { key: null, data: {} };
      if (this.run) await this.useResponses(this.run.periodId, this.run.qid);
    });
    this.pinFails = new Map(); // studentId -> { n, until }
  }

  // ---------------------------------------------------------------- routing
  async fetch(request) {
    const url = new URL(request.url);
    const p = url.pathname;
    const m = request.method;

    try {
      if (p === "/ws") return this.openSocket(request, url);
      if (p.startsWith("/img/") && m === "GET") return this.getImage(p.slice(5));
      const snapGet = p.match(/^\/sim\/([a-z0-9]+)\.jpg$/);
      if (snapGet && m === "GET") return this.serveSimSnap(snapGet[1], url.searchParams.get("s"));
      if (p.startsWith("/sim/") && m === "GET") return this.serveSim(p.slice(5), url.searchParams.get("nosettings") === "1", url.searchParams.get("qtest") === "1");

      // students (no login)
      if (p === "/api/s" && m === "GET") {
        const sid = (url.searchParams.get("sid") || "").slice(0, 40);
        const page = Number(url.searchParams.get("page") || 0);
        if (!sid) return json({ error: "missing sid" }, 400);
        const stu = this.studentFrom(url.searchParams.get("stoken"));
        this.notePoller(sid, page, stu);
        return json(this.studentState(sid, stu));
      }
      // a sim's leaderboard (Elevator Slime Race): the student page sends the sim's best-time and get-board events here
      if (p === "/api/board" && m === "POST") {
        const stu = this.studentFrom(((await request.clone().json()) || {}).stoken);
        if (!stu) return json({ error: "not signed in" }, 401);
        return json(await this.boardRequest(await request.json(), stu));
      }
      // exit tickets on the student dashboard: past ones, a first answer for students who missed it, and retakes
      if (p === "/api/exits" && m === "GET") {
        const stu = this.studentFrom(url.searchParams.get("stoken"));
        if (!stu) return json({ error: "not signed in" }, 401);
        return json(await this.exitList(stu));
      }
      if (p === "/api/exits" && m === "POST") {
        const body = await request.json();
        const stu = this.studentFrom(body.stoken);
        if (!stu) return json({ error: "not signed in" }, 401);
        return this.exitAct(body, stu);
      }
      // quizzes on the student dashboard (no answer keys are sent)
      if (p === "/api/myquizzes" && m === "GET") {
        const stu = this.studentFrom(url.searchParams.get("stoken"));
        if (!stu) return json({ error: "not signed in" }, 401);
        return json(await this.quizList(stu));
      }
      if (p === "/api/myquizzes" && m === "POST") {
        const body = await request.json();
        const stu = this.studentFrom(body.stoken);
        if (!stu) return json({ error: "not signed in" }, 401);
        return this.quizAct(body, stu);
      }
      // self-paced lessons: a student works through a lesson alone, and it is saved under their login
      if (p === "/api/self" && m === "GET") {
        const stu = this.studentFrom(url.searchParams.get("stoken"));
        if (!stu) return json({ error: "not signed in" }, 401);
        return this.selfGet(url.searchParams.get("lesson") || "", stu);
      }
      if (p === "/api/self" && m === "POST") {
        const body = await request.json();
        const stu = this.studentFrom(body.stoken);
        if (!stu) return json({ error: "not signed in" }, 401);
        return this.selfSave(body, stu);
      }
      // questions written in the Sim editor, shown inside the sim: read them, save a student's answers
      if (p === "/api/simq" && m === "GET") return this.simqGet(url);
      if (p === "/api/simq" && m === "POST") return this.simqPost(await request.json());
      if (p === "/api/s" && m === "POST") {
        const body = await request.json();
        const sid = String(body.sid || "").slice(0, 40);
        if (!sid) return json({ error: "missing sid" }, 400);
        const stu = this.studentFrom(body.stoken);
        this.notePoller(sid, body.msg && body.msg.page, stu);
        await this.studentMessage(sid, body.msg || {}, stu);
        return json(this.studentState(sid, stu));
      }

      // the feed (/beta): students get it without anything marked hidden; the teacher's token gets everything
      if (p === "/api/feed" && m === "GET") {
        const saved = (await this.ctx.storage.get("feed")) || { tree: [], rev: 0 };
        const teacher = this.isStaff(request.headers.get("x-token"));
        return json({ tree: teacher ? flatFeed(saved.tree) : feedForStudents(saved.tree), rev: saved.rev, teacher });
      }
      // the teacher's color edits to the themes (anyone can read them; students see the edited themes in Settings)
      if (p === "/api/themes" && m === "GET") return json({ edits: (await this.ctx.storage.get("themeEdits")) || {} });
      // each student's own notes on feed items, kept under their own login
      // each student's chosen theme, kept under their own login so it follows them to any Chromebook
      if (p === "/api/mytheme" && (m === "GET" || m === "POST")) {
        const body = m === "POST" ? await request.json() : {};
        const stu = this.studentFrom(m === "POST" ? body.stoken : url.searchParams.get("stoken"));
        if (!stu) return json({ error: "Sign in first." }, 401);
        if (m === "POST") {
          const theme = String(body.theme || "");
          if (!/^[a-z0-9-]{1,40}$/.test(theme)) return json({ error: "bad theme" }, 400);
          await this.ctx.storage.put("theme:" + stu.id, theme);
          return json({ theme });
        }
        return json({ theme: (await this.ctx.storage.get("theme:" + stu.id)) || null });
      }
      if (p === "/api/mynotes" && (m === "GET" || m === "POST")) {
        const body = m === "POST" ? await request.json() : {};
        const stu = this.studentFrom(m === "POST" ? body.stoken : url.searchParams.get("stoken"));
        if (!stu) return json({ error: "Sign in first." }, 401);
        const key = "mynotes:" + stu.id;
        const notes = (await this.ctx.storage.get(key)) || {};
        if (m === "POST") {
          const item = String(body.item || "");
          if (!FEED_ID.test(item)) return json({ error: "bad item" }, 400);
          const list = notes[item] || [];
          if (body.op === "add") {
            const text = String(body.text || "").trim().slice(0, 2000);
            if (!text) return json({ error: "Write something first." }, 400);
            if (list.length >= 30) return json({ error: "That is the most notes for one item. Delete one first." }, 400);
            if (!notes[item] && Object.keys(notes).length >= 300) return json({ error: "Too many items have notes." }, 400);
            list.push({ id: rid(6), t: text, at: Date.now() });
            notes[item] = list;
          } else if (body.op === "del") {
            notes[item] = list.filter((n) => n.id !== String(body.id || ""));
            if (!notes[item].length) delete notes[item];
          } else return json({ error: "bad request" }, 400);
          await this.ctx.storage.put(key, notes);
        }
        return json({ notes });
      }

      // the TV page, for networks that block websockets
      if (p === "/api/screen" && m === "GET") return json(this.screenState());

      // questions students can answer while they wait for class to start (nothing private in them)
      if (p === "/api/trivia-s" && m === "GET") {
        const saved = await this.ctx.storage.get("trivia"); const t = saved || { on: true, list: [] }; if (!saved) t.fresh = true; // nothing saved yet: the page falls back to the starter questions
        return json(t.on === false ? { on: false, list: [] } : t);
      }

      // student sign-in
      if (p === "/api/slogin" && m === "POST") return this.studentLogin(await request.json());
      if (p === "/api/slogout" && m === "POST") { // a student signs out: their sign-in stops working
        const b = await request.json().catch(() => ({}));
        const t = String((b && b.token) || "");
        if (t && this.stokens[t]) { delete this.stokens[t]; await this.ctx.storage.put("stokens", this.stokens); }
        return json({ ok: true });
      }

      // the sky lesson: which page everyone is on
      if (p === "/api/sky" && m === "GET") return json({ n: this.sky });

      // teacher login
      if (p === "/api/auth-status") return json({ setup: !!(await this.ctx.storage.get("auth")) });
      if (p === "/api/setup" && m === "POST") return this.setup(await request.json());
      if (p === "/api/login" && m === "POST") return this.login(await request.json());
      if (p === "/api/reset" && m === "POST") return this.reset(await request.json());

      // everything below needs the teacher token
      const xt = request.headers.get("x-token");
      if (!this.checkToken(xt)) {
        // view-only observers: reads only, and never the observer list
        if (!this.isObserver(xt)) return json({ error: "not signed in" }, 401);
        if (m !== "GET" || p === "/api/observers") return json({ error: "View only: observers can't make changes." }, 403);
      }
      if (p === "/api/observers" && m === "GET") return json({ observers: this.observers.map((o) => o.username) });
      if (p === "/api/observers" && m === "POST") return this.addObserver(await request.json());
      if (p === "/api/observers/remove" && m === "POST") return this.removeObserver(await request.json());

      if (p === "/api/sky" && m === "POST") {
        const body = await request.json();
        this.sky = Math.max(1, Math.min(18, Math.round(Number(body.n)) || 1));
        await this.ctx.storage.put("sky", this.sky);
        await this.pageChanged();
        this.broadcast();
        return json({ n: this.sky });
      }
      if (p === "/api/roster" && m === "GET") return json(this.roster);
      if (p === "/api/roster" && m === "POST") return this.saveRoster(await request.json());
      if (p === "/api/levels" && m === "POST") return this.saveLevels(await request.json());
      if (p === "/api/signout-all" && m === "POST") {
        this.stokens = {};
        await this.ctx.storage.put("stokens", {});
        this.broadcast();
        return json({ ok: true });
      }
      if (p === "/api/skyq" && m === "PUT") return this.saveQuestions(await request.json());
      if (p === "/api/skyctl" && m === "POST") {
        const err = await this.skyControl(await request.json());
        if (err) return json({ error: err }, 400);
        return json(await this.teacherState());
      }
      if (p === "/api/skyresults" && m === "GET") return this.results(url.searchParams.get("period"));
      if (p === "/api/account" && m === "GET") return json({ username: ((await this.ctx.storage.get("auth")) || {}).username || "" });
      if (p === "/api/account" && m === "POST") return this.changeAccount(await request.json());
      if (p === "/api/t" && m === "GET") return json(await this.teacherState());
      // tab-away log (newest 500): every time a student left the Class Live tab during an activity; DELETE clears it
      if (p === "/api/tablog" && m === "GET") return json((this.tablog ||= (await this.ctx.storage.get("tablog")) || []));
      if (p === "/api/tablog" && m === "DELETE") { this.tablog = []; await this.ctx.storage.put("tablog", []); this.broadcast({ teachersOnly: true }); return json({ ok: true }); }
      if (p === "/api/answers" && m === "GET") return json(await this.loadQA(url.searchParams.get("q")));
      if (p === "/api/tables" && m === "GET") return json({ tables: this.tablesList(false) });
      if (p === "/api/selfpreview" && m === "GET") { // the teacher walks through a self-paced lesson as a student; nothing is saved
        const lid = url.searchParams.get("lesson") || "";
        const l = /^[a-z0-9]{1,20}$/.test(lid) ? await this.ctx.storage.get("lesson:" + lid) : null;
        if (!l) return json({ error: "That lesson was not found." }, 404);
        return json({ id: lid, title: l.title, pages: l.pages || [], progress: this.selfEmpty() });
      }
      // quizzes: the teacher pastes them in, assigns them and reads the answers
      if (p === "/api/quizzes" && m === "GET") {
        const all = await this.quizAll();
        for (const q of all) q.handedIn = new Set([...(await this.ctx.storage.list({ prefix: "qtry:" + q.id + ":" })).keys()].map((k) => k.split(":")[2])).size;
        return json(all);
      }
      if (p === "/api/quizzes" && m === "POST") return this.quizSave(null, await request.json());
      const qzm = p.match(/^\/api\/quizzes\/([a-z0-9]+)$/);
      if (qzm && m === "PUT") return this.quizSave(qzm[1], await request.json());
      if (qzm && m === "DELETE") return this.quizDelete(qzm[1]);
      if (p === "/api/quizmark" && m === "POST") return this.quizOverride(await request.json());
      if (p === "/api/quizabsent" && m === "POST") return this.quizAbsent(await request.json());
      if (p === "/api/quizstart" && m === "POST") return this.quizStartStop(await request.json());
      if (p === "/api/quizresults" && m === "GET") return this.quizResults(url.searchParams.get("quiz") || "");
      // the teacher's private quiz repo on GitHub: the quiz files in it, and one file's text (read with the QUIZ_REPO_TOKEN secret)
      if (p === "/api/quizrepo" && m === "GET") return this.quizRepoList();
      if (p === "/api/quizrepo/file" && m === "GET") return this.quizRepoFile(url.searchParams.get("path") || "");
      if (p === "/api/selfresults" && m === "GET") return json(await this.selfResults(url.searchParams.get("lesson") || ""));
      if (p === "/api/simprogress" && m === "GET") return json(await this.simProgress(url.searchParams.get("sim")));
      if (p === "/api/besttimes" && m === "GET") return json(await this.bestTimes(url.searchParams.get("sim")));
      if (p === "/api/besttimes/remove" && m === "POST") return json(await this.bestTimesRemove(await request.json()));
      if (p === "/api/besttimes/clear" && m === "POST") return json(await this.bestTimesClear(await request.json()));
      if (p === "/api/t" && m === "POST") {
        await this.teacherMessage(await request.json());
        return json(await this.teacherState());
      }
      if (p === "/api/lessons" && m === "GET") return json((await this.ctx.storage.get("lessons")) || []);
      const lm = p.match(/^\/api\/lessons\/([a-z0-9]+)$/);
      if (lm && m === "GET") {
        const l = await this.ctx.storage.get("lesson:" + lm[1]);
        return l ? json(withPlan(l)) : json({ error: "not found" }, 404);
      }
      if (lm && m === "PUT") return this.saveLesson(lm[1], await request.json());
      if (lm && m === "DELETE") return this.deleteLesson(lm[1]);
      if (p === "/api/images" && m === "POST") return this.saveImage(request);

      // sims the teacher uploads (single .html files), shown in lessons from /sim/<id>
      if (p === "/api/sims" && m === "GET") return json(await this.simIndex());
      if (p === "/api/sims" && m === "POST") return this.saveSim(request, null);
      // sim editor: the editable values the sim reported, and the teacher's saved setups. Teacher only (this sits below the token check).
      const ss = p.match(/^\/api\/simsettings\/([a-z0-9]+)$/);
      if (ss && m === "GET") return json((await this.ctx.storage.get("simset:" + ss[1])) || { schema: null, setups: [], active: "" });
      if (ss && m === "PUT") {
        if (!((await this.ctx.storage.get("sims")) || []).some((x) => x.id === ss[1])) return json({ error: "That sim isn't there." }, 404);
        const rec = cleanSimSettings(await request.json());
        await this.ctx.storage.put("simset:" + ss[1], rec);
        return json(rec);
      }
      if (p === "/api/simqanswers" && m === "GET") return json(await this.simqAnswers(url.searchParams.get("lesson") || ""));
      const sm = p.match(/^\/api\/sims\/([a-z0-9]+)$/);
      if (sm && m === "PUT") return this.saveSim(request, sm[1]);
      const sn = p.match(/^\/api\/sims\/([a-z0-9]+)\/snap$/);
      if (sn && m === "PUT") return this.saveSimSnap(request, sn[1], url.searchParams.get("s"));
      if (sm && m === "DELETE" && url.searchParams.get("safe")) return this.deleteSimSafe(sm[1], url.searchParams.get("swap") || "");
      if (sm && m === "DELETE") return this.deleteSim(sm[1]);

      // waiting-room questions
      if (p === "/api/trivia" && m === "GET") return json((await this.ctx.storage.get("trivia")) || { on: true, list: [] });
      if (p === "/api/trivia" && m === "PUT") {
        const t = cleanTrivia(await request.json());
        await this.ctx.storage.put("trivia", t);
        return json(t);
      }

      // short videos kept in the R2 bucket, played from /video/<id>
      if (p === "/api/videos" && m === "GET") return json({ ready: !!this.env.VIDEOS, videos: (await this.ctx.storage.get("videos")) || [] });
      if (p === "/api/videos" && m === "POST") return this.saveVideo(request);
      // downloadable documents kept in the same bucket, sent from /doc/<id>
      if (p === "/api/docs" && m === "GET") return json({ ready: !!this.env.VIDEOS, docs: (await this.ctx.storage.get("docs")) || [] });
      if (p === "/api/docs" && m === "POST") return this.saveDoc(request);
      const vm = p.match(/^\/api\/videos\/([a-z0-9]+)$/);
      if (vm && m === "PATCH") return this.renameVideo(vm[1], await request.json());
      if (vm && m === "DELETE") return this.deleteVideo(vm[1]);

      // the teacher's private notes, one set for each lesson in each block
      if (p === "/api/past" && m === "GET") return json(await this.pastList());
      const pm = p.match(/^\/api\/past\/([a-z0-9]+)$/i);
      if (pm && m === "GET") { const r = await this.pastClass(pm[1]); return r ? json(r) : json({ error: "not found" }, 404); }
      if (pm && m === "DELETE") {
        await this.ctx.storage.delete("past:" + pm[1]);
        await this.exitDropSession(pm[1]);
        await this.ctx.storage.put("pastIndex", ((await this.ctx.storage.get("pastIndex")) || []).filter((x) => x.id !== pm[1]));
        return json({ ok: true });
      }
      // the lesson-plan calendar: one record per week (key = that week's Monday, YYYY-MM-DD)
      const wk = p.match(/^\/api\/plans\/(\d{4}-\d{2}-\d{2})$/);
      if (wk && m === "GET") return json((await this.ctx.storage.get("plans:" + wk[1])) || { cells: {} });
      if (wk && m === "PUT") {
        const b = await request.json();
        const cells = {};
        for (const [k, v] of Object.entries((b && b.cells) || {})) {
          if (!/^(1st|2nd|5th)\|[0-4]$/.test(k)) continue;
          const c = {};
          for (const f of ["topic", "sequence", "assignments", "exit", "did"]) { const t = String((v && v[f]) || "").slice(0, 8000); if (t) c[f] = t; }
          if (Object.keys(c).length) cells[k] = c;
        }
        await this.ctx.storage.put("plans:" + wk[1], { cells, updated: Date.now() });
        return json({ ok: true });
      }
      if (p === "/api/themes" && m === "PUT") {
        const b = await request.json();
        const roles = ["bg", "rail", "topic", "card", "acc", "text"];
        const edits = {};
        const src = b && typeof b.edits === "object" && b.edits ? b.edits : {};
        for (const id of Object.keys(src).slice(0, 60)) {
          if (!/^[a-z0-9-]{1,40}$/.test(id)) continue;
          const e = src[id], o = {};
          if (!e || typeof e !== "object") continue;
          for (const k of roles) { if (/^#[0-9A-Fa-f]{6}$/.test(String(e[k] || ""))) o[k] = String(e[k]).toUpperCase(); }
          if (Object.keys(o).length === roles.length) edits[id] = o;
        }
        await this.ctx.storage.put("themeEdits", edits);
        return json({ edits });
      }
      if (p === "/api/feed" && m === "PUT") {
        const b = await request.json();
        let tree;
        try { tree = cleanFeed(b); } catch (e) { return json({ error: String(e.message) }, 400); }
        const old = (await this.ctx.storage.get("feed")) || { tree: [], rev: 0 };
        const saved = { tree, rev: (old.rev || 0) + 1, updated: Date.now() };
        await this.ctx.storage.put("feed", saved);
        return json({ tree, rev: saved.rev, teacher: true });
      }
      if (p === "/api/notes" && m === "GET") {
        const n = await this.ctx.storage.get(this.notesKey(url.searchParams.get("lesson"), url.searchParams.get("period")));
        return json({ text: n ? n.text : "" });
      }
      if (p === "/api/notes" && m === "PUT") {
        const b = await request.json();
        await this.ctx.storage.put(this.notesKey(b.lesson, b.period), { text: String(b.text || "").slice(0, 20000), updated: Date.now() });
        return json({ ok: true });
      }

      return json({ error: "not found" }, 404);
    } catch (err) {
      return json({ error: String(err && err.message ? err.message : err) }, 500);
    }
  }

  // ---------------------------------------------------------------- teacher login
  // Checks a new username + passcode, then stores them. Returns an error message or null.
  async storeAuth(username, passcode) {
    username = String(username || "").trim();
    passcode = String(passcode || "");
    if (username.length < 2) return "Choose a username (at least 2 characters).";
    if (passcode.length < 6) return "Use a passcode of at least 6 characters.";
    const salt = rid(16);
    await this.ctx.storage.put("auth", { username, salt, hash: await sha256(salt + passcode) });
    return null;
  }

  async checkPasscode(auth, passcode) {
    return (await sha256(auth.salt + String(passcode || ""))) === auth.hash;
  }

  async slowDown() {
    await new Promise((r) => setTimeout(r, 1000)); // makes guessing slow
  }

  async setup({ username, passcode }) {
    if (await this.ctx.storage.get("auth")) return json({ error: "already set up" }, 400);
    const err = await this.storeAuth(username, passcode);
    if (err) return json({ error: err }, 400);
    return json({ token: await this.newToken() });
  }

  async login({ username, passcode }) {
    const auth = await this.ctx.storage.get("auth");
    if (!auth) return json({ error: "not set up" }, 400);
    const nameOk = !auth.username || auth.username.toLowerCase() === String(username || "").trim().toLowerCase();
    if (!nameOk) {
      const ob = this.observers.find((o) => o.username.toLowerCase() === String(username || "").trim().toLowerCase());
      if (ob && (await this.checkPasscode(ob, passcode))) return json({ token: await this.newObserverToken(ob.username), observer: true });
    }
    if (!nameOk || !(await this.checkPasscode(auth, passcode))) {
      await this.slowDown();
      return json({ error: "That username or passcode is not right." }, 403);
    }
    return json({ token: await this.newToken() });
  }

  // Forgotten passcode: needs the RESET_KEY secret, set in Cloudflare (Worker class-live > Settings > Variables and secrets).
  async reset({ resetKey, username, passcode }) {
    const key = this.env.RESET_KEY;
    if (!key) return json({ error: "No reset key has been set up yet. See “Forgot your passcode” in SETUP.txt." }, 400);
    if (String(resetKey || "") !== key) {
      await this.slowDown();
      return json({ error: "That reset key is not right." }, 403);
    }
    const err = await this.storeAuth(username, passcode);
    if (err) return json({ error: err }, 400);
    this.tokens = []; // sign out every other device
    return json({ token: await this.newToken() });
  }

  async changeAccount({ currentPasscode, username, passcode }) {
    const auth = await this.ctx.storage.get("auth");
    if (!auth || !(await this.checkPasscode(auth, currentPasscode))) {
      await this.slowDown();
      return json({ error: "Your current passcode is not right." }, 403);
    }
    const err = await this.storeAuth(username, passcode || currentPasscode);
    if (err) return json({ error: err }, 400);
    return json({ ok: true });
  }

  async newToken() {
    const t = rid(24);
    this.tokens = [...this.tokens, t].slice(-20);
    await this.ctx.storage.put("tokens", this.tokens);
    return t;
  }

  checkToken(t) {
    return !!t && this.tokens.includes(t);
  }

  // Observers: separate view-only logins made by the teacher. Their tokens are kept apart from teacher tokens.
  isObserver(t) {
    return !!t && Object.prototype.hasOwnProperty.call(this.otokens, t);
  }
  isStaff(t) {
    return this.checkToken(t) || this.isObserver(t);
  }
  async newObserverToken(username) {
    const t = rid(24);
    const keep = Object.entries(this.otokens).slice(-60);
    this.otokens = Object.fromEntries([...keep, [t, username.toLowerCase()]]);
    await this.ctx.storage.put("otokens", this.otokens);
    return t;
  }
  async addObserver({ username, passcode }) {
    username = String(username || "").trim();
    passcode = String(passcode || "");
    if (username.length < 2) return json({ error: "Choose a username (at least 2 characters)." }, 400);
    if (passcode.length < 6) return json({ error: "Use a passcode of at least 6 characters." }, 400);
    const auth = (await this.ctx.storage.get("auth")) || {};
    const low = username.toLowerCase();
    if ((auth.username || "").toLowerCase() === low || this.observers.some((o) => o.username.toLowerCase() === low)) return json({ error: "That username is already in use." }, 400);
    const salt = rid(16);
    this.observers = [...this.observers, { username, salt, hash: await sha256(salt + passcode) }];
    await this.ctx.storage.put("observers", this.observers);
    return json({ observers: this.observers.map((o) => o.username) });
  }
  async removeObserver({ username }) {
    const low = String(username || "").toLowerCase();
    this.observers = this.observers.filter((o) => o.username.toLowerCase() !== low);
    this.otokens = Object.fromEntries(Object.entries(this.otokens).filter(([, u]) => u !== low));
    await this.ctx.storage.put("observers", this.observers);
    await this.ctx.storage.put("otokens", this.otokens);
    for (const ws of this.ctx.getWebSockets("teacher")) { const a = ws.deserializeAttachment() || {}; if (a.role === "observer" && a.user === low) { try { ws.close(4001, "removed"); } catch {} } }
    return json({ observers: this.observers.map((o) => o.username) });
  }

  // ---------------------------------------------------------------- lessons & images
  async saveLesson(id, lesson) {
    const srcPlan = Array.isArray(lesson.plan) ? lesson.plan : withPlan({ pages: Array.isArray(lesson.pages) ? lesson.pages : [] }).plan;
    lesson = {
      id,
      title: String(lesson.title || "Untitled lesson").slice(0, 200),
      level: lesson.level === "honors" || lesson.level === "enriched" ? lesson.level : "",
      pages: (Array.isArray(lesson.pages) ? lesson.pages : []).map(({ questions, ...pg }) => pg),
      plan: lesson.plan,
      updated: Date.now(),
    };
    lesson.plan = cleanPlan(srcPlan, lesson.pages);
    await this.ctx.storage.put("lesson:" + id, lesson);
    const index = ((await this.ctx.storage.get("lessons")) || []).filter((l) => l.id !== id);
    index.unshift({ id, title: lesson.title, pages: lesson.pages.reduce((n, pg) => n + (Array.isArray(pg.states) && pg.states.length ? pg.states.length : 1), 0), updated: lesson.updated, level: lesson.level, items: lesson.plan.length });
    await this.ctx.storage.put("lessons", index);
    if (this.live && this.live.lessonId === id) {
      this.liveLesson = lesson;
      this.live.plan = cleanPlan(this.live.plan, lesson.pages);
      this.live.unlocked = Math.min(this.live.unlocked, Math.max(0, lesson.pages.length - 1));
      await this.ctx.storage.put("live", this.live);
      this.broadcast();
    }
    return json({ ok: true, updated: lesson.updated });
  }

  async deleteLesson(id) {
    if (this.live && this.live.lessonId === id) return json({ error: "End the live lesson first." }, 400);
    await this.ctx.storage.delete("lesson:" + id);
    const mine = [...(await this.ctx.storage.list({ prefix: "self:" + id + ":" })).keys()]; // students' self-paced work on it goes with it
    for (let i = 0; i < mine.length; i += 120) await this.ctx.storage.delete(mine.slice(i, i + 120));
    const index = ((await this.ctx.storage.get("lessons")) || []).filter((l) => l.id !== id);
    await this.ctx.storage.put("lessons", index);
    return json({ ok: true });
  }

  async saveImage(request) {
    const type = request.headers.get("content-type") || "";
    if (!/^image\/(jpeg|png|gif|webp)$/.test(type)) return json({ error: "Images only." }, 400);
    const data = await request.arrayBuffer();
    if (data.byteLength > MAX_IMAGE_BYTES) return json({ error: "That image is too large." }, 400);
    const id = rid(12);
    await this.ctx.storage.put("img:" + id, { type, data });
    return json({ id });
  }

  // An uploaded sim file. name comes in the x-name header; a PUT to an existing id replaces the file
  // and keeps the name unless a new one is sent, so lessons that use the sim pick up the new version.
  async saveSim(request, id) {
    const html = await request.text();
    const bytes = new TextEncoder().encode(html).length;
    if (this.env.VIDEOS ? bytes > MAX_SIM_BYTES_R2 : bytes > MAX_SIM_BYTES) return json({ error: this.env.VIDEOS ? "That file is too large (the limit is 20 MB)." : "That file is too large (the limit is about 1.8 MB)." }, 400);
    if (!/<(html|head|body|script|canvas|div)\b/i.test(html)) return json({ error: "That doesn't look like a web page (.html file)." }, 400);
    const index = (await this.ctx.storage.get("sims")) || [];
    const old = id ? index.find((x) => x.id === id) : null;
    if (id && !old) return json({ error: "That sim isn't there any more." }, 404);
    let name = "";
    try { name = decodeURIComponent(request.headers.get("x-name") || ""); } catch { name = request.headers.get("x-name") || ""; }
    name = name.replace(/\.html?$/i, "").replace(/\s+/g, " ").trim().slice(0, 80) || (old ? old.name : "Sim");
    if (old && !request.headers.get("x-name")) name = old.name;
    const sid = id || rid(12);
    const updated = Date.now();
    await this.putSimHtml(sid, html, updated);
    if (old) await this.deleteSnaps(sid); // a replaced sim gets new pictures
    const entry = { id: sid, name, size: html.length, updated, hash: await simHash(html), ...simManifest(html) };
    await this.ctx.storage.put("sims", [entry, ...index.filter((x) => x.id !== sid)]);
    return json(entry);
  }

  // the sim list; sims uploaded before events were tracked get theirs worked out once, here
  async simIndex() {
    const index = (await this.ctx.storage.get("sims")) || [];
    let changed = false;
    for (const e of index) {
      if (e.events) continue;
      const rec = await this.getSimHtml(e.id);
      Object.assign(e, rec ? simManifest(rec.html) : { events: [], commands: [] });
      changed = true;
    }
    let hashed = 0; // older sims get their fingerprint a few at a time
    for (const e of index) {
      if (e.hash || hashed >= 3) continue;
      const rec = await this.getSimHtml(e.id);
      if (rec) { e.hash = await simHash(rec.html); hashed++; changed = true; }
    }
    if (changed) await this.ctx.storage.put("sims", index);
    return index;
  }

  async saveVideo(request) {
    if (!this.env.VIDEOS) return json({ error: "The video storage isn't connected yet (the class-live-videos bucket is missing)." }, 503);
    const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!VIDEO_TYPES[type]) return json({ error: "Use an .mp4 file (.webm and .mov also work)." }, 400);
    const len = Number(request.headers.get("content-length") || 0);
    if (!len || !request.body) return json({ error: "That upload didn't say how big it is. Try again." }, 411);
    if (len > MAX_VIDEO_BYTES) return json({ error: "That video is " + Math.round(len / 1e6) + " MB. The limit is " + Math.round(MAX_VIDEO_BYTES / 1e6) + " MB. A short clip squeezed to 720p is usually 10 to 30 MB." }, 413);
    let name = "";
    try { name = decodeURIComponent(request.headers.get("x-name") || ""); } catch { name = request.headers.get("x-name") || ""; }
    name = name.replace(/\.(mp4|webm|mov|m4v)$/i, "").replace(/\s+/g, " ").trim().slice(0, 80) || "Video";
    const id = rid(12);
    await this.env.VIDEOS.put("v/" + id, request.body, { httpMetadata: { contentType: type } });
    const entry = { id, name, size: len, type, updated: Date.now() };
    await this.ctx.storage.put("videos", [entry, ...((await this.ctx.storage.get("videos")) || [])]);
    return json(entry);
  }

  async saveDoc(request) {
    if (!this.env.VIDEOS) return json({ error: "File storage isn't connected yet (the class-live-videos bucket is missing)." }, 503);
    let name = "";
    try { name = decodeURIComponent(request.headers.get("x-name") || ""); } catch { name = request.headers.get("x-name") || ""; }
    name = name.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
    const ext = ((name.match(/\.([a-z0-9]{1,5})$/i) || [])[1] || "").toLowerCase();
    if (!DOC_TYPES[ext]) return json({ error: "That file type isn't allowed. Use PDF, Word, PowerPoint, Excel, CSV, TXT, PNG or JPG." }, 400);
    const len = Number(request.headers.get("content-length") || 0);
    if (!len || !request.body) return json({ error: "That upload didn't say how big it is. Try again." }, 411);
    if (len > MAX_DOC_BYTES) return json({ error: "That file is " + Math.round(len / 1e6) + " MB. The limit is " + Math.round(MAX_DOC_BYTES / 1e6) + " MB." }, 413);
    const id = rid(12);
    await this.env.VIDEOS.put("d/" + id, request.body, { httpMetadata: { contentType: DOC_TYPES[ext] }, customMetadata: { name } });
    const entry = { id, name, size: len, updated: Date.now() };
    await this.ctx.storage.put("docs", [entry, ...((await this.ctx.storage.get("docs")) || [])]);
    return json(entry);
  }

  async renameVideo(id, body) {
    const list = (await this.ctx.storage.get("videos")) || [];
    const v = list.find((x) => x.id === id);
    if (!v) return json({ error: "That video isn't there any more." }, 404);
    v.name = String((body && body.name) || "").replace(/\s+/g, " ").trim().slice(0, 80) || v.name;
    await this.ctx.storage.put("videos", list);
    return json(v);
  }

  async deleteVideo(id) {
    if (this.env.VIDEOS) await this.env.VIDEOS.delete("v/" + id);
    await this.ctx.storage.put("videos", ((await this.ctx.storage.get("videos")) || []).filter((x) => x.id !== id));
    return json({ ok: true });
  }

  // sims live in the R2 bucket (any size up to 20 MB); older ones are still in the database. Reading checks both.
  async getSimHtml(id) {
    id = String(id).replace(/[^a-z0-9]/g, "");
    const rec = await this.ctx.storage.get("sim:" + id);
    if (rec) return rec;
    if (!this.env.VIDEOS) return null;
    const obj = await this.env.VIDEOS.get("s/" + id);
    return obj ? { html: await obj.text(), updated: obj.uploaded ? obj.uploaded.getTime() : 0 } : null;
  }
  async putSimHtml(id, html, updated) {
    if (this.env.VIDEOS) {
      await this.env.VIDEOS.put("s/" + id, html, { httpMetadata: { contentType: "text/html; charset=utf-8" } });
      await this.ctx.storage.delete("sim:" + id); // a replaced older sim no longer sits in the database
    } else await this.ctx.storage.put("sim:" + id, { html, updated });
  }

  // small still pictures of a sim, one for each sim state a page puts it in (key: "_" none, "n3" state 3, "wcloseup" a named state),
  // shown in page thumbnails; JPEGs under 100 KB made by the builder / Control room
  async saveSimSnap(request, id, key) {
    key = snapKey(key);
    const index = (await this.ctx.storage.get("sims")) || [];
    const e = index.find((x) => x.id === id);
    if (!e) return json({ error: "That sim isn't there any more." }, 404);
    const buf = new Uint8Array(await request.arrayBuffer());
    if (buf.length < 100 || buf.length > 100000 || buf[0] !== 0xff || buf[1] !== 0xd8) return json({ error: "That isn't a small JPEG picture." }, 400);
    await this.ctx.storage.put("snap:" + id + ":" + key, buf);
    const t = Date.now();
    e.snaps = { ...(e.snaps || {}), [key]: t };
    delete e.snap; delete e.snapv;
    await this.ctx.storage.put("sims", index);
    return json({ ok: true, snap: t });
  }
  async serveSimSnap(id, key) {
    const buf = await this.ctx.storage.get("snap:" + id + ":" + snapKey(key));
    if (!buf) return new Response("not found", { status: 404 });
    return new Response(buf, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable" } });
  }
  async deleteSnaps(id) {
    const keys = [...(await this.ctx.storage.list({ prefix: "snap:" + id + ":" })).keys(), "snap:" + id];
    for (let i = 0; i < keys.length; i += 128) await this.ctx.storage.delete(keys.slice(i, i + 128));
  }

  // the Sim editor's delete: a sim that lessons use is only deleted after those lessons are switched to an identical copy
  async deleteSimSafe(id, swap) {
    const index = await this.simIndex();
    const me = index.find((x) => x.id === id);
    if (!me) return json({ error: "That sim isn't there any more." }, 404);
    const re = new RegExp("/sim/" + id + "(?![a-z0-9])");
    const used = [];
    for (const [k, l] of await this.ctx.storage.list({ prefix: "lesson:" })) if (re.test(JSON.stringify(l))) used.push({ key: k, id: k.slice(7), title: l.title || "Lesson" });
    if (used.length) {
      const twin = swap && index.find((x) => x.id === swap && x.id !== id && x.hash && x.hash === me.hash);
      if (!twin) return json({ error: "Lessons use this sim.", lessons: used.map((x) => x.title), twins: index.filter((x) => x.id !== id && x.hash && x.hash === me.hash).map((x) => ({ id: x.id, name: x.name })) }, 409);
      for (const u of used) {
        const l = await this.ctx.storage.get(u.key);
        await this.ctx.storage.put(u.key, JSON.parse(JSON.stringify(l).replace(new RegExp("/sim/" + id + "(?![a-z0-9])", "g"), "/sim/" + twin.id)));
      }
    }
    return this.deleteSim(id);
  }

  async deleteSim(id) {
    await this.deleteSnaps(id);
    await this.ctx.storage.delete("sim:" + id);
    if (this.env.VIDEOS) await this.env.VIDEOS.delete("s/" + id);
    await this.ctx.storage.put("sims", ((await this.ctx.storage.get("sims")) || []).filter((x) => x.id !== id));
    await this.ctx.storage.delete("simset:" + id);
    return json({ ok: true });
  }

  // Serves the page with the Class Live freeze script added at the top, so Pause and
  // pushed questions freeze it (skipped only when the sim already has the freeze script pasted in).
  // the saved setup students get, as a script placed in the sim's head: window.classliveSettings is set before the sim starts,
  // and the same values are posted as a "settings" message once the page has loaded. Only the values go out, never the editable list.
  async settingsTag(id, skip, test) {
    id = String(id).replace(/[^a-z0-9]/g, "");
    let out = "";
    // the editor's test copy: the question panel that only shows what the editor sends it, and saves nothing
    const own = !!(((await this.ctx.storage.get("sims")) || []).find((x) => x.id === id) || {}).questions;
    if (test) out += "<script>window.__clSimQ={sim:" + jsonInScript(id) + ",test:true,own:" + own + "};" + SIMQ_JS + "</script>";
    if (skip) return out;
    const rec = await this.ctx.storage.get("simset:" + id);
    const u = rec && rec.setups.find((x) => x.id === rec.active);
    if (!u) return out;
    const msg = { classlive: "settings", setup: u.name, values: u.values, objects: u.objects };
    out += "<script>/* Class Live settings */window.classliveSettings=" + jsonInScript(msg) + ";addEventListener('load',function(){setTimeout(function(){postMessage(window.classliveSettings,'*')},0)});</script>";
    // the sim has questions in this setup: the panel asks the page which lesson it is in, and the server decides whether they show
    if (u.questions && u.questions.length) out += "<script>window.__clSimQ={sim:" + jsonInScript(id) + ",own:" + own + "};" + SIMQ_JS + "</script>";
    return out;
  }
  async serveSim(id, skipSettings, test) {
    id = String(id).replace(/[^a-z0-9]/g, "");
    const extra = await this.settingsTag(id, skipSettings, test);
    // a big sim (one with a video built into it) is sent in pieces: turning it all into text and back used up the server's memory (error 1101)
    if (this.env.VIDEOS && !(await this.ctx.storage.get("sim:" + String(id).replace(/[^a-z0-9]/g, "")))) {
      const obj = await this.env.VIDEOS.get("s/" + String(id).replace(/[^a-z0-9]/g, ""));
      if (obj && obj.size > 3000000) return this.serveBigSim(obj, extra);
      if (obj) { const html = await obj.text(); return this.serveSimHtml(html, extra); }
    }
    const sim = await this.getSimHtml(id);
    if (!sim) return new Response("That sim was not found.", { status: 404 });
    return this.serveSimHtml(sim.html, extra);
  }
  // where the two Class Live scripts go in a page's beginning, and which of them it still needs
  simInjection(head, extra) {
    const tags = []; // freeze first, then roundRect: the same order the in-memory path gives
    if (!/Class Live freeze/.test(head)) tags.push("<script>" + FREEZE_JS + "</script>");
    if (!/Class Live roundRect/.test(head)) tags.push("<script>" + ROUNDRECT_JS + "</script>");
    if (extra) tags.push(extra);
    let at = 0;
    let m = head.match(/<head[^>]*>/i) || head.match(/<html[^>]*>/i);
    if (m) at = m.index + m[0].length;
    else { m = head.match(/^\s*<!doctype[^>]*>/i); if (m) at = m[0].length; }
    return { at, tag: tags.join("") };
  }
  async serveBigSim(obj, extra) {
    const reader = obj.body.getReader();
    let first = new Uint8Array(0);
    while (first.length < 65536) {
      const { done, value } = await reader.read();
      if (done) break;
      const n = new Uint8Array(first.length + value.length); n.set(first); n.set(value, first.length); first = n;
    }
    // one character per byte, so a position in this text is a position in the bytes
    const { at, tag } = this.simInjection(new TextDecoder("latin1").decode(first), extra);
    const tb = new TextEncoder().encode(tag);
    const out = new Uint8Array(first.length + tb.length);
    out.set(first.subarray(0, at)); out.set(tb, at); out.set(first.subarray(at), at + tb.length);
    const body = new ReadableStream({
      start(c) { c.enqueue(out); },
      async pull(c) { const { done, value } = await reader.read(); if (done) c.close(); else c.enqueue(value); },
      cancel() { return reader.cancel(); },
    });
    return new Response(body, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
  }
  serveSimHtml(html, extra) {
    // older school Chromebooks (Chrome before 99) have no canvas roundRect; without it a sim that uses it stops drawing
    if (!/Class Live roundRect/.test(html)) {
      const tag = "<script>" + ROUNDRECT_JS + "</script>";
      let at = 0;
      let m = html.match(/<head[^>]*>/i) || html.match(/<html[^>]*>/i);
      if (m) at = m.index + m[0].length;
      else { m = html.match(/^\s*<!doctype[^>]*>/i); if (m) at = m[0].length; }
      html = html.slice(0, at) + tag + html.slice(at);
    }
    if (!/Class Live freeze/.test(html)) { // every sim gets it unless it already has it pasted in
      const tag = "<script>" + FREEZE_JS + "</script>";
      let at = 0;
      let m = html.match(/<head[^>]*>/i) || html.match(/<html[^>]*>/i);
      if (m) at = m.index + m[0].length;
      else { m = html.match(/^\s*<!doctype[^>]*>/i); if (m) at = m[0].length; }
      html = html.slice(0, at) + tag + html.slice(at);
    }
    if (extra) { // after the freeze script, at the same place in the head
      let at = 0;
      let m = html.match(/<head[^>]*>/i) || html.match(/<html[^>]*>/i);
      if (m) at = m.index + m[0].length;
      else { m = html.match(/^\s*<!doctype[^>]*>/i); if (m) at = m[0].length; }
      html = html.slice(0, at) + extra + html.slice(at);
    }
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
  }

  async getImage(id) {
    const img = await this.ctx.storage.get("img:" + id.replace(/[^a-z0-9]/g, ""));
    if (!img) return new Response("not found", { status: 404 });
    return new Response(img.data, {
      headers: { "content-type": img.type, "cache-control": "public, max-age=31536000, immutable" },
    });
  }

  notesKey(lesson, period) {
    const c = (x) => String(x || "none").replace(/[^a-z0-9]/gi, "").slice(0, 20) || "none";
    return "notes:" + c(lesson) + ":" + c(period);
  }

  // ---------------------------------------------------------------- live session
  pages() {
    return (this.liveLesson && this.liveLesson.pages) || [];
  }

  // a fresh "live" record: a class (keeping the running one's start time and block), with or without a lesson
  newLive(pd, lesson, from, keep) {
    const now = Date.now();
    return { sessionId: rid(8), classId: keep ? keep.classId || keep.sessionId : rid(8), lessonId: lesson ? lesson.id : "",
      unlocked: from, from, revealed: {}, startedAt: keep ? keep.startedAt : now, lessonAt: now,
      periodId: pd ? pd.id : null, periodName: pd ? pd.name : "",
      autoEndAt: keep ? keep.autoEndAt : pd ? autoEndTime(pd.name, now) : null,
      // this lesson's own copy of the plan: changed freely during class; kept in the lesson only if the teacher says so
      plan: lesson ? JSON.parse(JSON.stringify(lesson.plan || [])) : [], item: "", planChanged: false };
  }
  // the running lesson ends: keep plan changes if asked, record it in Past lessons, clear its votes
  async finishLesson(keepPlan) {
    if (!this.live) return;
    if (keepPlan && this.live.planChanged && this.live.lessonId) {
      const l = await this.ctx.storage.get("lesson:" + this.live.lessonId);
      if (l) await this.saveLesson(this.live.lessonId, { ...withPlan(l), plan: this.live.plan, pages: withPlan(l).pages, live: undefined });
    }
    await this.archiveClass();
    await this.ctx.storage.delete(["votes:" + this.live.sessionId, "watch:" + this.live.sessionId, "sev:" + this.live.sessionId, "tbl:" + this.live.sessionId]);
    this.watch = {};
    this.sev = {};
    this.tbl = {};
    this.liveLesson = null;
    this.votes = {};
  }

  async teacherMessage(msg) {
    switch (msg.t) {
      // start the class for a block: students in that block are in class (waiting screen) until a lesson starts
      case "classStart": {
        await this.finishLesson(false);
        const pd = this.roster.periods.find((x) => x.id === msg.periodId) || null;
        if (this.roster.periods.length && !pd) return;
        this.live = this.newLive(pd, null, 0, null);
        this.sq = []; this.act = {}; this.sev = {}; this.tbl = {};
        await this.ctx.storage.put("live", this.live);
        await this.setAlarms();
        break;
      }
      // start a lesson: inside the running class if there is one (the class keeps going), else a class starts with it
      case "start": {
        const lesson = withPlan(await this.ctx.storage.get("lesson:" + msg.lessonId));
        if (!lesson) return;
        const keep = this.live;
        await this.finishLesson(!!msg.keepPlan);
        let pd;
        if (keep) pd = keep.periodId ? { id: keep.periodId, name: keep.periodName } : null;
        else {
          // each block is started on its own: only that block's students move into the lesson
          pd = this.roster.periods.find((x) => x.id === msg.periodId) || null;
          if (this.roster.periods.length && !pd) return;
        }
        const from = Math.max(0, Math.min(Math.floor(Number(msg.from)) || 0, lesson.pages.length - 1)); // the page this lesson starts on
        this.live = this.newLive(pd, lesson, from, keep);
        this.liveLesson = lesson;
        // "individual": every student works through the lesson at their own pace (their own page, answers and tables are saved per student);
        // the class doesn't run its pages or questions
        if (msg.mode === "individual") this.live.mode = "individual";
        else this.autoStage(lesson.pages[from], this.stateNow(lesson.pages[from])); // the first page's question set to appear by itself
        if (!keep) { this.sq = []; this.act = {}; }
        this.sev = {}; this.tbl = {};
        await this.ctx.storage.put("live", this.live);
        // questions from students and who left the window carry on through the class
        await this.ctx.storage.put("sq:" + this.live.sessionId, this.sq);
        await this.ctx.storage.put("act:" + this.live.sessionId, this.act);
        await this.setAlarms();
        break;
      }
      // the lesson ends; the class keeps running and students go back to the waiting screen
      case "endLesson": {
        if (!this.live || !this.live.lessonId) return;
        const keep = this.live;
        await this.finishLesson(!!msg.keepPlan);
        this.live = this.newLive(keep.periodId ? { id: keep.periodId, name: keep.periodName } : null, null, 0, keep);
        await this.ctx.storage.put("live", this.live);
        await this.ctx.storage.put("sq:" + this.live.sessionId, this.sq);
        await this.ctx.storage.put("act:" + this.live.sessionId, this.act);
        await this.setAlarms();
        break;
      }
      case "end": {
        await this.finishLesson(!!msg.keepPlan);
        this.live = null;
        await this.ctx.storage.delete("live");
        await this.setAlarms();
        break;
      }
      // the teacher moves a page to another of its states (text appears or goes, a sim locks or unlocks)
      case "state": {
        if (!this.live) return;
        const pg = this.pages().find((p) => p.id === msg.pageId);
        const ids = pg && Array.isArray(pg.states) ? pg.states.filter((x) => x && !x.off).map((x) => x.id) : [];
        if (!pg || !ids.includes(msg.to)) return;
        this.live.states = { ...(this.live.states || {}), [pg.id]: msg.to };
        // step by step text: the page's new state starts with none showing (going on) or all showing (going back)
        this.live.steps = { ...(this.live.steps || {}), [pg.id]: { sid: msg.to, n: stepNum(msg.step) } };
        const st = this.live.staged;
        if (st && st.pageId === pg.id) { const qb = (pg.blocks || []).find((b) => b.id === st.blockId); if (!qb || !showsIn(qb, msg.to)) this.live.staged = null; }
        this.autoStage(pg, msg.to);
        await this.ctx.storage.put("live", this.live);
        await this.setAlarms();
        break;
      }
      // the teacher shows or hides step by step text: n steps of the page's state are showing
      case "step": {
        if (!this.live) return;
        const pg = this.pages().find((p) => p.id === msg.pageId);
        if (!pg) return;
        this.live.steps = { ...(this.live.steps || {}), [pg.id]: { sid: this.stateNow(pg), n: stepNum(msg.n) } };
        await this.ctx.storage.put("live", this.live);
        break;
      }
      case "unstage": {
        if (!this.live || !this.live.staged) return;
        this.live.staged = null;
        await this.ctx.storage.put("live", this.live);
        break;
      }
      case "unlock": {
        if (!this.live) return;
        const n = Math.max(this.live.from || 0, Math.min(Number(msg.to) || 0, this.pages().length - 1));
        const before = this.live.unlocked;
        this.live.unlocked = n;
        if (n > before) { const pg = this.pages()[n]; this.autoStage(pg, this.stateNow(pg)); await this.setAlarms(); }
        await this.ctx.storage.put("live", this.live);
        break;
      }
      // the plan during class: change it, or move to an item (which can send students to its page)
      case "planSet": {
        if (!this.live) return;
        this.live.plan = cleanPlan(msg.plan, this.pages());
        this.live.planChanged = true;
        await this.ctx.storage.put("live", this.live);
        break;
      }
      case "planGo": {
        if (!this.live) return;
        const it = (this.live.plan || []).find((x) => x.id === msg.itemId);
        if (!it) return;
        this.live.item = it.id;
        const idx = it.pageId ? this.pages().findIndex((p) => p.id === it.pageId) : -1;
        if (idx >= 0) {
          if (idx > this.live.unlocked) { this.live.unlocked = idx; this.autoStage(this.pages()[idx], this.stateNow(this.pages()[idx])); await this.setAlarms(); }
          this.live.goto = { page: idx, n: ((this.live.goto && this.live.goto.n) || 0) + 1 };
          this.markScreenMove(idx);
          this.live.screenPage = idx;
        }
        await this.ctx.storage.put("live", this.live);
        break;
      }
      case "reveal": {
        if (!this.live) return;
        const rk = String(msg.key || msg.pageId || "").slice(0, 80);
        if (msg.on) this.live.revealed[rk] = true;
        else delete this.live.revealed[rk];
        await this.ctx.storage.put("live", this.live);
        break;
      }
      case "clearVotes": {
        if (!this.live) return;
        const ck = String(msg.key || msg.pageId || "").slice(0, 80);
        delete this.votes[ck];
        delete this.live.revealed[ck];
        await this.ctx.storage.put("live", this.live);
        await this.ctx.storage.put("votes:" + this.live.sessionId, this.votes);
        break;
      }
      // opens a sim question the teacher set to "When I trigger it"; its wait time starts now
      case "simTrigger": {
        if (!this.live) return;
        const item = (await this.simTrigList()).find((x) => x.qid === String(msg.qid || "") && x.sim === String(msg.sim || ""));
        if (!item) return;
        this.live.simTrig = this.live.simTrig || {};
        if (!this.live.simTrig[item.qid]) { this.live.simTrig[item.qid] = Date.now(); await this.ctx.storage.put("live", this.live); }
        break;
      }
      // a command the teacher pressed for a sim (from the sim's classlive-events "commands" list): kept as a short numbered list so every student's page sends it to its sim once
      case "simCmd": {
        if (!this.live) return;
        const sim = String(msg.sim || ""), cname = String(msg.name || "");
        if (!/^[a-z0-9]{1,24}$/.test(sim) || !/^[A-Za-z][\w-]{0,40}$/.test(cname)) return;
        const e = (await this.simIndex()).find((x) => x.id === sim);
        if (!e || !(e.commands || []).some((c) => c.name === cname && c.listed)) return;
        const sc = this.live.simCmd || { n: 0, list: [] };
        sc.n++; sc.list = [...sc.list, { n: sc.n, sim, name: cname }].slice(-20);
        this.live.simCmd = sc;
        await this.ctx.storage.put("live", this.live);
        break;
      }
      // pause: covers every student's screen and asks sims that know how to freeze
      case "pause": {
        if (!this.live) return;
        this.live.paused = !!msg.on;
        await this.ctx.storage.put("live", this.live);
        break;
      }
      // a written question pushed to every screen, with a time limit. It can have several parts,
      // each with its own timer: part 1 goes out now, "askNext" sends the next one.
      case "ask": {
        if (!this.live) return;
        let parts = Array.isArray(msg.parts) ? msg.parts : [{ prompt: msg.prompt, seconds: msg.seconds }];
        parts = parts.slice(0, 8).map((p) => ({
          prompt: String((p && p.prompt) || "").trim().slice(0, 2000),
          seconds: Math.max(10, Math.min(Number(p && p.seconds) || 120, 3600)),
          // a picture (an uploaded image) or an animation (an uploaded sim) shown with the question
          imageId: /^[a-z0-9]{4,24}$/.test((p && p.imageId) || "") ? p.imageId : "",
          sim: /^\/(sim|video)\/[a-z0-9]+$/.test((p && p.sim) || "") ? p.sim : "", // an uploaded sim, or an uploaded video
        })).filter((p) => p.prompt);
        if (!parts.length) return;
        // a question block on a page (opened by the teacher, answered in its place on the page); opening it again is a redo round
        const blockId = /^[a-z0-9]{4,16}$/.test(msg.blockId || "") && this.pages().some((pg) => pg.id === msg.pageId) ? msg.blockId : "";
        if (blockId) {
          parts = parts.slice(0, 1);
          parts[0].blockId = blockId; parts[0].pageId = msg.pageId;
          parts[0].options = Array.isArray(msg.options) ? msg.options.map((o) => String(o || "").trim().slice(0, 300)).filter(Boolean).slice(0, 8) : [];
          if (parts[0].options.length < 2) parts[0].options = [];
          const lim = Math.round(Number(msg.limit)); // a written answer's character limit (the teacher ticked it on the question)
          if (!parts[0].options.length && lim >= 1 && lim <= 5000) parts[0].limit = lim;
          const fb = msg.fbd ? fbdCleanStart(msg.fbd) : null; // a free body diagram question: students get the starting diagram and answer by drawing
          if (fb) { parts[0].fbd = fbdStarter(fb); parts[0].options = []; delete parts[0].limit; }
        }
        this.live.staged = null; // a question shown and waiting for its timer has now started (or another took its place)
        if (msg.preparedId) (this.live.sent ||= {})[String(msg.preparedId).replace(/[^a-z0-9]/gi, "").slice(0, 20)] = Date.now(); // for the "asked" mark
        this.live.askSet = { setId: rid(6), parts, i: 0, allowSim: !!msg.allowSim };
        const prepared = String(msg.preparedId || "");
        const exitItem = prepared && (this.live.plan || []).find((x) => isExitItem(x) && (x.questions || []).some((q) => q && q.id === prepared));
        if (exitItem) this.live.askSet.exit = { itemId: exitItem.id, slot: prepared };
        await this.startPart(0);
        break;
      }
      case "askNext": {
        const set = this.live && this.live.askSet;
        if (!set || set.i + 1 >= set.parts.length) return;
        await this.startPart(set.i + 1);
        break;
      }
      // stop the answering so the class can talk: students see a pause screen, the TV goes back to the page
      case "askPause": {
        const a = this.live && this.live.ask;
        if (!a) return;
        const now = Date.now();
        if (msg.on && !a.paused) { a.paused = true; a.pausedAt = now; }
        else if (!msg.on && a.paused) {
          if (a.endsAt > a.pausedAt) a.endsAt += now - a.pausedAt; // the time left is the same as when it was paused
          a.paused = false; a.pausedAt = 0;
        }
        else return;
        await this.ctx.storage.put("live", this.live);
        break;
      }
      case "askMore": {
        const a = this.live && this.live.ask;
        if (!a || a.paused) return;
        const now = Date.now();
        const sec = Math.max(-600, Math.min(Number(msg.seconds) || 30, 600));
        // adding time counts from now if time had run out; taking time away never goes below 5 seconds left
        a.endsAt = sec > 0 ? Math.max(a.endsAt, now) + sec * 1000 : Math.max(now + 5000, a.endsAt + sec * 1000);
        await this.ctx.storage.put("live", this.live);
        break;
      }
      // more or less time on a question that runs on its own: applies to every student's clock for that question
      case "spTime": {
        if (!this.live) return;
        const qid = String(msg.qid || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
        if (!qid) return;
        const ex = (this.live.spExtra ||= {});
        ex[qid] = Math.max(-3600, Math.min((ex[qid] || 0) + (Number(msg.seconds) || 0), 3600));
        await this.ctx.storage.put("live", this.live);
        break;
      }
      case "askEnd": {
        const a = this.live && this.live.ask;
        if (!a || a.paused) return;
        a.endsAt = Math.min(a.endsAt, Date.now());
        await this.ctx.storage.put("live", this.live);
        break;
      }
      case "askClose": {
        if (!this.live || !this.live.ask) return;
        this.live.ask = null;
        this.live.askSet = null;
        await this.ctx.storage.put("live", this.live);
        break;
      }
      // answers picked to show (no names) on the TV and students' screens
      case "show": {
        if (!this.live) return;
        const qid = String(msg.qid || "");
        if (!this.qs.some((q) => q.id === qid)) return;
        await this.loadQA(qid);
        let sh = this.live.show && this.live.show.qid === qid ? this.live.show : { qid, codes: [] };
        const code = String(msg.code || "");
        sh.codes = sh.codes.filter((c) => c !== code);
        if (msg.on && this.qa[qid][code]) sh.codes.push(code);
        this.live.show = sh.codes.length ? sh : null;
        await this.ctx.storage.put("live", this.live);
        break;
      }
      case "hideAll": {
        if (!this.live || !this.live.show) return;
        this.live.show = null;
        await this.ctx.storage.put("live", this.live);
        break;
      }
      // a reply to one student's question: only that student sees it
      case "sqReply": {
        if (!this.live) return;
        const q = this.sq.find((x) => x.id === String(msg.id || ""));
        const text = String(msg.text || "").trim().slice(0, 1000);
        if (!q || !text) return;
        q.reply = text; q.replyAt = Date.now();
        await this.ctx.storage.put("sq:" + this.live.sessionId, this.sq);
        this.sendToCode(q.code);
        break;
      }
      // feedback on one student's answer: a comment and/or a thumbs up, shown to that student right away
      case "feedback": {
        const qid = String(msg.qid || "");
        if (!this.qs.some((q) => q.id === qid)) return;
        await this.loadQA(qid);
        const code = String(msg.code || "");
        const a = this.qa[qid][code];
        if (!a) return;
        const text = String(msg.text ?? (a.fb && a.fb.text) ?? "").trim().slice(0, 1000);
        const thumb = msg.thumb === undefined ? !!(a.fb && a.fb.thumb) : !!msg.thumb;
        if (text || thumb) a.fb = { text, thumb, at: Date.now() }; else delete a.fb;
        await this.ctx.storage.put("qa:" + qid, this.qa[qid]);
        this.sendToCode(code);
        break;
      }
      case "qDelete": {
        const qid = String(msg.qid || "");
        await this.exitDropQuestion(qid);
        this.qs = this.qs.filter((q) => q.id !== qid);
        delete this.qa[qid];
        await this.ctx.storage.put("qs", this.qs);
        await this.ctx.storage.delete("qa:" + qid);
        if (this.live) {
          if (this.live.ask && this.live.ask.id === qid) this.live.ask = null;
          if (this.live.show && this.live.show.qid === qid) this.live.show = null;
          await this.ctx.storage.put("live", this.live);
        }
        break;
      }
      // the page the TV shows follows the page the teacher is looking at
      // ---- group chat: write your own answer, then share it with a small group and talk it over. Groups come from the teacher's page (it knows the cohorts); the server only learns who is in which group.
      case "gcStart": {
        if (!this.live || (this.live.gc && this.live.gc.phase !== "ended")) return;
        const prompt = String(msg.prompt || "").trim().slice(0, 1500);
        if (!prompt) return;
        const groups = {};
        const roster = this.roster.periods.find((x) => x.id === this.live.periodId);
        const ok = new Set(roster ? roster.students.map((x) => x.code) : this.roster.periods.flatMap((x) => x.students.map((y) => y.code)));
        for (const [c, n] of Object.entries(msg.groups || {})) {
          const g = Math.round(Number(n));
          if (CODE_RE.test(c) && ok.has(c) && g >= 1 && g <= 40) groups[c] = g;
        }
        if (!Object.keys(groups).length) return;
        const peer = msg.mode === "peer", ts = msg.mode === "ts", wv = msg.mode === "wv", intro = String(msg.intro || "").slice(0, 1500);
        if (peer) for (const c of Object.keys(groups)) groups[c] = 1; // peer review is one group: the whole class
        const reviewSec = Math.max(30, Math.min(Number(msg.reviewSec) || 180, 1800)), reviseSec = Math.max(30, Math.min(Number(msg.reviseSec) || 180, 1800));
        const writeSec = Math.max(30, Math.min(Number(msg.writeSec) || 120, 1800)), chatSec = Math.max(60, Math.min(Number(msg.chatSec) || 300, 3600));
        const now = Date.now();
        this.live.gc = { id: rid(8), prompt, blockId: String(msg.blockId || "").slice(0, 16), startedAt: now, writeSec, chatSec, voteSec: 60, finalSec: writeSec, phase: "write", writeEndsAt: now + writeSec * 1000, chatEndsAt: 0, phaseEndsAt: 0, vote: {}, final: {}, vote2: {}, forder: {},
          groups, alias: this.gcAliases(Object.keys(groups)), resp: {}, order: {}, msgs: [], muted: {}, conf: [], intro,
          ...(wv ? { mode: "wv", voteSec: Math.max(30, Math.min(Number(msg.voteSec) || 120, 1800)), up: {}, ...(msg.revise ? { revise: true, reviseSec: Math.max(30, Math.min(Number(msg.reviseSec) || 120, 1800)), final: {} } : {}) } : {}),
          ...(peer ? { mode: "peer", reviewSec, reviseSec, rev: {}, assign: {}, final: {}, ...(msg.explainer ? { explainer: true } : {}) } : {}) };
        if (ts) {
          // teacher/students: a plain timed chat. Each group has one student acting as the teacher (picked at random); everyone is shown by login name.
          const g = this.live.gc, by = {};
          for (const c of Object.keys(groups)) (by[groups[c]] ||= []).push(c);
          const tSec = Math.max(30, Math.min(Number(msg.teacherSec) || 120, 600));
          g.mode = "ts"; g.phase = "chat"; g.writeEndsAt = 0; g.tEnds = now + tSec * 1000; g.tDone = {}; g.chatEndsAt = g.tEnds + chatSec * 1000; g.role = {};
          for (const list of Object.values(by)) { const t = list[Math.floor(Math.random() * list.length)]; for (const c of list) g.role[c] = c === t ? "teacher" : "student"; }
          g.alias = Object.fromEntries(Object.keys(groups).map((c) => [c, c]));
        }
        await this.ctx.storage.put("live", this.live);
        await this.setAlarms();
        break;
      }
      case "gcChatNow": {
        const g = this.live && this.live.gc;
        if (!g || g.phase !== "write") return;
        if (g.mode === "peer" || g.mode === "wv") this.gcNext(); else this.gcStartChat();
        await this.ctx.storage.put("live", this.live);
        await this.setAlarms();
        break;
      }
      // on to the next step now (talking, voting, final versions, final vote, result, end)
      case "gcNext": {
        const g = this.live && this.live.gc;
        if (!g || g.phase === "ended") return;
        this.gcNext();
        await this.ctx.storage.put("live", this.live);
        await this.setAlarms();
        break;
      }
      // more or less time for the part that is running
      case "gcMore": {
        const g = this.live && this.live.gc;
        if (!g || g.phase === "ended" || g.phase === "result") return;
        const sec = Math.max(-600, Math.min(Number(msg.seconds) || 60, 600)), now = Date.now(), k = g.phase === "write" ? "writeEndsAt" : g.phase === "chat" ? "chatEndsAt" : "phaseEndsAt";
        g[k] = sec > 0 ? Math.max(g[k], now) + sec * 1000 : Math.max(now + 5000, g[k] + sec * 1000);
        await this.ctx.storage.put("live", this.live);
        await this.setAlarms();
        break;
      }
      case "gcEnd": {
        if (!this.live || !this.live.gc) return;
        this.gcFinish();
        await this.ctx.storage.put("live", this.live);
        await this.setAlarms();
        break;
      }
      // a signed-in student who was not in the list when it started (late, or reconnecting): the teacher adds them
      case "gcAdd": {
        const g = this.live && this.live.gc;
        if (!g || g.phase === "ended" || !CODE_RE.test(msg.code || "") || g.groups[msg.code]) return;
        const roster = this.roster.periods.find((x) => x.id === this.live.periodId);
        const ok = new Set(roster ? roster.students.map((x) => x.code) : this.roster.periods.flatMap((x) => x.students.map((y) => y.code)));
        if (!ok.has(msg.code)) return;
        const n = g.mode === "peer" ? 1 : Math.max(1, Math.min(40, Math.round(Number(msg.group)) || 1));
        const used = new Set(Object.values(g.alias));
        let alias = ""; for (let k = 0; k < 20 && (!alias || used.has(alias)); k++) alias = this.gcAliases([msg.code])[msg.code];
        if (used.has(alias)) alias += "2";
        g.groups[msg.code] = n; g.alias[msg.code] = alias;
        if (g.mode === "ts") {
          g.alias[msg.code] = msg.code;
          const grp = Object.keys(g.groups).filter((c) => g.groups[c] === n && c !== msg.code);
          g.role[msg.code] = grp.some((c) => g.role[c] === "teacher") ? "student" : "teacher";
        }
        await this.ctx.storage.put("live", this.live);
        this.broadcast();
        break;
      }
      case "gcMute": {
        const g = this.live && this.live.gc;
        if (!g || !CODE_RE.test(msg.code || "")) return;
        if (msg.on) g.muted[msg.code] = true; else delete g.muted[msg.code];
        await this.ctx.storage.put("live", this.live);
        break;
      }
      case "gcHide": {
        const g = this.live && this.live.gc;
        const m = g && g.msgs.find((x) => x.id === msg.id);
        if (!m) return;
        m.hidden = !!msg.on;
        await this.ctx.storage.put("live", this.live);
        break;
      }
      case "screenPage": {
        if (!this.live) return;
        const n = Math.max(0, Math.min(Number(msg.n) || 0, this.live.unlocked));
        if (this.live.screenPage === n) return;
        this.markScreenMove(n);
        this.live.screenPage = n;
        await this.ctx.storage.put("live", this.live);
        break;
      }
      default:
        return; // "refresh" and unknown messages change nothing
    }
    if (msg.t.startsWith("ask")) await this.setAlarms(); // the running question's time may have changed
    this.broadcast();
  }

  // the screen on the TV is about to change to page n: a page reached going on starts with its step by step text hidden,
  // a page reached going back shows all of it
  markScreenMove(n) {
    const L = this.live, pg = this.pages()[n];
    if (!L || !pg) return;
    const cur = L.screenPage ?? L.unlocked;
    L.steps = { ...(L.steps || {}), [pg.id]: { sid: this.stateNow(pg), n: n < cur ? 999 : 0 } };
  }
  // how many steps of each page's step by step text are showing: pages already passed show everything, pages not reached nothing
  stepMap() {
    const L = this.live, out = {};
    if (!L) return out;
    const pages = this.pages(), cur = Math.min(L.screenPage ?? L.unlocked, pages.length - 1);
    pages.forEach((pg, i) => {
      const e = (L.steps || {})[pg.id];
      out[pg.id] = i < cur ? 999 : i > cur ? 0 : e && e.sid === this.stateNow(pg) ? e.n : 0;
    });
    return out;
  }
  // the page's current state id ("" when it has none)
  stateNow(pg) {
    // greyed-out states (off) are skipped
    const all = Array.isArray(pg && pg.states) ? pg.states.filter(Boolean) : [], on = all.filter((x) => !x.off);
    const ids = (on.length ? on : all).map((x) => x.id);
    const want = (this.live.states || {})[pg && pg.id];
    return ids.includes(want) ? want : ids[0] || "";
  }
  // Questions set to appear by themselves: when their page is unlocked or their state starts, the first one not yet
  // asked shows on students' screens, read only, and waits for the teacher to start its timer. A running question ends.
  autoStage(pg, sid) {
    if (!pg || !this.live) return false;
    const bq = this.live.bq || {};
    const q = (pg.blocks || []).find((b) => b && b.type === "question" && b.auto && b.id && showsIn(b, sid) && !(bq[b.id] || []).length
      && !(this.live.ask && this.live.ask.blockId === b.id));
    if (!q) return false;
    this.live.staged = { blockId: q.id, pageId: pg.id };
    const a = this.live.ask;
    if (a) { if (a.paused) { a.paused = false; a.pausedAt = 0; } a.endsAt = Math.min(a.endsAt, Date.now()); this.live.askSet && (this.live.askSet.parts.length = this.live.askSet.i + 1); }
    return true;
  }

  async startPart(i) {
    const set = this.live.askSet;
    const p = set.parts[i];
    const now = Date.now();
    const id = rid(8);
    set.i = i;
    this.live.ask = { id, prompt: p.prompt, seconds: p.seconds, startedAt: now, endsAt: now + p.seconds * 1000,
      part: i + 1, parts: set.parts.length, allowSim: !!set.allowSim, paused: false, pausedAt: 0,
      imageId: p.imageId || "", sim: p.sim || "", ...(p.limit ? { limit: p.limit } : {}), ...(p.fbd ? { fbd: p.fbd } : {}) };
    let round = 0;
    if (p.blockId) {
      const bq = ((this.live.bq ||= {})[p.blockId] ||= []);
      bq.push(id); round = bq.length;
      Object.assign(this.live.ask, { blockId: p.blockId, pageId: p.pageId, options: p.options || [], round });
    }
    this.live.show = null; // a new question takes the middle of the screen
    this.qa[id] = {};
    const exit = set.exit ? await this.exitAdd(set.exit.itemId, set.exit.slot + "." + i, { qid: id, prompt: p.prompt, imageId: p.imageId || "", sim: p.sim || "" }) : "";
    this.qs.unshift({ id, prompt: p.prompt, seconds: p.seconds, startedAt: now, lesson: this.liveLesson ? this.liveLesson.title : "",
      block: this.live.periodName || "", part: i + 1, parts: set.parts.length, setId: set.setId, sessionId: this.live.sessionId,
      ...(exit ? { exit } : {}),
      ...(p.blockId ? { blockId: p.blockId, round, options: p.options || [] } : {}) });
    await this.trimQs();
    await this.ctx.storage.put("qs", this.qs);
    await this.ctx.storage.put("live", this.live);
  }

  // is this student in the block that is running? (no class running, or a class with no block set, counts as yes)
  // ---------------------------------------------------------------- group chat
  gcAliases(codes) {
    const all = [];
    for (const a of GC_ADJ) for (const n of GC_ANI) all.push(a + n);
    for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
    const out = {};
    codes.forEach((c, i) => { out[c] = all[i % all.length] + (i >= all.length ? String(Math.floor(i / all.length) + 1) : ""); });
    return out;
  }
  // only students who were signed in when the groups were made are in the chat; a student who signs in later is not added (the teacher marks them absent)
  // the writing time is over: each group's answers get a number (in a mixed order, so a number says nothing about who wrote it)
  gcStartChat() {
    const g = this.live.gc;
    g.phase = "chat"; g.chatEndsAt = Date.now() + g.chatSec * 1000;
    const by = {};
    for (const [c, n] of Object.entries(g.groups)) (by[n] ||= []).push(c);
    for (const [n, codes] of Object.entries(by)) {
      const list = codes.filter((c) => g.resp[c] && g.resp[c].text.trim());
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      g.order[n] = list;
    }
  }
  // peer review: every student who is in the class gets one classmate's response, never their own; responses are spread as evenly as possible
  gcAssign(g) {
    const authors = Object.keys(g.groups).filter((c) => g.resp[c] && g.resp[c].text.trim());
    const reviewers = Object.keys(g.groups);
    const shuf = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const load = Object.fromEntries(authors.map((a) => [a, 0]));
    g.assign = {};
    for (const r of shuf(reviewers.slice())) {
      const pool = authors.filter((a) => a !== r);
      if (!pool.length) continue;
      const min = Math.min(...pool.map((a) => load[a]));
      const pick = shuf(pool.filter((a) => load[a] === min))[0];
      g.assign[r] = pick; load[pick]++;
    }
  }
  async saveGcRev(msg, stu) {
    const g = this.gcStudent(stu, msg);
    if (!g || g.mode !== "peer" || g.phase !== "review" || !g.assign[stu.name] || Date.now() > g.phaseEndsAt + 5000) return;
    (g.rev ||= {})[stu.name] = { text: String(msg.text || "").slice(0, g.explainer ? 500 : 2000), at: Date.now(), done: !!msg.submit };
    await this.ctx.storage.put("live", this.live);
    this.broadcast({ teachersOnly: true });
  }
  gcFinish() {
    const g = this.live.gc;
    if (!g) return;
    g.phase = "ended"; g.endedAt = Date.now();
    (this.live.gcDone ||= []).push(g);
    this.live.gc = null;
  }
  // the group chat steps: write, talk (read everyone's answers), vote on the best answer, write a final version, vote on the final versions, result
  gcEnd(g) { return g.phase === "write" ? g.writeEndsAt : g.phase === "chat" ? g.chatEndsAt : g.phase === "result" ? 0 : g.phaseEndsAt; }
  gcNext() {
    const g = this.live.gc, now = Date.now();
    if (!g) return;
    if (g.mode === "ts") {
      if (g.phase === "chat") { g.phase = "result"; g.phaseEndsAt = 0; }
      else if (g.phase === "result") this.gcFinish();
      return;
    }
    if (g.mode === "wv") {
      // write/vote: when the writing time ends each group's responses are numbered in a mixed order (nobody's name shown) and the group votes
      if (g.phase === "write") { this.gcStartChat(); g.phase = "vote"; g.chatEndsAt = 0; g.phaseEndsAt = now + g.voteSec * 1000; }
      else if (g.phase === "vote" && g.revise) { g.phase = "revise"; g.phaseEndsAt = now + g.reviseSec * 1000; }
      else if (g.phase === "vote" || g.phase === "revise") { g.phase = "result"; g.phaseEndsAt = 0; }
      else if (g.phase === "result") this.gcFinish();
      return;
    }
    if (g.mode === "peer") {
      if (g.phase === "write") { g.phase = "review"; g.phaseEndsAt = now + g.reviewSec * 1000; this.gcAssign(g); }
      else if (g.phase === "review") { g.phase = "revise"; g.phaseEndsAt = now + g.reviseSec * 1000; }
      else if (g.phase === "revise") { g.phase = "result"; g.phaseEndsAt = 0; }
      else if (g.phase === "result") this.gcFinish();
      return;
    }
    if (g.phase === "write") this.gcStartChat();
    else if (g.phase === "chat") { g.phase = "vote"; g.phaseEndsAt = now + (g.voteSec || 60) * 1000; }
    else if (g.phase === "vote") { g.phase = "final"; g.phaseEndsAt = now + (g.finalSec || g.writeSec) * 1000; }
    else if (g.phase === "final") {
      g.phase = "fvote"; g.phaseEndsAt = now + (g.voteSec || 60) * 1000; g.forder = {};
      const by = {};
      for (const [c, n] of Object.entries(g.groups)) (by[n] ||= []).push(c);
      for (const [n, codes] of Object.entries(by)) {
        const list = codes.filter((c) => g.final[c] && g.final[c].text.trim());
        for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
        g.forder[n] = list;
      }
    }
    else if (g.phase === "fvote") { g.phase = "result"; g.phaseEndsAt = 0; }
    else if (g.phase === "result") this.gcFinish();
  }
  gcTally(g, votes, n) {
    const out = {};
    for (const [c, v] of Object.entries(votes || {})) if (g.groups[c] === n) out[v] = (out[v] || 0) + 1;
    return out;
  }
  async saveGcFinal(msg, stu) {
    const g = this.gcStudent(stu, msg);
    if (!g || (g.mode === "peer" || g.mode === "wv" ? g.phase !== "revise" : g.phase !== "final") || !g.groups[stu.name] || Date.now() > g.phaseEndsAt + 5000) return;
    (g.final ||= {})[stu.name] = { text: String(msg.text || "").slice(0, 2000), at: Date.now(), done: !!msg.submit };
    await this.ctx.storage.put("live", this.live);
    this.broadcast({ teachersOnly: true });
  }
  // a vote for an answer by its number (0: use ideas from several answers, first vote only); not for your own
  async saveGcVote(msg, stu) {
    const g = this.gcStudent(stu, msg);
    if (!g || (g.phase !== "vote" && g.phase !== "fvote")) return;
    const first = g.phase === "vote", n = g.groups[stu.name], list = (first ? g.order : g.forder || {})[n] || [];
    const v = Math.round(Number(msg.n));
    if (!Number.isFinite(v) || v < (first ? 0 : 1) || v > list.length || (v >= 1 && list[v - 1] === stu.name)) return;
    ((first ? (g.vote ||= {}) : (g.vote2 ||= {})))[stu.name] = v;
    await this.ctx.storage.put("live", this.live);
    this.broadcast();
  }
  // write/vote: upvote (or take back the upvote of) a response by its number; any number of responses, one vote each, never your own
  async saveGcUp(msg, stu) {
    const g = this.gcStudent(stu, msg);
    if (!g || g.mode !== "wv" || g.phase !== "vote" || Date.now() > g.phaseEndsAt + 5000) return;
    const list = (g.order || {})[g.groups[stu.name]] || [], v = Math.round(Number(msg.n));
    if (!Number.isFinite(v) || v < 1 || v > list.length || list[v - 1] === stu.name) return;
    const a = list[v - 1], mine = new Set((g.up ||= {})[stu.name] || []);
    if (msg.on) mine.add(a); else mine.delete(a);
    g.up[stu.name] = [...mine];
    await this.ctx.storage.put("live", this.live);
    this.broadcast();
  }
  gcStudent(stu, msg) {
    const g = this.live && this.live.gc;
    if (!stu || !g || g.phase === "ended" || !this.inBlock(stu) || !g.groups[stu.name]) return null;
    return g;
  }
  async saveGcResp(msg, stu) {
    const g = this.gcStudent(stu, msg);
    if (!g || g.phase !== "write" || Date.now() > g.writeEndsAt + 5000) return;
    g.resp[stu.name] = { text: String(msg.text || "").slice(0, 2000), at: Date.now(), done: !!msg.submit };
    await this.ctx.storage.put("live", this.live);
    this.broadcast({ teachersOnly: true });
  }
  async saveGcMsg(msg, stu) {
    const g = this.gcStudent(stu, msg);
    if (!g || g.mode === "wv" || !(g.mode === "ts" ? ["chat"] : ["chat", "vote", "fvote", "result"]).includes(g.phase) || g.muted[stu.name]) return;
    const turn = g.mode === "ts" && this.gcTurn(g, g.groups[stu.name]);
    if (turn && (g.role || {})[stu.name] !== "teacher") return;
    const text = String(msg.text || "").replace(/\s+/g, " ").trim().slice(0, turn ? 1500 : 300);
    if (!text) return;
    const now = Date.now(), last = (this._gcLast ||= {})[stu.name] || 0;
    if (now - last < 4800) return;
    this._gcLast[stu.name] = now;
    if (turn) (g.tDone ||= {})[g.groups[stu.name]] = true;   // the teacher's answer ends the teacher's turn: everyone in the group can reply now
    g.msgs.push({ id: rid(6), g: g.groups[stu.name], code: stu.name, text, at: now });
    if (g.msgs.length > GC_MAX_MSGS) g.msgs.splice(0, g.msgs.length - GC_MAX_MSGS);
    await this.ctx.storage.put("live", this.live);
    this.broadcast();
  }
  // "I don't understand something": the teacher sees who and what; the group only sees that someone does not (no name, no words)
  async saveGcConf(msg, stu) {
    const g = this.gcStudent(stu, msg);
    if (!g || g.phase === "ended") return;
    const now = Date.now(), last = (this._gcConf ||= {})[stu.name] || 0;
    if (now - last < 15000) return;
    this._gcConf[stu.name] = now;
    const n = g.groups[stu.name];
    g.conf.push({ id: rid(6), g: n, code: stu.name, text: String(msg.text || "").trim().slice(0, 300), at: now });
    g.msgs.push({ id: rid(6), g: n, sys: true, text: "Someone in your group does not understand something. Can anyone help explain?", at: now });
    await this.ctx.storage.put("live", this.live);
    this.broadcast();
  }
  // teacher/students: until the acting teacher has answered (or two minutes pass) only the teacher may write in the group
  gcTurn(g, n) { return g.mode === "ts" && g.phase === "chat" && !(g.tDone || {})[n] && Date.now() < g.tEnds; }
  // what one student may see of the group chat: their own group only, made-up names only
  gcFor(stu) {
    const g = this.live && this.live.gc;
    if (!g || !stu || !this.inBlock(stu) || g.phase === "ended" || !g.groups[stu.name]) return null;
    if (g.mode === "peer") {
      const me = stu.name, ph = g.phase, own = g.resp[me], rv = (g.rev || {})[me], fv = (g.final || {})[me];
      const out = { id: g.id, mode: "peer", explainer: !!g.explainer, intro: ph === "write" ? g.intro || "" : "", phase: ph, prompt: g.prompt, endsAt: this.gcEnd(g), alias: "", size: Object.keys(g.groups).length, muted: false, mine: { text: own ? own.text : "", done: !!(own && own.done) } };
      if (ph === "review") {
        const a = g.assign[me];
        out.reviewOf = a ? (g.resp[a] || {}).text || "" : null;   // null: there was nobody to give them
        out.mine = { text: rv ? rv.text : "", done: !!(rv && rv.done) };
      } else if (ph === "revise" || ph === "result") {
        out.orig = own ? own.text : "";
        out.reviews = Object.keys(g.assign).filter((r) => g.assign[r] === me && (g.rev || {})[r] && g.rev[r].text.trim()).map((r) => g.rev[r].text);
        out.mine = { text: fv ? fv.text : g.explainer ? "" : out.orig, done: !!(fv && fv.done) };   // an explainer's reply starts empty: it answers the question, it does not revise the answer
      }
      return out;
    }
    if (g.mode === "wv") {
      const n = g.groups[stu.name], ph = g.phase, own = g.resp[stu.name], mem = Object.keys(g.groups).filter((c) => g.groups[c] === n);
      const out = { id: g.id, mode: "wv", intro: ph === "write" ? g.intro || "" : "", phase: ph, prompt: g.prompt, endsAt: this.gcEnd(g), alias: "", size: mem.length, muted: false, mine: { text: own ? own.text : "", done: !!(own && own.done) }, ...(g.revise ? { revise: true } : {}) };
      if (g.revise && (ph === "revise" || ph === "result")) { const fv = (g.final || {})[stu.name]; out.orig = own ? own.text : ""; out.mine = { text: fv ? fv.text : out.orig, done: !!(fv && fv.done) }; }
      if (ph !== "write") {
        const ord = (g.order || {})[n] || [], mineUp = new Set((g.up || {})[stu.name] || []);
        out.resp = ord.map((c, i) => ({ n: i + 1, text: g.resp[c].text, mine: c === stu.name, up: mineUp.has(c),
          ...(ph === "result" || ph === "revise" ? { votes: mem.filter((v) => ((g.up || {})[v] || []).includes(c)).length } : {}) }));
      }
      return out;
    }
    if (g.mode === "ts") {
      const n = g.groups[stu.name], role = (g.role || {})[stu.name] || "student";
      const mem = Object.keys(g.groups).filter((c) => g.groups[c] === n);
      const turn = this.gcTurn(g, n);
      return { id: g.id, mode: "ts", intro: g.intro || "", phase: g.phase, prompt: g.prompt, endsAt: turn ? g.tEnds : this.gcEnd(g), turn, tEnds: g.tEnds, chatEnds: g.chatEndsAt, alias: stu.name, role, size: mem.length,
        members: mem.map((c) => ({ alias: c, role: (g.role || {})[c] || "student", mine: c === stu.name })), muted: !!g.muted[stu.name], mine: { text: "", done: false },
        msgs: g.msgs.filter((m) => m.g === n && !m.hidden).slice(-150).map((m) => ({ id: m.id, alias: m.code, role: (g.role || {})[m.code] || "student", text: m.text, mine: m.code === stu.name, at: m.at })) };
    }
    const n = g.groups[stu.name], alias = g.alias[stu.name];
    const mine = g.resp[stu.name];
    const members = Object.values(g.groups).filter((x) => x === n).length;
    const fin = (g.final || {})[stu.name], ph = g.phase;
    const out = { id: g.id, intro: ph === "write" ? g.intro || "" : "", phase: ph, prompt: g.prompt, endsAt: this.gcEnd(g), alias, size: members,
      mine: ph === "final" ? { text: fin ? fin.text : "", done: !!(fin && fin.done) } : { text: mine ? mine.text : "", done: !!(mine && mine.done) }, muted: !!g.muted[stu.name] };
    if (ph !== "write") {
      const finals = ph === "fvote" || ph === "result";
      const ord = finals ? (g.forder || {})[n] || [] : g.order[n] || [], src = finals ? g.final : g.resp;
      out.resp = ord.map((c, i) => ({ n: i + 1, text: src[c].text, mine: c === stu.name }));
      if (ph === "vote" || ph === "fvote") out.myVote = ((ph === "vote" ? g.vote : g.vote2) || {})[stu.name] ?? null;
      if (ph === "final") out.tally = this.gcTally(g, g.vote, n);
      if (ph === "result") out.tally = this.gcTally(g, g.vote2, n);
    }
    if (["chat", "vote", "fvote", "result"].includes(ph)) {
      out.msgs = g.msgs.filter((m) => m.g === n && !m.hidden).slice(-150).map((m) => m.sys ? { id: m.id, sys: true, text: m.text, at: m.at }
        : { id: m.id, alias: g.alias[m.code] || "", text: m.text, mine: m.code === stu.name, at: m.at });
    }
    return out;
  }

  inBlock(stu) {
    return !this.live || !this.live.periodId || (!!stu && stu.periodId === this.live.periodId);
  }

  // A student's written answer. Saved as they type; accepted until time runs out (plus a few seconds for slow networks).
  async saveAsk(msg, stu) {
    const a = this.live && this.live.ask;
    if (!stu || !a || msg.qid !== a.id || !this.inBlock(stu)) return;
    if (!a.paused && Date.now() > a.endsAt + 5000) return;
    await this.loadQA(a.id);
    // typing again after submitting means the answer is being changed, so it is not "submitted" until they press Submit again
    this.qa[a.id][stu.name] = { text: String(msg.text || "").slice(0, a.limit || 5000), at: Date.now(), done: !!msg.submit };
    await this.ctx.storage.put("qa:" + a.id, this.qa[a.id]);
    // if this student's answer is on display, the screens need the new wording
    const sh = this.live.show;
    this.broadcast({ teachersOnly: !(sh && sh.qid === a.id && sh.codes.includes(stu.name)) });
  }

  // Questions that run on their own (mode "student") are answered at each student's own pace, in a side panel.
  // Each part gets its own saved question (so it shows in the Questions list) the first time anyone answers it.
  spId(pageId, qid, idx) {
    return "s" + [this.live.sessionId, pageId, qid, idx].join("_").replace(/[^a-z0-9_]/gi, "").slice(0, 70);
  }
  spQuestions() {
    const out = [];
    if (!this.live) return out;
    for (const pg of this.pages().slice(0, this.live.unlocked + 1)) {
      for (const q of this.pageQs(pg)) if (q && q.mode === "student" && Array.isArray(q.parts) && q.parts.length) out.push({ pg, q });
    }
    return out;
  }
  // questions that belong to a page: those in plan items that go to it
  pageQs(pg) {
    const out = [];
    for (const it of (this.live && this.live.plan) || []) if (it.pageId === pg.id) out.push(...(it.questions || []));
    return out;
  }
  async saveSp(msg, stu, submit, sid) {
    if (!stu || !this.live || !this.inBlock(stu)) return;
    const hit = this.spQuestions().find((x) => x.pg.id === msg.pageId && x.q.id === msg.qid);
    const idx = Number(msg.idx);
    if (!hit || !Number.isInteger(idx) || idx < 0 || idx >= hit.q.parts.length) return;
    const prompt = String(hit.q.parts[idx].prompt || "").trim();
    if (!prompt) return;
    const id = this.spId(hit.pg.id, hit.q.id, idx);
    await this.loadQA(id);
    const cur = this.qa[id][stu.name];
    if (cur && cur.done) return; // submitted answers are final
    if (!this.qs.some((q) => q.id === id)) {
      const exitItem = (this.live.plan || []).find((x) => isExitItem(x) && (x.questions || []).includes(hit.q));
      const part = hit.q.parts[idx];
      const exit = exitItem ? await this.exitAdd(exitItem.id, hit.q.id + "." + idx, { qid: id, prompt: prompt.slice(0, 2000), imageId: part.imageId || "", sim: part.sim || "" }) : "";
      this.qs.unshift({ id, prompt: prompt.slice(0, 2000), seconds: 0, startedAt: Date.now(), lesson: this.liveLesson ? this.liveLesson.title : "",
        block: this.live.periodName || "", part: idx + 1, parts: hit.q.parts.length, setId: "", sp: true, sessionId: this.live.sessionId, ...(exit ? { exit } : {}) });
      await this.trimQs();
      await this.ctx.storage.put("qs", this.qs);
    }
    this.qa[id][stu.name] = { text: String(msg.text || "").slice(0, 5000), at: Date.now(), done: !!submit };
    await this.ctx.storage.put("qa:" + id, this.qa[id]);
    this.broadcast({ teachersOnly: true });
    if (submit) this.sendToStudent(sid);
  }
  // this student's saved answers to the self-paced questions: "questionId.partIndex" -> { text, done, at }
  spMine(stu) {
    const out = {};
    if (!stu) return out;
    for (const { pg, q } of this.spQuestions()) {
      q.parts.forEach((_, i) => {
        const a = (this.qa[this.spId(pg.id, q.id, i)] || {})[stu.name];
        if (a) out[q.id + "." + i] = { text: a.text, done: !!a.done, at: a.at };
      });
    }
    return out;
  }
  // how many students have answered / submitted each part (for the teacher)
  // a student's clock on a self-starting question began: keep the latest start, so the teacher knows when the last clock runs out
  async noteSpStart(msg, stu) {
    if (!stu || !this.live || !this.inBlock(stu)) return;
    const hit = this.spQuestions().find((x) => x.pg.id === msg.pageId && x.q.id === msg.qid);
    const idx = Number(msg.idx);
    if (!hit || !Number.isInteger(idx) || idx < 0 || idx >= hit.q.parts.length) return;
    const id = this.spId(hit.pg.id, hit.q.id, idx);
    const at = Math.min(Number(msg.at) || Date.now(), Date.now());
    const last = (this.live.spLast ||= {});
    if ((last[id] || 0) >= at) return;
    last[id] = at;
    await this.ctx.storage.put("live", this.live);
    this.broadcast({ teachersOnly: true });
  }
  // ---- data tables: a "table" block on a lesson page, filled in by each student (typed, or sent by the sim) and graphed on their screen
  // every table block of the running lesson: { pg, i (page number from 0), b, cols }
  tableBlocks() {
    const out = [];
    this.pages().forEach((pg, i) => { for (const b of (pg && pg.blocks) || []) if (b && b.type === "table" && /^[A-Za-z0-9_-]{1,40}$/.test(b.id || "")) out.push({ pg, i, b, cols: b.entry === "trials" ? 2 : Math.max(2, Math.min(DT_MAX_COLS, Array.isArray(b.cols) ? b.cols.length : 2)) }); });
    return out;
  }
  // one student's table, saved as they type: at most 10 rows of 2 to 4 short number cells, and the labels they typed for the axes
  async saveTable(msg, stu) {
    if (!stu || !this.live || !this.liveLesson || !this.inBlock(stu)) return;
    const hit = this.tableBlocks().find((x) => x.pg.id === msg.pageId && x.b.id === msg.id && x.i <= this.live.unlocked);
    if (!hit) return;
    const cell = (v) => String(v == null ? "" : v).replace(/[^0-9eE.+-]/g, "").slice(0, DT_CELL);
    let rows = (Array.isArray(msg.rows) ? msg.rows : []).slice(0, DT_MAX_ROWS).map((r) => {
      const row = Array.isArray(r) ? r : [];
      return Array.from({ length: hit.cols }, (_, k) => cell(row[k]));
    });
    const prev = (this.tbl && this.tbl[hit.b.id] && this.tbl[hit.b.id][stu.name]) || {};
    const extra = {};
    if (hit.b.entry === "trials") {
      // trials in order: the student types every cell of a trial. A trial opens when the one before it is saved
      // (a Save of trial i needs trials 0..i filled in). The open count only goes up: editing a saved entry never closes anything.
      const n = dtTrialN(hit.b);
      rows = Array.from({ length: n }, (_, i) => rows[i] || Array.from({ length: hit.cols }, () => ""));
      let u = Math.max(1, Math.min(n, Number(prev.u) || 1)), done = !!prev.done;
      const si = Number.isInteger(msg.save) ? msg.save : -1;
      if (si >= 0 && si < n && rows.slice(0, si + 1).every((r) => r.every((v) => v !== ""))) { if (si === n - 1) done = true; u = Math.max(u, Math.min(n, si + 2)); }
      for (let i = u; i < n; i++) rows[i] = rows[i].map(() => ""); // a trial that isn't open holds nothing
      extra.u = u; extra.done = done;
    }
    const ax = msg.ax && typeof msg.ax === "object" ? msg.ax : {};
    const label = (v) => String(v == null ? "" : v).replace(/\s+/g, " ").slice(0, DT_NAME);
    ((this.tbl ||= {})[hit.b.id] ||= {})[stu.name] = { rows, ax: { x: label(ax.x), y: label(ax.y) }, line: !!msg.line, at: Date.now(), ...extra };
    await this.ctx.storage.put("tbl:" + this.live.sessionId, this.tbl);
  }
  // this student's tables: block id -> { rows, ax, line }
  tblMine(stu) {
    const out = {};
    if (!stu || !this.live) return out;
    for (const [id, byCode] of Object.entries(this.tbl || {})) { const m = byCode[stu.name]; if (m) out[id] = { rows: m.rows, ax: m.ax, line: !!m.line, ...(m.u ? { u: m.u, done: !!m.done } : {}) }; }
    return out;
  }
  // every table of the running lesson with every student's rows (teacher only). onlyFilled: leave out tables nobody touched.
  tablesList(onlyFilled) {
    if (!this.live || !this.liveLesson) return [];
    const out = [];
    for (const { pg, i, b } of this.tableBlocks()) {
      if (i > this.live.unlocked) continue;
      const students = this.tbl && this.tbl[b.id] ? this.tbl[b.id] : {};
      if (onlyFilled && !Object.values(students).some((m) => m.rows.some((r) => r.some((c) => c)))) continue;
      out.push({ pageId: pg.id, page: i + 1, id: b.id, title: String(b.title || "").slice(0, 80), cols: (Array.isArray(b.cols) ? b.cols : []).slice(0, DT_MAX_COLS).map((c) => String(c || "").slice(0, DT_NAME)),
        entry: b.entry === "sim" ? "sim" : b.entry === "trials" ? "trials" : "student", axes: b.axes === "student" ? "student" : "auto", students });
    }
    return out;
  }
  // ---- self-paced lessons: one student works through a lesson alone (no class running, no teacher), saved under their login.
  // Stored per lesson and student code: { step, reached, finished, ans: { blockId: { text, done, at } }, tbl: { blockId: { rows, ax, line, u, done, at } }, at }
  selfEmpty() { return { step: 0, reached: 0, finished: false, ans: {}, tbl: {}, at: 0 }; }
  async selfGet(lessonId, stu) {
    const l = /^[a-z0-9]{1,20}$/.test(lessonId) ? await this.ctx.storage.get("lesson:" + lessonId) : null;
    if (!l) return json({ error: "That lesson was not found." }, 404);
    const progress = { ...this.selfEmpty(), ...((await this.ctx.storage.get("self:" + lessonId + ":" + stu.name)) || {}) };
    return json({ id: lessonId, title: l.title, pages: l.pages || [], progress });
  }
  async selfSave(b, stu) {
    const id = String(b.lesson || "");
    const l = /^[a-z0-9]{1,20}$/.test(id) ? await this.ctx.storage.get("lesson:" + id) : null;
    if (!l) return json({ error: "That lesson was not found." }, 404);
    const key = "self:" + id + ":" + stu.name;
    const p = { ...this.selfEmpty(), ...((await this.ctx.storage.get(key)) || {}) };
    const blocks = (l.pages || []).flatMap((pg) => (pg && pg.blocks) || []).filter((x) => x && /^[A-Za-z0-9_-]{1,40}$/.test(x.id || ""));
    const num = (v) => Math.max(0, Math.min(500, parseInt(v, 10) || 0));
    if (b.kind === "pos") {
      p.step = num(b.step);
      p.reached = Math.max(p.reached, num(b.reached));
      if (b.finished) p.finished = true;
    } else if (b.kind === "ans") {
      const q = blocks.find((x) => x.id === b.blockId && x.type === "question" && x.kind !== "gc");
      if (!q) return json({ error: "no such question" }, 400);
      const cur = p.ans[q.id] || { text: "", done: false };
      p.ans[q.id] = { text: String(b.text == null ? "" : b.text).slice(0, MAX_ANSWER), done: !!(cur.done || b.submit), at: Date.now() };
    } else if (b.kind === "tbl") {
      const t = blocks.find((x) => x.id === b.id && x.type === "table");
      if (!t) return json({ error: "no such table" }, 400);
      const cols = t.entry === "trials" ? 2 : Math.max(2, Math.min(DT_MAX_COLS, Array.isArray(t.cols) ? t.cols.length : 2));
      const cell = (v) => String(v == null ? "" : v).replace(/[^0-9eE.+-]/g, "").slice(0, DT_CELL);
      let rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, DT_MAX_ROWS).map((r) => { const row = Array.isArray(r) ? r : []; return Array.from({ length: cols }, (_, k) => cell(row[k])); });
      const prev = p.tbl[t.id] || {};
      const extra = {};
      if (t.entry === "trials") {
        // the same rule as in class: a trial opens when the one before it is saved, and the open count only goes up
        const n = dtTrialN(t);
        rows = Array.from({ length: n }, (_, i) => rows[i] || Array.from({ length: cols }, () => ""));
        let u = Math.max(1, Math.min(n, Number(prev.u) || 1)), done = !!prev.done;
        const si = Number.isInteger(b.save) ? b.save : -1;
        if (si >= 0 && si < n && rows.slice(0, si + 1).every((r) => r.every((v) => v !== ""))) { if (si === n - 1) done = true; u = Math.max(u, Math.min(n, si + 2)); }
        for (let i = u; i < n; i++) rows[i] = rows[i].map(() => "");
        extra.u = u; extra.done = done;
      }
      const ax = b.ax && typeof b.ax === "object" ? b.ax : {};
      const label = (v) => String(v == null ? "" : v).replace(/\s+/g, " ").slice(0, DT_NAME);
      p.tbl[t.id] = { rows, ax: { x: label(ax.x), y: label(ax.y) }, line: !!b.line, at: Date.now(), ...extra };
    } else return json({ error: "bad request" }, 400);
    p.at = Date.now();
    await this.ctx.storage.put(key, p);
    return json({ ok: true, progress: p });
  }
  // the teacher: every student's work on one self-paced lesson
  async selfResults(lessonId) {
    const id = /^[a-z0-9]{1,20}$/.test(lessonId) ? lessonId : "";
    const l = id ? await this.ctx.storage.get("lesson:" + id) : null;
    if (!l) return { error: "not found" };
    const all = await this.ctx.storage.list({ prefix: "self:" + id + ":" });
    const students = [];
    for (const [k, v] of all) students.push({ code: k.slice(("self:" + id + ":").length), ...v });
    students.sort((a, c) => a.code.localeCompare(c.code));
    return { id, title: l.title, pages: l.pages || [], students };
  }
  // ---- questions inside a sim (Sim editor). Storage simq:<lesson>:<sim>:<code> = { periodId, answers: {qid: {a, i?, at}}, events: {name: at} }
  async simqSetup(simId, lessonId) { // the active setup of a sim, only when the teacher chose this lesson for it and it has questions
    if (!/^[a-z0-9]{1,24}$/.test(simId) || !/^[a-z0-9]{1,20}$/.test(lessonId)) return null;
    const rec = await this.ctx.storage.get("simset:" + simId);
    const u = rec && rec.setups.find((x) => x.id === rec.active);
    return u && u.questions && u.questions.length ? u : null; // a sim's questions belong to the sim: they show wherever it runs in a lesson
  }
  async simqGet(url) {
    const sim = url.searchParams.get("sim") || "", lesson = url.searchParams.get("lesson") || "";
    const u = await this.simqSetup(sim, lesson);
    if (!u) return json({ questions: [] });
    const stu = this.studentFrom(url.searchParams.get("stoken"));
    const mine = stu ? (await this.ctx.storage.get("simq:" + lesson + ":" + sim + ":" + stu.name)) || {} : {};
    const answers = {};
    for (const [k, v] of Object.entries(mine.answers || {})) answers[k] = { a: v.a };
    return json({ questions: u.questions.map((q) => ({ id: q.id, text: q.text, kind: q.kind, choices: q.choices, when: q.when, wait: q.wait || 0, show: q.show === "popup" ? "popup" : "panel", unlock: q.unlock })), answers, events: mine.events || {}, signedIn: !!stu });
  }
  async simqPost(b) {
    const stu = this.studentFrom(b && b.stoken);
    if (!stu) return json({ error: "not signed in" }, 401);
    const sim = String(b.sim || ""), lesson = String(b.lesson || "");
    const u = await this.simqSetup(sim, lesson);
    if (!u) return json({ error: "These questions are not turned on for this lesson." }, 400);
    const key = "simq:" + lesson + ":" + sim + ":" + stu.name;
    const rec = (await this.ctx.storage.get(key)) || { periodId: stu.periodId, answers: {}, events: {} };
    rec.periodId = stu.periodId;
    if (b.kind === "event") {
      const name = String(b.name || "");
      if (!/^[A-Za-z][\w-]{0,39}$/.test(name)) return json({ error: "bad event" }, 400);
      if (!rec.events[name] && Object.keys(rec.events).length < 60) { rec.events[name] = Date.now(); await this.ctx.storage.put(key, rec); }
      return json({ ok: true });
    }
    const q = u.questions.find((x) => x.id === b.qid);
    if (!q) return json({ error: "That question is not there." }, 400);
    if (rec.answers[q.id]) return json({ ok: true, already: true }); // a submitted answer is kept as it was
    if (q.when && q.when.type === "manual" && this.live && this.live.lessonId === lesson) { // the teacher's button starts it, then the wait runs
      const at = (this.live.simTrig || {})[q.id];
      if (!at) return json({ error: "That question has not been opened yet." }, 400);
      if (Date.now() < at + (q.wait || 0) * 1000 - 1500) return json({ error: "Wait for the timer to finish." }, 400);
    }
    let ans;
    if (q.kind === "choice") {
      const i = Number(b.a);
      if (!Number.isInteger(i) || i < 0 || i >= q.choices.length) return json({ error: "Pick a choice first." }, 400);
      ans = { a: q.choices[i], i, at: Date.now() };
    } else {
      const t = String(b.a || "").trim().slice(0, 2000);
      if (!t) return json({ error: "Write an answer first." }, 400);
      ans = { a: t, at: Date.now() };
    }
    rec.answers[q.id] = ans;
    await this.ctx.storage.put(key, rec);
    return json({ ok: true });
  }
  // teacher: every student's answers to the sim questions of one lesson, grouped by sim
  async simqAnswers(lessonId) {
    if (!/^[a-z0-9]{1,20}$/.test(lessonId)) return { sims: [] };
    const sims = ((await this.ctx.storage.get("sims")) || []);
    const all = await this.ctx.storage.list({ prefix: "simq:" + lessonId + ":" });
    const inLesson = JSON.stringify(((await this.ctx.storage.get("lesson:" + lessonId)) || {}).pages || []);
    const out = [];
    for (const [simId, name] of sims.map((x) => [x.id, x.name])) {
      const rec = await this.ctx.storage.get("simset:" + simId);
      const u = rec && rec.setups.find((x) => x.id === rec.active);
      if (!u || !u.questions || !u.questions.length) continue;
      if (!inLesson.includes("/sim/" + simId) && ![...all.keys()].some((k) => k.startsWith("simq:" + lessonId + ":" + simId + ":"))) continue; // only sims on this lesson's pages (or with answers from it)
      const pre = "simq:" + lessonId + ":" + simId + ":";
      const students = [];
      for (const [k, v] of all) if (k.startsWith(pre)) students.push({ code: k.slice(pre.length), periodId: v.periodId, answers: v.answers || {} });
      students.sort((a, c) => a.code.localeCompare(c.code));
      out.push({ simId, name, setup: u.name, questions: u.questions.map((q) => ({ id: q.id, text: q.text, kind: q.kind })), students });
    }
    return { sims: out };
  }

  // a sim on a lesson page reported an event (e.g. "level2Done"): remember it for the teacher's progress table
  async noteSimEvent(msg, stu) {
    if (!stu || !this.live || !this.inBlock(stu)) return;
    const name = String(msg.name || "");
    if (!/^[A-Za-z][\w-]{0,40}$/.test(name) || !this.pages().some((pg) => pg.id === msg.pageId)) return;
    const mine = ((this.sev ||= {})[stu.name] ||= {});
    const pg = (mine[msg.pageId] ||= {});
    if (pg[name] || Object.keys(pg).length >= 40) return;
    pg[name] = Date.now();
    await this.ctx.storage.put("sev:" + this.live.sessionId, this.sev);
    this.broadcast({ teachersOnly: true });
  }
  // Leaderboard: one best (lowest) time per student per sim, one gamer tag per student for every sim. Keys: bt:<sim>:<code>,
  // gtag:<code>, gtagidx (lowercase tag -> code, so a tag belongs to one student), btidx (sim slug -> name).
  async boardRequest(body, stu) {
    const kind = body.kind, d = body.data && typeof body.data === "object" ? body.data : {};
    const name = String(d.sim || "").replace(/\s+/g, " ").trim().slice(0, 60), slug = simSlug(name);
    if (!slug || (kind !== "best-time" && kind !== "get-board")) return { classlive: "board", error: true };
    const st = this.ctx.storage, code = stu.name, key = "bt:" + slug + ":" + code;
    let tag = (await st.get("gtag:" + code)) || "";
    if (kind === "best-time") {
      // a gamer tag is chosen once, and no two students share one
      const want = typeof d.tag === "string" ? d.tag.replace(/\s+/g, " ").trim() : "";
      if (want && !tag && TAG_OK.test(want)) {
        const idx = (await st.get("gtagidx")) || {};
        if (!idx[want.toLowerCase()]) { idx[want.toLowerCase()] = code; tag = want; await st.put("gtagidx", idx); await st.put("gtag:" + code, tag); }
      }
      const t = Number(d.time), now = Date.now();
      this.btLast ||= {};
      const lk = slug + "|" + code;
      if (Number.isFinite(t) && t >= BEST_MIN && t <= BEST_MAX && now - (this.btLast[lk] || 0) >= BEST_GAP_MS) {
        this.btLast[lk] = now;
        const rec = (await st.get(key)) || { code, best: null, runs: 0 };
        rec.runs++; rec.at = now; rec.periodId = stu.periodId || null;
        if (rec.best === null || t < rec.best) rec.best = Math.round(t * 100) / 100;
        await st.put(key, rec);
        const bi = (await st.get("btidx")) || {};
        if (bi[slug] !== name && Object.keys(bi).length < 100) { bi[slug] = name; await st.put("btidx", bi); }
      }
    }
    // the board: students with a tag and a time, fastest first, shown by tag only
    const tags = new Map([...(await st.list({ prefix: "gtag:" })).entries()].map(([k, v]) => [k.slice(5), v]));
    const all = [...(await st.list({ prefix: "bt:" + slug + ":" })).values()].filter((r) => r.best !== null && tags.has(r.code))
      .sort((a, b) => a.best - b.best || (a.at || 0) - (b.at || 0));
    const rows = all.slice(0, 10).map((r) => ({ tag: tags.get(r.code), best: r.best, me: r.code === code }));
    const at = all.findIndex((r) => r.code === code);
    return { classlive: "board", rows, you: at >= 0 ? { rank: at + 1, best: all[at].best, tag } : null, tag, total: all.length };
  }
  // teacher: the sims with times, or one sim's students (gamer tag, best time, number of runs)
  async bestTimes(slug) {
    const st = this.ctx.storage, idx = (await st.get("btidx")) || {};
    const sims = Object.entries(idx).map(([id, name]) => ({ id, name }));
    if (!slug || !idx[slug]) return { sims, sim: null, rows: [] };
    const tags = new Map([...(await st.list({ prefix: "gtag:" })).entries()].map(([k, v]) => [k.slice(5), v]));
    const rows = [...(await st.list({ prefix: "bt:" + slug + ":" })).values()].map((r) => ({ code: r.code, tag: tags.get(r.code) || "", best: r.best, runs: r.runs, at: r.at, periodId: r.periodId }));
    return { sims, sim: { id: slug, name: idx[slug] }, rows };
  }
  // teacher: take one student's time on a sim and their gamer tag away, so they pick a new tag
  async bestTimesRemove(b) {
    const st = this.ctx.storage, slug = simSlug(b.sim), code = String(b.code || "").slice(0, 40);
    if (!slug || !code) return { ok: false };
    await st.delete("bt:" + slug + ":" + code);
    const tag = await st.get("gtag:" + code);
    if (tag) {
      await st.delete("gtag:" + code);
      const idx = (await st.get("gtagidx")) || {};
      if (idx[tag.toLowerCase()] === code) { delete idx[tag.toLowerCase()]; await st.put("gtagidx", idx); }
    }
    return { ok: true };
  }
  // teacher: clear a sim's times for one class (periodId) or everyone (no periodId); gamer tags stay
  async bestTimesClear(b) {
    const st = this.ctx.storage, slug = simSlug(b.sim);
    if (!slug) return { ok: false, n: 0 };
    const gone = [];
    for (const [k, r] of await st.list({ prefix: "bt:" + slug + ":" })) if (!b.periodId || r.periodId === b.periodId) gone.push(k);
    for (let i = 0; i < gone.length; i += 100) await st.delete(gone.slice(i, i + 100));
    return { ok: true, n: gone.length };
  }
  // A sim reported a wrong answer or a finished question. Kept per student, per sim, across classes, so the teacher can see
  // progress and what is missed. Only the login code is stored (see docs/sim-events.md).
  async saveSimReport(msg, stu) {
    if (!stu || (msg.kind !== "wrong-answer" && msg.kind !== "question-done")) return;
    const d = msg.data && typeof msg.data === "object" ? msg.data : {};
    const simName = String(d.sim || "").replace(/\s+/g, " ").trim().slice(0, 60);
    const slug = simName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
    const q = Math.floor(Number(d.question));
    if (!slug || !(q >= 1 && q <= 99)) return;
    const txt = (v, n) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n);
    const key = "sp:" + slug + ":" + stu.name;
    const now = Date.now();
    const rec = (await this.ctx.storage.get(key)) || { code: stu.name, runs: [], concepts: {}, mis: {}, qWrong: {}, qDone: {}, recent: [] };
    rec.periodId = stu.periodId || null;
    rec.last = now;
    if (msg.kind === "wrong-answer") {
      const concept = txt(d.concept, 80) || "Other", mis = txt(d.misconception, 200) || "Other";
      const bump = (o, k, max) => { if (o[k] || Object.keys(o).length < max) o[k] = (o[k] || 0) + 1; };
      bump(rec.concepts, concept, 20); bump(rec.mis, mis, 40); bump(rec.qWrong, String(q), 99);
      rec.recent.unshift({ at: now, q, step: Math.min(9, Math.max(1, Math.floor(Number(d.step)) || 1)), attempt: Math.min(9, Math.max(1, Math.floor(Number(d.attempt)) || 1)), choice: txt(d.choice, 120), concept, mis });
      rec.recent.length = Math.min(rec.recent.length, 50);
    } else {
      const total = Math.min(99, Math.max(q, Math.floor(Number(d.total)) || q));
      let cur = rec.runs[rec.runs.length - 1];
      // a new run starts when this question is already in the current run, or the current run is finished
      if (!cur || cur.fin || cur.q[q] !== undefined) { cur = { at: now, q: {}, total }; rec.runs.push(cur); if (rec.runs.length > 20) rec.runs.shift(); }
      cur.total = total; cur.upd = now;
      cur.q[q] = d.clean === true ? 1 : d.shown === true ? 2 : 0; // 1 clean, 0 a mistake, 2 a mistake and the answers were shown
      if (Object.keys(cur.q).length >= total) cur.fin = 1;
      const qd = (rec.qDone[q] ||= { n: 0, c: 0 });
      qd.n++; if (d.clean === true) qd.c++;
    }
    await this.ctx.storage.put(key, rec);
    const idx = (await this.ctx.storage.get("spidx")) || {};
    if (idx[slug] !== simName && Object.keys(idx).length < 100) { idx[slug] = simName; await this.ctx.storage.put("spidx", idx); }
  }
  // teacher: the sims that have reports, or one sim's records
  async simProgress(slug) {
    const idx = (await this.ctx.storage.get("spidx")) || {};
    const sims = Object.entries(idx).map(([id, name]) => ({ id, name }));
    if (!slug || !idx[slug]) return { sims, sim: null, students: [] };
    const all = await this.ctx.storage.list({ prefix: "sp:" + slug + ":" });
    return { sims, sim: { id: slug, name: idx[slug] }, students: [...all.values()] };
  }
  spCounts() {
    const out = {};
    for (const { pg, q } of this.spQuestions()) {
      q.parts.forEach((_, i) => {
        const a = this.qa[this.spId(pg.id, q.id, i)] || {};
        const v = Object.values(a);
        const sid = this.spId(pg.id, q.id, i), last = (this.live.spLast || {})[sid] || 0;
        out[q.id + "." + i] = { n: v.length, done: v.filter((x) => x.done).length, qid: sid,
          // when the last student's clock on this part runs out
          ends: last ? last + (Number(q.parts[i].min) || 3) * 60000 + ((this.live.spExtra || {})[q.id] || 0) * 1000 : 0,
          prompt: String(q.parts[i].prompt || "").replace(/\*+/g, "").slice(0, 120), part: i + 1, parts: q.parts.length };
      });
    }
    return out;
  }

  // ---------------------------------------------------------------- exit tickets
  // One record for each exit ticket in each class: "exit:<session>_<plan item>" = { id, sessionId, periodId, at, slots }.
  // A slot is one question part; it lists every saved question (qa:<qid>) it was sent as. Class answers stay in those,
  // so they are never overwritten. What is answered later is kept apart: "xtry:<ticket>:<code>:<n>" for each attempt,
  // "xdraft:<ticket>:<code>" for the one being typed.
  async exitAdd(itemId, slotKey, q) {
    const L = this.live;
    const id = (L.sessionId + "_" + itemId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);
    const t = (await this.ctx.storage.get("exit:" + id)) || { id, sessionId: L.sessionId, periodId: L.periodId || "", at: Date.now(), slots: [] };
    let slot = t.slots.find((x) => x.key === slotKey);
    if (!slot) t.slots.push((slot = { key: slotKey, qids: [] }));
    Object.assign(slot, { prompt: q.prompt, imageId: q.imageId, sim: q.sim });
    if (!slot.qids.includes(q.qid)) slot.qids.push(q.qid);
    await this.ctx.storage.put("exit:" + id, t);
    return id;
  }
  async exitAll() { return [...(await this.ctx.storage.list({ prefix: "exit:" })).values()]; }
  // the saved question list keeps the newest 500; answers to exit tickets are kept, because students still see them
  async trimQs() {
    if (this.qs.length > 500) for (const old of this.qs.splice(500)) if (!old.exit) await this.ctx.storage.delete("qa:" + old.id);
  }
  async exitWipe(tid) {
    for (const prefix of ["xtry:" + tid + ":", "xdraft:" + tid + ":"]) for (const k of (await this.ctx.storage.list({ prefix })).keys()) await this.ctx.storage.delete(k);
    await this.ctx.storage.delete("exit:" + tid);
  }
  async exitDropSession(sessionId) {
    for (const t of await this.exitAll()) if (t.sessionId === sessionId) await this.exitWipe(t.id);
  }
  async exitDropQuestion(qid) {
    for (const t of await this.exitAll()) {
      const i = t.slots.findIndex((x) => x.qids.includes(qid));
      if (i < 0) continue;
      const slot = t.slots[i];
      slot.qids = slot.qids.filter((x) => x !== qid);
      if (slot.qids.length) { await this.ctx.storage.put("exit:" + t.id, t); continue; }
      // the whole question goes: attempts lose that answer too, so the others stay beside their own questions
      t.slots.splice(i, 1);
      if (!t.slots.length) { await this.exitWipe(t.id); continue; }
      await this.ctx.storage.put("exit:" + t.id, t);
      for (const prefix of ["xtry:" + t.id + ":", "xdraft:" + t.id + ":"]) for (const [k, v] of await this.ctx.storage.list({ prefix })) { delete v.answers[slot.key]; await this.ctx.storage.put(k, v); }
    }
  }
  // this student's answer in class to one slot: the latest one with something written
  async exitClassAnswer(slot, code) {
    for (let i = slot.qids.length - 1; i >= 0; i--) {
      const a = (await this.loadQA(slot.qids[i]))[code];
      if (a && String(a.text || "").trim()) return a;
    }
    return null;
  }
  async exitTries(tid, code) { return [...(await this.ctx.storage.list({ prefix: "xtry:" + tid + ":" + code + ":" })).values()]; }
  // the draft becomes a finished attempt
  async exitFinish(tid, code, d) {
    await this.ctx.storage.put("xtry:" + tid + ":" + code + ":" + String(d.n).padStart(6, "0"), { n: d.n, at: d.endsAt ? Math.min(Date.now(), d.endsAt) : Date.now(), first: !!d.first, answers: d.answers });
    await this.ctx.storage.delete("xdraft:" + tid + ":" + code);
  }
  // the draft being typed; a timed one whose time has run out is finished with whatever was saved
  async exitDraft(tid, code) {
    const d = await this.ctx.storage.get("xdraft:" + tid + ":" + code);
    if (d && d.endsAt && Date.now() > d.endsAt + EXIT_LATE_MS) { await this.exitFinish(tid, code, d); return null; }
    return d || null;
  }
  exitVisible(t, stu) {
    return (!t.periodId || t.periodId === stu.periodId) && !(this.live && this.live.sessionId === t.sessionId); // today's shows once class is over
  }
  // what one student may see of one ticket
  async exitView(t, stu) {
    const code = stu.name, draft = await this.exitDraft(t.id, code), tries = await this.exitTries(t.id, code);
    const inClass = [];
    for (const s of t.slots) inClass.push(await this.exitClassAnswer(s, code));
    const answeredInClass = inClass.some(Boolean);
    const first = !answeredInClass ? tries.find((x) => x.first) : null; // a student who missed it: that attempt is their original
    const row = (a) => t.slots.map((s) => String(a.answers[s.key] || ""));
    return {
      id: t.id, at: t.at,
      answered: answeredInClass || !!first,
      qs: t.slots.map((s, i) => {
        const a = inClass[i];
        return { prompt: s.prompt, imageId: s.imageId || "", sim: s.sim || "", text: a ? a.text : first ? String(first.answers[s.key] || "") : "" };
      }),
      retakes: tries.filter((x) => x !== first).map((x) => ({ at: x.at, answers: row(x) })),
      draft: draft ? { endsAt: draft.endsAt, answers: row(draft) } : null,
    };
  }
  async exitList(stu) {
    const mine = (await this.exitAll()).filter((t) => this.exitVisible(t, stu)).sort((a, b) => b.at - a.at);
    const tickets = [];
    for (const t of mine) tickets.push(await this.exitView(t, stu));
    return { tickets, now: Date.now() };
  }
  // op: "start" (begin an attempt), "save" (keep what is typed), "submit"
  async exitAct(b, stu) {
    const tid = String(b.id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60), code = stu.name;
    const t = tid && (await this.ctx.storage.get("exit:" + tid));
    if (!t || !this.exitVisible(t, stu)) return json({ error: "That exit ticket was not found." }, 404);
    const key = "xdraft:" + tid + ":" + code;
    let d = await this.exitDraft(tid, code);
    const typed = () => Object.fromEntries(t.slots.map((s, i) => [s.key, String((Array.isArray(b.answers) ? b.answers[i] : "") || "").slice(0, 5000)]));
    if (b.op === "start") {
      if (!d) {
        const tries = await this.exitTries(tid, code);
        let any = tries.length > 0;
        for (const s of t.slots) if (!any && (await this.exitClassAnswer(s, code))) any = true;
        const now = Date.now();
        d = { n: tries.reduce((m, x) => Math.max(m, x.n), 0) + 1, startedAt: now, first: !any, endsAt: any ? 0 : now + EXIT_FIRST_MS, answers: {} };
        await this.ctx.storage.put(key, d);
      }
    } else if (b.op === "save" || b.op === "submit") {
      if (d) { // (no draft: it was already submitted, or its time ran out)
        d.answers = typed();
        const empty = !Object.values(d.answers).some((x) => x.trim());
        if (b.op === "submit" && empty && !(d.endsAt && Date.now() >= d.endsAt - 1000)) return json({ error: "Write an answer first." }, 400);
        if (b.op === "submit") await this.exitFinish(tid, code, d);
        else await this.ctx.storage.put(key, d);
      }
    } else return json({ error: "bad request" }, 400);
    return json({ ticket: await this.exitView(t, stu), now: Date.now() });
  }
  // for Past lessons: each exit ticket question carries what was answered after class
  async exitAttach(questions) {
    const seen = new Map();
    for (const q of questions) if (q.exit && !seen.has(q.exit)) seen.set(q.exit, await this.ctx.storage.get("exit:" + q.exit));
    for (const [tid, t] of seen) {
      if (!t) continue;
      for (const k of (await this.ctx.storage.list({ prefix: "xdraft:" + tid + ":" })).keys()) await this.exitDraft(tid, k.split(":")[2]);
      const tries = [...(await this.ctx.storage.list({ prefix: "xtry:" + tid + ":" }))];
      for (const s of t.slots) {
        // beside the last time this question was sent
        const q = [...questions].reverse().find((x) => s.qids.includes(x.id));
        if (!q) continue;
        q.later = {};
        const count = {};
        for (const [k, v] of tries) {
          const code = k.split(":")[2];
          const missed = v.first;
          if (!missed) count[code] = (count[code] || 0) + 1;
          (q.later[code] ||= []).push({ at: v.at, text: String(v.answers[s.key] || ""), label: missed ? "First answer, after class" : "Retake " + count[code] });
        }
      }
    }
  }

  // ---------------------------------------------------------------- quizzes
  // The teacher pastes a quiz on the teacher page. "quizzes" = list of ids; "quiz:<id>" = { id, title, intro, qs, attempts, minutes, blocks, students, at }.
  // A question: { type: "mc" | "num" | "text", prompt, choices (mc), answer (mc: choice index, or with multi: true a list of them; num: the number), unit (num), limit (text, optional), imageId }.
  // A text question with a limit is the character-limited kind: the student's box stops at that many characters (default 250).
  // Answer keys stay here: students get questions without them. Attempts: "qtry:<quiz>:<code>:<n>"; the one being typed: "qdraft:<quiz>:<code>".
  async quizAll() {
    const out = [];
    for (const id of (await this.ctx.storage.get("quizzes")) || []) {
      const q = await this.ctx.storage.get("quiz:" + id);
      if (!q) continue;
      const t = quizTitle(q.title);
      if (t !== q.title) { q.title = t; await this.ctx.storage.put("quiz:" + id, q); } // older quizzes lose the word "Quiz" the first time they are read
      out.push(q);
    }
    return out;
  }
  quizClean(b) {
    const err = (e) => ({ error: e });
    const title = quizTitle(String(b.title || "").trim().slice(0, 120));
    if (!title) return err("The quiz needs a title.");
    const intro = String(b.intro || "").trim().slice(0, 2000);
    const attempts = Number(b.attempts);
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 99) return err("Type how many attempts each student gets (1 to 99).");
    const minutes = b.minutes === "" || b.minutes == null ? 0 : Number(b.minutes);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 300) return err("The time limit must be a whole number of minutes (up to 300), or blank for no limit.");
    if (!Array.isArray(b.qs) || !b.qs.length) return err("The quiz has no questions.");
    if (b.qs.length > 100) return err("A quiz can have at most 100 questions.");
    const qs = [];
    for (const [i, r] of b.qs.entries()) {
      const n = "Question " + (i + 1) + ": ";
      const prompt = String((r && r.prompt) || "").trim().slice(0, 5000);
      if (!prompt) return err(n + "it has no question text.");
      const imageId = /^[a-z0-9]{6,24}$/.test(String(r.imageId || "")) ? r.imageId : "";
      if (r.type === "mc") {
        const choices = (Array.isArray(r.choices) ? r.choices : []).map((c) => String(c || "").trim().slice(0, 1000));
        if (choices.length < 2 || choices.length > 10 || choices.some((c) => !c)) return err(n + "multiple choice needs 2 to 10 choices.");
        if (r.multi) { // "Choose all that apply": one or more correct choices
          const answer = [...new Set((Array.isArray(r.answer) ? r.answer : []).map(Number))].sort((p, q) => p - q);
          if (!answer.length || answer.some((k) => !Number.isInteger(k) || k < 0 || k >= choices.length)) return err(n + "it has no correct choice.");
          qs.push({ type: "mc", multi: true, prompt, choices, answer, imageId });
          continue;
        }
        const answer = Number(r.answer);
        if (!Number.isInteger(answer) || answer < 0 || answer >= choices.length) return err(n + "it has no correct choice.");
        qs.push({ type: "mc", prompt, choices, answer, imageId });
      } else if (r.type === "num") {
        const answer = Number(r.answer);
        if (r.answer === "" || r.answer == null || !Number.isFinite(answer)) return err(n + "it has no correct number.");
        // directions (like north, south): the student types the size and picks one; both must match
        const dirs = [...new Set((Array.isArray(r.dirs) ? r.dirs : []).map((d) => String(d || "").trim().slice(0, 30)).filter(Boolean))];
        if (dirs.length === 1 || dirs.length > 8) return err(n + "give 2 to 8 directions, or none.");
        const dir = dirs.length ? String(r.dir || "").trim() : "";
        if (dirs.length && !dirs.includes(dir)) return err(n + "its answer needs one of its directions.");
        qs.push({ type: "num", prompt, answer, unit: String(r.unit || "").trim().slice(0, 40), ...(dirs.length ? { dirs, dir } : {}), imageId });
      } else if (r.type === "blank") { // fill in the blank: one or more accepted answers
        const answers = [...new Set((Array.isArray(r.answers) ? r.answers : []).map((v) => String(v || "").trim().slice(0, 80)).filter(Boolean))];
        if (!answers.length) return err(n + "it needs at least one correct answer for the blank.");
        if (answers.length > 12) return err(n + "give at most 12 accepted answers.");
        qs.push({ type: "blank", prompt, answers, imageId });
      } else if (r.type === "fbd") { // free body diagram: the teacher's drawing is the key; the parts marked given are shown to students
        const d = fbdClean(r.fbd);
        if (d.error) return err(n + d.error);
        qs.push({ type: "fbd", prompt, fbd: d, imageId });
      } else if (r.type === "text") {
        if (r.limit === undefined || r.limit === null || r.limit === "") qs.push({ type: "text", prompt, imageId });
        else {
          const limit = Number(r.limit);
          if (!Number.isInteger(limit) || limit < 1 || limit > 5000) return err(n + "the character limit must be a whole number from 1 to 5000.");
          qs.push({ type: "text", prompt, limit, imageId });
        }
      }
      else return err(n + "unknown kind of question.");
    }
    const codes = new Set(this.roster.periods.flatMap((x) => x.students.map((s) => s.code)));
    const blocks = [...new Set((Array.isArray(b.blocks) ? b.blocks : []).map(String))].filter((id) => this.roster.periods.some((x) => x.id === id));
    const students = [...new Set((Array.isArray(b.students) ? b.students : []).map(String))].filter((c) => codes.has(c));
    const source = String(b.source || "").slice(0, 300); // the quiz repo file it was set up from, if any
    return { title, intro, attempts, minutes, qs, blocks, students, source };
  }
  async quizSave(id, b) {
    const c = this.quizClean(b || {});
    if (c.error) return json(c, 400);
    const ids = (await this.ctx.storage.get("quizzes")) || [];
    let q;
    if (id) {
      q = await this.ctx.storage.get("quiz:" + id);
      if (!q) return json({ error: "That quiz was not found." }, 404);
      Object.assign(q, c, { edited: Date.now() });
    } else {
      if (ids.length >= 300) return json({ error: "That is the most quizzes. Delete one first." }, 400);
      q = { id: rid(10), ...c, at: Date.now() };
      ids.unshift(q.id);
      await this.ctx.storage.put("quizzes", ids);
    }
    await this.ctx.storage.put("quiz:" + q.id, q);
    return json(q);
  }
  async quizDelete(id) {
    for (const prefix of ["qtry:" + id + ":", "qdraft:" + id + ":"]) for (const k of (await this.ctx.storage.list({ prefix })).keys()) await this.ctx.storage.delete(k);
    await this.ctx.storage.delete("quiz:" + id);
    await this.ctx.storage.delete("qabs:" + id);
    await this.ctx.storage.put("quizzes", ((await this.ctx.storage.get("quizzes")) || []).filter((x) => x !== id));
    return json({ ok: true });
  }
  quizFor(q, stu) { return q.blocks.includes(stu.periodId) || q.students.includes(stu.name); }
  async quizTries(qid, code) { return [...(await this.ctx.storage.list({ prefix: "qtry:" + qid + ":" + code + ":" })).values()]; }
  async quizFinish(qid, code, d) {
    await this.ctx.storage.put("qtry:" + qid + ":" + code + ":" + String(d.n).padStart(4, "0"), { n: d.n, startedAt: d.startedAt, at: d.endsAt ? Math.min(Date.now(), d.endsAt) : Date.now(), answers: d.answers, v: 2 });
    await this.ctx.storage.delete("qdraft:" + qid + ":" + code);
  }
  // the attempt being typed; a timed one whose time has run out is handed in with whatever was saved
  async quizDraft(qid, code) {
    const d = await this.ctx.storage.get("qdraft:" + qid + ":" + code);
    if (d && d.endsAt && Date.now() > d.endsAt + EXIT_LATE_MS) { await this.quizFinish(qid, code, d); return null; }
    return d || null;
  }
  // what a student sees: never the answers. The questions come only during an attempt.
  // Each attempt shows the questions one at a time in its own random order (order = question indexes).
  // A question answered and then left is locked: the student can go back only to questions left unanswered.
  async quizView(q, stu) {
    const d = await this.quizDraft(q.id, stu.name), used = (await this.quizTries(q.id, stu.name)).length;
    if (d && !quizOrderOk(d.order, q.qs.length)) { d.order = quizShuffle(q.qs.length); d.locked = []; await this.ctx.storage.put("qdraft:" + q.id + ":" + stu.name, d); } // (the quiz was edited mid-attempt)
    // After handing in (and never while an attempt is open), the student sees their last handed-in attempt beside the correct answers.
    let review = null, score = null;
    if (!d && used) {
      const last = (await this.quizTries(q.id, stu.name)).sort((a, b) => a.n - b.n).pop();
      review = q.qs.map((x, i) => ({ prompt: x.prompt, imageId: x.imageId || "", yours: quizShow(x, last.answers[i], last.v || 1), correct: quizKeyText(x), ...(x.type === "text" ? { waiting: true } : {}),
        ...(x.type === "fbd" ? { fbdYours: fbdRead(last.answers[i]), fbdKey: x.fbd } : {}) })); // (a diagram: both are drawn for the student)
      // the score, as on the teacher's results page: the teacher's overrides count; "Choose all that apply" can earn part of 1; written questions are left out (the teacher reads them)
      const over = last.over || {}, marks = q.qs.map((x, i) => (typeof over[i] === "boolean" ? over[i] : this.quizMark(x, last.answers[i], last.v || 1)));
      const of = q.qs.filter((x) => x.type !== "text").length, pts = marks.reduce((t, m, i) => t + (q.qs[i].type === "text" ? 0 : m === true ? 1 : typeof m === "number" ? m : 0), 0);
      score = { pts: Math.round(pts * 100) / 100, of };
    }
    // started: the teacher has pressed Start; closed: the time limit (counted from that Start) ran out before this student's first try
    const started = !!q.startedAt, closed = !!(started && q.minutes && !d && !used && Date.now() >= q.startedAt + q.minutes * 60000);
    return { id: q.id, title: quizTitle(q.title), intro: q.intro, minutes: q.minutes, attempts: q.attempts, used, review, score, started, closed,
      draft: d ? { endsAt: d.endsAt, order: d.order, locked: d.locked || [], answers: q.qs.map((_, i) => String(d.answers[i] || "")),
        qs: q.qs.map((x) => ({ type: x.type, prompt: x.prompt, choices: x.type === "mc" ? x.choices : undefined, multi: x.type === "mc" && x.multi ? true : undefined, unit: x.type === "num" ? x.unit : undefined, dirs: x.type === "num" && x.dirs ? x.dirs : undefined, limit: x.type === "text" && x.limit ? x.limit : undefined, fbd: x.type === "fbd" ? fbdStarter(x.fbd) : undefined, imageId: x.imageId || "" })) } : null };
  }
  async quizList(stu) {
    const out = [];
    for (const q of await this.quizAll()) if (this.quizFor(q, stu)) out.push(await this.quizView(q, stu));
    return { quizzes: out, now: Date.now() };
  }
  // op: "start", "save" (keep what is typed), "submit"
  async quizAct(b, stu) {
    const qid = String(b.id || "").replace(/[^a-z0-9]/g, "").slice(0, 24), code = stu.name;
    const q = qid && (await this.ctx.storage.get("quiz:" + qid));
    if (!q || !this.quizFor(q, stu)) return json({ error: "That quiz was not found." }, 404);
    const key = "qdraft:" + qid + ":" + code;
    let d = await this.quizDraft(qid, code);
    if (b.op === "start") {
      if (!d) {
        const tries = await this.quizTries(qid, code);
        if (tries.length >= q.attempts) return json({ error: "You have used every attempt on this quiz." }, 400);
        if (!q.startedAt) return json({ error: "Your teacher has not started the quiz yet." }, 400);
        const now = Date.now();
        // a first try ends when everyone's does (the time limit counted from the teacher's Start); a late student gets only what is left
        const ends = q.minutes ? (tries.length ? now : q.startedAt) + q.minutes * 60000 : 0;
        if (ends && ends <= now) return json({ error: "Time is up for this quiz." }, 400);
        d = { n: tries.reduce((m, x) => Math.max(m, x.n), 0) + 1, startedAt: now, endsAt: ends, answers: {}, order: quizShuffle(q.qs.length), locked: [] };
        await this.ctx.storage.put(key, d);
      }
    } else if (b.op === "save" || b.op === "submit") {
      if (d) { // (no draft: it was already handed in, or its time ran out)
        const a = Array.isArray(b.answers) ? b.answers : [], was = new Set(d.locked || []);
        d.answers = Object.fromEntries(q.qs.map((x, i) => [i, was.has(i) ? String(d.answers[i] || "") : String(a[i] == null ? "" : a[i]).slice(0, x.type === "text" ? x.limit || 5000 : x.type === "fbd" ? 4000 : 90)]));
        // locks only grow, and only on answered questions
        for (const i of Array.isArray(b.locked) ? b.locked : []) if (Number.isInteger(i) && i >= 0 && i < q.qs.length && String(d.answers[i] || "").trim()) was.add(i);
        d.locked = [...was];
        if (b.op === "submit") await this.quizFinish(qid, code, d);
        else await this.ctx.storage.put(key, d);
      }
    } else return json({ error: "bad request" }, 400);
    return json({ quiz: await this.quizView(q, stu), now: Date.now() });
  }
  // marking: multiple choice must match; a typed number counts if it is within 5% of the key; written answers are for the teacher to read (null)
  // v2 attempts: the typed text is read as above; the unit is shown beside the box, so a unit typed must match (m, meters, m/s, ... all fine) but none is fine
  quizMark(x, a, v) {
    a = String(a == null ? "" : a).trim();
    // "Choose all that apply": partial credit = (right picks - wrong picks) / number of right choices, never below 0; all right = true, nothing earned = false
    if (x.type === "mc" && x.multi) {
      const picks = quizPicks(a), good = picks.filter((k) => x.answer.includes(k)).length, f = Math.max(0, (good - (picks.length - good)) / x.answer.length);
      return f >= 1 ? true : f <= 0 ? false : Math.round(f * 100) / 100;
    }
    if (x.type === "fbd") return fbdMark(x, a);
    if (x.type === "blank") return blankMark(x, a);
    if (x.type === "mc") return a !== "" && Number(a) === x.answer;
    if (x.type === "num") {
      if (v < 2) { // an older attempt: "<number>|<direction>", the unit was shown beside the box
        const [n, d] = quizSplitAnswer(a);
        if (x.dirs && d !== x.dir) return false;
        const s = n.trim().replace(/[\u2212\u2013]/g, "-").replace(/[\s,]/g, "");
        if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return false;
        return Math.abs(Number(s) - x.answer) <= Math.abs(x.answer) * 0.05 + 1e-9;
      }
      const r = quizReadNum(x, a);
      if (r.number == null) return false;
      if (x.dirs && r.dir !== x.dir) return false;
      if (x.unit && r.unit && quizUnitNorm(r.unit) !== quizUnitNorm(x.unit)) return false; // the unit is shown beside the box, so none typed is fine; a different one typed is flagged
      return Math.abs(r.number - x.answer) <= Math.abs(x.answer) * 0.05 + 1e-9;
    }
    return null;
  }
  // GitHub's API, with the read-only key Joseph saved in Cloudflare (Workers > class-live > Settings > Variables and Secrets)
  async quizRepoFetch(path, accept) {
    const tok = this.env.QUIZ_REPO_TOKEN;
    if (!tok) return { ready: false };
    const r = await fetch((this.env.QUIZ_REPO_API || "https://api.github.com") + "/repos/" + QUIZ_REPO + path, { headers: {
      authorization: "Bearer " + tok, accept, "user-agent": "class-live", "x-github-api-version": "2022-11-28" } });
    return { ready: true, r };
  }
  async quizRepoList() {
    const { ready, r } = await this.quizRepoFetch("/git/trees/HEAD?recursive=1", "application/vnd.github+json");
    if (!ready) return json({ ready: false, files: [] });
    if (!r.ok) return json({ ready: true, files: [], error: r.status === 401 ? "The quiz repo key was refused. It may have expired: make a new one and save it in Cloudflare." : "The quiz repo could not be read (GitHub said " + r.status + ")." });
    const t = await r.json();
    const files = (t.tree || []).filter((x) => x.type === "blob" && /\.html?$/i.test(x.path)).map((x) => ({ path: x.path }));
    return json({ ready: true, files });
  }
  async quizRepoFile(path) {
    if (!/^[A-Za-z0-9 ._\/()-]{1,300}\.html?$/i.test(path) || path.split("/").includes("..")) return json({ error: "bad path" }, 400);
    const { ready, r } = await this.quizRepoFetch("/contents/" + path.split("/").map(encodeURIComponent).join("/"), "application/vnd.github.raw");
    if (!ready) return json({ error: "The quiz repo isn't connected yet." }, 400);
    if (!r.ok) return json({ error: "That file could not be read from the quiz repo (GitHub said " + r.status + ")." }, 502);
    return json({ path, html: await r.text() });
  }
  // the teacher settles a flagged answer: ok true (correct), false (incorrect), null (back to the automatic mark)
  async quizOverride(b) {
    const qid = String(b.quiz || "").replace(/[^a-z0-9]/g, "").slice(0, 24), code = String(b.code || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40), n = Number(b.n), i = Number(b.i);
    const q = qid && (await this.ctx.storage.get("quiz:" + qid)), key = "qtry:" + qid + ":" + code + ":" + String(n).padStart(4, "0");
    const t = q && Number.isInteger(n) && (await this.ctx.storage.get(key));
    if (!t || !Number.isInteger(i) || i < 0 || i >= q.qs.length || q.qs[i].type === "text") return json({ error: "That answer was not found." }, 404);
    t.over = t.over || {};
    if (typeof b.ok === "boolean") t.over[i] = b.ok; else delete t.over[i];
    await this.ctx.storage.put(key, t);
    return json({ ok: true });
  }
  // the teacher starts a quiz for everyone (on true) or stops it again (on false); students wait until it is started
  async quizStartStop(b) {
    const qid = String(b.quiz || "").replace(/[^a-z0-9]/g, "").slice(0, 24);
    const q = qid && (await this.ctx.storage.get("quiz:" + qid));
    if (!q) return json({ error: "That quiz was not found." }, 404);
    q.startedAt = b.on === false ? 0 : Date.now();
    await this.ctx.storage.put("quiz:" + qid, q);
    return json({ ok: true, startedAt: q.startedAt });
  }
  // the teacher marks a student absent for one quiz (absent true), or undoes it (absent false); kept as a list of codes
  async quizAbsent(b) {
    const qid = String(b.quiz || "").replace(/[^a-z0-9]/g, "").slice(0, 24), code = String(b.code || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
    if (!qid || !code || !(await this.ctx.storage.get("quiz:" + qid))) return json({ error: "That quiz was not found." }, 404);
    const list = ((await this.ctx.storage.get("qabs:" + qid)) || []).filter((c) => c !== code);
    if (b.absent === true) list.push(code);
    await this.ctx.storage.put("qabs:" + qid, list);
    return json({ ok: true, absent: list });
  }
  // codes of students who have Class Live open right now (a live connection, or a check within the last few seconds)
  onlineCodes() {
    const on = new Set(), now = Date.now();
    for (const ws of this.ctx.getWebSockets("student")) {
      if (ws.readyState !== 1) continue;
      const stu = this.studentFrom((ws.deserializeAttachment() || {}).stoken);
      if (stu) on.add(stu.name);
    }
    for (const info of this.pollers.values()) if (info.code && now - info.t <= POLL_PRESENT_MS) on.add(info.code);
    return on;
  }
  async quizResults(qid) {
    const q = /^[a-z0-9]{1,24}$/.test(qid) ? await this.ctx.storage.get("quiz:" + qid) : null;
    if (!q) return json({ error: "That quiz was not found." }, 404);
    const by = {};
    for (const k of (await this.ctx.storage.list({ prefix: "qdraft:" + qid + ":" })).keys()) await this.quizDraft(qid, k.split(":")[2]);
    for (const [k, v] of await this.ctx.storage.list({ prefix: "qtry:" + qid + ":" })) {
      const code = k.split(":")[2];
      const ver = v.v || 1, over = v.over || {}, auto = q.qs.map((x, i) => this.quizMark(x, v.answers[i], ver));
      (by[code] ||= { code, tries: [], draft: null }).tries.push({ n: v.n, startedAt: v.startedAt, at: v.at,
        v2: ver >= 2, answers: q.qs.map((_, i) => String(v.answers[i] || "")), reads: q.qs.map((x, i) => ver >= 2 ? quizReadText(x, v.answers[i]) : ""),
        auto, over, marks: auto.map((m, i) => (typeof over[i] === "boolean" ? over[i] : m)) });
    }
    for (const [k, v] of await this.ctx.storage.list({ prefix: "qdraft:" + qid + ":" })) {
      const code = k.split(":")[2];
      (by[code] ||= { code, tries: [], draft: null }).draft = { startedAt: v.startedAt, endsAt: v.endsAt, answered: q.qs.filter((_, i) => String((v.answers || {})[i] || "").trim()).length }; // how far along (saved as they type)
    }
    const online = this.onlineCodes();
    return json({ quiz: { ...q, title: quizTitle(q.title) }, rows: Object.values(by), online: [...online], absent: (await this.ctx.storage.get("qabs:" + qid)) || [] });
  }

  // ---------------------------------------------------------------- past classes
  // When a class ends, keep a record: the lesson, the block, when, poll results and the questions students sent.
  // Written answers are already kept with each question; they are found again by the class's session.
  async archiveClass() {
    const L = this.live;
    if (!L || !this.liveLesson) return;
    const polls = [];
    this.pages().forEach((pg, i) => {
      if (i > L.unlocked) return;
      const all = pollsOf(pg), sts = Array.isArray(pg.states) ? pg.states : [];
      for (const poll of all) {
        const t = tallyOf(poll, this.votes[pollKey(pg, poll)]);
        if (all.length > 1 && !t.total) continue; // a lesson with a poll on several pages: only the ones that got votes
        // which page of the lesson it was on (a state of the screen), when the screen has several
        const si = sts.length > 1 && Array.isArray(poll.states) && poll.states.length ? sts.findIndex((x) => x.id === poll.states[0]) : -1;
        polls.push({ page: si >= 0 ? si + 1 : i + 1, question: poll.question || "", options: poll.options || [], counts: t.counts, total: t.total });
      }
    });
    const rec = { id: L.sessionId, lessonId: L.lessonId, title: this.liveLesson.title || "", block: L.periodName || "",
      startedAt: L.lessonAt || L.startedAt, endedAt: Date.now(), pages: L.unlocked + 1, polls, sq: this.sq || [], plan: (L.plan || []).map((x) => ({ title: x.title, pageId: x.pageId, questions: (x.questions || []).length })),
      act: Object.fromEntries(Object.entries(this.act || {}).map(([c, a]) => [c, { ...a, away: a.away + (a.since ? Date.now() - a.since : 0), since: 0 }])) };
    // group chats held in this class: everything, with real codes (Past lessons is for the teacher only)
    const gcs = [...(L.gcDone || []), ...(L.gc ? [L.gc] : [])];
    if (gcs.length) rec.gc = gcs;
    // sim progress per page: the events each sim says it reports (its own list first), and who reported which
    const sims = await this.simIndex().catch(() => []);
    rec.sims = [];
    this.pages().forEach((pg, i) => {
      const ids = (pg.blocks || []).map((b) => b && b.type === "sim" && ((b.url || "").match(/^\/sim\/([a-z0-9]+)$/) || [])[1]).filter(Boolean);
      const got = Object.fromEntries(Object.entries(this.sev || {}).filter(([, v]) => v[pg.id]).map(([c, v]) => [c, v[pg.id]]));
      if (!ids.length && !Object.keys(got).length) return;
      const evs = [];
      for (const id of ids) { const sm = sims.find((x) => x.id === id); for (const e of (sm && sm.events) || []) if (!evs.some((x) => x.name === e.name)) evs.push({ name: e.name, says: e.says }); }
      for (const v of Object.values(got)) for (const n of Object.keys(v)) if (!evs.some((x) => x.name === n)) evs.push({ name: n, says: "" });
      if (!evs.length) return;
      rec.sims.push({ page: i + 1, sim: ids.map((id) => (sims.find((x) => x.id === id) || {}).name || "").filter(Boolean).join(", "), events: evs, got });
    });
    const tables = this.tablesList(true); // students' data tables, with their rows (only the tables somebody filled in)
    if (tables.length) rec.tables = tables;
    await this.ctx.storage.put("past:" + rec.id, rec);
    const idx = ((await this.ctx.storage.get("pastIndex")) || []).filter((x) => x.id !== rec.id);
    idx.unshift({ id: rec.id, title: rec.title, block: rec.block, startedAt: rec.startedAt, endedAt: rec.endedAt });
    if (idx.length > 400) for (const old of idx.splice(400)) await this.ctx.storage.delete("past:" + old.id);
    await this.ctx.storage.put("pastIndex", idx);
  }
  // Questions asked in classes that ended without a record (before Past lessons existed), grouped by day, block and lesson.
  async loosePast() {
    const idx = (await this.ctx.storage.get("pastIndex")) || [];
    const ids = new Set(idx.map((x) => x.id));
    const covered = [];
    for (const x of idx) { const r = await this.ctx.storage.get("past:" + x.id); if (r) covered.push(r); }
    const inRec = (q) => covered.some((r) => q.sessionId ? q.sessionId === r.id
      : q.block === r.block && q.lesson === r.title && q.startedAt >= r.startedAt && q.startedAt <= r.endedAt);
    const groups = new Map();
    for (const q of this.qs) {
      if (this.live && (q.sessionId === this.live.sessionId || (!q.sessionId && q.startedAt >= this.live.startedAt))) continue; // the class running now
      if ((q.sessionId && ids.has(q.sessionId)) || inRec(q)) continue;
      const p = zoneParts(q.startedAt);
      const key = p.y + "-" + p.mo + "-" + p.d + "|" + (q.block || "") + "|" + (q.lesson || "");
      let h = 5381; for (const ch of key) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
      const id = "g" + h.toString(36);
      const g = groups.get(id) || { id, title: q.lesson || "", block: q.block || "", startedAt: q.startedAt, endedAt: q.startedAt, qs: [], loose: true };
      g.startedAt = Math.min(g.startedAt, q.startedAt); g.endedAt = Math.max(g.endedAt, q.startedAt + (q.seconds || 0) * 1000);
      g.qs.push(q);
      groups.set(id, g);
    }
    return [...groups.values()];
  }
  async pastList() {
    const idx = (await this.ctx.storage.get("pastIndex")) || [];
    const loose = (await this.loosePast()).map(({ qs, ...g }) => g);
    return [...idx, ...loose].sort((a, b) => b.startedAt - a.startedAt);
  }
  async pastClass(id) {
    id = String(id).replace(/[^a-z0-9]/gi, "");
    if (id[0] === "g") {
      const g = (await this.loosePast()).find((x) => x.id === id);
      if (!g) return null;
      const questions = [];
      for (const q of g.qs.slice().reverse()) questions.push({ ...q, answers: await this.loadQA(q.id) });
      await this.exitAttach(questions);
      return { id, title: g.title, block: g.block, startedAt: g.startedAt, endedAt: g.endedAt, pages: null, polls: [], sq: [], act: {}, loose: true, questions };
    }
    const rec = await this.ctx.storage.get("past:" + id);
    if (!rec) return null;
    // questions from this class: by session, or (older ones) by block and time
    const qs = this.qs.filter((q) => q.sessionId ? q.sessionId === rec.id
      : q.block === rec.block && q.lesson === rec.title && q.startedAt >= rec.startedAt && q.startedAt <= rec.endedAt);
    const questions = [];
    for (const q of qs.slice().reverse()) questions.push({ ...q, answers: await this.loadQA(q.id) });
    await this.exitAttach(questions);
    return { ...rec, questions };
  }

  // When a student leaves the Class Live window (another tab or window, or the screen goes off) and comes back.
  async saveAct(msg, stu) {
    if (!stu) return;
    // the teacher's pause or break: leaving the tab is not logged (coming back still closes one that was already open)
    const inLive = !!this.live && this.inBlock(stu);
    if (msg.kind === "away" && inLive && this.live.paused) return;
    await this.tabLog(msg, stu);
    if (!inLive) return;
    const now = Date.now();
    const a = (this.act ||= {})[stu.name] ||= { n: 0, away: 0, since: 0, log: [] };
    if (msg.kind === "away" && !a.since) { a.since = now; a.n++; a.log.push([now, 0]); }
    else if (msg.kind === "back" && a.since) {
      const last = a.log[a.log.length - 1];
      if (now - a.since < AWAY_MIN_MS) { a.n--; if (last && !last[1]) a.log.pop(); } // a blink of under 2 seconds is not logged
      else { a.away += now - a.since; if (last && !last[1]) last[1] = now; }
      a.since = 0;
    } else return;
    if (a.log.length > 60) a.log.splice(0, a.log.length - 60);
    await this.ctx.storage.put("act:" + this.live.sessionId, this.act);
    this.broadcast({ teachersOnly: true });
  }

  // Tab-away alerts: every time a student leaves the Class Live tab or window during an activity (a running class in their
  // block, or a quiz or exit ticket they are taking), with the time they left, the time they came back and what the class was doing.
  // Kept across classes (newest 500) for the teacher's log; the teacher page shows the recent ones as a red banner.
  async tabActivity(msg, stu) {
    // a quiz or exit ticket the student has open on the dashboard (the dashboard only shows when no lesson page is showing)
    const qid = String(msg.quiz || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);
    if (qid) { const q = await this.ctx.storage.get("quiz:" + qid); if (q) return "Quiz: " + quizTitle(q.title); }
    const xid = String(msg.exit || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);
    if (xid) {
      const t = await this.ctx.storage.get("exit:" + xid);
      if (t) return "Exit ticket from " + new Date(t.at).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" });
    }
    // the running class in the student's block: the lesson, the page, and the group work or question going on
    const L = this.live;
    if (!L || !this.inBlock(stu)) return "";
    const title = (this.liveLesson && this.liveLesson.title) || "";
    let what = title ? title + (L.mode === "individual" ? " (Individual)" : ", page " + (L.unlocked + 1)) : "Class (no lesson)";
    const g = L.gc;
    if (g && g.phase !== "ended") what += " · " + (g.mode === "wv" ? "Write/vote" : g.mode === "peer" ? (g.explainer ? "Group work (explainer)" : "Group work (peer review)") : "Group chat");
    else if (L.ask && !(L.ask.endsAt && Date.now() > L.ask.endsAt + 5000)) what += " · Question: " + String(L.ask.prompt || "").replace(/\s+/g, " ").slice(0, 80);
    return what;
  }
  async tabLog(msg, stu) {
    const log = (this.tablog ||= (await this.ctx.storage.get("tablog")) || []);
    let open = null;
    for (let i = log.length - 1; i >= 0; i--) if (log[i].code === stu.name) { if (!log[i].back) open = log[i]; break; }
    const now = Date.now();
    if (msg.kind === "away") {
      if (open) return;
      const what = await this.tabActivity(msg, stu);
      if (!what) return; // not in an activity: nothing to report
      const pd = this.roster.periods.find((x) => x.id === stu.periodId);
      log.push({ id: rid(8), code: stu.name, block: pd ? pd.name : "", at: now, back: 0, what });
      if (log.length > 500) log.splice(0, log.length - 500);
    } else if (msg.kind === "back" && open) open.back = now;
    else return;
    await this.ctx.storage.put("tablog", log);
    this.broadcast({ teachersOnly: true });
  }

  // A question a student sends the teacher. Only while their block's class is running.
  async saveSq(msg, stu) {
    if (!stu || !this.live || !this.inBlock(stu)) return;
    const text = String(msg.text || "").trim().slice(0, 1000);
    // a picture of the student's sim, sent as a JPEG data URL; kept like an uploaded image and shown at /img/<id>
    let imageId = "";
    const m = typeof msg.img === "string" && msg.img.length < 1_400_000 && msg.img.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
    if (m) {
      const bin = atob(m[1]);
      const data = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
      if (data.byteLength <= MAX_IMAGE_BYTES) { imageId = rid(12); await this.ctx.storage.put("img:" + imageId, { type: "image/jpeg", data: data.buffer }); }
    }
    if (!text && !imageId) return;
    this.sq.push({ id: rid(8), code: stu.name, text, imageId, at: Date.now(), reply: "", replyAt: 0 });
    if (this.sq.length > 300) this.sq.splice(0, this.sq.length - 300);
    await this.ctx.storage.put("sq:" + this.live.sessionId, this.sq);
    this.broadcast({ teachersOnly: true });
    this.sendToCode(stu.name);
  }
  // feedback this student has had in this class, newest last
  myFeedback(stu) {
    const out = [];
    for (const q of this.qs) {
      if (q.sessionId !== this.live.sessionId) continue;
      const a = (this.qa[q.id] || {})[stu.name];
      if (a && a.fb) out.push({ qid: q.id, prompt: q.prompt, part: q.part || 1, parts: q.parts || 1, text: a.text, fb: a.fb });
    }
    return out.sort((x, y) => x.fb.at - y.fb.at);
  }
  // push fresh state to every open page of one student
  sendToCode(code) {
    for (const ws of this.ctx.getWebSockets("student")) {
      const a = ws.deserializeAttachment() || {};
      const stu = a.sid && this.studentFrom(a.stoken);
      if (stu && stu.name === code) { try { ws.send(JSON.stringify({ t: "state", state: this.studentState(a.sid, stu) })); } catch {} }
    }
  }

  async loadQA(qid) {
    if (!qid) return {};
    if (!this.qa[qid]) this.qa[qid] = (await this.ctx.storage.get("qa:" + qid)) || {};
    return this.qa[qid];
  }

  // what everyone in the room may see: the question and the picked answers, never names
  shared() {
    const L = this.live;
    if (!L) return { paused: false, qpaused: false, ask: null, show: null };
    const sh = L.show;
    const q = sh && this.qs.find((x) => x.id === sh.qid);
    const qa = sh ? this.qa[sh.qid] || {} : {};
    const a = L.ask, qp = !!(a && a.paused);
    return {
      paused: !!L.paused,
      qpaused: qp, // the question is paused: students get a pause screen, the TV shows the page
      ask: a && !qp ? { id: a.id, prompt: a.prompt, endsAt: a.endsAt, part: a.part || 1, parts: a.parts || 1, allowSim: !!a.allowSim, limit: a.limit || 0, imageId: a.imageId || "", sim: a.sim || "", ...(a.fbd ? { fbd: a.fbd } : {}),
        ...(a.blockId ? { blockId: a.blockId, pageId: a.pageId, options: a.options || [], round: a.round || 1 } : {}) } : null,
      show: q ? { qid: sh.qid, prompt: q.prompt, answers: sh.codes.filter((c) => qa[c]).map((c) => qa[c].text) } : null,
    };
  }

  // the TV (iPad) page: what the teacher is looking at, poll results when shown, no names, no controls
  screenState() {
    const base = { now: Date.now(), ...this.shared() };
    if (!this.live || !this.liveLesson) return { ...base, live: false };
    const pages = this.pages();
    const n = Math.min(this.live.screenPage ?? this.live.unlocked, this.live.unlocked, pages.length - 1);
    const pg = pages[n];
    let results = null;
    // the poll showing in the page's current state
    const poll = pg && pollsOf(pg).find((b) => showsIn(b, this.stateNow(pg)));
    const resultsKey = poll ? pollKey(pg, poll) : "";
    if (poll && this.live.revealed[resultsKey]) results = tallyOf(poll, this.votes[resultsKey]);
    return { ...base, live: true, title: this.liveLesson.title, page: pg, pageNum: n, results, resultsKey, stateId: (this.live.states || {})[pg && pg.id] || "", stepN: pg ? this.stepMap()[pg.id] : 0, staged: this.live.staged || null };
  }

  async studentMessage(sid, msg, stu) {
    if (msg.t === "answer") return this.saveAnswer(msg, stu);
    if (msg.t === "work") return this.saveWork(msg, stu);
    if (msg.t === "spStart") return this.noteSpStart(msg, stu);
    if (msg.t === "simEv") return this.noteSimEvent(msg, stu);
    if (msg.t === "simRep") return this.saveSimReport(msg, stu);
    if (msg.t === "askAnswer") return this.saveAsk(msg, stu);
    if (msg.t === "askSubmit") return this.saveAsk({ ...msg, submit: true }, stu);
    if (msg.t === "sqSend") return this.saveSq(msg, stu);
    if (msg.t === "gcResp") return this.saveGcResp(msg, stu);
    if (msg.t === "gcSubmit") return this.saveGcResp({ ...msg, submit: true }, stu);
    if (msg.t === "gcRev") return this.saveGcRev(msg, stu);
    if (msg.t === "gcRevSubmit") return this.saveGcRev({ ...msg, submit: true }, stu);
    if (msg.t === "gcFinal") return this.saveGcFinal(msg, stu);
    if (msg.t === "gcFinalSubmit") return this.saveGcFinal({ ...msg, submit: true }, stu);
    if (msg.t === "gcUp") return this.saveGcUp(msg, stu);
    if (msg.t === "gcVote") return this.saveGcVote(msg, stu);
    if (msg.t === "gcMsg") return this.saveGcMsg(msg, stu);
    if (msg.t === "gcConf") return this.saveGcConf(msg, stu);
    if (msg.t === "act") return this.saveAct(msg, stu);
    if (msg.t === "tbl") return this.saveTable(msg, stu);
    if (msg.t === "spAnswer") return this.saveSp(msg, stu, false, sid);
    if (msg.t === "spSubmit") return this.saveSp(msg, stu, true, sid);
    if (msg.t === "away") {
      if (!stu) return;
      this.away ||= {};
      const per = (this.away[stu.periodId] ||= {});
      const a = (per[stu.id] ||= { name: stu.name, away: false, why: "", since: 0, count: 0, ms: 0 });
      const now = Date.now(), goingAway = !!msg.away;
      if (goingAway && !a.away) { a.count++; a.since = now; }
      if (!goingAway && a.away) a.ms += now - a.since;
      a.away = goingAway; a.why = goingAway ? String(msg.why || "").slice(0, 40) : a.why;
      if (this.live && this.inBlock(stu)) {
        // live lesson: time each student spends with the Class Live tab hidden (students are not told)
        const w = (this.watch[stu.name] ||= { away: false, since: 0, count: 0, ms: 0 });
        if (goingAway && !w.away) { w.count++; w.since = now; }
        if (!goingAway && w.away) w.ms += now - w.since;
        w.away = goingAway;
        await this.ctx.storage.put("watch:" + this.live.sessionId, this.watch);
      }
      this.broadcast({ teachersOnly: true });
      return;
    }
    if (msg.t !== "vote" || !this.live || !this.inBlock(stu)) return;
    const pages = this.pages();
    const idx = pages.findIndex((pg) => pg.id === msg.pageId);
    if (idx < 0 || idx > this.live.unlocked) return;
    const vpg = pages[idx], want = String(msg.key || msg.pageId);
    const poll = pollsOf(vpg).find((b) => pollKey(vpg, b) === want);
    if (!poll) return;
    if (this.live.revealed[want]) return; // voting closed
    const choice = Number(msg.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice >= (poll.options || []).length) return;
    (this.votes[want] ||= {})[sid] = choice;
    await this.ctx.storage.put("votes:" + this.live.sessionId, this.votes);
    this.broadcast({ teachersOnly: true });
    this.sendToStudent(sid);
  }

  studentState(sid, stu) {
    const inb = this.inBlock(stu);
    const sh = inb ? this.shared() : { paused: false, qpaused: false, ask: null, show: null };
    const a = sh.ask;
    const mine = a && stu && this.qa[a.id] && this.qa[a.id][stu.name];
    if (a) { a.mine = mine ? mine.text : ""; a.done = !!(mine && mine.done); }
    // question blocks: this student's answers, round by round (shown in the block once it closes, and above a redo)
    const blockAns = {};
    if (inb && stu && this.live) for (const [bid, ids] of Object.entries(this.live.bq || {})) {
      blockAns[bid] = ids.map((id) => {
        if (!this.qa[id]) {
          const busy = (this._qaLoading ||= new Set());
          if (!busy.has(id)) { busy.add(id); this.loadQA(id).then(() => { busy.delete(id); this.broadcast(); }); }
          return "";
        }
        return (this.qa[id][stu.name] || {}).text || "";
      });
    }
    if (a && a.blockId) a.prev = (blockAns[a.blockId] || []).slice(0, -1);
    return { ...this.lessonState(sid, inb), now: Date.now(), ...sh, sky: this.sky, signedIn: !!stu, me: stu ? stu.name : null, q: this.studentQuestion(stu), zodiac: this.zodiac,
      indiv: inb && this.live && this.live.mode === "individual" && this.live.lessonId ? this.live.lessonId : "",
      gc: inb ? this.gcFor(stu) : null,
      spMine: inb ? this.spMine(stu) : {},
      tblMine: inb ? this.tblMine(stu) : {},
      blockAns,
      spExtra: inb && this.live ? this.live.spExtra || {} : {},
      myFb: inb && stu && this.live ? this.myFeedback(stu) : [],
      myQs: inb && stu && this.live ? this.sq.filter((x) => x.code === stu.name).slice(-20).map((x) => ({ id: x.id, text: x.text, imageId: x.imageId || "", reply: x.reply, at: x.at })) : [] };
  }

  // ---------------------------------------------------------------- student sign-in
  studentFrom(token) {
    const t = token && this.stokens[String(token)];
    if (!t) return null;
    const pd = this.roster.periods.find((x) => x.id === t.periodId);
    const st = pd && pd.students.find((x) => x.id === t.studentId);
    return st ? { id: st.id, name: st.name, periodId: pd.id } : null;
  }

  // A student signs in with their code alone, like 504cloud. The server holds codes only, never names.
  async studentLogin({ code, sid }) {
    const key = "sid:" + String(sid || "").slice(0, 40);
    const f = this.pinFails.get(key) || { n: 0, until: 0 };
    if (Date.now() < f.until) return json({ error: "Too many tries. Wait one minute, then try again." }, 429);
    const c = String(code || "").toLowerCase().replace(/\s+/g, "");
    let pd = null, st = null;
    if (CODE_RE.test(c)) {
      for (const x of this.roster.periods) {
        const y = x.students.find((s) => s.code === c);
        if (y) { pd = x; st = y; break; }
      }
    }
    if (!st) {
      f.n++;
      if (f.n >= 5) { f.n = 0; f.until = Date.now() + 60000; }
      this.pinFails.set(key, f);
      await this.slowDown();
      return json({ error: this.roster.periods.length ? "That code is not right. Check it and try again." : "The class list is not set up yet. Tell your teacher." }, 403);
    }
    this.pinFails.delete(key);
    const token = rid(24);
    const keys = Object.keys(this.stokens);
    if (keys.length >= MAX_STUDENT_TOKENS) delete this.stokens[keys[0]];
    this.stokens[token] = { studentId: st.id, periodId: pd.id };
    await this.ctx.storage.put("stokens", this.stokens);
    return json({ token, name: st.name });
  }

  // Student levels (A, B or C), set by the teacher and used only to mix levels in groups. "" clears a level.
  async saveLevels(b) {
    const lv = b && typeof b.levels === "object" && b.levels ? b.levels : {};
    for (const pd of this.roster.periods) for (const st of pd.students) {
      if (!Object.prototype.hasOwnProperty.call(lv, st.code)) continue;
      const v = String(lv[st.code] || "").toUpperCase();
      if (v === "A" || v === "B" || v === "C") st.level = v; else delete st.level;
    }
    await this.ctx.storage.put("roster", this.roster);
    return json({ ok: true });
  }
  async saveRoster({ periods }) {
    if (!Array.isArray(periods)) return json({ error: "No class periods sent." }, 400);
    const out = [];
    const seen = new Set();
    for (const raw of periods) {
      const name = String(raw.name || "").trim().slice(0, 40);
      if (!name) return json({ error: "Every class needs a name, like 5th Block." }, 400);
      const old = this.roster.periods.find((x) => x.id === raw.id);
      const byCode = new Map((old ? old.students : []).filter((st) => st.code).map((st) => [st.code, st]));
      const students = [];
      for (const line of raw.codes || []) {
        const c = String(line || "").toLowerCase().replace(/\s+/g, "");
        if (!c) continue;
        if (!CODE_RE.test(c)) return json({ error: "\"" + String(line).trim().slice(0, 30) + "\" is not a login code. Codes look like 504cloud: three digits, then a 4 or 5 letter word. Names don't go here." }, 400);
        if (seen.has(c)) return json({ error: c + " is listed twice. Every student needs their own code." }, 400);
        seen.add(c);
        students.push(byCode.get(c) || { id: rid(8), code: c, name: c });
      }
      out.push({ id: old ? old.id : rid(6), name, students });
    }
    this.roster = { periods: out };
    await this.ctx.storage.put("roster", this.roster);
    if (!out.some((x) => x.id === this.period)) {
      this.period = out.length ? out[0].id : null;
      await this.ctx.storage.put("skyPeriod", this.period);
    }
    this.broadcast();
    return json(this.roster);
  }

  // ---------------------------------------------------------------- sky questions
  findQuestion(qid) {
    for (const [page, list] of Object.entries(this.skyq)) {
      const q = (list || []).find((x) => x.id === qid);
      if (q) return { ...q, page: Number(page) };
    }
    return null;
  }

  async saveQuestions({ qs }) {
    const out = {};
    const keep = new Set();
    for (let n = 1; n <= 18; n++) {
      const list = (qs && qs[n]) || [];
      const clean = [];
      for (const raw of list) {
        const type = raw.type === "mc" || raw.type === "rank" ? raw.type : "written";
        const prompt = String(raw.prompt || "").trim().slice(0, 1000);
        if (!prompt) return json({ error: "A question on page " + n + " has no prompt." }, 400);
        const options = type !== "written" ? (raw.options || []).map((o) => String(o).trim().slice(0, 200)).filter(Boolean).slice(0, 10) : [];
        if (type !== "written" && options.length < 2) return json({ error: "This question needs at least two choices." }, 400);
        const seconds = Math.max(0, Math.min(3600, Math.round(Number(raw.seconds)) || 0));
        const id = /^[a-z0-9]{4,16}$/.test(raw.id || "") ? raw.id : rid(8);
        keep.add(id);
        clean.push({ id, type, prompt, options, seconds });
      }
      if (clean.length) out[n] = clean;
    }
    if (this.run && !keep.has(this.run.qid)) return json({ error: "That question is running. Close it first." }, 400);
    this.skyq = out;
    await this.ctx.storage.put("skyq", out);
    this.broadcast();
    return json({ qs: out });
  }

  respKey(periodId, qid) {
    return "resp:" + periodId + ":" + qid;
  }

  // Keeps the running question's responses in memory.
  async useResponses(periodId, qid) {
    const key = this.respKey(periodId, qid);
    if (this.cur.key === key) return;
    this.cur = { key, data: (await this.ctx.storage.get(key)) || {} };
  }

  async responsesFor(periodId, qid) {
    const key = this.respKey(periodId, qid);
    return key === this.cur.key ? this.cur.data : (await this.ctx.storage.get(key)) || {};
  }

  remainingMs() {
    if (!this.run || this.run.endsAt === null) return null;
    return Math.max(0, this.run.endsAt - Date.now());
  }

  runClosed() {
    return !!this.run && this.run.endsAt !== null && Date.now() >= this.run.endsAt;
  }

  studentQuestion(stu) {
    if (!stu || !this.run || this.run.periodId !== stu.periodId) return null;
    const q = this.findQuestion(this.run.qid);
    if (!q) return null;
    return {
      runId: this.run.runId,
      id: q.id,
      type: q.type,
      prompt: q.prompt,
      options: q.options,
      remainingMs: this.remainingMs(),
      closed: this.runClosed(),
      mine: this.cur.data[stu.id] || null,
    };
  }

  // What a student has chosen on a sky page (e.g. the Friction graph steps), shown on the laptop.
  async workFor(periodId) {
    this.workCache ||= {};
    if (!this.workCache[periodId]) this.workCache[periodId] = (await this.ctx.storage.get("work:" + periodId)) || {};
    return this.workCache[periodId];
  }
  async saveWork(msg, stu) {
    if (!stu) return;
    const page = Math.round(Number(msg.page));
    if (!(page >= 1 && page <= 18)) return;
    const data = msg.data && typeof msg.data === "object" ? msg.data : null;
    if (!data || JSON.stringify(data).length > 4000) return;
    const w = await this.workFor(stu.periodId);
    (w[page] ||= {})[stu.id] = { name: stu.name, data, t: Date.now() };
    await this.ctx.storage.put("work:" + stu.periodId, w);
    this.broadcast({ teachersOnly: true });
  }

  async saveAnswer(msg, stu) {
    if (!stu || !this.run || this.run.periodId !== stu.periodId || msg.qid !== this.run.qid) return;
    if (this.run.endsAt !== null && Date.now() > this.run.endsAt + LATE_MS) return;
    const q = this.findQuestion(msg.qid);
    if (!q) return;
    if (q.type === "rank") {
      const o = Array.isArray(msg.order) ? msg.order.map(Number) : [];
      if (o.length !== q.options.length || [...o].sort((a, b) => a - b).some((v, i) => v !== i)) return;
      this.cur.data[stu.id] = { order: o, t: Date.now() };
    } else if (q.type === "mc") {
      const c = Number(msg.choice);
      if (!Number.isInteger(c) || c < 0 || c >= q.options.length) return;
      this.cur.data[stu.id] = { choice: c, t: Date.now() };
    } else {
      const text = String(msg.text || "").slice(0, MAX_ANSWER);
      if (text.trim()) this.cur.data[stu.id] = { text, t: Date.now() };
      else delete this.cur.data[stu.id];
    }
    await this.ctx.storage.put(this.cur.key, this.cur.data);
    this.broadcast({ teachersOnly: true });
  }

  async putRun() {
    if (this.run) await this.ctx.storage.put("run", this.run);
    else await this.ctx.storage.delete("run");
    await this.setAlarms();
  }

  // One alarm serves both the sky question timer and the automatic end of class.
  async setAlarms() {
    const t = [];
    if (this.run && this.run.endsAt !== null && !this.runClosed()) t.push(this.run.endsAt);
    if (this.live && this.live.autoEndAt) t.push(this.live.autoEndAt);
    const a = this.live && this.live.ask;
    if (a && !a.paused) t.push(a.endsAt + ASK_GRACE); // close the question once its time is up
    const gc = this.live && this.live.gc;
    if (gc && gc.phase !== "result" && gc.phase !== "ended") t.push(this.gcEnd(gc));
    if (t.length) await this.ctx.storage.setAlarm(Math.min(...t));
    else await this.ctx.storage.deleteAlarm();
  }

  async putFocus(qid) {
    this.focus = qid || null;
    this.shown = { ids: [], chart: false };
    await this.ctx.storage.put("focus", this.focus);
    await this.ctx.storage.put("shown", this.shown);
  }

  async pageChanged() {
    if (this.run && this.runClosed()) {
      this.run = null;
      await this.putRun();
    }
    if (!this.run) {
      const list = this.skyq[this.sky] || [];
      await this.putFocus(list.length ? list[0].id : null);
    } else {
      // a question is still running: keep it, but take answers off the iPad so the new page shows
      this.shown = { ids: [], chart: false };
      await this.ctx.storage.put("shown", this.shown);
    }
  }

  // The timer ran out: tell everyone.
  async alarm() {
    // a sent question's time ran out: go on to its next part, or close it (after a moment for the last answers to save)
    const a = this.live && this.live.ask;
    if (a && !a.paused && Date.now() >= a.endsAt + ASK_GRACE - 1000) {
      const set = this.live.askSet;
      if (set && set.i + 1 < set.parts.length) await this.startPart(set.i + 1);
      else {
        this.live.ask = null; this.live.askSet = null;
        // a question that appeared by itself: the next one set to appear by itself in the same page state comes up
        const pg = a.blockId && this.pages().find((p) => p.id === a.pageId);
        const qb = pg && (pg.blocks || []).find((b) => b.id === a.blockId);
        if (qb && qb.auto && !this.live.staged) this.autoStage(pg, this.stateNow(pg));
        await this.ctx.storage.put("live", this.live);
      }
    }
    const gc = this.live && this.live.gc;
    if (gc && gc.phase !== "result" && gc.phase !== "ended" && Date.now() >= this.gcEnd(gc) - 500) { this.gcNext(); await this.ctx.storage.put("live", this.live); }
    if (this.live && this.live.autoEndAt && Date.now() >= this.live.autoEndAt - 1000) {
      await this.teacherMessage({ t: "end" });
    }
    await this.setAlarms();
    this.broadcast();
  }

  async skyControl(c) {
    const now = Date.now();
    switch (c.t) {
      case "period": {
        if (this.run && !this.runClosed()) return "Close the running question first.";
        if (!this.roster.periods.some((x) => x.id === c.id)) return "That class period is not on the roster.";
        this.period = c.id;
        await this.ctx.storage.put("skyPeriod", this.period);
        this.run = null;
        await this.putRun();
        await this.putFocus(this.focus);
        break;
      }
      case "focus": {
        if (this.run && !this.runClosed() && c.qid !== this.run.qid) return "Close the running question first.";
        await this.putFocus(c.qid);
        break;
      }
      case "start": {
        const q = this.findQuestion(c.qid);
        if (!q) return "That question is gone.";
        if (!this.period) return "Add a class period on the Roster tab first.";
        this.run = {
          runId: rid(6),
          qid: q.id,
          periodId: this.period,
          startedAt: now,
          endsAt: q.seconds ? now + q.seconds * 1000 : null,
        };
        await this.useResponses(this.period, q.id);
        await this.putFocus(q.id);
        await this.putRun();
        break;
      }
      case "end": {
        if (!this.run) return null;
        this.run.endsAt = now;
        await this.putRun();
        break;
      }
      case "extend": {
        if (!this.run || this.run.endsAt === null) return null;
        this.run.endsAt = Math.max(now, this.run.endsAt) + Math.max(5, Math.min(600, Number(c.s) || 30)) * 1000;
        await this.putRun();
        break;
      }
      case "dismiss": {
        this.run = null;
        await this.putRun();
        break;
      }
      case "show": {
        const ids = this.shown.ids.filter((x) => x !== c.studentId);
        if (c.on) ids.push(String(c.studentId));
        this.shown = { ...this.shown, ids };
        await this.ctx.storage.put("shown", this.shown);
        break;
      }
      case "chart": {
        this.shown = { ...this.shown, chart: !!c.on };
        await this.ctx.storage.put("shown", this.shown);
        break;
      }
      case "clearAway": {
        if (this.away) this.away[this.period] = {};
        break;
      }
      case "clearShown": {
        this.shown = { ids: [], chart: false };
        await this.ctx.storage.put("shown", this.shown);
        break;
      }
      case "clearResponses": {
        if (this.run && this.run.qid === c.qid && !this.runClosed()) return "Close the running question first.";
        const key = this.respKey(this.period, c.qid);
        await this.ctx.storage.delete(key);
        if (this.cur.key === key) this.cur = { key: null, data: {} };
        this.shown = { ids: [], chart: false };
        await this.ctx.storage.put("shown", this.shown);
        break;
      }
      case "zodiac": {
        this.zodiac = { on: c.on === undefined ? this.zodiac.on : !!c.on, free: c.free === undefined ? this.zodiac.free : !!c.free, points: c.points === undefined ? this.zodiac.points || 0 : Math.max(0, Math.min(3, Number(c.points) || 0)) };
        await this.ctx.storage.put("zodiac", this.zodiac);
        break;
      }
      case "signOutAll": {
        this.stokens = {};
        await this.ctx.storage.put("stokens", {});
        break;
      }
      default:
        return "Unknown action.";
    }
    this.broadcast();
    return null;
  }

  async skyTeacherState() {
    const pd = this.roster.periods.find((x) => x.id === this.period) || null;
    const students = pd ? pd.students : [];
    const q = this.focus ? this.findQuestion(this.focus) : null;
    const resp = q && pd ? await this.responsesFor(pd.id, q.id) : {};
    const responses = students
      .filter((st) => resp[st.id])
      .map((st) => ({ studentId: st.id, name: st.name, ...resp[st.id], shown: this.shown.ids.includes(st.id) }))
      .sort((a, b) => a.t - b.t);
    const missing = students.filter((st) => !resp[st.id]).map((st) => st.name);
    let counts = null;
    if (q && q.type === "mc") {
      counts = q.options.map(() => 0);
      for (const r of responses) if (r.choice < counts.length) counts[r.choice]++;
    }
    let rankAvg = null;
    if (q && q.type === "rank") {
      const sum = q.options.map(() => 0);
      for (const r of responses) r.order.forEach((opt, place) => (sum[opt] += place + 1));
      rankAvg = q.options.map((o, i) => ({ name: o, avg: responses.length ? sum[i] / responses.length : 0 })).sort((a, b) => a.avg - b.avg);
    }
    // What the iPad shows. Never includes names.
    const present = { items: [], chart: null };
    if (q) {
      const list = this.shown.ids.map((id) => resp[id]).filter(Boolean);
      present.prompt = q.prompt;
      present.items = q.type === "written" ? list.map((r) => r.text) : [];
      if (q.type === "mc" && this.shown.chart) present.chart = { options: q.options, counts, total: responses.length };
    }
    const connected = new Set();
    for (const ws of this.ctx.getWebSockets("student")) {
      if (ws.readyState !== 1) continue;
      const stu = this.studentFrom((ws.deserializeAttachment() || {}).stoken);
      if (stu) connected.add(stu.id);
    }
    const now = Date.now();
    for (const info of this.pollers.values()) if (info.stuId && now - info.t <= POLL_PRESENT_MS) connected.add(info.stuId);
    return {
      n: this.sky,
      zodiac: this.zodiac,
      periodId: this.period,
      periods: this.roster.periods.map((x) => ({ id: x.id, name: x.name, count: x.students.length })),
      qs: this.skyq,
      away: pd && this.away && this.away[pd.id] ? Object.values(this.away[pd.id]).filter((a) => a.count).map((a) => ({ ...a, ms: a.ms + (a.away ? Date.now() - a.since : 0) })).sort((a, b) => (b.away - a.away) || a.name.localeCompare(b.name)) : [],
      work: pd ? Object.values((await this.workFor(pd.id))[this.sky] || {}).sort((a, b) => a.name.localeCompare(b.name)) : [],
      focus: q,
      runPrompt: this.run ? ((this.findQuestion(this.run.qid) || {}).prompt || "") : "",
      run: this.run
        ? { qid: this.run.qid, periodId: this.run.periodId, remainingMs: this.remainingMs(), closed: this.runClosed() }
        : null,
      responses,
      missing,
      answered: responses.length,
      total: students.length,
      counts,
      rankAvg,
      chart: this.shown.chart,
      signedIn: students.filter((st) => connected.has(st.id)).length,
      present,
    };
  }

  async results(periodId) {
    const pd = this.roster.periods.find((x) => x.id === periodId);
    if (!pd) return json({ error: "Choose a class period." }, 400);
    const questions = [];
    const answers = {};
    for (let n = 1; n <= 18; n++) {
      for (const q of this.skyq[n] || []) {
        questions.push({ ...q, page: n });
        answers[q.id] = await this.responsesFor(pd.id, q.id);
      }
    }
    return json({ questions, students: pd.students.map((st) => ({ id: st.id, name: st.name })), answers });
  }

  lessonState(sid, inBlock = true) {
    if (!this.live || !this.liveLesson || !inBlock) return { live: false, inClass: !!this.live && inBlock };
    const unlocked = this.live.unlocked;
    // students only get the questions that run on their own; the ones the teacher sends stay private until sent
    const pages = this.pages().slice(0, unlocked + 1).map((pg) => {
      const pq = this.pageQs(pg);
      if (!pq.length) return pg;
      const word = (v) => (/^[A-Za-z0-9_-]{1,40}$/.test(v || "") ? v : "");
      const qs = pq.filter((q) => q && q.mode === "student" && Array.isArray(q.parts)).map((q) => ({
        id: q.id, mode: "student",
        trigger: q.trigger && q.trigger.type === "after"
          ? { type: "after", afterId: word(q.trigger.afterId), delay: Math.max(0, Math.min(Number(q.trigger.delay) || 0, 600)) }
          : { type: "sim", event: word(q.trigger && q.trigger.event) },
        command: word(q.command),
        noSim: !!q.noSim,
        parts: q.parts.slice(0, 8).map((p) => ({ prompt: String((p && p.prompt) || "").slice(0, 2000), imageId: (p && p.imageId) || "", sim: (p && p.sim) || "",
          min: Math.max(0.5, Math.min(Number(p && p.min) || 3, 60)) })),
      }));
      return { ...pg, questions: qs };
    });
    const myVotes = {};
    const closed = {};
    for (const pg of pages) for (const poll of pollsOf(pg)) {
      const k = pollKey(pg, poll), v = this.votes[k];
      if (v && sid in v) myVotes[k] = v[sid];
      if (this.live.revealed[k]) closed[k] = true;
    }
    return {
      live: true,
      sessionId: this.live.sessionId,
      title: this.liveLesson.title,
      lid: this.live.lessonId || "",
      unlocked,
      from: this.live.from || 0,
      total: this.pages().length,
      pages,
      myVotes,
      closed,
      goto: this.live.goto || null,
      stateOf: this.live.states || {},
      stepOf: this.stepMap(),
      staged: this.live.staged || null,
      simTrig: this.live.simTrig || {}, // sim questions the teacher has opened (qid -> time)
      simCmd: this.live.simCmd || null, // sim commands the teacher pressed: { n, list: [{ n, sim, name }] }
    };
  }

  // sims on the running lesson's pages that have questions the teacher opens by hand, for the Control room buttons
  async simTrigList() {
    if (!this.live || !this.liveLesson) return [];
    const ids = [...new Set((JSON.stringify(this.pages()).match(/\/sim\/[a-z0-9]+/g) || []).map((x) => x.slice(5)))];
    const index = (await this.ctx.storage.get("sims")) || [];
    const out = [];
    for (const id of ids) {
      const rec = await this.ctx.storage.get("simset:" + id);
      const u = rec && rec.setups.find((x) => x.id === rec.active);
      if (!u) continue;
      u.questions.forEach((q, i) => { if (q.when && q.when.type === "manual") out.push({ sim: id, name: (index.find((x) => x.id === id) || {}).name || "Sim", qid: q.id, n: i + 1, text: q.text, wait: q.wait || 0, at: (this.live.simTrig || {})[q.id] || 0 }); });
    }
    return out;
  }

  presence() {
    const now = Date.now();
    const seen = new Map(); // sid -> { page, mode }
    for (const ws of this.ctx.getWebSockets("student")) {
      if (ws.readyState !== 1) continue; // closing or closed
      const a = ws.deserializeAttachment() || {};
      if (a.sid) seen.set(a.sid, { page: a.page || 0, mode: "live" });
    }
    for (const [sid, info] of this.pollers) {
      if (now - info.t > POLL_PRESENT_MS) this.pollers.delete(sid);
      else if (!seen.has(sid)) seen.set(sid, { page: info.page || 0, mode: "polling" });
    }
    const onPage = {};
    let live = 0;
    for (const v of seen.values()) {
      onPage[v.page] = (onPage[v.page] || 0) + 1;
      if (v.mode === "live") live++;
    }
    return { count: seen.size, live, polling: seen.size - live, onPage };
  }

  // Signed-in students for the live list: code, page, connected or not, and time away this class.
  // Codes only; the teacher's computer swaps in names from its own file.
  studentList() {
    const now = Date.now();
    const on = new Map(); // code -> page
    for (const ws of this.ctx.getWebSockets("student")) {
      if (ws.readyState !== 1) continue;
      const a = ws.deserializeAttachment() || {};
      const stu = this.studentFrom(a.stoken);
      if (stu) on.set(stu.name, a.page || 0);
    }
    for (const info of this.pollers.values()) {
      if (info.code && now - info.t <= POLL_PRESENT_MS && !on.has(info.code)) on.set(info.code, info.page || 0);
    }
    // everyone on the class list, signed in or not
    const cls = new Map();
    for (const pd of this.roster.periods) for (const st of pd.students) cls.set(st.code, pd.name);
    const codes = new Set([...cls.keys(), ...on.keys(), ...Object.keys(this.watch)]);
    return [...codes].map((code) => {
      const w = this.watch[code] || { away: false, count: 0, ms: 0, since: 0 };
      return { code, cls: cls.get(code) || "", connected: on.has(code), page: on.has(code) ? on.get(code) : null,
        away: w.away, count: w.count, ms: w.ms + (w.away ? now - w.since : 0), awaySince: w.away ? w.since : 0 };
    });
  }

  async teacherState() {
    const tallies = {};
    if (this.live) {
      for (const pg of this.pages()) {
        for (const poll of pollsOf(pg)) { const k = pollKey(pg, poll); tallies[k] = tallyOf(poll, this.votes[k]); }
      }
    }
    return {
      live: this.live,
      stepOf: this.stepMap(),
      lesson: this.liveLesson,
      tallies,
      presence: this.presence(),
      students: this.studentList(),
      now: Date.now(),
      askAnswers: this.live && this.live.ask ? this.qa[this.live.ask.id] || {} : {},
      qs: this.qs,
      spCounts: this.spCounts(),
      sq: this.live ? this.sq : [],
      act: this.live ? this.act || {} : {},
      tabRecent: ((this.tablog ||= (await this.ctx.storage.get("tablog")) || [])).filter((x) => Date.now() - x.at < 12 * 3600 * 1000 || !x.back).slice(-40),
      sev: this.live ? this.sev || {} : {},
      simTrigs: await this.simTrigList(),
      sky: await this.skyTeacherState(),
    };
  }

  notePoller(sid, page, stu) {
    const prev = this.pollers.get(sid);
    const pg = Number(page) || 0;
    this.pollers.set(sid, { page: pg, t: Date.now(), stuId: stu ? stu.id : null, code: stu ? stu.name : null });
    if (!prev || prev.page !== pg) this.broadcast({ teachersOnly: true });
  }

  // ---------------------------------------------------------------- websockets
  openSocket(request, url) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    const role = url.searchParams.get("role");
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    if (role === "teacher") {
      const wt = url.searchParams.get("token");
      if (!this.isStaff(wt)) return new Response("not signed in", { status: 401 });
      this.ctx.acceptWebSocket(server, ["teacher"]);
      // an observer's socket gets the teacher's updates but may only ask for a refresh
      server.serializeAttachment(this.checkToken(wt) ? { role: "teacher" } : { role: "observer", user: this.otokens[wt] });
    } else if (role === "screen") {
      this.ctx.acceptWebSocket(server, ["screen"]);
      server.serializeAttachment({ role: "screen" });
    } else {
      const sid = (url.searchParams.get("sid") || "").slice(0, 40);
      if (!sid) return new Response("missing sid", { status: 400 });
      this.ctx.acceptWebSocket(server, ["student"]);
      server.serializeAttachment({
        role: "student",
        sid,
        page: Number(url.searchParams.get("page")) || 0,
        stoken: (url.searchParams.get("stoken") || "").slice(0, 40),
      });
    }
    // send the first state once the socket is live
    this.ctx.waitUntil(
      (async () => {
        await null;
        try {
          if (role === "teacher") server.send(JSON.stringify({ t: "tstate", state: await this.teacherState() }));
          else if (role === "screen") server.send(JSON.stringify({ t: "state", state: this.screenState() }));
          else {
            const a = server.deserializeAttachment();
            server.send(JSON.stringify({ t: "state", state: this.studentState(a.sid, this.studentFrom(a.stoken)) }));
            this.broadcast({ teachersOnly: true });
          }
        } catch {}
      })()
    );
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const a = ws.deserializeAttachment() || {};
    if (a.role === "observer") {
      if (msg.t === "refresh") ws.send(JSON.stringify({ t: "tstate", state: await this.teacherState() }));
    } else if (a.role === "teacher") {
      if (msg.t === "refresh") ws.send(JSON.stringify({ t: "tstate", state: await this.teacherState() }));
      else await this.teacherMessage(msg);
    } else if (a.role === "student") {
      if (msg.t === "page") {
        a.page = Number(msg.page) || 0;
        ws.serializeAttachment(a);
        this.broadcast({ teachersOnly: true });
      } else {
        await this.studentMessage(a.sid, msg, this.studentFrom(a.stoken));
        if (msg.t === "answer") ws.send(JSON.stringify({ t: "saved", n: msg.n }));
      }
    }
  }

  async webSocketClose(ws) {
    try {
      ws.close();
    } catch {}
    this.broadcast({ teachersOnly: true });
  }

  async webSocketError(ws) {
    this.broadcast({ teachersOnly: true });
  }

  sendToStudent(sid) {
    for (const ws of this.ctx.getWebSockets("student")) {
      const a = ws.deserializeAttachment() || {};
      if (a.sid === sid) {
        try {
          ws.send(JSON.stringify({ t: "state", state: this.studentState(sid, this.studentFrom(a.stoken)) }));
        } catch {}
      }
    }
  }

  broadcast({ teachersOnly = false } = {}) {
    this.ctx.waitUntil(
      (async () => {
        const t = JSON.stringify({ t: "tstate", state: await this.teacherState() });
        for (const ws of this.ctx.getWebSockets("teacher")) {
          try {
            ws.send(t);
          } catch {}
        }
        if (teachersOnly) return;
        const sc = JSON.stringify({ t: "state", state: this.screenState() });
        for (const ws of this.ctx.getWebSockets("screen")) {
          try { ws.send(sc); } catch {}
        }
        for (const ws of this.ctx.getWebSockets("student")) {
          const a = ws.deserializeAttachment() || {};
          try {
            ws.send(JSON.stringify({ t: "state", state: this.studentState(a.sid, this.studentFrom(a.stoken)) }));
          } catch {}
        }
      })()
    );
  }
}
