// Read the projection, never the provider's raw log. The inbox deliberately
// groups short replies. A chat must preserve each visible message instead.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { cut, iso, modelName, requestText } from "./util.js";

const P = "orchestration_v2_projection_";
const digest = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("base64url").slice(0,24);
const SIZE = 32, MAX_TEXT = 20_000, MAX_PAGE = 80_000;

// Bind a read to the same environment, checkout, project, thread and lineage.
// Renames and incoming messages are not changes of destination.
export function chatStamp(row, p, environment, root) {
  if (!row.thread_id || (p.projectId != null && row.project_id != null && p.projectId !== row.project_id) ||
      ["side_chat","side"].includes(p.lineage?.relationshipToParent)) return null;
  return digest(environment, row.thread_id, row.created_at, row.project_id, p.projectId,
    p.group?.id, p.worktreePath || root, p.branch, p.lineage?.relationshipToParent, p.lineage?.parentThreadId);
}

// Register only threads that this instance actually presents. A linked worker
// has its own top-level entry. An unnamed helper count is never an address.
export function registerChats(state, sessions) {
  const sources = new Map(), byId = new Map(sessions.filter(s => s.harness === "t3").map(s => [s.id,s]));
  for (const root of state.sessions) {
    if (root.harness !== "t3") continue;
    const owner = byId.get(root.id);
    if (!owner?.place?.chatStamp || owner.parentId) continue;
    for (const entry of [root, ...root.children]) {
      if (entry.linked) continue;
      const chain = [], seen = new Set();
      for (let s = byId.get(entry.id); s?.place?.chatStamp && !seen.has(s.id); s = byId.get(s.parentId)) {
        if (s.place.chatProject !== owner.place.chatProject || s.place.environmentId !== owner.place.environmentId) break;
        seen.add(s.id);
        chain.push(s);
        if (s !== owner) continue;
        const scope = chain.map(v => v.place.chatStamp);
        entry.chatKey = digest(state.run, scope);
        if (entry === root) {
          // Stable across restarts. The tab can keep drafts for the same
          // destination without persisting an access key or a directory name.
          entry.chatScope = digest("draft",scope);
          const last = owner.place.chatLast;
          if (last) entry.chatLast = digest(entry.chatKey,last.message_id,last.n);
        }
        sources.set(entry.chatKey,chain);
        break;
      }
    }
  }
  return sources;
}

// Both the summary and the conversation must apply the same visibility
// rules. An excluded continuation is never a question for the person.
export const chatFields =
  "json_extract(m.payload_json,'$.createdBy') author, json_extract(m.payload_json,'$.visibility') visibility, " +
  "json_extract(m.payload_json,'$.sourceThreadId') source, json_extract(m.payload_json,'$.senderThreadId') sender, " +
  "(json_extract(m.payload_json,'$.scheduledTaskId') IS NOT NULL OR json_extract(m.payload_json,'$.idleCompaction') IS NOT NULL) automatic, " +
  "substr(json_extract(m.payload_json,'$.text'),1,20001) text ";

export function chatMessage(row, tid, parent) {
  if (row.visibility && row.visibility !== "local" || row.source && row.source !== tid ||
      row.author === "system" || row.automatic || typeof row.text !== "string") return null;
  let role = row.role, text = row.text;
  if (role === "user") {
    if (row.author === "agent" && row.sender && parent === "t3:" + row.sender) role = "task";
    else if (row.sender || (row.author && row.author !== "user")) return null;
    if (/(?:^|\n)[ \t]*<scheduled-task\b/i.test(text)) return null;
    text = requestText(text.replace(/^[ \t]*\[Attached (?:image|file) "[^\n]*" is saved at:[^\n]*\][ \t]*\r?\n?/gmi,""),
      {hideScheduled:true});
    // Attached context is carried next to the prompt, not written by the person.
    const extra = text.search(/(?:^|\n)[ \t]*(?:<(?:t3_context|environment_context|system-reminder|instructions|user_instructions)\b|# AGENTS\.md instructions|\[Attached (?:image|file) ")/i);
    if (extra >= 0) text = text.slice(0,extra).trimEnd();
    if (/^(?:Context handoff \(|\[T3 Code:|<scheduled-task\b|# AGENTS\.md instructions|\/compact(?:\s|$))/i.test(text)) return null;
  } else if (row.sender || (row.author && row.author !== "agent") || row.status === "queued") return null;
  if (!text.trim()) return null;
  return {role,text};
}

function visible(row, session, key) {
  const message = chatMessage(row,session.nativeId,session.parentId);
  if (!message) return null;
  const {role,text} = message;
  const model = role === "assistant" && typeof row.model === "string" && row.model.length < 160 && modelName(row.model);
  return { id:digest(key,row.message_id,row.n), role, at:iso(row.created_at), text:cut(text,MAX_TEXT),
    ...(role === "assistant" && row.streaming === 1 && {streaming:true}),
    ...(model && {model}), ...(text.length > MAX_TEXT && {cut:true}), ...(row.status === "queued" && {queued:true}) };
}

const cursor = (key,row) => row.n + "." + digest(key, row.n, row.message_id, row.created_at);

// Only the latest visible message is live. Reconcile earlier edits on the
// next inbox read. Null asks for a full page, undefined means no change.
function changeAtEnd(page, message) {
  const prior = page.messages.at(-1);
  if (!prior || !isDeepStrictEqual({...message,text:prior.text},prior)) return null;
  if (message.text === prior.text) return;
  if (!prior.streaming || !message.text.startsWith(prior.text)) return null;
  const messages = page.messages.with(-1,message);
  if (messages.reduce((n,m)=>n+m.text.length,0) > MAX_PAGE) return null;
  return {...page,messages};
}

export function readChatPage(db, environment, chain, key, before, previous) {
  const check = db.prepare("SELECT t.thread_id,t.project_id,t.created_at,t.payload_json,p.workspace_root FROM " +
    P + "threads t LEFT JOIN projection_projects p ON p.project_id=coalesce(t.project_id,json_extract(t.payload_json,'$.projectId')) " +
    "WHERE t.thread_id=? AND t.deleted_at IS NULL");
  for (const s of chain) {
    const row = check.get(s.nativeId);
    if (!row || chatStamp(row,JSON.parse(row.payload_json),environment,row.workspace_root) !== s.place.chatStamp) return null;
  }
  const session = chain[0], tid = session.nativeId;
  let boundary;
  if (before) {
    boundary = db.prepare("SELECT rowid n, message_id, created_at FROM " + P +
      "messages WHERE thread_id=? AND rowid=?").get(tid,before.split(".")[0]);
    if (!boundary || cursor(key,boundary) !== before) return null;
  }
  // Sort just the keys, not thousands of JSON blobs. Bound even a page of
  // hidden items. Messages arriving at the same instant keep insertion order.
  const ids = db.prepare("SELECT rowid n, message_id, created_at FROM " + P +
    "messages WHERE thread_id=? AND role IN ('user','assistant') " +
    (before ? "AND (created_at,rowid)<(?,?) " : "") +
    "ORDER BY created_at DESC,rowid DESC LIMIT 97").iterate(tid,...(before ? [boundary.created_at,boundary.n] : []));
  const read = db.prepare("SELECT m.role, r.status, json_extract(r.payload_json,'$.modelSelection.model') model, " +
    "json_extract(m.payload_json,'$.streaming') streaming, " + chatFields + "FROM " + P + "messages m LEFT JOIN " + P +
    "runs r ON r.thread_id=m.thread_id AND r.run_id=m.run_id " +
    "WHERE m.thread_id=? AND m.rowid=? AND r.status IS NOT 'rolled_back'");
  const messages = [];
  let size = 0, count = 0, last, more = false;
  for (const row of ids) {
    if (++count > 96) { more = true; break; }
    const data = read.get(tid,row.n);
    const message = data && visible({...row,...data},session,key);
    if (message) {
      if (!messages.length && previous) {
        const change = changeAtEnd(previous,message);
        if (change !== null) return change;
      }
      if (messages.length === SIZE || size + message.text.length > MAX_PAGE) { more = true; break; }
      messages.push(message);
      size += message.text.length;
    }
    last = row;
  }
  return { key, messages:messages.reverse(), before:more ? cursor(key,last) : null };
}
