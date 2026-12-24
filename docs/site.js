// The public page: its words, its copy buttons and the size of the map. The two demos are the real pages, in frames.
(() => {
  "use strict";
  const KEY = "waitdeck.lang"; // the same one the demo uses, so that both speak the same language
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
  const all = (query) => document.querySelectorAll(query);
  const { names, known, use } = globalThis.WAITDECK_LANGS, picker = document.querySelector("select.lang");
  let lang = "en";
  const T = () => globalThis.WAITDECK_I18N[lang].site;

  function draw() {
    document.documentElement.lang = lang;
    for (const e of all("[data-t]")) e.textContent = T()[e.dataset.t];
    for (const e of all("[data-title]")) e.title = T()[e.dataset.title];
    picker.value = lang;
    picker.setAttribute("aria-label", globalThis.WAITDECK_I18N[lang].language);
  }
  const speak = (to, then) => use(to, (l) => { lang = l; draw(); then?.(); });
  /** This page and both demos in the same language. */
  const follow = (to) => speak(to, () => {
    for (const frame of all("iframe")) if (frame.contentDocument?.documentElement.lang !== lang) frame.contentWindow.location.reload();
  });
  picker.replaceChildren(...Object.entries(names).map(([l, name]) => Object.assign(document.createElement("option"), { value: l, lang: l, textContent: name })));
  speak(known(read() ?? navigator.language) ?? "en");
  picker.addEventListener("change", () => {
    try { localStorage.setItem(KEY, JSON.stringify(picker.value)); } catch { /* private window: only this page changes */ }
    follow(picker.value);
  });
  addEventListener("storage", (ev) => { const to = ev.key === KEY && known(read()); if (to && to !== lang) follow(to); }); // changed inside the round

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
