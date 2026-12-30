// The inbox owns destinations, drafts, receipts and sends. This reader owns
// one visible page, in memory. It never uses a title as a conversation ID.
globalThis.WaitdeckChat = function ({S, root, h, button, morph, render, when, format, appName, reason,
  helperStatus, target, toApp, details, compose, activity}) {
  let child = null, panel = "", current = null, showing = false, selected = null;

  function pause() {
    if (!current) return;
    current.controller?.abort();
    current.controller = null;
    current.listening = false;
  }

  function suspend() {
    if (!current) return;
    pause();
    // Keep the text, but require a new summary AND a new page (or its 304).
    current.loaded = null;
    current.seen = S.data;
    render();
  }

  function forget() {
    pause();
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

  // Accept a complete page as before, or follow its committed edits until
  // the next inbox poll. A network chunk can split a line or a UTF-8 character.
  const media = "application/x-ndjson", disconnected = Symbol();
  async function* records(body) {
    const reader = body.getReader(), decoder = new TextDecoder("utf-8",{fatal:true});
    let pending = "";
    try {
      for (;;) {
        const {value,done} = await reader.read().catch(() => { throw disconnected; });
        if (done) {
          if (pending || decoder.decode()) throw disconnected;
          return;
        }
        const lines = (pending+decoder.decode(value,{stream:true})).split("\n");
        pending = lines.pop();
        if (pending.length > 600_000) throw Error();
        for (const line of lines) yield JSON.parse(line);
      }
    } finally { reader.cancel().catch(()=>{}); }
  }

  function accept(p, data, etag, rev) {
    if (data) {
      if (data.key !== p.key || !Array.isArray(data.messages)) throw Error();
      if (p.data && !p.follow && !p.history.length) p.unread = true;
      p.data = data;
      p.etag = etag;
    } else if (!p.data || p.etag !== etag) throw Error();
    // The first complete frame may already belong to a newer turn than
    // the inbox. Even an identical question can have a different message ID.
    const last = p.data.messages.at(-1), s = p.subject;
    const sameTail = s.chatTail === undefined || s.chatTail === (last?.id ?? null);
    const sameAnswer = !s.chatLast || (s.queued && last?.queued) || (last?.role === "assistant" &&
      s.chatLast === last.id && !last.queued && (last.cut
        ? s.lastText?.length === 20_000 && s.lastText.startsWith(last.text.slice(0,-1))
        : last.text === s.lastText));
    p.loaded = s.state === "working" || (sameTail && sameAnswer) ? rev : null;
  }

  // Never run the whole inbox, editor, and older Markdown through the renderer
  // per fragment. A changed author, layout or unread state needs a full render.
  function append(p, frame) {
    const old = p.data, last = old.messages.at(-1);
    if (!last?.streaming || last.role !== "assistant" || last.id !== frame.id ||
        typeof frame.add !== "string" || !frame.add || last.text.length+frame.add.length > 20_000) throw Error();
    const text = last.text+frame.add;
    const unread = p.unread;
    accept(p,{...old,messages:old.messages.with(-1,{...last,text})},frame.etag,p.loaded);
    const el = root.querySelector(".chat-scroll"), host = el?.querySelector(".chat-body");
    const row = host?.querySelectorAll(".chat-msg");
    const target = row?.[row.length-1];
    if (host?._page !== old || target?.dataset.k !== last.id || unread !== p.unread) return render();
    morph(target.querySelector(".answer"),answer(text));
    host._page = p.data;
    if (p.follow) el.scrollTop = el.scrollHeight;
  }

  async function load(p) {
    const controller = p.controller = new AbortController();
    const active = () => current === p && controller === p.controller;
    const rev = p.rev;
    p.seen = S.data;
    const headers = {Authorization:"Bearer "+S.token, "X-Waitdeck-Chat":p.key};
    if (p.history.length) headers["X-Waitdeck-Before"] = p.history.at(-1);
    else if (!p.pollOnce && typeof TextDecoder === "function" && typeof ReadableStream === "function") headers.Accept = media;
    p.pollOnce = false;
    if (p.etag && p.data) headers["If-None-Match"] = p.etag;
    try {
      const stop = controller.signal;
      const signal = AbortSignal.any ? AbortSignal.any([stop, AbortSignal.timeout(15_000)]) : stop;
      const res = await fetch("api/chat",{headers,signal,cache:"no-store"});
      if (!active()) return;
      if (res.status === 304) accept(p,null,headers["If-None-Match"],rev);
      else if (!res.ok) throw Error();
      else if (headers.Accept && res.headers.get("Content-Type")?.split(";")[0] === media) {
        for await (const frame of records(res.body)) {
          if (!active()) return;
          if (!frame || frame.key !== p.key || frame.error || !frame.etag) throw Error();
          if (!p.listening) {
            if ("add" in frame) throw Error();
            accept(p,frame.page,frame.etag,rev);
            p.listening = true;
            render();
          } else if (frame.page) {
            // A new turn does not grant permission to reply to it. Reconcile
            // with the next inbox revision before enabling actions again.
            accept(p,frame.page,frame.etag,null);
            render();
          } else append(p,frame);
        }
        if (!active()) return;
        if (!p.listening) throw Error();
      } else {
        const data = await res.json();
        if (!active()) return;
        accept(p,data,res.headers.get("ETag"),rev);
      }
    } catch (error) {
      if (!active()) return;
      controller.abort();
      if (p.listening && error === disconnected) {
        p.loaded = null;
        p.pollOnce = true;
      } else {
        p.failed = true;
        p.data = null;
      }
    }
    p.controller = null;
    p.listening = false;
    if (!p.failed && p.rev !== rev) p.seen = null;
    render();
  }

  function canAct() {
    return !S.problem && !S.resuming && !document.hidden &&
      !child && !!current && !current.history.length && !!current.data && !current.failed && !current.unread &&
      (!current.key || (current.loaded === current.rev &&
        (!current.data.messages.at(-1)?.streaming || current.subject.state === "working")));
  }

  // A poll of the summary and a read of the history are distinct snapshots.
  // Never attach a yes/no or the round to a different or incomplete turn.
  function matchesLast() {
    if (!canAct()) return false;
    const {key,subject,data} = current;
    if (!key) return true;
    const last = data.messages.at(-1);
    return last?.role === "assistant" && !last.streaming && !last.cut && !last.queued && last.text === subject.lastText &&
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
    pause();
    p.first = true;
    p.follow = !p.history.length;
    p.unread = false;
    p.failed = false;
    p.etag = p.data = p.seen = null;
    render();
    root.querySelector(".chat-scroll")?.focus({preventScroll:true});
  }

  const answer = text => h("div.answer",{dir:"auto"},format(text));

  function messages(p, T) {
    const L = T.chat, s = p.subject;
    const items = p.data.messages.map(m => {
      const author = m.role === "user" ? L.you : m.role === "task" ? L.task :
        m.model || (!p.key && s.model) || T.agent;
      return h("article.chat-msg", {k:m.id,"data-role":m.role},
        h("div.chat-by", null, h("bdi",null,author), m.at && h("time",{datetime:m.at},when(m.at)),
          m.queued && h("span", null, T.round.how.queued)),
        m.role === "assistant" ? answer(m.text)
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
    if (document.hidden || S.problem || S.resuming) {
      pause();
      if (p) p.loaded = null;
    }
    else if (p?.key && !p.failed && (!p.history.length || !p.data) && p.seen !== S.data) {
      if (p.listening) pause();
      if (!p.controller) load(p);
    }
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

  function hasTeam() {
    return !child && !current?.failed && current?.data && !current.history.length &&
      (!current.key || current.loaded === current.rev) && !!current.subject.trace;
  }

  function view(x,list,T,trail) {
    showing = true;
    const {s} = x, L = T.chat;
    const subject = child ? s.children.find(c => c.id === child && !c.linked && (c.chatKey || c.turns)) : s;
    const p = pageFor(s,subject), past = p.history.length > 0;
    const team = hasTeam(), status = team && WaitdeckGuide.traceLabel(S.lang,s.trace.status);
    const label = subject?.title || T.unknown;
    const subtitle = [WaitdeckExplorer.path(s), child && s.title, child ? T.readOnly : appName(s.harness),
      subject?.model, !p.key && subject && !S.data.demo && L.recent].filter(Boolean).join(" · ");
    const writing = !past && p.data?.messages.at(-1)?.streaming;
    const {note,typing} = child ? {note:subject && helperStatus(subject), typing:writing && subject?.state==="working"}
      : activity(x,writing,p.loaded === null);
    return h("main.map-focus.chat-shell",{k:"chat:"+p.identity,class:panel && "chat-show-"+panel},
      h("article.card.open.chat-pane", {"data-id":subject?.id ?? child,"aria-label":label},
        h("header.chat-head", null,
          button(child ? "chatParent" : "mapBack",{class:"chat-back","aria-label":child ? L.parent : T.explorer.back,
            title:child ? L.parent : T.explorer.back},"←"),
          h("div.chat-name",null,h("h2",{"data-card":"1",tabindex:"-1",title:label,dir:"auto"},label),
            h("p",{title:subtitle},subtitle)),
          button("chatThreads",{class:"chat-threads","aria-expanded":String(panel==="threads")},T.inbox.threads),
          !child && toApp(s,"chat-link"),
          !child && button("chatDetails",{"aria-expanded":String(panel==="details"),"aria-controls":"chat-details"},
            team ? [T.team,h("span.chat-verdict",null," · ",status)] : L.details)),
        h("div.detail.chat-layout",null,
          rail(x,list,T),
          !child && h("div.chat-details",{id:"chat-details"},
            team && panel==="details" && h("section.chat-team",{k:"team"},
              h("h3",null,status),trail(s,true)),
            toApp(s,"chat-mobile-link"),details(x)),
          h("div.chat-main",null,
            h("div.chat-scroll",{k:"scroll",tabindex:"0",role:"region","aria-label":L.title},
              p.data ? h("div.chat-body",{k:"chat-body","data-writing":typing && "true"}) :
                h("p.chat-info",{role:"status"},p.failed ? L.lost : L.loading,
                  p.failed && p.key && button("chatRetry",null,L.retry))),
            !past && h("div.chat-jump-slot",{"aria-live":"polite"},button("chatJump",{k:"jump",class:"chat-jump",hidden:p.follow || !p.data},"↓ ",p.unread ? L.fresh : L.latest)),
            !past && note && h("div.chat-state",{role:"status",class:typing || subject?.state==="working" ? "busy" : ""},note),
            past ? h("footer.chat-past",null,L.past,button("chatLatest",null,L.latest," ↓")) :
              child ? h("footer.chat-past",null,L.child,button("chatParent",null,"← ",L.parent)) :
              p.data && compose(x)))));
  }

  return {choose, canAct, matchesLast, repeats, canAnswer: () => matchesLast() && current.follow,
    teamOpen:id => panel==="details" && hasTeam() && current.subject.id===id,
    canReview:() => canAct() && !current.data.messages.at(-1)?.streaming,
    view, sync, move, jump, peers, suspend, begin(){showing = false;},
    get child(){return child;}, get panel(){return panel;},
    toggle(name) {panel = panel === name ? "" : name; render();}};
};
