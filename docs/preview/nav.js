// The bar over the two previews: from one to the other and back to the public page. Not shown inside docs/index.html.
(() => {
  "use strict";
  if (self !== top) return;
  const nav = document.createElement("nav"), style = document.createElement("style"), here = /map\.html$/.test(location.pathname) ? "map.html" : "index.html";
  style.textContent = `
    .site-nav { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 22px; padding: 11px var(--side, 0px); font-size: 14px; line-height: 1.4; }
    .site-nav a { color: inherit; text-decoration: none; padding: 3px 0; border-bottom: 2px solid transparent; }
    .site-nav a:hover, .site-nav [aria-current] { border-color: currentColor; }
    .site-nav a:first-child, .site-nav [aria-current] { font-weight: 700; }
    .site-nav a:last-of-type { margin-left: auto; }
    .site-nav p { flex-basis: 100%; margin: 6px 0 8px; opacity: .75; }`;
  nav.className = "site-nav";
  const { known, latest } = globalThis.WAITDECK_LANGS, use = latest();
  let drawn = null;
  const draw = () => use(known(document.documentElement.lang) ?? "en", (lang) => {
    if (lang === drawn) return; // the page says its language again each time it draws, and the links must keep the focus
    drawn = lang;
    const T = globalThis.WAITDECK_I18N[lang].site;
    const at = [...nav.children].indexOf(document.activeElement);
    nav.setAttribute("aria-label", T.nav);
    const home = location.protocol === "file:" ? "../index.html" : "../";
    const links = [[home, "Waitdeck"], ["index.html", T.round], ["map.html", T.map]];
    if (location.protocol === "https:") links.push(["../connect/index.html", globalThis.WAITDECK_I18N[lang].web.connect]);
    links.push([home + "#start", location.protocol === "file:" ? T.start : T.get]);
    nav.replaceChildren(...links.map(([href, text]) => {
      const a = document.createElement("a");
      a.href = href; a.textContent = text;
      if (href === here) a.setAttribute("aria-current", "page");
      return a;
    }));
    if (here === "map.html") nav.append(Object.assign(document.createElement("p"), { textContent: T.invented })); // the round says it itself
    nav.children[at]?.focus();
  });
  document.head.append(style);
  document.body.prepend(nav);
  draw();
  new MutationObserver(draw).observe(document.documentElement, { attributeFilter: ["lang"] }); // the page has its own switch
})();
