// What the last answer of an agent needs from you, and by when. A reading aid: it never triggers anything.
// Session state wins; the text is only read when the agent is done. English and Spanish rules run together,
// on lowercased, accent-free sentences; ask-words.js adds what they miss in the other languages. Every repetition is bounded: agent output can be long and hostile.

import { elsewhere } from "./ask-words.js";
import { calendar } from "./due-words.js";

const MAX_TEXT = 20000;
const DAY = 86_400_000;

// First match wins.
// "I need to know which branch to use" puts a question without its mark. Only said now and by the writer: not "I needed
// to know", "I don't need to know" or "he said I need to know".
export const KNOW = /(?:^|[,:;] |\b(?:but|so|and) )(?:(?:first|now|also) )?(?:i|we)(?:'ll| will| would|'d| do)?(?: still| also| just| only)? need to know (?:which|whether|if|what|how|when|who|where)\b/;

const CONFIRM = /(?:^|¿|[,:] |\by |\band |\bplease |\bcan you |\bcould you )confirm\b|\bconfirma(?:me|melo|mela|lo|la|los|las)\b|(?:^|[,:] |\by )confirma\b|¿(?:me )?confirmas\b|\bnecesito que (?:me )?confirmes\b|\bneed(?: you to|s you to)? confirm(?:ation)?\b|\bneed your confirmation\b/;
const APPROVAL = /\bno (?:puedo|sigo|continuo|avanzo)\b.{0,120}\b(?:sin tu|hasta que)\b|\bsin tu\b.{0,120}\bno (?:puedo|sigo|continuo|avanzo)\b|\bdame (?:el|tu) (?:ok|visto bueno|permiso)\b|\bnecesito (?:tu|el) (?:ok|visto bueno|permiso|aprobacion)\b|\b(?:can't|cannot|won't|will not) (?:\w+ ){0,4}(?:without your|until you)\b|\b(?:need|needs|waiting for|waiting on|await(?:ing)?) your (?:approval|ok|okay|permission|sign-?off|go-?ahead)\b|\bgive me (?:the|your) (?:ok|okay|go-?ahead|approval)\b|(?:^|\bplease |\bcan you |\bcould you )(?:approve|sign off on)\b/;
// What comes right after "I need to know…" may show that the writer has found out already. In doubt it has not.
// One thing named in a few characters: "main", "the main branch", "feature/bug-123". A mark alone ("…", "...") names nothing.
const VALUE = /^(?:the )?([^\s,;:?!]{0,79}?[\p{L}\p{N}#+)\]_/*-])(?: branch)?$/u;
const STILL_OPEN = /^(?:unclear|unknown|unsure|uncertain|unresolved|unconfirmed|undecided|undetermined|unanswered|unavailable|pending|missing|ambiguous|open|outstanding|blocked|debatable|maybe|tbd|tba|n\/a|required|needed|important|critical|urgent|complicated|complex|either|yours|mine|not)$/;
const concrete = (value) => { const named = VALUE.exec(value)?.[1]; return named !== undefined && /[\p{L}\p{N}]/u.test(named) && !STILL_OPEN.test(named); };
export const SPANS = /`[^`\n]{0,500}`|«[^»\n]{0,300}»|“[^”\n]{0,300}”|„[^“”\n]{0,300}[“”]|"[^"\n]{0,300}"|「[^」\n]{0,300}」|『[^』\n]{0,300}』/g;
// Preserve only whether a quoted value is concrete. Its words cannot become requests of their own.
export const answerSpan = (span) => concrete(fold(span.slice(1, -1).trim())) ? "x" : "…";
// "Yes." and "No, it did not." speak of what was asked by themselves.
const YES_NO = /^(?:yes|no)(?:[,:;] (?:it|they) (?:did|does|do|is|are|was|were|has|have|passed|failed)(?: not|n't)?)?$/;
/** Anything longer must say again what "whether…" asked about: "the build failed" answers "whether the build passed". */
function affirms(sentence, following) {
  const asked = /\bneed to know (?:whether|if) ([^,;:?!]{1,120}?)[.!]{0,6}$/.exec(sentence)?.[1];
  const said = /^(?:(?:yes|no), |(?:it )?turns out (?:that )?)(.{1,130})$/.exec(following)?.[1];
  const outcome = (clause) => clause.replace(/ (?:passed|failed|did(?: not|n't)? (?:pass|fail))$/, " passed/failed");
  return asked !== undefined && said !== undefined && outcome(said.replace(/ not\b/, "")) === outcome(asked);
}
/** "I need to know…" answered by what follows it. Confirmation and approval still need a person. */
export function settled(sentence, following) {
  if (CONFIRM.test(sentence) || APPROVAL.test(sentence)) return false;
  const after = following.replace(/[.!]{1,6}$/, "");
  if (YES_NO.test(after) || affirms(sentence, after)) return true;
  if (/^(?:i|we)(?:'ve| have)? found the answer(?: in (?:the )?[\w./-]{1,80})?$/.test(after)) return true;
  // "main?" is a question of its own, asked instead of the first one.
  const value = /^(?:(?:i|we)(?:'ve| have)? found the answer: |(?:(?:it )?turns out (?:that )?)?the answer (?:is|was) )(.{1,100})$/.exec(after)?.[1];
  return value !== undefined && concrete(value.replace(/\?$/, ""));
}

export const REQUESTS = [
  ["confirm", CONFIRM],
  ["approval", APPROVAL],
  ["decide", /\bnecesito que (?:me digas|decidas|elijas)\b|\bnecesito saber\b|\btu decides\b|\bdecides tu\b|\bdepende de ti\b|(?:^|[,:] |\by )(?:please )?(?:elige|decide|choose|pick)\b|¿[^?]{0,80}\bprefieres\b|\bwhich (?:\w+ ){0,3}(?:do|would) you\b|\byou (?:decide|choose|pick)\b|\byour call\b|\bup to you\b|\blet me know which\b/],
  ["decide", KNOW],
  // "I need a moment to check the logs" asks for nothing, unless the moment is the reader's: "a moment of your time".
  ["needs_something", /\b(?:pasa|manda|envia)me(?:lo|la|los|las)?\b|\bnecesito (?!(?:un|una) (?:momento|momentito|minuto|minutito|segundo|segundito|rato|ratito)(?: mas)?(?:[.!…]*$| para (?!que )\w+(?:ar|er|ir)(?:me|lo|la|los|las|se|melo|mela)?\b(?![^.!?]*\b(?:tu|tus|ti|contigo)\b)))(?:tu|tus|el|la|los|las|un|una)\b|(?:^|[,:] |\bplease |\bcan you |\bcould you |\band )(?:send|paste|share|give|email|forward) me\b|\bi(?: still)? need (?!a (?:moment|minute|second|sec|bit|while)(?: more)?(?:[.!…]*$| to \w+\b(?![^.!?]*\byou)))(?:the|your|a|an|some)\b/],
  ["your_step", /\byour turn\b|\byou(?:'ll| will)? (?:need|have) to\b|\bi need you to\b|\bte toca\b|\bfalta que (?:tu|me)\b|\bpendiente (?:de )?que \w+es\b|\b(?:waiting (?:on|for)|blocked on) you\b|\bpendiente:|\bnecesito que\b|\b(?:can|could) you\b|\bplease (?:add|sign|renew|check|review|upload|send|share|paste|run|log in|update|create)\b|^(?:revisa|firma|sube|renueva|anade|entra|comprueba)\b/],
  // Offers: nothing is blocked, so they are never urgent without a date.
  ["offer", /(?:\bwant me to\b|\bshould i\b|\bshall i\b|\bwould you like\b)[^?]{0,200}\?|¿(?:quieres que|borro|limpio|te parece|lo tienes claro|lo hago|sigo con)\b/],
  ["tell", /\bdime(?:lo|la)?\b|\btell me\b|\blet me know\b/],
  ["question", /¿|[?？]["')\]]{0,3}$/],
];

export const CONDITIONAL = /^(?:[-–—] ?)?(?:(?:y|o|pero|and|or|but|also|so) )?(?:si(?![\p{L}])|if\b|in case\b|should you\b)/u;
export const AGREEMENT = /\bsi (?:estas de acuerdo|te parece|lo ves bien|te encaja|te vale|te va bien)\b|\bif (?:you agree|you're (?:happy|ok|okay|fine)|that works|that sounds|it looks good)\b/;
export const POLITE = /\b(?:if|in case) you(?:'ve| have)?(?: got)? (?:any )?(?:other |more )?(?:questions?|doubts|concerns)\b|\bsi (?:te )?(?:tienes|surge) (?:alguna|cualquier) (?:duda|pregunta)\b|\b(?:let me know|tell me|avisame|dime|dimelo) (?:if|si) (?:anything|something|it breaks|it fails|algo)\b/;
export const NEGATED = /\b(?:no longer|not|never|don't|doesn't|won't|didn't) (?:\w+ )?(?:need|needs|require|requires)\b|\bno need\b|\bnothing (?:else )?(?:is )?(?:needed|required|for you)\b|\b(?:ya )?no (?:te )?(?:necesito|necesitamos|hace falta|tienes que|tienes nada)\b/;
const NO_RUSH = /\b(?:cuando|en cuanto) (?:(?:lo|la|los|las|me|te) )?\w+(?:es|as)\b|\bcuando (?:quieras|puedas)\b|\bsin prisa\b|\bno es urgente\b|\bno (?:rush|hurry)\b|\bnot urgent\b|\bwhen(?:ever)? you (?:can|have|get|want)\b|\bat your leisure\b/;
// "Any questions?" closes the answer; it asks for nothing.
export const CLOSER = /^¿?(?:any (?:other )?questions|questions|anything else|make sense|does that make sense|sound good|alguna (?:duda|pregunta)|algo mas|se entiende)\b[^?]{0,20}\?/;
// A question put to the reader, or about what the agent should do next: never a title, wherever it is.
export const TO_READER = /\b(?:you|your|tu|tus|te|has|tienes|puedes|quieres|sabes|prefieres|should|shall|deberia\w{0,3}|\w{2,20}(?:aste|iste))\b|^¿(?:(?:lo|la|los|las|le|te) )?(?:puedo|podemos|hago|pongo|subo|borro|abro|sigo|cambio|dejo|creo|anado|quito|mando|envio|publico|aplico|despliego|lanzo|activo|actualizo|arreglo|elimino|instalo)\b/;
export const RHETORICAL = /^(?:why|how did|por que)\b|^¿por que\b/;
export const SELF_TOLD = /^¿?(?:que (?:ha|he) (?:cambiado|pasado|hecho)|what (?:changed|happened|did i)|so what(?! (?:should|shall|do|would|can)\b)|the result|el resultado)\b/;

const WEEKDAYS = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
const MONTHS = { jan: 1, ene: 1, feb: 2, mar: 3, apr: 4, abr: 4, may: 5, jun: 6, jul: 7, aug: 8, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dec: 12, dic: 12 };
const EN_MONTH = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\\b\\.?";
const ES_MONTH = "(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|abr|ago|dic)\\b";
const LIMIT = /\b(?:before|by|until|no later than|due(?: on)?|deadline(?: is)?|antes del?|para el|hasta el|como tarde|a mas tardar)\b/g;
const ISO = /^(\d{4})-(\d{2})-(\d{2})\b/;
const NUMERIC = /^(\d{1,2})(?:\/(\d{1,2})(?:\/(\d{4}|\d{2}))?|-(\d{1,2})-(\d{4}|\d{2}))(?![\d/])/;
const MONTH_DAY = new RegExp(`^${EN_MONTH} (\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (\\d{4}))?`);
const DAY_MONTH = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${EN_MONTH}(?:,? (\\d{4}))?`);
const DIA_MES = new RegExp(`^(\\d{1,2}) de ${ES_MONTH}(?: del? (\\d{4}))?`);
const BARE_DAY = /^(\d{1,2})(?:(?:st|nd|rd|th)\b|(?![\d/.:-]| ?(?:%|€|\w)))/;

export const fold = (t) => t.toLowerCase().replaceAll("’", "'").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/** The words without their Markdown. A mark that is part of what is said (C#, *.log, x > 5) stays. */
export function clean(text) {
  const code = [];
  return text.replace(/\uE000/g, "").replace(/`{1,3}([^`\n]{1,500})`{1,3}/g, (_, inside) => `\uE000${code.push(inside) - 1}\uE000`)
    .replace(/`+/g, "")
    .replace(/\[([^[\]\n]{1,300})\]\([^()\n]{0,500}\)/g, "$1")
    .replace(/^[ \t]{0,20}(?:#{1,6}[ \t]+|\*[ \t]+|>[ \t]?(?![ \t]?\d))/gm, "")
    // Bold may have been opened in another sentence, so its marks go even when they have no pair. "src/**/*.js" is a path.
    .replace(/(?<![*/])\*{2,3}(?=[^\s*/])|(?<=[^\s*/])\*{2,3}(?![*/])/g, "")
    .replace(/(?<![^\s("“«¿¡—–-])\*(?=[^\s*])([^*\n]{1,500})(?<=\S)\*(?=$|[\s)\]"”»—–-]|[.,;:!?…]{1,3}(?:\s|$))/g, "$1")
    .replace(/^\*(?=[\p{L}¿¡])|(?<=[.?!])\*$/gu, "")
    .replace(/\uE000(\d+)\uE000/g, (_, i) => code[i]).replace(/\s+/g, " ").trim();
}
export const cut = (t, n = 280) => (t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`);
// Calendar days as integers, so that daylight saving never shifts a date.
export const dayNumber = (date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;
export const isoDay = (n) => new Date(n * DAY).toISOString().slice(0, 10);

/** The mark that opens a point of a list. */
export const ITEM = /^([ \t]{0,20})(?:([-*+•])|(\d{1,2})[.)]|\(?([a-hA-H])\))[ \t]+(?=\S)/;
export const PICKS = /\b(?:which|cual|cuales|choose|pick|elige|options?|opcion|opciones|alternativ\w{0,3}|prefer\w{0,5}|prefier\w{0,3})\b|\b(?:how (?:should|do|would)|what should|como (?:lo )?(?:hacemos|hago|quieres)|que (?:hago|hacemos))\b/;
const ASKS_WHY = /^¿?por que (?:(?:no|lo|la|los|las|te|me|nos) ){0,2}(?:necesitas|usas|haces|pides|dices|crees|piensas|eliges|descartas|buscas|vas|estas|eres)\b|^¿?por que (?:(?:no|lo|te|me|nos|se) ){0,2}(?!(?:antes|entonces|tres|seis|mas|ademas|otras|esas|dos|ambas|varias|algunas|ciertas|muchas|tantas|todas|nuestras|vuestras|tus|sus|mis)\b)[a-z]{2,20}(?:as|es)\b/;
// "What happened when you clicked Save?": the options under it are for the person to pick from.
const SAW = /\b(?:when|after|while|once|as soon as|al|cuando|despues de|tras|mientras) (?=[a-z])/;
/** "What changed?" or "Why did it fail?" with a list under it: the list is the answer. "Why do you need access?" asks the person. */
export const listAnswers = (low, seen, other) => !PICKS.test(low) && !other.pick(seen)
  && ((SELF_TOLD.test(low) && !SAW.test(low)) || ((RHETORICAL.test(low) || other.told(seen)) && !TO_READER.test(low) && !other.you(seen) && !ASKS_WHY.test(low)));

/** Shared with the page, which tells the language of a text without its code. */
export const { withoutCode } = globalThis.WaitdeckReply; // ask-words.js has loaded it

/** The lines of a text without its Markdown tables, with or without pipes at the edges. */
export function proseLines(text) {
  const out = [];
  let table = false;
  for (const line of text.split("\n")) {
    if (table && line.includes("|")) continue;
    table = line.includes("|") && line.includes("--") && /^[ \t|:-]+$/.test(line);
    if (table) out.pop(); // the header
    else out.push(line);
  }
  return out;
}

/** Paragraphs the agent wrote itself: no fenced code, no quoted lines, no tables. */
function paragraphs(text) {
  const kept = [];
  for (const line of proseLines(withoutCode(text).slice(-MAX_TEXT))) if (!/^\s*(?:```\s*$|>)/.test(line)) kept.push(line);
  return kept.join("\n").split(/\n[ \t\r]*\n/).filter((p) => p.trim());
}

function sentences(paragraph, other, hidden = "…") {
  const own = other.marks(paragraph).replace(SPANS, hidden);
  // A list item starts a sentence. After a question mark a full stop would hide the question: "?." is not an end. The "•" says that its list comes next.
  return clean(own.replace(/([?？]["'”’»)\]）」』*_]{0,3}[ \t\r]{0,3})?\n[ \t]{0,20}(?:[-*+•]|\d{1,3}[.)]|\(?[a-hA-H]\))[ \t]+/g, (_, asked) => (asked ? `${asked} • ` : ". "))).replace(/^(?:[-+*•] |\d{1,3}[.)] |\(?[a-hA-H]\) )/, "").split(/(?<=[.?!])\s+|(?<=[?？]["'”’»)\]）」』]{1,3})\s+(?=• )|(?<=[。？！])(?!$|["'”’»)\]）」』]{1,3} • )/);
}

/** The date written right after "before", "antes del" and friends. */
function dateAt(rest, written, spanish) {
  const text = rest.replace(/^ ?(?:(?:the|el|del|dia|day|this|next|este|proximo) ){0,3}/, "").trimStart();
  const weekday = /^([a-z]+)\b,? ?/.exec(text);
  if (weekday && Object.hasOwn(WEEKDAYS, weekday[1])) {
    const exact = dateAt(text.slice(weekday[0].length), written, spanish);
    return exact ?? written + (((WEEKDAYS[weekday[1]] - new Date(written * DAY).getUTCDay() + 7) % 7) || 7);
  }
  let m;
  if ((m = ISO.exec(text))) return calendar(+m[3], +m[2], m[1], written);
  if ((m = NUMERIC.exec(text))) {
    const a = +m[1], b = +(m[2] ?? m[4]), year = m[3] ?? m[5];
    if (a > 12 || a === b) return calendar(a, b, year, written);
    if (b > 12) return calendar(b, a, year, written);
    return spanish ? calendar(a, b, year, written) : null; // ambiguous: better no date than a wrong one
  }
  if ((m = MONTH_DAY.exec(text))) return calendar(+m[2], MONTHS[m[1].slice(0, 3)], m[3], written);
  if ((m = DAY_MONTH.exec(text))) return calendar(+m[1], MONTHS[m[2].slice(0, 3)], m[3], written);
  if ((m = DIA_MES.exec(text))) return calendar(+m[1], MONTHS[m[2].slice(0, 3)], m[3], written);
  // "by the 28th", "antes del 18": only with an article in front.
  if (/^ ?(?:the|el) /.test(rest) && (m = BARE_DAY.exec(text))) {
    const base = new Date(written * DAY);
    const month = base.getUTCMonth() + (+m[1] < base.getUTCDate() ? 1 : 0);
    return calendar(+m[1], month % 12 + 1, base.getUTCFullYear() + (month > 11 ? 1 : 0), written);
  }
  return null;
}

// "the logs from today", "lo que cambié hoy": the word says which thing, not by when. Only what surely reads as past: a
// Spanish preterite written without its accent ("cambie") is not told apart from a wish, and stays for today.
const OF_TODAY = /(?<!\p{L})((?:from|since|desde) |(?:(?:what|everything|anything)(?: that)?|(?:the|all) (?:\p{L}+ )?\p{L}+(?: that)?) (?:i|we|you|they|he|she) (?:(?!need |proceed )\p{L}+ed|made|got|sent|wrote|built|saw|found|took|gave|ran|set|put|did) (?:(?:up|out|in) )?|(?:lo|(?:el|la|los|las) \p{L}+) que (?:(?:yo|tú|te|me|se|nos|le) ){0,2}(?:(?!esté )\p{L}+(?:é|í|ó|aste|iste|aron|ieron)|(?:he|has|ha|hemos|han) \p{L}+(?:ado|ido)|hice|hizo|puse|dije) )(?:today|tonight|hoy)(?![\p{L}'’])/gu;

/** The day a sentence asks for, or null. `raw` is the same sentence as it was written, accents and all. */
export function deadline(sentence, written, spanish, raw = sentence) {
  // Another day said next to a today that only describes wins. With none, it is read as before: in doubt, never later.
  const said = raw.toLowerCase().normalize("NFC"), rest = said.replace(OF_TODAY, "$1");
  if (rest !== said) {
    const other = deadline(fold(rest), written, spanish);
    if (other !== null) return other;
  }
  if (/(?<!\bde )(?<!\bpor )\bhoy\b|\besta (?:tarde|noche)\b|\b(?:today(?!'s)|tonight|eod|end of (?:the )?day)\b/.test(sentence)) return written;
  if (/\bpasado manana\b|\bday after tomorrow\b/.test(sentence)) return written + 2;
  if (/\btomorrow(?!'s)\b|(?<!\bla )(?<!\besta )(?<!\bcada )\bmanana\b/.test(sentence)) return written + 1;
  for (const m of sentence.matchAll(LIMIT)) {
    const start = m.index + m[0].length;
    // "antes del 29" and "para el 29" keep their article for the bare-day case.
    const article = /(?:\bdel|\bel)$/.test(m[0]) ? " el" : "";
    const found = dateAt(article + sentence.slice(start, start + 60), written, spanish);
    if (found !== null) return found;
  }
  return null;
}

/** Decides how to read "03/04": day first in Spanish. */
export const isSpanish = (folded) => (folded.match(/\b(?:el|la|de|que|los|para|antes|por)\b/g)?.length ?? 0) > (folded.match(/\b(?:the|you|and|to|is|of|before)\b/g)?.length ?? 0);

/** The strongest request in the text, or null. Ties go to the later one. */
function ask(text, written, today) {
  const all = paragraphs(text);
  const folded = fold(text.slice(-MAX_TEXT));
  const spanish = isSpanish(folded), other = elsewhere(text);
  let best = null;
  all.forEach((paragraph, index) => {
    const parts = sentences(paragraph, other), list = parts.map((part) => part.replace(/^• /, ""));
    let quote, plain; // cleaned once per paragraph: it can be long and hold thousands of questions
    list.forEach((raw, position) => {
      const sentence = fold(raw);
      // "if it fails, tell me" asks for nothing; "if you agree, confirm" does.
      if (CONDITIONAL.test(raw.toLowerCase()) && !raw.includes("?") && !AGREEMENT.test(sentence) && !other.agreed(raw)) return;
      if (POLITE.test(sentence) || CLOSER.test(sentence) || other.closer(raw)) return;
      // "I don't need the logo, but I need the fonts": only what follows the "but" still counts.
      const wanted = NEGATED.test(sentence) ? (sentence.split(/, (?:but|pero) /)[1] ?? "") : sentence;
      let code = REQUESTS.find(([, pattern]) => pattern.test(wanted))?.[0];
      if (!code && other.asks(raw)) code = "question";
      if (!code && other.request(raw)) code = "tell";
      if (code === "question" && other.offer(raw)) code = "offer";
      if (!code) return;
      if (KNOW.test(wanted)) {
        // Check quoted values only for a possible answer to this question.
        const next = (plain ??= sentences(paragraph, other, answerSpan))[position + 1] ?? sentences(all[index + 1] ?? "", other, answerSpan)[0] ?? "";
        if (settled(wanted, fold(next).replace(/^• /, ""))) return;
      }
      const told = RHETORICAL.test(sentence) || SELF_TOLD.test(sentence) || other.told(raw), below = parts[position + 1] ?? all[index + 1] ?? "";
      if (/[?？]/.test(raw) && ITEM.test(below) && listAnswers(sentence, raw, other)) return;
      // Early questions are usually rhetorical ones that the answer itself resolves.
      if (code === "question" && ((index < all.length - 3 && !TO_READER.test(sentence) && !other.you(raw)) || (told && position < list.length - 1 && !ITEM.test(below)))) return;
      if (code === "question" && position < list.length - 1 && other.answered(list[position + 1], raw)) return;
      const due = other.due(raw, written) ?? (other.sure ? null : deadline(sentence, written, spanish, raw));
      let level = 2;
      if (due !== null) level = due - today <= 2 ? 3 : 2;
      else if (code === "offer" || NO_RUSH.test(sentence)) level = 1;
      if (code === "offer") code = "question";
      if (due !== null) code = due < today ? "overdue" : due === today ? "due_today" : due === today + 1 ? "due_tomorrow" : "due_on";
      if (!best || level >= best.level) best = { level, code, due: due === null ? null : isoDay(due), quote: (quote ??= cut(clean(paragraph))) };
    });
  });
  return best;
}

const urgency = (level, code, quote = "") => ({ level, code, due: null, quote });
const lastParagraph = (text) => cut(clean(paragraphs(text).at(-1) ?? ""));

export function readUrgency(session, now = Date.now()) {
  const text = session.lastText ?? "";
  const { state, stateReason } = session;
  if (state === "waiting_permission") return urgency(3, "permission", lastParagraph(text));
  if (state === "waiting_input") return urgency(3, "input", lastParagraph(text));
  if (session.pendingSteer) return urgency(null, "pendingSteer");
  if (session.stopped) return urgency(null, "cut");
  if (session.queued && state !== "working") return urgency(2, "queued_unsent");
  if (state === "error") {
    const code = stateReason === "quota" ? "cut_quota" : stateReason === "connection" ? "cut_connection" : "cut";
    return urgency(2, code, lastParagraph(text));
  }
  if (state === "working") return urgency(null, "working");
  if (state !== "done") return urgency(null, "unknown");

  const written = new Date(session.lastActivityAt ?? now);
  const today = dayNumber(new Date(now));
  return ask(text, Number.isNaN(written.getTime()) ? today : dayNumber(written), today) ?? urgency(0, "none");
}
