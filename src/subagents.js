// An outside client can create a top-level T3 thread, not native lineage.
// A launch is a separate capability. Never send text to a parent as fallback.
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { followWorker, promptHash } from "./adapters/t3.js";
import { buildState, revisionOf, within } from "./state.js";
import { replyClaimed } from "./sent-marks.js";

const hash = (...values) => createHash("sha256").update(JSON.stringify(values)).digest("base64url");
const owner = s => hash(s.place.environmentId, s.place.projectId, s.nativeId);
const slot = s => owner(s) + "." + hash(s.place.lastRun);
const isRoot = s => s.harness === "t3" && !s.parentId && s.place?.projectId && s.place.environmentId;
const name = /^[\w-]{43}\.[\w-]{43}$/;
const format = /^(Waitdeck-[a-f0-9]{16}) ([\w-]{43})$/;
const nonce = () => randomBytes(24).toString("base64url");
const disabled = [409, {error:"changed"}];
const bad = [400, {error:"bad_request"}];
const TTL = 90_000;

// Each mark is exclusive and permanent for this source turn. A crash may
// leave an incomplete mark. That must never count as permission to retry.
function directory(env, create = false) {
  let path = env.home;
  for (const part of [".waitdeck","subagents"]) {
    path = join(path, part);
    if (create) try { mkdirSync(path,{mode:0o700}); }
    catch (e) { if (e.code !== "EEXIST") throw e; }
    const st = lstatSync(path,{throwIfNoEntry:false});
    if (!st && !create) return null;
    if (!st?.isDirectory() || (process.getuid && (st.uid !== process.getuid() || st.mode & 0o022)))
      throw new Error("Unsafe receipt folder");
  }
  return path;
}

function read(path) {
  try {
    const st = lstatSync(path);
    if (st.isFile() && st.size <= 100) return readFileSync(path,"utf8");
  } catch { /* incomplete receipt */ }
  return "";
}

export function workerClaimed(env, s) {
  if (!isRoot(s)) return false;
  const dir = directory(env);
  return !!dir && !!lstatSync(join(dir,slot(s)), {throwIfNoEntry:false});
}

export function hasWorkerHistory(env, s) {
  if (!isRoot(s)) return false;
  const dir = directory(env), prefix = owner(s) + ".";
  return !!dir && readdirSync(dir).some(f => f.startsWith(prefix) && name.test(f));
}

export function workerLinks(env, sessions) {
  const links = {byParent:new Map(), byWorker:new Map(), receipts:new Map()};
  if (!sessions.some(isRoot)) return links;
  try {
    const dir = directory(env);
    if (!dir) return links;
    const roots = sessions.filter(isRoot), parents = new Map(roots.map(s => [owner(s),s]));
    const targets = new Map(roots.map(s => [hash(s.nativeId),s]));
    const claims = [];
    for (const file of readdirSync(dir)) {
      if (!name.test(file)) continue;
      const parent = parents.get(file.split(".")[0]);
      if (!parent) continue;
      const path = join(dir,file);
      const [,tag,prompt] = format.exec(read(path)) ?? [];
      const receipt = {status:"check",tag};
      if (slot(parent) === file) links.receipts.set(parent.id,receipt);
      const worker = tag && targets.get(read(path+".id"));
      if (worker) followWorker(worker);
      // The title is a human lookup hint, never a join key.
      if (!worker || worker.id === parent.id || worker.place.projectId !== parent.place.projectId ||
          worker.place.environmentId !== parent.place.environmentId || worker.place.firstPrompt !== prompt) continue;
      claims.push({parent,worker,receipt});
    }
    const children = new Set(), repeated = new Set();
    for (const {worker} of claims) {
      if (children.has(worker.id)) repeated.add(worker.id);
      children.add(worker.id);
    }
    for (const {parent,worker,receipt} of claims) {
      if (repeated.has(worker.id) || children.has(parent.id)) continue;
      Object.assign(receipt,{status:"linked",id:worker.id});
      links.byWorker.set(worker.id,parent.id);
      if (!links.byParent.has(parent.id)) links.byParent.set(parent.id,[]);
      // The project default may be another worktree. Keep the actual link
      // but never credit a verification of files there to this checkout.
      const sameTree = parent.cwd && worker.cwd === parent.cwd &&
        (!parent.branch || !worker.branch || worker.branch === parent.branch);
      links.byParent.get(parent.id).push({...worker,parentId:parent.id,reports:sameTree ? worker.reports : []});
    }
  } catch { links.failed = true; }
  return links;
}

function signature(s) {
  return hash(s.id, s.title, s.cwd, s.branch, s.place.environmentId, s.place.projectId, s.place.projectName,
    s.place.groupId, s.place.groupName, s.place.lastRun, s.place.launchProfile, s.place.firstPrompt,
    s.turns?.at(-1)?.asked, revisionOf(s));
}

function available(s, raw) {
  return isRoot(raw) && raw.place.launchProfile && raw.place.lastRun && !s.workerOf && !s.workerBusy && !s.closed &&
    s.state === "done" && s.reply === "now" && !s.stopped && !s.queued && !s.pendingSteer && !s.activeHelpers &&
    !s.coach?.collisions.length && !s.coach?.input && !s.coach?.permission &&
    !s.children.some(c => !["done","error"].includes(c.state));
}

// Never expose profile ids, run ids, command arguments or receipt hashes.
export function describeWorkers(state, sessions, links, enabled) {
  if (enabled) state.subagentsEnabled = true;
  const originals = new Map(sessions.map(s => [s.id,s]));
  for (const s of state.sessions) {
    if (s.harness !== "t3") continue;
    const raw = originals.get(s.id), receipt = links.receipts.get(s.id);
    if (receipt) s.launch = {receipt};
    else if (enabled && !links.failed && available(s,raw)) {
      const {root,model} = raw.place.launchProfile;
      s.launch = {root,model,key:hash(signature(raw),s.trace?.stamp,s.children)};
    }
  }
  return state;
}

export function launcher({env,adapter,run,alive,refresh}) {
  const tickets = new Map();
  async function current({id,rev,key}) {
    const sessions = await within(adapter.listFresh(env),15_000);
    const links = workerLinks(env,sessions);
    const state = describeWorkers(buildState({sessions,now:env.now(),links}),sessions,links,true);
    const shown = state.sessions.find(s => s.id === id);
    if (!shown?.launch?.key || shown.launch.key !== key || shown.rev !== rev) return;
    const raw = sessions.find(s => s.id === id);
    if (replyClaimed(env,raw)) return;
    return {raw,shown,sessions,linked:links.byParent.get(id)};
  }
  async function prepare(data) {
    const {id,rev,key,text} = data;
    if (Object.keys(data).length !== 5 || ![id,rev,key,text].every(x => typeof x === "string" && x.trim()) ||
        !text.isWellFormed() || text.includes("\0") || text.length > 20000 || /\bdelegate_task\b/i.test(text)) return bad;
    const target = await current(data);
    if (!target || tickets.size >= 100) return disabled;
    const {root,model} = target.shown.launch;
    const trace = target.shown.trace;
    if (text.includes("WD1-") && (!trace?.version || target.raw.cwd !== root ||
        globalThis.WaitdeckCoach.reference(text) !== "WD1-"+trace.task+"."+trace.version)) return disabled;
    const ticket = nonce(), tag = "Waitdeck-" + randomBytes(8).toString("hex");
    tickets.set(ticket,{id,rev,key,text,tag,at:env.now()});
    setTimeout(() => tickets.delete(ticket),TTL).unref();
    return [200,{run,ticket,tag,root,model}];
  }
  async function start({ticket,...rest},socket) {
    if (Object.keys(rest).length !== 1 || typeof ticket !== "string") return bad;
    const job = tickets.get(ticket);
    if (!job) return disabled;
    tickets.delete(ticket); // consume before the first await, including failed checks
    const fresh = () => env.now() >= job.at && env.now() - job.at < TTL;
    const target = fresh() && await current(job);
    if (!target) return disabled;
    const {raw} = target, {tag,text} = job;
    const last = await within(adapter.read(env,raw.nativeId,{requireIdle:true,linked:target.linked}),15_000);
    if (!last?.place || last.reply !== "now" || signature(last) !== signature(raw) ||
        socket.destroyed || !alive() || !fresh()) return disabled;
    const path = join(directory(env,true),slot(raw));
    const mark = (file,value) => writeFileSync(file,value,{mode:0o600,flag:"wx",flush:true});
    try { mark(path,tag+" "+promptHash(text)); }
    catch { return disabled; }
    // A native request claims its reply first and checks for our mark second.
    // Neither direction can miss the other in the gap between check and claim.
    if (replyClaimed(env,raw)) return disabled;
    try {
      const id = await adapter.startWorker(env,raw,tag,text);
      if (id && !target.sessions.some(s => s.nativeId === id)) {
        mark(path+".id",hash(id));
        return [200,{result:"created",tag}];
      }
    } catch { /* The CLI may already have submitted the task. */ }
    return [200,{result:"check",tag}];
  }
  return async (kind,data,socket) => {
    if (data?.run !== run) return disabled;
    try { return await (kind === "prepare" ? prepare(data) : start(data,socket)); }
    catch { return disabled; }
    finally { refresh(); }
  };
}
