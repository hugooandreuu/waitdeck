// The inbox owns destinations, drafts, receipts and sends. This reader owns
// one visible page, in memory. It never uses a title as a conversation ID.
globalThis.WaitdeckChat = function ({S, root, h, button, morph, render, when, format, appName, reason,
  helperStatus, target, toApp, details, compose, activity}) {
  let child = null, panel = "", current = null, showing = false, selected = null;

  function forget() {
    current?.controller?.abort();
    current?.observer?.disconnect();
    current = null;
  }

  function choose(id = null) {
    forget();
    selected = null;
    child = id;
    panel = "";
  }

  // Other adapters and the static demo already have recent pairs. Show those
  // as such, with no background fetch or invented intermediate assistant steps.
  function recent(s, task) {
    const messages = [], turns = s.turns ?? [];
    for (const [i,t] of turns.entries()) {
      if (t.asked) messages.push({id:"q"+i, role:task ? "task" : "user", text:t.asked, at:t.startedAt});
      const full = i === turns.length-1 && t.answer && s.lastText?.startsWith(t.answer.slice(0,200)) &&
        s.lastText.length > t.answer.length;
      const text = full ? s.lastText : t.answer;
      if (text) messages.push({id:"a"+i, role:"assistant", text, at:t.endedAt});
    }
    if (!turns.length && s.lastText) messages.push({id:"last",role:"assistant",text:s.lastText,at:s.since});
    return {messages};
  }

  function pageFor(s, subject) {
    const key = !S.data.demo && subject?.chatKey || null;
    const identity = JSON.stringify([S.data.run,s.id,s.chatKey,child,key,!!subject]);
    if (identity !== current?.identity) {
      forget();
      current = {identity,key,history:[],first:true,subject,rev:s.rev,follow:true};
    }
    const p = current;
    // A restart or moving a thread between projects can recycle its public ID.
    // Never switch to a different source (or to summary pairs) under the user.
    selected ??= identity;
    if (identity !== selected || !subject) {
      p.failed = true;
      p.key = null;
    }
    else if (!key && p.seen !== S.data) {
      p.data = recent(subject, !!child);
      p.seen = S.data;
    }
    p.subject = subject;
    p.rev = s.rev;
    return p;
  }

  // A state poll is the only clock. Typing, reading the archive and changing
  // language don't trigger reads. A late response never reopens a prior page.
  async function load(p) {
    const controller = p.controller = new AbortController();
    const rev = p.rev;
    p.seen = S.data;
    const headers = {Authorization:"Bearer "+S.token, "X-Waitdeck-Chat":p.key};
    if (p.history.length) headers["X-Waitdeck-Before"] = p.history.at(-1);
    if (p.etag && p.data) headers["If-None-Match"] = p.etag;
    try {
      const stop = controller.signal;
      const signal = AbortSignal.any ? AbortSignal.any([stop, AbortSignal.timeout(15_000)]) : stop;
      const res = await fetch("api/chat",{headers,signal,cache:"no-store"});
      if (current !== p || controller !== p.controller) return;
      if (res.status !== 304 || !p.data) {
        if (!res.ok) throw Error();
        const data = await res.json();
        if (current !== p || controller !== p.controller) return;
        if (data.key !== p.key || !Array.isArray(data.messages)) throw Error();
        if (p.data && !p.follow && !p.history.length) p.unread = true;
        p.data = data;
        p.etag = res.headers.get("ETag");
      }
      p.loaded = rev;
    } catch {
      if (current !== p || controller !== p.controller) return;
      p.failed = true;
      p.data = null;
    }
    p.controller = null;
    if (!p.failed && p.rev !== rev) p.seen = null;
    render();
  }

  function canAct() {
    return !child && !!current && !current.history.length && !!current.data && !current.failed && !current.unread &&
      (!current.key || current.loaded === current.rev);
  }

  // A poll of the summary and a read of the history are distinct snapshots.
  // Never attach a yes/no or the round to a different or incomplete turn.
  function matchesLast() {
    if (!canAct()) return false;
    const {key,subject,data} = current;
    if (!key) return true;
    const last = data.messages.at(-1);
    return last?.role === "assistant" && !last.cut && !last.queued && last.text === subject.lastText &&
      (!subject.chatLast || subject.chatLast === last.id);
  }

  // Only warn about the last visible message from this user. Matching text
  // in another tab is not a receipt and must never discard someone's draft.
  function repeats(id,text) {
    if (!current?.key || child || !current.data || current.subject.id !== id || current.history.length) return false;
    const mine = current.data.messages.findLast(m => m.role === "user");
    return mine && !mine.cut && mine.text.trim() === text.trim();
  }

  function move(direction) {
    const p = current;
    if (!p?.key) return;
    if (direction === "older" && p.data?.before) p.history.push(p.data.before);
    else if (direction === "newer" && p.history.length) p.history.pop();
    else if (direction === "latest") p.history = [];
    else if (direction !== "retry") return;
    p.controller?.abort();
    p.first = true;
    p.follow = !p.history.length;
    p.unread = false;
    p.failed = false;
    p.controller = p.etag = p.data = p.seen = null;
    render();
    root.querySelector(".chat-scroll")?.focus({preventScroll:true});
  }

  function messages(p, T) {
    const L = T.chat, s = p.subject;
    const items = p.data.messages.map(m => {
      const author = m.role === "user" ? L.you : m.role === "task" ? L.task :
        m.model || (!p.key && s.model) || T.agent;
      return h("article.chat-msg", {k:m.id,"data-role":m.role},
        h("div.chat-by", null, h("bdi",null,author), m.at && h("time",{datetime:m.at},when(m.at)),
          m.queued && h("span", null, T.round.how.queued)),
        m.role === "assistant" ? h("div.answer",{dir:"auto"},format(m.text))
          : h("div.chat-user",{dir:"auto"},m.text),
        m.cut && h("small", null, L.cut));
    });
    return h("div.chat-content", null,
      p.data.before && button("chatOlder", {class:"chat-page"}, "↑ ", L.older),
      items.length ? items : h("p.chat-info", null, L.empty),
      p.history.length && button("chatNewer", {class:"chat-page"}, "↓ ", L.newer) || null);
  }

  function nearEnd(el) {
    return !(el.scrollHeight - el.scrollTop - el.clientHeight > 64);
  }
  function jump() {
    const el = root.querySelector(".chat-scroll");
    if (el && current) {
      current.unread = false;
      current.follow = true;
      render();
      el.focus({preventScroll:true});
      el.scrollTop = el.scrollHeight;
    }
  }

  function watchScroll(p, el) {
    if (el._tracking?.page === p) return;
    if (el._tracking) el.removeEventListener?.("scroll",el._tracking.listen);
    p.observer?.disconnect();
    const listen = () => {
      if (p !== current || !el.clientHeight || p.history.length) return;
      const follow = nearEnd(el);
      if (follow === p.follow) return;
      p.follow = follow;
      if (follow) p.unread = false;
      render();
    };
    el._tracking = {page:p, listen};
    el.addEventListener("scroll", listen, {passive:true});
    // The soft keyboard, a taller composer and rotating a phone all change
    // the available height independently of the polling clock.
    if (typeof ResizeObserver === "function") {
      p.observer = new ResizeObserver(() => {
        if (p === current && p.follow && !p.history.length && el.clientHeight) el.scrollTop = el.scrollHeight;
      });
      p.observer.observe(el);
    }
  }

  function anchor(host,el) {
    if (!host.firstChild || !el.clientHeight) return;
    const y = el.getBoundingClientRect().top;
    return [...host.querySelectorAll(".chat-msg")].filter(m=>m.getBoundingClientRect().bottom > y)
      .map(m => [m,m.getBoundingClientRect().top]);
  }

  function sync(T) {
    if (!showing) return forget();
    const p = current, el = root.querySelector(".chat-scroll"), host = el?.querySelector(".chat-body");
    if (p?.key && !p.failed && !p.controller && (!p.history.length || !p.data) && p.seen !== S.data) load(p);
    if (!el || !host || !p?.data) return;
    watchScroll(p,el);
    // Keep selections, scroll and the reply box stable on unrelated renders.
    if (host._page === p.data && host._lang === T) return;
    const saved = !p.first && !p.follow && anchor(host,el);
    const fresh = messages(p,T);
    if (host.firstChild) morph(host.firstChild,fresh);
    else host.replaceChildren(fresh);
    if (p.follow) el.scrollTop = el.scrollHeight;
    else if (p.first) el.scrollTop = 0;
    else if (saved) {
      const seen = saved.find(([m])=>m.isConnected);
      if (seen) el.scrollTop += seen[0].getBoundingClientRect().top - seen[1];
    }
    p.first = false;
    host._page = p.data;
    host._lang = T;
  }

  function peers(s,list) {
    return list.filter(({s:t}) => t.id === s.id ||
      (s.nav?.key ? t.nav?.key === s.nav.key : !t.nav?.key && s.project && t.project === s.project));
  }

  function rail(x,list,T) {
    const s = x.s;
    const state = item => item.b === "working" ? T.working : item.b === "waiting" ? reason(item.r,item.s)
      : item.b === "done" ? T.finished : T.unknown;
    const row = (item) => {
      const t = item.s, selected = t.id === s.id;
      return button("chatSwitch", {class:"chat-peer "+item.b,k:t.id,...target(t),
        "aria-current":selected && !child ? "page" : null, title:t.title},
        h("bdi",null,t.title),h("small",null,[t.nav?.folder,t.model || appName(t.harness),state(item)].filter(Boolean).join(" · ")));
    };
    return h("nav.chat-rail", {"aria-label":T.inbox.threads,k:"rail"},
      h("h3",null,T.inbox.threads),row(x),
      s.children.map(c => {
        const name = [h("bdi",null,c.title || T.unknown),h("small",null,helperStatus(c))];
        const attrs = {k:c.id,class:"chat-peer chat-kid "+c.state,title:c.title,"aria-current":c.id === child ? "page" : null};
        if (c.linked) return button("workerOpen", {...attrs,"data-id":c.id,"data-v":s.id,"data-run":S.data.run},name);
        if (c.chatKey || c.turns) return button("chatChild",{...attrs,...target(s),"data-v":c.id},name);
        return h("div",attrs,name);
      }),
      peers(s,list).filter(item=>item.s.id!==s.id).map(row));
  }

  function view(x,list,T) {
    showing = true;
    const {s} = x, L = T.chat;
    const subject = child ? s.children.find(c => c.id === child && !c.linked && (c.chatKey || c.turns)) : s;
    const p = pageFor(s,subject), past = p.history.length > 0;
    const label = subject?.title || T.unknown;
    const subtitle = [WaitdeckExplorer.path(s), child && s.title, child ? T.readOnly : appName(s.harness),
      subject?.model, !p.key && subject && !S.data.demo && L.recent].filter(Boolean).join(" · ");
    const note = child ? subject && helperStatus(subject) : activity(x);
    return h("main.map-focus.chat-shell",{k:"chat:"+p.identity,class:panel && "chat-show-"+panel},
      h("article.card.open.chat-pane", {"data-id":subject?.id ?? child,"aria-label":label},
        h("header.chat-head", null,
          button(child ? "chatParent" : "mapBack",{class:"chat-back","aria-label":child ? L.parent : T.explorer.back,
            title:child ? L.parent : T.explorer.back},"←"),
          h("div.chat-name",null,h("h2",{"data-card":"1",tabindex:"-1",title:label,dir:"auto"},label),
            h("p",{title:subtitle},subtitle)),
          button("chatThreads",{class:"chat-threads","aria-expanded":String(panel==="threads")},T.inbox.threads),
          !child && toApp(s,"chat-link"),
          !child && button("chatDetails",{"aria-expanded":String(panel==="details")},L.details)),
        h("div.detail.chat-layout",null,
          rail(x,list,T),
          !child && h("div.chat-details",null,toApp(s,"chat-mobile-link"),details(x)),
          h("div.chat-main",null,
            h("div.chat-scroll",{k:"scroll",tabindex:"0",role:"region","aria-label":L.title},
              p.data ? h("div.chat-body",{k:"chat-body"}) :
                h("p.chat-info",{role:"status"},p.failed ? L.lost : L.loading,
                  p.failed && p.key && button("chatRetry",null,L.retry))),
            !past && h("div.chat-jump-slot",{"aria-live":"polite"},button("chatJump",{k:"jump",class:"chat-jump",hidden:p.follow || !p.data},"↓ ",p.unread ? L.fresh : L.latest)),
            !past && note && h("div.chat-state",{role:"status",class:subject?.state==="working" ? "busy" : ""},note),
            past ? h("footer.chat-past",null,L.past,button("chatLatest",null,L.latest," ↓")) :
              child ? h("footer.chat-past",null,L.child,button("chatParent",null,"← ",L.parent)) :
              p.data && compose(x)))));
  }

  return {choose, canAct, matchesLast, repeats, canAnswer: () => matchesLast() && current.follow,
    view, sync, move, jump, peers, begin(){showing = false;},
    get child(){return child;}, get panel(){return panel;},
    toggle(name) {panel = panel === name ? "" : name; render();}};
};
