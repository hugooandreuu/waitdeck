// Static site only. A single client per tab. Refreshing, navigating away or
// disconnecting drops the credential, thread list, drafts and pending reviews.
(() => {
  "use strict";
  if (self !== top) return;
  const $ = id => document.getElementById(id);
  const languages = globalThis.WAITDECK_LANGS;
  const speak = languages.latest();
  const T3 = globalThis.WaitdeckT3;
  const drafts = new Map(), expanded = new Set(), receipts = new Map();
  let T, W, client, connecting, loading, review, sending, timer, expiry, stream;
  let rows = [], selected = "", chat, lastCheck, follow = true, offline = "", startMessage = "", displayedHost = "";
  const key = row => JSON.stringify([row.projectId,row.id,row.createdAt]);
  const text = (tag, value) => {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  };
  const problem = code => ({
    changed:T.sendChanged, text:T.tooLong, read:T.readOnly, storage:T.sendUnkept, uncertain:T.resumeCheck,
    lostAccess:W.access+" "+T.resumeCheck,
    closed:W.access, access:W.access, duplicate:W.duplicate, link:W.link, format:W.format,
    confirmed:W.confirmed, revoke:W.revoke,
  })[code] ?? W.offline;

  function localize(lang) {
    speak(lang, resolved => {
      document.documentElement.lang = resolved;
      T = globalThis.WAITDECK_I18N[resolved];
      W = T.web;
      $("lang").value = resolved;
      for (const el of document.querySelectorAll("[data-t]")) {
        el.textContent = el.dataset.t.split(".").reduce((o,k) => o[k], T);
      }
      $("lang").setAttribute("aria-label",T.language);
      $("search").setAttribute("aria-label",T.search);
      $("search").placeholder = T.search;
      $("threads").setAttribute("aria-label",T.inbox.threads);
      $("history").setAttribute("aria-label",T.chat.title);
      $("pairingIssue").textContent = startMessage && problem(startMessage);
      document.body.hidden = false;
      destination();
      if (client) paint(true);
    });
  }

  function destination() {
    $("risk").hidden = !$("write").checked;
    let message = "", local;
    const previous = displayedHost;
    displayedHost = "";
    if ($("link").value) {
      try {
        local = T3.localOption($("link").value);
        displayedHost = local ? local.from+" → "+local.to : T3.destination($("link").value);
        message = W.host + " · " + displayedHost;
      }
      catch { message = W.link; }
    }
    $("localOption").hidden = !local;
    $("browserHint").hidden = !local && !/^https?:\/\/(localhost|127\.0\.0\.1):/.test(displayedHost);
    $("useHere").required = !!local;
    if (!local || previous !== displayedHost) $("useHere").checked = false;
    $("destination").textContent = message;
  }

  function pairing(busy) {
    for (const id of ["enter","read","write","link","useHere","lang"]) $(id).disabled = busy;
    $("enter").firstElementChild.textContent = busy ? T.loading : W.connect;
    $("abort").hidden = !busy;
  }

  $("link").oninput = () => {
    $("useHere").checked = false;
    startMessage = $("pairingIssue").textContent = "";
    destination();
  };
  $("read").onchange = $("write").onchange = destination;
  $("abort").onclick = () => {
    connecting?.abort();
    connecting = null;
    $("link").value = "";
    pairing(false);
    destination();
  };
  $("pair").onsubmit = async event => {
    event.preventDefault();
    if (client || connecting) return;
    if (!isSecureContext || !crypto.subtle || !AbortSignal.any) {
      $("pairingIssue").textContent = W.format;
      return;
    }
    // Autofill without an input event must not skip the destination preview.
    const previous = displayedHost;
    destination();
    if (!displayedHost || previous !== displayedHost || ($("useHere").required && !$("useHere").checked)) {
      $("pairingIssue").textContent = displayedHost ? W.paste : W.link;
      return;
    }
    const mine = connecting = new AbortController();
    const write = $("write").checked;
    pairing(true);
    startMessage = $("pairingIssue").textContent = "";
    try {
      const connection = T3.connect($("link").value,{write, useHere:$("useHere").checked, signal:mine.signal});
      $("link").value = "";
      const result = await connection;
      if (mine !== connecting) return result.close();
      client = result;
      $("label").textContent = result.label;
      $("start").hidden = $("demo").hidden = true;
      $("desk").hidden = $("device").hidden = $("leave").hidden = false;
      document.body.classList.add("open");
      $("search").focus();
      paint();
      await refresh();
    } catch (e) {
      if (mine !== connecting) return;
      startMessage = e.code || "offline";
      $("pairingIssue").textContent = problem(startMessage);
    } finally {
      if (connecting === mine) {
        connecting = null;
        pairing(false);
        destination();
      }
    }
  };

  function stopReview() {
    clearTimeout(expiry);
    if (review) client.cancel(review);
    review = null;
    $("check").close();
    $("machine").textContent = $("target").textContent = $("preview").textContent = "";
  }
  function stopReading() {
    clearTimeout(timer);
    loading?.abort();
    loading = null;
  }
  function stopStream() {
    stream?.controller.abort();
    stream = null;
  }
  function liveText() {
    if (!chat?.live || offline || document.hidden) return stopStream();
    const last = chat.messages.at(-1);
    const id = JSON.stringify([selected,last.run,last.id,last.item]);
    if (stream?.id === id) return;
    stopStream();
    const channel = stream = {id,controller:new AbortController(),at:0};
    client.follow(chat,channel.controller.signal,value=>{
      if (stream !== channel || document.hidden) return;
      // Keep the displayed text through a disconnect. Only a newer accepted
      // snapshot can replace this in-progress, read-only message.
      chat.messages.at(-1).text = value;
      channel.at = Date.now();
      const current = $("messages").lastElementChild;
      if (current?.classList.contains("typing")) {
        current.lastElementChild.textContent = value || T.noText;
        if (follow) $("history").scrollTop = $("history").scrollHeight;
      }
    }).catch(e=>{
      if (stream === channel && ["access","closed"].includes(e.code)) disconnect("access");
    }).finally(()=>{
      // A broken stream falls back to bounded reads. Never reconnect in a
      // tight loop, and never turn a read connection into a sending socket.
      if (stream === channel) channel.at = 0;
    });
  }
  function disconnect(reason = "revoke") {
    if (!W) return;
    stopReading();
    stopStream();
    stopReview();
    sending?.abort();
    sending = null;
    $("lang").disabled = $("leave").disabled = false;
    $("abort").click();
    client?.close();
    client = chat = lastCheck = null;
    rows = [];
    selected = offline = "";
    drafts.clear();
    expanded.clear();
    receipts.clear();
    projectButtons.clear(); threadButtons.clear(); listKey = "";
    $("link").value = $("search").value = $("reply").value = "";
    $("read").checked = true;
    for (const id of ["threads","label","messages","scope","title","feedback","activity","problem","why","updated"])
      $(id).replaceChildren();
    $("start").hidden = $("demo").hidden = false;
    $("desk").hidden = $("device").hidden = $("leave").hidden = true;
    $("desk").classList.remove("chosen");
    document.body.classList.remove("open");
    startMessage = reason;
    $("pairingIssue").textContent = problem(reason);
    $("link").focus();
    destination();
  }
  $("leave").onclick = () => {
    if (!sending && (!drafts.size || window.confirm(W.disconnectDraft))) disconnect();
  };

  function state(row) {
    if (row.status === "request") return T.keyWaiting;
    if (row.status === "busy") return T.working;
    if (row.status === "completed") return T.finished;
    if (row.status === "idle") return "";
    return ["failed","cancelled","interrupted","rolled_back"].includes(row.status) ? T.keyCut : T.unknown;
  }

  let threadButtons = new Map(), projectButtons = new Map(), listKey = "";
  function showList(force) {
    const query = $("search").value.toLocaleLowerCase().trim();
    const next = JSON.stringify([document.documentElement.lang,selected,query,[...expanded],
      rows.map(row=>[key(row),row.title,row.project,row.branch,row.status,row.helper,row.model])]);
    if (next === listKey && !force) return;
    listKey = next;
    const nav = $("threads"), scroll = nav.scrollTop;
    const focused = document.activeElement;
    const find = map => [...map].find(([,el]) => focused === el)?.[0];
    const focusedThread = find(threadButtons), focusedProject = find(projectButtons);
    projectButtons.clear(); threadButtons.clear();
    const groups = new Map();
    for (const row of rows) {
      if (query && ![row.title,row.project,row.model,row.branch,row.id].some(t => String(t??"").toLocaleLowerCase().includes(query))) continue;
      if (!groups.has(row.projectId)) groups.set(row.projectId,[]);
      groups.get(row.projectId).push(row);
    }
    const fragment = document.createDocumentFragment();
    const names = new Set(), repeats = new Set();
    for (const [first] of groups.values()) {
      if (names.has(first.project)) repeats.add(first.project);
      names.add(first.project);
    }
    for (const [pid, group] of groups) {
      const label = group[0].project;
      const isOpen = !!query || expanded.has(pid);
      const project = document.createElement("button");
      project.className = "project";
      project.setAttribute("aria-expanded",String(isOpen));
      project.append(text("span",isOpen ? "⌄" : "›"), text("span",label + (repeats.has(label) ? " · "+pid.slice(-8) : "")),text("small",group.length));
      project.onclick = () => {
        if (query) {
          $("search").value = "";
          expanded.add(pid);
        } else if (isOpen) expanded.delete(pid);
        else expanded.add(pid);
        showList();
      };
      projectButtons.set(pid,project);
      fragment.append(project);
      if (!isOpen) continue;
      const titles = new Map();
      for (const {title} of group) titles.set(title,(titles.get(title) || 0) + 1);
      for (const row of group) {
        const id = key(row);
        const item = document.createElement("button");
        item.className = "item";
        item.dataset.status = row.status;
        if (id === selected) item.setAttribute("aria-current","true");
        const dot = document.createElement("span");
        dot.className = "dot";
        const labels = document.createElement("span");
        const same = titles.get(row.title) > 1;
        const meta = [row.helper ? T.explorer.agents : row.branch, state(row), same && row.id.slice(-8)].filter(Boolean);
        labels.append(text("strong",row.title), text("small",meta.join(" · ")));
        item.title = [row.title,row.branch,row.model,row.id].filter(Boolean).join(" · ");
        item.append(dot, labels);
        item.onclick = () => choose(id);
        threadButtons.set(id,item);
        fragment.append(item);
      }
    }
    if (!groups.size) fragment.append(text("p",query ? T.noMatch : loading ? T.loading : T.noSessionsTitle));
    nav.replaceChildren(fragment);
    nav.scrollTop = scroll;
    (threadButtons.get(focusedThread) ?? projectButtons.get(focusedProject))?.focus({preventScroll:true});
  }
  $("search").oninput = () => showList();
  function choose(id) {
    if (sending || review) return;
    stopReading();
    stopStream();
    chat = lastCheck = null;
    selected = id;
    follow = true;
    $("reply").value = drafts.get(selected)?.text ?? "";
    $("messages").replaceChildren();
    paint();
    if (id) $("title").focus({preventScroll:true});
    else $("search").focus();
    refresh();
  }
  $("back").onclick = () => choose("");
  $("refresh").onclick = () => refresh(true);

  function jump() {
    follow = true;
    $("history").scrollTop = $("history").scrollHeight;
    $("new").hidden = true;
    composer();
  }
  $("history").onscroll = () => {
    const el = $("history");
    follow = el.scrollHeight - el.scrollTop - el.clientHeight < 38;
    $("new").hidden = follow;
    composer();
  };
  $("new").onclick = jump;

  function messages() {
    const body = $("messages");
    $("earlier").hidden = !chat?.earlier;
    if (!chat?.messages.length) {
      const label = chat ? T.chat.empty : offline ? T.chat.lost : T.chat.loading;
      if (body.textContent !== label) body.replaceChildren(text("p",label));
      return;
    }
    if (body.firstElementChild?.localName === "p") body.replaceChildren();
    let i = 0;
    for (const m of chat.messages) {
      let article = body.children[i++];
      if (!article) {
        article = document.createElement("article");
        article.append(text("b",""),text("p",""));
        article.lastElementChild.dir = "auto";
        body.append(article);
      }
      article.className = m.role + (m.partial ? " typing" : "");
      const name = m.role === "user" ? T.chat.you : m.role === "agent" ? T.agent : chat.row.model || T.agent;
      if (article.firstElementChild.textContent !== name) article.firstElementChild.textContent = name;
      const content = m.text || T.noText;
      if (article.lastElementChild.textContent !== content) article.lastElementChild.textContent = content;
    }
    while (body.children.length > i) body.lastElementChild.remove();
    if (follow) $("history").scrollTop = $("history").scrollHeight;
  }

  function composer() {
    if (!client || !selected) return;
    const saved = drafts.get(selected);
    const old = saved && chat && !client.sameTurn(saved.view,chat);
    let receipt = receipts.get(selected);
    if (receipt?.code === "confirmed" && chat && chat.ready && !client.sameTurn(receipt.view,chat)) {
      receipts.delete(selected);
      receipt = null;
    }
    const blocked = receipt && (!chat || client.sameTurn(receipt.view,chat)) &&
      ["confirmed","uncertain","duplicate"].includes(receipt.code);
    const value = $("reply").value;
    const valid = chat?.ready && !offline && !sending && !document.hidden && !blocked && follow;
    $("feedback").textContent = sending ? T.sending : receipt ? problem(receipt.code) : "";
    $("why").textContent = chat?.row.helper ? T.chat.child :
      chat?.row.status === "request" ? W.blocked :
      !client.write ? W.readAdvice : old ? W.changeDraft :
      value.length > 20000 ? T.tooLong : chat && !chat.ready && !offline && !blocked ?
      (chat.row.status === "busy" ? W.busy : W.blocked) : "";
    $("draft").hidden = !saved && !chat?.ready;
    $("reply").readOnly = !!old || !!sending || !!blocked;
    $("review").hidden = !!old || !!blocked;
    $("review").disabled = !valid || !value.trim() || value.length > 20000;
    $("reuse").hidden = !old || !valid;
    $("meter").textContent = value.length + " / 20 000";
    $("caption").textContent = old ? T.draft : T.reply;
  }
  $("reply").oninput = () => {
    if (!chat || $("reply").readOnly || !selected) return;
    const value = $("reply").value;
    if (value) drafts.set(selected, {text:value, view:chat});
    else drafts.delete(selected);
    receipts.delete(selected);
    composer();
  };
  $("reuse").onclick = () => {
    if (!chat?.ready || sending || offline) return;
    drafts.set(selected,{text:$("reply").value, view:chat});
    receipts.delete(selected);
    composer();
    $("reply").focus();
  };
  function paint(force=false) {
    if (!client) return;
    $("access").textContent = client.write ? W.enabled : T.readOnly;
    $("device").classList.toggle("ready",!offline);
    $("problem").textContent = offline === "changed" ? T.chat.lost : offline ? problem(offline) : "";
    $("refresh").disabled = !!sending;
    $("desk").classList.toggle("chosen",!!selected);
    $("blank").hidden = !!selected;
    $("thread").hidden = !selected;
    showList(force);
    if (!selected) return;
    const row = chat?.row ?? rows.find(r => key(r) === selected);
    $("title").textContent = row?.title || T.chat.title;
    $("scope").textContent = [row?.project,row?.branch,row?.model,row?.id.slice(-8)].filter(Boolean).join(" · ");
    $("activity").textContent = row ? state(row) : "";
    $("updated").textContent = lastCheck ? lastCheck.toLocaleTimeString(T.lang || document.documentElement.lang) : "";
    $("updated").title = W.update;
    messages();
    composer();
  }
  function schedule() {
    clearTimeout(timer);
    if (!client || sending || review || document.hidden || ["access","closed","format"].includes(offline)) return;
    const delay = offline ? 12000 : chat?.row.status === "busy" ? 1250 : selected ? 4000 : 8000;
    timer = setTimeout(refresh,delay);
  }
  async function refresh(force=false) {
    if (!client || sending || review || document.hidden) return;
    stopReading();
    const mine = loading = new AbortController();
    try {
      const result = await client.list(mine.signal);
      if (mine !== loading) return;
      rows = result.threads.sort((a,b) => String(b.updated).localeCompare(String(a.updated)));
      if (rows.length && rows.every(r => r.projectId === rows[0].projectId) && !projectButtons.size)
        expanded.add(rows[0].projectId);
      const current = rows.find(row=>key(row) === selected);
      if (selected && !current) {
        offline = "changed";
        chat = null;
      } else {
        const freshStream = stream?.at && Date.now() - stream.at < 3500 && current?.status === "busy" &&
          client.sameActive(chat.row,current);
        if (current && (force || !chat || offline || (!freshStream && (current.status === "busy" || !client.sameRow(chat.row,current))))) {
          const view = await client.chat(current,mine.signal);
          if (mine !== loading) return;
          chat = view;
          offline = "";
          liveText();
        }
        lastCheck = new Date();
        offline = "";
      }
    } catch (e) {
      if (mine !== loading) return;
      // One in-flight read can be behind even after the socket has closed.
      // Keep the live snapshot and the normal polling interval in that case.
      if (e.code === "behind" && chat?.live && stream) return;
      if (e.code === "access" || e.code === "closed") {
        const unknown = Array.from(receipts.values()).some(r=>r.code === "uncertain");
        return disconnect(unknown ? "lostAccess" : "access");
      }
      offline = e.code || "offline";
    } finally {
      if (mine === loading) {
        loading = null;
        if (offline) stopStream();
        paint();
        schedule();
      }
    }
  }

  function cancelReview(stale=false) {
    if (!review) return;
    if (stale) receipts.set(selected,{code:"changed",view:chat});
    stopReview();
    composer();
    schedule();
  }
  $("review").onclick = () => {
    if (sending || review || !chat?.ready || offline || document.hidden || !follow || $("review").disabled) return;
    stopReading();
    try {
      review = client.prepare(chat,$("reply").value);
      const r = review.row;
      $("machine").textContent = client.origin + " · " + r.provider;
      $("target").textContent = [client.label,r.project,r.branch,r.title,r.model,r.mode,r.id].filter(Boolean).join(" · ");
      $("preview").textContent = review.text;
      $("check").showModal();
      expiry = setTimeout(() => cancelReview(true),60000);
    } catch (e) {
      stopReview();
      receipts.set(selected,{code:e.code,view:chat});
      composer();
      schedule();
    }
  };
  $("cancel").onclick = () => cancelReview();
  $("check").oncancel = event => { event.preventDefault(); cancelReview(); };
  $("send").onclick = async () => {
    if (sending || !review || offline || document.hidden || !$("check").open) return;
    const approved = review;
    review = null;
    stopReview();
    const mine = sending = new AbortController();
    $("leave").disabled = $("lang").disabled = true;
    paint();
    try {
      const result = await client.confirm(approved,mine.signal);
      if (mine !== sending) return;
      receipts.set(selected,{code:result,view:chat});
      drafts.delete(selected);
      $("reply").value = "";
    } catch (e) {
      if (mine !== sending) return;
      receipts.set(selected,{code:e.code || "uncertain",view:chat});
    } finally {
      if (mine === sending) {
        sending = null;
        $("leave").disabled = $("lang").disabled = false;
        composer();
        refresh();
      }
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopReading();
      stopStream();
      cancelReview(true);
      sending?.abort();
      if (client) { offline = "offline"; composer(); }
    } else refresh();
  });
  addEventListener("pagehide",()=>disconnect());

  const picker = $("lang");
  for (const [code,name] of Object.entries(languages.names)) picker.add(new Option(name,code));
  picker.onchange = () => localize(picker.value);
  localize(languages.known(navigator.language) || "en");
})();
