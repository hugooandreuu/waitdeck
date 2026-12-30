// Attached only to the invented map. Keep the exercise outside the periodically
// redrawn tree. Nothing from a conversation, a pasted draft or a catalog is read.
globalThis.WaitdeckPractice.mount = (host, sets, site) => {
  "use strict";
  const { begin, suggestion } = globalThis.WaitdeckPractice;
  const { latest, known } = globalThis.WAITDECK_LANGS;
  const use = latest(), dialog = document.createElement("dialog");
  const tools = { t3: "T3 Code", claude: "Claude Code", codex: "Codex" };
  let trial, trigger, locale, t, w, guide;
  function node(tag, cls, ...children) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    e.append(...children);
    return e;
  }
  function button(text, cls, fn) {
    const b = node("button", cls, text);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }
  const visible = () => {
    if (!dialog.open || document.hidden) trial?.pause();
    else trial?.resume();
  };
  function close() {
    trial.pause();
    dialog.close();
    bar();
    trigger.focus();
  }
  function bar() {
    const label = !trial ? w.start : trial.results() ? w.results : w.resume;
    trigger = button(label, "pr-primary", () => {
      trial ??= begin(sets);
      dialog.showModal();
      visible();
      draw();
    });
    const children = [node("div", "", node("h2", "", w.title), node("p", "", w.intro)), trigger];
    if (!site || self !== top) {
      const back = node("a", "", t.site.round);
      back.href = (site ? "index.html" : "./") + "#inbox";
      children.push(back);
    }
    host.replaceChildren(...children);
  }
  function evidence(scene) {
    const rows = node("ul", "pr-files");
    scene.files.forEach((file, i) => {
      const item = node("li", "", node("span", "", tools[scene.tools[i]]), node("code", "", file));
      rows.append(item);
    });
    if (scene.lines) rows.append(node("li", "pr-lines", w.lines + " · " + scene.lines));
    else if (scene.facts?.review) rows.append(node("li", "pr-lines", guide.reviewFlag + " " + scene.facts.review));
    return rows;
  }
  function advice(scene) {
    const { expected: action } = scene, { model } = suggestion(scene);
    const info = node("div", "pr-advice");
    if (scene.facts.collisions.length) info.append(node("span", "pr-flag", guide.collision));
    info.append(node("strong", "", w.actions[action]), node("p", "", w.why[action]));
    if (model) info.append(node("p", "pr-model", w.why.keep + " · " + model));
    const p = WaitdeckGuide.profile(scene.facts, action, guide);
    if (p) {
      const details = node("details", "", node("summary", "", w.models), p);
      info.append(details);
    }
    return info;
  }
  function task(scene) {
    const count = sets[trial.pass].length;
    const step = (trial.pass ? w.guided : w.base) + " · " + (trial.index + 1) + " / " + count;
    const part = node("section", "pr-task", node("p", "pr-phase", step + " · " + scene.project),
      node("h2", "", w.cases[scene.code]), evidence(scene));
    if (trial.pass) {
      const checklist = () => node("p", "pr-check", w.checklist);
      if (trial.hint) part.append(checklist());
      else {
        const hint = button(w.hint, "pr-hint", () => {
          if (!trial.reveal()) return;
          const panel = checklist();
          panel.tabIndex = -1;
          hint.replaceWith(panel);
          panel.focus();
        });
        part.append(hint);
      }
    }
    const group = node("fieldset", "", node("legend", "", w.decide));
    const choices = node("div", "pr-choices");
    const submit = button(w.confirm, "pr-primary", () => { if (trial.commit()) draw(); });
    submit.disabled = !trial.choice;
    for (const key of trial.order) {
      const radio = node("input");
      radio.type = "radio";
      radio.name = "decision";
      radio.value = key;
      radio.checked = key === trial.choice;
      radio.addEventListener("change", () => {
        if (trial.pick(key)) submit.disabled = false;
      });
      choices.append(node("label", "", radio, w.actions[key]));
    }
    group.append(choices);
    part.append(group, node("div", "pr-bottom", submit));
    return part;
  }
  function feedback({ scene, choice, correct }) {
    return node("section", "pr-feedback",
      node("p", "pr-phase", scene.project),
      node("h2", "", correct ? w.right : w.wrong),
      node("p", "pr-scenario", w.cases[scene.code]),
      node("p", "pr-choice", w.choice + " · " + w.actions[choice]),
      advice(scene), node("div", "pr-bottom", button(t.round.next, "pr-primary", () => {
        if (trial.advance()) draw();
      })));
  }
  function summary(scores) {
    function header(text, scope) {
      const th = node("th", "", text);
      th.scope = scope;
      return th;
    }
    const row = (label, values) => node("tr", "", header(label, "row"), ...values.map(value => node("td", "", value)));
    const duration = new Intl.NumberFormat(locale, { style: "unit", unit: "second", maximumFractionDigits: 1 });
    const table = node("table", "", node("thead", "", node("tr", "", node("td"), header(w.base, "col"), header(w.guided, "col"))),
      node("tbody", "", row(w.correct, scores.map(s => s.correct + " / " + s.answers.length)),
        row(w.steps, scores.map(s => s.steps)), row(w.time, scores.map(s => duration.format(s.activeMs / 1000))),
        row(w.hints, scores.map(s => s.hints))));
    const part = node("section", "pr-results", node("h2", "", w.results), table,
      node("p", "pr-note", w.measure), node("p", "pr-note", w.caution));
    let firstMiss = true;
    scores.forEach(({ answers }, i) => {
      part.append(node("h3", "", i ? w.guided : w.base));
      for (const { scene, correct, choice } of answers) {
        const label = node("span", correct ? "pr-right" : "pr-wrong", correct ? "✓" : "×");
        label.setAttribute("aria-hidden", "true");
        const detail = node("details", "", node("summary", "", label, w.cases[scene.code]),
          node("p", "pr-choice", w.choice + " · " + w.actions[choice]), evidence(scene), advice(scene));
        detail.firstChild.setAttribute("aria-label", (correct ? w.right : w.wrong) + " · " + w.cases[scene.code]);
        if (!correct && firstMiss) { detail.open = true; firstMiss = false; }
        part.append(detail);
      }
    });
    part.append(node("div", "pr-bottom", button(w.again, "pr-primary", () => {
      trial = begin(sets);
      draw();
    })));
    return part;
  }
  function draw() {
    const scene = trial.task, scores = trial.results();
    const part = trial.feedback ? feedback(trial.feedback) : scene ? task(scene) : scores ? summary(scores) :
      node("section", "pr-half", node("h2", "", w.half), button(w.continue, "pr-primary", () => {
        if (trial.next()) draw();
      }));
    const heading = part.querySelector("h2");
    heading.tabIndex = -1;
    heading.id = "pr-heading";
    dialog.replaceChildren(node("div", "pr-top", node("span", "", t.demo), button(w.back, "pr-back", close)), part);
    dialog.scrollTop = 0;
    heading.focus({ preventScroll: true });
    visible();
  }
  dialog.className = "pr-dialog";
  dialog.setAttribute("aria-labelledby", "pr-heading");
  dialog.addEventListener("cancel", e => { e.preventDefault(); close(); });
  document.body.append(dialog);
  document.addEventListener("visibilitychange", visible);
  addEventListener("pagehide", () => trial?.pause());
  addEventListener("pageshow", visible);
  const localize = () => use(known(document.documentElement.lang) ?? "en", value => {
    if (locale === value) return;
    locale = value;
    t = globalThis.WAITDECK_I18N[locale];
    w = t.practice;
    guide = globalThis.WaitdeckGuideWords[locale];
    bar();
    if (dialog.open) draw();
  });
  localize();
  new MutationObserver(localize).observe(document.documentElement, { attributeFilter: ["lang"] });
};
