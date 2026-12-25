// How an agent asks in the languages that asks.js and urgency.js do not read by themselves (those know English and Spanish).
// Each language goes by whole phrases of its own, on lowercased text that keeps its accents: "potrzebuję" is "I need", "potrzebuje" is not.
// Only the language of the message is read, so the words of one never decide for another. Every repetition is bounded, like there.
import "../../ui/reply.js";
import { dueIn, keepDays } from "./due-words.js";

const word = (source) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, "u");
const first = (source) => new RegExp(`^(?:${source})(?![\\p{L}\\p{N}])`, "u");
const any = (source) => new RegExp(source, "u"); // no spaces between words

// request = asks for something · not = says it is not needed · when = only if something happens · agreed = "if you agree" · bye = "any questions?"
// told = asks about what is already done, and the agent tells it next · yes = a question for Yes or No · open = one that is not, wherever that shows · or = between two things · orNot = "or not?"
// pick = invites to pick from a list · back = points at a list above · you = put to the reader · offer = "shall I…?"
const LANGUAGES = [
  { // German
    lang: "de", told: first("was (?:wurde|hat sich|habe ich|ist passiert|ist neu)|warum|wieso"),
    request: word("bitte (?!beacht|schön|sehr)\\p{L}{1,30}|(?<!ich )bestätige(?! ich)(?:n sie)?|gib mir|geben sie mir|ich brauche(?! für)|brauche .{1,60} deine?n?|sag(?:e|en sie)? mir|sag(?:t|en sie)? bescheid|gib bescheid|lass mich wissen|schick(?:e|en sie)? mir|du musst|sie müssen(?!.{0,80} (?:sein|werden)[.!]?$)|(?:musst|kannst) du entscheiden|entscheide du|(?<!ich )wähle(?! ich)|deine entscheidung|liegt bei (?:dir|ihnen)|ohne (?:deine?|ihre?)n? (?:ok|okay|freigabe|zustimmung|bestätigung)|(?:warte|wartet) auf (?:dich|sie|deine?|ihre?)n?"),
    not: word("brauche (?:ich )?(?:nichts|keine?n?)|(?:musst|müssen|brauchst) (?:du |sie )?(?:nichts|nicht)|nicht (?:nötig|notwendig)"),
    when: first("wenn|falls|sollte"), agreed: word("(?:wenn|falls) (?:du|sie) (?:einverstanden|zustimm)\\p{L}{0,3}|(?:wenn|falls) (?:das|es) (?:für (?:dich|sie) )?(?:so )?(?:passt|ok|okay)"),
    bye: word("(?:hast du|haben sie|habt ihr|gibt es|bei) (?:(?:noch|weiteren?|sonst noch|irgendwelche|dazu) ){0,2}fragen|(?<=^)(?:noch|weitere|sonst noch|irgendwelche) fragen|fragen ha(?:st|ben)|(?:sonst|brauchst du|brauchen sie) noch etwas(?= ?[?.!]?$)"),
    open: word("(?<=^(?:und |also )?(?:kannst|könntest|können|könnten|weißt|wissen|möchtest|willst) (?:du|sie) .{0,60}(?:sagen|verraten|mitteilen|schreiben|nennen|angeben|erklären|weißt du|wissen sie|schon),? )(?:(?:an|in|mit|für|auf|von|zu|bei|nach|unter|über|aus) )?(?:was|wie|wo|wohin|woher|wann|wer|wen|wem|warum|welche[nmrs]?)|(?<!, )(?:(?:an|in|mit|für|auf|von|zu|bei|nach|unter|über|aus) welche[nmrs]?|wie ?viele?n?|wie lange)"),
    yes: first("(?:und |also )?(?:soll|sollen|darf|dürfen|kann|kannst|können|könntest|könnten|könnt|würdest|würden|möchtest|möchten|willst|wollen|hast|haben|ist|sind|passt|brauchst|stimmt|gibt|wird|geht|bist)"), or: word("oder"), orNot: any("oder nicht ?\\?"),
    back: word("welche[nmrs]? (?:bevorzug|möchte|nehm|nimm|würde|davon|von|variante|option|passt|wähl|ist)\\p{L}{0,5}|wähle"), pick: word("welche[nmrs]?|optionen|varianten?|lieber|bevorzugst"), you: word("du|dir|dich|sie|ihnen|soll|sollen|darf"), offer: first("soll ich|sollen wir|möchtest du|möchten sie|willst du"),
  },
  { // French
    lang: "fr", told: first("qu'est-ce qui a|qu'est-ce que j'ai|qu'ai-je|pourquoi"),
    request: word("confirmez|confirme-(?:le|la|les|moi)|merci de(?! (?:m'|t'|l'|nous |vous |ne pas )?(?:avoir|être)(?!\\p{L})| (?:ton|ta|tes|votre|vos)(?!\\p{L}))|(?<=^)(?:ajoutez|vérifiez|signez|renouvelez|entrez|saisissez|indiquez|précisez)|peux-tu|pouvez-vous|s'il (?:te|vous) plaît|dis-(?:le-)?moi|dites-(?:le-)?moi|donne-moi|donnez-moi|envoie-(?:le-)?moi|envoyez-(?:le-)?moi|j'ai (?:encore )?besoin|il me faut|il faut que (?:tu|vous)|tu dois|vous devez|(?:à|c'est à) (?:toi|vous) de|choisis|choisissez|sans (?:ton|ta|votre) (?:accord|validation|confirmation|feu vert)|j'attends (?:ton|ta|votre)"),
    not: word("(?:pas|plus|jamais) besoin|(?:n'ai|n'as|n'avez) (?:pas|plus|rien)|rien à faire|pas nécessaire"),
    when: first("si|en cas|au cas où"), agreed: word("si (?:tu es|vous êtes) d'accord|si (?:ça|cela) (?:te|vous) (?:va|convient)"),
    bye: word("(?:as|avez|aurais|auriez)(?:-tu|-vous)? (?:encore )?(?:des|d'autres|une) questions?|(?<=^)(?:encore )?(?:des|d'autres|une) (?:autres )?questions?|autre chose(?= ?[?.!]?$)"),
    yes: first("(?:et |donc )?(?:est-ce que?|je|j'\\p{L}{1,20}|on|tu|vous|veux-tu|voulez-vous|peux-tu|pouvez-vous|dois-je|puis-je|faut-il|souhaites-tu|souhaitez-vous|pourrais-tu|pourriez-vous|as-tu|avez-vous|ça|c'est|d'accord)"),
    open: word("quel(?:le)?s?|lequel|laquelle|lesquel(?:le)?s|quoi|qu'est-ce|comment|quand|où|pourquoi|combien"), or: word("ou"), orNot: any("ou (?:non|pas) ?\\?"),
    back: word("lequel|laquelle|lesquel(?:le)?s|quelle (?:option|solution|version)|choisis(?:sez)?"), pick: word("quel(?:le)?s?|lequel|laquelle|options|préfères|préférez"), you: word("tu|te|toi|vous|je|dois-je|puis-je|veux-tu"), offer: first("je (?:le |la |les )?\\p{L}{2,20}|dois-je|(?:est-ce que )?(?:tu veux|vous voulez)|veux-tu|voulez-vous"),
  },
  { // Polish
    lang: "pl", told: first("co (?:się )?(?:zmieni|poprawi|zrobi|naprawi)\\p{L}{1,6}|dlaczego"),
    request: word("potwierdź(?:cie)?|proszę (?!bardzo)\\p{L}{1,30}|potrzebuję|daj (?:mi )?znać|daj mi|powiedz(?: mi)?|napisz mi|wyślij mi|prześlij|podaj(?: mi)?|wybierz|zdecyduj|musisz|czekam na (?:ciebie|two\\p{L}{1,4})|bez twoje(?:j|go) (?:zgody|decyzji|akceptacji|potwierdzenia|odpowiedzi|ok)|decyzja należy do ciebie|twoja kolej"),
    not: word("nie (?:musisz|potrzebuję|trzeba)|nic nie musisz"), when: first("jeśli|jeżeli|gdyby|w razie|gdy"), agreed: word("(?:jeśli|jeżeli) (?:się zgadzasz|(?:to )?ci (?:to )?(?:pasuje|odpowiada))"),
    bye: word("(?:masz|macie|są) (?:jeszcze )?(?:jakieś |inne )?pytania|(?<=^)(?:jakieś|inne) (?:inne )?pytania|coś jeszcze(?= ?[?.!]?$)"),
    yes: first("(?:a |więc )?(?:czy|mam|mogę|możemy|możesz|możecie|chcesz|robimy|publikuję|publikujemy|pasuje|zgadzasz)"), open: word("jak|jaki|jaka|jakie|co|gdzie|kiedy|kto|dlaczego|ile|któr\\p{L}{1,3}"), or: any("(?<=\\p{L} )(?:czy|lub|albo) "), orNot: any("czy nie ?\\?"),
    back: word("któr\\p{L}{1,3} (?:wybierasz|wolisz|opcj\\p{L}|wariant|z|mam|jest)|wybierz"), pick: word("któr(?:y|a|e|ą|ego|ej)|opcj(?:a|ę|i|e)|wariant|wolisz"), you: word("ci|ciebie|twój|twoja|chcesz|wolisz|masz|możesz|mam|mogę"), offer: first("(?:czy )?(?:mam|chcesz)"),
  },
  { // Portuguese
    lang: "pt-BR", told: first("o que (?:mudou|foi|fiz|eu fiz|aconteceu)|por que"),
    request: word("(?:me )?confirme(?= (?:se|que|o|a|os|as|por favor)(?!\\p{L}))(?<=^confirme|me confirme|favor,? confirme)|me confirma|preciso (?:de|do|da|que|saber)|me diga|diga-me|me avise|avise-me|me envie|envie-me|me mande|me passe|você (?:precisa|tem que|deve|decide|escolhe)|depende de você|cabe a você|sua vez|sem (?:o seu|a sua|seu|sua) (?:ok|aval|aprovação|confirmação|autorização)|aguardo (?:o |a )?(?:seu|sua)|por favor,? (?:adicione|envie|verifique|execute|rode|abra|crie|escolha|atualize)|(?<=^)escolha"),
    not: word("não (?:precisa|preciso|é preciso|é necessário)|nada (?:a|para) fazer"), when: first("se|caso"), agreed: word("se (?:você )?(?:concordar|concorda|estiver de acordo)|se (?:estiver|for) (?:bom|ok) para você"),
    bye: word("(?:tem|têm|tiver|tiverem|há|houver|ficou|restou|esclarecer) (?:(?:mais|ainda|alguma|outra|qualquer) ){0,2}(?:dúvidas?|perguntas?)|(?<=^|em caso de )(?:(?:mais|alguma|outra|qualquer) ){0,2}(?:dúvidas?|perguntas?)|(?:algo mais|mais alguma coisa)(?= ?[?.!]?$)"),
    yes: first("(?:e |então )?(?:posso|podemos|devo|devemos|quer|você|deseja|pode|já|está|é|há|tem|faço|publico|subo|envio|apago|continuo|crio|tudo bem|confirma)"), open: any("^(?:e |então )?(?:(?:a|de|em|com|para|por) )?(?:o que|que|como|quando|onde|quem|quanto)(?!\\p{L})|(?<!\\p{L})(?:qua(?:l|is)|quant[ao]s?)(?!\\p{L})|(?<!\\p{L})(?:o quê|onde|como|quando|quem) ?\\?"), or: word("ou"), orNot: any("ou não ?\\?"),
    back: word("qual (?:você|prefere|deles|delas|das|dos|opção|é)|escolha"), pick: word("qual|quais|opção|opções|prefere"), you: word("você|quer|posso|devo|prefere"), offer: first("(?:você )?quer que eu|posso|devo"),
  },
  { // Russian
    lang: "ru", told: first("что (?:изменилось|сделано|я сделал\\p{L}?|исправлено|было|нового)|почему"),
    request: word("подтверди(?:те)?|пожалуйста|(?:мне|нам) (?:нужн[аоы]?|нужен)(?! был[аои]?(?!\\p{L}))(?!(?<=нужно) будет)|нужно,? чтобы (?:ты|вы)|нуж(?:ен|но|на|ны) (?:твой|ваш|твоё|твое|ваше|твоя|ваша)|жду (?:твоего|вашего|твой|ваш|твоё|ваше)|скажи(?:те)?|дай(?:те)? (?:мне )?знать|сообщи(?:те)?|напиши(?:те)? мне|пришлите|(?<=^)пришли (?:мне|сюда|нам|его|её)|(?<=^)(?:добавьте|проверьте|введите|укажите|подпишите|загрузите)|отправь(?:те)? мне|дай(?:те)? мне|выбери(?:те)?|реши(?:те)?|(?:тебе|вам) (?:нужно|надо)|решать (?:тебе|вам)|без (?:твоего|вашего) (?:согласия|подтверждения|разрешения|одобрения|решения|ответа|ок)"),
    not: word("не (?:нужн[аоы]?|нужен|надо|требуется)|ничего"), when: first("если|в случае"), agreed: word("если (?:ты )?(?:согласен|согласна)|если вы согласны|если (?:тебя|вас) устраивает"),
    bye: word("(?:есть|остались|будут|появятся|возникнут) (?:ещё |какие-то |какие-нибудь |другие )?вопросы|(?<=^)(?:другие )?вопросы(?= ?\\?)|вопросы (?:есть|остались)|(?:что-нибудь|что-то) ещё(?= ?[?.!]?$)"),
    yes: any("(?<=\\p{L}) ли(?!\\p{L})|^(?:а |и )?(?:мне |нам )?(?:\\p{L}{2,18}(?:ть|ться|ти)|можно|нужно|стоит|хочешь|хотите|могу|я могу|согласен|согласны|подходит|ты|вы|можешь|можете|всё верно)(?!\\p{L})"), open: word("как(?:ой|ая|ое|ие|ую|им|ом|их|ого|ому|ими)?|что|где|откуда|когда|кто|почему|зачем|сколько|куда"), or: word("или"), orNot: any("или нет ?\\?"),
    back: word("(?:что|как(?:ой|ую|ое)|котор\\p{L}{2,3}) (?:из|вариант|выб\\p{L}{1,8}|предпоч\\p{L}{1,8}|лучше|берём|берем)|выбери(?:те)?"), pick: word("как(?:ой|ая|ое|ие|ую|им|ом)|котор\\p{L}{2,3}|вариант\\p{L}{0,2}|предпоч\\p{L}{1,8}"), you: word("ты|вы|тебе|вам|тебя|вас|мне|хочешь|хотите|можно"), offer: first("мне|хочешь|хотите|можно"),
  },
  { // Swedish
    lang: "sv", told: first("vad (?:har ändrats|har jag|ändrades|gjorde jag|hände|är nytt)|varför"),
    request: word("(?<=^|du |vänligen |och )bekräfta|jag behöver|säg till|berätta|meddela mig|ge mig|skicka mig|skicka (?:den|det|dem)|välj|du (?:måste|behöver|bestämmer)|vänligen|väntar på (?:dig|ditt|din|dina)|utan (?:ditt|din) (?:bekräftelse|godkännande|tillåtelse|svar|okej|ok)|upp till dig|din tur|(?<=^)lägg till|(?<=, )tack"),
    not: word("behöver (?:du |jag )?(?:inte|inget|inga|ingen)|inte nödvändigt"), when: first("om|ifall|skulle"), agreed: word("om du (?:håller med|godkänner)|om det (?:passar|är okej|är ok)"),
    bye: word("har (?:du )?(?:(?:några|andra|fler|ytterligare) ){0,2}frågor|(?<=^)(?:några|andra|fler) (?:andra |fler )?frågor|(?:något annat|något mer)(?= ?[?.!]?$)"),
    open: word("(?<=^(?:och |så )?(?:kan|kunde|skulle|vill|vet) du .{0,60}(?:säga|berätta|förklara|ange|skriva|nämna|meddela|meddela mig|säga mig|vet du),? )(?:vad|vilken|vilket|vilka|hur|var|vart|när|vem|varför)|(?<=^vet du )(?:vad|vilken|vilket|vilka|hur|var|vart|när|vem|varför)|(?:i|på|till|med|för|från|av) (?:hur många|hur länge|vilken|vilket|vilka)|hur många"),
    yes: first("(?:och |så )?(?:ska|skall|kan|får|vill|har|är|behöver|bör|stämmer|går|passar|funkar|måste)"), or: word("eller"), orNot: any("eller inte ?\\?"),
    back: word("vilke[nt] (?:föredrar|vill|väljer|av|ska|är|alternativ)|vilket alternativ|välj"), pick: word("vilken|vilket|vilka|alternativ|föredrar|hellre"), you: word("du|dig|din|ditt|ska|får jag"), offer: first("ska (?:jag|vi)|vill du"),
  },
  { // Japanese
    lang: "ja", told: any("^(?:何[がを]|なぜ|どう).{0,30}(?:ました|でした|ですか|のか)か?"),
    request: any("(?:いただく|もらう)必要があります|[てで](?:ください|下さい)(?!ま)|お願い(?:します|いたします|致します)|お?知らせください|ご(?:確認|指示|判断|承認)ください|(?:教えて|選んで|決めて)(?=$|[。！!.]|くださ|下さ|もらえ|いただけ|ほし|欲し)|(?:あなた|ご)の?(?:承認|許可|判断|確認)が必要|ご(?:確認|承認|指示)をお"),
    not: any("必要は?(?:ありません|ない)|不要です|しなくて(?:も)?(?:いい|よい|大丈夫)"), when: any("(?:場合は?|(?<!あ)たら(?![さしすせず])|(?<!か)なら(?![ずなびべぶ])|とき(?:は|に)|れば)[、,]?"), agreed: any("よければ|よろしければ|問題(?:が)?なければ|同意"),
    bye: any("(?:ご?質問|ご?不明(?:な)?点?|何か)(?:が|は|も)?(?:あれば|ありますか|ございますか|ございましたら|ありましたら)|お気軽に"), asks: any("(?:ます|です|でしょう|ましょう|ません|ました)か[。.]?$"),
    yes: any("(?:ます|です|でしょう|ましょう|ません|ました|いい|よい|大丈夫)か?[。.?？]$"), open: any("どれ|どちら|どっち|どの|どう|どこ|なに|何(?!か)|いつ|誰|なぜ|いくつ"), or: any("それとも|または|あるいは|か、"), orNot: any("かどうか"),
    back: any("どれ|どちら|どっち|選んで"), pick: any("どれ|どちら|どっち|どの|選択肢|オプション"), you: any("(?:ます|ましょう|でしょう|です|いい)か"), offer: any("ましょうか"),
  },
  { // Korean
    lang: "ko", told: any("^(?:무엇[이을]|무엇이|뭐가|뭘|왜).{0,30}(?:[았었했꼈뀌렸]나요|습니까)"),
    request: any("주세요|주십시오|주시겠|줘요?(?![가-힣])|부탁(?:드립니다|드려요|합니다|해요)|(?:확인|승인|결정|허가)이? 필요(?:합니다|해요)|(?:선택|결정|확인|입력|추가|설정)하세요|하셔야"),
    not: any("필요(?:는|가)? ?(?:없|하지 않)|않으셔도|안 하셔도|않아도"), when: any("(?:으|하|되|나|이|라|다|리|기|시)면(?:[ ,]|$)"), agreed: any("괜찮(?:으시|으)면|동의하(?:시)?면|좋으(?:시)?면"),
    bye: any("질문(?:이|은|사항이?)? ?(?:더 )?(?:있(?!는)|생기)|궁금한 (?:점|것|게|사항)|(?:더|다른) (?:필요(?:한|하신) (?:것|게|거|점|사항)|도와)"), asks: any("(?:까요|[았었했겠있없하되시]나요|니까|(?:인|은|는|한|던)가요)[.。]?$"),
    yes: any("(?:까요?|나요|니까|가요|[어아해래]요|될까)[.。?？]$"), open: any("어느|어떤|어떻게|어디|무엇|무슨|뭐|뭘|뭔(?!가(?!요))|며칠|언제|누가|누구|왜|몇|얼마"), or: any("아니면|또는|혹은"), orNot: any("(?:까요?|나요) 말까요?"),
    back: any("어느 (?:쪽|것|걸)|어떤 (?:것|걸|옵션|쪽)|선택해"), pick: any("어느|어떤|옵션|선택지|무엇을 선택"), you: any("까요|시겠|시나요|원하"), offer: any("(?:할|를|릴|볼|둘|갈|될)까요"),
  },
  { // Chinese
    lang: "zh", told: any("^(?:为什么|(?:我|这次|本次)?(?:都)?(?:修改|改|修复|做|发生|更新)了(?:什么|哪些))"),
    request: any("(?<![申邀恳])请(?:于|在)? ?(?:(?:最晚|最迟)?(?:今[天日晚]|明[天日]|后天|(?:下下|[这本下])?(?:个)?(?:周|星期|礼拜)[一二三四五六日天]|(?:\\d{4}年)?\\d{1,2}月\\d{1,2}[日号]|\\d{1,2}\\/\\d{1,2}|\\d{4}-\\d{2}-\\d{2}) ?(?:早上|上午|中午|下午|晚上|下班)?(?:[之以]?[前内])?)? ?(?:尽快|及时|务必|直接|手动|重新|立即|马上|先|再|你|您|帮我){0,2}(?:配置|设置|填写|修改|安装|重启|测试|验证|审核|审批|上传|点击|补充|指定|说明|创建|删除|合并|完成|启动|答复|确认|告诉|告知|提供|选择|决定|批准|检查|运行|执行|回复|给我|发|把|在|用|添加|登录|更新|打开|输入|查看|授权)|告诉我(?!的)|(?<!不|不再)需要(?:你|您)|等(?:待)?(?:你|您)的?(?:确认|批准|回复|决定)|由(?:你|您)来?(?:决定|选择|确认)(?!的)|取决于(?:你|您)|(?:你|您)来?决定(?!的)|麻烦(?:你|您)|发给我(?!的)"),
    not: any("不需要|无需|不用|不必"), when: any("^(?:如果|若|要是|假如|万一)|时请"), agreed: any("(?:如果|若|要是)(?:你|您)?(?:同意|没问题|没有问题|觉得可以|可以|认可)"),
    bye: any("(?:^|[，,]|如果?|若|还|你|您)有(?:任何|其他|其它|什么|别的|哪些){0,2}(?:问题|疑问)(?=吗|[，,。？?]|$|请|随时|可以|欢迎|都|的话)|^(?:其他|其它|别的)(?:问题|疑问)|随时(?:告诉|联系|问|提问|叫|找|沟通|告知|说)"), asks: any("吗[。.]?$"),
    yes: any("吗[。.?？]$|是否|要不要|可不可以|能不能|行不行|好不好|可以[?？]$"), open: any("哪|什么|怎么|怎样|如何|几|多少|谁|何时"), or: any("还是|或者"), orNot: any("还是不"),
    back: any("哪(?:个|种|一个|一种)(?:方案|选项)?(?:[?？]|更|比|好)|哪(?:个|种|一个|一种)(?:方案|选项)|选(?:择)?哪"), pick: any("哪|选项|方案"), you: any("你|您|我|要|是否|可以"), offer: any("(?:要|需要)(?:不要)?我|我(?:可以|来|要)"),
  },
];

// Words of Spanish or English: with one of them, a text whose language is not clear is not read as any of these.
const HOME = word("el|los|las|una|pero|hay|ya|más|al|todavía|puedo|podemos|quiero|quieres|prefieres|necesito|hago|hacemos|the|and|is|of|for|with|it|you|your|this|that|are|should|does|which|what|before|have|can|could|would|need|please"), SMALL = new Set(globalThis.WaitdeckReply.HOME_WORDS);
const atHome = (text) => { const t = read(text); return HOME.test(t) || (t.match(/\p{L}+/gu) ?? []).some((w) => SMALL.has(w)); };
const ANSWERED = /^(?:(?:ja|nein|oui|non|tak|nie|sim|não|да|нет|nej)[,.:;]|(?:weil|parce que|ponieważ|потому|eftersom)(?!\p{L})|はい|いいえ|なぜなら|네[,.]|아니요|왜냐|(?:不|是|会|可以|没有|需要)(?:需要|用|会|是|能|行|必|的)?[，,。…]|因为)/u;
const ADVICE = /(?<!\p{L})(?:ich empfehle|je recommande|polecam|rekomenduję|recomendo|рекомендую|советую|jag rekommenderar)(?!\p{L})|おすすめ|お勧め|推奨|추천|推荐|建议/u;

export const SINGLE = new RegExp(globalThis.WaitdeckReply.QUOTE, "gu"); // between single quotes
const SINGLE_ASIAN = /‘[^‘’\n]{0,300}’|(?<![A-Za-z0-9])'(?:[^'\n]|(?<=[a-z])'(?=[a-z])){0,300}'(?![A-Za-z0-9])/g; // no space around them

const THEY = /(?<!\p{L})(?:sie|ihre?n?)(?!\p{L})/gu; // German: "Sie" is you, "sie" is they
const read = (text) => text.normalize("NFC").toLowerCase().replaceAll("’", "'").replace(/^[-–—\s]{1,5}/, "");

/** The questions that can be asked of each sentence of a message written in one of `languages`. With none, all say no. */
function reader(languages) {
  const some = (key, text) => { if (!languages.length) return false; const t = read(text); return languages.some((l) => l[key]?.test(t)); };
  return {
    sure: languages.length === 1,
    none: languages.length === 0,
    /** Does it ask for something without being a question? */
    request(text) {
      if (!languages.length) return false;
      const t = read(text);
      return languages.some((l) => l.request.test(l.lang === "de" ? read(text.replace(THEY, "·")) : t) && !l.not.test(t) && !l.bye.test(t) && (!l.when.test(t) || l.agreed.test(t)));
    },
    /** A question that ends in a full stop, as Japanese, Korean and Chinese can. */
    asks: (text) => some("asks", text),
    closer: (text) => text.length < 60 && some("bye", text),
    pick: (text) => some("pick", text),
    /** Points at a list above, and not at one more thing: "which one?", not "which name?". */
    back(text) { if (!languages.length) return false; const t = read(text); return languages.some((l) => l.back.test(t) && !l.or.test(t)); },
    you: (text) => some("you", text),
    offer: (text) => some("offer", text),
    agreed: (text) => some("agreed", text),
    told: (text) => some("told", text),
    /** By when, as a day number, or null. */
    due(text, written) {
      if (!languages.length) return null;
      const t = read(text), sure = languages.length === 1; // "Retry till 8/10?" may be English; "Kannst du …" is not
      for (const l of languages) { const found = dueIn(l.lang, t, written, l.request.test(t) && !l.not.test(t), sure); if (found !== null) return found; }
      return null;
    },
    /** The text with the marks that count in its language, and only those. Same length: it is for finding the sentences, not for showing. */
    marks(text) {
      const asian = languages.length === 1 && /^(?:ja|ko|zh)$/.test(languages[0].lang);
      if (!asian) text = text.replace(/[。？！：]/g, "・"); // "I renamed it to 公開しますか？ in the modal" asks nothing
      return (languages.length === 1 ? keepDays(languages[0].lang, text) : text).replace(asian ? SINGLE_ASIAN : SINGLE, (m) => m[0] + "x".repeat(m.length - 2) + m.at(-1));
    },
    /** Does this sentence answer the question before it? "需要重启吗？不需要重启，…" says its words again. */
    answered(text, question) {
      if (!languages.length) return false;
      const again = /^不(\p{Script=Han}{3,12})[，,。…]/u.exec(text)?.[1];
      return ANSWERED.test(read(text)) || (again !== undefined && question.includes(again));
    },
    advice: (text) => languages.length > 0 && ADVICE.test(read(text)),
    /** "yesno", "open", or null when it does not show. */
    question(text) {
      if (!languages.length) return null;
      const t = read(text);
      for (const l of languages) {
        if (l.orNot.test(t)) return "yesno";
        if (l.yes.test(t)) return l.open?.test(t) || l.or.test(t) ? "open" : "yesno";
      }
      return languages.length === 1 && languages[0].open?.test(t) ? "open" : null; // the "Do" of "Do którego projektu…?" is not English
    },
  };
}
const NOBODY = reader([]), LATIN = reader(LANGUAGES.filter((l) => /^(?:de|fr|pl|pt-BR|sv)$/.test(l.lang))), BY_LANG = new Map(LANGUAGES.map((l) => [l.lang, reader([l])]));

let last = { text: "", reader: NOBODY }; // urgency and questions read the same message one after the other
/** The rules for a whole message. A short one may not say its language: then the five that share our alphabet are tried. */
export function elsewhere(text) {
  if (text !== last.text) {
    const lang = globalThis.WaitdeckReply.langOf(text);
    last = { text, reader: BY_LANG.get(lang) ?? (lang || text.length > 400 || /[¿¡ñ]/i.test(text) || atHome(text) ? NOBODY : LATIN) };
  }
  return last.reader;
}
