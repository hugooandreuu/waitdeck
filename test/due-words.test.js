import test from "node:test";
import assert from "node:assert/strict";
import { readAsks } from "../src/core/asks.js";
import { readUrgency } from "../src/core/urgency.js";

const NOW = new Date(2026, 11, 23, 12).getTime(); // a Wednesday
const due = (text) => {
  const session = { lastText: text, state: "done", lastActivityAt: new Date(NOW).toISOString() };
  const [ask] = readAsks(session, NOW);
  const { due } = readUrgency(session, NOW);
  assert.equal(ask?.due ?? null, due, `the question and the urgency agree: ${text}`);
  return due;
};

const DATES = {
  de: [
    ["Bitte bestätige den Namen bis Freitag.", "12-25"], ["Ich brauche deine Freigabe bis morgen.", "12-24"], ["Kannst du das heute noch prüfen?", "12-23"],
    ["Bitte schick mir die Texte bis zum 28. Dezember, danach geht es live.", "12-28"], ["Ich brauche bis zum 28.12. die Daten für die Rechnung.", "12-28"],
    ["Bitte bestätige bis übermorgen.", "12-25"], ["Bitte bestätige das spätestens am Montag, den 4. Januar.", "2027-01-04"], ["Bitte bestätige den Termin bis zum 28.", "12-28"],
    ["Soll ich das Skript wie gestern Morgen starten?", null], ["Kannst du bestätigen, dass wir bis Python 3.12 unterstützen?", null], ["Soll ich die Tests vor dem Build ausführen?", null],
  ],
  fr: [
    ["Peux-tu confirmer le nom avant vendredi ?", "12-25"], ["J'ai besoin de ton accord d'ici demain.", "12-24"], ["Peux-tu vérifier les DNS aujourd'hui ?", "12-23"],
    ["Envoie-moi les textes avant le 28 décembre.", "12-28"], ["Envoie-moi la facture avant le 28/12.", "12-28"], ["Confirme-le après-demain au plus tard.", "12-25"],
    ["Peux-tu signer le contrat avant le 4 janvier 2027 ?", "2027-01-04"], ["Peux-tu signer avant le 28 ?", "12-28"], ["Dois-je lancer les tests avant le build ?", null], ["Dois-je prévoir une limite pour 20 % des utilisateurs ?", null],
  ],
  pl: [
    ["Potwierdź nazwę do piątku.", "12-25"], ["Potrzebuję twojej zgody do jutra.", "12-24"], ["Czy możesz to sprawdzić dzisiaj?", "12-23"],
    ["Wyślij mi teksty do 28 grudnia.", "12-28"], ["Wyślij mi fakturę przed 28.12.2026.", "12-28"], ["Proszę potwierdź najpóźniej w poniedziałek.", "12-28"],
    ["Czy mam zaktualizować Node do 22.12?", null], ["Czy mam zmienić to na środowisko testowe?", null],
  ],
  pt: [
    ["Você pode confirmar o nome até sexta?", "12-25"], ["Preciso da sua aprovação até amanhã.", "12-24"], ["Você pode verificar o DNS hoje?", "12-23"],
    ["Me envie os textos até 28 de dezembro.", "12-28"], ["Você pode me enviar a fatura antes de 28/12?", "12-28"], ["Me envie os dados até segunda-feira, por favor.", "12-28"], ["Me envie os dados até o dia 28.", "12-28"],
    ["Você quer que eu mantenha a API antiga até a segunda versão?", null], ["Posso publicar a versão de hoje?", null],
  ],
  ru: [
    ["Подтвердите название до пятницы.", "12-25"], ["Мне нужно ваше согласие до завтра.", "12-24"], ["Можете проверить DNS сегодня?", "12-23"],
    ["Пришлите мне тексты до 28 декабря.", "12-28"], ["Пришлите мне счёт до 28.12.2026.", "12-28"], ["Подтвердите не позднее понедельника.", "12-28"], ["Подтвердите это послезавтра.", "12-25"],
    ["Обновить Node до 22.12?", null], ["Перенести это на среду выполнения Node?", null],
  ],
  sv: [
    ["Kan du bekräfta namnet före fredag?", "12-25"], ["Jag behöver ditt godkännande senast i morgon.", "12-24"], ["Kan du kontrollera DNS idag?", "12-23"],
    ["Skicka mig texterna före den 28 december.", "12-28"], ["Skicka mig fakturan senast 28/12.", "12-28"], ["Bekräfta senast på måndag, tack.", "12-28"], ["Ska jag köra testerna före bygget?", null],
  ],
  ja: [
    ["金曜日までに名前を確認してください。", "12-25"], ["明日までに承認をお願いします。", "12-24"], ["今日中にDNSを確認してください。", "12-23"],
    ["12月28日までに文章を送ってください。", "12-28"], ["来週の金曜日までに請求書を送ってください。", "2027-01-01"], ["明後日までに返信をお願いします。", "12-25"], ["今日の変更を公開しますか？", null], ["金曜日までの売上を表示しますか？", null],
  ],
  ko: [
    ["금요일까지 이름을 확인해 주세요.", "12-25"], ["내일까지 승인해 주세요.", "12-24"], ["오늘 DNS를 확인해 주세요.", "12-23"],
    ["12월 28일까지 문구를 보내 주세요.", "12-28"], ["다음 주 금요일까지 청구서를 보내 주세요.", "2027-01-01"], ["오늘의 변경 사항을 배포할까요?", null],
  ],
  zh: [
    ["请在周五之前确认名称。", "12-25"], ["请在明天之前批准。", "12-24"], ["请今天检查一下 DNS。", "12-23"],
    ["请在12月28日前把文案发给我。", "12-28"], ["请在下周五前把发票发给我。", "2027-01-01"], ["最晚周一请确认。", "12-28"], ["要发布今天的更改吗？", null],
  ],
};

for (const [lang, cases] of Object.entries(DATES)) {
  test(`dates in ${lang}: a limit is read, and what only looks like one is not`, () => {
    for (const [text, expected] of cases) assert.equal(due(text), expected && (expected.length > 5 ? expected : `2026-${expected}`), text);
  });
}

test("a long hostile text has its dates read quickly", () => {
  for (const piece of ["bis zum am dem den ", "avant le la ", "до конца этой ", "bitte bis 28. ", "금요일 오전 오후 ", "até a o dia "]) {
    const start = performance.now();
    due(`${piece.repeat(20000 / piece.length)}?`);
    assert.ok(performance.now() - start < 1500, piece);
  }
});
