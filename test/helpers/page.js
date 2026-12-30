// Runs the real ui/ scripts on a page made of plain objects: just enough DOM for them, so the tests need no browser.
import vm from "node:vm";
import { readFileSync } from "node:fs";

const load = (f) => [f, readFileSync(new URL(`../../ui/${f}`, import.meta.url), "utf8")];
const scripts = ["i18n.js", "reply.js", "../src/core/coach.js", "../src/core/catalog.js", "guide-words.js", "guide.js", "first.js", "explorer.js", "chat.js", "app.js"].map(load);

class Node {
  parentNode = null; childNodes = [];
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n.top === true; }
  get nextSibling() { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) + 1] ?? null : null; }
  remove() { const p = this.parentNode; if (p) p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentNode = null; }
}
class Text extends Node { nodeType = 3; nodeName = "#text"; constructor(data) { super(); this.data = data; } get textContent() { return this.data; } }
class Element extends Node {
  nodeType = 1; attrs = new Map(); value = "";
  constructor(tag, doc) {
    super(); this.nodeName = tag.toUpperCase(); this.doc = doc;
    this.style = { cssText: "", setProperty(p, v) { this.cssText += `${p}:${v};`; } };
    this.dataset = new Proxy({}, { get: (_, k) => this.attrs.get(`data-${k}`), set: (_, k, v) => (this.attrs.set(`data-${k}`, String(v)), true) });
  }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  hasAttribute(n) { return this.attrs.has(n); }
  getAttribute(n) { return this.attrs.get(n) ?? null; }
  setAttribute(n, v) { this.attrs.set(n, String(v)); }
  removeAttribute(n) { this.attrs.delete(n); }
  get className() { return this.attrs.get("class") ?? ""; }
  set className(v) { this.attrs.set("class", v); }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get nextElementSibling() { return this.nextSibling; }
  listeners = {};
  addEventListener(name, fn) { this.listeners[name] = fn; }
  replaceChildren(...kids) { for (const k of [...this.childNodes]) k.remove(); this.append(...kids); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(""); }
  set textContent(v) { this.childNodes = []; this.append(v); }
  append(...kids) { for (const k of kids) this.insertBefore(typeof k === "string" ? new Text(k) : k, null); }
  insertBefore(n, ref) { n.remove(); this.childNodes.splice(ref ? this.childNodes.indexOf(ref) : this.childNodes.length, 0, n); n.parentNode = this; }
  matches(sel) {
    return sel.split(",").some((one) => {
      const [last, ...up] = one.trim().split(/\s+/).reverse();
      if (!this.is(last)) return false;
      let n = this;
      for (const s of up) { do n = n.parentNode; while (n?.is && !n.is(s)); if (!n?.is) return false; }
      return true;
    });
  }
  is(simple) {
    const [, tag, rest] = /^([\w-]*)(.*)$/.exec(simple);
    if (tag && this.nodeName !== tag.toUpperCase()) return false;
    return [...rest.matchAll(/\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:="?([^\]"]*)"?)?\]/g)].every(([, cls, id, attr, v]) =>
      cls ? this.className.split(" ").includes(cls) : id ? this.attrs.get("id") === id : v === undefined ? this.attrs.has(attr) : this.attrs.get(attr) === v);
  }
  closest(sel) { let n = this; while (n && !n.matches?.(sel)) n = n.parentNode; return n ?? null; }
  querySelectorAll(sel) { return this.children.flatMap((c) => [...(c.matches(sel) ? [c] : []), ...c.querySelectorAll(sel)]); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  focus() { if (!this.attrs.has("disabled")) this.doc.activeElement = this; }
  blur() { this.doc.activeElement = this.doc.body; }
  select() {} scrollIntoView() {} click() { if (!this.disabled) this.listeners.click?.(); }
  getBoundingClientRect() { return { top: 0, bottom: 0 }; }
}

export const storage = (limit = Infinity) => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { if (String(v).length > limit) throw new Error("QuotaExceededError"); m.set(k, String(v)); }, map: m };
};
export const tick = () => new Promise((ok) => setImmediate(ok));
export const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };

/** server(path, body) -> { status, json } or a promise of it; throwing is a dropped connection. */
export function openPage({ server, demo, snapshot, live, session = storage(), local = storage(), clipboard = async () => {}, lang, confirm, timer = setTimeout, hash = "#t=k" }) {
  const heard = {}, around = {}, scriptsAsked = [], doc = { nodeName: "#document", hidden: false, title: "", currentScript: { src: "http://127.0.0.1/i18n.js" }, execCommand: () => false };
  const el = (tag) => new Element(tag, doc);
  doc.createElement = el;
  doc.documentElement = el("html"); doc.documentElement.top = true;
  if (snapshot) doc.documentElement.dataset.snapshot = "";
  if (live) doc.documentElement.dataset.live = "";
  doc.head = { append: (script) => scriptsAsked.push(script) }; // a language on its way: it arrives when the test says so
  doc.body = el("body"); doc.documentElement.append(doc.body);
  for (const id of ["app", "live"]) { const d = el("div"); d.setAttribute("id", id); doc.body.append(d); }
  doc.getElementById = (id) => doc.body.querySelector(`#${id}`);
  doc.addEventListener = (type, f) => { heard[type] = f; };
  doc.activeElement = doc.body;
  let clock = Date.now(), poll = null;
  class Clock extends Date { constructor(...a) { a.length ? super(...a) : super(clock); } static now() { return clock; } }
  const calls = [];
  const world = {
    confirm, AbortController, TextDecoder, ReadableStream,
    document: doc, sessionStorage: session, localStorage: local, WAITDECK_DEMO: demo, console, URL, URLSearchParams, AbortSignal, Date: Clock,
    navigator: { language: lang ?? "en", clipboard: { writeText: (t) => clipboard(t) } }, location: { hash, pathname: "/", search: "" }, history: { replaceState() {} },
    crypto: { randomUUID: () => crypto.randomUUID() }, scrollY: 0, innerHeight: 900, scrollTo() {}, scrollBy() {}, getSelection: () => "", matchMedia: () => ({ matches: false }),
    addEventListener(type, f) { around[type] = f; }, setInterval: (f) => { poll = f; }, setTimeout: timer,
    fetch: async (path, { body, headers, signal } = {}) => {
      const data = body && JSON.parse(body);
      calls.push([path, data]);
      const r = await server(path, data, {headers,signal});
      return { body:r.body, status: r.status ?? 200, headers:{ get:k => r.headers?.[k] }, ok: (r.status ?? 200) < 400, json: async () => { if (r.json === undefined) throw new Error("cut"); return structuredClone(r.json); } };
    },
  };
  vm.createContext(world);
  for (const [name, code] of lang ? scripts.toSpliced(1, 0, load(`lang/${lang}.js`)) : scripts) vm.runInContext(code, world, { filename: name });

  const event = (target, more) => ({ target, detail: 1, repeat: false, prevented: false, preventDefault() { this.prevented = true; }, key: "", ...more });
  const page = {
    doc, session, calls,
    /** The words of a language arrive, or fail to. */
    arrive(code, ok = true) {
      const [script] = scriptsAsked.splice(scriptsAsked.findIndex((s) => s.src.endsWith(`lang/${code}.js`)), 1);
      if (!ok) return script.onerror();
      vm.runInContext(load(`lang/${code}.js`)[1], world); script.onload();
    },
    /** Another tab, or the page around the demo, chooses a language. */
    elsewhere(code) { local.setItem("waitdeck.lang", JSON.stringify(code)); around.storage({ key: "waitdeck.lang" }); },
    sent: () => calls.filter(([p]) => p === "api/send").map(([, b]) => b),
    wait: (ms) => { clock += ms; },
    poll: async () => { poll(); await settle(); },
    visible: async on => { doc.hidden = !on; heard.visibilitychange(); await settle(); },
    find: (sel) => doc.body.querySelector(sel),
    text: () => doc.getElementById("app").textContent,
    act: (name, v) => doc.body.querySelectorAll(`[data-act=${name}]`).find((b) => b.nodeName === "BUTTON" && (v === undefined || b.dataset.v === v || b.dataset.id === v)),
    /** Presses a button as a person would: nothing happens if it is not there or is disabled. */
    press(name, v, detail = 1) {
      const b = page.act(name, v);
      if (!b || b.hasAttribute("disabled")) return false;
      b.focus(); heard.click(event(b, { detail }));
      return true;
    },
    type(sel, text) { const t = page.find(sel); if (t.hasAttribute("readonly")) return false; t.focus(); t.value = text; heard.input(event(t)); return true; },
    submit(sel) { heard.submit(event(page.find(sel))); },
    /** A key on whatever has the focus; Enter on a button presses it unless the page prevents it, as browsers do. */
    key(key, more = {}) {
      const t = doc.activeElement, ev = event(t, { key, ...more });
      heard.keydown(ev);
      if (key === "Enter" && !ev.prevented && t.nodeName === "BUTTON" && !t.hasAttribute("disabled")) heard.click(event(t, { detail: 0 }));
      return ev;
    },
  };
  return page;
}
