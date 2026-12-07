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

## Editable settings (the Sim editor)

The **Sim editor** tab on the teacher page lets the teacher change a sim's values and save them on the server, so students get them without the sim being uploaded again. Only the teacher can open the editor or read what a sim lets them edit; students only receive the saved values. A working copy of a sim that does this is `docs/sim-settings-example.html`.

Settings travel by `postMessage`, like the other events. A sim that does nothing here still works; the editor says it has nothing to edit.

### 1. The sim tells the page what can be edited

`parent.postMessage({ classliveEvent: "settings-schema", data: SCHEMA }, "*")`

Send it when the sim loads, and again whenever Class Live asks (`{ classlive: "getSettingsSchema" }`). `SCHEMA`:

```js
{
  version: 1,
  values:  [ VALUE, ... ],                       // the sim's own editable values
  objects: [ { id: "wall", label: "Wall", values: [ VALUE, ... ] }, ... ],   // things with values of their own (each ramp, wall, ball...)
  events:  [ { name: "work-complete", label: "the student finished the page" }, ... ]   // read only: shown to the teacher so they can see what the sim reports
  areas:   [ { id: "earth", label: "Earth area", command: "unlock-earth", locked: true }, ... ]   // optional: areas that can start locked, and the command that opens each one
  states:  [ { name: "mass", label: "Change the mass" }, ... ]   // optional, read only: the sim's states (like the lesson builder's state names); the editor shows how many
}
```

`VALUE` is `{ key, label, type, default, ...limits }`:

| type | extra fields | the sim receives |
| --- | --- | --- |
| `"number"` | `min`, `max`, `step`, `unit` | a number, kept between `min` and `max` |
| `"toggle"` | | `true` or `false` |
| `"choice"` | `options: [{ value, label }]` | one of the option values (a string) |
| `"text"` | | a string of up to 200 characters |

All types may also have `help` (one line shown under the field). `default` is the value the sim uses when nothing is set; always include it, because the editor shows it as "Sim's own". `key` and `id` use only letters, numbers, `_`, `.` and `-` (up to 40 characters). Limits (`min`, `max`, `options`) are the teacher's "rules": the editor will not accept a value outside them, and the server checks them again when it saves. Up to 60 values, 30 objects, 60 events, 40 states, 30 areas.

### 2. Class Live gives the sim the settings

`{ classlive: "settings", values: { mass: 12 }, objects: { wall: { height: 6 } }, setup: "Easy mode" }`

The sim applies every key it receives, right away, without restarting (a key that is missing keeps the sim's own default). `setup` is the saved setup's name (only on a student's page). Class Live sends this:

- to the sim in the editor, each time the teacher changes a value (always every value, so switching setups leaves nothing behind);
- to a student's sim: the saved setup is put in the page before the sim starts as `window.classliveSettings` (the same object as the message), and posted once as a message after the page loads. **Apply `window.classliveSettings` if it exists when the sim starts, and also handle the message.** Do not check `e.source` or origin for this message: on a student's page it is sent from the sim's own window.

Rules for the sim side:

- Values from the settings must never make the sim break; clamp to your own safe range as well.
- Do not save settings in the sim. The server keeps them.
- If a lesson already sends `unlock-next`, `trials` or `mode` messages, those still apply; settings do not replace them.

### What the server keeps (for whoever builds on this)

Storage key `simset:<sim id>`: `{ schema, setups: [{ id, name, values, objects }], active, updated }`. `active` is the setup id students get ("" means the sim's own values). Routes (teacher token only): `GET /api/simsettings/<sim id>`, `PUT /api/simsettings/<sim id>` (the server drops unknown keys and clamps numbers). The saved setup is added to `/sim/<id>` pages; `/sim/<id>?nosettings=1` leaves it out (the editor uses that). Deleting a sim deletes its settings.

### Questions inside the sim (Sim editor)

The teacher can write questions for a sim in the Sim editor. They show **inside the sim's page** (a small panel at the bottom right, not the student sidebar), one at a time, wherever that sim runs in a lesson (the questions belong to the sim, not to a lesson), and are saved with the setup. For each question the teacher picks, from menus built from what the sim reports:

- **When it appears:** right away, after the previous question is submitted, or when the sim reports an event.
- **What it unlocks:** one command, sent to the sim when the question is submitted: `{ classliveCommand: "unlock-earth" }`.

What a sim has to do for this to work (nothing else is needed):

- List its events and commands, in the `classlive-events` script near the top of this page (see "When a sim is uploaded"). The menus read that list, plus `events` and `areas` in the settings schema above.
- Accept each unlock command and keep that area open. Class Live sends the command to the sim itself, and again after a reload for every question the student already submitted (about 0, 1.5 and 4 seconds after the page loads), so unlocking must be safe to repeat.
- To start a question on an event, send that event as usual: `parent.postMessage({ classliveEvent: "earth-action" }, "*")`. The student page passes it on to the question panel.
- A sim that has areas that start locked should make that a value (a `toggle`, for example `earthStartsLocked`), so the teacher can see and change it in the Values box. Ignore the unlock command's source (do not check `e.source`), as for `settings`.

Answers are saved on the server under the student's login (a submitted answer cannot be changed), and the teacher reads them in the Control room's Responses tab ("Sim questions") for the lesson that is running. They work in Guided classes and Individual (self-paced) lessons. Outside a lesson, in the lesson builder, on the TV page and in a teacher's preview, no question shows (a teacher's "Preview as student" shows them as a test, nothing saved).

Server: questions are stored inside each setup (`simset:<sim id>`), and a student's answers under `simq:<lesson id>:<sim id>:<login code>`. Routes: `GET/POST /api/simq` (the question panel, student token) and `GET /api/simqanswers?lesson=<lesson id>` (teacher token). The panel script is `server/src/simq.js`, added to `/sim/<id>` only when the active setup has questions.

### Showing which state the sim is in (Sim editor)

The editor lists the sim's `states` (see the schema above) as buttons. Clicking one sends the sim `{ classlive: "state", n: 2, state: "speed" }` (`n` counts from 1, in the order of the `states` list; `state` is that state's `name`), and the editor shows the state's number in large type in the bottom right corner of the sim (editor only; students never see it). A sim should switch to that state, and should tell the editor when it changes state on its own with `parent.postMessage({ classliveEvent: "state-changed", data: { n: 2, state: "speed" } }, "*")`. Either `n` or `state` is enough. Without `states` there are no buttons and no number.

### A sim that draws its own question card (Sim editor)

If the sim has its own question card, declare it in the `classlive-events` block:

```json
"questions": {"version": 1}
```

Class Live then does not draw its panel in that sim. It sends the sim each question, one at a time, through the parent page:

- `{classlive:"question", qid, kind:"choice"|"text", text, choices?, maxLength?}`
- The sim answers with `{classliveEvent:"sim-answer", data:{sim, qid, kind, value}}`. For a choice, `value` is the letter (A, B, ...). For text, it is the typed text.
- Class Live saves the answer and replies `{classlive:"answer-result", qid, correct:null, retry:false}`. If saving failed, `retry:true` and a `note`.
- Unlock commands arrive as `{classliveCommand:"unlock-earth"}`, as before.

Messages reach the sim from its parent window, so check `e.source === parent`. There are no correct answers or grading yet (`correct` is always null). The Number kind is not sent. `docs/sim-own-card-example.html` is a working stand-in.

### Opening a question by hand, and waiting before answers (Sim editor)

A question can be set to "When I trigger it". In a live class the Control room shows an "Open ... question N" button for it, and pressing it shows the question to every student. Any question can also have "Students can answer after (seconds)": students see the question right away but the answer box and Submit stay off until the countdown ends (for a triggered question it counts from the button press). A student working alone gets triggered questions right away, with no wait. A sim that draws its own card (`"questions": {"version": 1}`) gets triggered questions the same way, but the wait is not applied on its card yet.

Each question also has "Shows in": the corner panel (default) or a popup. A popup covers the whole sim until the question is answered, and the wait and "When I trigger it" work the same in it. A sim that draws its own card (`"questions": {"version": 1}`) ignores this setting.
