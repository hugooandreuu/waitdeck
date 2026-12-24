// "By when", in the languages that urgency.js does not read by itself (it knows English and Spanish).
// Takes lowercased text that keeps its accents, and only what is clearly a date: "до 22.12" can be a version, so it says nothing.

const DAY = 86_400_000;

/** Day number of a calendar date, or null if it does not exist. Without a year, the next one that makes sense. */
export function calendar(day, month, year, written) {
  const make = (y) => {
    const d = new Date(Date.UTC(y, month - 1, day));
    return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d.getTime() / DAY : null;
  };
  if (year) return make(Number(year) % 100 + 2000);
  const thisYear = new Date(written * DAY).getUTCFullYear();
  const found = make(thisYear);
  return found !== null && written - found < 180 ? found : make(thisYear + 1);
}

const word = (source) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, "u");
const any = (source) => new RegExp(source, "u"); // no spaces between words
const ISO = "(?<iso>\\d{4}-\\d{2}-\\d{2})(?!\\d)";

/**
 * A language with spaces. `limit` = "before", "by" · `skip` = what may stand between it and the date · `days` = from Sunday
 * `numeric` = 28/12 or 28.12., with the day first · `bare` = the words that make a lone number a day of the month
 */
function spaced({ today, tomorrow, after, limit, skip, days, months, of = "", numeric, bare }) {
  const lead = `(?<![\\p{L}\\p{N}])(?:${limit}) (?:(?:${skip}) ){0,3}`, end = "(?![\\p{L}\\p{N}])";
  const weekday = `(?:${days.map((d, i) => `(?<w${i}>${d})`).join("|")})${end}`;
  const named = `(?<day>\\d{1,2})(?:er|º|°)?[.,]? ${of}(?:${months.map((m, i) => `(?<m${i + 1}>${m})`).join("|")})${end}(?:,? (?:de )?(?<year>\\d{4}))?`;
  return {
    today: word(today), tomorrow: word(tomorrow), after: word(after),
    // A date after the weekday says more than the weekday: "bis Freitag, den 8. Januar".
    dates: [
      new RegExp(`${lead}(?:(?:${days.join("|")})${end},? (?:(?:${skip}) ){0,2})?(?:${ISO}|${named}|${numeric})`, "u"),
      new RegExp(lead + weekday, "u"),
      new RegExp(`(?<![\\p{L}\\p{N}])(?:${bare}) (?<day>\\d{1,2})(?:er|º|°)?(?= ?[.,;:!?)]?(?:$| (?!%|€)\\p{L}))`, "u"),
    ],
  };
}

const SLASH = "(?<nday>\\d{1,2})\\/(?<nmonth>\\d{1,2})(?:\\/(?<nyear>\\d{4}|\\d{2}))?(?![\\d/])";
const DOTS = "(?<nday>\\d{1,2})\\.(?<nmonth>\\d{1,2})\\.(?<nyear>\\d{4})(?!\\d)";

/** A language without spaces, or that says "until" after the date. `week` = [this week, next week]. */
function joined({ today, tomorrow, after, week, days, dates }) {
  return { today: any(today), tomorrow: any(tomorrow), after: any(after), week: week.map(any), letters: days, dates: dates.map(any) };
}

const DUE = {
  de: spaced({
    today: "heute(?! morgen| früh)", tomorrow: "(?<!guten |am |jeden |heute |diesen |gestern )morgen", after: "übermorgen",
    limit: "bis|vor|spätestens|frist(?: ist)?|fällig", skip: "spätestens|zum|zu|am|dem|den|der|nächsten|nächstem|kommenden|kommendem|diesen|diesem|einschließlich",
    days: ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag|sonnabend"].map((d) => `(?:${d})(?:abend|mittag|morgen|nachmittag|früh)?`),
    months: ["januar|jan", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"],
    numeric: `${DOTS}|(?<=(?:zum|dem|den|am|tag,) )(?<sday>\\d{1,2})\\.(?<smonth>\\d{1,2})[.,](?!\\d)`, bare: "bis (?:spätestens )?zum|vor dem|spätestens am",
  }),
  fr: spaced({
    today: "aujourd'hui|ce soir|cet après-midi", tomorrow: "demain", after: "après[- ]demain",
    limit: "avant|d'ici|pour|au plus tard|jusqu'à|jusqu'au|échéance", skip: "le|la|au|à|ce",
    days: ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"],
    months: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
    numeric: SLASH, bare: "avant le|pour le|d'ici le|d'ici au|au plus tard le|jusqu'au",
  }),
  pl: spaced({
    today: "dzisiaj|dziś|do końca dnia", tomorrow: "jutr[oa]", after: "pojutrze",
    limit: "do|przed|najpóźniej|na", skip: "najpóźniej|w|we|dnia|najbliższ\\p{L}{1,3}|przyszł\\p{L}{1,3}|tego|ten|tę",
    days: ["niedziel[ięaą]", "poniedział(?:ek|ku|kiem)", "wtor(?:ek|ku|kiem)", "środ[ayęą]", "czwart(?:ek|ku|kiem)", "piąt(?:ek|ku|kiem)", "sobot[ayęą]"],
    months: ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"],
    numeric: DOTS, bare: "do dnia|przed dniem",
  }),
  "pt-BR": spaced({
    today: "(?<!de |por )hoje|até o (?:fim|final) do dia", tomorrow: "amanhã", after: "depois de amanhã",
    limit: "até|antes d[eoa]|para|no máximo|prazo", skip: "o|a|no|na|dia|esta|essa|este|próxim[oa]|máximo",
    // "até a segunda versão" is not a Monday.
    days: ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"].map((d) => (/a$/.test(d) ? `${d}(?:[- ]feira|(?=[.,;:!?)]|$| (?:à|às|de manhã|que vem|para|por favor|e|ou|se|senão|no|na)(?!\\p{L})))` : d)),
    months: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
    of: "de ", numeric: SLASH, bare: "(?:até|antes d|para) ?o dia|até dia",
  }),
  ru: spaced({
    today: "(?<!на )сегодня|до конца дня", tomorrow: "завтра", after: "послезавтра",
    // "среда" is also an environment: "на среду выполнения".
    limit: "до|к|ко|перед|не позднее|не позже|на|срок", skip: "конца|этой|этого|следующ\\p{L}{2,3}|ближайш\\p{L}{2,3}",
    days: ["воскресень(?:я|ю|е|ем)", "понедельник(?:а|у|ом)?", "вторник(?:а|у|ом)?", "сред(?:ы|е|у|ой)(?=[.,;:!?)]|$| (?:и|или|чтобы|пожалуйста|утр\\p{L}{1,2}|вечер\\p{L}{1,2}|включительно)(?!\\p{L}))", "четверг(?:а|у|ом)?", "пятниц(?:ы|е|у|ей)", "суббот(?:ы|е|у|ой)"],
    months: ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"],
    numeric: DOTS, bare: "(?!)",
  }),
  sv: spaced({
    today: "i ?dag|i ?kväll", tomorrow: "i ?morgon", after: "i ?övermorgon",
    limit: "före|innan|senast|till|fram till|tills", skip: "senast|på|den|nästa|nu på",
    days: ["söndag", "måndag", "tisdag", "onsdag", "torsdag", "fredag", "lördag"].map((d) => `${d}(?:en)?`),
    months: ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"],
    numeric: SLASH, bare: "(?:före|senast|till|innan) den",
  }),
  ja: joined({
    today: "(?:今日|本日)(?![のはも])|(?:今日|本日)の?(?:中|うち)|今夜", tomorrow: "(?:明日|あした)(?![のはも])", after: "明後日|あさって",
    week: ["今週", "来週"], days: "日月火水木金土",
    dates: [
      `(?:${ISO}|(?:(?<year>\\d{4})年)?(?<month>\\d{1,2})[月/](?<day>\\d{1,2})日?)(?:[(（].曜?日?[)）])?(?:の?(?:朝|昼|夕方|夜|正午|午前|午後)?(?:\\d{1,2}時)?)?(?:まで(?!の)|以前|より前|前に|が(?:締め?切り|期限))`,
      "(?<letter>[日月火水木金土])曜日?(?:の?(?:朝|昼|夕方|夜|正午|午前|午後)?(?:\\d{1,2}時)?)?(?:まで(?!の)|以前|より前|前に|中に|が(?:締め?切り|期限))",
    ],
  }),
  ko: joined({
    today: "오늘(?![의은도])", tomorrow: "내일(?![의은도모])", after: "모레",
    week: ["이번 ?주", "다음 ?주"], days: "일월화수목금토",
    dates: [
      `(?:${ISO}|(?:(?<year>\\d{4})년 ?)?(?<month>\\d{1,2})월 ?(?<day>\\d{1,2})일)(?: ?\\([월화수목금토일]\\))?(?: (?:오전|오후|저녁|아침|밤|정오|\\d{1,2}시)){0,2} ?(?:까지(?!의)|전에|전까지|이전)`,
      "(?<letter>[일월화수목금토])요일(?: (?:오전|오후|저녁|아침|밤|정오|\\d{1,2}시)){0,2} ?(?:까지(?!의)|전에|전까지|이전|안에|중으로)",
    ],
  }),
  zh: joined({
    today: "今天(?![的是])|今晚|今日内", tomorrow: "明天(?![的是])", after: "(?<!大)后天(?![的是])",
    week: ["[这本](?:个)?(?:周|星期|礼拜)", "下(?:个)?(?:周|星期|礼拜)"], days: "日一二三四五六",
    dates: [
      `(?:${ISO}|(?:(?<year>\\d{4})年)?(?<month>\\d{1,2})月(?<day>\\d{1,2})[日号])(?:早上|上午|中午|下午|晚上|下班)?(?:[之以]?前|截止|为止)`,
      `(?:截止到?|截至|最晚|最迟|不晚于|在) ?(?:${ISO}|(?:(?<year2>\\d{4})年)?(?<month2>\\d{1,2})月(?<day2>\\d{1,2})[日号])(?!的)`,
      "(?:周|星期|礼拜)(?<letter>[一二三四五六日天])(?:早上|上午|中午|下午|晚上|下班)?(?:[之以]?前|截止|为止)",
      "(?:截止到?|截至|最晚|最迟|不晚于) ?[这本下]?(?:个)?(?:周|星期|礼拜)(?<letter>[一二三四五六日天])",
    ],
  }),
};

function dayOf(g, rule, text, written) {
  if (g.iso) return calendar(+g.iso.slice(8), +g.iso.slice(5, 7), g.iso.slice(0, 4), written);
  const today = new Date(written * DAY), weekday = today.getUTCDay();
  if (g.letter) {
    const wanted = Math.max(rule.letters.indexOf(g.letter), 0); // 周天 is Sunday too
    // There the week starts on Monday, and "next Friday" is the one of next week.
    const monday = written - (weekday + 6) % 7, here = rule.week.findIndex((w) => w.test(text));
    return here < 0 ? written + ((wanted - weekday + 7) % 7 || 7) : monday + here * 7 + (wanted + 6) % 7;
  }
  const found = Object.keys(g).find((k) => /^w\d/.test(k) && g[k] !== undefined);
  if (found) return written + ((+found.slice(1) - weekday + 7) % 7 || 7);
  const day = +(g.day ?? g.day2 ?? g.nday ?? g.sday);
  const month = +(g.month ?? g.month2 ?? g.nmonth ?? g.smonth ?? Object.keys(g).find((k) => /^m\d/.test(k) && g[k] !== undefined)?.slice(1) ?? 0);
  if (month) return calendar(day, month, g.year ?? g.year2 ?? g.nyear, written);
  const at = today.getUTCMonth() + (day < today.getUTCDate() ? 1 : 0); // "bis zum 28."
  return calendar(day, at % 12 + 1, today.getUTCFullYear() + (at > 11 ? 1 : 0), written);
}

/** Day number of the limit that a sentence in `lang` gives, or null. */
export function dueIn(lang, text, written) {
  const rule = DUE[lang];
  if (!rule) return null;
  if (rule.after.test(text)) return written + 2;
  if (rule.today.test(text)) return written;
  if (rule.tomorrow.test(text)) return written + 1;
  for (const pattern of rule.dates) {
    const m = pattern.exec(text);
    const found = m && dayOf(m.groups, rule, text, written);
    if (found) return found;
  }
  return null;
}

const GERMAN_DAY = /(\d)\.(?=\s(?:\p{Ll}|(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)(?!\p{L})))/gu;
/** "28. Dezember" does not end a sentence. Same length, only for finding where they end. */
export const keepDays = (lang, text) => (lang === "de" ? text.replace(GERMAN_DAY, "$1,") : text);
