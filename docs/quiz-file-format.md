# Quiz file format (the standard for Class Live quizzes)

Every quiz is imported into Class Live as one .html file made by a quiz thread. Files follow this format exactly. Real quiz files live only in the private class-live-quizzes repo and on the teacher's Mac, never in this repo.

- Title: `<h1 class="quiz-title">`. Optional instructions: `<p class="quiz-intro">`.
- Each question: `<section class="quiz-q" data-id="q1" data-type="mc">` with `<p class="prompt">` (question text) and, for multiple choice, `<ol class="choices"><li>...</li></ol>`: 2 to 6 choices, no letters typed (Class Live adds A, B, C).
- Choose all that apply: `data-type="multi"`, same choices as multiple choice; students see checkboxes and "Choose all that apply". Its key is every right letter, separated by commas: `"q5":"A,C,E"` (one letter is allowed). Scored with partial credit.
- Other types: `data-type="number"` (with optional `data-unit`, `data-directions="north, south"`), `written`, `limited` (optional `data-limit`, default 250).
- `data-id`: q1, q2, ... unique, in order.
- Correct answers only in `<script type="application/json" id="classlive-answer-key">{"q1":"C","q2":"12"}</script>`. Multiple choice: one capital letter. Choose all that apply: capital letters with commas, like `"A,C"`. Never mark the answer in the visible page.
- Picture or graph: at most one `<img>` per question, built into the file as `data:image/png` or `data:image/svg+xml`. Graphs label direction along the x axis side.

On import Class Live checks every question. If anything is wrong (no title, no answer key, missing or repeated id, no question text, fewer than 2 or more than 6 choices, an empty choice, no answer, an answer letter that is not one of the choices, more than one letter on a `mc` question (use `multi`), a repeated letter, a picture that is not built in, more than one picture, unknown type), it lists the problems by question number and loads nothing until the file is fixed.
