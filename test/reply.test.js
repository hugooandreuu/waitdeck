import assert from "node:assert/strict";
import { test } from "node:test";
import "../ui/i18n.js";
import "../ui/reply.js";
import { demoSessions } from "../src/demo.js";
import { readAsks } from "../src/core/asks.js";

const { composeReply, answerText, langOf, splitOptions, splitLead, shortQuestion } = globalThis.WaitdeckReply;
const ask = (kind, text, options = []) => ({ id: text, kind, text, options: options.map((t) => ({ text: t, recommended: false })), due: null });
const which = ask("choice", "Which algorithm do you prefer?", ["Fixed window: simpler, but allows bursts", "Token bucket: fairer, costs one more query"]);
const header = ask("yesno", "Should I send the remaining quota in a header?");
const limit = ask("open", "What limit should the free plan get?");
const logo = ask("todo", "Send me the logo.");

test("a lone question gets only its answer", () => {
  assert.equal(composeReply([{ ask: which, answer: { option: 1 } }]), "Token bucket: fairer, costs one more query");
  assert.equal(composeReply([{ ask: header, answer: { yes: true } }]), "Yes");
  assert.equal(composeReply([{ ask: header, answer: { yes: false, text: "too noisy" } }], "es"), "No. too noisy");
  assert.equal(composeReply([{ ask: logo, answer: { done: true } }], "es"), "Hecho");
  assert.equal(composeReply([{ ask: limit, answer: { text: "  100 an hour\n" } }]), "100 an hour");
});

test("several answers: one line each, next to its question", () => {
  assert.equal(composeReply([{ ask: which, answer: { option: 1 } }, { ask: header, answer: { yes: true, text: "but only with a key" } }, { ask: limit, answer: { text: "100 an hour" } }]),
    "1. Which algorithm do you prefer: Token bucket: fairer, costs one more query\n2. Should I send the remaining quota in a header: Yes. but only with a key\n3. What limit should the free plan get: 100 an hour");
});

test("a skipped question is left out and the others keep their number", () => {
  assert.equal(composeReply([{ ask: which, answer: { option: 0 } }, { ask: header, answer: null }, { ask: limit, answer: { text: "50" } }]),
    "1. Which algorithm do you prefer: Fixed window: simpler, but allows bursts\n3. What limit should the free plan get: 50");
  // One answered out of three: a bare "Yes" would not say to what.
  assert.equal(composeReply([{ ask: which, answer: null }, { ask: header, answer: { yes: true } }, { ask: limit, answer: { text: "  " } }]),
    "2. Should I send the remaining quota in a header: Yes");
});

test("nothing answered, no reply", () => {
  assert.equal(composeReply([]), "");
  assert.equal(composeReply([{ ask: which, answer: null }]), "");
  assert.equal(composeReply([{ ask: which, answer: {} }, { ask: limit, answer: { text: " \n " } }]), "");
  assert.equal(answerText(which, { option: 7 }, "en"), "");
});

test("answers of several lines are indented under their question", () => {
  assert.equal(composeReply([{ ask: limit, answer: { text: "Two:\r\n- 50 free\n\n- 500 paid" } }, { ask: header, answer: { yes: true } }]),
    "1. What limit should the free plan get:\n   Two:\n   - 50 free\n\n   - 500 paid\n2. Should I send the remaining quota in a header: Yes");
  const twelve = Array.from({ length: 12 }, (_, i) => ({ ask: ask("open", `Question ${i}?`), answer: i > 9 ? { text: "a\nb" } : null }));
  assert.equal(composeReply(twelve), "11. Question 10:\n    a\n    b\n12. Question 11:\n    a\n    b");
  assert.equal(composeReply([{ ask: limit, answer: { text: "a\nb" } }]), "a\nb");
});

test("Yes, No and Done speak the agent's language", () => {
  assert.equal(langOf("La web está lista. ¿La publico?"), "es");
  assert.equal(langOf("The site is ready. Should I publish it?"), "en");
  assert.equal(langOf("¿Publico?"), "es");
  assert.equal(langOf("He cambiado el archivo:\n```\n// the value of the header is the one you set for it\n```\n¿Sigo?"), "es");
  assert.equal(langOf("Ready. Should I deploy alpha?"), "en"); // "i" is also a word in Polish
  for (const [lang, text] of Object.entries({
    de: "Die Seite ist fertig. Soll ich sie veröffentlichen?", fr: "Le site est prêt. Je le publie ?", pl: "Strona jest gotowa. Czy mam ją opublikować?", "pt-BR": "O site está pronto. Você quer que eu publique?",
    sv: "Sidan är klar. Ska jag publicera den?", ru: "Сайт готов. Опубликовать его на GitHub?", ja: "サイトの準備ができました。公開しますか？", ko: "사이트가 준비됐습니다. 공개할까요?", zh: "网站准备好了。要发布吗？",
  })) assert.equal(langOf(text), lang);
  for (const [lang, ...texts] of [
    ["es", "La publico?", "Mándame la foto.", "¿Hago un commit en un fork de un repo?", "Hago un commit en un fork de un repo?", "Te paso el de los dos o el de uno?", "¿Traduzco «Should I do it for you?»?", "¿Pongo 公開しますか en el botón?",
      "La despliego en la región sur?", "Confirma «Sí, quiero continuar con la instalación».", "Publico «the new version»?", "Lo lanzo a las 10 EST o en EU?", "Reviso la consulta que une usuarios y pedidos?", "La despliego en São Paulo?", "¿Traduzco 请先选择一个项目然后点击确认继续下一步操作?", "Todavía no has contestado.", "Reviso los contratos de la ETT?", "Me das acceso a GitHub?", "¿Paso la web a en-US?", "¿BORRO LA TABLA?", "Has podido probarlo?", "Has subido los cambios?", "Lo subo ?"],
    ["en", "Is Jest ready?", "I think I can deploy it if I want", "Should I translate “中文测试结果”?", "Should I translate 中文测试结果?", "Do I rename «le la les des»?", "Did the die test pass?", "Should I ship en and es?",
      "Do I need to update Jest?", "Should I translate ‘请先选择一个项目再继续’?", "Should I translate '请先选择一个项目再继续'?", "Should I translate 请先选择一个项目再继续?", "Can I use “the new version”?", "It doesn't fit. Should I use 'je ne peux pas' as the users' text?", "Is the MIT license ok for the 2 em margin in the EU?", "Will a temp dir in /tmp work?", "Should I translate 请先选择一个项目然后点击确认继续下一步操作?", "Should the server be in Köln?", "Is the façade ready?", "The build has stopped.", "Only es-ES remains. Should I translate “Sign in with Google” now?", "Should I translate “Sign in with Google” into es-ES?", "Can I use “Sign in with Google” as a fallback for es-ES?", "Can I enable ES modules?", "Should I add es.json and de.json?", "Should I use a sans-serif font like Open Sans?", "Has Open Sans loaded?", "Has CI passed?", "Has QA signed off?", "Can I enable es-419?", "Should I delete `x` ?"],
    ["fr", "Les tests passent. On déploie ?", "Tu valides ?", "Je publie ?", "Je la publie ?", "Je publie le site sur GitHub ?", "Tu veux que je le fasse en un seul commit ?", "On peut déployer en production ?", "Est-ce que cela te convient ?", "On installe les dépendances maintenant ?", "Est-ce que la page doit rester accessible sans connexion ?"], ["pl", "Czy mam kontynuować?", "Wdrożyć to na produkcję?"], ["sv", "Ska vi köra?"], ["pt-BR", "Posso publicar a versão que está no servidor?", "Posso publicar o site com os textos do cliente no GitHub?", "Confirma a versão do Node antes de continuar."], ["de", "Soll ich die Änderungen in GitHub veröffentlichen?", "Ist es fertig?"],
    ["zh", "要把 waitdeck 发布到 GitHub Pages 吗？"], ["ja", "Waitdeck を GitHub Pages に公開しますか？"], ["ru", "Выложить сборку Waitdeck на GitHub Pages?"], ["ko", "Waitdeck을 GitHub Pages에 공개할까요?"],
  ]) for (const text of texts) assert.equal(langOf(text), lang, text);
  // Every sentence of Waitdeck itself: none in English or Spanish passes for the other one, or for any other language.
  const said = (from) => Object.values(from).flatMap((v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? said(v) : []));
  for (const lang of ["en", "es"]) for (const text of said(globalThis.WAITDECK_I18N[lang])) assert.ok([lang, null].includes(langOf(text)), `${langOf(text)}: ${text}`);
  assert.equal(langOf("“¿Publico?”"), "es"); // nothing but a quote: it is all there is to go by
  for (const t of ["", null, "OK", "42"]) assert.equal(langOf(t), null);
});

test("a long question is cut at a word; its marks go away", () => {
  assert.equal(shortQuestion("¿Qué límite pongo?"), "Qué límite pongo");
  const cut = shortQuestion(`Would you ${"rather ".repeat(30)}go?`);
  assert.ok(cut.length <= 80 && cut.endsWith("rather…"), cut);
  assert.ok(shortQuestion("x".repeat(280)).length <= 80);
});

test("an option keeps its conditions", () => {
  const go = ask("choice", "Do I go ahead?", ["Yes: in staging only", "No: wait for Monday"]);
  assert.equal(composeReply([{ ask: go, answer: { option: 0 } }]), "Yes: in staging only");
});

test("the numbers are the agent's own", () => {
  const n = (number, text) => ({ ...ask("yesno", text), number });
  const reply = (...asks) => composeReply(asks.map((a) => ({ ask: a, answer: { yes: true } })));
  assert.equal(reply(n(4, "Merge?"), n(7, "Tag it?")), "4. Merge: Yes\n7. Tag it: Yes");
  assert.equal(reply(n(2, "Merge?"), n(null, "Tag it?")), "2. Merge: Yes\n- Tag it: Yes");
  assert.doesNotMatch(reply(n(1, "Merge?"), n(1, "Tag it?")), /1\. .*\n1\. /);
});

test("on screen an option goes by its name, unless two share it", () => {
  assert.deepEqual(splitOptions(which.options)[0], { name: "Fixed window", rest: "simpler, but allows bursts" });
  assert.deepEqual(splitOptions([{ text: "Delete: all" }, { text: "Delete: only the empty ones" }]).map((p) => p.name), ["Delete: all", "Delete: only the empty ones"]);
});

test("requests that share their opening are told apart by their point", () => {
  const a = ask("todo", "Para cerrarlos necesito que me digas: el precio final"), b = ask("todo", "Para cerrarlos necesito que me digas: la fecha");
  assert.deepEqual(splitLead(a, [a, b]), { lead: "Para cerrarlos necesito que me digas:", point: "el precio final" });
  assert.equal(composeReply([{ ask: a, answer: { text: "90 €" } }, { ask: b, answer: { done: true } }], "es"), "1. el precio final: 90 €\n2. la fecha: Hecho");
  assert.equal(splitLead(a, [a]).point, a.text);
});

test("works with what readAsks really returns", () => {
  const s = demoSessions().find((x) => x.nativeId === "limits"), asks = readAsks(s);
  assert.equal(composeReply(asks.map((a) => ({ ask: a, answer: a.kind === "choice" ? { option: 1 } : a.kind === "yesno" ? { yes: true } : { text: "100" } })), langOf(s.lastText)),
    "1. Which algorithm do you prefer: Token bucket: fairer, costs one more query\n2. Should I send the remaining quota in a response header: Yes\n3. What limit should the free plan get: 100");
});

test("the language of a long hostile text is found quickly", () => {
  for (const piece of ["\u2018", "\u201c", "\u201e", "\u00ab", "has ", "a'"]) {
    // The best of three: a busy computer can be slow once, a slow expression is slow every time.
    let best = Infinity;
    for (let turn = 0; turn < 3 && best >= 1000; turn++) {
      const start = performance.now();
      langOf(" " + piece.repeat(300000));
      best = Math.min(best, performance.now() - start);
    }
    assert.ok(best < 1000, JSON.stringify(piece));
  }
});

test("a «¿» inside code does not change the language of the reply", () => {
  for (const [a, b] of [["```", "```"], ["~~~", "~~~"], ["````\n```\n```", "````"]]) assert.equal(langOf(`The page is ready.\n\n${a}\n¿Qué es esto?\n${b}\n\nShould I publish it?`), "en", a);
});

test("a fence written inside the code does not end it for the language either", () => {
  assert.equal(langOf("~~~js\nconst demo = '~~~';\n~~~\n\nПодтвердите до завтра."), "ru");
  assert.equal(langOf("Listo.\n\n~~~js\nconst demo = '~~~';\n~~~\n\n¿Lo publico?"), "es");
});
