import test from "node:test";
import assert from "node:assert/strict";
import { readAsks } from "../src/core/asks.js";
import { readUrgency } from "../src/core/urgency.js";
import { buildState } from "../src/state.js";
import { demoSessions } from "../src/demo.js";

// Messages are written on Wednesday 2026-12-23 at local noon and read the same day.
const WRITTEN = new Date(2026, 11, 23, 12).toISOString();
const NOW = new Date(2026, 11, 23, 13).getTime();
const read = (lastText, extra = {}) => readAsks({ state: "done", lastActivityAt: WRITTEN, lastText, ...extra }, NOW);
/** "choice[A|*B]", "yesno", "open", "todo@date"; * marks the recommended option. */
const shape = (a) => a.kind + (a.options.length ? `[${a.options.map((o) => (o.recommended ? "*" : "") + o.text).join("|")}]` : "") + (a.due ? `@${a.due}` : "");

const TABLE = [
  ["El taller es el viernes. ¿Incluyo la hora en el cartel?", ["yesno"]],
  ["¿Corrijo la sala?", ["yesno"]],
  ["¿Qué incluyo en el cartel?", ["open"]],
  ["¿Cómo corrijo la sala?", ["open"]],
  // Several numbered questions
  ["1. ¿Pongo el aviso arriba? Yo lo haría. 2. ¿Te referías a la web o al panel? 3. ¿Qué precio ponemos?", ["yesno", "choice[la web|al panel]", "open"]],
  ["Antes de seguir:\n\n1. ¿Borro la tabla antigua?\n2. ¿Qué nombre le pongo?\n3. Pásame el logo.", ["yesno", "open", "todo"]],
  ["1. Should I add the tests? 2. What should the button say?", ["yesno", "open"]],
  ["A few things:\n- Should I deploy it now?\n- Which domain did you buy?", ["yesno", "open"]],
  // Options
  ["Which one do you prefer? I would go with the token bucket.\n\n- Fixed window\n- Token bucket", ["choice[Fixed window|*Token bucket]"]],
  ["- Fixed window\n- Token bucket\n\nWhich one do you prefer?", ["choice[Fixed window|Token bucket]"]],
  ["¿Cuál prefieres? Recomiendo la 2.\n\n1. Plantilla corta\n2. Plantilla larga", ["choice[Plantilla corta|*Plantilla larga]"]],
  ["Which layout should I use?\n\na) Grid (Recommended)\nb) List", ["choice[*Grid|List]"]],
  ["**Opción A**: subirlo hoy\n**Opción B**: esperar al lunes\n\n¿Cuál eliges?", ["choice[Opción A: subirlo hoy|Opción B: esperar al lunes]"]],
  ["Elige una:\n- Azul\n- Naranja", ["choice[Azul|Naranja]"]],
  ["How should I store it?\n\n- In a file\n- In SQLite\n\nI'd go with the second.", ["choice[In a file|*In SQLite]"]],
  ["I can do it two ways:\n\n- Option A: rewrite\n- Option B: patch\n\nWhich would you pick?", ["choice[Option A: rewrite|Option B: patch]"]],
  ["How do you want me to proceed?\n\n1. Merge now\n2. Wait for review (recommended)\n\nLet me know which.", ["choice[Merge now|*Wait for review]"]],
  ["**1. ¿Publico hoy?**\nTengo todo preparado.\n\n**2. ¿Qué título uso?**\n- El corto\n- El largo", ["yesno@2026-12-23", "open"]],
  ["Do you want the short version or the long one?", ["choice[the short version|the long one]"]],
  ["¿Prefieres el formulario largo o el corto?", ["choice[el formulario largo|el corto]"]],
  // Either or, in line
  ["¿Te referías a la versión corta o a la larga?", ["choice[la versión corta|la larga]"]],
  ["Should I keep the flag or delete it?", ["choice[keep the flag|delete it]"]],
  ["¿Quieres que lo suba o que espere?", ["choice[lo suba|espere]"]],
  ["Should I use Redis or Postgres for the sessions?", ["open"]],
  ["Do you want the logo in the header, the footer or both?", ["open"]],
  // Yes or no
  ["Want me to open the pull request?", ["yesno"]],
  ["¿Quieres que lo publique?", ["yesno"]],
  ["Should I merge it?", ["yesno"]],
  ["El borrador está listo. ¿Lo hago?", ["yesno"]],
  ["Do you want to keep it or not?", ["yesno"]],
  ["**Should I delete it?** Nothing uses it.", ["yesno"]],
  ["¿Qué hora te viene bien?", ["open"]],
  // Requests without a question mark
  ["I need you to confirm the merchant name.", ["todo"]],
  ["Pásame el logo antes del 29/12.", ["todo@2026-12-29"]],
  ["Send me the screenshots by Friday.", ["todo@2026-12-25"]],
  ["**Necesito que** [firmes el contrato](http://x.test) hoy.", ["todo@2026-12-23"]],
  // Must not count
  ["¿Por qué iba lento? Cargaba 24 fotos.", []],
  ["Is it the cache? No, it was the images.", []],
  ["## Why was it slow?\n\nThe gallery loaded 24 photos.", []],
  ["**Does it work offline?** It keeps a copy of the last page.", []],
  ["¿Qué ha cambiado? Ahora carga tres fotos.", []],
  ["Done.\n\n```\nif (x) { ask(\"Should I delete it?\") }\n```", []],
  ["Done.\n\n> Should I delete the table?", []],
  ["Done.\n\n| Question | Answer |\n|---|---|\n| Should I delete it? | yes |", []],
  ["The page now shows «¿Quieres reservar?» on top.", []],
  ["The endpoint is http://x.test/search?q=a&ok=?", []],
  ["If you have any questions, let me know.", []],
  ["Si te falla, dímelo.", []],
  ["All tests pass.", []],
];

test("phrase table", () => {
  const wrong = [];
  for (const [text, expected] of TABLE) {
    const got = read(text).map(shape);
    if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push(`${JSON.stringify(text)} -> ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
  }
  assert.deepEqual(wrong, []);
});

test("text is clean, short, with stable and unique ids, at most 12", () => {
  const long = `Should I **rename** \`app.js\` ${"and more ".repeat(60)}now?`;
  const [a] = read(long);
  assert.ok(a.text.startsWith("Should I rename app.js and more"));
  assert.ok(a.text.length <= 280);
  assert.equal(a.id, read(long)[0].id);
  const many = read(Array.from({ length: 20 }, (_, i) => `${i + 1}. Should I fix bug ${i}?`).join("\n"));
  assert.equal(many.length, 12);
  assert.equal(new Set(many.map((q) => q.id)).size, 12);
});

test("a request that no sentence carries becomes one todo with the quote", () => {
  // The question mark is never closed: no sentence is a question, and the paragraph still asks.
  const got = read("¿Seguimos así\n\ncon el plan");
  assert.deepEqual(got.map((a) => [a.kind, a.text]), [["todo", "¿Seguimos así"]]);
});

test("a request that ends in a colon takes its list with it", () => {
  assert.deepEqual(read("Para cerrarlos necesito que me digas:\n\n- El precio final\n- La fecha, antes del viernes").map((a) => [a.kind, a.text, a.due]), [
    ["todo", "Para cerrarlos necesito que me digas: El precio final", null],
    ["todo", "Para cerrarlos necesito que me digas: La fecha, antes del viernes", "2026-12-25"],
  ]);
  assert.deepEqual(read("I need you to tell me:\n- Should I deploy it?\n- What is the domain?").map(shape), ["yesno", "open"]);
});

test("a summary that mentions decisions asks for nothing by itself", () => {
  assert.deepEqual(read("Salen 18 puntos: 11 claros y 4 que decides tú.\n\nConfirma que es la plantilla que usas.").map((a) => a.text), ["Confirma que es la plantilla que usas."]);
});

test("a bold question to the reader is not a title", () => {
  assert.deepEqual(read("**¿Borro los prototipos?** Es la carpeta de pruebas entera.").map(shape), ["yesno"]);
  assert.deepEqual(read("1. **¿Ya carga la web?** Si me la confirmas, la pongo.\n2. **¿Invitaste al equipo?** No veo a nadie.").map((a) => a.text), ["¿Ya carga la web?", "¿Invitaste al equipo?"]);
  assert.deepEqual(read("**Why is it slow?** The query had no index.\n\nPlease confirm the fix.").map((a) => a.text), ["Please confirm the fix."]);
});

test("findings of the second review", () => {
  assert.deepEqual(read("Changed files:\n\n- src/cache.js\n- src/store.js\n\nWhich Node version do you prefer, 18 or 22?").map(shape), ["open"]);
  assert.deepEqual(read("Which backend should I use?\n\n- SQLite\n- Postgres\n\nI recommend not using SQLite.").map(shape), ["choice[SQLite|Postgres]"]);
  assert.deepEqual(read("What should the cache size be?\n\nThe tests are green.\n\nThe docs are current.\n\nThe diff is ready.").map(shape), ["open"]);
  const twice = read("Which version should I use?\n\n- v2\n- v3\n\nWhich version should I use?\n\n- v4\n- v5");
  assert.deepEqual(twice.map(shape), ["choice[v2|v3]", "choice[v4|v5]"]);
  assert.notEqual(twice[0].id, twice[1].id);
  assert.deepEqual(read("Package | Check\n--- | ---\nCLI | Is it installed?"), []);
  assert.deepEqual(read("Any questions?"), []);
  assert.deepEqual(read("Please approve the release by the 2nd.").map(shape), ["todo@2027-01-02"]);
});

test("the same question about two things is two questions; about one, one", () => {
  const two = read("## Staging\n\nShould I deploy?\n\n## Production\n\nShould I deploy?");
  assert.deepEqual(two.map((a) => a.text), ["Staging: Should I deploy?", "Production: Should I deploy?"]);
  assert.notEqual(two[0].id, two[1].id);
  assert.equal(read("Should I deploy?\n\nAll green.\n\nShould I deploy?").length, 1);
});

test("each question knows the number the agent gave it", () => {
  assert.deepEqual(read("4. Should I merge it?\n5. The docs are current.\n6. Should I tag it?").map((a) => a.number), [4, 6]);
  assert.deepEqual(read("Should I merge it?").map((a) => a.number), [null]);
});

test("a stuck helper does not hide what its finished parent asks", () => {
  const all = demoSessions().map((s) => (s.id === "t3:load" ? { ...s, state: "waiting_input" } : s.id === "t3:sessions" ? { ...s, state: "done", lastText: "Can you approve this release?" } : s));
  const parent = buildState({ sessions: all, adapters: [], version: "0", demo: false, repliesEnabled: false, now: Date.now() }).sessions.find((s) => s.id === "t3:sessions");
  assert.deepEqual([parent.urgency.childId, parent.asks.length], ["t3:load", 1]);
});

test("nothing while working, closed, blocked or finished", () => {
  const ask = "Should I merge it?";
  for (const extra of [{ state: "working" }, { state: "unknown" }, { state: "waiting_permission" }, { state: "waiting_input" }, { closed: true }]) {
    assert.deepEqual(read(ask, extra), [], JSON.stringify(extra));
  }
  assert.deepEqual(read("", { state: "error", stateReason: "quota" }), []);
});

test("hostile input stays fast", () => {
  const LIMIT = 400; // ms. The slowest takes about 65 on a desktop, whatever its length, and three times that on a shared runner
  const junk = ["a ".repeat(10000), "? ".repeat(10000), "¿".repeat(20000), "`".repeat(20000), "\"".repeat(20000), "[".repeat(20000),
    "- ".repeat(10000), "- a?\n".repeat(4000), "1. ".repeat(6600), ". 1. A".repeat(3300), "*".repeat(20000), "?*".repeat(10000),
    "which one?\n- a\n".repeat(1300), "\n".repeat(20000), " ".repeat(20000) + "?", "http://".repeat(2800), "Should I ".repeat(2200) + "?",
    "Should I a or b?\n\n".repeat(1100), "  - x\n".repeat(3300),
    `Which one?\n${Array.from({ length: 190 }, (_, i) => `${" ".repeat(i)}- a`).join("\n")}`, `Which one? I recommend ${"wait ".repeat(4000)}\n- a\n- b`,
    `Which one?\n- ${"*".repeat(10000)}\n- ${",_".repeat(5000)}`, `Which one? I recommend ${" ".repeat(9000)}x${" -".repeat(5000)}\n- a\n- b`];
  for (const text of junk) {
    let best = Infinity; // a busy machine can slow one run down, not all three
    for (let run = 0; run < 3 && best >= LIMIT; run++) {
      const t = performance.now();
      read(text);
      best = Math.min(best, performance.now() - t);
    }
    assert.ok(best < LIMIT, `${JSON.stringify(text.slice(0, 20))}: ${Math.round(best)} ms`);
  }
});

test("demo sessions", () => {
  const now = Date.now();
  const { sessions } = buildState({ sessions: demoSessions(now), adapters: [], version: "0", demo: true, repliesEnabled: false, now });
  const got = Object.fromEntries(sessions.map((s) => [s.nativeId, s.asks.map((a) => a.kind + (a.options.some((o) => o.recommended) ? "*" : "") + (a.due ? "@" : ""))]));
  assert.deepEqual(got, {
    checkout: ["todo@"], "slow-page": [], zoom: [], sessions: [], limits: ["choice*", "yesno", "open"],
    report: ["yesno"], node26: [], importer: [], talk: ["todo@"], tags: ["choice*"], "gallery-keys": [], dark: [], receipts: [],
  });
});

test("asks are read from the whole answer, and a stuck helper has none", () => {
  const all = demoSessions();
  const state = (sessions) => buildState({ sessions, adapters: [], version: "0", demo: false, repliesEnabled: false, now: Date.now() }).sessions;
  const long = { ...all.find((s) => s.id === "claude:limits"), lastText: `Should I merge it?\n\n${"Detail. ".repeat(700)}\n\nPlease confirm.` };
  assert.equal(state([long])[0].asks[0].kind, "yesno");
  const stuck = all.map((s) => (s.id === "t3:load" ? { ...s, state: "waiting_permission" } : s));
  assert.deepEqual(state(stuck).find((s) => s.id === "t3:sessions").asks, []);
});

test("an option is shown and sent whole, or it is not an option", () => {
  assert.deepEqual(read("Which should I pick?\n- Deploy to staging\n  - only after the backup\n- Deploy to production\n  - only after written approval")[0].options.map((o) => o.text),
    ["Deploy to staging: only after the backup", "Deploy to production: only after written approval"]);
  const condition = `Deploy ${"and check it again ".repeat(12)}but only after the backup`;
  assert.ok(read(`Which should I pick?\n- ${condition}\n- Nothing`)[0].options[0].text.endsWith("only after the backup"));
  assert.equal(read(`Which should I pick?\n- ${condition.repeat(3)}\n- Nothing`)[0].kind, "open");
  assert.deepEqual(read("Should I use `C#` or `C++`?")[0].options.map((o) => o.text), ["C#", "C++"]);
  assert.deepEqual(read("Which should I pick?\n- Deploy to staging\n    - only after the backup\n  - and never on a Friday\n- Do nothing").map(shape),
    ["choice[Deploy to staging: only after the backup; and never on a Friday|Do nothing]"]);
  assert.deepEqual(read("Which should I pick?\n1. Deploy\n   - to staging\n     - only after the backup\n2. Do nothing").map(shape), ["choice[Deploy: to staging: only after the backup|Do nothing]"]);
  assert.deepEqual(read("Which command should I run?\n- `git add .`\n- git add .\n- `git status`.").map((a) => a.options.map((o) => o.text)), [["git add .", "git add .", "git status"]]);
});

test("the recommended option is the one the agent names", () => {
  const pick = (text) => read(text)[0].options.find((o) => o.recommended)?.text;
  assert.equal(pick("Which do you prefer? I recommend a backup.\n- Delete everything\n- Create a backup"), "Create a backup");
  assert.equal(pick("Which do you prefer? I recommend option A.\n- Delete everything\n- Create a backup"), "Delete everything");
  assert.equal(pick("Which do you prefer? I recommend C.\nB) Delete everything\nC) Create a backup\nD) Wait"), "Create a backup");
  const between = (advice, a = "Deploy to production", b = "Deploy to staging") => pick(`Which do you prefer? ${advice}\n- ${a}\n- ${b}`);
  assert.equal(between("I recommend the second, not production."), "Deploy to staging");
  assert.equal(between("I recommend staging over production."), "Deploy to staging");
  assert.equal(between("I recommend the second production."), undefined, "it says two things");
  assert.equal(between("I recommend waiting before deploying.", "Deploy now", "Do nothing"), undefined);
  assert.equal(between("I recommend waiting.", "Deploy now", "Wait for the review"), undefined);
  assert.equal(between("I recommend to wait for the review.", "Deploy now", "Wait for the review"), "Wait for the review");
  assert.equal(between("Recomiendo esperar antes de borrar.", "Borrar la tabla", "Nada"), undefined);
});

test("code asks nothing, however its block is fenced", () => {
  const F = "```", Q = "Which do you prefer, A or B?";
  for (const code of [`${F}js\n// ${Q}\n${F}`, `${F}md\n~~~\n${Q}\n${F}`, `~~~\n${F}\n${Q}\n~~~`, `${F}md\n${F}js\n${Q}\n${F}`, `${F}\`md\n${F}\n${Q}\n${F}\n${F}\``, `- ${F}sh\n  ${Q}\n  ${F}`, `${F}\r\n${Q}\r\n${F}\r`, `${F}\n${Q}`])
    assert.deepEqual(read(`Done.\n\n${code}`), [], code);
  // What comes after the block still counts, also when the text is so long that the block began before the part that is read.
  assert.deepEqual(read(`${F}\n${`${Q}\n`.repeat(900)}${F}\n\nShould I deploy it?`).map((a) => a.text), ["Should I deploy it?"]);
  assert.deepEqual(read(`${F}npm test${F}\nShould I deploy it?`).map(shape), ["yesno"]);
  assert.deepEqual(read(`${F}npm test${F} passes. Should I deploy it?`).map(shape), ["yesno"]);
});

test("a table with Windows line endings asks nothing", () => {
  assert.deepEqual(read("Done.\r\n\r\n| Q | A |\r\n|---|---|\r\n| Which do you prefer? | x |\r\n\r\nAll good."), []);
  assert.deepEqual(readAsks({ state: "done", lastActivityAt: WRITTEN, lastText: "Which one?\r\n\r\n1. Red\r\n2. Blue" }, NOW).map(shape), ["choice[Red|Blue]"]);
});

test("a list that opens the answer is the options of the question below, not requests", () => {
  for (const before of ["", "## Options\n\n", "Two ways:\n\n"])
    assert.deepEqual(read(`${before}- Send me the logo\n- Use a placeholder\n\nWhich one do you prefer?`).map(shape), ["choice[Send me the logo|Use a placeholder]"]);
});

test("«mi recomendación» with its accent marks the option, and «o qué» is not one", () => {
  assert.deepEqual(read("¿Cuál prefieres?\n\n1. Postgres (mi recomendación)\n2. SQLite").map(shape), ["choice[*Postgres|SQLite]"]);
  assert.deepEqual(read("¿Prefieres React o qué?").map(shape), ["open"]);
});

test("a bullet does not close a block, and a block left open in a list item ends with the item", () => {
  for (const code of ["~~~text\n- ~~~\nShould I archive?\n~~~", "- ~~~js\n  const a = 1;", "- ```sh\nnpm test\n```", "1. ```sh\n   npm test\n   ```"])
    assert.deepEqual(read(`${code}\n\nShould I deploy?`).map((a) => a.text), ["Should I deploy?"], code);
});

test("a list above a question that brings its own options keeps its requests", () => {
  assert.deepEqual(read("- Send me the logo\n- Confirm the deadline\n\nWhich one do you prefer?\n- Grid\n- List").map(shape), ["todo", "todo", "choice[Grid|List]"]);
});

test("a question to the reader with possible answers under it is not answered by them", () => {
  for (const q of ["How did you sign in?\n\n- Google\n- Email", "¿Por qué necesitas acceso?\n\n- Soporte\n- Auditoría"]) assert.deepEqual(read(q).map(shape), ["open"], q);
  assert.deepEqual(read("So what should we do?\n- Roll back\n- Keep going").map(shape), ["choice[Roll back|Keep going]"]);
  assert.deepEqual(read("What changed?\n\n- The login\n- The tests"), []);
});

test("a fence deep inside the code does not close its block", () => {
  assert.deepEqual(read("```yaml\nsteps:\n    prompt: |\n      Reply:\n      ```json\n      {}\n      ```\n```\n\nShould I deploy it?").map(shape), ["yesno"]);
});

test("a list keeps its requests when the question below does not offer it", () => {
  assert.deepEqual(read("1. Send me the new logo.\n2. Confirm the billing email.\n\nWhich one blocks the invoice? Because the header needs both, neither can wait.").map(shape), ["todo", "todo"]);
  assert.deepEqual(read("- Pásame el logo en SVG\n- Confirma el nombre fiscal\n\n¿Cuál tienes más a mano o me pasas los dos mañana?").map((a) => a.kind), ["todo", "todo", "open"]);
});

test("a question answered by its list leaves the session waiting for nobody", () => {
  const level = (lastText) => readUrgency({ state: "done", lastActivityAt: WRITTEN, lastText }, NOW).level;
  for (const text of ["Hecho.\n\n¿Qué ha cambiado?\n\n- Se vacía la caché.\n- Pasan los tests.", "All done.\n\nWhy did it fail?\n\n- The cache was stale."]) {
    assert.deepEqual(read(text), [], text);
    assert.equal(level(text), 0, text);
  }
  assert.equal(level("¿Por qué necesitas acceso?\n\n- Soporte\n- Auditoría"), 2);
});

test("a recommendation in bold goes with its marks", () => {
  assert.deepEqual(read("¿Cuál prefieres?\n\n1. Postgres **(mi recomendación)**\n2. SQLite").map(shape), ["choice[*Postgres|SQLite]"]);
});

test("a block in a list item: its own end counts, a later block is not it", () => {
  const F = "```", ask = "\n\nShould I deploy it?";
  for (const code of [`- ~~~md\n${F}js\nconst x = 1;\n${F}\n~~~`, `- ${F}\`md\nExample:\n${F}js\nx\n${F}\n${F}\``, `- ${F}yaml\nsteps:\n    prompt: |\n      ${F}json\n      {}\n      ${F}\n${F}`])
    assert.deepEqual(read(code + ask).map(shape), ["yesno"], code);
  assert.deepEqual(read(`- ${F}js\n  const a = 1;\n\nShould I deploy alpha?\n\n${F}\n// Should I delete prod?\n${F}\n\nShould I deploy beta?`).map((a) => a.text), ["Should I deploy alpha?", "Should I deploy beta?"]);
});

test("a line of code asks nothing, whatever marks it", () => {
  for (const code of ["````Should I deploy?````", "```echo `Please confirm` ``` is the test output.", "~~~Should I deploy?~~~"]) assert.deepEqual(read(code), [], code);
});

test("only a question takes back the requests of the list above, also when there are many before", () => {
  assert.deepEqual(read("- Send me the logo\n- Confirm the price\n\nPlease choose a domain name too.").slice(0, 2).map(shape), ["todo", "todo"]);
  const ten = Array.from({ length: 10 }, (_, i) => `${i + 1}. Should I fix bug ${i + 1}?`).join("\n");
  assert.equal(shape(read(`${ten}\n\nTwo ways:\n\n- Send me the logo\n- Confirm the deadline\n\nWhich one do you prefer?`).at(-1)), "choice[Send me the logo|Confirm the deadline]");
  assert.equal(read(Array.from({ length: 30 }, (_, i) => `${i + 1}. Should I fix bug ${i + 1}?`).join("\n")).length, 12);
});

test("a question and its list read the same with or without a blank line, and with any mark", () => {
  const level = (lastText) => readUrgency({ state: "done", lastActivityAt: WRITTEN, lastText }, NOW).level;
  for (const gap of ["\n", "\n\n"]) {
    for (const text of [`What changed?${gap}- The login\n- The tests`, `What changed?${gap}• The login\n• The tests`, `What changed?${gap}a) The login\nb) The tests`, `Why do I need a token?${gap}- The API rejects anonymous calls.`]) {
      assert.deepEqual(read(text), [], text);
      assert.equal(level(text), 0, text);
    }
    for (const text of [`¿Por qué necesitas acceso?${gap}- Soporte\n- Auditoría`, `How did you sign in?${gap}- Google\n- Email`]) assert.deepEqual(read(text).map(shape), ["open"], text);
  }
});

test("a recommendation in bold leaves no mark or space behind", () => {
  const first = (line) => read(`Which database do you prefer?\n\n1. ${line}\n2. SQLite: simpler`)[0].options[0].text;
  assert.equal(first("Postgres **(recommended)**."), "Postgres");
  assert.equal(first("Postgres **(recommended)**: faster"), "Postgres: faster");
  assert.equal(first("**Postgres (recommended)**"), first("**Postgres**"));
  assert.equal(first("Postgres**(recommended)**"), "Postgres");
});

test("what a question takes back does not make an earlier one be forgotten", () => {
  const got = read("## Staging\n\nSend me the logo.\n\n## Options\n\n- Send me the logo.\n- Use a placeholder.\n\nWhich one do you prefer?\n\n## Production\n\nSend me the logo.");
  assert.deepEqual(got.map((a) => a.text), ["Staging: Send me the logo.", "Which one do you prefer?", "Production: Send me the logo."]);
  assert.equal(new Set(got.map((a) => a.id)).size, 3, "each one keeps its own answer");
});

test("a fence shown inside the code of a list item is not a block", () => {
  assert.deepEqual(read("Here is what failed:\n- ```text\n~~~ summary\nError: timeout\n```\n\nShould I retry the deployment?").map((a) => a.text), ["Should I retry the deployment?"]);
  assert.deepEqual(read("- ~~~md\n```js\nconst x = 1;\n~~~\n\nShould I deploy staging?").map((a) => a.text), ["Should I deploy staging?"]);
  assert.deepEqual(read("Done! All tests pass:\n- ~~~md\n```js\n~~~\n\n```\n// Should I delete production?\n```"), []);
  // Ends that were already told apart.
  assert.deepEqual(read("- ```sh\nnpm test\n```\n\n```js\n// Should I delete it?\n```\n\nShould I deploy?").map((a) => a.text), ["Should I deploy?"]);
  assert.deepEqual(read("- ```sh\n  npm test\n\nShould I deploy?\n\n```\n// Should I delete it?\n```").map((a) => a.text), ["Should I deploy?"]);
  for (const code of ["```foo``` and ```echo `Should I deploy?` ``` are the two strings."]) assert.deepEqual(read(code), [], code);
});

test("a list right under the text counts with any mark, and after any question mark", () => {
  for (const text of ["a) Send me the logo\nb) Confirm the price", "(a) Send me the logo\n(b) Confirm the price", "a) Revisa el borrador\nb) Confirma el precio", "Before we launch:\n• Send me the logo\n• Confirm the price"]) {
    assert.deepEqual(read(text).map(shape), ["todo", "todo"], text);
  }
  for (const text of ["なぜアクセスが必要ですか？\n- サポート\n- 監査", "为什么你需要访问权限？\n- 支持\n- 审计", "(How did you sign in?)\n- Google\n- Email"]) {
    assert.deepEqual(read(text).map(shape), read(text.replace("\n", "\n\n")).map(shape), text);
    assert.equal(read(text).length, 1, text);
  }
});

const readNow = (lastText, more = {}) => readAsks({ state: "done", lastText, lastActivityAt: new Date().toISOString(), ...more });
const seenNow = (lastText) => readNow(lastText).map((a) => [a.kind, a.text, a.options.map((o) => o.text)]);

test("nothing is asked while a message of yours waits its turn", () => {
  assert.equal(readNow("Should I deploy to production?").length, 1);
  assert.deepEqual(readNow("Should I deploy to production?", { queued: true }), []);
});

test("a condition in its own paragraph is part of the option", () => {
  const list = "- Deploy now\n\n  Only after the database backup is verified.\n\n- Wait until Monday\n\n  Nobody is on call.";
  const whole = ["Deploy now: Only after the database backup is verified.", "Wait until Monday: Nobody is on call."];
  assert.deepEqual(seenNow(`${list}\n\nWhich one do you prefer?`), [["choice", "Which one do you prefer?", whole]]);
  assert.deepEqual(seenNow(`Which one do you prefer?\n\n${list}`), [["choice", "Which one do you prefer?", whole]]);
  // The rest of it cannot be shown in one line: it is not offered as if it were all.
  for (const inside of ["  ```\n  rm -rf data\n  ```", "  > It deletes the data."]) {
    const [ask] = readNow(`Which one do you prefer?\n\n- Deploy now\n\n${inside}\n\n- Wait until Monday`);
    assert.deepEqual([ask.kind, ask.options], ["open", []]);
  }
});

test("the answer about one place is never that of another, whatever their order", () => {
  const ids = (...places) => Object.fromEntries(readNow(places.map((p) => `## ${p}\n\nShould I deploy?`).join("\n\n")).map((a) => [a.id, a.text]));
  assert.deepEqual(ids("Staging", "Production"), ids("Production", "Staging"));
  const [alone] = readNow("## Production\n\nShould I deploy?");
  assert.equal(ids("Staging", "Production")[alone.id], "Production: Should I deploy?");
  assert.equal(alone.text, "Should I deploy?");
  // The same heading under two others.
  const deep = readNow("# Web\n\n## Release\n\nShould I deploy?\n\n# App\n\n## Release\n\nShould I deploy?");
  assert.deepEqual(deep.map((a) => a.text), ["Web / Release: Should I deploy?", "App / Release: Should I deploy?"]);
});

test("asking for a value does not take the list above", () => {
  assert.deepEqual(seenNow("- Pásame el logo\n- Confirma el precio\n\n¿Cuál es el CIF de la empresa?").map((a) => a[0]), ["todo", "todo", "open"]);
  assert.deepEqual(seenNow("- Rojo\n- Azul\n\n¿Cuál es la mejor opción?"), [["choice", "¿Cuál es la mejor opción?", ["Rojo", "Azul"]]]);
});

test("a question about what the person saw or did is for the person", () => {
  for (const q of ["What happened when you clicked Save?\n- Nothing\n- An error", "¿Qué ha pasado al intentar iniciar sesión?\n- Nada\n- Un error", "¿Por qué solicitas acceso a producción?\n- Soporte\n- Pruebas"]) assert.equal(readNow(q).length, 1, q);
  for (const q of ["What changed?\n- The login\n- The footer", "¿Qué ha pasado?\n- Falló el login\n- Se arregló", "¿Por qué falla el login?\n- La clave caducó\n- El servidor no contesta"]) assert.deepEqual(readNow(q), [], q);
});

test("what is left out inside a nested option is not hidden", () => {
  for (const inside of ["     > Only with a backup.", "     ### Only with a backup", "     ```\n     rm -rf data\n     ```", "     ```rm -rf data```", "   - ```sh\n     rm -rf data\n     ```"]) {
    const [ask] = readNow(`1. Which one do you prefer?\n   - Wait\n   - Publish\n${inside}`);
    assert.deepEqual([ask.kind, ask.options], ["open", []], inside);
  }
  assert.deepEqual(readNow("Which one do you prefer?\n- ~~~sh\n  echo one\n  ~~~\n- Wait\n- Publish").map((a) => [a.kind, a.options]), [["open", []]]);
  assert.equal(readNow("1. Which one do you prefer?\n   - Wait\n   - Publish")[0].options.length, 2);
});

test("a list under another heading is not what the question offers", () => {
  assert.deepEqual(seenNow("## Tests\n- Chrome\n- Firefox\n\n## Database\nWhich one do you prefer?"), [["open", "Which one do you prefer?", []]]);
  assert.deepEqual(seenNow("## Database\nWhich one do you prefer?\n\n## Tests\n- Chrome\n- Firefox"), [["open", "Which one do you prefer?", []]]);
  assert.deepEqual(seenNow("## Database\nWhich one do you prefer?\n\n## Database\n- Chrome\n- Firefox"), [["open", "Which one do you prefer?", []]]);
  assert.equal(seenNow("## Tests\n- Chrome\n- Firefox\n\nWhich one do you prefer?")[0][0], "choice");
});

test("questions in one paragraph are the same ones in any order", () => {
  const ids = (text) => readNow(text).map((a) => a.id);
  assert.deepEqual(ids("Which city? Which country?"), ids("Which country? Which city?").reverse());
  assert.deepEqual(ids("Which city? Which country?\n\n```\nWhich country?\n```"), ids("Which city? Which country?"));
  assert.deepEqual(ids("I am ready. Which city? Which country?"), ids("I am ready. Which country? Which city?").reverse());
  assert.equal(new Set(ids("Should I deploy staging? Which [city](https://a.test/a)? Should I deploy production? Which [city](https://a.test/b)?")).size, 4);
  assert.equal(new Set(ids("Should I deploy staging? Is it urgent? Should I deploy production? Is it urgent?")).size, 4);
});

test("\"I need to know which…\" is a question of the round; a moment is not a thing to hand over", () => {
  for (const q of ["I need to know which branch to use.", "I need to know whether to keep the table.", "I need to know if the key was rotated.", "I need to know what to do with the logs.",
    "Before I go on, I need to know how you deploy.", "I also need to know when to run it.", "We need to know who owns it.", "I still need to know where to put it.",
    "I need to know which branch to use.\n\nThe build passes.\n\nThe tests pass.\n\nThe docs are done.\n\nI will wait."]) {
    assert.deepEqual(read(q).map(shape), ["open"], q);
  }
  for (const text of ["I needed to know which branch to use.", "I don't need to know which branch to use.", "I no longer need to know which branch to use.", "If it fails, I need to know which step.",
    "He said I need to know which branch.", "Necesito un momento para revisar los logs.", "Necesito un minuto.", "Necesito un segundo para mirarlo.", "Necesito un rato para revisarlo.",
    "I need a moment to check the logs.", "I need a minute to run the tests.", "I need a moment."]) {
    assert.deepEqual(read(text), [], text);
    assert.equal(readUrgency({ state: "done", lastActivityAt: WRITTEN, lastText: text }, NOW).code, "none", text);
  }
  for (const text of ["I need to know which branch to use. The answer is main.", "I need to know whether the build passed. Yes, it did.",
    "I need to know which branch to use. I found the answer: main.", "I need to know which branch to use.\n\nThe answer is main."]) {
    assert.deepEqual(read(text), [], text);
    assert.equal(readUrgency({ state: "done", lastActivityAt: WRITTEN, lastText: text }, NOW).code, "none", text);
  }
  for (const text of ["I need to know which branch to use. The answer is not in the repo.", "I need to know which branch to use. The answer decides the release."]) {
    assert.deepEqual(read(text).map(shape), ["open"], text);
    assert.notEqual(readUrgency({ state: "done", lastActivityAt: WRITTEN, lastText: text }, NOW).code, "none", text);
  }
  for (const text of ["Necesito un momento de tu tiempo para que confirmes el precio.", "Necesito un momento para que me pases la clave.", "Necesito un momento para hablar contigo.",
    "Necesito un segundo monitor.", "Necesito los logs.", "I need a minute of your time.", "I need a moment to talk to you.", "I need a second opinion."]) {
    assert.deepEqual(read(text).map(shape), ["todo"], text);
  }
});

const BRANCH = "I need to know which branch to use.";
const card = (lastText) => readUrgency({ state: "done", lastActivityAt: WRITTEN, lastText }, NOW).code;

test("only a concrete answer takes back \"I need to know…\"", () => {
  for (const after of ["The answer is still unclear.", "The answer is unknown.", "The answer is pending.", "The answer is missing.", "The answer is ambiguous.",
    "The answer is still unknown.", "The answer is required by Friday.", "The answer is needed by Friday.", "The answer is yet to be determined.",
    "The answer is probably main.", "The answer is either main or dev.", "The answer is a decision only you can make.", "It turns out both branches exist.",
    "Turns out there are two options.", "No, I cannot decide that for you."]) {
    for (const gap of [" ", "\n\n"]) {
      assert.deepEqual(read(BRANCH + gap + after).map(shape), ["open"], after);
      assert.notEqual(card(BRANCH + gap + after), "none", after);
    }
  }
  for (const after of ["The answer is main.", "The answer was staging.", "The answer is feature/bug-123.", "The answer is `main`.", "It turns out the answer is main.",
    "We found the answer: staging.", "I have found the answer.", "Yes.", "No.", "Yes, it did.", "No, it did not.", "No, it didn't."]) {
    assert.deepEqual(read(`${BRANCH} ${after}`), [], after);
    assert.equal(card(`${BRANCH} ${after}`), "none", after);
  }
});

test("an explicit request to confirm stays, whatever follows it", () => {
  for (const text of ["Please confirm, I need to know which version to use. The answer is main.",
    "I need to know which branch to use, can you confirm? The answer is main."]) {
    assert.equal(read(text).length, 1, text);
    assert.notEqual(card(text), "none", text);
  }
});

test("\"the answer is up to you\" does not ask the same thing twice, nor hide another question", () => {
  assert.deepEqual(read(`${BRANCH} The answer is up to you.`).map((a) => a.text), [BRANCH]);
  assert.notEqual(card(`${BRANCH} The answer is up to you.`), "none");
  assert.equal(read(`${BRANCH} The answer is up to you. Can you approve the release?`).length, 2);
});

test("a concrete answer put as a question is asked instead of the first one", () => {
  assert.deepEqual(read(`${BRANCH} The answer is main?`).map((a) => a.text), ["The answer is main?"]);
  assert.notEqual(card(`${BRANCH} The answer is main?`), "none");
});

const BUILD = "I need to know whether the build passed.";
const pending = (text) => {
  assert.equal(read(text).length, 1, text);
  assert.notEqual(card(text), "none", text);
};
const done = (text) => {
  assert.deepEqual(read(text), [], text);
  assert.equal(card(text), "none", text);
};

test("a placeholder or a doubt is not an answer, however it is introduced", () => {
  for (const value of ["...", "…", "TBD.", "unknown.", "unclear!", "maybe.", "outstanding.", "blocked.", "debatable.", "-", "---", "___"]) {
    for (const start of ["The answer is ", "I found the answer: "]) pending(`${BRANCH} ${start}${value}`);
  }
});

test("a clear answer settles it, with punctuation, a few words or a place", () => {
  for (const after of ["The answer is main!", "The answer is the main branch.", "The answer is `feature/fix-1`.", "I found the answer: main!",
    "I found the answer in the README.", "The answer is \"main\"."]) done(`${BRANCH} ${after}`);
});

test("an affirmation settles \"whether…\" only if it speaks of what was asked", () => {
  for (const after of ["Yes, the build passed.", "No, the build failed.", "It turns out the build passed.", "No, the build did not pass."]) {
    done(`${BUILD} ${after}`);
  }
  done("I need to know if the key was rotated. No, the key was not rotated.");
  for (const after of ["It turns out both branches exist.", "Yes, the tests passed.", "It turns out both builds passed muster locally but CI is down."]) pending(`${BUILD} ${after}`);
  pending(`${BRANCH} Yes, the build passed.`);
});

test("insisting on the same request does not ask twice; another matter does", () => {
  for (const after of ["Yes, I still need your input.", "No, I am awaiting your input.", "The answer is up to you."]) {
    for (const gap of [" ", "\n\n"]) assert.deepEqual(read(BRANCH + gap + after).map((a) => a.text), [BRANCH], after);
  }
  for (const after of ["Yes, I still need your input on the billing page.", "I still need your approval to launch."]) {
    assert.equal(read(`${BRANCH} ${after}`).length, 2, after);
  }
});

test("quoting a placeholder does not turn it into an answer", () => {
  for (const value of ['"still unclear"', '"TBD"', "`unknown`", "`...`", "“pending”"]) {
    pending(`${BRANCH} The answer is ${value}.`);
    pending(`${BRANCH}\n\nI found the answer: ${value}.`);
  }
  for (const value of ['"main"', "`feature/fix-1`", "“staging”"]) done(`${BRANCH} The answer is ${value}.`);
});

test("finding a name does not grant approval or duplicate a request for clarification", () => {
  for (const ask of [" and I need your approval.", ", can you approve?"]) {
    const text = `I need to know which branch to use${ask} The answer is main.`;
    pending(text);
    assert.equal(card(text), "approval");
  }
  assert.deepEqual(read(`${BRANCH} The answer is unclear?`).map((a) => a.text), [BRANCH]);
  assert.equal(read(`${BRANCH} The answer is unclear. Could you send me the docs?`).length, 2);
});
