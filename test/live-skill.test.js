import assert from "node:assert/strict";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { installSkill } from "../src/live/skill.js";

const RUN = "0123456789abcdef01234567";
const NAME = "waitdeck-012345";

function world(t, { run = RUN } = {}) {
  const base = mkdtempSync(join(tmpdir(), "waitdeck skill ñ-"));
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const claudeHome = join(base, "perfil é 日本 con espacios");
  mkdirSync(claudeHome);
  // Never created: the module only writes these two paths down.
  const hook = join(base, "a b # c: {d} 'e' 🚀", "hook.js");
  const descriptor = join(base, "- [x] & *y %PATH% $HOME", "live.json");
  const skills = join(claudeHome, "skills");
  const folder = join(skills, NAME);
  return { base, skills, folder, file: join(folder, "SKILL.md"), options: { claudeHome, run, hook, descriptor } };
}

// The frontmatter keeps every free string as a JSON scalar, which YAML reads the same way.
function read(file) {
  const text = readFileSync(file, "utf8");
  assert.ok(!text.includes("\r"));
  const [, front, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  return { front: front.split("\n"), body };
}
const scalar = (line, before) => {
  assert.ok(line.startsWith(before), line);
  return JSON.parse(line.slice(before.length));
};

function hookOf(front) {
  const at = front.indexOf("hooks:");
  assert.deepEqual(front.slice(at, at + 4), ["hooks:", "  Stop:", "    - hooks:", "        - type: command"]);
  assert.equal(front[at + 5], "          args:");
  assert.equal(front[at + 8], "          timeout: 330");
  assert.equal(front.length, at + 9);
  return {
    command: scalar(front[at + 4], "          command: "),
    args: [scalar(front[at + 6], "            - "), scalar(front[at + 7], "            - ")],
  };
}

test("writes one skill that the person invokes, with a Stop hook in exec form", (t) => {
  const w = world(t);
  const skill = installSkill(w.options);
  assert.equal(skill.name, NAME);
  assert.deepEqual(readdirSync(w.skills), [NAME]);
  assert.deepEqual(readdirSync(w.folder), ["SKILL.md"]);
  const { front, body } = read(w.file);
  assert.equal(front[0], `name: ${NAME}`);
  assert.ok(scalar(front[1], "description: ").length > 20);
  assert.equal(front[2], "disable-model-invocation: true");
  assert.equal(front[3], "hooks:");
  assert.deepEqual(hookOf(front), { command: process.execPath, args: [w.options.hook, w.options.descriptor] });
  assert.ok(body.includes(`/${NAME}`));
  // Loading the skill proves nothing: Waitdeck may have been killed and left it behind.
  assert.match(body, /Never say that it is linked or connected/);
  assert.doesNotMatch(body, /confirm[^.]*that the session is linked/);
  assert.ok(!body.includes("$") && !body.includes("!`"));
  assert.ok(!body.includes(w.base) && !body.includes(RUN));
  assert.ok(!readFileSync(w.file, "utf8").includes(RUN));
  skill.close();
});

test("characters that YAML could read differently are escaped", (t) => {
  const w = world(t);
  const odd = join(w.base, "a\u0085b\u2028c\u2029d\u007fe\ufeff", "hook.js");
  const skill = installSkill({ ...w.options, hook: odd });
  assert.ok(!/[\u007f-\u009f\u2028\u2029\ufeff]/.test(readFileSync(w.file, "utf8")));
  assert.equal(hookOf(read(w.file).front).args[0], odd);
  skill.close();
});

test("refuses bad arguments and creates nothing", (t) => {
  const w = world(t);
  for (const run of [undefined, "", RUN.slice(1), `${RUN}0`, RUN.toUpperCase(), `${RUN.slice(0, 23)}g`, "../".repeat(8)])
    assert.throws(() => installSkill({ ...w.options, run }), TypeError);
  for (const key of ["claudeHome", "hook", "descriptor"])
    for (const value of [undefined, 1, "", "relative/path", join(w.base, "a\nb"), join(w.base, "a\0b"), join(w.base, "\ud800"), `${w.base}/\${CLAUDE_PROJECT_DIR}/x`])
      assert.throws(() => installSkill({ ...w.options, [key]: value }), TypeError, `${key}: ${String(value)}`);
  assert.equal(existsSync(w.skills), false);
  assert.throws(() => installSkill({ ...w.options, claudeHome: join(w.base, "missing") }));
  assert.equal(existsSync(join(w.base, "missing")), false);
});

test("never takes over a folder or a file that is already there", async (t) => {
  const w = world(t);
  mkdirSync(w.folder, { recursive: true });
  assert.throws(() => installSkill(w.options), { code: "EEXIST" });
  assert.deepEqual(readdirSync(w.folder), []);
  writeFileSync(w.file, "mine");
  assert.throws(() => installSkill(w.options), { code: "EEXIST" });
  assert.equal(readFileSync(w.file, "utf8"), "mine");
  await rm(w.folder, { recursive: true });
  writeFileSync(w.folder, "a file");
  assert.throws(() => installSkill(w.options));
  assert.equal(readFileSync(w.folder, "utf8"), "a file");
});

test("close removes its file and folder, keeps the rest, and can be repeated", (t) => {
  const w = world(t);
  const other = join(w.skills, "other", "SKILL.md");
  mkdirSync(join(w.skills, "other"), { recursive: true });
  writeFileSync(other, "not ours");
  const skill = installSkill(w.options);
  skill.close();
  skill.close();
  assert.deepEqual(readdirSync(w.skills), ["other"]);
  assert.equal(readFileSync(other, "utf8"), "not ours");

  const again = installSkill(w.options);
  skill.close();
  assert.ok(existsSync(w.file), "an old handle does not remove a new skill");
  again.close();
});

test("the shared skills folder stays, even when empty", (t) => {
  const w = world(t);
  installSkill(w.options).close();
  assert.deepEqual(readdirSync(w.skills), []);
});

test("close keeps a skill that somebody edited or replaced", (t) => {
  const w = world(t);
  const skill = installSkill(w.options);
  const written = readFileSync(w.file, "utf8");
  writeFileSync(w.file, `${written}more\n`);
  skill.close();
  assert.equal(readFileSync(w.file, "utf8"), `${written}more\n`);

  // Same bytes in another file: still not ours.
  writeFileSync(w.file, written);
  linkSync(w.file, join(w.base, "held"));
  writeFileSync(join(w.base, "copy"), written);
  renameSync(join(w.base, "copy"), w.file);
  skill.close();
  assert.equal(readFileSync(w.file, "utf8"), written);
});

test("close keeps other files in its folder", (t) => {
  const w = world(t);
  const skill = installSkill(w.options);
  writeFileSync(join(w.folder, "notes.md"), "mine");
  skill.close();
  skill.close();
  assert.deepEqual(readdirSync(w.folder), ["notes.md"]);
});

test("close does not mind a file or folder already gone", async (t) => {
  const w = world(t);
  const skill = installSkill(w.options);
  unlinkSync(w.file);
  skill.close();
  assert.equal(existsSync(w.folder), false);
  const second = installSkill(w.options);
  await rm(w.skills, { recursive: true });
  second.close();
  second.close();
});

// A junction needs no special rights on Windows; on Unix the type is ignored.
const link = (target, path) => symlinkSync(target, path, "junction");

test("refuses a linked Claude folder or skills folder", (t) => {
  const w = world(t);
  const elsewhere = join(w.base, "elsewhere");
  mkdirSync(elsewhere);
  link(elsewhere, w.skills);
  assert.throws(() => installSkill(w.options), /link/);
  const home = join(w.base, "linked home");
  link(elsewhere, home);
  assert.throws(() => installSkill({ ...w.options, claudeHome: home }), /link/);
  assert.deepEqual(readdirSync(elsewhere), []);
});

for (const level of ["claudeHome", "skills", "folder"]) {
  test(`close removes nothing when ${level} was swapped for a link`, (t) => {
    const w = world(t);
    const skill = installSkill(w.options);
    const path = level === "claudeHome" ? w.options.claudeHome : w[level];
    const moved = join(w.base, "moved");
    renameSync(path, moved);
    link(moved, path);
    skill.close();
    assert.ok(lstatSync(path).isSymbolicLink());
    assert.ok(existsSync(w.file));
  });
}

test("close keeps a link put where its file was", (t) => {
  const w = world(t);
  const skill = installSkill(w.options);
  const elsewhere = join(w.base, "elsewhere");
  mkdirSync(elsewhere);
  unlinkSync(w.file);
  link(elsewhere, w.file);
  skill.close();
  assert.ok(lstatSync(w.file).isSymbolicLink());
});

test("close keeps a folder that replaced its own", (t) => {
  const w = world(t);
  const skill = installSkill(w.options);
  renameSync(w.folder, join(w.base, "moved"));
  mkdirSync(w.folder);
  skill.close();
  assert.ok(existsSync(w.folder));
  assert.ok(existsSync(join(w.base, "moved", "SKILL.md")));
});
