// The questions and requests inside the last answer, one by one, so they can all be answered in one round.
// Only the agent's own words come out: nothing is rephrased, and a doubtful list of options stays "open".
// Detection runs on a masked, lowercased, accent-free copy. Every repetition is bounded: text can be hostile.
import { createHash } from "node:crypto";
import {
  readUrgency, REQUESTS, CONDITIONAL, AGREEMENT, POLITE, NEGATED, RHETORICAL, SELF_TOLD, PICKS, ITEM, listAnswers, CLOSER, TO_READER, KNOW, settled, SPANS, answerSpan, proseLines, withoutCode,
  fold, clean, cut, dayNumber, isoDay, isSpanish, deadline,
} from "./urgency.js";
import { elsewhere, SINGLE } from "./ask-words.js";

const MAX_TEXT = 20000;
const MAX_ASKS = 12, ROOM = 2 * MAX_ASKS; // the requests of a list can still be taken back
const MAX_OPTION = 400; // a cut option would lose its condition, and it is what gets sent
// Urgency codes that mean "the text asks for something".
const ASKED = new Set(["confirm", "approval", "decide", "your_step", "needs_something", "tell", "question", "overdue", "due_today", "due_tomorrow", "due_on"]);

const OPTION_LINE = /^([ \t]{0,20})(?=(?:\*\*)?(?:option|opción|opcion) [a-h1-9](?![\p{L}\d]))/iu;
const URL_TEXT = /\b(?:https?:\/\/|www\.)[^\s)\]]{1,2000}/g;
const INLINE_NUMBER = /([.?!:;] )\d{1,2}[.)] (?=[¿*\p{Lu}])/gu;

const ANSWER = /^(?:(?:yes|no|sí)[,.:;]|(?:because|porque|pues|turns out|it turns out|resulta que|the answer|la respuesta)(?![\p{L}]))/u;

// Nothing but the same request again: "…on the billing page" or "your approval" is another matter.
const ECHO = /^(?:the answer is (?:up to you|(?:still )?(?:unclear|unknown|uncertain)\?)|(?:(?:yes|no), )?i(?: still need| am (?:still )?(?:waiting for|waiting on|awaiting)|'m (?:still )?(?:waiting for|waiting on|awaiting)) your (?:input|answer|decision|reply))[.!]{0,6}$/;

const WH = /^¿?(?:(?:y|and|so|entonces|pero|but) )?(?:(?:a|de|en|con|para|por) )?(?:what|which|how|when|where|who|why|que|cual|cuales|como|cuando|donde|quien|cuanto|cuanta|cuantos|cuantas)\b/;
const YESNO = new RegExp("^¿?(?:(?:y|and|so|entonces|pero|but|also) )?(?:" +
  "(?:do|does|did|is|are|was|were|have|has|can|could|will|would|should|shall|may|want|ok|okay|ready|happy)\\b|" +
  "(?:(?:lo|la|los|las|le|te|me) )?(?:quieres|puedo|podemos|hago|pongo|subo|borro|abro|sigo|cambio|dejo|creo|anado|incluyo|corrijo|quito|mando|envio|publico|aplico|despliego|lanzo|preparo|escribo|activo|actualizo|arreglo|meto|paso|uso|pruebo|reviso|guardo|muevo|elimino|instalo|miro|continuo|seguimos|hacemos|parece|va|vale|viene|encaja|gustaria|interesa|ves|tienes|confirmas|necesitas)\\b)");

// "4 que decides tú" describes a list; it asks for nothing.
const DESCRIBES = /\b(?:que decides tu|that you (?:decide|choose|pick))\b/g;

// A question that invites picking from a list, and the stronger form that can also point back to one.
const POINTS_BACK = /\b(?:which (?:one|of|do you|would you)|cual|cuales|choose|pick|elige)\b/;

// "¿Cuál es el CIF?" asks for a value: it says nothing of the list around it. "¿Cuál es la mejor?" does.
const VALUE = /\b(?:cual(?:es)? (?:es|son|era|seria) (?:el|la|los|las|tu|tus|su|sus|vuestr[oa]s?|nuestr[oa]s?)|qual (?:e|sao|seria) (?:o|a|os|as|seu|sua)|vilke[nt] ar (?:er|ert|din|ditt|det|den))\b/;
const LIKES = /\b(?:mejor|peor|melhor|opc|alternativ|prefer|prefier|favorit|eleg|elig|escolh|quieres|bast|foredra)/;
const asksValue = (low) => VALUE.test(low) && !LIKES.test(low);

const LEAD = /^¿?(?:(?:y|and|so|entonces) )?(?:(?:te referias|te refieres) a |(?:prefieres|quieres) (?:que )?|(?:pongo|uso|usamos|dejo|hago|abro) |(?:did you mean|do you mean|do you want|would you like|would you prefer|do you prefer|should i use|should we use|should i|should we|shall i) (?:to )?)/;

const RECOMMENDS = /\b(?:(?:i would|i'd|i) (?:go with|recommend|suggest|pick|choose|lean towards?)|my (?:recommendation|pick|vote)|(?:yo )?(?:recomiendo|recomendaria|iria (?:con|a por)|elegiria|usaria|me quedo con)|mi (?:recomendacion|voto))\b/;
const TAGGED = / ?[([](?:recommended|recomendad[oa]|my (?:pick|recommendation)|i(?:'d| would) (?:go with this|pick this|choose this)|mi recomendaci[oó]n|empfohlen|recommandée?|polecan[aey]|recomendad[oa]|рекомендуется|рекомендую|rekommenderas|推奨|おすすめ|추천|推荐)[)\]]|(?:（|\()(?:推奨|おすすめ|お勧め|추천|推荐)(?:）|\))| ?[-–—:,] (?:recommended|recomendad[oa])\.?$/i;
const ORDINALS = [/\b(?:first|primer[oa]?)\b/, /\b(?:second|segund[oa])\b/, /\b(?:third|tercer[oa]?)\b/, /\b(?:fourth|cuart[oa])\b/, /\b(?:fifth|quint[oa])\b/, /\b(?:sixth|sext[oa])\b/];
const SMALL_WORDS = new Set(["the", "and", "with", "for", "this", "that", "one", "option", "opcion", "los", "las", "una", "con", "por", "para", "que", "del", "would", "recommend", "recomiendo"]);

/** Hangs an item from the one it belongs to, however deep: a condition is not one more option. */
function hang(parent, item) {
  const last = parent.kids.at(-1);
  if (last && item.indent > last.indent) hang(last, item);
  else parent.kids.push(item);
}
const below = (item) => item.kids.flatMap((k) => [k, ...below(k)]);

/** The deepest item that a paragraph with this indent belongs to, or null. */
const ownerOf = (items, indent) => {
  const last = items.at(-1);
  return last && indent > last.indent ? ownerOf(last.kids, indent) ?? last : null;
};
const INDENTED = /^[ \t]{2}/;
/** Something left out hangs from here: neither this list nor the one inside the item it belongs to is whole. */
const breakList = (items, indent) => {
  const owner = ownerOf(items, indent);
  if (owner) for (const i of [owner, ...below(owner)]) i.kids.broken = true;
  for (let list = items; list?.length; list = list.at(-1).kids) list.broken = true;
  return true;
};

/**
 * The answer as paragraphs and lists. Code, quotes, tables and headings are left out; `under` = the heading or short label
 * above, `path` = that one with the headings it is inside, and `section` tells apart two headings that say the same. An item keeps in `notes` the paragraphs that hang from it.
 * A list with something left out inside is `broken`: its items are not whole.
 */
function blocks(text, other) {
  const out = [];
  const heads = [];
  let open = null, list = null, under = "", path = "", section = 0, broken = false;
  for (const line of proseLines(withoutCode(text).slice(-MAX_TEXT))) {
    const trimmed = line.trim();
    if (INDENTED.test(line) && (trimmed === "```" || (list && /^(?:[>|]|#{1,6} )/.test(trimmed)))) broken = breakList(list?.items ?? [], /^[ \t]*/.exec(line)[0].length); // code can be all of the first item
    if (trimmed === "```") { open = list = null; continue; }
    if (!trimmed) { open = null; continue; } // a list goes on across blank lines
    if (trimmed.startsWith(">") || trimmed.startsWith("|") || /^#{1,6} /.test(trimmed)) {
      if (trimmed.startsWith("#")) {
        const level = trimmed.indexOf(" ");
        under = label(trimmed.slice(level + 1));
        while (heads.length && heads.at(-1).level >= level) heads.pop();
        heads.push({ level, under });
        path = heads.map((h) => h.under).join("\n");
        section++;
        broken = false;
      }
      open = list = null;
      continue;
    }
    const marker = ITEM.exec(line) ?? OPTION_LINE.exec(line);
    if (marker) {
      const item = { text: line.slice(marker[0].length).trim(), indent: marker[1].length, numbered: marker[3] !== undefined, number: marker[3] === undefined ? null : Number(marker[3]), letter: marker[4]?.toLowerCase() ?? null, kids: [], notes: [] };
      if (!list) { out.push(list = { items: [], under, path, section }); list.items.broken = broken; }
      const last = list.items.at(-1);
      // Deeper items, and bullets under a numbered question, are the options of the item above.
      if (last && (item.indent > last.indent || (last.numbered && !item.numbered && /[?:？：]\**$/.test(other.marks(last.text))))) hang(last, item);
      else list.items.push(item);
      open = item;
      continue;
    }
    const indented = INDENTED.test(line), owner = list && !open && indented ? ownerOf(list.items, /^[ \t]*/.exec(line)[0].length) : null;
    // A line that goes on in lowercase right under an item is still that item.
    if (open && (!list || indented || /^[\p{Ll}(]/u.test(trimmed))) open.text += ` ${trimmed}`;
    else if (owner) owner.notes.push(open = { text: trimmed });
    else {
      list = null; broken = false;
      if (trimmed.length <= 80 && /^(?:[^?？]{1,80}[:：]\**|\*\*[^?*]{1,80}\*\*)$/.test(other.marks(trimmed))) { under = label(trimmed); path = [...heads.map((h) => h.under), under].join("\n"); }
      out.push(open = { text: trimmed, under, path, section });
    }
  }
  return out;
}

// A final mark closes the sentence around the link, unless it is clearly part of the address.
const hideUrl = (m) => (/[^=&/?][?.!]$/.test(m) ? "x".repeat(m.length - 1) + m.at(-1) : "x".repeat(m.length));

const label = (t) => cut(clean(t.slice(0, 500)).replace(/[\s:：.]{1,20}$/, ""), 80);

const hideSpans = (text) => text.replace(SPANS, (m) => m[0] + "x".repeat(m.length - 2) + m.at(-1));

const plainLinks = (text) => text.replace(/\[([^[\]\n]{1,300})\]\([^()\n]{0,500}\)/g, "$1").replace(INLINE_NUMBER, "$1");

/** Sentences with their original words and a same-length copy where code, quotes and links say nothing. */
function sentences(text, other) {
  const own = plainLinks(text);
  const masked = other.marks(hideSpans(own).replace(URL_TEXT, hideUrl));
  const out = [];
  let from = 0;
  const push = (to) => {
    const raw = own.slice(from, to).trim();
    // Detection only needs the end of an endless sentence.
    const seen = clean(masked.slice(from, to).slice(-1000));
    if (seen) out.push({ raw, seen, low: fold(seen), other });
    from = to;
  };
  for (const m of masked.matchAll(/[.?!]["')\]*_]{0,6}(?=\s)|[。？！]["')\]*_）]{0,6}/g)) push(m.index + m[0].length);
  push(masked.length);
  return out;
}

const isQuestion = (s) => /[?？]["')\]）]{0,3}$/.test(s.seen) || s.other.asks(s.seen);

/** "question", "todo" or null. */
function kindOfSentence(s) {
  if (POLITE.test(s.low)) return null;
  if (isQuestion(s)) return CLOSER.test(s.low) || s.other.closer(s.seen) ? null : "question";
  if (CONDITIONAL.test(s.seen.toLowerCase()) && !AGREEMENT.test(s.low) && !s.other.agreed(s.seen)) return null;
  const wanted = (NEGATED.test(s.low) ? (s.low.split(/, (?:but|pero) /)[1] ?? "") : s.low).replace(DESCRIBES, "");
  const code = REQUESTS.find(([, pattern]) => pattern.test(wanted))?.[0];
  if (KNOW.test(wanted)) return "question";
  if (!code || code === "offer" || code === "question") return s.other.request(s.seen) ? "todo" : null;
  return /^(?:let me know|tell me|dime|dimelo|avisame)[.!]?$/.test(s.low) ? null : "todo";
}

// "(recommended)" inside code or quotes is part of a label, not advice.
const tagOf = (text) => TAGGED.exec(hideSpans(text).replace(SINGLE, (m) => "x".repeat(m.length)));
const untag = (text) => {
  const tag = tagOf(text);
  if (!tag) return text;
  const before = text.slice(0, tag.index), after = text.slice(tag.index + tag[0].length), bold = /[*_]{1,3}$/.exec(before)?.[0];
  if (!bold || !after.startsWith(bold)) return before + after;
  const rest = after.slice(bold.length), kept = before.slice(0, -bold.length);
  return (/^(?:[.,;:]|$)/.test(rest) ? kept.trimEnd() : kept) + rest; // "**(recommended)**" goes with its marks
};
// The mark that closes the line goes, but not one inside code or that means something: "git add .".
const optionText = (item) => clean(untag(item.text).trimEnd().replace(/(?<=[^\s.\/\\])[;,.](?=[*_]{0,3}$)/, ""));

/** An option with what hangs from it: "only if the backup is done" is part of what is chosen. */
function wholeOption(item) {
  const own = optionText(item).replace(/:$/, ""), more = [...item.notes.map((n) => clean(n.text)), ...item.kids.map(wholeOption)];
  return more.length ? `${own}${own.includes(": ") ? "; " : ": "}${more.join("; ")}` : optionText(item);
}

/** What the agent calls an option: its letter or its number, if it has one. */
const markOf = (item) => item.letter ?? (item.number === null ? null : String(item.number))
  ?? /^\**(?:option|opcion) ([a-h1-9])(?![\p{L}\d])/u.exec(fold(item.text.slice(0, 40)))?.[1] ?? null;

/** The items as options, or null if they do not look like a clean set of 2 to 6 that can be shown whole. */
function asOptions(items, other) {
  if (!items || items.broken || items.length < 2 || items.length > 6) return null;
  if (items.some((i) => [i, ...below(i)].flatMap((x) => [x, ...x.notes]).some((x) => /[?？]\**$/.test(other.marks(x.text)) || other.asks(x.text) || !optionText(x)))) return null;
  const options = items.map((i) => ({ text: wholeOption(i), recommended: tagOf(i.text) !== null, mark: markOf(i) }));
  return options.some((o) => o.text.length > MAX_OPTION) ? null : options.map((o) => ({ ...o, full: fold(o.text) }));
}

// Where the clause with the advice ends, or turns against something: "the second, not production".
const TURN = /[,;:(]|[.!](?= |$)| [-–—] | (?:not?|never|nunca|rather than|instead of|over|en vez de|en lugar de|antes que|because|since|porque|ya que|but|pero)(?= )/;
// "Waiting before deploying" names the deploy to put it off.
const HOLDS = /\b(?:wait|hold|delay|postpon|skip|stop|cancel|avoid|leav|keep|against|esper|pospon|aplaz|retras|cancel|evit|dej|par(?:ar|e)\b|manten)/;

/** Marks the option the agent says it would take. In doubt, none. */
function recommend(options, around) {
  const tagged = options.filter((o) => o.recommended);
  if (tagged.length > 1) for (const o of tagged) o.recommended = false;
  if (tagged.length === 1) return;
  const said = around.find((s) => !isQuestion(s) && RECOMMENDS.test(s.low));
  if (!said || /\b(?:not|no) (?:\w+ )?(?:recomiendo|recommend)|\b(?:recommend|suggest|recomiendo|recomendaria) (?:not|no|against|avoiding|evitar)\b|\b(?:wouldn't|would not)\b/.test(said.low)) return;
  const rest = said.low.slice(RECOMMENDS.exec(said.low).index).replace(RECOMMENDS, "");
  // A lone "a" is a word in both languages: it only names an option after "option" or when nothing hangs from it.
  const pointed = /^ (?:(?:the|la|el|con) )?(?:(?:option|opcion) ([1-9a-h])|([1-9b-h]|a(?=[.,;:!)]|$| (?:because|since|porque|ya que)\b)))(?![\w'])(?! (?:que|de|to|of)\b)/.exec(rest);
  const name = pointed?.[1] ?? pointed?.[2];
  let index = 0;
  if (pointed) {
    // The agent's own marks count before the position: "B" is not the second one if the list goes B, C, D.
    const same = options.filter((o) => o.mark === name);
    if (same.length === 1) index = options.indexOf(same[0]) + 1;
    else if (new Set(options.map((o) => o.mark)).size === 1) index = "123456".indexOf(name) + 1 || "abcdef".indexOf(name) + 1;
  }
  if (!pointed) {
    const advice = rest.replace(/^(?: (?:is|es))?[:,]? /, " "), clause = advice.slice(0, TURN.exec(advice)?.index);
    const words = new Set(clause.match(/[a-z0-9]{3,}/g)?.filter((w) => !SMALL_WORDS.has(w)));
    const hits = options.map((o) => new Set(o.full.match(/[a-z0-9]{3,}/g)?.filter((w) => words.has(w))).size);
    const best = Math.max(...hits);
    const place = ORDINALS.findIndex((o) => o.test(clause)) + 1;
    if (best > 0) index = hits.filter((h) => h === best).length === 1 ? hits.indexOf(best) + 1 : 0;
    else index = place;
    if (place && index !== place) return; // the words say one and the position another
    if (options[index - 1] && HOLDS.test(clause) && !HOLDS.test(options[index - 1].full)) return;
  }
  if (options[index - 1]) options[index - 1].recommended = true;
}

/** The two sides of "A or B?", only when both come out clean. */
function eitherOr(s) {
  const text = clean(s.raw);
  const lead = LEAD.exec(fold(text));
  // Folding keeps the length of precomposed text; anything else is left as an open question.
  if (!lead || fold(text).length !== text.length) return null;
  const parts = text.slice(lead[0].length).replace(/\?["')\]]{0,3}$/, "").split(/ (?:or|o|u) /);
  if (parts.length !== 2) return null;
  const [a, b] = parts.map((p) => p.replace(/^(?:a|que) /i, "").trim());
  const clear = (p) => p && p.length <= 60 && p.split(" ").length <= 6 && !/[,;:()…]/.test(p);
  const tail = / (?:for|in|on|to|with|para|en|con|de) /i;
  if (!clear(a) || !clear(b) || /^(?:not?|something else|otra cosa|what|que)\b/.test(fold(b)) || (tail.test(b) && !tail.test(a))) return null;
  return [a, b].map((t) => ({ text: t, recommended: false, full: fold(t) }));
}

function questionKind(s) {
  const own = s.other.question(s.seen);
  if (own && s.other.sure) return own; // the "o" of "Posso reiniciar o servidor?" is not an "or"
  if (/ (?:or|o) (?:not|no)\?/.test(s.low)) return "yesno";
  if (WH.test(s.low) || / (?:or|o|u) /.test(s.low)) return "open";
  return YESNO.test(s.low) && (s.other.none || !/ ou /.test(s.seen)) ? "yesno" : own ?? "open"; // "Uso A ou B?" is Portuguese
}

function extract(text, written) {
  const spanish = isSpanish(fold(text.slice(-MAX_TEXT))), other = elsewhere(text);
  const all = blocks(text, other), flat = plainLinks(withoutCode(text)).replace(/\s+/g, " ");
  const found = [];
  const seenText = new Map(); // what was asked -> where: { [context]: ask }
  let dismissed = false, last = ""; // the sentence read before this one, in whatever paragraph

  const add = (kind, s, options = [], { number = null, context = "" } = {}) => {
    // Told apart by the whole text and its options, not by the part that is shown.
    const whole = [clean(s.raw), ...options.map((o) => o.full)].join("\n");
    if (found.length >= ROOM) return;
    const places = seenText.get(whole) ?? new Map();
    // The same words again are the same question, unless each one is about something else: then both say about what.
    if (places.size && (!context || places.has(context))) return;
    const due = other.due(s.seen, written) ?? (other.sure ? null : deadline(s.low, written, spanish, s.seen));
    // Its place is part of what it is: the "yes" to staging must not turn up later under production.
    const id = createHash("sha1").update(context ? `${whole}\n${context}` : whole).digest("hex").slice(0, 8);
    const ask = { id, kind, text: cut(clean(s.raw)), number, options: options.map(({ text, recommended }) => ({ text, recommended })), due: due === null ? null : isoDay(due) };
    found.push(ask);
    seenText.set(whole, places.set(context, ask));
    if (places.size < 2) return;
    const near = [...places.keys()].map((where) => where.split("\n").at(-1)), clear = new Set(near).size === near.length;
    [...places].forEach(([where, a], i) => { if (where) a.text = cut(`${clear ? near[i] : where.replaceAll("\n", " / ")}: ${clean(s.raw)}`); });
  };

  /** One paragraph or list item. Returns true if it used the list that follows it. */
  const read = (list, around) => {
    let used = false, told = null; // the last thing said in it that is not a question
    // Only recommendations after this sentence? Stops at the first other one, so long paragraphs stay cheap.
    const onlyAdviceAfter = (position) => {
      for (let i = position + 1; i < list.length; i++) if (isQuestion(list[i]) || !(RECOMMENDS.test(list[i].low) || other.advice(list[i].seen))) return false;
      return true;
    };
    list.forEach((s, position) => {
      if (found.length >= ROOM) return;
      const said = told, previous = last;
      last = s.low;
      if (!isQuestion(s)) told = s;
      const kind = kindOfSentence(s);
      if (!kind) return;
      const following = list[position + 1] ?? around.next?.[0];
      if (following && KNOW.test(s.low) && settled(s.low, fold(clean(following.raw.replace(SPANS, answerSpan))))) return void (dismissed = true);
      // Insisting right after "I need to know…", even in a new paragraph, is that same question.
      if (ECHO.test(s.low) && KNOW.test(previous)) return;
      // "Let me know which." right after a choice is the same question again.
      if (kind === "todo" && found.at(-1)?.kind === "choice" && /^(?:let me know|tell me|dime|avisame)(?: \S+){0,3}[.!]?$/.test(s.low)) return;
      if (kind === "question") {
        const offer = /^¿?(?:want me|should i|shall i|do you want|quieres|lo hago)/.test(s.low) || s.other.offer(s.seen);
        const reader = TO_READER.test(s.low) || s.other.you(s.seen), picks = PICKS.test(s.low) || s.other.pick(s.seen);
        const told = RHETORICAL.test(s.low) || SELF_TOLD.test(s.low) || other.told(s.seen);
        const answered = (following && (ANSWER.test(following.seen.toLowerCase()) || other.answered(following.seen, s.seen)
          || (told && kindOfSentence(following) === null)))
          // "What changed?" with its list under it: the list is the answer.
          || (listAnswers(s.low, s.seen, other) && position === list.length - 1 && around.kids?.every((i) => sentences(i.text, other).every((x) => kindOfSentence(x) === null)));
        // A bold question with its explanation under it is a title.
        const title = !offer && !reader && s.raw.startsWith("**") && /[?？]\*\*$/.test(s.raw) && following && !picks
          && !around.kids && !RECOMMENDS.test(following.low) && !/^(?:si me|if you)\b/.test(following.low) && kindOfSentence(following) === null;
        // Early questions in running text are usually resolved by the rest of the answer.
        const early = around.fromEnd > 3 && !offer && !reader && !picks && !around.listed;
        if (!KNOW.test(s.low) && (answered || title || early)) { dismissed = true; return; }
      }
      // Options: the list right below (or above) the question.
      let options = null;
      const value = asksValue(s.low);
      const loose = value && around.kids?.some((i) => sentences(i.text, other).some(kindOfSentence)); // they ask by themselves
      if (around.kids && !loose && (PICKS.test(s.low) || s.other.pick(s.seen) || around.labelled) && onlyAdviceAfter(position)) {
        options = asOptions(around.kids, other);
        if (options) used = true;
      }
      // What the list asked for is only taken back by a question about the list.
      if (!options && !value && position === 0 && (kind === "question" || found.length === beforeList) && ((POINTS_BACK.test(s.low) && !/ (?:or|o|u) /.test(s.low)) || s.other.back(s.seen))) {
        options = asOptions(around.before, other);
        if (options && kind === "question") around.takeBack(); // its items are what this question offers, not requests of their own
      }
      const inline = !options && kind === "question" ? eitherOr(s) : null;
      options ??= inline;
      // The question before is no place: turning two around does not change them. Unless these same words are asked twice.
      const words = s.raw.replace(/\s+/g, " "), before = flat.indexOf(words) === flat.lastIndexOf(words) ? said : list[position - 1];
      const near = before ? label(before.raw) : "";
      const at = { number: around.number ?? null, context: [around.path, near].filter(Boolean).join("\n") };
      if (options) {
        recommend(options, [...list, ...(around.next ?? []), ...(inline ? [] : around.previous ?? [])]);
        add("choice", s, options, at);
      } else if (kind === "todo" && around.kids && /[:：]$/.test(s.seen) && position === list.length - 1) {
        // "I need you to tell me:" says nothing without its list: one request per point, unless the points ask by themselves.
        const points = around.kids.map((i) => [i, ...below(i)].flatMap((x) => sentences(x.text, other)));
        if (points.some((p) => p.some(kindOfSentence))) return;
        for (const i of around.kids) add("todo", { ...s, raw: `${s.raw} ${i.kids.length ? wholeOption(i) : i.text}`, low: `${s.low} ${fold(wholeOption(i))}` }, [], { ...at, number: i.number });
        used = true;
      } else add(kind === "todo" ? "todo" : questionKind(s), s, [], at);
    });
    return used;
  };

  const taken = new Set(); // lists already given to a question above
  let beforeList = 0; // how many there were when the last list began
  const takeBack = () => {
    for (const ask of found.splice(beforeList)) for (const places of seenText.values()) for (const [where, a] of places) if (a === ask) places.delete(where);
  };
  all.forEach((block, index) => {
    const fromEnd = all.length - 1 - index;
    const next = all[index + 1], prev = all[index - 1];
    if (block.items) {
      if (taken.has(block)) return;
      beforeList = found.length;
      for (const item of block.items) {
        const used = read(sentences(item.text, other), { kids: item.kids.length ? item.kids : null, listed: true, fromEnd, number: item.number, path: block.path });
        const inside = [block.path, label(item.text)].filter(Boolean).join("\n");
        for (const note of item.notes) read(sentences(note.text, other), { listed: true, fromEnd, path: inside });
        if (!used) for (const kid of below(item)) for (const x of [kid, ...kid.notes]) read(sentences(x.text, other), { listed: true, fromEnd, path: inside });
      }
      return;
    }
    const list = sentences(block.text, other);
    const nextItems = next?.section === block.section ? next.items : undefined; // under another heading it is about something else
    // Items that are options (not questions of their own) belong to the paragraph above, or else below.
    const used = read(list, {
      fromEnd,
      path: block.path,
      kids: nextItems,
      labelled: nextItems?.every((i) => /^\**(?:option|opcion|opción)\b/i.test(i.text)),
      before: prev?.items && prev.section === block.section && !taken.has(prev) ? prev.items : null,
      takeBack,
      next: next && !next.items ? sentences(next.text, other) : all[index + 2] && !all[index + 2].items ? sentences(all[index + 2].text, other) : null,
      previous: prev && !prev.items ? sentences(prev.text, other) : null,
    });
    if (used) taken.add(next);
  });
  return { found: found.slice(0, MAX_ASKS), dismissed };
}

export function readAsks(session, now = Date.now()) {
  if (session.closed || session.queued || session.stopped || session.pendingSteer || session.state === "waiting_permission" || session.state === "waiting_input") return [];
  const urgency = readUrgency(session, now);
  if (!urgency.level) return [];
  const text = session.lastText ?? "";
  const written = new Date(session.lastActivityAt ?? now);
  const { found, dismissed } = extract(text, dayNumber(Number.isNaN(written.getTime()) ? new Date(now) : written));
  if (found.length || dismissed || !ASKED.has(urgency.code)) return found;
  // Something is asked but no sentence stands on its own. Tables, headings and links never count.
  const prose = text.split("\n").filter((l) => !/^\s{0,20}(?:\||#{1,6} )/.test(l)).join("\n").replace(URL_TEXT, hideUrl);
  const rest = readUrgency({ ...session, lastText: prose }, now);
  if (!ASKED.has(rest.code) || !rest.quote) return [];
  return [{ id: createHash("sha1").update(rest.quote).digest("hex").slice(0, 8), kind: "todo", text: rest.quote, number: null, options: [], due: rest.due }];
}
