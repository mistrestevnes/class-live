# Quiz file format (the standard for Class Live quizzes)

Every quiz is imported into Class Live as one .html file made by a quiz thread. Files follow this format exactly. Real quiz files live only in the private class-live-quizzes repo and on the teacher's Mac, never in this repo.

- Title: `<h1 class="quiz-title">`. Optional instructions: `<p class="quiz-intro">`.
- Each question: `<section class="quiz-q" data-id="q1" data-type="mc">` with `<p class="prompt">` (question text) and, for multiple choice, `<ol class="choices"><li>...</li></ol>`: 2 to 6 choices, no letters typed (Class Live adds A, B, C).
- Choose all that apply: `data-type="multi"`, same choices as multiple choice; students see checkboxes and "Choose all that apply". Its key is every right letter, separated by commas: `"q5":"A,C,E"` (one letter is allowed). Scored with partial credit.
- Other types: `data-type="number"` (with optional `data-unit`, `data-directions="north, south"`), `written`, `limited` (optional `data-limit`, default 250).
- Fill in the blank: `data-type="blank"`, no choices; the question text holds the blank (for example `The ____ is red`). Students type one short answer. Its key is a list of accepted answers: `"q4":["red","crimson"]` (1 to 12, each up to 80 characters). Marked right if it matches any of them; capitals, extra spaces and end punctuation are ignored, and numbers match by value (9.8 = 9.80).
- Free body diagram: `data-type="fbd"`, with no choices. Students drag squares onto a drawing space and drag forces onto the sides of a square; each becomes an arrow with a label like "W = ___ N" for the size. Its key is the whole answer as an object, not text:
  `"q3": {"forces": ["W", "N", "f", "Fa"], "boxes": [{"id": "b1", "x": 360, "y": 170, "given": true}], "arrows": [{"box": "b1", "side": "bottom", "force": "W", "value": "20", "given": true, "valueGiven": true}, {"box": "b1", "side": "top", "force": "N", "value": "20"}]}`
  - `forces`: the forces students can drag (also every force used in an arrow). Keys: W Weight, N Normal, f Friction, Fa Applied, T Tension, Fair Air resistance, Fs Spring, Fb Buoyant, Fm Magnetic.
  - `boxes`: 1 to 6 squares; `x` 0 to 720 and `y` 0 to 340 are the square's middle on the drawing space. `given: true` means students see it already drawn; otherwise students draw it.
  - `arrows`: `side` is top, right, bottom or left (the arrow points away from that side: bottom = down); at most 2 per side. `value` is the size in newtons as a plain number, or "" for no size. `given: true` shows the arrow to students; `valueGiven: true` (only with `given`) also shows its number.
  - At least one arrow or number must be left for students to add. Marking: each arrow students add is worth 1 (half for the right force on the right side, half for the size within 5%); a size students fill in on a shown arrow is worth 1; each extra arrow takes off half; never below 0. Squares students draw are matched to the key's squares in the way that scores best.
- `data-id`: q1, q2, ... unique, in order.
- Correct answers only in `<script type="application/json" id="classlive-answer-key">{"q1":"C","q2":"12"}</script>`. Multiple choice: one capital letter. Choose all that apply: capital letters with commas, like `"A,C"`. Never mark the answer in the visible page.
- Picture or graph: at most one `<img>` per question, built into the file as `data:image/png` or `data:image/svg+xml`. Graphs label direction along the x axis side.

On import Class Live checks every question. If anything is wrong (no title, no answer key, missing or repeated id, no question text, fewer than 2 or more than 6 choices, an empty choice, no answer, an answer letter that is not one of the choices, more than one letter on a `mc` question (use `multi`), a repeated letter, a picture that is not built in, more than one picture, unknown type, a free body diagram key that breaks the rules above), it lists the problems by question number and loads nothing until the file is fixed.
