// Static browser client for T3's environment protocol v2. This page never connects
// to the Waitdeck CLI. No ambient T3 session, localhost scan or MCP proxy.
(() => {
  "use strict";
  const READ = "orchestration:read", WRITE = "orchestration:operate";
  const TOKEN = "urn:ietf:params:oauth:token-type:access_token";
  const active = new Set(["preparing", "queued", "starting", "running", "waiting"]);
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  const clean = text => typeof text === "string" && !!text.trim() && text.length <= 1024 && !/[\u0000-\u001f\u007f]/.test(text);
  const once = (params, name) => {
    const all = params.getAll(name);
    if (all.length > 1) fail("link");
    return all[0];
  };

  function parseLink(text) {
    try {
      if (typeof text !== "string" || text.length > 4096 || /[\\\r\n\t]/.test(text.trim())) fail("link");
      let link = new URL(text.trim());
      if (link.protocol === "t3code:" && link.host === "pair" && !link.hash && !link.username && !link.password) {
        link = new URL(once(link.searchParams, "pairingUrl"));
      }
      if (!["http:","https:"].includes(link.protocol) || link.username || link.password ||
          !/^\/(?:pair\/?)?$/.test(link.pathname)) fail("link");
      const fragment = new URLSearchParams(link.hash.slice(1));
      const key = once(fragment, "token"), query = once(link.searchParams, "token");
      if (fragment.has("host") || key != null && query != null) fail("link");
      const code = key ?? query;
      if (!clean(code) || /\s/.test(code)) fail("link");
      const host = once(link.searchParams, "host");
      if (host != null && link.origin !== "https://app.t3.codes") fail("link");
      const target = host == null ? link : new URL(host);
      if (target.username || target.password || (host != null && (target.hash || target.search || target.pathname !== "/"))) fail("link");
      const here = ["127.0.0.1", "localhost"].includes(target.hostname) && target.port;
      const tls = target.protocol === "https:" && !target.port && target.hostname !== "app.t3.codes" &&
        (target.hostname.endsWith(".ts.net") || target.hostname.endsWith(".t3.codes"));
      // Desktop can advertise its LAN IP after network access is enabled.
      // Never send an HTTP request to that IP or silently substitute another host.
      if (target.protocol === "http:" && Number(target.port) >= 1024 &&
          /^(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$/.test(target.hostname)) {
        return {code, local:{from:target.origin, to:"http://127.0.0.1:"+target.port}};
      }
      if (!tls && !(here && ["http:", "https:"].includes(target.protocol))) fail("link");
      return { origin: target.origin, code };
    } catch { fail("link"); }
  }

  function pairing(text, useHere) {
    const target = parseLink(text);
    if (useHere === true && target.local) return {origin:target.local.to, code:target.code};
    if (useHere || !target.origin) fail("link");
    return target;
  }

  // A durable, atomic claim for the last completed turn. IndexedDB serializes
  // add() across windows. No host, title, credential or message is written.
  function claim(key, owner = crypto.randomUUID(), release = false) {
    return new Promise((resolve, reject) => {
      let request, failed = false;
      const unavailable = () => {
        failed = true;
        reject(Object.assign(new Error("storage"), {code:"storage"}));
      };
      try { request = indexedDB.open("waitdeck-web-1", 1); } catch { return unavailable(); }
      request.onupgradeneeded = () => request.result.createObjectStore("answered");
      request.onerror = request.onblocked = unavailable;
      request.onsuccess = () => {
        const db = request.result;
        if (failed) return db.close();
        try {
          const tx = db.transaction("answered", "readwrite");
          const store = tx.objectStore("answered");
          if (release) {
            const read = store.get(key);
            read.onsuccess = () => { if (read.result === owner) store.delete(key); };
            tx.oncomplete = () => resolve(true);
            tx.onabort = unavailable;
          } else {
            const add = store.add(owner, key);
            tx.oncomplete = () => resolve(() => claim(key,owner,true));
            tx.onabort = () => add.error?.name === "ConstraintError" ? resolve(false) : unavailable();
          }
        } catch { unavailable(); }
        finally { db.close(); }
      };
    });
  }

  async function turnKey(environment, thread, run) {
    const bytes = new TextEncoder().encode(JSON.stringify(["waitdeck-web-v1", environment, thread, run]));
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    // The same server command id across tabs. Different attempts have different
    // message ids, so a replayed receipt is not evidence that our text arrived.
    return "waitdeck-web-" + Array.from(digest, b => b.toString(16).padStart(2,"0")).join("");
  }

  function indexOf(rows) {
    if (!Array.isArray(rows)) fail("format");
    const byId = new Map();
    for (const row of rows) {
      if (!clean(row?.id) || byId.has(row.id)) fail("format");
      byId.set(row.id, row);
    }
    return byId;
  }

  function identity(t) {
    return JSON.stringify([t.id, t.projectId, t.createdAt, t.title, t.branch, t.worktreePath,
      t.providerInstanceId, t.modelSelection, t.activeProviderThreadId, t.runtimeMode, t.interactionMode, t.toolOverrides,
      t.lineage?.rootThreadId, t.lineage?.parentThreadId, t.lineage?.relationshipToParent]);
  }

  function idle(t) {
    return t.status === "completed" && t.activeRunId === null && t.pendingRuntimeRequest === null &&
      !t.activityRunStatus && !t.pendingGuestMessageCount && !t.pendingBackgroundTasks?.length &&
      !t.runningSubagentCount && !t.handoffBlocked && !t.latestRunStopRequested &&
      !t.latestRunPermissionDenied && !t.latestRunQuiet && !t.latestRunBackgroundWake && !t.blockedOnThreadWait &&
      !t.settledAt && t.settledOverride !== "settled" && t.deletedAt === null && t.archivedAt === null &&
      !t.handoff && !t.delegatedFrom && !t.linkOrigin && !t.workflowRun &&
      !t.lineage?.sideChat && !t.lineage?.workflowStep && t.lineage?.rootThreadId === t.id &&
      t.lineage.parentThreadId === null && t.lineage.relationshipToParent === null &&
      clean(t.latestRunId) && (t.latestVisibleMessage === null || (clean(t.latestVisibleMessage?.id) &&
        t.latestVisibleMessage.role === "assistant")) &&
      clean(t.providerInstanceId) && clean(t.modelSelection?.model) &&
      ["approval-required","auto-accept-edits","auto","full-access"].includes(t.runtimeMode);
  }

  function visible(projection, runId) {
    if (!Array.isArray(projection.visibleTurnItems)) fail("format");
    const messages = [];
    let bodies, latest, pending = false, position = -1, ordered = true;
    const thread = projection.thread.id;
    const blocks = item => item?.threadId === thread && (
      (["user_message","notification"].includes(item.type) && item.status === "pending") ||
      (item.type === "subagent" && ["pending","running","waiting"].includes(item.status)) ||
      (item.type === "run_interrupt_request" && item.runId === runId));
    for (const row of projection.visibleTurnItems) {
      const item = row?.item;
      if (blocks(item)) pending = true;
      if (row?.visibility !== "local" || !["user_message","assistant_message"].includes(item?.type)) continue;
      // The shell can omit the last message. Never treat array order as proof
      // of the current turn when the positions disagree or are ambiguous.
      if (!Number.isSafeInteger(row.position) || row.position <= position) ordered = false;
      position = row.position;
      // Do not fall back to a previous question when a newer row is missing,
      // synthetic, or cannot be tied to the same conversation and run.
      latest = null;
      if (row.sourceThreadId !== thread || item.threadId !== thread || !clean(item.messageId) ||
          item.workflowScript || item.idleCompaction || item.notification) continue;
      const role = item.type === "assistant_message" ? "assistant" : "user";
      let text = item.text;
      if (item.textOmitted) {
        bodies ??= indexOf(projection.messages);
        const body = bodies.get(item.messageId);
        if (!body || body.threadId !== thread || body.runId !== item.runId || body.role !== role ||
            body.streaming || body.workflowScript || body.idleCompaction || body.notification) continue;
        text = body.text;
      }
      if (typeof text !== "string") continue;
      latest = {id:item.messageId, item:item.id, role:role === "user" && item.createdBy !== "user" ? "agent" : role,
        text, run:item.runId, done:item.status === "completed" && item.streaming === false &&
          !item.delivery && (!item.phase || item.phase === "final_answer"), partial:!!item.streaming};
      messages.push(latest);
    }
    return {messages, latest:ordered ? latest : null, pending:pending || !!projection.turnItems?.some(blocks)};
  }

  // Resolve only the Exit of our one RPC. Before the write a timeout or
  // disconnect is safe. Once the write starts, never retry it, even on error.
  function dispatch(url, signal, before, command) {
    return new Promise((resolve, reject) => {
      let socket, ended = false, started = false;
      const stop = () => end("offline");
      const timer = setTimeout(stop, 19000);
      function end(code, sequence) {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        socket?.close();
        if (code) {
          const reason = started ? "uncertain" : code;
          reject(Object.assign(new Error(reason), {code:reason}));
        } else resolve(sequence);
      }
      if (signal.aborted) return end("closed");
      signal.addEventListener("abort", stop, {once:true});
      try { socket = new WebSocket(url); } catch { return stop(); }
      socket.onclose = socket.onerror = stop;
      socket.onopen = async () => {
        try {
          await before(() => !ended && !signal.aborted && socket.readyState === 1);
          if (ended || signal.aborted || socket.readyState !== 1) return stop();
          started = true;
          socket.send(JSON.stringify({_tag:"Request", id:"1", tag:"orchestration.dispatchCommand", payload:command, headers:[]}));
        } catch (e) { end(e.code ?? "offline"); }
      };
      socket.onmessage = event => {
        let reply;
        try { reply = JSON.parse(event.data); } catch { return stop(); }
        if (!started || reply?._tag !== "Exit" || reply.requestId !== "1") return;
        const seq = reply.exit?.value?.sequence;
        if (reply.exit?._tag !== "Success" || !Number.isSafeInteger(seq) || seq < 0) return stop();
        end(null, seq);
      };
    });
  }

  async function connect(link, {write = false, reserve = claim, signal, useHere = false} = {}) {
    const target = pairing(link, useHere);
    const origin = target.origin;
    const controller = new AbortController();
    const lifetime = signal ? AbortSignal.any([signal,controller.signal]) : controller.signal;
    let token = "", until = Infinity, log, writable = false, submitting = false;
    const newest = new Map();
    const rows = new WeakMap(), pages = new WeakMap(), drafts = new WeakMap();
    function close() { token = ""; newest.clear(); controller.abort(); }
    function check() {
      if (lifetime.aborted) fail("closed");
      if (Date.now() >= until) { close(); fail("access"); }
    }
    async function request(path, {body, method = "GET", signal:cancel} = {}) {
      check();
      const headers = {};
      if (token) headers.Authorization = "Bearer " + token;
      if (path.startsWith("/api/orchestration/")) headers["x-t3-orchestration-protocol"] = "2";
      const pending = AbortSignal.any([lifetime, AbortSignal.timeout(12000), ...(cancel ? [cancel] : [])]);
      let response, result;
      try {
        response = await fetch(origin+path, {method, headers, body, credentials:"omit", cache:"no-store",
          redirect:"error", referrerPolicy:"no-referrer", signal:pending});
        if (response.ok && response.headers.get("content-type")?.includes("application/json")) result = await response.json();
      } catch { fail(lifetime.aborted ? "closed" : "offline"); }
      check();
      if (cancel?.aborted) fail("closed");
      if ([401,403].includes(response.status)) { close(); fail("access"); }
      if (!response.ok) fail(response.status >= 500 ? "offline" : path === "/oauth/token" ? "access" : "format");
      if (!result || typeof result !== "object") fail("format");
      return result;
    }

    // Only spend a single-use link on a host that reports the expected protocol.
    const host = await request("/.well-known/t3/environment");
    if (host.orchestrationProtocolVersion !== 2 || !clean(host.environmentId) || !clean(host.label)) fail("format");
    const allowed = write ? [READ, WRITE] : [READ];
    const grant = await request("/oauth/token", {method:"POST", body:new URLSearchParams({
      grant_type:"urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token_type:"urn:t3:params:oauth:token-type:environment-bootstrap", subject_token:target.code,
      requested_token_type:TOKEN, client_label:"Waitdeck Web", scope:allowed.join(" "),
    })});
    link = target.code = "";
    const scopes = grant.scope?.split?.(" ");
    if (grant.token_type !== "Bearer" || typeof grant.access_token !== "string" || !grant.access_token ||
        !Number.isFinite(grant.expires_in) || grant.expires_in <= 0 ||
        !scopes?.includes(READ) || scopes.some(s => !allowed.includes(s))) fail("access");
    token = grant.access_token;
    grant.access_token = "";
    until = Date.now() + grant.expires_in * 1000;
    writable = write === true && scopes.includes(WRITE);

    async function verify() {
      const session = await request("/api/auth/session");
      const rights = session.permissions ?? session.scopes;
      if (session.authenticated !== true || !Array.isArray(rights) || !rights.includes(READ) ||
          rights.some(s => !scopes.includes(s)) || (writable && !rights.includes(WRITE))) {
        close(); fail("access");
      }
    }
    await verify();

    function snapshot(data, thread = null) {
      // The shell cursor is global. /bounded uses MAX(sequence) *for this
      // thread*, so a quiet chat can be far behind the rest of the projects.
      if (!Number.isSafeInteger(data.snapshotSequence) || data.snapshotSequence < 0 || !clean(data.eventLogId)) fail("format");
      if (log === undefined) log = data.eventLogId;
      if (log !== data.eventLogId) { close(); fail("changed"); }
      const previous = newest.get(thread);
      if (previous && data.snapshotSequence < previous.cursor) fail(previous.live ? "behind" : "changed");
      newest.set(thread,{cursor:data.snapshotSequence,live:false});
    }
    async function list(signal) {
      const data = await request("/api/orchestration/shell", {signal});
      snapshot(data);
      const projects = indexOf(data.projects), threads = indexOf(data.threads), result = [];
      for (const t of threads.values()) {
        const p = projects.get(t.projectId);
        if (!p || p.deletedAt || p.archivedAt || t.deletedAt || t.archivedAt || !clean(p.title) ||
            !clean(t.createdAt) || !clean(t.title) || t.lineage?.sideChat || t.lineage?.workflowStep) continue;
        const helper = t.lineage?.relationshipToParent === "subagent";
        const last = t.latestVisibleMessage;
        const row = Object.freeze({id:t.id, projectId:t.projectId, project:p.title, title:t.title, branch:t.branch,
          model:t.modelSelection?.model, provider:t.providerInstanceId, mode:t.runtimeMode, updated:t.updatedAt, createdAt:t.createdAt, helper,
          status:t.pendingRuntimeRequest ? "request" : active.has(t.status) ? "busy" : t.status,
          parent:helper ? threads.get(t.lineage.parentThreadId)?.title : null});
        const revision = JSON.stringify([identity(t),p.title,p.workspaceRoot,t.latestRunId,t.activeRunId,
          t.updatedAt,t.status,t.pendingRuntimeRequest?.id,last?.id,last?.role,last?.updatedAt,last?.text]);
        rows.set(row, {revision, last, key:identity(t), run:t.latestRunId, active:t.activeRunId, idle:idle(t)});
        result.push(row);
      }
      return {threads:result};
    }

    const readThread = (id, signal) =>
      request("/api/orchestration/threads/"+encodeURIComponent(id)+"/bounded", {signal});
    async function chat(row, signal) {
      const meta = rows.get(row);
      if (!meta || [".",".."].includes(row.id)) fail("changed");
      const data = await readThread(row.id,signal);
      snapshot(data,row.id);
      const p = data.projection;
      if (!p?.thread || identity(p.thread) !== meta.key || p.thread.archivedAt || p.thread.deletedAt) fail("changed");
      // Current v2 shells return latestVisibleMessage:null by design. Only
      // detail carries the complete, final answer to which the person replies.
      const {messages,latest:last,pending} = visible(p,meta.run), summary = meta.last;
      const run = p.runs?.find(r => r.id === meta.run);
      const current = p.thread.activeProviderThreadId;
      const working = p.providerThreads?.some(t => (!current || t.id === current) && t.pendingBackgroundTasks?.length);
      const ready = writable && meta.idle && !pending && !working &&
        last?.role === "assistant" && last.done && last.run === meta.run &&
        !!last.text.trim() && (!summary || (last.id === summary.id && last.text === summary.text)) &&
        run?.threadId === row.id && run.status === "completed" && !run.permissionDenied &&
        Number.isSafeInteger(run.ordinal) && run.ordinal > 0 &&
        p.runs.every(r => r.threadId === row.id && !active.has(r.status) &&
          (r === run || (Number.isSafeInteger(r.ordinal) && r.ordinal < run.ordinal && r.id !== run.id))) &&
        !p.thread.rollbackRequestId && !p.thread.rollbackFailure && Array.isArray(p.runtimeRequests) &&
        !p.runtimeRequests.some(r => r.status === "pending") && !p.thread.settledAt && !p.thread.handoff &&
        !p.thread.workflowRun && !p.thread.linkOrigin && !p.thread.delegatedFrom;
      const live = row.status === "busy" && clean(meta.active) && meta.active === last?.run &&
        last.role === "assistant" && last.partial;
      const view = Object.freeze({row, messages, ready:!!ready, earlier:!!data.hasMoreHistory, live});
      pages.set(view, {ready, run:meta.run, cursor:data.snapshotSequence, last:live ? {...last} : null,
        revision:JSON.stringify([meta.revision,last?.id,last?.run,last?.text,
        run?.ordinal, run?.providerThreadId])});
      return view;
    }

    async function socketAddress(signal) {
      const {ticket} = await request("/api/auth/websocket-ticket/rpc",{method:"POST",signal});
      if (typeof ticket !== "string" || !ticket || ticket.length > 16384 || /\s/.test(ticket)) fail("access");
      const ws = new URL("/ws",origin);
      ws.protocol = ws.protocol === "https:" ? "wss:" : "ws:";
      ws.searchParams.set("orchestrationProtocol","2");
      ws.searchParams.set("wsTicket",ticket);
      return ws;
    }

    // Optional live text for one already-visible assistant message. These frames
    // never select a thread, create a review, or change permission to write.
    async function follow(view, signal, update) {
      const page = pages.get(view);
      if (!page?.last || signal.aborted) return;
      const guard = AbortSignal.any([lifetime,signal]);
      const address = await socketAddress(guard);
      if (guard.aborted) return;
      const threadId = view.row.id, last = page.last;
      let sequence = page.cursor, value = last.text;
      return new Promise(resolve => {
        const ws = new WebSocket(address);
        let ended = false;
        const close = () => {
          if (ended) return;
          ended = true;
          guard.removeEventListener("abort", close);
          ws.close();
          resolve();
        };
        guard.addEventListener("abort",close,{once:true});
        ws.onclose = ws.onerror = close;
        ws.onopen = () => {
          if (ended) return;
          try {
            check();
            ws.send(JSON.stringify({_tag:"Request",id:"1",tag:"orchestration.subscribeThread",headers:[],
              payload:{threadId,afterSequence:sequence,eventLogId:log,requestCompletionMarker:true,
                acceptBoundedSnapshot:true,acceptTextDeltas:true}}));
          } catch { close(); }
        };
        ws.onmessage = ({data}) => {
          if (ended || guard.aborted) return;
          try {
            check();
            const rpc = JSON.parse(data);
            if (rpc._tag === "Pong") return;
            if (rpc._tag !== "Chunk" || String(rpc.requestId) !== "1" || !Array.isArray(rpc.values)) return close();
            for (const change of rpc.values) {
              if (change.kind === "synchronized") {
                // T3 leaves the id out when our requested log still matches.
                if (change.eventLogId !== undefined && change.eventLogId !== log) return close();
                continue;
              }
              if (!Number.isSafeInteger(change.sequence)) return close();
              // HTTP caught up first. Its text, not this socket's old delta
              // base, is now authoritative. Continue with bounded reads.
              if (sequence < newest.get(threadId)?.cursor) return close();
              if (change.sequence <= sequence) continue;
              sequence = change.sequence;
              let next;
              if (change.kind === "text-delta") {
                if (!(change.target === "message" && change.id === last.id) &&
                    !(change.target === "turn-item" && change.id === last.item)) continue;
                if ((change.threadId !== undefined && change.threadId !== threadId) ||
                    (change.runId !== undefined && change.runId !== last.run) ||
                    (change.eventLogId !== undefined && change.eventLogId !== log) ||
                    (change.mirrorItemId !== undefined && change.mirrorItemId !== last.item) ||
                    change.offset !== value.length || typeof change.chunk !== "string") return close();
                next = value + change.chunk;
              } else if (change.kind === "event") {
                const e = change.event, m = e.payload;
                if (e.threadId !== threadId) return close();
                if (e.type === "run.updated" && m.status !== "running") return close();
                if (!(e.type === "message.updated" && m.role === "assistant" && m.id === last.id) &&
                    !(e.type === "turn-item.updated" && m.type === "assistant_message" &&
                      m.id === last.item && m.messageId === last.id)) continue;
                if (m.threadId !== threadId || m.runId !== last.run || m.textOmitted || m.notification ||
                    m.workflowScript || m.idleCompaction ||
                    typeof m.text !== "string") return close();
                next = m.text;
              } else return close();
              newest.set(threadId,{cursor:sequence,live:true});
              if (next !== value) update(value = next);
              if (change.done) return close();
            }
            if (!ended) ws.send(JSON.stringify({_tag:"Ack",requestId:rpc.requestId}));
          } catch { close(); }
        };
      });
    }

    function prepare(view, text) {
      check();
      if (!writable) fail("read");
      const meta = pages.get(view);
      if (submitting || !meta?.ready) fail("changed");
      if (typeof text !== "string" || !text.trim() || text.length > 20000 || text.includes("\0")) fail("text");
      const draft = Object.freeze({row:view.row, text:text.trim(), expires:Date.now()+60000});
      drafts.set(draft,meta);
      return draft;
    }
    function cancel(draft) { drafts.delete(draft); }
    async function confirm(draft, signal) {
      check();
      const expected = drafts.get(draft);
      drafts.delete(draft);
      if (!expected || submitting || draft.expires <= Date.now()) fail("changed");
      const guard = signal ? AbortSignal.any([lifetime,signal]) : lifetime;
      if (guard.aborted) fail("changed");
      const {row,text} = draft;
      submitting = true;
      let release, written = false;
      try {
        const commandId = await turnKey(host.environmentId,row.id,expected.run);
        const messageId = crypto.randomUUID();
        const command = {type:"message.dispatch",commandId,threadId:row.id,messageId,text,
          createdBy:"user",creationSource:"web",attachments:[],dispatchMode:{type:"start_immediately"}};
        // Storage can be blocked by another tab. Acquire first, re-check
        // permissions, then re-read the actual target immediately before send.
        release = await reserve(commandId);
        if (!release) fail("duplicate");
        check();
        if (guard.aborted || draft.expires <= Date.now()) fail("changed");
        await verify();
        const ws = await socketAddress(guard);
        const sequence = await dispatch(ws,guard,async valid => {
          const next = (await list(guard)).threads.find(t => t.id === row.id && t.projectId === row.projectId);
          if (!next || rows.get(next).idle !== true) fail("changed");
          const latest = pages.get(await chat(next, guard));
          if (!latest.ready || expected.revision !== latest.revision || !valid() || draft.expires <= Date.now()) fail("changed");
          check();
        },command);
        written = true;
        // T3 may acknowledge a duplicate command. Check our own message, not
        // just the sequence, before clearing the person's draft.
        try {
          const after = await readThread(row.id);
          snapshot(after,row.id);
          const p = after.projection;
          if (after.snapshotSequence >= sequence && p.thread.id === row.id && p.thread.projectId === row.projectId &&
              p.thread.createdAt === row.createdAt && visible(p).messages.some(m => m.id === messageId && m.role === "user" && m.text === text))
            return "confirmed";
        } catch { /* an unreadable receipt is not a rejected message */ }
        fail("uncertain");
      } catch (e) {
        // dispatch() classifies every error from socket.send onwards as
        // uncertain. A lost receipt must never give another tab a second try.
        if (!written && e.code !== "uncertain" && typeof release === "function") {
          try { await release(); } catch { fail("storage"); }
        }
        throw e;
      } finally { submitting = false; }
    }

    function sameTurn(a, b) {
      return !!pages.get(a) && pages.get(a).revision === pages.get(b)?.revision;
    }
    function sameRow(a,b) {
      const first = rows.get(a), second = rows.get(b);
      return !!first && !!second && first.revision === second.revision && first.idle === second.idle;
    }
    function sameActive(a,b) {
      const first = rows.get(a), second = rows.get(b);
      return !!first?.active && first.active === second?.active && first.key === second.key;
    }
    return Object.freeze({label:host.label, origin, write:writable, list, chat, follow,
      sameTurn, sameRow, sameActive, prepare, cancel, confirm, close});
  }

  globalThis.WaitdeckT3 = Object.freeze({
    localOption:link => parseLink(link).local ?? null,
    destination:(link, useHere) => pairing(link,useHere).origin,
    connect,
  });
})();
