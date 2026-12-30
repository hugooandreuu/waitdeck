// This component has no send capability. Its host can accept text into an editor.
(() => {
  "use strict";
  const { assess, draft, sources, checked, plan } = globalThis.WaitdeckCoach;
  const { bundle, newest, evidence } = globalThis.WaitdeckCatalog;
  const privateCopy = globalThis.document?.documentElement?.dataset?.snapshot != null;
  let catalog = bundle;
  // Page memory only. Never carry an edit into another question or a new revision.
  const edits = new Map();
  const words = lang => globalThis.WaitdeckGuideWords[lang] ?? globalThis.WaitdeckGuideWords.en;
  const traceLabel = (lang, status) => words(lang).trace[["unknown","pending","previous","ok","changes","mixed"].indexOf(status)] ?? words(lang).trace[0];
  function element(tag, text, cls) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function button(text, fn) {
    const b = element("button", text);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }
  function link(name, href) {
    if (privateCopy) return element("span", name);
    return Object.assign(element("a", name), { href, target: "_blank", rel: "noopener noreferrer", referrerPolicy: "no-referrer" });
  }
  function profile(facts, mode, w) {
    const example = plan(facts, mode);
    if (!example) return null;
    const role = w.roles[["solo", "isolate", "parallel", "review"].indexOf(mode)];
    const body = element("div", "", "guide-plan");
    body.append(element("b", role));
    if (example.independence === "unverified") {
      const [notice, check, identify, observed] = w.independence;
      if (example.authorFamily) body.append(element("p", observed + " · " + example.authorFamily));
      body.append(element("p", notice + " " + (example.examples.length ? check : identify)));
      if (!example.examples.length) return body;
    }
    body.append(element("p", (example.examples.length ? w.examples : w.keep) + " · " + example.effort));
    for (const m of example.examples) {
      const line = element("div");
      line.append(link(m.name, m.url), element("span", m.input + " / " + m.output));
      if (m.effortUrl) line.append(link(example.effort, m.effortUrl));
      body.append(line);
    }
    if (example.examples.length) body.append(element("small", w.rates + " · " + checked));
    body.append(element("p", w.trade));
    return body;
  }
  function catalogTools(w, refresh) {
    const box = element("details"), version = element("summary"), input = element("input"), status = element("span");
    const show = () => { version.textContent = w.catalog + " · " + catalog.version; };
    show();
    input.type = "file";
    input.accept = ".json,application/json";
    input.hidden = true;
    status.setAttribute("role", "status");
    input.addEventListener("change", async () => {
      const file = input.files[0];
      if (!file) return;
      input.value = "";
      try {
        if (file.size > 256 * 1024) throw Error();
        const next = newest(JSON.parse(await file.text()));
        if (next.version <= catalog.version) throw Error();
        catalog = next;
        status.textContent = w.local;
        show();
        refresh();
      } catch { status.textContent = w.invalid; }
    });
    box.append(version, input, button(w.load, () => input.click()), button(w.save, () => {
      const link = element("a");
      link.download = "evidence-catalog.json";
      link.href = URL.createObjectURL(new Blob([JSON.stringify(catalog, null, 2)], { type: "application/json" }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }), status);
    return box;
  }
  function mount(host, initial, { lang, close, use, useLabel, open, mute, reply, resize = () => {} }) {
    const w = words(lang), section = element("section", "", "guide");
    const title = element("h2", reply ? w.draft : initial.title), top = element("div", "", "guide-top");
    title.tabIndex = -1;
    top.append(title, button(w.close, close));
    const facts = element("p", "", "guide-facts"), flags = element("div"), stale = element("p", "", "guide-warning");
    stale.setAttribute("role", "alert");
    const id = JSON.stringify([initial.coach.harness, initial.id, initial.rev, initial.question, initial.coach.permission, initial.coach.input]);
    const saved = edits.get(id);
    const settings = saved?.settings ?? { size: "unknown", split: "unknown", risk: "unknown" };
    const fields = element("div", "", "guide-fields"), result = element("div", "", "guide-result");
    result.setAttribute("aria-live", "polite");
    let current = initial, dirty = saved?.text != null, previous = saved?.mode, invalid = false;
    const context = f => JSON.stringify([!!f.blocked, f.writers, [...f.collisions].sort()]);
    for (const [key, values] of Object.entries({ size: ["small", "large"], split: ["separate", "shared", "explore"], risk: ["routine", "critical"] })) {
      const [name, ...labels] = w[key], label = element("label", name), select = element("select");
      select.name = key;
      for (const [i, value] of ["unknown", ...values].entries()) {
        const option = element("option", i ? labels[i - 1] : w.unknown);
        option.value = value;
        select.append(option);
      }
      select.value = settings[key];
      select.addEventListener("change", () => {
        settings[key] = select.value;
        if (!dirty) edits.set(id, { settings });
        refresh();
      });
      label.append(select);
      fields.append(label);
    }
    const editor = element("textarea"), status = element("p"), changed = element("p");
    if (privateCopy) editor.setAttribute("autocomplete", "off");
    if (dirty) editor.value = saved.text;
    editor.rows = reply ? 3 : 7;
    editor.maxLength = 20000;
    editor.setAttribute("aria-label", w.draft);
    const incomplete = () => reply?.valid && !reply.valid(editor.value);
    status.setAttribute("role", "status");
    const reset = button(w.reset, () => {
      if (!globalThis.confirm(w.replace)) return;
      edits.set(id, { settings });
      dirty = false;
      refresh();
    });
    editor.addEventListener("input", () => {
      dirty = true;
      edits.set(id, { text: editor.value, settings, mode: previous, context: context(current.coach) });
      if (!invalid) {
        copy.disabled = transfer.disabled = !!incomplete();
        changed.textContent = "";
      }
      reset.hidden = false;
      status.textContent = "";
    });
    const copy = button(w.copy, async () => {
      if (invalid || copy.disabled || incomplete()) return;
      try { await navigator.clipboard.writeText(editor.value); status.textContent = w.copied; }
      catch { editor.focus(); editor.select(); status.textContent = w.manual; }
    });
    const actions = element("div", "", "guide-actions");
    const transfer = button(useLabel || w.use, () => { if (!invalid && !transfer.disabled && editor.value.trim() && use(editor.value)) edits.delete(id); });
    if (use) actions.append(transfer);
    actions.append(copy);
    if (open) actions.append(button(initial.command ? w.command : w.open, () => { if (!invalid) open(); }));
    const refs = element("p", w.sources + " · ", "guide-links");
    function showSources(mode) {
      refs.replaceChildren(w.sources + " · ");
      for (const s of [sources[0], sources[mode === "isolate" ? 2 : 1]]) refs.append(link(...s));
    }
    const why = element("details"), limits = element("p"), proofLine = element("p", "", "guide-proof");
    why.append(element("summary", w.proof), facts, proofLine, limits, element("p", w.missing), refs);
    const hint = element("p", w.separate);
    const info = [fields, hint, result, why];
    const controls = [editor, changed, actions, reset, status], tools = privateCopy ? [] : [catalogTools(w, refresh)];
    const note = element("p"), label = element("strong", w.draft);
    changed.setAttribute("role", "status");
    section.append(top, stale);
    if (initial.quote) section.append(element("p", initial.quote, "guide-quote"));
    section.append(flags);
    if (reply) {
      const more = element("details");
      more.append(element("summary", reply.adjust), ...info, ...tools);
      section.append(note, ...controls, more);
    } else section.append(...info, label, ...controls, ...tools);
    section.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); close(); }
      event.stopPropagation();
    });
    section.addEventListener("click", event => event.stopPropagation());
    host.replaceChildren(section);
    function refresh() {
      const f = current.coach, mode = reply?.review && !f.collisions.length && !f.blocked && !f.input && !f.permission
        ? "review" : assess(f, settings);
      const [name, reason, step, exception] = w[mode];
      if (!refs.children.length || mode !== previous) showSources(mode);
      facts.textContent = [w.seen, ({ t3: "T3 Code", claude: "Claude Code", codex: "Codex" })[f.harness], f.modelId, f.effort, current.stateLabel, current.age,
        current.agents && w.agents + " " + current.agents, f.compacted && w.compact + " " + f.compacted,
        f.review && w.reviewFlag + " " + f.review].filter(Boolean).join(" · ");
      const restore = document.activeElement?.parentNode === flags;
      flags.replaceChildren();
      const visible = f.collisions.filter(key => !current.muted?.includes(key));
      if (f.collisions.length) flags.append(element("p", [w.collision, ...(current.peers ?? [])].join(" · "), "guide-warning"));
      if (visible.length && mute) flags.append(button(w.mute, () => mute(visible, true)));
      if (current.muted?.length && mute) flags.append(button(w.undo, () => mute(current.muted, false)));
      if (restore) (flags.querySelector("button") ?? title).focus({ preventScroll: true });
      const wait = f.permission ? w.permit : f.input ? w.input : "";
      fields.hidden = hint.hidden = !!(f.collisions.length || f.blocked || wait);
      const e = evidence(catalog, f);
      const proof = e ? [w.local, f.modelId, f.effort, e.date, "n=" + e.sampleSize, w.tokens + " " + e.outputTokens,
        w.quota + " " + (e.quotaImpact ?? w.unmeasured)].join(" · ") : w.pending;
      proofLine.textContent = proof;
      limits.textContent = w.caveat + " · " + exception;
      result.replaceChildren(element("h3", wait || name, "guide-mode"));
      if (!wait) result.append(element("p", reason));
      if (mode === "contract") result.append(element("p", w.alternative, "guide-step"));
      const model = profile(f, mode, w);
      if (model) result.append(model);
      const help = reply?.text && (reply.trace || mode === "clarify") && !wait;
      note.textContent = wait || (help ? reply.hint ?? "" : name);
      if (!dirty) editor.value = wait ? "" : help ? reply.text : draft(mode, w);
      // The writing survives a new conflict. It must be edited or rebuilt before reuse, even after reopening.
      const edit = dirty && edits.get(id), outdated = dirty && edit.context !== context(f);
      copy.disabled = transfer.disabled = !!wait || outdated || !!incomplete();
      label.hidden = editor.hidden = copy.hidden = transfer.hidden = !!wait;
      changed.textContent = dirty && (outdated || edit.mode !== mode) ? w.edited : "";
      reset.hidden = !dirty;
      previous = mode;
      status.textContent = "";
      resize();
    }
    function update(next) {
      if (invalid) return;
      if (!next || next.id !== initial.id || !initial.rev || next.rev !== initial.rev || next.coach.harness !== initial.coach.harness
        || next.coach.permission !== initial.coach.permission || next.coach.input !== initial.coach.input
        || JSON.stringify(next.question) !== JSON.stringify(initial.question)) {
        invalid = true;
        stale.textContent = w.stale;
        for (const b of [...actions.children, ...fields.querySelectorAll("select"), reset]) b.disabled = true;
        resize();
        return;
      }
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        current = next;
        refresh();
      }
    }
    refresh();
    if (!reply?.quiet) title.focus({ preventScroll: true });
    if (!reply && (section.getBoundingClientRect().top > 120 || section.getBoundingClientRect().top < 0)) section.scrollIntoView({ block: "start" });
    return { update, get stale() { return invalid; } };
  }
  globalThis.WaitdeckGuide = { mount, words, profile, traceLabel };
})();
