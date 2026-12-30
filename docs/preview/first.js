// A self-contained exercise for invented data. Its only inputs are render
// helpers and translated words. No session, credentials, adapter or sender.
(() => {
  "use strict";
  const clients = { t3: "T3 Code", claude: "Claude Code", codex: "Codex" };
  const blank = () => ({ phase: "question", end: false, draft: null, asked: false, child: false, wrong: false });
  globalThis.WaitdeckFirst = function ({ h, button, languages }) {
    let source = "t3", state = blank(), help = false;
    const action = (v, text, props = {}) => button("lesson", { k: "step-" + v, "data-v": v, ...props }, text);
    const primary = (v, text, disabled) => action(v, text, { class: "primary", disabled });
    const row = (...kids) => h("div.lesson-actions", null, ...kids);
    const tip = text => h("p.lesson-tip", null, text);
    function choose(v, T) {
      const s = state;
      if (Object.hasOwn(clients, v)) source = v;
      else if (v === "reset") { state = blank(); help = false; }
      else if (v === "help") help = !help;
      else if (s.phase === "question" && (v === "yes" || v === "no")) { s.end = v === "yes"; s.phase = "check"; }
      else if (s.phase === "check" && v === "review") { s.draft ??= T.firstTask.request; s.phase = "draft"; }
      else if (s.phase === "check" && v === "self") s.phase = "inspect";
      else if (["draft", "inspect"].includes(s.phase) && v === "back") { s.phase = "check"; s.wrong = false; }
      else if (s.phase === "draft" && v === "request" && s.draft.trim()) {
        s.asked = s.child = true;
        s.phase = "decide";
      } else if (s.asked && (v === "parent" || v === "child")) s.child = v === "child";
      else if (s.phase === "decide" && !s.child && v === "fix") s.phase = "done";
      else if (s.phase === "inspect" && v === "room3") s.wrong = true;
      else if (s.phase === "inspect" && v === "room2") s.phase = "done";
      else return false;
      return true;
    }
    function edit(value) {
      if (state.phase === "draft") state.draft = value;
    }
    function poster(w) {
      return h("div.proof", { k: "proof" },
        h("div.proof-head", null, h("span", null, w.project), h("span", null, w.day)),
        h("div.proof-lens", { "aria-hidden": "true" }, Array.from({ length: 6 }, () => h("i"))),
        h("div.proof-info", null, h("strong", null, w.poster), h("div", null, w.day, " · ", state.end ? "10:00–12:00" : "10:00"),
          h("div", null, state.phase === "done" ? w.room2 : w.room3)));
    }
    function decision(T) {
      const w = T.firstTask, s = state, client = clients[source];
      const title = text => h("h2", { id: "lesson-focus", tabindex: "-1" }, text);
      if (s.child) return [title(w.report), h("p.lesson-finding", null, w.diff),
        h("div.lesson-quote", null, h("b", null, w.brief), h("p", { dir: "auto" }, s.draft)),
        row(primary("parent", w.next))];
      switch (s.phase) {
        case "question": return [title(w.invite), tip(w.why), row(primary("yes", T.send + " «" + T.round.yes + "»"),
          action("no", T.send + " «" + T.round.no + "»"))];
        case "check": return [title(w.check), tip(w.hint), row(primary("review", T.review.ask), action("self", w.self))];
        case "draft": return [title(w.review), h("label", { for: "practice-text" }, w.note),
          h("textarea.lesson-draft", { id: "practice-text", "data-act": "lessonText", rows: 5, maxlength: "600",
            dir: "auto", autocomplete: "off", value: s.draft }),
          row(primary("request", T.round.sendTo(client), !s.draft.trim()), action("back", T.round.back))];
        case "inspect": return [title(w.manual), row(action("room2", w.room2), action("room3", w.room3), action("back", T.round.back)),
          s.wrong && h("p.lesson-finding", { role: "status" }, w.wrong)];
        case "decide": return [title(w.decide), tip(w.diff), row(primary("fix", w.fix), action("child", w.report))];
        case "done": return [title(w.win), tip(s.asked ? w.together : w.alone),
          row(primary("all", w.all), action("reset", w.reset))];
      }
    }
    function setup(T) {
      const w = T.firstTask;
      const cmd = flags => h("code", null, "node bin/waitdeck.js " + flags + " --port 0");
      return h("section.lesson-setup", { k: "help", id: "lesson-setup" },
        h("h2", { tabindex: "-1" }, w.local, " · ", clients[source]),
        h("p", null, T.entryHints.windows, " ", h("strong", null,
          source === "t3" ? "2 · " + T.startMenu.read + " / 3 · " + T.startMenu.send :
            source === "claude" ? "4 · Claude Code" : "5 · Codex · " + T.entryHints.experimental)),
        h("p", null, w.stop),
        source === "t3" ? [h("p", null, w.read), cmd("--t3-only"), h("p", null, w.grant), cmd("--t3-only --allow-replies")]
          : [h("p", null, source === "claude" ? w.link : w.choose),
            cmd(source === "claude" ? "--claude-live --allow-replies" : "--codex-live ID --allow-replies")]);
    }
    function draw(T, showTeam) {
      const w = T.firstTask, s = state, finished = s.phase === "done";
      return h("main.lesson", { k: "lesson" }, h("h1.sr", null, w.name, " · ", w.title),
        h("header.lesson-bar", null, h("b", null, T.appTitle), h("span", null, w.badge),
          h("div.lesson-routes", null, showTeam && action("team", w.seeTeam), action("all", w.all)), languages()),
        h("div.lesson-frame", null,
          h("nav.lesson-threads", { "aria-label": T.inbox.threads },
            h("div.lesson-project", null, w.project),
            action("parent", [h("span", null, w.title), h("small", null, clients[source], " · ", finished ? T.round.done : T.level2)],
              { disabled: !s.asked, "aria-current": !s.child && "true" }),
            s.asked && action("child", [h("span", null, w.review), h("small", null, w.helper)],
              { "aria-current": s.child && "true" })),
          h("section.lesson-chat", { "aria-label": w.title },
            h("div.lesson-switch", { role: "group", "aria-label": T.agent },
              Object.entries(clients).map(([v, name]) => action(v, name, { "aria-pressed": String(v === source) }))),
            source !== "t3" && h("div.lesson-mode", { k: "mode", role: "status" },
              source === "codex" ? T.entryHints.experimental + " · " + T.codexLive.limits : T.liveChat.limits, " ",
              action("help", w.help, { "aria-expanded": String(help), "aria-controls": "lesson-setup" })),
            h("div.lesson-work", null,
              h("div.lesson-brief", null, h("b", null, w.brief), h("p", null, w.poster, " · ", w.day, " · 10:00–12:00 · ", w.room2)),
              poster(w),
              h("div.lesson-dialog", { k: s.child ? "sub" : s.phase },
                h("p.lesson-speaker", null, s.child ? w.helper : clients[source],
                  !s.child && s.phase === "check" && h("span", null, " · ", s.end ? w.hours : w.startOnly)),
                decision(T)))),
        ),
        h("footer.lesson-foot", null, source === "t3" && action("help", w.help, { "aria-expanded": String(help), "aria-controls": "lesson-setup" }),
          !finished && s.phase !== "question" && action("reset", w.reset), h("a", { href: "map.html" }, T.practice.mapLink)),
        help && setup(T));
    }
    return { choose, edit, draw, get help() { return help; } };
  };
})();
