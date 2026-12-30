// A disposable projection with the columns used by Waitdeck, never T3's own store.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const P = "orchestration_v2_projection_";

export function database(env) {
  const folder = join(env.home, ".t3", "userdata");
  mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(join(folder, "statev2.sqlite"));
  db.exec("PRAGMA journal_mode = WAL");
  db.exec([
    ["projection_projects", "project_id,title,workspace_root"],
    [P + "threads", "thread_id,project_id,title,created_at,updated_at,archived_at,deleted_at,payload_json"],
    [P + "runs", "thread_id,run_id,ordinal,status,requested_at,completed_at,payload_json"],
    [P + "messages", "thread_id,message_id,run_id,role,created_at,payload_json"],
    [P + "subagents", "thread_id,status,started_at"],
    [P + "runtime_requests", "thread_id,kind,status,created_at"],
    [P + "plans", "thread_id,run_id,payload_json"],
    [P + "turn_items", "thread_id,run_id,type,updated_at,payload_json,status GENERATED ALWAYS AS (json_extract(payload_json, '$.status'))"],
  ].map(([table, columns]) => "CREATE TABLE " + table + " (" + columns + ")").join(";\n"));
  const insert = (table, ...values) =>
    db.prepare("INSERT INTO " + table + " VALUES (" + values.map(() => "?").join(",") + ")").run(...values);
  return { db, insert, folder };
}
