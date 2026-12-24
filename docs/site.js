// The public page: its words, its copy buttons and the size of the map. The two demos are the real pages, in frames.
(() => {
  "use strict";
  const KEY = "waitdeck.lang"; // the same one the demo uses, so that both speak the same language
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
  const all = (query) => document.querySelectorAll(query);
  let lang = read() ?? (/^es\b/i.test(navigator.language) ? "es" : "en");
  const T = () => globalThis.WAITDECK_I18N[lang].site;

  function draw() {
    document.documentElement.lang = lang;
    for (const e of all("[data-t]")) e.textContent = T()[e.dataset.t];
    for (const e of all("[data-title]")) e.title = T()[e.dataset.title];
    for (const e of all("[data-lang]")) e.setAttribute("aria-pressed", String(e.dataset.lang === lang));
  }
  draw();

  /** This page and both demos in the same language. */
  function follow() {
    draw();
    for (const frame of all("iframe")) if (frame.contentDocument?.documentElement.lang !== lang) frame.contentWindow.location.reload();
  }
  addEventListener("storage", (ev) => { if (ev.key === KEY && read() && read() !== lang) { lang = read(); follow(); } }); // changed inside the round

  document.addEventListener("click", async ({ target }) => {
    const to = target.closest("[data-lang]"), copy = target.closest("[data-copy]");
    if (to && to.dataset.lang !== lang) {
      lang = to.dataset.lang;
      try { localStorage.setItem(KEY, JSON.stringify(lang)); } catch { /* private window: only this page changes */ }
      follow();
    }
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
