# Sim events and commands

A sim talks to Class Live with messages to its parent page.

- Event (sim → Class Live): `parent.postMessage({ classliveEvent: "allAngles" }, "*")`
- Command (Class Live → sim): the sim listens for `e.data.classliveCommand === "unlockZero"`

When a sim is uploaded in the lesson editor, Class Live reads the file and lists what it finds:

1. **The sim's own list.** Put this anywhere in the sim file:

   ```html
   <script type="application/json" id="classlive-events">
   {
     "events":   { "allAngles": "student has run all five angles",
                   "dataSubmitted": "student pressed Submit on the data table" },
     "commands": { "unlockZero": "opens the 0 degree ramp" }
   }
   </script>
   ```

   The text after each name is shown in the question editor's menus.

2. **A scan of the code.** Anything written as `classliveEvent: "name"` or compared with `classliveCommand === "name"`
   is found even if it isn't in the list; it shows as "no description yet".
   Names in the list that the scan can't find are marked "not found in the sim's code" (they may be sent indirectly).

The lesson editor then offers these as menus ("When the sim reports an event", "tell the sim"), with
"Something else…" for a name typed by hand.

## Reports for the Progress tab

Two event names carry a `data` object and are kept per student, per sim, for the teacher's Progress tab (the sim name in `data.sim` is what groups them):

- `wrong-answer`: `data: { sim, question, step, attempt, choice, concept, misconception }`. Adds one to the student's count for that concept and misconception and keeps the 50 most recent mistakes.
- `question-done`: `data: { sim, question, total, clean, shown }`. `clean` is true when the question had no mistakes at any step; `shown` is true when the answers were shown. When a question number comes round again (or the last run was finished) a new run starts, so a student's runs can be compared. Up to 20 runs are kept.

The student page forwards only these fields. The server (`saveSimReport`, storage key `sp:<sim slug>:<login code>`, index `spidx`) keeps codes only; names are matched on the teacher's computer from the name file. The teacher reads it from `GET /api/simprogress` (teacher token).

## Leaderboard (best times)

A sim with a race can keep a leaderboard through two events. The student page sends them to `POST /api/board` (student token) and posts the reply back to the sim that sent them:

- `best-time`: `data: { sim, time?, tag? }`. `time` is seconds (kept only between 0.5 and 3600, and one per student per sim every 3 seconds; the lowest is kept). `tag` is the gamer tag: chosen once per student for every sim and device, 3 to 14 characters (letters, numbers, space, `_`, `.`, `-`), and no two students can share one (not case sensitive). A message with only `tag` sets the tag.
- `get-board`: `data: { sim }`.

Both get `{ classlive: "board", rows: [{ tag, best, me }], you: { rank, best, tag } | null, tag, total }` back (`error: true` on a failure). `rows` is the top 10 across all classes, fastest first, by tag only; a student with no tag is not on the board (`you` is null).

Stored as `bt:<sim slug>:<login code>` (best, runs, period), `gtag:<login code>`, `gtagidx` (lowercase tag to code) and `btidx`. The teacher's Best times tab reads `GET /api/besttimes`, and uses `POST /api/besttimes/remove` (one student's time on that sim, and their tag) and `POST /api/besttimes/clear` (a class or everyone; tags stay).

## Data tables and graphs

A lesson page can have a **Data table** block. Students get it in a column beside the page, with a Graph button that opens a window they can move, resize and fold away. Each student's table is saved under their login (up to 10 rows, 2 to 4 columns). The teacher chooses per table who fills it in.

**The sim fills it in** (`Who fills in the table: The sim sends the numbers`). The sim sends one event per row, and Class Live checks that the message came from the sim on the page:

- `parent.postMessage({ classliveEvent: "table-row", data: { table: "motion", row: [1.5, 2.25] } }, "*")`: adds a row. `table` is the name typed in the builder (leave it out when the page has only one sim-filled table). Cells beyond the table's columns are ignored; anything that isn't a number is left blank. A table that already has 10 rows ignores the row and tells the student it is full.
- `parent.postMessage({ classliveEvent: "table-clear", data: { table: "motion" } }, "*")`: empties the table.

These two names are handled by the page and are not recorded as sim events for the Progress tab.

**Trials in order** (`Trials in order: students type every number, one trial at a time`). Used when a sim has runs that must be done one after another. The student types every number of each trial (for example the mass and the bricks broken) and presses Save. The teacher sets only how many trials there are (1 to 10; blank means 10) and the name of the sim state the table belongs to (for example `mass`). Nothing is checked: any number is accepted. The graph plots the first and last column, points only.

- Saving trial *n* opens trial *n+1* and sends the sim `{ classliveCommand: "unlock-next", state: "mass", unlocked: 2 }`. `unlocked` is the number of trials now open in that state (saving trial 1 gives 2). It never goes above the number of trials, and saving the last trial sends nothing more.
- A student can edit a saved result at any time. Editing never closes a trial, and the open count only goes up.
- Class Live tells the sim how many trials are open in each state with `{ classlive: "trials", unlocked: { mass: 3, speed: 1 } }`. It sends this when the sim loads, whenever the sim posts `{ classlive: "getState" }`, whenever the page state changes, and whenever a trial opens. A sim should start with only trial 1 open and apply this message when it arrives.
- The open count is kept on the server per student, so it comes back after a reload or on another Chromebook.
- The graph for a trials table is points only.

## Self-paced lessons (one student, no class running)

A lesson can be run two ways from the same file: with the teacher in a class, or by one student on their own (the student opens `/?self=<lesson id>`; the teacher's Lessons list has a **Self-paced** button with that link and each student's progress). On their own, the student moves through the lesson's pages with **Back** and **Next**; the last page has no button (finishing it is saved on its own). Class Live draws those buttons, never the sim. A page's questions open by themselves, and every student's page, answers, tables and graphs are saved under their login.

**Next** appears when everything on the page is done: every question on it answered, every data table on it filled in (a table is filled in when it has at least one row, no half-filled rows; a "Trials in order" table when its last trial is saved), and every sim on it has said its own work is done. A student can always go back, and can go forward again over pages they already finished without redoing them.

What a sim has to do (every new sim should):

- **Say when its work is done.** `parent.postMessage({ classliveEvent: "work-complete", data: { complete: true } }, "*")`, with `complete: false` when it is not. Send it whenever the answer changes, whenever the sim changes state, and once when the sim loads. A sim with nothing to answer in a state (an info or explore state) reports `true` for it. A sim that never sends it is counted as done after a moment, so old sims still work.
- **Answer `getWork`.** Class Live sends `{ classlive: "getWork" }` when the student arrives on a page and when the sim loads; the sim answers by sending `work-complete` again for what it is showing now (even if nothing changed).
- **Accept `mode`.** Class Live sends `{ classlive: "mode", mode: "class" }` or `{ classlive: "mode", mode: "individual" }` when the sim loads (and whenever the sim asks with `{ classlive: "getState" }`). The sim keeps it. Nothing has to look different yet; it is there for a sim that wants to behave differently when a student works alone.
- List `work-complete` in the sim's `classlive-events` block so the builder knows about it.

Group chat questions and polls need a class, so they do not appear in a self-paced lesson. `docs/sim-template.html` is a small sim that already does all of this: start new sims from it.
