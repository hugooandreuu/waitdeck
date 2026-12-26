import test from "node:test";
import assert from "node:assert/strict";
import { clean, readUrgency } from "../src/core/urgency.js";
import { demoSessions } from "../src/demo.js";

// Messages are written on Wednesday 2026-12-23 at local noon and read the same day.
const WRITTEN = new Date(2026, 11, 23, 12).toISOString();
const NOW = new Date(2026, 11, 23, 13).getTime();
const read = (lastText, extra = {}) => readUrgency({ state: "done", lastActivityAt: WRITTEN, lastText, ...extra }, NOW);

// [message, level, code, due]
const TABLE = [
  // --- English, asks something ---
  ["I need you to confirm the merchant name before the release today.", 3, "due_today", "2026-12-23"],
  ["Please confirm the new price is 40 before I deploy.", 2, "confirm"],
  ["Can you confirm that the old table can be dropped?", 2, "confirm"],
  ["The migration is ready, but I can't continue without your approval.", 2, "approval"],
  ["I won't push to production until you give me the OK.", 2, "approval"],
  ["Which one do you prefer? I would go with the token bucket.", 2, "decide"],
  ["Two options remain. You decide which database we keep.", 2, "decide"],
  ["Let me know which layout you want.", 2, "decide"],
  ["It's up to you whether we keep the legacy endpoint.", 2, "decide"],
  ["Your turn: run the login in your browser and paste the code.", 2, "your_step"],
  ["You'll need to add the API key to the dashboard yourself.", 2, "your_step"],
  ["Send me the two screenshots you want on the opening slide before 2026-12-29.", 2, "due_on", "2026-12-29"],
  ["I need the export from your accounting tool to finish the report.", 2, "needs_something"],
  ["Paste me the full error log.", 2, "needs_something"],
  ["Tell me the domain you bought.", 2, "tell"],
  ["Does the client already have a Stripe account?", 2, "question"],
  ["Is the Friday release still the plan?", 2, "question"],
  ["Please sign the contract by Friday.", 3, "due_on", "2026-12-25"],
  ["I need your answer by tomorrow.", 3, "due_tomorrow", "2026-12-24"],
  ["Please approve the copy by EOD.", 3, "due_today", "2026-12-23"],
  ["Can you check the DNS records tonight?", 3, "due_today", "2026-12-23"],
  ["Send me the logo before December 29th.", 2, "due_on", "2026-12-29"],
  ["I need the final numbers by 12/29.", 2, "due_on", "2026-12-29"],
  ["Please renew the certificate before 29/12/2026.", 2, "due_on", "2026-12-29"],
  ["Confirm the venue no later than January 4.", 2, "due_on", "2027-01-04"],
  ["I need your sign-off on the invoice; it was due by December 20.", 3, "overdue", "2026-12-20"],
  ["If you agree, confirm and I will merge it.", 2, "confirm"],
  ["Whenever you have a moment, tell me if I should delete the empty ones too.", 1, "tell"],
  ["Want me to open a pull request?", 1, "question"],
  ["Should I also update the docs?", 1, "question"],
  ["No rush, but I need the brand colors.", 1, "needs_something"],
  ["Waiting on you for the DNS change.", 2, "your_step"],
  ["I don't need the logo, but I need the fonts.", 2, "needs_something"],
  // --- English, must stay quiet ---
  ["Apple Pay is in behind a flag. All tests pass.", 0, "none"],
  ["If it fails, tell me and I will look again.", 0, "none"],
  ["Let me know if you have any questions.", 0, "none"],
  ["The branch is ready for review.", 0, "none"],
  ["I no longer need your approval: the hook was removed.", 0, "none"],
  ["The model decides the order of the tool calls.", 0, "none"],
  ["The button now says \"Please confirm your email\".", 0, "none"],
  ["Run `git status` and it prints `need you to confirm`.", 0, "none"],
  ["Done.\n\n```\n// TODO: tell me which one do you prefer?\n```", 0, "none"],
  ["> Can you confirm the price?\n\nAnswered that above and applied the change.", 0, "none"],
  ["Why was it slow? The gallery loaded 24 photos.\n\nI fixed it.\n\nI measured it again.\n\nIt now takes one second.", 0, "none"],
  ["Nothing needed from you.", 0, "none"],
  ["You don't need to do anything else.", 0, "none"],
  ["The release is due today and it is already deployed.", 0, "none"],
  ["Should you want to revert, the old script is still there.", 0, "none"],

  // --- Spanish, asks something ---
  ["Necesito que confirmes el nombre del comercio antes de publicar hoy.", 3, "due_today", "2026-12-23"],
  ["Confírmame el precio nuevo y lo subo.", 2, "confirm"],
  ["No puedo seguir sin tu permiso para borrar la tabla.", 2, "approval"],
  ["Dame el OK y lo despliego.", 2, "approval"],
  ["Necesito que decidas entre las dos plantillas.", 2, "decide"],
  ["Elige una de las tres opciones.", 2, "decide"],
  ["Depende de ti si mantenemos el formulario antiguo.", 2, "decide"],
  ["Te toca a ti iniciar sesión en el panel.", 2, "your_step"],
  ["Pásame el export de la agenda.", 2, "needs_something"],
  ["Necesito tu firma en el contrato para mañana.", 3, "due_tomorrow", "2026-12-24"],
  ["Dime qué dominio compraste.", 2, "tell"],
  ["¿La clínica usa Google Calendar?", 2, "question"],
  ["Mándame las fotos antes del 29 de diciembre.", 2, "due_on", "2026-12-29"],
  ["Necesito los datos como tarde el viernes.", 3, "due_on", "2026-12-25"],
  ["Envíame el logo antes del 29/12.", 2, "due_on", "2026-12-29"],
  ["Confirma la reserva pasado mañana.", 3, "due_on", "2026-12-25"],
  ["Si estás de acuerdo, confírmalo y lo subo.", 2, "confirm"],
  ["Si te parece bien, dime que sí y sigo.", 2, "tell"],
  ["Cuando puedas, pásame el enlace del panel.", 1, "needs_something"],
  ["¿Quieres que abra el pull request?", 1, "question"],
  ["Sin prisa: dime qué color prefieres.", 1, "tell"],
  ["Mándame la factura antes del 18 de enero.", 2, "due_on", "2027-01-18"],
  ["¿Confirmas que borro la tabla antigua?", 2, "confirm"],
  ["Necesito saber qué cuenta usa la clínica.", 2, "decide"],
  ["¿Prefieres el formulario largo o el corto?", 2, "decide"],
  ["Falta que me pases la clave del panel desde los ajustes.", 2, "your_step"],
  ["Pendiente: firmar el contrato.", 2, "your_step"],
  ["Revisa el borrador antes del jueves.", 3, "due_tomorrow", "2026-12-24"],
  ["Queda pendiente que revises el PR.", 2, "your_step"],
  // --- Spanish, must stay quiet ---
  ["He terminado y todos los tests pasan.", 0, "none"],
  ["Si te falla, dímelo y lo miro.", 0, "none"],
  ["Si tienes cualquier duda, dímelo.", 0, "none"],
  ["Avísame si tienes alguna pregunta.", 0, "none"],
  ["Está listo para revisar.", 0, "none"],
  ["Ya no necesito tu aprobación: se quitó el paso.", 0, "none"],
  ["El modelo decide el orden de las llamadas.", 0, "none"],
  ["El botón ahora dice «Confirma tu correo».", 0, "none"],
  ["La web muestra “¿Quieres reservar?” arriba.", 0, "none"],
  ["¿Por qué iba lento? Cargaba 24 fotos.\n\nLo he arreglado.\n\nLo he medido.\n\nAhora tarda un segundo.", 0, "none"],
  ["No hace falta que hagas nada.", 0, "none"],
  ["La reunión es mañana y la agenda ya está enviada.", 0, "none"],
  ["Por la mañana el cron revisa la cola.", 0, "none"],
  ["He dejado el informe en la carpeta, listo para hoy.", 0, "none"],
  ["Cuando terminen los tests lo subo a staging.", 0, "none"],
  ["Si prefieres otro color, dímelo.", 0, "none"],
  ["El equipo de Google decide la fecha de la revisión.", 0, "none"],
];

test("table is large enough and balanced", () => {
  assert.ok(TABLE.length >= 60);
  assert.ok(TABLE.filter((r) => r[1] === 0).length >= TABLE.length / 3);
});

test("phrase table", () => {
  const wrong = [];
  for (const [text, level, code, due = null] of TABLE) {
    const u = read(text);
    if (u.level !== level || u.code !== code || u.due !== due) wrong.push(`${JSON.stringify(text)} -> ${u.level} ${u.code} ${u.due}, expected ${level} ${code} ${due}`);
  }
  assert.deepEqual(wrong, []);
});

test("state comes before text", () => {
  const ask = "Please confirm.";
  const cases = [
    [{ state: "waiting_permission" }, 3, "permission"],
    [{ state: "waiting_input" }, 3, "input"],
    [{ state: "error", stateReason: "quota" }, 2, "cut_quota"],
    [{ state: "error", stateReason: "connection" }, 2, "cut_connection"],
    [{ state: "error", stateReason: "interrupted" }, 2, "cut"],
    [{ state: "error" }, 2, "cut"],
    [{ state: "done", queued: true }, 2, "queued_unsent"],
    [{ state: "working" }, null, "working"],
    [{ state: "unknown" }, null, "unknown"],
  ];
  for (const [extra, level, code] of cases) {
    const u = read(ask, extra);
    assert.deepEqual([u.level, u.code, u.due], [level, code, null], JSON.stringify(extra));
  }
});

test("quote is the asking paragraph, clean and short", () => {
  const u = read("Staging is up.\n\n**I need you to confirm** the [merchant name](http://x.test) " + "very ".repeat(100) + "soon.");
  assert.ok(u.quote.startsWith("I need you to confirm the merchant name very"));
  assert.ok(u.quote.length <= 280);
});

test("days are counted from lastActivityAt, not from now", () => {
  const u = readUrgency({ state: "done", lastText: "Please send me the file today.", lastActivityAt: new Date(2026, 11, 1, 23, 30).toISOString() }, NOW);
  assert.deepEqual([u.due, u.code, u.level], ["2026-12-01", "overdue", 3]);
});

test("ambiguous numeric date gets no date in English", () => {
  assert.equal(read("Please confirm the slot before 03/04.").due, null);
  assert.equal(read("Confirma la cita antes del 03/04.").due, "2027-04-03");
});

test("hostile input stays fast", () => {
  const junk = ["a ".repeat(10000), "if ".repeat(7000), "¿".repeat(20000), "`".repeat(20000), "\"".repeat(20000), "[".repeat(20000),
    "need you to ".repeat(1700), "before ".repeat(2900), "\n".repeat(20000), " ".repeat(20000) + "x", "- ".repeat(10000),
    "confirm before " + "1/".repeat(10000), "*".repeat(20000), "a".repeat(20000), "> ".repeat(10000), "(".repeat(20000), "no ".repeat(6600)];
  for (const text of junk) {
    let best = Infinity; // a busy machine can slow one run down, not all three
    for (let run = 0; run < 3 && best >= 100; run++) {
      const t = performance.now();
      read(text);
      best = Math.min(best, performance.now() - t);
    }
    assert.ok(best < 100, `${JSON.stringify(text.slice(0, 20))}: ${Math.round(best)} ms`);
  }
});

test("demo sessions", () => {
  const now = new Date().setHours(12, 0, 0, 0); // after midnight, what it wrote an hour ago is from yesterday
  const got = Object.fromEntries(demoSessions(now).map((s) => [s.nativeId, readUrgency(s, now)]));
  const short = (id) => [got[id].level, got[id].code];
  assert.deepEqual(short("checkout"), [3, "due_today"]);
  assert.deepEqual(short("slow-page"), [3, "permission"]);
  assert.equal(got.limits.level, 2);
  assert.deepEqual(short("node26"), [2, "cut_quota"]);
  assert.deepEqual(short("talk"), [2, "due_on"]);
  assert.equal(got.tags.level, 1);
  assert.equal(got.importer.level, 0);
});

test("clean takes the Markdown away and leaves what it says", () => {
  for (const [text, expected] of [
    ["Should I use `C#` or `C++`?", "Should I use C# or C++?"], ["Use C# here", "Use C# here"], ["Delete *.log files", "Delete *.log files"],
    ["Copy src/**/*.js", "Copy src/**/*.js"], ["Only if x > 5", "Only if x > 5"], ["## A **bold** and *soft* title", "A bold and soft title"],
    ["> quoted", "quoted"], ["See [the page](https://x.test)", "See the page"], ["**Which one?**", "Which one?"],
  ]) assert.equal(clean(text), expected);
});

test("a year is the one written, and «setiembre» is a month", () => {
  assert.equal(read("Please confirm before 2025-12-24.").due, "2025-12-24");
  assert.equal(read("Please confirm before December 24, 1999.").due, "1999-12-24");
  assert.equal(read("Please confirm before 24/12/26.").due, "2026-12-24");
  assert.equal(read("Confirma antes del 15 de setiembre de 2027.").due, "2027-09-15");
});

test("a today that only says which thing gives way to the day asked for, and in doubt it stays today", () => {
  const friday = "2026-12-25", today = "2026-12-23";
  for (const [text, due] of [
    ["Can you send me the logs from today by Friday?", friday],
    ["¿Puedes revisar lo que cambié hoy antes del viernes?", friday],
    ["Please review what I changed today before Friday.", friday],
    ["¿Puedes mirar los cambios que hice hoy antes del viernes?", friday],
    ["Can you check the files we added today by tomorrow?", "2026-12-24"],
    ["¿Puedes revisarlo hoy, antes del viernes?", today],
    ["Can you review it today, before Friday's demo?", today],
    ["Can you send me the logs from today?", today],
    ["¿Puedes revisar lo que cambié hoy?", today],
    ["Necesito que revises lo que falte hoy, antes del viernes.", today],
    ["Please send the report that I need finished today, before Friday.", today],
  ]) assert.equal(read(text).due, due, text);
});
