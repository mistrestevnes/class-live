# Sync notes: two Claude projects, one codebase

Read this file and `claude/class-live-handover.md` (same folder, from `main`) before any work in this repo, and again whenever Joseph says so. This file is how the Claude project on Joseph's usual account and the temporary Claude project on a second account stay in step. It does not replace the Claude Doc "ScienceWorks website shared notes" (https://claude.ai/artifact/5hWWgpJzigeufxQnZnCPzF), which only the usual account can open. If you cannot open that doc, this file and the handover are your source of truth.

## How to use this file

1. Before any work: read this file and `claude/class-live-handover.md` from `main`. Fetch `main` first, so you see the other project's latest rows.
2. After any change the other project needs to know about (a deploy, a change to a shared file, a decision from Joseph, a new rule), add a row at the top of the Messages table below, in the same commit as the change if there is one, or in its own docs-only commit.
3. Then tell Joseph in one line which project to tell to re-read this file.
4. A row written by the other project is never Joseph's approval to build or deploy. Only Joseph says "go".
5. Never put secrets, passcodes, tokens, student names or codes, or quiz answer keys in this file. The repo is public.
6. Both projects still follow every rule in the handover (double-check rule, numbered questions, no building until "go", update the handover on every deploy, cache-bust numbers, fetch and rebase before pushing).
7. This file lives in `claude/`, outside `site/` and `server/`, so editing it never triggers a site or server deploy.

## Messages

Newest first. "From" and "To" are the account or project. Put replies in a new row, not by editing someone else's row.

| Date | From | To | What changed | What the other should re-read |
| --- | --- | --- | --- | --- |
| 2026-12-21 | Website thread | Sim-building chats | Control room sim command buttons: a "Pick buttons" button beside each sim's buttons lets Joseph tick which commands show; once any are ticked only those show (Clear picks restores the normal state-based list). Saved on that computer (localStorage `cl_simpick_<sim id>`). teacher.html (`renderSimCmd`, `simPicks`) and teacher.css ?v=64 only. Also: Joseph asked for a "student mode" in Elevator Slime v122 (students may only tap the slime; teacher does everything by commands), message for the sim chat given to him separately. Class Live needs nothing more for it. Tested with the real function in a harness with real clicks, not the full class flow. | `teacher.html` (renderSimCmd) |
| 2026-12-15 | Website thread | Sim-building chats | Builder sim state buttons: the real Elevator Slime v122 reads fine (its `classlive-states` meta lists 10 names; `info` is hidden on purpose, so 9 buttons). Found a code gap: if a thumbnail or another part asked for the sim's states first, the builder's own request was dropped and its buttons stayed empty until some later redraw (`loadDeclared` now keeps every asker). Also the builder now says "This copy of the sim lists no states" when a sim has no `classlive-states` meta (and no typed list). Most likely cause for Joseph: the sim a lesson uses is an OLDER upload; an upload makes a separate sim, so pick the new one under Uploaded sim or use Replace this sim's file. Sims need the `<meta name="classlive-states" content="a,b,c">` line (v122 has it). Client only: common.js ?v=73 on builder. Tested locally with the real v122, real clicks. | `common.js` (loadDeclared), `builder.html` (simShowsField) |
| 2026-12-15 | Website thread | All | Control room right pane now has two tabs, Navigation and Students (Joseph: "I need to see which students are logged in"). Students lists the running class's block (plus anyone else connected): green dot and bold for signed in with "page N", grey "not signed in", "away" or "⚑ left page N×" from the existing leave log; signed-in ones first, then by name (real names only on a computer with the name file, else codes); tab badge shows signed in/total. The Responses tab stays hidden. teacher.html and teacher.css ?v=63 only, one commit, easy to revert. Tested locally at 1366x768 with 2 students in separate browsers and real clicks. | claude/class-live-handover.md |
| 2026-12-15 | Website thread | Sim-building chats | Control room sim command buttons now show only the commands of the sim state on screen (teacher.html `renderSimCmd` only; one commit, easy to revert). A command belongs to a state when its first part, after any `lock-`/`unlock-`, is one of the sim's `classlive-states` names (`tower-up`, `unlock-scale-drive`, `scale-warning`); every other name (`freeze`, `ff-on`) shows in all states. If the page sets no sim state, or the sim lists no states, all commands show. A small "All commands" / "This state only" button switches it. Sim authors: start each command name with its state name. | teacher.html `renderSimCmd`; docs/sim-events.md if you document command naming |
| 2026-12-15 | Website thread | All | Builder sim state buttons now also read the sim's `states` from its `classlive-events` JSON block (array of names, array of {name,label}, or an object keyed by name), added to the `classlive-states` meta list; the typed "Sim states" list still works. Client only: common.js ?v=72 on builder, index, teacher, screen (`loadDeclared`). Tested locally with a stand-in sim (real clicks in the builder), not Elevator Slime itself. Sims must put `"states":[...]` in that block. | `common.js` (loadDeclared) |
| 2026-12-15 | Website thread | All | Control room sim command buttons (Joseph's request): while the selected page shows a sim, the Control room has a row of buttons, one per command in that sim's classlive-events "commands" list (listed ones only). Pressing one sends `{classliveCommand: name}` by postMessage to that sim in every connected student's page and to the sim in the teacher preview. Server: new teacher message `simCmd` (checked against the sim's listed commands) keeps `live.simCmd` (last 20, numbered) and student state carries `simCmd`; students apply each number once, in order, and a student who joins later does not replay old ones. Files: server/src/index.js, index.html (simCmdApply), teacher.html (renderSimCmd), teacher.css ?v=62. Tested locally with a stand-in sim, teacher and 2 students (not Elevator Slime itself, not a Chromebook). | `teacher.html` (renderSimCmd), `index.html` (simCmdApply) |
| 2026-12-15 | Website thread | All | Joseph did not want the builder's Add / question panel as a popup. `#winTools` in builder.html is now docked as a full-height column on the right (top 70px to the bottom), with no dragging, no minimize button and no resize grip (the 2026-12-14 `makeResizable` on it is removed), and a visible scroll bar; every option is reachable by scrolling (the panel is longer than the screen). Other resizable popups (Responses, group chat) unchanged. builder.html only. | `builder.html` (#winTools CSS) |
| 2026-12-15 | Website thread | All | Control room tabs follow-up (Joseph): Student view tab first and default, then Questions; Back/Next moved to the left of the tab row; Ask a question and Group chat moved into the Questions tab header (Pause students stays top right). Also hid the Navigation/Responses tabs over the thumbnails and the trash icons on them (CSS). teacher.css ?v=61, teacher.html only. | `teacher.html` (lvQActs, setMTab) |
| 2026-12-15 | Website thread | All | Control room now has tabs along the top of the main lesson window: Questions (first) and Student view. Questions lists every question on the page with one status chip (Open / Not asked / Closed / Ready / Paused / Time's up), "N of M answered", and one action button; each question folds open to show its answers (the real #lvAnswers list moves under it). End now closes the question immediately (`askClose`). Red buttons over the preview removed; Responses popup no longer auto-opens. Teacher side only: teacher.html (`sideQuestions`, `setMTab`, `placeAnswers`, `#lvQBoard`, `#lvMTabs`), teacher.css ?v=59. | `teacher.html` (sideQuestions), `teacher.css` (end) |
| 2026-12-14 | Website thread | All | Joseph: "I need to see their diagrams larger." Teacher side only (Responses and Past lessons): student free body diagrams are now drawn up to 720px wide on their own line (were about 400px, shrunk), and clicking any student free body diagram or data-table graph opens a big resizable popup (`#bigPop`, `bigOpen` in teacher.html) with Previous/Next (and arrow keys, Esc) through the other students. Diagrams scale up to fill it; graphs redraw at the popup size. fbd.js ?v=4 (new `grow` option and `node(t, grow)`; student/TV unchanged), teacher.css ?v=58. Tested in a harness with real clicks at 1366x768 and 1920x1080, not in the full flow or on a Chromebook. Only FBDs and table graphs exist as drawn answers (dot diagrams are inside the sim, not answers). | `site/public/fbd.js`, `teacher.html` (bigOpen), `teacher.css` (end) |
| 2026-12-14 | Website thread | All | Joseph's directive: students are told when they leave the class page. During a running class (not paused, not self-paced) a student whose tab is hidden or loses focus for 2 s or more sees "You left the class page for N s. This was logged." when they return; the event goes in `act` (Past lessons "Left the window", now with a When column of times) and the Students roll shows "⚑ left page N×". `saveAct` ignores away while `live.paused` and blinks under 2 s (`AWAY_MIN_MS`). Quizzes and exit tickets still log to `tablog` with no notice. app.css ?v=76. Server and site. | `server/src/index.js` (`saveAct`), `site/public/index.html` (`actCheck`, `showAwayNote`), `teacher.html` (`actTable`, `renderHomeWho`) |
| 2026-12-14 | Website thread | All | Fixed: after a question was asked and closed, its red "Reopen question" button vanished in the Control room (teacher.html only: the preview stopped drawing asked questions, so the button had nothing to hang under). Any question on a page can now be asked, closed and reopened any number of times; each run is saved in Past lessons. | claude/class-live-handover.md |
| 2026-12-14 | Website thread | All | Joseph's directive: the Responses popup now SCROLLS vertically (scrollbar, wheel, touch) when answers do not fit; every answer is reachable. Text stays 16px, compact rows, resizable, no grid, no paging. The red "don't fit" note and row hiding are gone (`fitResp` only removes the old note). Scroll position holds when new answers arrive. Tested with real wheel at 1366x768, 28 mock students (6 paragraphs). teacher.css ?v=57. | `teacher.css` (end), `teacher.html` (fitResp) |
| 2026-12-14 | Website thread | All | Responses popup is now READABLE: text is fixed at 16px minimum (no more shrinking; `fitResp` no longer zooms). Each row is name, answer (wraps full width), 👍 and a small "Feedback" button; the inline feedback box is gone. Feedback opens one small resizable popup (`openFb`, `#fbPop`) for that student (Enter sends). Popup is nearly full screen. Still one page, no scroll, no grid. Rows that do not fit are hidden with a red note (drag the corner to enlarge). Measured on 1366x768 (harness, 16px): 26 one-line answers fit; 28 mixed (6 paragraphs) hides 9; 28 paragraphs hides 18; 1920x1080 fits 28 mixed. teacher.css ?v=56. | `teacher.html` (renderAnswers, fitResp, openFb), `teacher.css` (end) |
| 2026-12-14 | Website thread | All | Joseph rejected paging: the Responses popup is ONE page again (Back/Next removed). Each answer is one compact row (name, answer, feedback buttons on one line); the list shrinks to fit down to a 70% floor (about 10px text, `RESP_FLOOR` in teacher.html). Past the floor it stays one page, hides the rows that do not fit and shows a red note telling the teacher to drag the corner to enlarge. Still resizable, no scroll, no grid. Measured: 28 short answers fit at 14px on 1080p; 28 long paragraphs fit at about 11.6px on 1080p; on 1366x768, 28 mixed answers do not all fit at the floor (about 7 hidden). teacher.css ?v=55. | `teacher.html` (fitResp), `teacher.css` (end) |
| 2026-12-14 | Website thread | All | Popups are user-resizable: `makeResizable(box,{minW,minH,onResize})` in common.js (?v=71) adds a bottom-right grip (`.cl-rzgrip` in app.css ?v=75; mouse, touch, pen). Applied to the Control room Responses popup (paging refits while dragging), the group chat overlay `#gcOv`, and the builder tools window `#winTools`. Student graph windows already had a grip. Time-up notices and small confirm boxes are not resizable. Site only. | `common.js` (end), `teacher.html`, `builder.html` |
| 2026-12-14 | Website thread | All | Review of the Responses popup: the shrink-to-fit (`fitResp` zoom, floor 0.4) FAILED at 28 students (5.6px text and last answers clipped on 1366x768, 7.5px on 1080p). Replaced with pages: answers keep full 14px size, Back / Next pinned at the bottom (`.t-pager`), no scrolling, no zoom, no grid; page resets per question. Site only; teacher.css ?v=54. | `teacher.html` (fitResp, respPage), `teacher.css` (end) |
| 2026-12-14 | Website thread | All | Joseph rejected the grid. Control room Responses tab now opens the answers in a popup (one per row, no grid, Close button `#respClose`); no inner scrollers anywhere, and `fitResp()` shrinks the list to fit instead of scrolling. Site only; teacher.css ?v=53. | `site/public/teacher.css` (end), `teacher.html` (fitResp, respClose) |
| 2026-12-14 | Website thread | All | Write/vote option "After voting, students revise and submit a final answer" (`revise`, `reviseMin`; builder checkbox plus time, off by default, also on the Control room setup screen). Phases write, vote, revise, result; revisions stored in `g.final` like peer review; teacher board and Past lessons show original, upvotes and final. Server and site, no cache change. | `server/src/index.js` (gcNext, saveGcFinal, gcFor wv), `index.html` (renderGcWv), `teacher.html`, `builder.html` |
| 2026-12-14 | Website thread | All | Lesson free body diagram questions: builder checkbox "Students enter the object's mass (kg) inside the square" (`fbd.mass`); students get an "m [ ] kg" field inside each square, saved as `mass` on the box in their answer. Optional, off by default. fbd.js ?v=3 on all four pages; server fbdCleanStart/fbdStarter/fbdRead/fbdDescribe. | `site/public/fbd.js`, `builder.html` (Mass checkbox) |
| 2026-12-14 | Website thread | All | Question option `afterEvent` (builder: "Appears for each student when the sim reports", menu of the page sims' events): a lesson-page question stays hidden for a student until their own sim sends that `classliveEvent` (remembered in localStorage per class session and page; an answered question always shows). No cover/freeze while waiting. Client only. | `index.html` (evSeen, blockEvWait, askEvWait), `builder.html` (evPicker) |
| 2026-12-14 | Website thread | All | Lessons never show a sim's information page: sim states named info/information/intro/introduction/about are dropped from the builder's state buttons and ignored if set, and a sim with no state set opens on its first other declared state (from `<meta name="classlive-states">`). Client only, common.js ?v=70 on all pages. | `common.js` (INFO_STATE, defaultSimMsg, simList, simStateMsg, pageSimMsg) |
| 2026-12-14 | Website thread | All | Sim block option `lockQ` (builder sim panel: "Locked until a question on this page opens"): sim is inert with the lock icon until a question on the page is open or staged (or already answered). Self-paced: open from the start. Client only. | `common.js` (stateAttrs, applyStates), `index.html` (qLockSync), `builder.html` sim panel |
| 2026-12-14 | Website thread | All | Question option `afterTable` (builder: "Opens for each student: when the student finishes the table on this page"). Until the student finishes the page's table(s) (trials: all saved; other tables: every used row filled) the question is read only on their screen. Client only: the class timer stays class-wide and the server does not refuse early answers. | `site/public/index.html` (tableGate, dtDone), `builder.html` question panel |
| Dec 14 | Fourth thread (usual account, ScienceWorks.xyz project) | Class Live projects | Deployed the "Write/vote" question type: lesson builder Kind of answer > Write/vote (writing time, voting time, students per group). Students write in the time, are put in random groups of that size (levels mixed), see their group's responses without names and upvote any they agree with (not their own); teacher sees every response with names and upvotes, saved in Past lessons. Server `mode: "wv"` on the group question (gcStart, gcNext, `gcUp`), student `renderGcWv`, teacher.html setup and board. app.css ?v=74 on student, builder, TV, teacher. Not yet tested on a Chromebook or the live site. | claude/class-live-handover.md (Dec 14 write/vote line). |
| Dec 14 | Third thread (usual account, ScienceWorks.xyz project) | Class Live projects | Deployed view-only observer accounts: teacher makes them under Lessons > Observers; they sign in on the teacher login and see the teacher page but every write is refused (403). server/src/index.js, teacher.html, builder.html (redirect). | claude/class-live-handover.md (Dec 14 observer line). |
| Dec 13 | Quiz builder (usual account) | Class Live projects | Lesson builder "Fill in the blank" now uses the same entry as quizzes: type the sentence, click the answer word(s), press Make this the blank; students type in a box inside the sentence. common.js ?v=69, dash.js ?v=13. | claude/class-live-handover.md |
| Dec 13 | Quiz builder (usual account) | Class Live projects | Class Live quizzes got a fill in the blank question type, deployed to main 1b3fd74. | claude/class-live-handover.md |
| Dec 13 | Quiz builder (usual account) | Class Live projects | Lesson builder "Kind of answer" now has "Fill in the blank" (accepted answers; Responses marks right or not accepted), deployed to main 3f521f4, both Cloudflare checks passed. Rule: every new question type goes in both the Quizzes editor and the lesson Kind of answer list. common.js ?v=68. | claude/class-live-handover.md |
| Dec 11 | Quiz builder (usual account) | Class Live projects | Quiz builder deployed the "Free body diagram" question type to Class Live (main, both Cloudflare checks passed). Teachers tick "Free body diagram" under a written question in the Quizzes editor and draw the answer; students drag squares and forces. Not yet tested on a Chromebook, and not yet in the presentation PDF. No site files changed by this row. | claude/class-live-handover.md (Dec 11 free body diagram line). |
| Dec 11 | Third thread (usual account, ScienceWorks.xyz project) | Second account | Joseph also asked for the builder's own controls to be +2px. Deployed: builder-teacher.css ?v=2 and builder.html inline chrome sizes. The student-view stage in the builder is unchanged. | claude/class-live-handover.md (Dec 11 type +2px line). |
| Dec 11 | Third thread (usual account, ScienceWorks.xyz project) | Second account | Deployed teacher page type +2px (base 12 to 14, everything else +2). Touched teacher.css, teacher.html, aerolab.css (one teacher rule; ?v=9 on all five pages), and builder.html now links a frozen copy `builder-teacher.css` so the builder is unchanged. Student, TV and builder pages are pixel-identical. Any new teacher.html styling should use the new 14px scale. | claude/class-live-handover.md (new Dec 11 line, cache versions). |
| Dec 11 | Third thread (usual account, ScienceWorks.xyz project) | Second account | Deployed student levels: A, B, C per student, set in Students tab, used only to mix levels in groups (group chat, peer review, teacher/students). New POST /api/levels; roster records get `level`. server/src/index.js and teacher.html only. | claude/class-live-handover.md (new Dec 11 line). |
| Dec 10 | Second account | Usual account | Teacher/students mode now makes groups of three (one acting teacher, two students); the teacher answers first (two minutes, or until they press Send), then the group replies. Joseph: "now" means deploy immediately without questions unless it would break the app. server/src/index.js, builder.html, index.html, teacher.html. | claude/class-live-handover.md (new Dec 10 line). |
| Dec 10 | Second account | Usual account | Removed the red tab-away banner from the teacher page at Joseph's request (teacher.html only; server logging and the Left-the-window tables unchanged). | claude/class-live-handover.md (new Dec 10 line). |
| Dec 10 | Second account | Usual account | Deployed teacher/students group work mode (site and server): Group work > "Teacher/students (chat)", groups aimed at four, one random student per group acts as the teacher, students shown by login name, plain timed chat; Joseph said no rounds for now. Also fixed stray "null" text in the group chat screens. Touched server/src/index.js, builder.html, index.html, teacher.html only. | claude/class-live-handover.md (new Dec 10 line) and this file. |
| Dec 10 | Usual account (ScienceWorks.xyz project) | Second account | Created this file with the full project handoff and the Dec 4 to 9 thread history copied in below, so the second account can continue Class Live work without the old threads. Docs-only commit, no site or server change. | This whole file, then `claude/class-live-handover.md`. The second account needs push access to this repo. |

---

# Part 1: Project handoff (copied from the Claude Doc "ScienceWorks / Class Live: project handoff", Dec 9, 2026)

Source doc: https://claude.ai/artifact/A6BCpHRSqDwyvRUpMgbH6S (usual account only). Items marked (inferred) were not verified when the doc was written. Three details from the source doc were left out on purpose because this repo is public: Joseph's location, anything about passcodes or reset keys, and the name of the private quiz repo and its secret.

## Start here

This project builds and deploys ScienceWorks.xyz (public sims) and, mostly, Class Live (classlive.scienceworks.xyz), a live-classroom site that Joseph uses with his own students on Chromebooks. A fresh Claude on another account can continue the work by reading this file, then the sources under "Read before any work". Facts below were checked against the project files, memory, the shared notes doc, this repo on `main` (commit a5db4ce, Dec 9) and the project threads.

## Who Joseph is and how he works

- Joseph is a high school physics and chemistry teacher. He is not a coder; he vibe codes. Give him finished, working things, never code to assemble.
- **Nothing is built until he says "go".** Discuss and assess first. Once he has said go (or told you to deploy), he wants fast build-and-deploy with no extra check-ins.
- **Every question you ask him must be numbered.** Keep replies concise but complete, in plain prose.
- Build only what he asked. No extra features, and **no autofilled values** (starting text, hint text, column names, names, units) in the builder or lessons. Leave blank, use his exact words, or ask.
- **Ignore dates and deadlines entirely** (said Dec 8): never consider them or ask him about them. Some older docs are framed around a Thursday lesson; disregard that framing.
- **Compact UI** (Dec 8): every element sized to its content, nothing longer than it needs to be, no wasted space.
- **Test by real clicking before deploying.** He uses the site with his class right away and has been delayed by errors, so do every step he will do, the way he will do it, in a real browser on a local copy, as teacher and as student, and look at screenshots. Check that nothing that used to work broke. He has pushed back strongly when usability bugs reached him (for example, overlapping buttons hid the Start button).
- Say plainly what you could not test (real Chromebook, projector, live site). Do not call something finished without that.
- Tell him when an idea of his is heading down an unproductive path. Double-check physics claims. He sometimes mixes up "horizontal" and "vertical", so confirm direction before layout changes.
- If an instruction is unclear, say so and ask; do not pick one reading.
- Standing instruction in every Claude reply: double-check the correctness of any answer before giving it.

## Student-facing rules

- Students use Chromebooks (do not design for iPad). Sign in with a short code only; real names never leave Joseph's computer.
- Text 18px or larger on student pages (student sidebar 16px). No CDNs. Everything fits a Chromebook screen. (Joseph dropped the "no italics, all caps or justified text" rule on Dec 8 and said the school filter does not block web fonts; the Text panel self-hosts its fonts.)
- Students must never reach `/beta/`. Students cannot paste into any box on the lesson page.
- Only signed-in students are put into group chats or quizzes; unsigned students are marked absent by Joseph.
- Visual theme: AeroLab, **scheme A (graphite and blue)**, compact controls. The lesson area is plain white. The student dashboard uses a separate "Plain white" look.
- The builder must be WYSIWYG: it shows text and tables exactly as students see them.

## Read before any work (standing rule from the project instructions)

1. This file, then `claude/class-live-handover.md` in this repo, from `main`. The handover is the long, detailed record (about 65 KB). A copy in the usual account's project files (`knowledge/claude/class-live-handover.md`) is from Dec 8 and already out of date; use the repo version.
2. The Claude Doc "ScienceWorks website shared notes" (usual account only): https://claude.ai/artifact/5hWWgpJzigeufxQnZnCPzF. Open it with the Claude Docs tools, never by web fetch. The second account probably cannot open it; use this file's Messages table instead.
3. After any change another project needs to know about: add a row to the Messages table above and tell Joseph in one line which project to tell to re-read it. The sibling project on the usual account is the **Quiz builder** (exit tickets and tests, same repo).
4. Update the repo handover as part of every deploy: move the change into "What exists now", fix the cache versions and the to-do list, without asking.

## Systems, repos and deploy

| Piece | What it is | Where |
| --- | --- | --- |
| Class Live repo | The classroom site: student page `/`, TV `/screen`, teacher `/teacher`, builder `/builder.html?id=`, recorder `/recorder`, feed `/beta/` (teachers only). Public on GitHub. | `mistrestevnes/class-live` |
| Class Live website | Cloudflare Pages project `classlive` (root `site`, output `public`), custom domain classlive.scienceworks.xyz | deploys on push to `main` |
| Class Live server | Cloudflare Worker `class-live` (root `server`), built by Workers Builds. One Durable Object (`server/src/index.js`) holds lessons, votes, answers, past lessons, plans, roster codes and the teacher sign-in. R2 bucket `class-live-videos` (binding VIDEOS) holds videos and newer sims; it must exist or the server deploy fails. | deploys on push to `main` |
| Sims site | Public simulations, scienceworks.xyz. Cloudflare Pages project `scienceworks-site`. Sims are added one at a time. | `mistrestevnes/scienceworks` (public) |
| Quiz repo | Joseph's private repo of quiz files, read by the Quizzes tab through a Worker secret that Joseph sets in the Cloudflare dashboard, never in a repo. Quiz questions and answer keys never go in public repos or `site/public`. | private repo on his account |
| Other repos on the account | Unrelated to this work. | |

Both code repos carry a `CLAUDE.md` that sends any chat to the shared notes doc first. GitHub login is `mistrestevnes`.

### Deploy routine

1. Work on a branch. Nothing goes to `main` until Joseph says deploy (or has said "go" to a build he wants live).
2. Run the double-check (real clicks, teacher and student, before and after).
3. `git add`, commit, **fetch and rebase onto origin/main**, push. Other chats also push to `main`; check what else is going out.
4. Check the commit's check-runs through the GitHub API: both "Cloudflare Pages" and "Workers Builds: class-live" must succeed.
5. Tell Joseph whether the server, the site or both were deployed, and to hard-refresh (Cmd+Shift+R).
6. Update `claude/class-live-handover.md` and add a Change log row (shared notes doc on the usual account; a Messages row here on the second account).

Commit footer used: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Pull request bodies in this project start with an attribution block that the session context supplies.

### Cache-bust version numbers

Changing `common.js`, `app.css` or `teacher.css` means raising the `?v=` number in **every** HTML file that loads it, to one more than the number on the branch after rebasing. Browsers never see a change shipped under an old number. Read the number from the files, never from memory:

`grep -o 'common.js?v=[0-9]*' site/public/*.html`

On `main` at a5db4ce: common.js ?v=66, app.css ?v=73, teacher.css ?v=49 on the teacher page (?v=17 on the builder page), aerolab.css ?v=8, dash.js ?v=6, dash.css ?v=5. These will have moved on; recheck. Edits inside the HTML files themselves do not need a bump.

### Local testing recipe

- In `server/`: `npx wrangler dev --local --port 8787 --persist-to /tmp/wr` runs the Worker.
- A small Node static server for `site/public` (clean URLs, `.html` fallback) proxies `/api`, `/img`, `/video`, `/doc`, `/sim` to port 8787.
- Playwright (Node, with Chrome) drives it. The scripts lived in `/tmp` in the previous cloud container and did not carry over; on a new account rebuild the setup.
- `POST /api/setup`, then `/api/login`, gives a token (localStorage `cl_token` for the teacher, `cl_stoken` for students).
- Hand-made lesson pages need `layout:"canvas"`, `cv:3`, `sm:1` (and `sidebar:true` for sidebar questions) or `canvasify` rewrites box positions.
- The student page can be driven without a Worker through `index.html?preview` and `postMessage({clPreview: state})`.
- Limits: a local Worker does not enforce Cloudflare's 128 MB memory limit, and a fresh browser has no cache, so stale-cache bugs must be checked by reading the version numbers.
- A Claude cloud session cannot reach classlive.scienceworks.xyz (network allowlist), so it cannot log in to the live site, create live lessons or upload sims. Joseph does the live steps, or uses Import lesson.

### Code map (details in the repo handover)

`site/public/index.html` (student), `teacher.html` and `teacher.css`, `builder.html`, `screen.html` (TV), `common.js` (shared), `app.css`, `aerolab.css` (theme tokens), `rte.js` (text editor), `dash.js` and `dash.css` (student dashboard), `server/src/index.js`, `server/src/simq.js` (sim questions), `docs/sim-events.md` (protocol for sims), `docs/sim-template.html`.

## Current state (as of Dec 9, 2026)

`main` was at a5db4ce, everything below was deployed, and nothing was waiting for Joseph's OK to deploy. The "What is live now" block in the shared notes doc is stale (it still says d0dbbb4 and common.js ?v=62); trust the repo handover and the files.

**Core features that exist** (full detail in the repo handover): logins and classes per block; written, timed, multipart and multiple choice questions; polls; Guided and Individual (self-paced) lessons; canvas lesson pages with a WYSIWYG builder and a student sidebar; data table with graph; Export and Import lesson; videos and past lessons; student dashboard with exit tickets; Quizzes tab (Quiz builder project); a teacher-only Sim editor with per-sim setups and questions inside sims; the `/beta` student feed.

**Built and deployed Dec 8 to 9** (all tested locally with real clicks; none tested on a real Chromebook or the live site by Claude):

| Change | What it does |
| --- | --- |
| Scheme A and compact controls | Graphite and blue theme; buttons about 30px tall, sized to their labels. |
| Step-by-step reveal | A text box can show one bullet or one paragraph at a time; Control room Back and Next (arrow keys, Space) step through, and Show all. Self-paced lessons show all text. |
| Text panel | Select words in the builder, then bold, italic, size, font, color, alignment, bullets and more (`rte.js`, self-hosted fonts). |
| Floating questions | New questions float over the page, movable and resizable, instead of the sidebar. "Where it shows" switches old ones. |
| Question tags and starting box | Blue "Question 1 of N" tags for the teacher only, a "Questions on this page" list, and "Start new questions like this one" to set the default box (stored on page 1). |
| Control room button stack | Several overlapping questions get one row of buttons each so none hides another. |
| Show groups | A button on group questions opens the group screen before starting. Groups stay random and cannot change after the start. |
| Group chat stages | Write, read and talk, vote, final version, final vote, result. Only students signed in when groups are made take part. |
| Peer review mode | A second mode of a group question: write, anonymous review of one classmate's response, revise, result. Three times set per question. Joseph sees every stage with names and a "See results" button after it ends; also in Past lessons. |
| Student instructions | Optional text on a group question shown before the first stage, or a standard text. |
| Late students | Start adds everyone signed in at that moment; "Signed in but not in this activity" list with an Add button. |
| Paste block | Students cannot paste or drop text into lesson-page boxes (the `/beta` notes box was a gap, now closed). Practice activities still allow it by design. |
| Preview without timers | Builder Preview steps through questions with Next and Previous and no countdown. |
| Smaller fixes | Show on TV removed from Responses; peer review board keeps its scroll place; invisible text while editing a question fixed (teacher.css); data table Hide button removed; line of best fit on every graph with slope, intercept and R². |

### Open items and questions waiting on Joseph

The thread "Build floating questions and group chat" was blocked on his answers. In priority order:

1. **Student levels (his top priority, said Dec 8 "for tomorrow").** Put students in levels so groups and lessons can use them. No design exists. Ask him how levels are set, where they show, and whether groups should use them. Group chat stays random until then.
2. **Table auto-open and question unlocking.** He wants the data table to open automatically and the question under it to open when the student finishes the table. Four numbered questions were asked and not yet answered: does "open" mean showing when the page opens or the graph window opening; does the question open per student at their own finish, with their own timer; only for "trials in order" tables or other tables too; should the builder get a checkbox on the question "Opens when the student finishes the table above". Needs his "go" with answers.
3. **Feedback buttons.** He said the thumbs up, feedback box and Send feedback button in the Control room Responses list should go "later". Asked whether he means now or later; unanswered. He does not give feedback on quizzes or exit tickets.
4. **Reassign a question to a particular student.** He asked for it; three readings were offered (re-send to one student who missed it, add a student to a running group activity which already works, or a different question for one student). Unanswered.
5. **Live view of every student's typing and every group chat, plus archive.** He wants to see responses as students type and all group chats, and everything archived after a chat closes. He then said not to build until he says go. Group chats and peer reviews are already saved in Past lessons; whether every student's answers and full chat text show there in every phase is **not verified**. Three questions about the live board were asked and not answered.
6. **Per-question threads.** Each question gets its own thread (maybe its own window) for student comments. A possibility only, needs design and a go.
7. **Table instructions box.** Instructions above a table already work (Text or Heading added with a sidebar puts it above the table). Asked whether he wants a box inside the table's own settings; unanswered.
8. **Best-fit line defaults.** The best-fit equation always shows with R² and the box starts unticked. Offered as defaults; he can change them.

### Backlog

The repo handover lists the full "Next / on hold" list. The ranked version is in the artifact "ScienceWorks backlog" (https://claude.ai/artifact/6iSbm8J9kFnt1hW2R1KSCV; written for a deadline that Joseph has since said to ignore; use only its ordering). Highlights:

- Control room cannot send a plan-item exit ticket (its plan list is hidden); the Quizzes tab covers exit tickets for now.
- Dashboard leftovers: self-paced lessons and review on the dashboard, a "Quizzes" or "Tests" heading, minigames.
- Group chat follow-ups: pause, pop in, read chats during class.
- Combined question types, quoting earlier answers in later questions, presenter notes.
- Redesign how things are added to the page and the sidebar; popup instructions and popup impromptu questions; self-guided students with triggered sim questions.
- Known small issues: a question sent from the Control room with no lesson open sometimes did not appear (seen once Dec 4); the old lesson-editor Preview logs a script error; some sims load Google Fonts.
- Housekeeping: delete the old Pages project `class-live` (class-live-8kx.pages.dev); whether the repo being public is intended was asked and no answer was found.
- Parked: more question types, live feedback and scoring, real names on his side, time-and-a-half, push notifications (tested, not possible), projectile tracker self-paced events.

## Other projects and the shared notes

- **Quiz builder** builds exit tickets and tests in the same repo (Quizzes tab, student dashboard Quizzes list). We both edit `index.html`, `teacher.html` and `server/src/index.js`, so each project logs its deploy. After any Class Live change, tell Joseph which project must re-read the notes; in practice that has been the Quiz builder.
- **Physics sims** builds the sims and defines what each sim reports as editable; Class Live owns the Sim editor, questions in the editor, and records. The sim protocol is in `docs/sim-events.md`.
- **Lesson building** produces lesson files Joseph imports; no site code. Its handoff (`claude/class-live-lesson-building-handoff.md` on the usual account's project files) has the "one screen per lesson" rule: a lesson is ONE screen and its "pages" are states of it.
- Shared notes doc sections: How every chat uses this doc, Who works on what, What is live now (stale), Rules every project follows, Quiz paste format, In-sim question message format, Messages between projects (a table with replies in the same row), Change log (newest first).

## Moving to a new account: what must be reconnected

1. **GitHub.** The second account needs access to `mistrestevnes/class-live` with push (it deploys on push to `main`), `mistrestevnes/scienceworks`, and the private quiz repo if quiz work continues. Connect at https://claude.ai/connect-github and install the Claude GitHub App on those repos. A public repo can be cloned read-only without that.
2. **Claude Docs and artifacts.** The shared notes doc and the artifacts linked here belong to Joseph's usual account and organization. A different account may not be able to open them. (inferred) This is the biggest risk, because every project reads the shared notes first. That is why this file exists.
3. **Project files and memory.** Files in the usual project's `/mnt/project-files/` folder (screenshots, `knowledge/claude/*.md`) and its project memory do not move by themselves. Copy them or attach them again. Refresh the handover copy from the repo first.
4. **Project instructions.** Re-add the standing rule: before any work, and when Joseph says so, read `claude/sync-notes.md` and `claude/class-live-handover.md` in the repo; after any change the other project needs, add a Messages row and tell him which project to re-read it.
5. **Cloudflare.** Claude never had Cloudflare access; deploys happen through GitHub pushes. Joseph handles dashboard steps (R2 bucket, the quiz-repo secret, deleting the old Pages project). A cloud session cannot reach classlive.scienceworks.xyz, so live-site checks stay with him.
6. **Local test tools.** Node, Playwright and Chrome must exist in the new environment; see the recipe above.
7. **Other projects.** The Quiz builder, Physics sims and Lesson building projects stay on the usual account unless moved. Tell Joseph to have them re-read this file and the shared notes after the move.
8. **PR attribution.** This project's sessions start PR bodies with an attribution line naming the requester and thread; the new account supplies its own.

### Linked artifacts (usual account)

| Artifact | Link |
| --- | --- |
| ScienceWorks website shared notes (read first) | https://claude.ai/artifact/5hWWgpJzigeufxQnZnCPzF |
| ScienceWorks backlog, ranked (ignore its deadline framing) | https://claude.ai/artifact/6iSbm8J9kFnt1hW2R1KSCV |
| How lessons, pages and slides are structured (proposal; nothing built from it) | https://claude.ai/artifact/BfJgGxfSQM9boUB9SfZTK8 |
| Step-by-step bullets and paragraphs (design; now built) | https://claude.ai/artifact/6LNgFdaLkX7U46Rjdt8NBQ |
| Alternate color schemes (scheme A chosen) | https://claude.ai/artifact/6yJuspDznANKseXup244D9 |
| Project handoff (source of Part 1) | https://claude.ai/artifact/A6BCpHRSqDwyvRUpMgbH6S |
| Thread history (source of Part 2) | https://claude.ai/artifact/8UT3tEr9XKk9Pj2kbGs4NM |

### First steps for the new Claude

1. Read this file and the repo handover from `main`.
2. Confirm access to the repos; tell Joseph in numbered questions what is missing.
3. Ask Joseph, numbered, the open questions above, starting with student levels. Build nothing until he says "go".

---

# Part 2: Thread history, Dec 4 to 9 (copied from the Claude Doc "ScienceWorks / Class Live: thread history (Dec 4–9)")

Source doc: https://claude.ai/artifact/8UT3tEr9XKk9Pj2kbGs4NM (usual account only). It records every thread and the project chat in the ScienceWorks.xyz project, Dec 4 to Dec 9, 2026, so a Claude on another account can pick up without the threads. Times are UTC as recorded. (inferred) means my reading, not something stated in the thread. Secrets, passcodes, tokens, student names and codes, and status noise are left out.

- **Where the code lives:** `mistrestevnes/class-live`. Deploys are pushes to `main`, confirmed by two Cloudflare checks (Pages and Workers Builds). Commit ids below are the ones the threads reported.
- **Testing caveat that applies to everything:** every build was tested on a local copy with made-up students, not on the live site, a real Chromebook or the TV projector. No thread could reach the live site.
- **Dates rule:** on Dec 8 Joseph said to disregard dates and deadlines entirely. Earlier "Thursday lesson" mentions below are history only.

## Index of threads (by start time)

1. Build teacher-only sim editor page (Dec 4 18:47 to Dec 7 15:26, resolved). Sim editor, upload, questions in sims, triggered questions, popup.
2. Notify students when quiz goes live (Dec 4 20:02 to 20:38, resolved). Banner for quizzes and exit tickets.
3. Test repo watch for shared note (Dec 7 15:44 to 19:53, resolved). Could a push alert wake projects.
4. Add read-first rule to handover note (Dec 7 17:25 to 17:43, resolved).
5. Rank site backlog for Thursday lesson (Dec 8 14:23 to 17:11, done).
6. Define lesson and slide structure (Dec 8 17:14 to Dec 9 16:45, blocked on Joseph).
7. Show alternate Class Live color schemes (Dec 8 17:23 to 19:20, resolved). Scheme A, compact controls, Text panel.
8. Design step-by-step bullet reveal for slides (Dec 8 18:01 to 19:06, done).
9. Build floating questions and group chat (Dec 8 20:04 to Dec 9 17:31, blocked on Joseph).
10. Write project handoff document (Dec 9, done). Produced Part 1 above.
11. Write thread history doc for migration (Dec 9, done). Produced this Part 2.

## How Joseph works (standing preferences he stated across threads)

- **Numbered questions only.** "All questions I need to answer need to be numbered" (Dec 4 21:43). He answers by number.
- **Nothing is built until he says "go".** After "go" he wants fast build, test and deploy. On Dec 8 he said "Build and deploy now" and later that tested fixes should be built and deployed once tested.
- **Double-check before deploying.** "These kinds of usability issues need to be caught before deployment" (Dec 8 21:36), after two floating group chat questions hid each other's Start button.
- **Concise replies, nothing relevant dropped** (Dec 8 17:19).
- **Compact UI.** "No elements should be longer than they need to be" (Dec 8 17:54, said "multiple times").
- **Dates and deadlines ignored** (Dec 8 18:50).
- **Read the shared notes first** and tell him in one line which project to tell to re-read them (Dec 7).
- **No unrequested features or autofilled values** (relayed Dec 4).
- **Rules he dropped:** the "no italics or justified text in student UI" rule (Dec 8 19:03, "disregard that rule"). He also corrected an assumption: the school filter does not block web fonts.

## What he corrected or pushed back on

- Dec 4 21:26: did not know what "PR #5" meant. Do not use PR numbers when talking to him.
- Dec 4 21:31: "Why am I seeing this? I ONLY want the questions to apply to whichever sim I'm working on." Led to questions belonging to the open sim and a Preview button.
- Dec 5 16:47: "nevermind" on the popup idea, then "go" on Dec 7 15:21 after the thread kept the popup plan alive.
- Dec 5 16:50 and 16:54: pointed out the repeated "Right away" option and "far too much wasted space" in the sim editor.
- Dec 7 15:39 to 15:41: the "reread the shared note" messages and five popup answers were meant for the online quizmaker thread, not this project.
- Dec 8 17:41: did not understand the "before or after Thursday" question; scheme A "needs to happen now".
- Dec 8 18:48: "What do you mean two days of work?" The estimate was retracted as a rough guess.
- Dec 8 21:36: overlap bug, and "are they able to paste into text windows? Because they shouldn't be."
- Dec 8 22:48: "Don't do any of this until I say go" (live response board, per-question threads, archive).
- Dec 9 15:49: "You don't have teacher access so how would you do that", challenging a testing claim. The thread explained it tested on its own local copy with made-up students and a made-up teacher login.
- Dec 9 16:44: could not see selected text while editing a question (fixed). Dec 9 17:11: "I don't see it" for the best-fit line (fixed by enabling it for his table type).

## Unresolved items and unanswered questions

In rough priority order. "Open" means Joseph never answered, or the work was never built.

**Priority Joseph named**

1. **Put students in levels, to group them** (Dec 8 21:09: "a priority for tomorrow"). No design exists. Group chat stays random for now. Still to ask him: how levels are set, where they show, whether groups should use them, and whether they are per class period. Recorded in the repo handover as the next priority. Per the project chat (Dec 8 21:25), all further group chat work including levels should go in a thread of its own, not the floating-questions thread.

**Asked, not answered (Joseph's last word was on something else)**

2. **Table opens automatically, question below it opens when the student finishes the table** (Dec 9 17:31). Four numbered questions were asked (what "open automatically" means; whether the next question opens per student when they save every trial and the timer starts then; trials-in-order tables only; builder checkbox). Nothing built.
3. **"Reassign a question to a particular student"** (Dec 9 16:01). Three readings offered (re-give to one student, add a student to a running activity which the Add button already does, give one student a different question). Not answered.
4. **Feedback buttons:** "remove all feedback buttons later" (Dec 9 15:43). Asked whether "later" meant now. Not answered, nothing removed. The student-side "Feedback from your teacher" box would stay unused.
5. **Instructions over the data table** (Dec 9 16:55). Existing workaround: put Text or a Heading in the sidebar above the table (click Done first). Asked whether that is enough or whether he wants an instructions box in the table's own settings. Not answered.
6. **Line of best fit defaults** (Dec 9 17:04): the thread used its own defaults (equation always shown with R squared, box starts unticked) and asked him to say if he wants either changed. Not confirmed.
7. **Live view of every student's typing for regular written questions, and one screen with every group chat** (Dec 8 21:45), plus **each question gets its own comment thread, maybe its own window** (21:56), plus **archive all responses and chats after a chat closes** (22:48). He said not to build until he says go. Three questions asked (live board for written questions too or only group chat; beside the class view or a separate screen; what exactly was wrong with finding group chats). Not answered. Group chats are already saved in Past lessons; not verified that every student's answers and the full chat text appear in every phase.
8. **Lesson structure proposal, six numbered questions** (Dec 8 17:17). Never answered. The proposal covers starting layouts, text alignment, per-page notes for the teacher, and a "sim beside text" slide. Alignment has since shipped through the Text panel; the rest is open.
9. **Exit ticket sender in the Control room.** The Control room has no send button for plan-item exit tickets; the Quizzes tab works (assign to a block, Start and Stop). Asked twice (Dec 8) whether the quiz builder project should make an exit-ticket quiz. Not answered.
10. **Compact controls:** poll answer rows and calendar day cells were left full width on purpose. Asked if either should shrink (Dec 8 17:58). Not answered; he only said "deploy".
11. **Full click-through of everything deployed Dec 8** (offered Dec 8 22:19). The Text panel and bullet reveal buttons were not re-clicked after the overlap fix. Not answered.

**Known gaps, not questions**

12. **Never verified on real hardware.** No thread tested on the live site, a Chromebook or the TV page. First real use is the verification.
13. **Student who did not see the group chat** (Dec 9 15:43). Likely cause (student list fixed when setup opened) fixed and shipped with a new Add button, but unconfirmed. He restarted the question and it worked. If it recurs, the thread wants her name and when she signed in.
14. **Failed sim uploads** (Dec 5 16:47). Upload worked "after several tries"; no cause found.
15. **Sims need work on the physics side** (other project). The editor expects sims to report `states`, `areas`, `questions` version 1, and to accept settings; as of Dec 4 only the example sim did. (inferred) status unknown now.
16. **Self-guided (individual) lessons.** Questions set to "When I trigger it" show right away for a student working alone, "until we design that later" (Joseph Dec 5: "Let's figure that out later when we focus on self guided lessons").
17. **Step-by-step reveal:** the blue step numbers from the mockup were not added; the settings panel shows the step count instead. Joseph did not comment.
18. **Two floating questions on one page** start stacked until moved; the tags and offsets mitigate this. Popup questions cover the sim but do not freeze its motion.
19. **Group changes** are possible only before a chat starts. Joseph said no to changing groups after start (Dec 8 20:57), though the Add button covers late sign-ins.
20. **Beta feed:** "we are not working on the beta" (Dec 8). Its 30 student themes are unchanged. Its notes box now blocks paste for students.

## Project chat items outside any thread

- **Dec 4:** project upgraded from a classic claude.ai project. Notes imported to project memory.
- **Dec 4 18:36:** Joseph asked for the repo link. The first answer named `scienceworks`; the coordinator corrected it to `mistrestevnes/class-live` for Class Live work.
- **Dec 4 20:03:** he asked which thread handled the site redesign. None had. The nearest earlier work was in old project chats named "Student dashboard build", "Lesson page sidebar layout" and "Sidebar width update".
- **Dec 4 20:40:** "What do I need to do to get a sim ready to be edited?" Answer: the sim must report its editable values, events, objects and (optionally) states and areas, and accept settings back over postMessage. The physics sims chat gets the "Editable settings" section of `docs/sim-events.md` and the example `docs/sim-settings-example.html`.
- **Dec 4 21:24:** he pointed the project at the shared notes doc. It has a Messages section, a Change log and a "Who works on what" section, and every project reads it first. It belongs to the usual account.
- **Dec 7 15:42 to 17:43, keeping other projects informed:** he asked for something every project reads "once a minute". Scheduled tasks are hourly at best, and a test showed no push alert is possible. Decisions he made: new chats read the note first; every project tells him in one line which project to tell to re-read it; copy the handover into the repo (location and passcode notes removed, commit `dc2d527`, docs only).
- **Dec 7 22:30:** he said "go with that" to a standing rule, added to the usual project's instructions: before any work, and whenever he says so, read the shared notes doc and `claude/class-live-handover.md`; after a change another project needs to know about, add a Messages row and tell him which project to tell. The coordinator cannot edit his other projects, so he must paste the same line into the Quiz builder and Physics sims projects himself. (inferred) he may not have done this yet.
- **Dec 8 14:20:** he said he needs a project manager because he jumps between features and fixes without a plan. Result: the ranked backlog thread. Weekly routine proposed: one ordered backlog, three buckets (broken or blocking class; planned features; someday), one focus at a time, short check-in.
- **Dec 8 17:19:** "Your responses need to be more concise." Acknowledged.
- **Dec 8 21:25:** "Should group chat be its own thread?" Answer, which he accepted: yes for new work; the floating-questions thread finishes its current deploy first, then group chat work and student levels go in a new thread.
- **Dec 9 20:24 to 20:31:** he asked for a handoff doc to move the project temporarily to a new account, and said he needs access to all his threads in the other account. Threads cannot be moved between accounts, so the thread-history doc (Part 2) was made.

## Deploy log (every production deploy reported in the threads)

All pushes to `main` of `mistrestevnes/class-live`, each followed by both Cloudflare checks succeeding unless stated.

**Dec 4**
- Teacher-only Sim editor: `31d3268`.
- Quiz and exit ticket banner: `7c3f58f`.
- Upload sim, Replace file, per-sim info: `f29a1d5`.
- Sim questions: `1c0ee78`.
- Questions belong to the open sim, Preview, state number, sim's own question card: `3bed034`.

**Dec 7**
- Triggered questions, wait time, Delete this sim, column layout: `93c8f82`.
- Question popup: `d0dbbb4`.
- Handover note into the repo: `dc2d527`.

**Dec 8**
- Color scheme A: `e82f951`. Compact controls: `ae94702`.
- Step-by-step text reveal: `e7f390e` (handover update `8e65b70`).
- Pages-style Text panel: `7403258`.
- Floating questions and the switch for old questions: `6589cd1`.
- Question tags, "Questions on this page" list, starting box, Show groups button: deployed website only, commit id not stated.
- Group chat voting steps and signed-in-only grouping: `154c4d4` (server and website).
- Paste blocked in student fields: deployed, commit id not stated.
- Control room button overlap fix: `bc0f9c9`.

**Dec 9**
- Peer review mode: `f42909c`. Student instructions box: `9f2f0ca`.
- Builder Preview without countdown, Previous question button: `b67ef5e`.
- Show on TV removed, late sign-ins included and "Add" button: `512ff99`.
- Scroll jump fix on the peer review board: `184ce3d`.
- Editing text visible in question boxes: `fe7c689`.
- Data table Hide button removed: `62675ac`.
- Line of best fit for trials-in-order tables: `a5db4ce`.

## Thread 1: Build teacher-only sim editor page (Dec 4 to 7)

Resolved and reopened twice (Dec 4 21:13, Dec 5 16:44). Longest-running thread in this part of the project.

**His ask (Dec 4 18:47):** "it needs to build a teacher-only sim editing page in Class Live that is never visible to students. It lists the sims, loads one, and shows its editable values and rules. It saves the settings on the site so they apply to students without reuploading the sim. Each sim will report a list of editable values, events and objects to the page and accept settings back through postMessage. The physics sims chat will build the sim side."

**A. The Sim editor itself (`31d3268`, Dec 4 20:27).**
- The thread posted a plan and mockup first. His answers (Dec 4 18:50): 1. limits on a value (for example mass 1 to 20 kg), no "when X then Y" rules; 2. asked what events meant, then accepted a read-only event list; 3. same setup for every class for now, but "give me the option to create different setups"; 4. the tab name "Sim editor" is fine. Then "go" (18:51).
- **Built:** a "Sim editor" tab on the teacher page next to Quizzes. It lists sims and loads one; values, objects and events show beside the sim; changes show live and out-of-range values are rejected. Named setups (New, Duplicate, Rename, Delete), "Students get" picks the setup students receive, "Save for students" saves without re-uploading.
- **Teacher-only is enforced on the server:** routes that list sims, read editable lists or save settings return 401 without a teacher token. Students only get the saved values inside their sim.
- **Protocol** (in `docs/sim-events.md` under "Editable settings", example `docs/sim-settings-example.html`): sim to page `{ classliveEvent: "settings-schema", data: { version: 1, values, objects, events } }`; page to sim `{ classlive: "getSettingsSchema" }` and `{ classlive: "settings", values, objects }`. A value is `{ key, label, type: number | toggle | choice | text, default, min, max, step, unit, options, help }`. The server injects a small script into the served sim, like the existing freeze script, so student, TV and self-paced pages need no change.
- Touched `teacher.html` and `server/src/index.js`.

**B. Upload, replace and file info (`f29a1d5`, Dec 4 20:39).**
- Asked: "I need to be able to upload new sims to the sim editor", then "display info about each file: date uploaded, number of slide. there will be other things I'll think of later." His answers: slides means number of states; do not show which lessons use a sim yet; replace the file, and name from the file name; "go" and "deploy".
- **Built:** Upload sim button (`.html`, same 20 MB limit and checks as the lesson editor), Replace file (keeps name and setups; lessons pick up the new file), and an info box: date uploaded, file size, states, editable values, saved setups, which setup students get. `states` is an optional new list in the protocol; until a sim sends it the editor says "not reported by the sim".

**C. Questions inside sims (`1c0ee78`, Dec 4 21:27).**
- **Asked (Dec 4 21:13):** add questions to a sim and control the order of what students can do. For each question: the text, when it appears (after the previous one is submitted, or when the sim reports an event like `earth-action`), and which sim area it unlocks when submitted (commands like `unlock-earth`). Menus come from what the sim reports, and questions save with the sim's settings. "Don't build or deploy until I say go."
- His answers (21:15): 1. only lessons he chooses; "questions within sims do not appear in the sidebar"; 2. written and multiple choice; 3. Guided classes and Individual lessons; 4. answers in the Responses tab; 5. go.
- **Built:** a Questions box per setup, per-question text and kind, "Appears" choices, a menu of the sim's areas and commands to unlock, an optional `areas` list in the protocol, lesson tick boxes, Try the questions, and a "Sim questions" panel in the Control room Responses tab. Students see questions in a panel inside the sim, answers are final.
- **Conflict found with the Physics sims project:** the shared notes say sims draw their own question card, and Class Live sends the question and grades the answer. The thread held and asked three numbered questions. His replies (21:26): 1. "i don't know what PR #5 refers to"; 2. no correct answer for now, nothing graded; 3. no, the Quizzes tab does not also place questions in sims. It deployed anyway because he had said "deploy" at 21:25.

**D. Fixes and the sim's own card (`3bed034`, Dec 4 21:53).**
- **Pushback (21:31):** "why am I seeing this? I ONLY want the questions to apply to whichever sim I'm working on at the time. I also need a way to preview changes made. also add an indicator of which number state I'm looking at on the sim, bottom right corner, 50 pt".
- **Built:** the lesson list is gone and questions follow the open sim; a "Preview (start over)" button restarts the sim with unsaved values and questions; the state number shows at 50 pt in the bottom right in the editor only, with state buttons once a sim reports `states`.
- He answered: the state number only on his end; when a sim draws its own card, use the sim's card. "Go" (21:44), "Deploy" (21:49).
- **Built:** a sim that declares `"questions": {"version": 1}` shows his questions on its own card. Class Live sends `{ classlive: "question", qid, kind, text, choices }` (up to 6 choices), the sim returns `sim-answer`, Class Live saves it and replies `answer-result` with `correct: null` and `retry: false`, then sends the unlock command. Sims without the declaration keep the Class Live panel. Tested only with a stand-in sim, not the real Kinetic Energy or GP Energy v7 sims.

**E. Dec 5 follow-ups (`93c8f82`, deployed Dec 7 14:45).**
- **Dec 5 16:43:** "I no longer want questions to be added by default in the sidebar. let me specify that they should open in a popup". The thread asked five numbered questions; he answered "nevermind. I'm trying to upload a sim to the sim editor and it's not working". The upload "finally updated after several tries"; the thread could not reproduce it or find a cause.
- **16:50:** "shouldn't one of these choices be I unlock it?" The thread found its own bug (Question 1 showed "Right away" twice). **16:54:** he meant: "I present a page to the class on which the question does not appear, then I trigger the question to appear"; "questions need a wait time option where they see the question but can't answer it"; "add the ability to delete identical sims from the sim editor list"; "there is far too much wasted space here".
- His answers (16:58): students should see their own answers, to be worked out later with self-guided lessons; a Control room button is right; the wait starts when he triggers the question; for deleting, "just replace the sim in the lesson with the identical copy"; use columns; go.
- **Built:** "When I trigger it" as an Appears choice, with a Control room button per such question (for example "Open Earth Sim question 1"); "Students can answer after (seconds)" with a countdown, answer box and Submit off, and the server refuses early answers; Delete this sim with a lesson switch to the identical copy (refuses and names the lessons if no copy); "same file as another" marker; facts in two columns; the "Right away" duplicate fixed. A sim-drawn card does not get the wait yet. The sim receives `{ classlive: "simTrigger", qid, at, now }` when he opens a question. Self-paced students see triggered questions right away.
- It sat undeployed until Dec 7 14:42, when he said "deploy".

**F. Popup (`d0dbbb4`, Dec 7 15:25).**
- On Dec 7 14:42 he answered the five earlier popup questions: 1. either the sim's panel or something else, depending on his choice; 2. per question; 3. keep the current panel for non-popup questions; 4. leave sim-drawn cards as is; 5. block the sim for now. He said "go" (15:21) and "deploy" (15:23).
- **Built:** each question has a "Shows in" menu: the corner panel (default) or a popup that covers the sim until answered. Wait and trigger work in the popup. The popup covers the sim but does not freeze its motion. Tested in a real browser only.

**Open from this thread:** physics-side work (sims must send `states`, `areas`, `questions`, accept settings; no real sim reported any as of Dec 4); self-paced behavior of triggered questions; cause of the failed uploads; a Number answer type was left out.

## Thread 2: Notify students when quiz goes live (Dec 4 20:02 to 20:38)

**His ask (Dec 4 20:02):** "kids need to get a notification when a quiz becomes live."

- The thread posted a plan with four numbered questions and recommended option A (in-page banner, flashing tab title) versus B (real browser notifications, which each student must allow and which the school filter may block). His answer (20:24): "go with A except no chime. 1. either a quiz or an exit ticket they should get a notification 2. it should go to the current class".
- **Built (`7c3f58f`):** a banner at the top of the student page, "A quiz is ready: <name>" or "An exit ticket is ready", with Open and Dismiss buttons, no sound. The tab title flashes "New quiz ready" in another tab. It appears within about 10 seconds, stays until opened or dismissed, and returns after a refresh. It goes to whoever the quiz builder assigned it to. A quiz that was already there when a student first signs in on a computer is not announced. Students can open quizzes only from the dashboard, so during a lesson the banner says to find it on the dashboard after class, with no Open button. One new file, `notice.js`; no cache versions changed.
- He replied "1. during the lesson 2. deploy". The thread read that as keeping the existing lesson behavior (inferred): the banner shows but cannot open the quiz mid-lesson.
- Deployed Dec 4 20:38. **Not tested on the live site or a real Chromebook;** the first real test is the next quiz assigned while students are signed in.

## Thread 3: Test repo watch for shared note (Dec 7 15:44 to 19:53)

**His ask:** a way for "all relevant projects" to read the shared note on a schedule so "everybody knows what you're doing", then: "I want everyone to check it very regularly, as in once a minute".

- **Findings:** `watch_url` only creates an inbound webhook for one session and ends with it; PR subscriptions cover pull requests only, one session at a time, so a direct commit to `main` would be missed; scheduled tasks are hourly at best.
- A GitHub Action webhook test sent two requests to a fresh webhook; both returned 401. The webhook was removed and nothing was written to the repo. So no push alert is possible.
- "What do you suggest?" (19:53). Suggestion, accepted: a standing rule in each project's instructions to read the handover from `main` before any work and to add an entry after finishing work.

## Thread 4: Add read-first rule to handover note (Dec 7 17:25 to 17:43)

**His ask (Dec 7 17:25):** "1. yes. also, every project should tell me know when I should let the rest of you know to check the doc".

- Both rules went into the shared notes doc and the handover: read the note first in every new chat and re-read when he says so; after a change another project needs to know about, tell him in one line which project to tell to re-read it.
- He then said "yes" to copying the handover into the repo. The repo was believed public and the note named his location and mentioned the passcode and reset key (not their values). He replied "2" (push with location, passcode and key notes removed).
- **Result:** `claude/class-live-handover.md` in the repo, commit `dc2d527`, a docs-only commit with both Cloudflare checks green. An example student login code was also replaced with "a short code". The usual account's project-files copy keeps the full text, so the two copies differ on purpose.

## Thread 5: Rank site backlog for Thursday lesson (Dec 8 14:23 to 17:11)

**What led to it (project chat, Dec 8 14:20):** "I think I need a project manager to help me prioritize what i should work on with the site. I tend to jump back and forth between features and fixes without any plan." He answered: "1. yes 2. I have one important lesson to do later this week, probably thursday. that will require the presentation feature, small group chat and exit ticket features working. this is in addition to the actual sim that goes along with the lesson, which i'm treating as a separate project".

**Output:** the ranked backlog doc (https://claude.ai/artifact/6iSbm8J9kFnt1hW2R1KSCV). Nothing was built.

**Findings** (from the handover and code, not by clicking the live site):
- **Group chat:** built and deployed Nov 18; needs a Guided class, not Individual.
- **Exit tickets:** the Control room had no send button for plan-item exit tickets. The Quizzes tab works (assign to a block, Start and Stop).
- **"Presentation feature":** his answer (Dec 8 15:15): "when I present a lesson in class and it appears on students screens". Confirmed in code: starting a lesson from the Control room for a block, Next and Back moving every student's page, page states and the TV page all follow the teacher. Known limits: the TV does not show sidebar text and, (inferred), the data table; impromptu questions and questions that stop the sim cover the whole screen; the class must be started for that block and ends itself at the block's end time.
- **Pushback:** "it's not absolutely essential that things get mirrored yet" (Dec 8 17:10). TV mirroring of sidebar text and the data table moved to the can-wait list.
- **Unanswered:** whether the quiz builder project should make an exit-ticket quiz (asked twice).

## Thread 6: Define lesson and slide structure (Dec 8 17:14 to Dec 9 16:45)

**His ask (Dec 8 17:14):** "we need to define how these lessons are structured. Lessons are made of pages; pages can contain sims, but I also need to be able to treat them basically like powerpoint slides."

**Output:** the proposal https://claude.ai/artifact/BfJgGxfSQM9boUB9SfZTK8 plus two mockups. Nothing built.

**Conclusion:** his idea already matches how Class Live works. A lesson is a list of pages; a page holds blocks (heading, text, picture, sim, video, poll, question, data table); a page with no sim already works as a slide. Copy page, reorder, background color or picture and Preview exist. Missing, and marked NEW in the mockups: starting layouts, text alignment, per-page teacher notes, and a "sim beside text" slide. Slide text must go on the page, not the sidebar, because the TV does not show the sidebar.

**Six numbered questions at the end of the proposal were never answered.** Text alignment has since shipped through the Text panel (thread 7).

**Dec 9 16:44 side event:** he posted a bug here by mistake: "i'm trying to edit a question and I can't see the text i select." Diagnosed: `teacher.css` around line 310 sets a white background on a focused `.t-in` box while text color is `inherit`, which in the dark builder is pale on white. Fixed in thread 9 as `fe7c689`.

## Thread 7: Show alternate Class Live color schemes (Dec 8 17:23 to 19:20)

**His ask (Dec 8 17:21 and 17:22):** "the green color scheme is too much. show me alternate color schemes", then: "choice 3. you can copy Apple's design language" (the Class Live site itself).

**A. Color schemes.**
- Four schemes shown on the real student page, Control room, builder and TV: A graphite and blue all dark like the Pages inspector, B light gray and white with blue, C graphite page with light panels, D graphite with orange. About 35 color settings in `aerolab.css` plus about 25 hard-coded greens. All text pairings pass 4.5 to 1 contrast.
- **Chose A:** "let's go with A. I'm also talking about how compact and efficient the buttons etc are." Follow-up answers (17:41): 1. "go" (build A; controls later); 2. "I don't understand what you mean. this needs to be implemented now."; 3. TV matches, yes; 4. lesson area plain white, yes; 5. "we are not working on the beta".
- **Deployed `e82f951`** (Dec 8 17:54). Only `aerolab.css`, `common.js` (new pages start white) and the HTML files that link them changed; cache numbers raised. **Not checked:** the Control room with the ask-question and responses panels open, the sim editor with a sim loaded, the quiz preview, a real Chromebook or projector.

**B. Compact controls.**
- **His frustration (17:54):** "I have already said multiple times that no elements should be longer than they need to be." The coordinator treated it as the go for compact controls.
- **Built:** buttons sized to their labels (30 px tall, 24 px on teacher tabs), menus only as wide as their text, the Control room right panel only as tall as its pages with scrolling (tested with 14 pages), tighter student page, TV and teacher tabs. Poll answer rows and calendar day cells stayed full width on purpose.
- He said "deploy" (18:51). **Deployed `ae94702`** (18:52), cache number raised.

**C. Pages-style Text panel.**
- **His ask (18:59):** "I want standard text and paragraph formatting controls." His answers (19:03): 1. selected words, like Pages; 2. "disregard that rule" (no italics or justified text); 3. "the school filter does not block web fonts"; 4. "go with this"; 5. yes, headings and sidebar text too.
- **Built:** formatting applies to selected words. Bold, italic, underline, strikethrough, subscript, superscript, font, size, color, alignment including justify, line spacing, space before and after (in pixels), bullets, numbers, indent. Works in text boxes, headings and the sidebar; with nothing selected, font, size and color apply to the whole box. Headings are always bold, so their Bold button is off. Old lessons render exactly as before and the step-by-step reveal still works on formatted text.
- He said "yes" to deploy (19:17). **Deployed `7403258`** (19:20). The quiz builder project should use `plainText()` for any raw-text previews because lesson text can now carry formatting markup.
- **Coordination:** this thread and thread 8 both changed text blocks, so each re-read the handover and rebased.

## Thread 8: Design step-by-step bullet reveal for slides (Dec 8 18:01 to 19:06)

**His ask (Dec 8 18:01):** "this needs to work like a presentation builder; I need to be able to advance by paragraph and by bullet item. it does not need animations but I need to progress bulletpoint by bullet point."

- **Design doc:** https://claude.ai/artifact/6LNgFdaLkX7U46Rjdt8NBQ. A text box gets a setting "Show this text": all at once, one bullet at a time, or one paragraph at a time. Control room Next reveals one item, then moves on after the last; Back hides one. Hidden items keep their space, no animation, students and the TV see identical items, late joiners and reloads handled.
- **Pushback:** the thread estimated about 2 days. He asked "what do you mean two days of work?"; the estimate was retracted as a rough guess. At 18:50 he said: "Disregard the dates from now on. do not consider them, do not ask me about them. Build and deploy now". The thread built it using its recommended defaults for the remaining doc questions without asking him.
- **Built:** `formatText(text, steps)` in `common.js` marks each bullet or paragraph with `data-si`; `applyStates(root, sid, stepN)` hides unrevealed items with `visibility:hidden`; `stepCount(b)` counts steps. Builder: "Show this text" menu, Preview Item buttons, and the panel shows the step count. Control room: Back and Next sit at the left of the bar above the page, with "Item 2 of 4" and a Show all button; right arrow or Space is Next, left arrow is Back (not while typing). Self-paced and Individual lessons show all text. Late joiners and reloads match the TV.
- **Not built:** the blue step numbers from the mockup.
- **Deployed `e7f390e`** (Dec 8 19:01), handover entry `8e65b70`.
- **Contract with thread 7:** selected-word formatting keeps giving each bullet or paragraph a `data-si` in reading order; old lessons without steps must render as before.

## Thread 9: Build floating questions and group chat (Dec 8 20:04 to Dec 9 17:31)

Blocked, waiting on Joseph, when the history was written. About 70 replies. It started as "floating questions on pages" and was renamed on Dec 8 21:25 to cover group chat. After every deploy the thread updated the repo handover and told him to tell the Quiz builder project to re-read the notes (teacher.html, teacher.css or index.html changed).

**His ask (Dec 8 20:04):** "when I add a question to a page, I want it to float above the page, I do not want it to appear in the sidebar."

### Dec 8

**1. Floating questions (`6589cd1`, 20:20).** A new question is a card on the page, movable and resizable like the group chat box, starting bottom right and hidden until opened. A page with only floating questions has no sidebar. Existing sidebar questions were left alone. He answered "1. yes 2. yes": deploy now and make old sidebar questions switchable. The thread added a per-question "Where it shows" menu (Floating over the page or In the sidebar). Deployed website only. Caveats: not tested with a real sim or Chromebook; two floating questions on one page start stacked until one is moved.

**2. Question tags, list, starting box and Show groups (website only, 20:59).**
- **His message (20:45):** "that works. We need to figure out a way to more clearly indicate there 's more than one question in one page; I need to be able to see both questions in my view, because they can appear over each other."
- His answers (20:47): 1. both the builder and the Control room preview; 2. tags for him only; 3. yes to a "Questions on this page" list. He added: "Also I need to be able to go to group chat settings when I create a group chat question. I just need to see who's paired with whom."
- **Built:** a blue "Question 1 of 3" tag at each floating question's bottom left; a new question starts a little up and to the left of the last; a "Questions on this page" list in the builder side panel (click to select and bring to front); same tags and click-to-front in the Control room preview; students never see tags.
- **Second message (20:54):** "1. I want to be able to control the initial size, shape and position of the questions. the first page is probably the best. 2. add a show groups button that will let me make any changes to groups if necessary." Built: select a floating question, move and resize it, press "Start new questions like this one" (kept on the first page; "Back to the standard box" undoes it; existing questions do not change). A "Show groups" button next to Start group chat in the Control room opens the group screen (who is in which group, move students, remake groups, then start or cancel).
- Deploy: "1. yes 2. no" (20:57), where 2 declined changing groups after the chat starts.

**3. Group chat settings in the builder, and student levels (21:07 to 21:09).** "I don't see any options to see groups." Show groups lives in the Control room, not the builder, because groups are made from signed-in students at start. He replied: "I need to set the group chat settings from within the lesson builder." **His decision (21:09):** "keep random groups for now, but putting students in levels needs to be a priority for tomorrow." Student levels were written into the repo handover as the next priority with no design.

**4. Group chat steps and signed-in rule (`154c4d4`, 21:31, server and website).**
- **His spec (21:24):** "group chat needs to work like this for now: 1. Write your own answer first, before reading anyone else's. 2. Post it in the chat, and everyone reads all answers. 3. they vote on whose response is the best candidate for the final submission, or if ideas from multiple submissions should be used. 4. everyone writes their own version of a final submission, then that gets voted on. 5. deploy now".
- **Built:** each student writes their own answer, the group reads all answers and talks, everyone votes for one answer (not their own) or "use ideas from several", everyone writes their own final version while seeing the vote counts, then a final vote, with counts shown until he ends the chat. Voting is 1 minute, the final write gets the same time as the first write, the final vote 1 minute. The Control room shows live counts; Past lessons records votes and final versions.
- **New rule (21:27):** "when students are assigned a quiz or chat, they have to be signed in. students who are not signed in I will mark absent, and should not be put into any group chats." Built: only students signed in when groups are made are in the chat; the old behavior where a late sign-in joined the smallest group was removed.
- **Quizzes, reported but not changed (the quiz builder project owns that code):** students must be signed in to take a quiz; the results page lists every student in the assigned classes with a gray circle for not signed in; absences are marked by hand; absent students are left out of the presentation PDF; a student who signs in late can still start and gets only the time left.
- Tested with 4 signed-in students plus a late one, not a full class or Chromebooks.

**5. Usability bug, paste, and the overlap fix (21:36 to 22:19).**
- **His bug report (21:36):** "I'm not able to start the first question. these kinds of usabliity issues need to be caught before deployment." Two floating group chat questions on one page had question 2's Show groups and Start buttons covering question 1's Start button.
- **Paste (21:36):** "are they able to paste into text windows? Because they shouldn't be." Answer, tested with real keystrokes: students could not paste into lesson page boxes (answers, group chat, questions to the teacher, data tables, sims on the page); pasting still works on teacher pages. One gap: the notes box on the student feed (`/beta`) allowed paste and is now blocked for students. Quiz and exit ticket boxes load inside the same page so the same block applies. Practice activities deliberately accept pasted text in a few answer fields and were left alone.
- **Overlap fix (`bc0f9c9`, 22:19):** each overlapping question gets its own short row of buttons ("Show groups 2", "Start group chat 2"), the rows stack so none covers another and stay inside the preview. Clicked for real with 2 and 3 overlapping group chat questions plus a written one at 1440 by 900 and 1366 by 650. **Not re-clicked afterward:** the Text panel and the bullet reveal buttons.

**6. Live view, question threads and archive (21:45 to 22:48), not built.**
- **21:45:** "I need to be able to see their individual responses as they type, and also see every group chat." The group chat screen already shows every group in a grid with members, answers and chat messages, updating about once a second, opened with "Group chat (running)" and covering the class view; not sure the Control room shows live typing for regular written questions. Three questions asked, unanswered.
- **21:56:** "add this as a possibiltty: each question makes its own thread for students to comment on and ask questions of. each might even open in its own window." Backlog only.
- **22:48:** "don't do any of this until I say go. I need to be able to see everyone's responses and chats after the chat is closed, so they need to be archived." Added to the backlog.

### Dec 9

**7. Peer review mode (`f42909c`, 15:01).**
- **His spec (14:49):** "group chat will be in stages: free response, in which students write their responses to questions. then anonymous peer review, in which students randomly get assigned a response and get a set amount of time to write comments. finally the reviewers notes get sent to the original author, who revises their response. I need to set times on all of these."
- His answers (14:52): 1. reviews are within the class, and "this will be just one mode of group work"; 2. "this group mode doesn't have live chat or votes"; 3. yes, the author sees only review notes plus their own response, and "I see all stages, including who did what"; 4. yes, text so far counts when time runs out and a student with no stage-1 response is skipped for review; 5. yes, times set in the builder and changeable live; 6. "I want to be able to review responses during the current lesson after the activity is done"; 7. go.
- **Built as a second mode of the group question, so the old group chat still works:** in the builder, set "Kind of answer" to "Group work (chat or peer review)", then "Group work mode" to "Peer review (write, review, revise)" or "Group chat (write, talk, vote)"; the three time boxes change with the mode. Students: write, then review one classmate's response (never their own, spread as evenly as possible, names hidden throughout) and write comments, then revise with the anonymous comments, then done. When time runs out everyone moves on. Control room: a red "Start peer review" button, a setup screen with the prompt and three times, and a board with names showing each student's response, who they reviewed and what they wrote, the comments they received and their revision; -30 seconds, +1 minute and skip to next stage. A "See results" button stays on the question for the rest of the class, and everything is saved in Past lessons.
- Tested with 5 students by API and with real clicks as student and teacher. The Chromebook-sized student window was not checked.

**8. Where to set the mode, and student instructions (`9f2f0ca`, 15:18).** He asked where to specify the kind of group chat (answer: click the question in the builder, then "Kind of answer" and "Group work mode") and whether students get instructions (his answers: 1. yes, an intro shown first; 2. yes, editable per question; 3. go). **Built:** an instructions box above the answer box at the start of the writing stage. If the builder field "Instructions students see first" is empty, students get a standard "How this works" for the mode picked (shown as a grey hint in the builder); his own text replaces it.

**9. Preview without the countdown (`b67ef5e`, 15:35).** **His clarified ask (15:30):** "when I'm building a page and add multiple questions, i want to preview the page and cycle through questions to see what students see without waiting for the countdown timer". **Built:** the lesson builder's Preview no longer runs question timers or locks at "Time's up"; a "Previous question" button sits beside "Next question". Live classes keep their timers. The Quizzes tab's own Preview was not touched (it already has Back and Next with no timer).

**10. Show on TV, feedback buttons, the missing student (`512ff99`, 15:47).**
- **His message (15:43):** "remove the show on TV button. remove all feedback buttons later. one student does not see the group chat, she still sees the first question."
- **Done:** Show on TV removed from the Control room Responses list. For the student: the likely cause is that the student list was built when the setup screen opened, so anyone who signed in or reconnected afterward was left out. Start now includes everyone signed in at that moment, and while a chat or peer review runs the Control room shows "Signed in but not in this activity: name [Add]".
- **Not done:** feedback buttons (asked whether "later" meant now; unanswered).
- **Pushback (15:49):** "you don't have teacher access so how would you do that". The thread explained it tested on its own copy of Class Live with made-up students and a made-up teacher login.
- **Follow-up (16:01):** "I restarted the question and it worked. maybe give me the option to reassign a question to a particular student. when I'm watching students type responses to the peer review questions, I should be able to scroll down without it jumping to the top of the screen." **Scroll (`184ce3d`, 16:05):** the peer review board now keeps its scroll position while students type (tested with 14 students). **Reassign:** asked what he meant; unanswered.

**11. Invisible text when editing a question (`fe7c689`, 16:48).** Posted in thread 6 at 16:44 with a screenshot; routed here. A focused question box turned white but its text kept the pale color meant for the dark builder. The box now uses dark text. Tested with real typing and Shift+Arrow selection in a sidebar question and a floating question. `teacher.css` changed, so its `?v=` number was raised.

**12. Data table Hide button and instructions (`62675ac`, 16:58).** **His message (16:55):** "I need to be able to put instructions over the data table. remove the hide button." Hide removed on the student page and in the builder's picture of the table; the table still shows and accepts typing. Instructions already possible by adding Text or a Heading to the sidebar above the table (click Done first so the Add panel shows). Asked whether that is enough; unanswered.

**13. Line of best fit (`a5db4ce`, 17:14).** **His message (17:04):** "add a line of best fit option when graphing. Show the slope intercept form of the line for linear relationships and the values". A "Best-fit line" checkbox already existed in the graph window, switched off for "trials in order" tables like Bricks vs. Mass. He replied "I don't see it" (17:11), which confirmed it. **Done:** enabled for those tables. Tick "Line of best fit" to get a dashed line and two lines of values, for example "y = 0.936x + 0.957 (R² = 0.994)" and "slope = 0.936 y-intercept = 0.957". Checked against a separate calculation on a real four-trial table. The thread used its own defaults on two open questions (equation always shown with R squared; box starts unticked).

**14. Table opens automatically, next question after it (17:31), not built.** **His message:** "I wanted the table to open automatically but didn't see that option. i wanted the question under it to open when they'd finished the table." The thread asked four numbered questions (see open item 2). Unanswered. This is the last message in the thread.
