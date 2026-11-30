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
