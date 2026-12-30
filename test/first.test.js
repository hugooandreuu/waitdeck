// The same page as --demo. No send, storage, timer or mock provider to fake a reply.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, settle, storage } from "./helpers/page.js";
import { buildState } from "../src/state.js";
import { demoSessions, demoWorkspace } from "../src/demo.js";
const now = Date.now();
const demo = { ...buildState({ sessions: demoSessions(now), version: "0", adapters: [], demo: true, repliesEnabled: false, now }), firstSteps: true, practice: true };
const press = (p, value) => { p.wait(600); assert.ok(p.press("lesson", value), value); };

test("the fictional map opens only the chosen question and never carries an action into a real inbox", async () => {
  const hash = "#question=claude%3Alimits";
  const session = storage();
  session.setItem("waitdeck.token", "k");
  for (const page of [openPage({ demo, hash }), openPage({ server: () => ({ json: demo }), hash, session })]) {
    await settle();
    assert.match(page.find(".q h2").textContent, /Which algorithm/);
    assert.match(page.find(".q .who2").textContent, /Rate limits per customer/);
    page.press("leave");
    assert.ok(page.find(".board"));
    assert.deepEqual(page.sent(), []);
  }
  for (const bad of ["#question=t3%3Agone", "#question=codex%3Azoom", "#question=claude%3Alimits&send=Yes", "#question=%ZZ"]) {
    const p = openPage({ demo, hash: bad });
    assert.ok(p.find(".lesson"));
    assert.deepEqual(p.sent(), []);
  }
  const real = { ...demo, demo: false, repliesEnabled: true, run: "invented" };
  const p = openPage({ hash, session, server: () => ({ json: real }) });
  await settle();
  assert.ok(p.find(".board"));
  assert.equal(p.find(".round"), null);
  assert.deepEqual(p.sent(), []);
});

test("a first task works in each client, opens a helper thread and lets the person approve the correction", () => {
  for (const agent of ["t3", "claude", "codex"]) {
    const p = openPage({ demo });
    p.elsewhere("es");
    press(p, agent);
    assert.match(p.text(), /¿Añado la hora de cierre/);
    assert.match(p.find(".proof").textContent, /Sala 3/);
    assert.doesNotMatch(p.find(".proof").textContent, /12:00/);
    assert.ok(!p.act("lesson", "fix"));
    press(p, "yes");
    assert.match(p.find(".proof").textContent, /12:00/);
    assert.ok(!p.press("lesson", "review", 2) || !p.find(".lesson-draft"));
    press(p, "review");
    assert.match(p.find(".lesson-draft").value, /ayudante/);
    p.type(".lesson-draft", "  ");
    assert.equal(p.press("lesson", "request"), false);
    const text = "<b>Compara las salas</b>";
    p.type(".lesson-draft", text);
    press(p, "request");
    assert.match(p.text(), /Sala 2/);
    assert.ok(p.text().includes(text));
    assert.match(p.find(".proof").textContent, /Sala 3/);
    press(p, "parent");
    press(p, "child");
    press(p, "parent");
    press(p, "fix");
    assert.match(p.find(".proof").textContent, /Sala 2/);
    assert.ok(!p.act("lesson", "fix"));
    press(p, "all");
    assert.ok(!p.find(".lesson"));
    assert.ok(p.find(".map-latest"));
    assert.ok(p.press("layout", "questions"));
    assert.ok(p.act("round"));
    press(p, "start");
    assert.match(p.find(".proof").textContent, /Sala 2/);
    press(p, "reset");
    assert.match(p.find(".proof").textContent, /Sala 3/);
    assert.ok(!p.text().includes(text));
    assert.deepEqual(p.calls, []);
    assert.equal(p.session.getItem("waitdeck.drafts"), null);
  }
});

test("declining the end time, going back and deciding personally is a complete second path", () => {
  const p = openPage({ demo });
  press(p, "no");
  press(p, "review");
  const own = "My draft";
  p.type(".lesson-draft", own);
  press(p, "back");
  press(p, "review");
  assert.equal(p.find(".lesson-draft").value, own);
  press(p, "back");
  press(p, "self");
  assert.ok(!p.act("lesson", "child"));
  press(p, "room3");
  assert.match(p.find(".proof").textContent, /Room 3/);
  assert.match(p.text(), /Room 2/);
  press(p, "room2");
  assert.match(p.find(".proof").textContent, /Room 2/);
  assert.doesNotMatch(p.find(".proof").textContent, /12:00/);
  press(p, "help");
  assert.match(p.text(), /--t3-only/);
  assert.doesNotMatch(p.text(), /--resume/);
  assert.deepEqual(p.calls, []);
});
test("the first exercise survives a refresh of the CLI demo, never appears with real data or a live link", async () => {
  for (const real of [false, true]) {
    const p = openPage({ server: () => ({ json: { ...demo, demo: !real } }) });
    await settle();
    assert.equal(!!p.find(".lesson"), !real);
    if (!real) {
      press(p, "yes");
      press(p, "review");
      p.type(".lesson-draft", "stay here");
      await p.poll();
      assert.equal(p.find(".lesson-draft").value, "stay here");
      assert.ok(p.calls.every(([path]) => path === "api/state"));
    }
    assert.equal(p.sent().length, 0);
  }
});

test("one choice opens the demo team, flags a superseded report and keeps the map scoped to that folder",async()=>{
  const workspace={...buildState({sessions:demoWorkspace(now),version:"0",adapters:[],demo:true,repliesEnabled:false,now}),firstSteps:true};
  for (const p of [openPage({demo:workspace}),openPage({server:()=>({json:workspace})})]) {
    await settle();
    press(p,"team");
    assert.equal(p.find(".card").dataset.id,"t3:checkout");
    assert.match(p.find(".chat-team").textContent,/different version/);
    assert.ok(p.act("traceMember"));
    assert.equal(p.act("chatDetails").getAttribute("aria-expanded"),"true");
    assert.ok(!p.find(".guide")&&!p.find(".worker-page"));
    p.press("mapBack");
    assert.equal(p.find(".trace-detail").isConnected,true);
    assert.equal(p.doc.body.querySelectorAll(".map-thread").length,1);
    assert.ok(p.calls.every(([path])=>path==="api/state"));
  }
  const real=openPage({server:()=>({json:{...workspace,demo:false,repliesEnabled:true}})});
  await settle();
  assert.ok(!real.act("lesson","team")&&!real.find(".chat-pane"));
  assert.deepEqual(real.sent(),[]);
});
