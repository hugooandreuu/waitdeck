// This component has no send capability. Its host can accept text into an editor.
(() => {
  "use strict";
  const { assess, draft, sources } = globalThis.WaitdeckCoach;
  const { bundle, newest, evidence } = globalThis.WaitdeckCatalog;
  let catalog = bundle;
  // Page memory only. Never carry an edit into another question or a new revision.
  const edits = new Map();
  const words = lang => globalThis.WaitdeckGuideWords[lang] ?? globalThis.WaitdeckGuideWords.en;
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
  function mount(host, initial, { lang, close, use, open, mute, resize = () => {} }) {
    const w = words(lang), section = element("section", "", "guide");
    const title = element("h2", initial.title), top = element("div", "", "guide-top");
    title.tabIndex = -1;
    top.append(title, button(w.close, close));
    const facts = element("p", "", "guide-facts"), flags = element("div"), stale = element("p", "", "guide-warning");
    stale.setAttribute("role", "alert");
    const key = JSON.stringify([initial.coach.harness, initial.id, initial.rev, initial.question, initial.coach.permission]);
    const saved = edits.get(key);
    const settings = saved?.settings ?? { size: "unknown", split: "unknown", risk: "unknown" };
    const fields = element("div", "", "guide-fields"), result = element("div", "", "guide-result");
    result.setAttribute("aria-live", "polite");
    let current = initial, dirty = !!saved, previous = saved?.mode, invalid = false;
    for (const [key, values] of Object.entries({ size: ["small", "large"], split: ["separate", "shared", "explore"], risk: ["routine", "critical"] })) {
      const [name, ...labels] = w[key], label = element("label", name), select = element("select");
      select.name = key;
      for (const [i, value] of ["unknown", ...values].entries()) {
        const option = element("option", i ? labels[i - 1] : w.unknown);
        option.value = value;
        select.append(option);
      }
      select.value = settings[key];
      select.addEventListener("change", () => { settings[key] = select.value; refresh(); });
      label.append(select);
      fields.append(label);
    }
    const editor = element("textarea"), status = element("p"), changed = element("p");
    if (saved) editor.value = saved.text;
    editor.rows = 7;
    editor.maxLength = 20000;
    editor.setAttribute("aria-label", w.draft);
    status.setAttribute("role", "status");
    const reset = button(w.reset, () => {
      if (!globalThis.confirm(w.replace)) return;
      edits.delete(key);
      dirty = false;
      refresh();
    });
    editor.addEventListener("input", () => {
      dirty = true;
      edits.set(key, { text: editor.value, settings, mode: previous });
      reset.hidden = false;
      status.textContent = "";
    });
    const copy = button(w.copy, async () => {
      if (invalid) return;
      try { await navigator.clipboard.writeText(editor.value); status.textContent = w.copied; }
      catch { editor.focus(); editor.select(); status.textContent = w.manual; }
    });
    const actions = element("div", "", "guide-actions");
    if (use) actions.append(button(w.use, () => { if (!invalid && editor.value.trim() && use(editor.value)) edits.delete(key); }));
    actions.append(copy);
    if (open) actions.append(button(initial.command ? w.command : w.open, () => { if (!invalid) open(); }));
    const refs = element("p", w.sources + " · ", "guide-links");
    function showSources(mode) {
      refs.replaceChildren(w.sources + " · ");
      for (const [name, href] of [sources[0], sources[mode === "isolate" ? 2 : 1]]) {
        const link = element("a", name);
        Object.assign(link, { href, target: "_blank", rel: "noopener noreferrer", referrerPolicy: "no-referrer" });
        refs.append(link);
      }
    }
    section.append(top, stale, facts, flags, element("strong", w.yours), fields, result,
      element("p", w.separate), refs, element("strong", w.draft), editor, changed, actions, reset, status, catalogTools(w, refresh));
    section.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); close(); }
      event.stopPropagation();
    });
    section.addEventListener("click", event => event.stopPropagation());
    host.replaceChildren(section);
    function refresh() {
      const f = current.coach, mode = assess(f, settings);
      const [name, reason, step, exception] = w[mode];
      if (mode !== previous) showSources(mode);
      facts.textContent = [w.seen, ({ t3: "T3 Code", claude: "Claude Code", codex: "Codex" })[f.harness], f.modelId, f.effort, current.stateLabel, current.age,
        current.agents && w.agents + " " + current.agents, f.compacted && w.compact + " " + f.compacted,
        f.review && w.reviewFlag + " " + f.review].filter(Boolean).join(" · ");
      flags.replaceChildren();
      if (f.collisions.length && mute) flags.append(button(w.collision + " · " + w.mute, () => mute(f.collisions, true)));
      if (current.muted?.length && mute) flags.append(button(w.undo, () => mute(current.muted, false)));
      const e = evidence(catalog, f);
      const proof = e ? [w.local, e.date, "n=" + e.sampleSize, w.tokens + " " + e.outputTokens,
        w.quota + " " + (e.quotaImpact ?? w.unmeasured)].join(" · ") : w.pending;
      result.replaceChildren(element("h3", name, "guide-mode"), element("p", reason), element("p", step, "guide-step"),
        element("p", proof, "guide-proof"), element("p", w.caveat + " · " + exception), element("p", w.missing));
      if (!dirty) editor.value = draft(mode, w);
      if (dirty && previous !== mode) changed.textContent = w.edited;
      if (!dirty) changed.textContent = "";
      reset.hidden = !dirty;
      previous = mode;
      status.textContent = "";
      resize();
    }
    function update(next) {
      if (invalid) return;
      if (!next || next.id !== initial.id || !initial.rev || next.rev !== initial.rev || next.coach.harness !== initial.coach.harness
        || next.coach.permission !== initial.coach.permission || JSON.stringify(next.question) !== JSON.stringify(initial.question)) {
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
    title.focus({ preventScroll: true });
    if (section.getBoundingClientRect().top > 120 || section.getBoundingClientRect().top < 0) section.scrollIntoView({ block: "start" });
    return { update };
  }
  globalThis.WaitdeckGuide = { mount, words };
})();
