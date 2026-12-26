// "By when", in the languages that urgency.js does not read by itself (it knows English and Spanish).
// Takes lowercased text that keeps its accents, and only what is clearly a limit: "до 22.12" can be a version and "8/10" a fraction, so they say nothing.
// "Today" alone only counts when the person is asked to do something: "can you check it today", not "shall I delete today's logs".

const DAY = 86_400_000;

/** Day number of a calendar date, or null if it does not exist. Without a year, the next one that makes sense. */
export function calendar(day, month, year, written) {
  const make = (y) => {
    const d = new Date(Date.UTC(y, month - 1, day));
    return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d.getTime() / DAY : null;
  };
  if (year) return make(Number(year) + (Number(year) < 100 ? 2000 : 0));
  const thisYear = new Date(written * DAY).getUTCFullYear();
  const found = make(thisYear);
  return found !== null && written - found < 180 ? found : make(thisYear + 1);
}

const any = (source) => new RegExp(source, "u");
const every = (source) => new RegExp(source, "gu"); // a fraction before the date does not hide it
const word = (source) => any(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`);
const ISO = "(?<iso>\\d{4}-\\d{2}-\\d{2})(?!\\d)";

/**
 * A language with spaces. `limit` = "before", "by" · `soft` = "for", a limit only when something is asked · `skip` = what may stand between it and the date
 * `close` = "by the end of the day" · `from` = before "today" they make it something else: "of today", "from today" · `can` = "can you", which asks too
 * `days` = from Sunday · `numeric` = 28/12 or 28.12., with the day first · `bare` = the words that make a lone number a day of the month, and `then` what may follow it
 */
function spaced({ close, today, tomorrow, after, from, can = "(?!)", limit, soft = "(?!)", skip, days, months, of = "", numeric, bare, then = "(?!)" }) {
  const start = "(?<![\\p{L}\\p{N}])", end = "(?![\\p{L}\\p{N}])", lead = (words) => `${start}(?:${words}) (?:(?:${skip}) ){0,3}`;
  const weekday = `(?:${days.map((d, i) => `(?<w${i}>${d})`).join("|")})${end}`;
  const named = `(?<day>\\d{1,2})(?:er|º|°)?[.,]? ${of}(?:${months.map((m, i) => `(?<m${i + 1}>${m})`).join("|")})${end}(?:[.,]{0,2} (?:de )?(?<year>\\d{4}))?`;
  // A date after the weekday says more than the weekday: "bis Freitag, den 8. Januar".
  const dated = (words) => `${lead(words)}(?:(?:${days.join("|")})${end},? (?:(?:${skip}) ){0,2})?`;
  const alone = (words) => word(`(?<!(?<!\\p{L})(?:${from}) |d')(?:${words})`);
  return {
    can: word(can), close: word(close), today: alone(today), tomorrow: alone(tomorrow), after: alone(after),
    byAfter: any(`${lead(limit)}(?:${after})${end}`), byTomorrow: any(`${lead(limit)}(?:${tomorrow})${end}`),
    dates: [every(`${dated(limit)}(?:${ISO}|${named}|${numeric})`), every(lead(limit) + weekday), every(`${start}(?:${bare}) (?<day>\\d{1,2})(?:er|º|°)?(?:[.,]?$|\\.?,? ?[;:!?)]|\\.?,? (?:${then})${end})`)],
    soft: [every(`${dated(soft)}(?:${ISO}|${named})`), every(lead(soft) + weekday)],
  };
}

const YEAR = "(?<nday>\\d{1,2})[./](?<nmonth>\\d{1,2})[./](?<nyear>\\d{4})(?!\\d)";
const SLASH = `${YEAR}|(?<sday>\\d{1,2})\\/(?<smonth>\\d{1,2})(?:\\/(?<syear>\\d{2}))?(?![\\d/])`;

/** A language without spaces, or that says "until" after the date. `weeks` = how many weeks from this one. */
function joined({ weeks, letters, dates, ...words }) {
  return { ...Object.fromEntries(Object.entries({ can: "(?!)", ...words }).map(([k, v]) => [k, any(v)])), weeks, letters, dates: dates.map(every), soft: [] };
}
const JA_TIME = "(?:の?(?:朝|昼|夕方|夜|正午|午前|午後)?(?:\\d{1,2}時)?)?", JA_BY = "(?:まで(?!の)|以前(?!の)|より前(?!の)|前に|が(?:締め?切り|期限))", JA_NOT = "(?!の|は|も|から|以降|[^、。]{0,10}(?:した|された|している))";
const KO_TIME = "(?: (?:오전|오후|저녁|아침|밤|정오|\\d{1,2}시)){0,2} ?", KO_BY = "(?:까지(?!의)|전에|전까지|이전(?:에|까지))", KO_VERB = "(?= (?:바로 |꼭 )?[가-힣]{1,6} ?(?:주세요|주십시오|주시|줘|하세요|부탁))";
const ZH_TIME = "(?:早上|上午|中午|下午|晚上|下班)?", ZH_DONE = "(?:创建|生成|产生|修改|更新|上传|提交|发布|收到|删除|添加|写)?的", ZH_BY = `(?:(?:[之以]?前|为止)(?!${ZH_DONE})|截止)`, ZH_LIMIT = "(?:截止到?|最晚|最迟|不晚于) ?", ZH_NOT = `(?!起|开始|以后|之后|[^，。？]{0,4}${ZH_DONE.replace("?的", "的")}|的|是)`;

const DUE = {
  de: spaced({
    close: "(?:bis|vor) (?:zum )?(?:ende des tages|tagesende|feierabend)", can: "kannst du|könntest du|können sie|könnten sie",
    today: "heute(?! morgen| früh)", tomorrow: "morgen", after: "übermorgen", from: "von|vom|seit|ab|für|wie|guten|am|der|dem|den|jeden|ganzen|heute|diese[mnr]|gestern|gestrigen",
    limit: "bis|vor|spätestens|frist(?: ist)?|fällig", skip: "spätestens|zum|zu|am|dem|den|der|nächsten|nächstem|kommenden|kommendem|diesen|diesem|einschließlich",
    days: ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag|sonnabend"].map((d) => `(?:${d})(?:abend|mittag|morgen|nachmittag|früh)?`),
    months: ["januar|jan", "februar|feb", "märz", "april|apr", "mai", "juni|jun", "juli|jul", "august|aug", "september|sept?", "oktober|okt", "november|nov", "dezember|dez"],
    numeric: `${YEAR}|(?<=(?:zum|dem|den|am|(?:tag|woch|abend),) )(?<sday>\\d{1,2})\\.(?<smonth>\\d{1,2})[.,](?!\\d)`, bare: "bis (?:spätestens )?zum|vor dem|spätestens am", then: "die|das|den|dem|ein|eine[nm]?|deine|mir|mich|uns|an|per|ob|danach|dann|sonst|bescheid|rückmeldung|feedback|\\p{L}{2,20}en(?= ?[?.!]?$)",
  }),
  fr: spaced({
    close: "(?:avant|d'ici) (?:la |à la )?fin de (?:la )?journée|(?:avant|d'ici) ce soir",
    today: "aujourd'hui|ce soir|cet après-midi", tomorrow: "(?<!après[- ])demain", after: "après[- ]demain", from: "de|depuis|dès|qu'à",
    limit: "avant|d'ici|au plus tard|jusqu'à|jusqu'au|échéance", soft: "pour", skip: "le|la|au|à|ce",
    days: ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"],
    months: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
    numeric: SLASH, bare: "avant le|d'ici le|d'ici au|au plus tard le|jusqu'au", then: "à|pour|s'il|afin|au plus tard",
  }),
  pl: spaced({
    close: "do końca dnia", can: "możesz|możecie",
    today: "dzisiaj|dziś", tomorrow: "jutr[oa]", after: "pojutrze", from: "z|od|na",
    limit: "do|przed|najpóźniej", skip: "najpóźniej|w|we|dnia|najbliższ\\p{L}{1,3}|przyszł\\p{L}{1,3}|tego|ten|tę",
    days: ["niedziel[ięaą]", "poniedział(?:ek|ku|kiem)", "wtor(?:ek|ku|kiem)", "środ[ayęą]", "czwart(?:ek|ku|kiem)", "piąt(?:ek|ku|kiem)", "sobot[ayęą]"],
    months: ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"],
    numeric: YEAR, bare: "do dnia|przed dniem",
  }),
  "pt-BR": spaced({
    close: "até o (?:fim|final) do dia", can: "você pode(?:ria)?",
    today: "hoje", tomorrow: "(?<!depois de )amanhã", after: "depois de amanhã", from: "de|desde|por",
    limit: "até|antes d[eoa]|no máximo|prazo", soft: "para", skip: "o|a|no|na|dia|esta|essa|este|próxim[oa]|máximo",
    // "até a segunda versão" is not a Monday, nor "até a quinta ou sexta compra" a Thursday.
    days: ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"].map((d) => (/a$/.test(d) ? `${d}(?:[- ]feira|(?=[.,;:!?)]|$| (?:à|às|de manhã|que vem|para|por favor|se|senão|no|na)(?!\\p{L})))` : d)),
    months: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
    of: "de ", numeric: SLASH, bare: "(?:até|antes d) ?o dia|até dia", then: "às|para|por favor|no máximo",
  }),
  ru: spaced({
    close: "до конца дня", can: "можете|можешь",
    today: "сегодня", tomorrow: "завтра", after: "послезавтра", from: "за|на|с|от",
    // "среда" is also an environment, and "на" says when a thing happens, not by when.
    limit: "до|к|ко|перед|не позднее|не позже|срок", skip: "конца|этой|этого|следующ\\p{L}{2,3}|ближайш\\p{L}{2,3}",
    days: ["воскресень(?:я|ю|ем)", "понедельник(?:а|у|ом)", "вторник(?:а|у|ом)", "среды(?=[.,;:!?)]|$| (?:чтобы|пожалуйста|включительно)(?!\\p{L}))", "четверг(?:а|у|ом)", "пятниц(?:ы|е|ей)", "суббот(?:ы|е|ой)"],
    months: ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"],
    numeric: YEAR, bare: "(?:до|не позднее|не позже)(?= \\d{1,2} числа)", then: "числа",
  }),
  sv: spaced({
    close: "(?:före|innan|till) (?:slutet av dagen|dagens slut)", can: "kan du|kunde du",
    today: "i ?dag|i ?kväll", tomorrow: "i ?morgon", after: "i ?övermorgon", from: "från|för|sedan|med|av",
    limit: "före|innan|senast|fram till", soft: "till|tills", skip: "senast|på|den|nästa|nu på",
    days: ["söndag", "måndag", "tisdag", "onsdag", "torsdag", "fredag", "lördag"].map((d) => `${d}(?:en)?`),
    months: ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"],
    numeric: SLASH, bare: "(?:före|senast|innan) den", then: "tack|så|för att",
  }),
  ja: joined({
    close: "(?:今日|本日)の?(?:中に|うちに)", today: `(?:今日|本日|今夜)${JA_NOT}`, tomorrow: `(?:明日|あした)${JA_NOT}`, after: `(?:明後日|あさって)${JA_NOT}`,
    byTomorrow: `(?:明日|あした)${JA_TIME}${JA_BY}`, byAfter: `(?:明後日|あさって)${JA_TIME}${JA_BY}`,
    weeks: { 今週: 0, 来週: 1, 再来週: 2 }, letters: "日月火水木金土",
    dates: [
      `(?:${ISO}|(?:(?<year>\\d{4})年)?(?<month>\\d{1,2})月(?<day>\\d{1,2})日)(?:[(（].曜?日?[)）])?${JA_TIME}${JA_BY}`,
      `(?<![\\d./])(?<month2>\\d{1,2})\\/(?<day2>1[3-9]|2\\d|3[01])(?:[(（].曜?日?[)）])?${JA_TIME}(?:までに|以前|より前|前に|が(?:締め?切り|期限))`,
      `(?:(?<week>再来週|来週|今週)の?)?(?<letter>[日月火水木金土])曜日?${JA_TIME}(?:${JA_BY}|中に)`,
    ],
  }),
  ko: joined({
    // "오늘 로그를 확인해 주세요" can be today's logs: the day only counts right before the verb.
    close: `오늘 ?(?:중|안)(?:으로|에)|오늘${KO_TIME}${KO_BY}`, today: `오늘${KO_VERB}`, tomorrow: `내일${KO_VERB}`, after: `모레${KO_VERB}`,
    byTomorrow: `내일${KO_TIME}${KO_BY}`, byAfter: `모레${KO_TIME}${KO_BY}`,
    weeks: { 이번주: 0, 다음주: 1, 다다음주: 2 }, letters: "일월화수목금토",
    dates: [
      `(?:${ISO}|(?:(?<year>\\d{4})년 ?)?(?<month>\\d{1,2})월 ?(?<day>\\d{1,2})일)(?: ?\\([월화수목금토일]\\))?${KO_TIME}${KO_BY}`,
      `(?:(?<week>다다음 ?주|다음 ?주|이번 ?주) ?)?(?<letter>[일월화수목금토])요일${KO_TIME}(?:${KO_BY}|안에|중으로)`,
    ],
  }),
  zh: joined({
    close: `(?:今[天日晚])(?:下班)?[之以]?[前内](?!${ZH_DONE})`, today: `今[天日晚]${ZH_NOT}`, tomorrow: `明[天日]${ZH_NOT}`, after: `(?<![大滞])后天(?!数)${ZH_NOT}`,
    byTomorrow: `明[天日]${ZH_TIME}${ZH_BY}|${ZH_LIMIT}明[天日]`, byAfter: `(?<![大滞])后天${ZH_TIME}${ZH_BY}|${ZH_LIMIT}后天`,
    weeks: { 这: 0, 本: 0, 下: 1, 下下: 2 }, letters: "日一二三四五六",
    dates: [
      `(?:${ISO}|(?:(?<year>\\d{4})年)?(?<month>\\d{1,2})月(?<day>\\d{1,2})[日号]|(?<![\\d./])(?<month2>\\d{1,2})\\/(?<day2>1[3-9]|2\\d|3[01])) ?${ZH_TIME}${ZH_BY}`,
      `${ZH_LIMIT}(?:${ISO}|(?:(?<year>\\d{4})年)?(?<month>\\d{1,2})月(?<day>\\d{1,2})[日号])(?!的)`,
      `(?<week>下下|[这本下])?(?:个)?(?:周|星期|礼拜)(?<letter>[一二三四五六日天])${ZH_TIME}${ZH_BY}`,
      `${ZH_LIMIT}(?<week>下下|[这本下])?(?:个)?(?:周|星期|礼拜)(?<letter>[一二三四五六日天])`,
    ],
  }),
};

function dayOf(m, rule, text, written) {
  const g = m.groups;
  if (g.iso) return calendar(+g.iso.slice(8), +g.iso.slice(5, 7), g.iso.slice(0, 4), written);
  const today = new Date(written * DAY), weekday = today.getUTCDay(), next = (day) => written + ((day - weekday + 7) % 7 || 7);
  if (g.letter) {
    const wanted = Math.max(rule.letters.indexOf(g.letter), 0); // 周天 is Sunday too
    if (!g.week) return next(wanted);
    // There the week starts on Monday, and "next Friday" is the one of next week. The Friday of this week is not one that has gone by.
    const found = written - (weekday + 6) % 7 + rule.weeks[g.week.replace(" ", "")] * 7 + (wanted + 6) % 7;
    return found < written ? next(wanted) : found;
  }
  const found = Object.keys(g).find((k) => /^w\d/.test(k) && g[k] !== undefined);
  if (found) return next(+found.slice(1));
  const day = +(g.day ?? g.day2 ?? g.nday ?? g.sday);
  const month = +(g.month ?? g.month2 ?? g.nmonth ?? g.smonth ?? Object.keys(g).find((k) => /^m\d/.test(k) && g[k] !== undefined)?.slice(1) ?? 0);
  // "avant 8/10 essais" is a fraction and "24/7" is always; "avant le 8/10" is a date.
  if (g.sday && !g.syear && (day <= month || (day === 24 && month === 7)) && /\//.test(m[0]) && !/ (?:le|au|dia|den) \d{1,2}\/\d{1,2}$/.test(m[0])) return null;
  if (month) return calendar(day, month, g.year ?? g.nyear ?? g.syear, written);
  const at = today.getUTCMonth() + (day < today.getUTCDate() ? 1 : 0); // "bis zum 28."
  return calendar(day, at % 12 + 1, today.getUTCFullYear() + (at > 11 ? 1 : 0), written);
}

/** Day number of the limit that a sentence in `lang` gives, or null. `asked` = it asks the person to do something · `sure` = the whole message is in that language. */
export function dueIn(lang, text, written, asked, sure) {
  const rule = DUE[lang];
  if (!rule) return null;
  asked ||= rule.can.test(text);
  if (!asked && !sure) return null;
  if (rule.close.test(text)) return written;
  if (rule.byAfter.test(text)) return written + 2;
  if (rule.byTomorrow.test(text)) return written + 1;
  for (const pattern of asked ? [...rule.dates, ...rule.soft] : rule.dates) {
    for (const m of text.matchAll(pattern)) { const found = dayOf(m, rule, text, written); if (found) return found; }
  }
  if (!asked) return null;
  return rule.after.test(text) ? written + 2 : rule.today.test(text) ? written : rule.tomorrow.test(text) ? written + 1 : null;
}

const SHORT = "Jan|Feb|Apr|Jun|Jul|Aug|Sept?|Okt|Nov|Dez";
// A capital after "dem 28." may start a sentence ("Danach geht es live") or be what is counted ("dem 1. Neustart").
const STARTS = "Danach|Dann|Sonst|Ich|Wir|Du|Sie|Er|Es|Das|Die|Der|Den|Dem|Ein|Eine|Bitte|Kannst|Können|Soll|Sollen|Darf|Möchtest|Willst|Wenn|Falls|Ohne|Vorher|Und|Oder|Aber|Sobald|Nach|Bis|Im|In|Am|Mit|Sag|Gib|Alles|Alle|Damit|Dazu|Dafür|Außerdem|Welche[nrs]?|Was|Wie|Wer|Ist|Hast|Passt|Morgen|Übermorgen|Heute|Spätestens|Vielen|Danke|Dies(?:e[rs]?)?|Dein[e]?|Ihre?|Unser[e]?|Mein[e]?|Kein[e]?|Alternativ|Ansonsten|Andernfalls|Zusätzlich|Jetzt|Nur|Noch|Zum|Für|Von|Vor|Seit|So|Hier|Dort|Dadurch|Deshalb|Dabei|Denn|Man|Ob|Wo|Wann|Warum|Wird|Werden|Sind|Hat|Haben|Bestätige|Schick|Prüfe|Optional|Anschließend|Zuerst|Zudem|Weil|Während|Könntest|Könnten|Könnte|Würdest|Würden|Lass|Melde|Auf|An|Aus|Bei|Um|Wir";
const NOUN = `(?=\\s(?!(?:${STARTS})(?!\\p{L}))\\p{L})`; // goes on: a small letter, or a capital that starts no sentence
// After "bis zum 28." a noun with its verb is a new sentence ("Staging ist bereit"); with an infinitive, or none, it goes on ("Bescheid geben?").
const LIMIT = "(?<=(?<!\\p{L})(?:bis(?: spätestens)? zum|vor dem|spätestens am) \\d{1,2})", VERB = "(?:\\p{Ll}{1,20}t|sind|war|waren|\\p{Ll}{2,20}en(?! ?[?.!]| ?$))";
const GERMAN_DAY = new RegExp([
  `(\\d)\\.(?=\\s(?:\\p{Ll}|(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|${SHORT})(?!\\p{L})))`,
  `${LIMIT}\\.(?!\\s\\p{Lu}[\\p{L}\\d-]{0,30} ${VERB}(?!\\p{L}))${NOUN}`,
  `(?<!(?:bis(?: spätestens)? zum|vor dem|spätestens am) \\d{1,2})(?<=(?<!\\p{L})(?:dem|den|der|die|das|zum|zur|am|im|vom|beim|jede[mnrs]?) \\d{1,2})\\.${NOUN}`,
  `(?<=(?<![\\d.])\\d{1,2}\\.\\d{1,2})\\.${NOUN}`, // 28.12. Bescheid
  `(?<=\\d\\.\\s(?:${SHORT}))\\.(?:(?=\\s\\d)|${NOUN})`,
].join("|"), "gu");
/** "28. Dezember" and "1. Neustart" do not end a sentence. Same length, only for finding where they end. */
export const keepDays = (lang, text) => (lang === "de" ? text.replace(GERMAN_DAY, (_, digit) => `${digit ?? ""},`) : text);
