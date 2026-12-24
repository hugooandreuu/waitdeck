// Turns what the person answered in a round into the message for one agent. Pure functions, no page needed.
(() => {
  "use strict";
  // The reply speaks the agent's language, which may not be the one of the page.
  const WORDS = {
    en: { yes: "Yes", no: "No", done: "Done" }, es: { yes: "Sí", no: "No", done: "Hecho" }, de: { yes: "Ja", no: "Nein", done: "Erledigt" }, fr: { yes: "Oui", no: "Non", done: "Fait" },
    ja: { yes: "はい", no: "いいえ", done: "完了" }, ko: { yes: "네", no: "아니요", done: "완료" }, pl: { yes: "Tak", no: "Nie", done: "Zrobione" }, "pt-BR": { yes: "Sim", no: "Não", done: "Feito" },
    ru: { yes: "Да", no: "Нет", done: "Готово" }, sv: { yes: "Ja", no: "Nej", done: "Klart" }, zh: { yes: "是", no: "否", done: "已完成" },
  };
  const set = (words) => new Set(words.split(" "));
  // The small words that every text in English or Spanish has, and others that only decide when those say nothing.
  const HOME = {
    es: [set("el la los las que de del para por con una es está esta son pero como cuando hay ya más sin tu lo se al"), set("confirma confirmas quiero quieres prefieres necesito puedo podemos hago hacemos publico despliego subo borro lanzo sigo cambio dejo uso mándame dime")],
    en: [set("the and is to of for with it you your this that are should do does which what before have has was in on"), set("can could would will want shall need please confirm")],
  };
  // The other languages go by words that are neither English nor Spanish, nor a name an agent writes ("Jest", "MIT", "EU", "em").
  // `both` = the small words above that this language has too: they say nothing between the two.
  const OTHER = Object.entries({
    de: ["der das und ist ich nicht ein eine einen zu dem für auf wir soll sollen sind auch oder noch wird aber kann diese dich dir sie möchtest willst", "in was will"],
    fr: ["je vous nous avec dans qui pas sont cette mais une veux peux dois faut où aussi être fait voulez", "la de que se son tu en es on les"],
    pl: ["nie się że czy jak są lub tego być przez teraz już dla mam ją masz chcesz mogę", "to do on tu"],
    "pt-BR": ["você não uma um é são isso ao já foi quer posso também até qual devo faço pelo pela", "que de para por como se está do confirma"],
    sv: ["och att är jag inte ska på för vill det ett som kan skulle eller också när mig dig", "de in"],
  }).map(([lang, [own, both]]) => ({ lang, own: set(own), both: set(both) }));
  const INNER = String.raw`(?:[^'’\n]|(?<=\p{L})['’](?=\p{L}))*`; // an apostrophe does not close the quote
  const QUOTED = new RegExp(String.raw`"[^"\n]*"|“[^”\n]*”|„[^“”\n]*[“”]|«[^»\n]*»|「[^」\n]*」|『[^』\n]*』|(?<![\p{L}\p{N}])['‘]${INNER}['’](?![\p{L}\p{N}])`, "gu");
  const wordsOf = (text) => text.match(/\p{L}+/gu) ?? [];

  /** "es", "en" or null. */
  function homeOf(text) {
    const words = wordsOf(text), count = (s) => words.filter((w) => s.has(w)).length;
    const es = count(HOME.es[0]) + (/[¿¡]/.test(text) ? 2 : 0), en = count(HOME.en[0]), lead = es - en || count(HOME.es[1]) - count(HOME.en[1]);
    return lead ? (lead > 0 ? "es" : "en") : null;
  }

  /** The language of a text, or null when it does not say. Code does not count, it is always in English; nor does what is quoted, unless there is nothing else to go by. */
  function langOf(text) {
    const whole = String(text ?? "").replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|https?:\/\/\S+/g, " ").toLowerCase(), bare = whole.replace(QUOTED, " ");
    const plain = /\p{L}/u.test(bare) ? bare : whole, words = wordsOf(plain), home = homeOf(plain);
    const others = OTHER.map(({ lang, own, both }) => {
      const against = (sets) => words.filter((w) => !both.has(w) && sets.some((s) => s.has(w))).length;
      return { lang, own: words.filter((w) => own.has(w)).length, against: Math.max(against(HOME.es), against(HOME.en)) };
    }).sort((a, b) => b.own - a.own);

    // Another alphabet. It counts by words, about two letters each in Chinese and Japanese. Names in Latin letters do not outweigh it; a sentence around it does.
    const find = (letters) => plain.match(letters)?.length ?? 0, kana = find(/[\u3040-\u30ff]/gu), han = find(/\p{Script=Han}/gu);
    const need = find(/\p{Script=Latin}+/gu) * (home ? 3 : others[0].own ? 1 : 0.5);
    for (const [lang, size] of [["ja", kana * 4 > han ? (kana + han) / 2 : 0], ["ko", find(/\p{Script=Hangul}+/gu)], ["ru", find(/\p{Script=Cyrillic}+/gu)], ["zh", han / 2]]) if (size > need) return lang;

    const [first, second] = others;
    if (!/[¿¡]/.test(plain) && first.own > Math.max(first.against, second.own)) return first.lang;
    return home ?? homeOf(whole);
  }

  /** "Fixed window: simpler, but…" -> its name and the rest, only if the names tell all the options apart. */
  function splitOptions(options) {
    const parts = options.map(({ text }) => {
      const m = /^(.{2,60}?)(?:: | [-–—] )(?=\S)/.exec(text);
      return m ? { name: m[1], rest: text.slice(m[0].length) } : { name: text, rest: "" };
    });
    const names = new Set(parts.map((p) => p.name.toLowerCase()));
    return names.size === parts.length ? parts : options.map(({ text }) => ({ name: text, rest: "" }));
  }

  /** "To close them I need you to tell me: the price" -> the opening it shares with other requests, and its own point. */
  function splitLead(ask, asks) {
    const i = ask.text.indexOf(": "), lead = i > 0 ? ask.text.slice(0, i + 1) : "";
    const shared = lead && asks.filter((a) => a.text.startsWith(`${lead} `)).length > 1
      && asks.filter((a) => a.text.endsWith(ask.text.slice(i))).length === 1; // "Staging: Deploy?" and "Production: Deploy?" need theirs
    return shared ? { lead, point: ask.text.slice(i + 2) } : { lead: "", point: ask.text };
  }

  /** What one answer says, or "" if it says nothing. answer = { option?: index, yes?: boolean, done?: boolean, text?: string } */
  function answerText(ask, answer, lang) {
    if (!answer) return "";
    const W = WORDS[lang] ?? WORDS.en, note = String(answer.text ?? "").replace(/\r\n?/g, "\n").trim();
    let pick = "";
    if (ask.kind === "choice" && ask.options[answer.option]) pick = ask.options[answer.option].text; // whole: "Yes: in staging only" is not "Yes"
    else if (ask.kind === "yesno" && typeof answer.yes === "boolean") pick = answer.yes ? W.yes : W.no;
    else if (ask.kind === "todo" && answer.done) pick = W.done;
    if (!pick || !note) return pick || note;
    return `${pick}${/[.!?…]$/.test(pick) ? "" : "."} ${note}`;
  }

  function shortQuestion(text, max = 80) {
    const t = text.replace(/^[¿¡\s]+/, "").replace(/[\s?!.:…]+$/, "");
    if (t.length <= max) return t;
    const space = t.lastIndexOf(" ", max - 1);
    return `${t.slice(0, space > max / 2 ? space : max - 1).replace(/[\s,;:]+$/, "")}…`;
  }

  /**
   * items = every question of the agent, in its order: [{ ask, answer }], with answer null when it was skipped.
   * A lone question gets just its answer. With more, each answer goes next to its question and keeps the number the
   * question had: after a skip, "3." still means the agent's third, and a bare "Yes" never looks for its question.
   * If the agent numbered its own list, its numbers are the ones that count; what had none, or shares it, gets a dash.
   */
  function composeReply(items, lang = "en") {
    const asks = items.map((i) => i.ask), own = asks.map((a) => a.number ?? null), numbered = own.some((n) => n !== null);
    const mark = (i) => (!numbered ? `${i + 1}. ` : own[i] !== null && own.indexOf(own[i]) === own.lastIndexOf(own[i]) ? `${own[i]}. ` : "- ");
    const said = items.map(({ ask, answer }, i) => ({ ask, n: mark(i), text: answerText(ask, answer, lang) })).filter((x) => x.text);
    if (items.length === 1) return said[0]?.text ?? "";
    return said.map(({ ask, n, text }) => {
      const head = `${n}${shortQuestion(splitLead(ask, asks).point)}:`, pad = " ".repeat(n.length);
      // Several lines start below the question, all with the same indent, so that lists and code keep their shape.
      return text.includes("\n") ? `${head}\n${text.split("\n").map((l) => (l.trim() ? pad + l : "")).join("\n")}` : `${head} ${text}`;
    }).join("\n");
  }

  globalThis.WaitdeckReply = { composeReply, answerText, langOf, splitOptions, splitLead, shortQuestion };
})();
