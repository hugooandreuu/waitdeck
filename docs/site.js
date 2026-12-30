// The public page: its words, its copy buttons and the size of the map. The two demos are the real pages, in frames.
(() => {
  "use strict";
  const KEY = "waitdeck.lang"; // the same one the demo uses, so that both speak the same language
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
  const all = (query) => document.querySelectorAll(query);
  const { names, known, latest } = globalThis.WAITDECK_LANGS, use = latest(), picker = document.querySelector("select.lang");
  let lang = "en";
  const T = () => globalThis.WAITDECK_I18N[lang].site;
  // From a downloaded copy, use that copy. The hosted command can fetch a
  // different version, and a file: link to "./" opens a folder listing.
  const offline = location.protocol === "file:";
  if (offline) {
    document.querySelector(".brand").href = "index.html";
    document.querySelector(".hero .command code").textContent = "node bin/waitdeck.js --start --port 0";
    for (const e of all(".hero .links, .ways > div:not(:nth-child(2)), .ways [data-t=zip], #start .after")) e.remove();
    document.querySelector(".ways").classList.add("local");
  }

  function draw() {
    document.documentElement.lang = lang;
    for (const e of all("[data-t]")) e.textContent = T()[e.dataset.t];
    for (const e of all("[data-web]")) e.textContent = globalThis.WAITDECK_I18N[lang].web.connect;
    for (const e of all("[data-title]")) e.title = T()[e.dataset.title];
    const headings = all("thead th");
    for (const cell of all("tbody td")) cell.dataset.caption = headings[cell.cellIndex].textContent;
    if (offline) {
      const t = globalThis.WAITDECK_I18N[lang];
      document.querySelector("[data-t=needs]").textContent = t.firstTask.stop;
      document.querySelector("[data-t=two]").textContent = t.firstTask.local;
      document.querySelector("[data-t=twoText]").textContent = t.entryHints.windows + " 1 · " + t.firstTask.name + ". " + t.firstTask.stop;
    }
    picker.value = lang;
    picker.setAttribute("aria-label", globalThis.WAITDECK_I18N[lang].language);
  }
  const speak = (to) => use(to, (l) => { lang = l; draw(); });
  picker.replaceChildren(...Object.entries(names).map(([l, name]) => Object.assign(document.createElement("option"), { value: l, lang: l, textContent: name })));
  speak(known(read() ?? navigator.language) ?? "en");
  picker.addEventListener("change", () => {
    try { localStorage.setItem(KEY, JSON.stringify(picker.value)); } catch { /* private window: only this page changes */ }
    speak(picker.value);
  });
  addEventListener("storage", (ev) => { const to = ev.key === KEY && known(read()); if (to) speak(to); }); // changed inside the round. The demos listen to this page the same way

  document.addEventListener("click", async ({ target }) => {
    const copy = target.closest("[data-copy]");
    if (copy) {
      const code = copy.previousElementSibling;
      let word = "copied";
      try { await navigator.clipboard.writeText(code.textContent); } catch { word = "byHand"; getSelection().selectAllChildren(code); }
      copy.textContent = T()[word];
      setTimeout(() => { copy.textContent = T().copy; }, 2500);
    }
  });

  // The map is as tall as its threads: no scroll inside the scroll.
  const map = document.querySelector("iframe.fits");
  const fit = () => {
    const body = map.contentDocument?.body;
    if (!body) return;
    const set = () => { map.style.height = `${Math.ceil(body.getBoundingClientRect().height) + 2}px`; };
    new map.contentWindow.ResizeObserver(set).observe(body);
    set();
  };
  map.addEventListener("load", fit);
  if (map.contentDocument?.readyState === "complete") fit();
})();
