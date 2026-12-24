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
  // The small words that every text has. English and Spanish go first: another language needs more of its own than they have.
  const ES = set("el la los las que de del para por con una es está esta son pero como cuando hay ya más sin tu lo se al"), EN = set("the and is to of for with it you your this that are should do does which what before have has was in on");
  // Theirs too, but only against the other languages: "en" may be the English for a language, and "I" a numeral.
  const ES_TOO = set("un en y o e os da dos mas le les no"), EN_TOO = set("i a can want would as no die men plus");
  const SMALL = Object.entries({
    de: "der die das und ist ich nicht ein eine einen zu den dem mit für auf im in was du wir soll sind auch oder noch wird aber",
    fr: "le la les des et est un une en y pour dans qui pas sur je vous tu avec du de ce il se son au ou sont cette mais plus que",
    pl: "i o w z na nie się jest że czy jak od do to po ale są lub tego ma być przez teraz już dla",
    "pt-BR": "o os um uma e é em não com para por como da das do dos no na que se mas ou são está você eu isso ao já foi de",
    sv: "och att det de är en ett som på för med av inte jag du den har vill ska kan eller men så till",
  }).map(([lang, words]) => [lang, set(words)]);
  const QUOTED = /"[^"\n]*"|“[^”\n]*”|„[^“”\n]*[“”]|«[^»\n]*»|「[^」\n]*」/g;

  /** The language of a text, or null when it does not say. Code does not count, it is always in English; nor does what is quoted. */
  function langOf(text) {
    const whole = String(text ?? "").replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|https?:\/\/\S+/g, " ").toLowerCase(), bare = whole.replace(QUOTED, " ");
    const plain = /\p{L}/u.test(bare) ? bare : whole, words = plain.match(/\p{L}+/gu) ?? [], count = (...sets) => words.filter((w) => sets.some((s) => s.has(w))).length;
    const others = SMALL.map(([lang, small]) => [lang, count(small)]).sort((a, b) => b[1] - a[1]), [[other, most], [, next]] = others;
    const mark = /[¿¡]/.test(plain) ? 2 : 0, es = count(ES) + mark, en = count(EN);

    // Another alphabet. It counts by words, about two letters each in Chinese and Japanese, and names in Latin letters do not outweigh it.
    const find = (letters) => plain.match(letters)?.length ?? 0, latin = find(/\p{Script=Latin}+/gu), kana = find(/[\u3040-\u30ff]/gu), han = find(/\p{Script=Han}/gu);
    const need = es || en || most ? latin : latin / 2;
    for (const [lang, size] of [["ja", kana * 4 > han ? (kana + han) / 2 : 0], ["ko", find(/\p{Script=Hangul}+/gu)], ["ru", find(/\p{Script=Cyrillic}+/gu)], ["zh", han / 2]]) if (size > need) return lang;

    if (!mark && most > Math.max(1, count(ES, ES_TOO), count(EN, EN_TOO)) && most > next) return other;
    return es === en ? null : es > en ? "es" : "en";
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
