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
    es: [set("el la los las que de del para por con una es está esta son pero como cuando hay ya más sin tu lo se al todavía"), set("confirma confirmas quiero quieres prefieres necesito puedo podemos hago hacemos publico despliego subo borro lanzo sigo cambio dejo uso mándame dime das")],
    en: [set("the and is to of for with it you your this that are should do does which what before have has was in on"), set("can could would will want shall need please confirm today tomorrow tonight")],
  };
  // The other languages go by words that are neither English nor Spanish, nor a name an agent writes ("Jest", "MIT", "EU", "em").
  // `both` = the small words above that this language has too: they say nothing between the two.
  // A word with a letter that neither English nor Spanish has is one of its own, unless it starts with a capital: São Paulo, Köln.
  const OTHER = Object.entries({
    de: ["bitte mir bis deine deinen bestätige brauche gibt zwei welche welchen welcher bevorzugst der und ist ich nicht ein eine einen zu dem für auf wir soll sollen sind auch oder noch wird aber kann diese dich sie möchtest willst kannst heute", "in was will es das", /[äöß]|(?<!g)ü/],
    fr: ["besoin moi envoie peux ou je vous nous merci avant avec dans qui pas sont cette mais veux peut dois faut où aussi être fait voulez votre aucun est il cela doit maintenant après", "la de que se son tu en es on les", /[çèêëîïôûœàâ]/],
    pl: ["potrzebuję potwierdź twojej twoją twój wyślij proszę dodaj klucz nie się że czy jak są lub tego być przez teraz już dla mam ją masz chcesz mogę ciebie", "to do on tu", /[łąęśżźćń]/],
    "pt-BR": ["ou pode chave você agora seu sua seus suas não uma é são isso já foi quer posso também até qual devo faço envie feira hoje alguma algum coisa", "esta que de para por como se está do uso confirma podemos", /[ãõçâêôà]/],
    sv: ["bekräfta skicka ditt och att är jag inte ska på för vill det kan skulle eller också när här behöver", "de in", /[åäö]/],
  }).map(([lang, [own, both, letters]]) => ({ lang, own: set(own), both: set(both), letters }));
  const KNOWN = new Set(OTHER.flatMap(({ own }) => [...own]));
  const INNER = String.raw`(?:[^'’‘\n]|(?<=\p{L})['’](?=\p{L})){0,300}`; // an apostrophe does not close the quote; an opening mark inside ends the search, or a run of them takes a second
  // "'til" and "'cause" open nothing: the quote would go on to the next "users'".
  const QUOTE = String.raw`(?<![\p{L}\p{N}])(?:‘${INNER}’|'(?!(?:till?|cause|em|round|bout|tis|twas|n|ne|s|\d0s)(?!\p{L}))${INNER}')(?![\p{L}\p{N}])`;
  const QUOTED = new RegExp(String.raw`"[^"\n]{0,1000}"|“[^“”\n]{0,1000}”|„[^„“”\n]{0,1000}[“”]|«[^«»\n]{0,1000}»|「[^「」\n]{0,1000}」|『[^『』\n]{0,1000}』|${QUOTE}`, "gu");
  // "es-ES", "en_US", "ES modules", "CI" and "de.json" are names, whatever the letters say. A text all in capitals keeps its words.
  const NAMES = /(?<![\p{L}\p{N}])(?:\p{L}{2}[-_]\p{Lu}{2}|(?:de|en|es|fr|it|pt)-(?:\d{3}|(?!tu|on|ce|il|je)\p{Ll}{2})|\p{Lu}{2,}|[\w-]{1,60}\.[a-z]{2,5})(?![\p{L}\p{N}])/gu;
  const EST = /(?<!\p{L})est(?=\.| \d+ ?(?:m|min|mins|h|s|sec)(?!\p{L}))|(?<=[(~\d] ?)est(?!\p{L})/giu; // "est. 2 min", "9:00 EST": estimated, or a time zone
  const HAS = /(?<!\p{L})has(?= \p{L}+(?:[ai]do|sto|cho|rto|elto)(?!\p{L}))/gu; // "has podido" is Spanish; any other "has" is English
  const TIED = /(?<!\p{L})(?:(?!rendez)\p{Ll}{2,20}-(?:tu|vous|moi|je)|(?:d|qu|n|j|l|s)['’]\p{Ll}{2,}|c['’]est)(?!\p{L})/iu; // "as-tu", "d'autres"
  const wordsOf = (text) => text.match(/\p{L}+/gu) ?? [];

  /** "es", "en" or null. */
  function homeOf(text) {
    const words = wordsOf(text), count = (s) => words.filter((w) => s.has(w)).length;
    const has = text.match(HAS)?.length ?? 0;
    const es = count(HOME.es[0]) + has + (/[¿¡]/.test(text) ? 2 : 0), en = count(HOME.en[0]) - has, lead = es - en || count(HOME.es[1]) - count(HOME.en[1]);
    return lead ? (lead > 0 ? "es" : "en") : null;
  }

  const FENCE = /^([ \t]*(?:(?:[-*+]|\d{1,3}[.)])[ \t]+)?)(`{3,}|~{3,})/;
  /**
   * The text with each fenced block of code reduced to one bare fence line. It has to see the text from its start: cut first, the end of a block looks like its beginning.
   * As in Markdown, only a fence of the same kind, at least as long, with nothing around it and less than four spaces further in closes a block, so one block can show another.
   * A block that opens in a list item also ends with the item, unless the next fence closes it: agents often forget to indent the code.
   */
  function withoutCode(text) {
    const out = [], lines = text.split(/\r?\n/);
    let open = "", indent = 0, deepest = 0;
    const closes = (line) => { const m = /^([ \t]*)(`{3,}|~{3,})[ \t]*$/.exec(line); return !!m && m[1].length <= deepest && m[2][0] === open[0] && m[2].length >= open.length; };
    lines.forEach((line, i) => {
      if (open) {
        if (closes(line)) { open = ""; return; }
        if (!indent || !line.trim() || /^[ \t]*/.exec(line)[0].length >= indent) return;
        let next = i;
        while (next < lines.length && !FENCE.test(lines[next])) next++;
        indent = 0;
        if (next < lines.length && closes(lines[next])) return;
        open = "";
      }
      const mark = FENCE.exec(line);
      if (mark && !line.slice(mark[0].length).includes(mark[2][0] === "`" ? "`" : "~~~")) { // "```npm test```" is a line of text
        open = mark[2];
        indent = mark[1].trim() ? mark[1].length : 0;
        deepest = mark[1].length + 3;
        out.push("```");
      } else out.push(line);
    });
    return out.join("\n");
  }

  /** The language of a text, or null when it does not say. Code does not count, it is always in English; nor does what is quoted, unless there is nothing else to go by. */
  function langOf(text) {
    const whole = withoutCode(String(text ?? "")).slice(-20000).replace(/`[^`\n]*`|https?:\/\/\S+/g, " ").replace(/^.*\p{Ll}.*$/gmu, (line) => line.replace(NAMES, " ")).replace(EST, " "), bare = whole.replace(QUOTED, " ");
    const written = /\p{L}/u.test(bare) ? bare : whole, plain = written.toLowerCase(), words = wordsOf(plain), home = homeOf(plain);
    const common = wordsOf(written).filter((w) => /^\p{Ll}/u.test(w)); // no names
    // French leaves a space before these marks: "On déploie ?". "Ready on staging ?" and "Arreglé la tabla ?" are not French.
    const spaced = /\p{L} [?!](?:\s|$)/u.test(text) && /(?<!\p{L})(?:(?:d|r|pr)é|é(?!xito))\p{L}|(?:^|[.?!:]\s+)tu \p{L}+es(?!\p{L})/u.test(plain.trimStart()) || (/\p{L} \?(?:\s|$)/u.test(text) && /(?:^|[.?!:]\s+)[Oo]n (?!(?:it|the|edge|node|line|phone|store|sale|live|page|table|release|remote|device|mobile|site|date|what|that|chrome|firebase|supabase|staging|request|client|localhost|port|next|test)(?!\p{L}))(?:\p{Ll}*(?:e|ra|t|nd)|va)(?!\p{L})/u.test(written.trimStart())) ? 1 : 0;
    const others = OTHER.map(({ lang, own, both, letters }) => {
      const against = (sets) => words.filter((w) => !both.has(w) && sets.some((s) => s.has(w))).length;
      return { lang, own: words.filter((w) => own.has(w)).length + common.filter((w) => letters.test(w) && !KNOWN.has(w)).length + (lang === "fr" ? spaced || Number(TIED.test(written)) : lang === "pt-BR" && /(?:^|[.,:;!?\n]\s{0,3}|(?<!\p{L})(?:eu|só|ainda|também|mas|não|agora) )preciso (?:do|das?) (?!\d)/u.test(plain) ? 2 : 0), shared: words.filter((w) => both.has(w)).length, against: Math.max(against(HOME.es), against(HOME.en)) };
    }).sort((a, b) => b.own - a.own || b.shared - a.shared);

    // Another alphabet. It counts by words, about two letters each in Chinese and Japanese. Names in Latin letters do not outweigh it; a sentence around it does,
    // and more so when the text opens with it: "Should I translate …?"
    const find = (letters) => plain.match(letters)?.length ?? 0, kana = find(/[\u3040-\u30ff]/gu), han = find(/\p{Script=Han}/gu);
    const opens = home && words.slice(0, 2).some((w) => HOME[home].some((s) => s.has(w)));
    const need = find(/\p{Script=Latin}+/gu) * (/[¿¡]/.test(plain) ? Infinity : opens ? 10 : home ? 3 : others[0].own ? 1 : 0.5);
    for (const [lang, size] of [["ja", kana * 4 > han ? (kana + han) / 2 : 0], ["ko", find(/\p{Script=Hangul}+/gu)], ["ru", find(/\p{Script=Cyrillic}+/gu)], ["zh", han / 2]]) if (size > need) return lang;

    const [first, second] = others;
    if (!/[¿¡ñ]/.test(plain) && first.own > first.against) return first.own > second.own || first.shared > second.shared ? first.lang : null;
    return home ?? homeOf(whole.toLowerCase());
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

  globalThis.WaitdeckReply = { composeReply, answerText, langOf, withoutCode, splitOptions, splitLead, shortQuestion, QUOTE, HOME_WORDS: [...HOME.es, ...HOME.en].flatMap((s) => [...s]) };
})();
