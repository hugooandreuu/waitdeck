// Read-only navigation over the same snapshots as the inbox. The map can open
// a root or prepare an editable brief. It has no transport or storage of its own.
globalThis.WaitdeckExplorer = (() => {
  const layouts = new Set(["map", "questions", "agents"]);
  const blocked = c => c.state === "waiting_permission" || c.state === "waiting_input";
  const issue = c => blocked(c) || c.linkedPending || c.state === "error";
  const rank = c => blocked(c) ? 0 : c.state === "error" ? 1 : c.state === "working" ? 2 : 3;
  const order = (a, b) => rank(a) - rank(b);
  const recent = x => Date.parse(x.r.since ?? x.s.since ?? x.s.lastActivityAt) || 0;
  const newest = (a, b) => recent(b) - recent(a);
  const numberOf = list => list.reduce((n, x) => n + x.s.asks.length, 0);
  const path = (s, title = false) => [s.nav?.project ?? s.project, s.nav?.folder, title && s.title].filter(Boolean).join(" / ");
  const statusCount = list => list.filter(x => x.b === "waiting").length;
  const helpers = s => s.children.length + (s.activeHelpers || 0);
  const countKids = list => list.reduce((n, x) => n + helpers(x.s), 0);
  const leadKey = (run, delivery) => JSON.stringify([run, delivery]);
  const leads = s => [s, ...s.children.filter(c => !c.parentId && !c.indirect && !s.trace.reviews.some(r => r.id === c.id))];
  // Only these readers can observe a child and its report in the same project.
  const reviewable = s => ["t3", "codex"].includes(s.harness) && !!s.trace?.version && !s.coach?.collisions.length;
  function prunePlan({leads:proposals, criteria}, data) {
    const lost = new Set(proposals.keys()), notes = new Set(criteria.keys());
    for (const s of data.sessions) {
      if (s.trace?.task) notes.delete(leadKey(data.run, s.trace.task));
      if (!s.trace?.deliveries.length) continue;
      const team = new Set(leads(s).map(c => c.id));
      for (const delivery of s.trace.deliveries) {
        const key = leadKey(data.run, delivery);
        if (team.has(proposals.get(key))) lost.delete(key);
      }
    }
    for (const key of lost) proposals.delete(key);
    for (const key of notes) criteria.delete(key);
  }
  const modelLabel = id => id?.replace(/^claude-(\w+)-(\d+)-(\d+)$/, "$1 $2.$3")
    .replace(/^gpt-([\d.]+)-(\w+)$/, "$2 $1").replace(/^\w/, m => m.toUpperCase());

  // The server compares paths before any view filters. Labels alone cannot
  // associate a local CLI session with a T3 project.
  function projects(list, T) {
    const groups = new Map();
    for (const x of list) {
      const s = x.s, key = s.nav?.key || "local:" + s.project;
      if (!groups.has(key)) groups.set(key, { key, name: s.project || T.noProject, items: [], folders: new Map() });
      const project = groups.get(key), folder = s.nav?.folderKey || "";
      if (!project.folders.has(folder)) project.folders.set(folder, { key: folder, name: s.nav?.folder || (folder ? T.unknown : T.explorer.loose), items: [] });
      project.folders.get(folder).items.push(x);
      project.items.push(x);
    }
    for (const project of groups.values()) project.folders = sorted(project.folders);
    return sorted(groups);
  }

  const names = new Intl.Collator(undefined, {numeric:true});
  function sorted(groups) {
    const list = [...groups.values()].sort((a, b) => names.compare(a.name, b.name) || a.key.localeCompare(b.key));
    const seen = new Map();
    for (const group of list) {
      const n = (seen.get(group.name) ?? 0) + 1;
      seen.set(group.name, n);
      if (n > 1) group.name += " · " + n;
      group.waiting = statusCount(group.items);
      group.order = group.waiting ? 0 : group.items.some(x => x.b === "working") ? 1 : 2;
    }
    return list.sort((a,b) => a.order - b.order);
  }

  // A vanished folder means no matches, never a broader queue.
  function scope(groups, M) {
    const project = groups.find(g => g.key === M.project);
    const folder = M.scope === "folder" && project?.folders.find(g => g.key === M.folder);
    return {
      label: [project?.name, folder?.name].filter(Boolean).join(" / "),
      items: (M.scope === "folder" ? folder : project)?.items ?? [],
    };
  }

  // This screen has no reply form. Preparing it, reviewing it and starting
  // a thread are distinct actions. It never writes to the clipboard.
  function workerPage({job, T, h, button, fold, valid, issue, linked, canUse, native}) {
    const w = T.worker, s = job.from, result = job.result;
    const confirming = !!job.confirmation, busy = !!job.busy;
    const close = button("workerClose", {class:"worker-back",disabled:job.busy === "start"},
      "← ", result || !s ? T.explorer.back : w.cancel);
    const heading = label => h("h1",{id:"workerTitle",tabindex:"-1",k:"heading"},label);
    const name = x => h("div.worker-source",null,h("strong",{dir:"auto"},x.title),
      h("span",{dir:"auto"},[x.path,x.branch,x.model,x.ambiguous && x.id].filter(Boolean).join(" · ")));
    const pane = (...parts) => h("main.worker-pane",{k:"worker", "aria-labelledby":"workerTitle"},
      h("div.worker-bar",null,close,h("span",null,job.demo ? T.firstTask.badge : "T3 Code")), parts);
    if (!s) {
      const words = fold(job.query).split(/\s+/).filter(Boolean);
      const choices = !words.length ? job.options : job.options.filter(x => {
        const label = fold([x.title,x.path,x.branch,x.model,x.ambiguous && x.id].filter(Boolean).join(" "));
        return words.every(w => label.includes(w));
      });
      return pane(heading(w.pick),
        job.options.length>6 && h("input.worker-filter",{type:"search","data-act":"workerFilter",
          placeholder:T.search,"aria-label":T.search,value:job.query ?? "",autocomplete:"off",spellcheck:"false"}),
        !choices.length ? h("p", {role:"status"},job.options.length ? T.noMatch : w.empty) : h("div.worker-picker",null,
          choices.map(x => button("workerPick",{k:x.id,"data-id":x.id,disabled:!canUse(x)},name(x),
            h("span",{"aria-hidden":"true"},"→")))));
    }
    const scope = h("div.worker-location",null,name(s),s.root && h("div.worker-root",null,w.root," · ",h("code",{dir:"ltr"},s.root)));
    const outcome = result==="done" && Date.now()-job.confirmation.shown > 15000 ? "check" : result;
    if (outcome) return pane(heading(linked ? w.linked : w[outcome]),scope,
      outcome !== "stale" && job.confirmation.tag && h("code.worker-tag",null,job.confirmation.tag),linked,
      h("div.worker-actions",null,button("workerClose",{class:"send"},T.explorer.agents)));
    const stale = !valid || job.stale;
    const warning = stale ? w.stale : issue;
    return pane(heading(confirming ? w.next : w.new),scope,
      !job.demo && s.different && h("p.worker-alert",null,w.different),
      !job.demo && !job.nativeOnly && h("p.worker-about",null,w.about),
      confirming ? [
        h("pre.worker-preview", {dir:"auto"},job.text),
        !job.demo && h("p.worker-risk",null,w.risk," ",h("code",{dir:"ltr"},job.confirmation.tag))
      ] : [
        !job.ref && h("div.map-options.worker-roles",{role:"group","aria-label":w.task},
          ["custom","review","compare"].map(k=>button("workerRole",{"data-v":k,k,"aria-pressed":String(job.role===k),disabled:busy},
            k==="custom" ? w.custom : T.explorer[k]))),
        h("label.worker-task",null,w.task,h("textarea",{"data-act":"workerText",id:"workerText",rows:"6",dir:"auto",
          k:"worker-area",readonly:busy,value:job.text,autocomplete:"off",spellcheck:"false","aria-describedby":"workerHint"})),
        h("div.worker-hint",null,h("p",{id:"workerHint"},w.context),
          s.include && !job.included && button("workerInclude",{disabled:busy || stale},w.include),
          s.result && !job.withResult && button("workerResult",{disabled:busy || stale},w.result))
      ],
      warning && h("p.worker-alert",{role:"status"},warning),
      h("div.worker-actions",null,
        confirming && button("workerEdit",{disabled:busy},w.back),
        !confirming && native && button("workerNative",{disabled:busy || stale || !job.text.trim() || !!issue ||
          w.lead.length+2+job.text.length > 20000},w.native),
        !job.nativeOnly && button(confirming ? "workerStart" : "workerPrepare",{class:"send",k:confirming?"start":"prepare",
          disabled:busy || stale || !!issue || !job.text.trim()},
          busy ? T.sending : !confirming ? w.next : job.demo ? w.try : w.start)));
  }

  function draw(v, ctx) {
    const {S, T, h, button, appName, mode, languages, pending, turnNotice, nextPrompt, reason, ago,
      attention, canPrepare, requestReceipt, helperStatus, unnamedHelpers, roundLabel, uncertain, briefText, limit, fold} = ctx;
    const L = T.explorer, M = S.map, list = v.near;
    const newWorker = (attrs = {}) => ctx.workerMode && button("workerNew",{class:"map-action worker-new",...attrs},
      h("span",{"aria-hidden":"true"},"+ "),T.worker.new);
    const questions = pending(v).sort(newest);
    const current = questions[0], queue = new Map(questions.map(x => [x.s.id, x.s]));
    const count = numberOf(questions), agents = countKids(list), priority = attention(v);
    const words = fold(S.q).split(/\s+/).filter(Boolean);
    const target = s => ({ "data-id": s.id, "data-rev": s.rev, "data-run": S.data.run });
    const arrow = () => h("span.map-arrow", { "aria-hidden": "true" }, "→");
    const tab = (key, name, n) => button("layout", { k: key, "data-v": key, "aria-pressed": String(S.layout === key) },
      name, n != null && h("span", null, n));

    const head = h("header.top.map-top", { k: "map-top" },
      h("h1", null, T.appTitle, " ", mode()),
      h("nav.map-nav", { "aria-label": T.inbox.view },
        tab("map", L.map), tab("questions", L.questions, count), tab("agents", L.agents, agents), tab("list", T.inbox.threads)),
      h("div.map-tools", null,
        h("input", { type: "search", id: "q", "data-act": "search", placeholder: T.search, "aria-label": T.search,
          "aria-keyshortcuts": "/", autocomplete: "off", spellcheck: "false", value: S.q }), languages()),
      (S.q || S.agent || S.project || M.scope) && h("div.scope", {k: "scope"},
        h("span", {role:"status"}, [v.label || S.project, S.agent && appName(S.agent), T.destinations(list.length)].filter(Boolean).join(" · ")),
        button("clear", null, T.clearFilters)));

    function latest({s}) {
      return button("mapOpen", {k: s.id, class: "map-latest", ...target(s)},
        h("span.map-prompt", null, h("span.map-overline", null, h("b", null, L.latest), T.waitingSince(ago(s.since))),
          h("strong", null, nextPrompt(s).prompt),
          h("span.map-path", null, [path(s, true), appName(s.harness), s.model].filter(Boolean).join(" · "))),
        h("span.map-cta", null, L.open, arrow()));
    }

    function notice() {
      if (!priority) return null;
      const {s, kind, label, peers} = priority;
      const worker = kind === "block" && s.children.find(c => blocked(c) && c.id === s.urgency.childId)
        || (kind === "block" && s.children.find(blocked));
      return button("priority", { k: "priority:" + s.id, class: "map-notice", ...target(s), "data-v": kind },
        h("b", null, label), h("span", null, [path(s, true), worker?.title, ...(peers ?? [])].filter(Boolean).join(" · ")), arrow());
    }

    function row({s, r, b, answered}, { full = false, brief = false, folderName } = {}) {
      const q = queue.get(s.id), n = q?.asks.length, item = full && !brief && q && nextPrompt(q).prompt;
      const excerpt = !full && q && current?.s.id !== s.id && nextPrompt(q).prompt;
      const match = full && words.length && s.children.find(c => {
        const who = fold([c.title, c.model].join(" "));
        return words.some(w => who.includes(w));
      });
      const request = r.code === "helper_permission" ? T.reason.permission : reason(r, s);
      const word = answered ? T.round.how[answered] : turnNotice(s) || (r.blocked ? request :
        b === "working" ? T.working : b === "waiting" ? (n ? T.round.asks(n) : reason(r, s)) :
        b === "unknown" ? T.unknown : b === "closed" ? T.closedTitle : T.finished);
      const meta = [folderName, full && path(s, !!item), appName(s.harness), s.model, full && helpers(s) > 0 && T.subagents(helpers(s)),
        S.drafts.get(s.id)?.trim() && T.draft].filter(Boolean);
      return button(brief ? "mapPrepare" : "mapOpen", { k: s.id, class: "map-thread", ...target(s), "data-state": b,
        "data-v": brief ? M.role : null, disabled: brief && (!briefText().trim() || briefText().length > limit) },
        h("span.map-title", null,
          excerpt ? [
            h("span.map-subject", null, h("b", null, s.title), h("span", null, meta.join(" · "))),
            h("span.map-excerpt", {dir:"auto"}, excerpt),
          ] : [h("b", null, item || s.title), h("span", null, meta.join(" · "))],
          !!match && h("span.map-match", null, "↳ ", match.title, " · ", helperStatus(match))),
        h("span.map-state", null, h("b", null, word), ago(s.since || s.lastActivityAt)), arrow());
    }

    function trail(s, inChat = false) {
      const t = s.trace;
      if (!t) return null;
      const W = L.trace, label = code => WaitdeckGuide.traceLabel(S.lang, code);
      const data = { ...target(s), "data-v": t.stamp, "data-team":inChat ? "chat" : null };
      const expanded = inChat || M.trace === s.id;
      const seen = new Set(), repeated = new Set();
      for (const c of s.children) {
        if (seen.has(c.title)) repeated.add(c.title);
        seen.add(c.title);
      }
      const team = new Map(s.children.map((c,i) => [c.id, {child:c, name:repeated.has(c.title) ? c.title + " · " + (i+1) : c.title}]));
      const who = id => id === s.id ? L.main : team.get(id)?.name || T.unknown;
      const member = (id, model) => {
        const c = team.get(id)?.child, name = [who(id), modelLabel(model)].filter(Boolean).join(" · ");
        return c && (c.chatKey || c.turns || c.linked)
          ? button("traceMember", {...data, class:"trace-member", "data-step":id, "aria-label":L.open + " · " + name},
            h("bdi", null, name), h("span", {"aria-hidden":"true"}, " ↗"))
          : h("span", {dir:"auto"}, name);
      };
      // One thread may have edited with several models. Count its work once
      // and reserve per-turn model names for the expanded evidence.
      const editors = new Set(t.writers.map(w => w.id));
      const models = new Set(t.writers.filter(w => w.id === s.id).map(w => w.model));
      const names = [...editors].map(id => id === s.id && models.size === 1 ? modelLabel([...models][0]) || L.main : who(id));
      const status = label(t.status);
      const action = expanded ? W.hide : W.show;
      const summary = !inChat && button("mapTrace", { ...data, class:"trace-summary", "aria-expanded":String(expanded),
        "aria-label":[action, s.title, ...names, status].join(" · ") },
        h("span.trace-summary-text", null, names.length > 0 && [
          h("span", {dir:"auto"}, names.length === 1 ? names[0] : W.implementation + " · " + names.length),
          h("span", {"aria-hidden":"true"}, "→")],
          h("b", null, status)),
        h("span.trace-link", null, action, h("i", {"aria-hidden":"true"})));
      if (!expanded) return summary;

      const task = s.turns.find(turn => turn.asked?.trim())?.asked || s.title;
      const question = queue.get(s.id);
      const decision = !inChat && question && current?.s.id !== s.id && nextPrompt(question).prompt;
      const version = v => h("code", {title:v, "aria-label":W.version + " " + v}, v.slice(0,8));
      const line = item => h("div.trace-turn", null,
        member(item.id,item.model),
        item.turn && h("small", {title:item.turn}, item.number > 0 ? W.turn + " " + item.number : T.unknown,
          item.at && " · " + ago(item.at)));
      const section = (name, children, cls) => h("div.trace-step", null,
        h("dt", null, name), h("dd", { class:cls }, children));
      const planner = M.plan === s.id, roles = planner && leads(s);
      const ready = ctx.canTrace(s), brief = reviewable(s);
      const noteKey = leadKey(S.data.run, t.task), note = M.criteria.get(noteKey);
      const responsibilities = t.task && [
        !planner && note && h("p.trace-note", null, h("b", null, W.criterion), " · ", h("span",{dir:"auto"},note)),
        !planner && t.deliveries.map((key,i) => {
          const proposed = M.leads.get(leadKey(S.data.run, key));
          return proposed && h("p.trace-lead", {k:key}, h("b", null, W.lead), " · ",
            h("span", {dir:"auto"}, s.tasks[i].text), " → ", member(proposed));
        }),
        button("tracePlan", { ...data, class:"trace-plan-toggle", "aria-expanded":String(planner) },
          planner ? "− " : "+ ", t.deliveries.length > 1 ? W.plan : W.criterion),
        planner && h("div.trace-plan", { k:"leads" }, h("p", null, W.private),
          h("label.trace-criterion", null, W.criterion, h("textarea", { ...data, k:noteKey, rows:"2", maxlength:"500",
            "data-act":"traceCriterion", autocomplete:"off", spellcheck:"false", dir:"auto", value:note ?? "" })),
          t.deliveries.map((key,i) => {
            const value = M.leads.get(leadKey(S.data.run, key));
            return h("label", {k:key}, h("span", {dir:"auto"}, s.tasks[i].text),
              h("select", { ...data, "data-act":"traceLead", "data-step":key,
                "aria-label":W.lead + " · " + s.tasks[i].text, value:roles.some(c => c.id === value) ? value : "" },
              h("option", {value:""}, W.unassigned), roles.map(c => h("option", {value:c.id}, who(c.id)))));
          }))];
      return [summary, h("section.trace-detail", {k:"evidence", "aria-label":W.show + " · " + s.title},
        h("dl", null,
          section(W.coordinator, [h("div", {dir:"auto"}, task.length > 240 ? task.slice(0,240) + "…" : task),
            decision && h("p", null, h("b", null, L.pending), " · ", h("span",{dir:"auto"}, decision)), responsibilities]),
          section(W.implementation, [
            t.writers.length ? t.writers.map(line) : W.none,
            t.version && h("div.trace-version", null, W.version, " ", version(t.version))
          ], "trace-edits"),
          section(W.review, [
            t.reviews.length ? t.reviews.map(r => h("div.trace-result", null, line(r),
              h("div", null, r.version !== t.version && label("previous") + " · ", version(r.version), " · ", label(r.result)))) : W.missing,
            t.status === "previous" && h("p.trace-outdated", null, W.outdated),
            h("p", null, WaitdeckGuide.words(S.lang).independence[0], " ", W.source)
          ])),
        !ready && h("p.trace-hold", null, turnNotice(s) || W.blocked),
        h("div.trace-action", null,
          button("traceBrief", { ...data, class:"guide-trigger", disabled:!ready, "aria-expanded":String(ctx.traceGuide === s.id),
            "aria-controls":"trace-guide-" + s.id }, brief ? W.prepare : W.ask),
          h("div.guide-slot", { k:"guide-slot", id:"trace-guide-" + s.id })))];
    }

    function leaf(x, folderName) {
      const s = x.s, n = helpers(s), expanded = n > 0 && M.helpers === s.id;
      return h("div.map-node", {k:s.id},
        h("div.map-node-head", null, row(x, {folderName}), n > 0 && button("mapHelpers", {
          ...target(s), "aria-label":[s.title, T.subagents(n)].join(" · "), "aria-expanded":String(expanded),
        }, h("span.chevron", {"aria-hidden":"true"}), T.subagents(n))),
        ctx.workerReceipt(s),trail(s), expanded && workersOf(s));
    }

    function branch(groups, selected, title, action, whole) {
      const short = groups.length > 8 && !M.expanded.has(action);
      const shown = short ? groups.slice(0, 8) : groups;
      if (selected && !shown.includes(selected)) shown[shown.length - 1] = selected;
      // The project-wide option is not a folder. An empty key already means loose threads.
      const all = whole && button("mapWhole", {k:"whole", "data-id":whole.key, "aria-pressed":String(!selected)},
        h("span", null, L.wholeProject), h("span.map-total", null, T.destinations(whole.items.length)));
      return h("section.map-branch", {k: action, "aria-label": title}, h("h2", null, title, h("span", null, groups.length)),
        h("div.map-tree", null, all, shown.map(g => {
          const n = g.waiting;
          return button(action, {k: g.key || "loose", "data-id":whole?.key, "data-v": g.key, "aria-pressed": String(g === selected)},
            h("span", null, g.name), h("span.map-total", null,
              n > 0 ? h("span.pending", {title:T.projectCount(n, 0)}, n, "/", g.items.length, " ", L.pending.toLocaleLowerCase(S.lang))
                : T.destinations(g.items.length)));
        }), groups.length > 8 && button("mapExpand", {class:"map-more", "data-v":action, "aria-expanded":String(!short)},
          short ? L.more + " · " + (groups.length - shown.length) : T.lessAdvice)),
        h("select", {k: "pick", "data-act": action, "data-id":whole?.key, "aria-label": title, value: selected?.key ?? "*"},
          whole && h("option", {value:"*"}, L.allFolders),
          groups.map(g => h("option", {value: g.key}, g.name))));
    }

    function tree() {
      const groups = v.groups || projects(list, T);
      // First visit follows the latest question. Polling should never jerk a
      // person back to another folder while they are reading this one.
      const pick = (groups, key) => groups.find(g => g.key === key)
        ?? groups.find(g => g.items.some(x => x.s.id === current?.s.id))
        ?? groups.find(g => g.items.includes(list[0])) ?? groups[0];
      const project = pick(groups, M.project);
      const whole = M.scope === "project" && project.folders.length > 1;
      const folder = whole ? null : pick(project.folders, M.project === project.key ? M.folder : null);
      M.project = project.key; M.folder = folder?.key ?? null;
      const nested = project.folders.length > 1 || !!folder?.key;
      const items = (folder ?? project).items;
      const labels = whole && new Map(project.folders.map(g => [g.key, g.name]));
      const thread = x => leaf(x, labels && labels.get(x.s.nav?.folderKey || ""));
      const history = [], active = [];
      for (const x of items) {
        const past = ["done", "answered", "closed"].includes(x.b) && !uncertain(x.s) && !S.drafts.get(x.s.id)?.trim();
        (past ? history : active).push(x);
      }
      active.sort((a, b) => Number(!!b.r.blocked) - Number(!!a.r.blocked) || newest(a, b));
      history.sort(newest);
      // A small explicit selection fits in one view. Keep the archive collapsible.
      const expanded = !active.length || (M.history ?? (!!M.scope && items.length <= 6));
      const shown = !active.length && !M.history ? history.slice(0, M.limit) : history;
      return h("div.map-branches", {class: nested ? "nested" : "", k: "tree"},
        h("div.map-links", {k: "map-links", "aria-hidden": "true"}),
        branch(groups, project, L.projects, "mapProject"),
        nested && branch(project.folders, folder, L.folders, "mapFolder", project.folders.length > 1 && project),
        h("section.map-leaves", {k: "leaves"},
          h("div.map-caption", null, h("h2", null, T.inbox.threads, h("span", null, items.length)),
            folder && items.length < list.length && button("mapSlice", {"data-id":project.key, "data-v":folder.key}, L.only),
            items.some(x=>ctx.canLaunch(x.s)) && newWorker({"data-id":project.key,"data-v":folder?.key ?? "*"})),
          h("div.map-tree", null, active.slice(0, M.limit).map(thread),
            active.length > M.limit && button("mapMore", { class: "map-more" }, L.more, " · ", active.length - M.limit)),
          history.length > 0 && active.length > 0 && button("mapFinished", {class:"map-more", "data-v":expanded ? "fold" : "expand", "aria-expanded":String(expanded)},
            expanded ? "− " : "+ ", T.finishedTitle, " · ", history.length),
          expanded && h("div.map-tree", {k: "past"}, shown.map(thread),
            shown.length < history.length && button("mapMore", { class: "map-more" }, L.more, " · ", history.length - shown.length))));
    }

    function workersOf(s) {
      const children = new Map(), ids = new Set(s.children.map(c => c.id));
      for (const c of [...s.children].sort(order)) {
        const parent = ids.has(c.parentId) ? c.parentId : s.id;
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(c);
      }
      // Never use a child's ID as a reply destination.
      const kids = (id, depth = 1) => children.has(id) && h("ul.agent-kids", { class: depth > 3 ? "deep" : "" },
        children.get(id).map(c => h("li", { k: c.id },
          h("div.agent-worker", {class: issue(c) ? "blocked" : c.state === "working" ? "busy" : ""},
            c.linked ? button("workerOpen", {"data-id":c.id,"data-v":s.id,"data-run":S.data.run},T.worker.linked," · ",c.title," →")
              : c.chatKey || c.turns ? button("chatChild", {...target(s), "data-v":c.id}, c.title || T.unknown, " →")
              : h("b", null, c.title || T.unknown),
            h("span", null, helperStatus(c), c.progress && " · " + T.steps(c.progress.done, c.progress.total))),
          kids(c.id, depth + 1))));
      return [s.activeHelpers > 0 && unnamedHelpers(s), kids(s.id)];
    }

    function family({s}) {
      return h("section.agent-family", { k: s.id },
        button("mapOpen", { ...target(s), class: "agent-parent" },
          h("span", null, h("span.map-path", null, [L.main, path(s)].filter(Boolean).join(" · ")), h("b", null, s.title)),
          h("span", null, L.open, " ", arrow())),
        trail(s), workersOf(s));
    }

    function workers() {
      const receipts = list.filter(x => S.requests.has(x.s.id));
      const uncertainStarts = list.filter(x => x.s.launch?.receipt?.status === "check");
      const families = list.filter(x => helpers(x.s));
      const signals = list.filter(x => !helpers(x.s) && x.s.counts.subagents > 0);
      const first = [], busy = [], past = [];
      for (const x of families) {
        const kids = x.s.children;
        if (kids.some(issue) || kids.some(c => c.state === "unknown")) first.push(x);
        else if (x.s.activeHelpers || kids.some(c => c.state === "working")) busy.push(x);
        else past.push(x);
      }
      const available = M.prepare && list.filter(x => canPrepare(x.s)).sort(newest);
      const sample = M.prepare && briefText();
      return h("div.agents", { k: "agents" },
        h("div.map-heading", null, h("h2", null, L.agents, h("span", null, agents)),
          h("div.worker-buttons",null,button("mapBrief", {class:ctx.workerMode ? "worker-parent" : "map-action",
            "aria-expanded":String(M.prepare)}, M.prepare ? L.back : ctx.workerMode && !S.data.demo ? T.worker.native : L.prepare),newWorker())),
        h("p.map-guide", null, ctx.workerMode && !S.data.demo ? T.worker.routes : L.about),
        !ctx.workerMode && list.some(x=>x.s.harness==="t3") && h("p.map-guide",null,T.worker.enable),
        uncertainStarts.map(({s})=>ctx.workerReceipt(s,true)),
        M.prepare && h("section.agent-picker", {k: "brief"},
          h("div.map-options", {role:"group", "aria-label": L.prepare}, ["review","compare"].map(role =>
            button("mapRole", {k: role, "data-v": role, "aria-pressed":String(M.role === role)}, L[role]))),
          h("div.agent-sample", {k:"sample:" + M.role + ":" + S.lang},
            !available.length && h("p.map-guide", null, L.noneReady, " ", L.practice),
            h("textarea", {"aria-label":L[M.role], "data-act":"mapSample", "data-v": M.role, rows:"4",
              autocomplete:"off", value: sample}),
            button("mapCopy", { "data-v":M.role, disabled:!sample.trim() }, T.site.copy),
            h("span", {role:"status"}, sample.length > limit ? T.tooLong : M.copied === true ? T.site.copied : M.copied === false ? T.site.byHand : "")),
          available.length > 0 && [
            h("p.map-guide", null, L.choose), available.slice(0, M.briefs).map(x => row(x, {full:true, brief:true})),
            available.length > M.briefs && button("mapMoreBriefs", {class:"map-more"}, L.more, " · ", available.length - M.briefs),
          ]),
        receipts.map(({s}) => requestReceipt(s, true)),
        !receipts.length && !uncertainStarts.length && !agents && !signals.length && h("p.map-empty", null, L.empty),
        [[first, L.pause], [busy, T.working], [past, T.finishedTitle]].map(([group, label]) => group.length ?
          h("section.agent-group", {k:label}, h("h3", null, label), group.map(family)) : null),
        signals.length > 0 && h("section.agent-activity", {k:"signals"},
          h("h3", null, L.events), h("p.map-guide", null, L.unnamed),
          signals.map(({s}) => button("mapOpen", {k:s.id, ...target(s)}, path(s, true), arrow()))));
    }

    function page() {
      if (M.focus) {
        const x = list.find(x => x.s.id === M.focus && S.open.has(M.focus));
        if (x) return ctx.chat(x, list, trail);
        return h("main.map-focus", {k: "focus:" + M.focus},
          h("div.map-return", null, button("mapBack", null, "← ", L.back)),
          h("p.map-empty", {role:"status"}, T.noMatch));
      }
      if (!list.length && !(S.layout === "agents" && M.prepare)) return h("div.map-empty", {role: "status"},
        h("p", null, T.noMatch),
        S.q.trim() && (S.agent || S.project || M.scope) && button("mapSearchAll", {class:"map-more"}, L.searchAll));
      if (S.layout === "agents") return workers();
      if (S.layout === "questions") return h("main.map-inbox", { k: "qs" },
        h("div.map-heading", null, h("h2", null, L.questions, h("span", null, count)),
          count > 0 && button("round", {class:"map-action"}, roundLabel(count))),
        notice(), !count && h("p.map-empty", null, T.calm), questions.map(x => row(x, {full:true})));
      if (S.q.trim()) return h("main.map-inbox", {k:"results"},
        h("h2", null, L.results, h("span", null, list.length)), list.map(x => row(x, {full:true})));
      return h("main", {k: "branch"}, current && latest(current), notice(), tree());
    }
    return { head, body: h("div.board.explorer", { k: "map" }, page()) };
  }

  // Match the standalone map's curved links, but only draw the visible path.
  // All controls and relationships are still usable without SVG.
  function connect(root) {
    const host = root.querySelector(".map-links");
    if (!host || !document.createElementNS) return;
    const bounds = host.getBoundingClientRect();
    if (!bounds.width) { host.replaceChildren(); return; }
    const sections = [...root.querySelectorAll(".map-branches > section")];
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const center = r => (r.top + r.bottom) / 2 - bounds.top;
    for (let i = 1; i < sections.length; i++) {
      const source = sections[i - 1].querySelector('[aria-pressed="true"]');
      if (!source) continue;
      const a = source.getBoundingClientRect(), left = a.right - bounds.left, y = center(a);
      for (const node of sections[i].querySelectorAll(".map-tree > button[data-act=mapFolder], [data-act=mapWhole], .map-thread")) {
        const b = node.getBoundingClientRect(), right = b.left - bounds.left, end = center(b);
        const x = (left + right) / 2;
        const path = document.createElementNS(ns, "path");
        path.setAttribute("class", node.getAttribute("aria-pressed") === "true" ? "selected" : node.dataset.state ?? "");
        path.setAttribute("d", "M" + left + " " + y + " C" + x + " " + y + " " + x + " " + end + " " + right + " " + end);
        svg.append(path);
      }
    }
    host.replaceChildren(svg);
  }

  return { draw, workerPage, scope, projects, connect, path, leads, leadKey, prunePlan, reviewable, has: layout => layouts.has(layout) };
})();
