import test from "node:test";
import assert from "node:assert/strict";
import { readAsks } from "../src/core/asks.js";
import { readUrgency } from "../src/core/urgency.js";

const on = (day) => new Date(2026, 11, day, 12).getTime();
const due = (text, now = on(23)) => { // the 23rd is a Wednesday
  const session = { lastText: text, state: "done", lastActivityAt: new Date(now).toISOString() };
  const [ask] = readAsks(session, now);
  const { due } = readUrgency(session, now);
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
    ["금요일까지 이름을 확인해 주세요.", "12-25"], ["내일까지 승인해 주세요.", "12-24"], ["DNS를 오늘 확인해 주세요.", "12-23"],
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

// What only looks like a limit: ordinals, fractions, versions, days that do not exist, and "today" as part of a name.
const NOTHING = [
  "Bitte schick mir die Datei bis zum 29. Februar.", "Envoie-moi le fichier avant le 29 février.", "Me envie o arquivo até o dia 29 de fevereiro.", "Skicka mig filen före den 29 februari.",
  "Faut-il lancer la migration avant le 1er déploiement ?", "Dois-je paginer les résultats jusqu'au 20 par page ?", "Bitte leere den Cache vor dem 1. Neustart.", "Soll ich den Retry vor dem 2. fehlgeschlagenen Versuch abbrechen?", "Ska jag behålla fallbacken till den 15 sekunder långa timeouten?",
  "Dois-je afficher une alerte avant 8/10 essais ?", "Dois-je garder le fallback pour 1/2 seconde ?", "Qual mensagem devo mostrar para 8/10 tentativas?", "Ska jag sätta gränsen till 8/10 försök?", "Python 3.11/12まで対応しますか？", "リトライ比率を1/3まで下げますか？",
  "这个 bug 是在 12月20日 引入的，要回滚吗？", "证书是在 2026-11-15 过期的，要重新生成吗？", "保留日志的滞后天数要改成 7 天吗？",
  "Soll ich das Backup vom gestrigen Morgen wiederherstellen?", "Soll ich die Änderungen von heute veröffentlichen?", "Dois-je publier les changements d'aujourd'hui ?", "On garde la sauvegarde de demain dans un dossier séparé ?",
  "Czy mam usunąć logi z dzisiaj?", "Czy nowy cennik ma obowiązywać od jutra?", "Czy mam ustawić harmonogram backupu na piątek?", "Posso revisar o rascunho de amanhã?", "Devo aplicar o desconto até a quinta ou sexta compra?",
  "Удалить логи за сегодня?", "Отменить рассылку на завтра?", "Переключить деплой на среду?", "Настроить запуск бэкапа на воскресенье?", "Ska jag rensa loggarna från idag?", "Ska jag pausa utskicket för imorgon?",
  "明後日の変更を公開しますか？", "明日から新しい料金プランを適用しますか？", "今日作成した一時ブランチを削除しますか？", "오늘 로그를 삭제할까요?", "내일 배포에 이 패치를 포함할까요?", "모레의 배포 일정을 취소할까요?", "내일부터 캐시를 활성화할까요?", "今天创建的临时分支要删除吗？", "明天开始启用新费率吗？",
  "Devo mostrar um alerta antes de 8/10 tentativas?", "Devo parar o retry antes de 3/15 tentativas?", "Posso manter o monitor ativo antes de 24/7?", "Posso apagar o rascunho esta tarde?",
  "要清理 12月20日之前的旧日志吗？", "要显示周五之前的销售额吗？", "要删除12月20日之前创建的文件吗？", "12月20日以前のログを削除しますか？", "12월 20일 이전 로그를 삭제할까요?", "오늘 올린 파일을 확인해 주세요.", "오늘 로그를 확인해 주세요.",
  "Hold release till 03/04?", "Retry till 8/10?", "Bitte prüfe die Änderungen von heute.", "Peux-tu relire les notes d'aujourd'hui ?", "今日作成したブランチを確認してください。", "请检查今天创建的分支。",
];
test("what only looks like a limit gives no date", () => {
  for (const text of NOTHING) assert.equal(due(text), null, text);
});

test("an ordinal in German does not cut the question", () => {
  const [ask] = readAsks({ lastText: "Bitte leere den Cache vor dem 1. Neustart.", state: "done", lastActivityAt: new Date(on(23)).toISOString() }, on(23));
  assert.equal(ask.text, "Bitte leere den Cache vor dem 1. Neustart.");
});

test("what is quoted between single quotes asks nothing, in any language", () => {
  const read = (lastText) => readAsks({ lastText, state: "done", lastActivityAt: new Date(on(23)).toISOString() }, on(23)).map((a) => a.text);
  assert.deepEqual(read("I changed the button label to '공개할까요?' in the modal. Should I deploy?"), ["Should I deploy?"]);
  assert.deepEqual(read("He cambiado el texto del botón por 'Voulez-vous continuer ?' en el modal. ¿Despliego?"), ["¿Despliego?"]);
  assert.deepEqual(read("He cambiado el aviso por '¿Eliminar cuenta?' en el modal."), []);
  assert.deepEqual(read("Kannst du mir bis zum 28. Jan. Bescheid geben?"), ["Kannst du mir bis zum 28. Jan. Bescheid geben?"]);
  assert.deepEqual(read("Bitte schick mir die Texte bis zum 28. Morgen geht es live."), ["Bitte schick mir die Texte bis zum 28."]);
});

test("a week or a short month next to the day changes it, and one further away does not", () => {
  for (const [text, day, expected] of [
    ["今週の変更を月曜日までに確認してください。", 25, "2026-12-28"], ["이번 주 변경 사항을 월요일까지 확인해 주세요.", 25, "2026-12-28"], ["请在周一之前确认本周的更改。", 25, "2026-12-28"],
    ["来週のリリースに向けて、金曜日までに名前を確認してください。", 23, "2026-12-25"], ["다음 주 배포를 위해 금요일까지 승인해 주세요.", 23, "2026-12-25"], ["为了下周的发布，请在周五前确认。", 23, "2026-12-25"],
    ["请在下下周五前确认名称。", 23, "2027-01-08"], ["来週の金曜日までに確認してください。", 28, "2027-01-08"], ["今週の金曜日までに確認してください。", 27, "2027-01-01"],
    ["Bitte schick mir die Texte bis zum 28. Jan.", 23, "2027-01-28"], ["Bitte bestätige den Termin bis Mittwoch, 6.1.", 23, "2027-01-06"], ["Bitte bestätige den Termin bis Sonnabend, 9.1.", 23, "2027-01-09"],
    ["Kannst du die Preise morgen früh prüfen?", 23, "2026-12-24"], ["Bitte bestätige den Termin bis zum 15. Jan. 2028.", 23, "2028-01-15"], ["Bitte schick mir die Texte bis zum 28. Morgen geht es live.", 23, "2026-12-28"], ["Kannst du mir bis zum 28. Jan. Bescheid geben?", 23, "2027-01-28"], ["Kannst du mir bis zum 28.12. Bescheid geben?", 23, "2026-12-28"], ["Kannst du das heute prüfen?", 23, "2026-12-23"], ["Me envie o logo para sexta-feira.", 23, "2026-12-25"],
    ["请下下周五前确认名称。", 23, "2027-01-08"], ["请明天下午前确认名称。", 23, "2026-12-24"], ["请今日内确认名称。", 23, "2026-12-23"], ["请今天确认新的域名。", 23, "2026-12-23"], ["请明天把你的密钥发给我。", 23, "2026-12-24"],
    ["Bitte bestätige das bis 28. Dez.", 23, "2026-12-28"], ["Bitte schick mir die Texte bis zum 28. Danach geht es live.", 23, "2026-12-28"], ["Peux-tu valider ça d'ici la fin de la journée ?", 23, "2026-12-23"], ["Peux-tu signer avant le 28.12.2026 ?", 23, "2026-12-28"],
    ["Peux-tu signer avant le 5/1 ?", 23, "2027-01-05"], ["Proszę wyślij mi fakturę do 28/12/2026.", 23, "2026-12-28"], ["Пришлите счёт до 28/12/2026.", 23, "2026-12-28"], ["Пришлите тексты до 28 числа.", 23, "2026-12-28"], ["Jag behöver svar före slutet av dagen.", 23, "2026-12-23"],
    ["明日の夕方までに承認をお願いします。", 23, "2026-12-24"], ["12/28までに文章を送ってください。", 23, "2026-12-28"], ["请周五前确认名称。", 23, "2026-12-25"], ["请12月28日前批准。", 23, "2026-12-28"], ["请最晚周一确认。", 23, "2026-12-28"], ["请在12/28前把文案发给我。", 23, "2026-12-28"],
  ]) assert.equal(due(text, on(day)), expected, text);
});

test("a long hostile text has its dates read quickly", () => {
  for (const piece of ["bis zum am dem den ", "avant le la ", "до конца этой ", "bitte bis 28. ", "금요일 오전 오후 ", "até a o dia ", "dem 1. Neustart ", "今日作成", "오늘 만들 ", "今天创建", "avant le 28/12 "]) {
    const start = performance.now();
    due(`${piece.repeat(20000 / piece.length)}?`);
    assert.ok(performance.now() - start < 1500, piece);
  }
});
