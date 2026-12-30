// A short lease between two inbox reads. Only committed, visible chat text
// crosses the wire. The browser never supplies a database path or a native ID.
import { createHash } from "node:crypto";

export const streamType = "application/x-ndjson";
export const pageTag = body => '"' + createHash("sha256").update(body).digest("base64url") + '"';

// Only use a suffix if replaying that one edit reproduces the entire page.
// A rewrite, moderation, rollback, new author or change of page is a snapshot.
function frame(page, previous, etag, body) {
  const {key} = page;
  const old = previous?.messages.at(-1), last = page.messages.at(-1);
  if (old?.role === "assistant" && old.streaming && last?.id === old.id &&
      last.text.length > old.text.length && last.text.startsWith(old.text)) {
    const messages = previous.messages.with(-1,{...old,text:last.text});
    if (JSON.stringify({...previous,messages}) === body)
      return {key,etag,id:last.id,add:last.text.slice(old.text.length)};
  }
  return {key,etag,page};
}

export function streamChat(res, {headers, page, etag, known, read, active}) {
  const {key} = page;
  const send = record => res.write(JSON.stringify(record)+"\n");
  res.writeHead(200,{...headers,"Content-Type":streamType+"; charset=utf-8"});
  send(known === etag ? {key,etag} : {key,etag,page});
  const timer = setInterval(() => {
    if (!active()) return res.end();
    if (res.writableNeedDrain) return; // sample the newest value when the browser catches up
    try {
      const next = read(page);
      if (next === undefined) return;
      if (next === false) return res.end();
      if (!next) return res.end(JSON.stringify({key,error:"changed"})+"\n");
      const body = JSON.stringify(next), tag = pageTag(body);
      if (tag !== etag) {
        send(frame(next,page,tag,body));
        page = next;
        etag = tag;
      }
    } catch { res.end(JSON.stringify({key,error:"unreadable"})+"\n"); }
  },40);
  // Even an abandoned tab can't leave an unbounded reader or queue of updates.
  const expiry = setTimeout(() => res.writableNeedDrain ? res.destroy() : res.end(),5000);
  res.once("close",() => { clearInterval(timer); clearTimeout(expiry); });
}
