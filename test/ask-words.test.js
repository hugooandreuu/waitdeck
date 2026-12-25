// The languages that asks.js reads through ask-words.js. English and Spanish are in asks.test.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readAsks } from "../src/core/asks.js";
import { readUrgency } from "../src/core/urgency.js";

const NOW = new Date(2026, 11, 23, 13).getTime();
const done = (lastText) => ({ state: "done", lastActivityAt: new Date(NOW).toISOString(), lastText });
const shape = (text) => readAsks(done(text), NOW).map((a) => a.kind + (a.options.length ? `[${a.options.map((o) => (o.recommended ? "*" : "") + o.text).join("|")}]` : "")).join();

// "" = nothing is asked.
const TABLE = {
  de: [
    ["Die Seite ist fertig. Soll ich sie veröffentlichen?", "yesno"],
    ["Soll ich es senden?", "yesno"],
    ["Welchen Namen soll der Button haben?", "open"],
    ["Bitte bestätige die Domain.", "todo"],
    ["Ich brauche das Logo als SVG.", "todo"],
    ["Welche Variante möchtest du?\n\n- Raster (empfohlen)\n- Liste", "choice[*Raster|Liste]"],
    ["Alles erledigt. Die Tests laufen durch.", ""],
    ["Du musst nichts tun. Wenn etwas fehlschlägt, sag mir Bescheid.", ""],
    ["Fertig. Hast du noch Fragen?", ""],
    ["1. Soll ich die Tests ergänzen?\n2. Welche Domain hast du gekauft?", "yesno,open"],
    ["Ich habe den Fehler in `auth.ts` gefunden und behoben. Alle 42 Tests sind grün.\n\nMöchtest du, dass ich einen Pull Request öffne?", "yesno"],
    ["Der Deploy ist vorbereitet. Für den nächsten Schritt fehlt mir noch der API-Schlüssel. Kannst du ihn in `.env` eintragen?", "yesno"],
    ["Es gibt zwei Wege:\n\n1. Redis\n2. Postgres\n\nWelchen bevorzugst du?", "choice[Redis|Postgres]"],
    ["Lass mich wissen, ob ich weitermachen soll.", "todo"],
    ["Die Migration ist durch. Der Cache wird beim nächsten Start geleert.", ""],
    ["Soll ich Redis oder Postgres nehmen?", "open"],
    ["Wie oft soll der Job laufen?", "open"],
    ["Geändert:\n\n- Login\n- Header\n\nWelchen Namen soll der Button haben?", "open"],
    ["Die Funktion prüft, ob du eingeloggt bist, und zeigt sonst eine Meldung.", ""],
    ["Ich warte auf das Ergebnis der CI und melde mich dann.", ""],
    ["Trag bitte den Schlüssel in `.env` ein.", "todo"],
  ],
  fr: [
    ["Le site est prêt. Je le publie ?", "yesno"],
    ["Est-ce que je supprime l'ancienne table ?", "yesno"],
    ["Quel nom je donne au bouton ?", "open"],
    ["Confirme-moi le domaine.", "todo"],
    ["J'ai besoin du logo en SVG.", "todo"],
    ["Quelle option préfères-tu ?\n\n- Grille (recommandée)\n- Liste", "choice[*Grille|Liste]"],
    ["Tout est terminé. Les tests passent.", ""],
    ["Je n'ai pas besoin du logo. Si ça échoue, dis-moi.", ""],
    ["C'est fait. Tu as d'autres questions ?", ""],
    ["1. Je fais les tests ?\n2. Quel domaine as-tu acheté ?", "yesno,open"],
    ["J'ai corrigé le bug dans `auth.ts`. Les 42 tests passent.\n\nVeux-tu que j'ouvre une pull request ?", "yesno"],
    ["Il me manque la clé API. Peux-tu l'ajouter dans `.env` ?", "yesno"],
    ["Deux solutions possibles :\n\n1. Redis\n2. Postgres\n\nLaquelle préfères-tu ?", "choice[Redis|Postgres]"],
    ["Dis-moi si je dois continuer.", "todo"],
    ["La migration est terminée. Le cache sera vidé au prochain démarrage.", ""],
    ["On garde Redis ou Postgres ?", "open"],
    ["À quelle fréquence la tâche doit-elle tourner ?", "open"],
    ["Modifié :\n\n- Login\n- En-tête\n\nQuel nom je donne au bouton ?", "open"],
    ["La fonction vérifie si tu es connecté et affiche un message.", ""],
    ["J'attends le résultat de la CI.", ""],
    ["Ajoute la clé dans `.env`, s'il te plaît.", "todo"],
  ],
  pl: [
    ["Strona jest gotowa. Czy mam ją opublikować?", "yesno"],
    ["Mam usunąć starą tabelę?", "yesno"],
    ["Jaką nazwę ma mieć przycisk?", "open"],
    ["Potwierdź domenę.", "todo"],
    ["Potrzebuję logo w SVG.", "todo"],
    ["Którą opcję wolisz?\n\n- Siatka (polecana)\n- Lista", "choice[*Siatka|Lista]"],
    ["Wszystko gotowe. Testy przechodzą.", ""],
    ["Nie musisz nic robić. Jeśli coś nie zadziała, daj znać.", ""],
    ["Gotowe. Masz pytania?", ""],
    ["Aplikacja potrzebuje mniej pamięci.", ""],
    ["Naprawiłem błąd w `auth.ts`. Wszystkie testy przechodzą.\n\nChcesz, żebym otworzył pull request?", "yesno"],
    ["Brakuje klucza API. Czy możesz dodać go do `.env`?", "yesno"],
    ["Są dwie możliwości:\n\n1. Redis\n2. Postgres\n\nKtórą wybierasz?", "choice[Redis|Postgres]"],
    ["Daj znać, czy mam kontynuować.", "todo"],
    ["Migracja zakończona. Pamięć podręczna zostanie wyczyszczona przy starcie.", ""],
    ["Użyć Redis czy Postgres?", "open"],
    ["Jak często ma działać zadanie?", "open"],
    ["Zmienione:\n\n- Logowanie\n- Nagłówek\n\nJaką nazwę ma mieć przycisk?", "open"],
    ["Funkcja sprawdza, czy jesteś zalogowany.", ""],
    ["Czekam na wynik CI.", ""],
    ["Proszę dodaj klucz do `.env`.", "todo"],
  ],
  pt: [
    ["O site está pronto. Você quer que eu publique?", "yesno"],
    ["Posso apagar a tabela antiga?", "yesno"],
    ["Qual nome coloco no botão?", "open"],
    ["Preciso do logo em SVG.", "todo"],
    ["Me confirme o domínio.", "todo"],
    ["Qual opção você prefere?\n\n- Grade (recomendada)\n- Lista", "choice[*Grade|Lista]"],
    ["Tudo pronto. Os testes passam.", ""],
    ["Você não precisa fazer nada. Se falhar, me avise.", ""],
    ["Pronto. Alguma dúvida?", ""],
    ["O teste confirma que o cache funciona.", ""],
    ["Corrigi o erro em `auth.ts`. Todos os testes passam.\n\nQuer que eu abra um pull request?", "yesno"],
    ["Falta a chave da API. Você pode adicioná-la em `.env`?", "yesno"],
    ["Há duas opções:\n\n1. Redis\n2. Postgres\n\nQual você prefere?", "choice[Redis|Postgres]"],
    ["Me avise se devo continuar.", "todo"],
    ["A migração terminou. O cache será limpo na próxima inicialização.", ""],
    ["Uso Redis ou Postgres?", "open"],
    ["Com que frequência a tarefa deve rodar?", "open"],
    ["Alterado:\n\n- Login\n- Cabeçalho\n\nQue nome coloco no botão?", "open"],
    ["A função verifica se você está conectado e mostra uma mensagem.", ""],
    ["Estou aguardando o resultado da CI.", ""],
    ["Por favor, adicione a chave em `.env`.", "todo"],
  ],
  ru: [
    ["Сайт готов. Опубликовать его на GitHub?", "yesno"],
    ["Хочешь, чтобы я удалил старую таблицу?", "yesno"],
    ["Какое название дать кнопке?", "open"],
    ["Подтверди домен.", "todo"],
    ["Мне нужен логотип в SVG.", "todo"],
    ["Какой вариант выбираешь?\n\n- Сетка (рекомендуется)\n- Список", "choice[*Сетка|Список]"],
    ["Всё готово. Тесты проходят.", ""],
    ["Ничего делать не нужно. Если что-то сломается, скажи.", ""],
    ["Готово. Есть вопросы?", ""],
    ["Я решил проблему с кешем.", ""],
    ["Я исправил ошибку в `auth.ts`. Все тесты проходят.\n\nОткрыть pull request?", "yesno"],
    ["Не хватает ключа API. Можешь добавить его в `.env`?", "yesno"],
    ["Есть два варианта:\n\n1. Redis\n2. Postgres\n\nЧто выбираешь?", "choice[Redis|Postgres]"],
    ["Дай знать, продолжать ли мне.", "todo"],
    ["Миграция завершена. Кеш очистится при следующем запуске.", ""],
    ["Использовать Redis или Postgres?", "open"],
    ["Как часто запускать задачу?", "open"],
    ["Изменено:\n\n- Вход\n- Шапка\n\nКакое название дать кнопке?", "open"],
    ["Функция проверяет, вошёл ли пользователь, и показывает сообщение.", ""],
    ["Жду результата CI.", ""],
    ["Добавь, пожалуйста, ключ в `.env`.", "todo"],
  ],
  sv: [
    ["Sidan är klar. Ska jag publicera den?", "yesno"],
    ["Vill du att jag tar bort den gamla tabellen?", "yesno"],
    ["Vad ska knappen heta?", "open"],
    ["Bekräfta domänen.", "todo"],
    ["Jag behöver loggan som SVG.", "todo"],
    ["Vilket alternativ föredrar du?\n\n- Rutnät (rekommenderas)\n- Lista", "choice[*Rutnät|Lista]"],
    ["Allt är klart. Testerna går igenom.", ""],
    ["Du behöver inte göra något. Om det går fel, säg till.", ""],
    ["Klart. Har du några frågor?", ""],
    ["Jag har rättat felet i `auth.ts`. Alla tester går igenom.\n\nVill du att jag öppnar en pull request?", "yesno"],
    ["API-nyckeln saknas. Kan du lägga till den i `.env`?", "yesno"],
    ["Det finns två vägar:\n\n1. Redis\n2. Postgres\n\nVilken föredrar du?", "choice[Redis|Postgres]"],
    ["Säg till om jag ska fortsätta.", "todo"],
    ["Migreringen är klar. Cachen töms vid nästa start.", ""],
    ["Ska jag använda Redis eller Postgres?", "open"],
    ["Hur ofta ska jobbet köras?", "open"],
    ["Ändrat:\n\n- Login\n- Sidhuvud\n\nVilket namn ska knappen ha?", "open"],
    ["Funktionen kontrollerar om du är inloggad och visar ett meddelande.", ""],
    ["Jag väntar på resultatet från CI.", ""],
    ["Lägg till nyckeln i `.env`, tack.", "todo"],
  ],
  ja: [
    ["サイトの準備ができました。公開しますか？", "yesno"],
    ["古いテーブルを削除してもよろしいですか。", "yesno"],
    ["ボタンの名前は何にしますか？", "open"],
    ["ドメインを確認してください。", "todo"],
    ["ロゴを SVG で送ってください。", "todo"],
    ["どちらにしますか？\n\n- グリッド（推奨）\n- リスト", "choice[*グリッド|リスト]"],
    ["すべて完了しました。テストは通っています。", ""],
    ["作業は不要です。失敗した場合は教えてください。", ""],
    ["完了しました。ご不明な点があればお知らせください。", ""],
    ["1. テストを追加しましょうか？\n2. どのドメインを購入しましたか？", "yesno,open"],
    ["`auth.ts` のバグを修正しました。テストはすべて通っています。\n\nプルリクエストを作成しましょうか？", "yesno"],
    ["API キーがありません。`.env` に追加していただけますか？", "yesno"],
    ["方法は二つあります。\n\n1. Redis\n2. Postgres\n\nどちらがよいですか？", "choice[Redis|Postgres]"],
    ["続けてよいか教えてください。", "todo"],
    ["移行が完了しました。キャッシュは次回の起動時に消去されます。", ""],
    ["Redis と Postgres のどちらを使いますか？", "open"],
    ["ジョブはどのくらいの頻度で実行しますか？", "open"],
    ["変更しました。\n\n- ログイン\n- ヘッダー\n\nどの名前にしますか？", "open"],
    ["この関数はログインしているかどうかを確認します。", ""],
    ["CI の結果を待っています。", ""],
    ["`.env` にキーを追加していただく必要があります。", "todo"],
  ],
  ko: [
    ["사이트가 준비됐습니다. 공개할까요?", "yesno"],
    ["오래된 테이블을 삭제해도 될까요?", "yesno"],
    ["버튼 이름은 무엇으로 할까요?", "open"],
    ["도메인을 확인해 주세요.", "todo"],
    ["로고를 SVG로 보내 주세요.", "todo"],
    ["어떤 옵션이 좋으세요?\n\n- 그리드 (추천)\n- 목록", "choice[*그리드|목록]"],
    ["모두 완료했습니다. 테스트가 통과합니다.", ""],
    ["할 일은 없습니다. 실패하면 알려 주세요.", ""],
    ["완료했습니다. 궁금한 점이 있으면 알려 주세요.", ""],
    ["`auth.ts`의 버그를 수정했습니다. 모든 테스트가 통과합니다.\n\n풀 리퀘스트를 열까요?", "yesno"],
    ["API 키가 없습니다. `.env`에 추가해 주시겠어요?", "yesno"],
    ["방법은 두 가지입니다.\n\n1. Redis\n2. Postgres\n\n어느 쪽이 좋으신가요?", "choice[Redis|Postgres]"],
    ["계속 진행해도 되는지 알려 주세요.", "todo"],
    ["마이그레이션이 끝났습니다. 캐시는 다음 시작 때 비워집니다.", ""],
    ["Redis와 Postgres 중 어느 것을 사용할까요?", "open"],
    ["작업을 얼마나 자주 실행할까요?", "open"],
    ["변경했습니다.\n\n- 로그인\n- 헤더\n\n버튼 이름은 어떻게 할까요?", "open"],
    ["이 함수는 로그인했는지 확인합니다.", ""],
    ["CI 결과를 기다리고 있습니다.", ""],
  ],
  zh: [
    ["网站准备好了。要发布吗？", "yesno"],
    ["可以删除旧表吗？", "yesno"],
    ["按钮叫什么名字？", "open"],
    ["请确认域名。", "todo"],
    ["请把 SVG 格式的标志发给我。", "todo"],
    ["你选哪个方案？\n\n- 网格（推荐）\n- 列表", "choice[*网格|列表]"],
    ["全部完成。测试通过。", ""],
    ["你不需要做任何事。如果失败，请告诉我。", ""],
    ["完成了。有问题请随时告诉我。", ""],
    ["修复了 API 请求的错误。", ""],
    ["1. 要添加测试吗？\n2. 你买了哪个域名？", "yesno,open"],
    ["我修复了 `auth.ts` 中的错误。所有测试都通过了。\n\n要我创建 pull request 吗？", "yesno"],
    ["缺少 API 密钥。你能把它加到 `.env` 里吗？", "yesno"],
    ["有两种方案：\n\n1. Redis\n2. Postgres\n\n你想用哪个？", "choice[Redis|Postgres]"],
    ["请告诉我是否继续。", "todo"],
    ["迁移已完成。缓存会在下次启动时清空。", ""],
    ["用 Redis 还是 Postgres？", "open"],
    ["任务多久运行一次？", "open"],
    ["已修改：\n\n- 登录\n- 页头\n\n按钮用什么名字？", "open"],
    ["这个函数会检查你是否已登录，并显示一条消息。", ""],
    ["我在等 CI 的结果。", ""],
    ["需要你在 `.env` 中添加密钥。", "todo"],
    ["请求失败时会自动重试。", ""],
  ],
};
for (const [lang, cases] of Object.entries(TABLE)) test(`what an agent asks in ${lang}`, () => {
  for (const [text, want] of cases) {
    assert.equal(shape(text), want, text);
    assert.equal(readUrgency(done(text), NOW).level > 0, want !== "", text); // the round and the card agree
  }
});

// Messages that a review found misread, and the shapes of the same trap in the other languages.
const TRAPS = [
  ["He configurado el monitor para que me avise si falla el despliegue.", ""],
  ["El informe da un desglose preciso de los cambios.", ""],
  ["El registro me confirma que la migración se completó.", ""],
  ["On which branch should I run the migration?", "open"],
  ["On what port should the API listen?", "open"],
  ["Should I create an OU for each region?", "yesno"],
  ["¿Puedo crear una OU para cada departamento?", "yesno"],
  ["**What failed in CI?**\n\nThe runner ran out of disk space.\n\nI fixed the cache.\n\nChecks passed.\n\nDone.", ""],
  ["Welche Beschriftung soll ich entfernen?\n\n- `Schnell (empfohlen)`\n- `Manuell`", "choice[Schnell (empfohlen)|Manuell]"],
  ["どのラベルを削除しますか？\n\n- 「高速（推奨）」\n- 「手動」", "choice[「高速（推奨）」|「手動」]"],
  ["Ich bestätige, dass der Upload auch mit großen Dateien funktioniert.", ""],
  ["Merci de m’avoir signalé le problème. Le correctif est en place.", ""],
  ["Kopia powstaje bez twojej ingerencji.", ""],
  ["Тестовые письма пришли на оба адреса.", ""],
  ["Säkerhetskopian skapas utan din medverkan.", ""],
  ["ユーザーが選んでいるテーマを保存するようにしました。", ""],
  ["설정이 자동으로 저장되고 메인 화면으로 돌아가요.", ""],
  ["现在由你选择的主题会自动保存。", ""],
  ["Der Dialog zeigt jetzt „Bitte erneut anmelden“ an.", ""],
  ["Okno pokazuje teraz napis „Podaj hasło”.", ""],
  ["需要重启服务吗？不需要，配置会自动生效。", ""],
  ["何を修正しましたか？ログインの不具合を修正しました。", ""],
  ["再起動は必要ですか？いいえ、設定は自動で反映されます。", ""],
  ["どの環境で実行しますか。\n\n- 実行前にバックアップを取りますか。\n- 終了後に通知しますか。", "open,yesno,yesno"],
  ["Ajoutez la nouvelle URL dans les paramètres.", "todo"],
  ["Введите новый адрес в настройках.", "todo"],
  ["설정에 새 주소를 입력하세요.", "todo"],
  ["Posso reiniciar o servidor de testes?", "yesno"],
  ["Ich brauche noch deine Freigabe für den Deploy.", "todo"],
  ["Schick mir bitte die Zugangsdaten für den Server.", "todo"],
  ["Soll die Seite auf Deutsch oder auf Englisch starten?", "open"],
  ["Darf ich die alten Logs löschen?", "yesno"],
  ["Pouvez-vous me donner l'accès au dépôt ?", "yesno"],
  ["J'ai besoin de votre accord pour publier la version.", "todo"],
  ["Merci de vérifier la facture avant l'envoi.", "todo"],
  ["Quelle couleur voulez-vous pour l'en-tête ?", "open"],
  ["Potrzebuję twojej zgody na wdrożenie.", "todo"],
  ["Czy mogę usunąć stare logi?", "yesno"],
  ["Jaki kolor ma mieć nagłówek?", "open"],
  ["Bez twojej zgody nie wdrożę zmian.", "todo"],
  ["Preciso da sua aprovação para publicar.", "todo"],
  ["Você pode me dar acesso ao repositório?", "yesno"],
  ["Qual cor você quer no cabeçalho?", "open"],
  ["Devo apagar os logs antigos?", "yesno"],
  ["Мне нужно твоё разрешение на публикацию.", "todo"],
  ["Можешь дать мне доступ к репозиторию?", "yesno"],
  ["Какой цвет сделать в шапке?", "open"],
  ["Пришли мне ключ от сервера.", "todo"],
  ["Jag behöver ditt godkännande för att publicera.", "todo"],
  ["Kan du ge mig åtkomst till repot?", "yesno"],
  ["Vilken färg ska sidhuvudet ha?", "open"],
  ["Får jag radera de gamla loggarna?", "yesno"],
  ["公開するにはあなたの承認が必要です。", "todo"],
  ["古いログを削除してもいいですか？", "yesno"],
  ["ヘッダーは何色にしますか？", "open"],
  ["使う色を選んでください。", "todo"],
  ["どちらがよいか教えてください。", "todo"],
  ["배포하려면 승인이 필요합니다.", "todo"],
  ["오래된 로그를 지워도 되나요?", "yesno"],
  ["헤더는 무슨 색으로 할까요?", "open"],
  ["사용할 색을 선택해 주세요.", "todo"],
  ["发布前需要你的批准。", "todo"],
  ["可以删除旧日志吗？", "yesno"],
  ["页头用什么颜色？", "open"],
  ["请选择要使用的颜色。", "todo"],
  ["由你决定用哪个版本。", "todo"],
];
const FINISHED = `
Ich habe die Tests gewählt, die am längsten dauern, und sie parallelisiert.
Der Server wartet jetzt auf die Antwort, bevor er die Verbindung schließt.
Du kannst die Seite jetzt unter der neuen Adresse öffnen.
Das Skript sagt dir am Ende, welche Dateien geändert wurden.
Der Nutzer muss die E-Mail nur einmal bestätigen.
Die Schaltfläche fragt jetzt vor dem Löschen nach.
Was wurde geändert? Der Login prüft jetzt das Ablaufdatum.
Ich brauche für den Build jetzt nur noch zwei Sekunden statt zehn.
Le bouton te demande maintenant une confirmation avant de supprimer.
J'ai choisi la solution la plus simple, sans dépendance.
Vous pouvez maintenant ouvrir la page à la nouvelle adresse.
Le script vous dit quels fichiers ont changé.
Merci pour ta patience, tout est en ligne.
Qu'est-ce qui a changé ? Le formulaire vérifie maintenant la date.
Il faut deux secondes au lieu de dix pour compiler.
L'utilisateur doit confirmer son adresse une seule fois.
Skrypt powie ci, które pliki się zmieniły.
Możesz teraz otworzyć stronę pod nowym adresem.
Wybrałem najprostsze rozwiązanie, bez zależności.
Użytkownik musi potwierdzić adres tylko raz.
Co się zmieniło? Formularz sprawdza teraz datę.
Przycisk pyta teraz o potwierdzenie przed usunięciem.
O script diz quais arquivos mudaram.
Você já pode abrir a página no novo endereço.
Escolhi a solução mais simples, sem dependências.
O usuário precisa confirmar o endereço só uma vez.
O que mudou? O formulário agora verifica a data.
O botão agora pede confirmação antes de apagar.
Скрипт сообщает, какие файлы изменились.
Теперь можно открыть страницу по новому адресу.
Я выбрал самое простое решение без зависимостей.
Пользователю нужно подтвердить адрес только один раз.
Что изменилось? Форма теперь проверяет дату.
Кнопка теперь спрашивает подтверждение перед удалением.
Skriptet berättar vilka filer som har ändrats.
Du kan nu öppna sidan på den nya adressen.
Jag valde den enklaste lösningen utan beroenden.
Användaren behöver bekräfta adressen bara en gång.
Vad har ändrats? Formuläret kontrollerar nu datumet.
Knappen frågar nu innan något tas bort.
スクリプトは変更されたファイルを表示します。
新しいアドレスでページを開けるようになりました。
依存関係のない一番簡単な方法を選びました。
ユーザーは一度だけメールを確認する必要があります。
何が変わりましたか？フォームが日付を確認するようになりました。
削除する前に確認を求めるようにしました。
名前を決めて、設定に保存しました。
스크립트가 변경된 파일을 알려 줍니다.
이제 새 주소에서 페이지를 열 수 있어요.
의존성이 없는 가장 간단한 방법을 선택했습니다.
사용자는 주소를 한 번만 확인하면 됩니다.
무엇이 바뀌었나요? 양식이 이제 날짜를 확인합니다.
삭제하기 전에 확인을 요청하도록 바꿨습니다.
빌드가 이제 2초면 끝나요.
脚本会告诉你哪些文件发生了变化。
现在你可以用新地址打开页面了。
我选择了最简单的方案，没有依赖。
用户只需要确认一次地址。
改了什么？表单现在会检查日期。
按钮现在会在删除前请求确认。
你选择的语言会保存在浏览器里。
Hai configurado bem o projeto, os testes passam.
`.trim().split("\n");
test("the words of one language do not decide for another, and what is finished asks for nothing", () => {
  for (const [text, want] of [...TRAPS, ...FINISHED.map((t) => [t, ""])]) {
    assert.equal(shape(text), want, text);
    assert.equal(readUrgency(done(text), NOW).level > 0, want !== "", text);
  }
});

test("a message in English or Spanish is never read as another language", () => {
  for (const [text, want] of [
    ["Configuré Slack para que me avise si falla.", ""], ["Esto me confirma que funciona.", ""], ["Hice un cálculo preciso de costes.", ""],
    ["On how many nodes do I deploy?", "open"], ["¿Uso ou como clave?", "yesno"],
  ]) assert.equal(shape(text), want, text);
});

test("a label in single quotes is not advice", () => {
  const [ask] = readAsks(done("Which label should I remove?\n\n- ‘Schnell (empfohlen)’\n- ‘Manuell’"), NOW);
  assert.deepEqual(ask.options, [{ text: "‘Schnell (empfohlen)’", recommended: false }, { text: "‘Manuell’", recommended: false }]);
});

test("the kind of a question goes by the language of the message", () => {
  for (const [text, want] of [
    ["J’ai isolé la panne. Pourriez-vous relancer le paiement dans Safari ?", "yesno"], ["Na Linuksie działa. Możesz sprawdzić to na Windowsie?", "yesno"],
    ["Dane z GitHuba są gotowe. Do którego projektu mam je dodać?", "open"], ["A imagem está pronta. Por favor, verifique as cores no seu monitor.", "todo"],
    ["需要重启服务吗？不需要重启，配置会自动加载。", ""], ["需要我重启服务吗？不会影响数据。", "yesno"],
  ]) assert.equal(shape(text), want, text);
});

test("quoted questions in other alphabets are not asked", () => {
  assert.equal(shape("ボタンの文を「公開しますか？」に変更しました。"), "");
});

test("long hostile text stays quick", () => {
  for (const piece of ["请确认？", "か。", "ますか、", "bitte ", "je le ", "до ли ", "(推奨）", "\u0300", "「", "する。", "면 "]) {
    const text = piece.repeat(Math.ceil(20000 / piece.length));
    let best = Infinity; // a busy machine can slow one run down, not all three
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      readAsks(done(text), NOW);
      best = Math.min(best, performance.now() - t);
    }
    assert.ok(best < 600, `${JSON.stringify(piece)}: ${Math.round(best)} ms`);
  }
});

test("a text in another language that an English or Spanish message names is not its question", () => {
  for (const text of [
    "I changed the button label to '公開しますか？' in the modal.", "I updated the prompt ‘确定要删除吗？’ as requested.", "I changed the label to 公開しますか？ in the modal.",
    "He cambiado el texto del botón por '公開しますか？' en el modal.", "我把按钮文字改成了‘确定要删除吗？’。", "ボタンを'公開しますか？'に変更しました。",
    "Informe preciso de cambios in staging.", "Cálculo preciso de memoria on Windows.",
  ]) {
    const session = { lastText: text, state: "done", lastActivityAt: new Date().toISOString() };
    assert.deepEqual(readAsks(session), [], text);
    assert.equal(readUrgency(session).code, "none", text);
  }
});

test("a space before the mark is French only when the words are too", () => {
  const { langOf } = globalThis.WaitdeckReply;
  for (const [text, lang] of [["Ready on staging ?", "en"], ["Arreglé la tabla. Elimino la vieja ?", "es"], ["On déploie ?", "fr"], ["On lance ?", "fr"]]) assert.equal(langOf(text), lang, text);
});

test("which one, how many and what are open questions wherever they stand", () => {
  for (const text of ["로그 보관 주기를 며칠로 설정할까요?", "버튼의 기본값이 뭔가요?", "Você prefere qual opção?", "É para qual ambiente?", "Можешь сказать, какой порт использовать?"]) {
    assert.equal(readAsks({ lastText: text, state: "done", lastActivityAt: new Date().toISOString() })[0]?.kind, "open", text);
  }
});

// Everyday sentences that were read wrong once: "" = nothing is asked, "yesno 28" = and it is due on the 28th.
const EVERYDAY = [
  ["Should I wait 'til Friday? I updated the users' roles.", "yesno"], ["Wait 'til Friday. Should I reset the users' passwords?", "yesno"],
  ["I changed the warning to 'Don't delete account?' in the modal. Should I deploy?", "yesno"], ["J'ai changé le bouton en 'L'équipe continue ?' dans la fenêtre. Je publie ?", "yesno"],
  ["He terminado. El modelo preciso da 98% de acierto.", ""], ["Preciso da chave da API.", "todo"], ["Eu preciso do seu aval.", "todo"], ["El valor preciso das 3 tablas está bien.", ""],
  ["Build finished (est. 2 min). Deploy today?", "open 23"], ["Le port est 8080. Je continue ?", "yesno"], ["Où est la clé ?", "open"],
  ["Bitte schick mir die Texte bis zum 28. Staging ist bereit.", "todo 28"], ["Bitte schick mir die Texte bis zum 28. Tests laufen noch.", "todo 28"], ["Bitte schick mir die Texte bis zum 28. Könntest du auch das Logo prüfen?", "todo 28|yesno"], ["Kannst du mir bis zum 28. Bescheid geben?", "yesno 28"], ["Kannst du das bis zum 28. prüfen?", "yesno 28"], ["Kannst du mir bis zum 28. den Schlüssel schicken?", "yesno 28"], ["Soll ich bis zum 3. Versuch warten?", "yesno"], ["Soll ich nach dem 1. Neustart prüfen?", "yesno"], ["Bitte bestätige bis zum 28. Dezember.", "todo 28"],
  ["Kannst du mir sagen, wie groß das Banner sein soll?", "open"], ["Kan du säga vilken port jag ska använda?", "open"], ["Soll ich prüfen, welche Dateien fehlen?", "yesno"], ["Soll ich wie besprochen deployen?", "yesno"], ["Soll ich die Logs wie viele Tage behalten?", "open"], ["Ska jag kolla vilka filer som saknas?", "yesno"], ["Vet du vilken port vi ska använda?", "open"], ["Kannst du das prüfen?", "yesno"], ["Kan du godkänna det?", "yesno"], ["Weißt du, welche Version läuft?", "open"], ["Ska jag ta bort filen?", "yesno"],
  ["Der Prozess startet zwei Worker und wartet auf sie.", ""], ["Die Felder sind Pflicht. Sie müssen vor dem Speichern ausgefüllt sein.", ""], ["Sie müssen den Schlüssel erneuern.", "todo"], ["Alles bereit, ich warte auf Sie.", "todo"], ["Ich warte auf deine Freigabe.", "todo"], ["Мне нужно было только обновить кеш, теперь всё работает.", ""], ["Мне нужен ключ API.", "todo"], ["Мне нужно твоё подтверждение.", "todo"], ["Мне нужны были только логи.", ""],
  ["かならず今日中に確認してください。", "todo 23"], ["あたらしいキーを入力してください。", "todo"], ["エラーが出たら教えてください。", ""], ["問題がなければ確認してください。", "todo"], ["ご質問があればお知らせください。", ""], ["何か質問はありますか？", ""],
  ["Veux-tu ajouter une question au formulaire ?", "yesno"], ["As-tu des questions ?", ""], ["Tu as d'autres questions ?", ""], ["Des questions ?", ""], ["Autre chose ?", ""], ["Dis-moi si tu as des questions.", ""],
  ["Posso apagar a tabela de dúvidas?", "yesno"], ["Alguma dúvida?", ""], ["Tem alguma dúvida?", ""], ["Se tiver dúvidas, me avise.", ""], ["Me avise se tiver alguma dúvida.", ""], ["Mais alguma coisa?", ""], ["Posso ajudar com mais alguma coisa?", ""],
  ["보안 질문을 추가할까요?", "yesno"], ["질문이 있으신가요?", ""], ["궁금한 점이 있으면 알려 주세요.", ""], ["더 필요한 것이 있나요?", ""],
  ["你觉得这个方案有什么问题？", "open"], ["还有什么问题吗？", ""], ["有什么问题吗？", ""], ["有任何问题请告诉我。", ""], ["如果有问题，请告诉我。", ""], ["有问题随时告诉我。", ""], ["有其他问题吗？", ""],
  ["Hast du noch Fragen?", ""], ["Soll ich noch Fragen ins FAQ aufnehmen?", "yesno"], ["Noch Fragen?", ""], ["Sag Bescheid, wenn du Fragen hast.", ""], ["Masz jakieś pytania?", ""], ["Czy dodać inne pytania do ankiety?", "yesno"], ["Coś jeszcze?", ""], ["Есть вопросы?", ""], ["Есть ещё вопросы?", ""], ["Добавить другие вопросы в анкету?", "yesno"], ["Что-нибудь ещё?", ""], ["Har du några frågor?", ""], ["Ska jag lägga till fler frågor i formuläret?", "yesno"], ["Något mer?", ""],
  ["Tests pass. On Chrome ?", "open"], ["Tests pass. On Edge ?", "open"], ["Tests pass. On SQLite ?", "open"], ["Tests pass. On beta ?", "open"], ["On déploie ?", "yesno"], ["On publie demain ?", "yesno"], ["On attend ?", "yesno"], ["On va en prod ?", "yesno"],
  ["请尽快确认域名。", "todo"], ["请配置 .env 中的密钥。", "todo"], ["请于周五前确认名称。", "todo 25"], ["请于 2026-12-28 前确认名称。", "todo 28"], ["申请确认已发送。", ""], ["请注意，测试已通过。", ""],
  ["Devo parar o retry antes de 8/10 tentativas até 28/12?", "yesno 28"], ["Podemos publicar amanhã?", "yesno"], ["¿Podemos publicar mañana?", "yesno 24"], ["Podemos publicar?", "yesno"], ["Podemos subir la web hoy?", "yesno 23"],
  ["Die Tests sind grün. Soll ich den Branch mergen?", "yesno"], ["Ich habe die Datei angepasst, sie wird beim Start geladen.", ""], ["Bitte prüfe den Entwurf bis Freitag.", "todo 25"], ["Welche Farbe soll der Header haben?", "open"], ["Ihre Freigabe fehlt noch. Bitte bestätigen Sie.", "todo"], ["Möchten Sie, dass ich fortfahre?", "yesno"], ["Der Cache wartet auf ihre Antwort.", ""], ["Brauchst du noch etwas?", ""],
  ["Les tests passent. Tu veux que je pousse la branche ?", "yesno"], ["Peux-tu me donner la clé avant vendredi ?", "yesno 25"], ["J'ai corrigé le bug, tout fonctionne.", ""], ["Quelle couleur pour le bouton ?", "open"], ["J'ai besoin de ton accord pour continuer.", "todo"], ["La fonction renvoie une question par page.", ""], ["Vérifie que la clé est valide, s'il te plaît.", "todo"],
  ["Testy przechodzą. Czy mam scalić gałąź?", "yesno"], ["Jaki kolor ma mieć przycisk?", "open"], ["Potrzebuję klucza API do piątku.", "todo 25"], ["Naprawiłem błąd, wszystko działa.", ""], ["Czy możesz to sprawdzić dzisiaj?", "yesno 23"],
  ["Os testes passaram. Posso fazer o merge?", "yesno"], ["Qual cor você prefere para o botão?", "open"], ["Preciso da sua confirmação até sexta-feira.", "todo 25"], ["Corrigi o erro e está tudo funcionando.", ""], ["Quer que eu publique agora?", "yesno"], ["O formulário tem três perguntas novas.", ""], ["Você pode revisar o texto hoje?", "yesno 23"], ["Atualizei a tabela. Quer que eu rode a migração?", "yesno"],
  ["Тесты прошли. Сливать ветку?", "yesno"], ["Какой цвет сделать для кнопки?", "open"], ["Мне нужен доступ к серверу до пятницы.", "todo 25"], ["Исправил ошибку, всё работает.", ""], ["Можешь проверить это сегодня?", "yesno 23"], ["Нам нужны были старые логи, я их сохранил.", ""], ["Хочешь, чтобы я создал PR?", "yesno"],
  ["Testerna går igenom. Ska jag slå ihop grenen?", "yesno"], ["Vilken färg ska knappen ha?", "open"], ["Jag behöver din API-nyckel senast fredag.", "todo 25"], ["Jag har fixat felet, allt fungerar.", ""], ["Kan du kolla det idag?", "yesno 23"], ["Vill du att jag skapar en PR?", "yesno"],
  ["テストは通りました。マージしますか？", "yesno"], ["ボタンの色はどれがいいですか？", "open"], ["金曜日までにAPIキーを教えてください。", "todo 25"], ["バグを修正しました。すべて動作しています。", ""], ["新しいページを公開してもいいですか？", "yesno"], ["設定が正しくなければ、エラーになります。", ""], ["必ず明日までに返信してください。", "todo 24"],
  ["테스트가 통과했습니다. 병합할까요?", "yesno"], ["버튼 색상은 어떤 게 좋을까요?", "open"], ["금요일까지 API 키를 알려 주세요.", "todo 25"], ["버그를 수정했습니다. 모두 정상 작동합니다.", ""], ["질문 페이지를 삭제해도 될까요?", "yesno"], ["오늘까지 확인해 주세요.", "todo 23"],
  ["测试通过了。要合并分支吗？", "yesno"], ["按钮用什么颜色？", "open"], ["请在周五之前提供 API 密钥。", "todo 25"], ["已修复错误，一切正常。", ""], ["需要我创建 PR 吗？", "yesno"], ["请求超时的问题已修复。", ""], ["是否现在发布？", "yesno"], ["页面上的问题已经解决。", ""],
  ["Tests pass. Should I merge it today?", "yesno 23"], ["The users' data is safe. Want me to continue?", "yesno"], ["El cálculo es preciso. ¿Lo subo hoy?", "yesno 23"], ["Change 'foo' to 'bar'. Is that OK?", "yesno"], ["It's the client's call. Which color do they want?", "open"],
];
test("everyday sentences of the eleven languages", () => {
  for (const [text, wanted] of EVERYDAY) {
    assert.equal(readAsks(done(text), NOW).map((a) => a.kind + (a.due ? ` ${a.due.slice(8)}` : "")).join("|"), wanted, text);
    if (!wanted) assert.equal(readUrgency(done(text), NOW).level, 0, text);
  }
});

test("a list right under its question, with no blank line, never hides the question", () => {
  for (const [text, wanted] of [
    ["Which option works best?\n- Grid\n- List", "choice[Grid|List]"],
    ["Which option works best?\n1. Grid\n2. List", "choice[Grid|List]"],
    ["**Which option works best?**\n- Grid\n- List", "choice[Grid|List]"],
    ["Which option works best?\r\n- Grid\r\n- List", "choice[Grid|List]"],
    ["What database should we use?\n- Postgres\n- SQLite", "open"],
    ["Welche Datenbank sollen wir verwenden?\n- Postgres\n- SQLite", "choice[Postgres|SQLite]"],
    ["Quelle option préfères-tu ?\n- Grille (recommandée)\n- Liste", "choice[*Grille|Liste]"],
    ["Какой вариант выбираешь?\n- Сетка\n- Список", "choice[Сетка|Список]"],
    ["What changed?\n- The cache is cleared on start.\n- The tests pass.", ""],
    ["Why did it fail?\n- The key had expired.\n\nIt is fixed now.", ""],
  ]) {
    assert.equal(shape(text), wanted, text);
    assert.equal(readUrgency(done(text), NOW).level > 0, wanted !== "", text);
  }
});
