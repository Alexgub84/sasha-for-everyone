/**
 * The fixed sentences in the languages other than Hebrew and English.
 *
 * NOT CHECKED BY A NATIVE SPEAKER: all of them (Arabic, Russian, Tigrinya,
 * Amharic, Tagalog, Thai, Romanian, Chinese) were written by a model. Tigrinya
 * and Amharic are the least reliable. "start" and "stop" stay in English: they
 * are the words the code obeys.
 */
import type { SupportedLang } from "@sasha/business-config";

type Translations<T> = Record<Exclude<SupportedLang, "en" | "he">, T>;
type Sentence = Translations<string>;
type SentenceWith = Translations<(value: string) => string>;

const busy: Sentence = {
  ar: "تعذّر الرد الآن. يرجى الكتابة مرة أخرى بعد قليل.",
  ru: "Сейчас ответить не получается. Пожалуйста, напишите ещё раз чуть позже.",
  ti: "ሕጂ ምምላስ ኣይተኻእለን። በጃኹም ድሕሪ ቁሩብ ደጊምኩም ጽሓፉ።",
  am: "አሁን መልስ መስጠት አልተቻለም። እባክዎ ትንሽ ቆይተው እንደገና ይጻፉ።",
  tl: "Hindi ako makasagot ngayon. Pakisulat ulit maya-maya.",
  th: "ตอนนี้ยังตอบไม่ได้ กรุณาเขียนมาใหม่อีกครั้งในอีกสักครู่",
  ro: "Momentan nu se poate răspunde. Vă rugăm să scrieți din nou în scurt timp.",
  zh: "现在暂时无法回复，请稍后再发一次消息。",
};

const turnLimit: Sentence = {
  ar: "وصلت هذه المحادثة إلى حدّها الحالي، وتم إبلاغ صاحب العمل بذلك. يرجى الكتابة مرة أخرى بعد ساعة.",
  ru: "Этот разговор пока достиг своего лимита, и владельцу бизнеса об этом сообщено. Напишите ещё раз через час.",
  ti: "እዚ ዝርርብ ንግዚኡ ደረቱ በጺሑ ኣሎ፣ ንዋና እቲ ትካል ድማ ተነጊርዎ ኣሎ። በጃኹም ድሕሪ ሓደ ሰዓት ደጊምኩም ጽሓፉ።",
  am: "ይህ ውይይት ለጊዜው ገደቡ ላይ ደርሷል፤ ለድርጅቱ ባለቤትም ተነግሯል። እባክዎ ከአንድ ሰዓት በኋላ እንደገና ይጻፉ።",
  tl: "Umabot na sa limitasyon ang usapang ito sa ngayon, at naipaalam na ito sa may-ari ng negosyo. Pakisulat ulit pagkalipas ng isang oras.",
  th: "การสนทนานี้ถึงขีดจำกัดชั่วคราวแล้ว และได้แจ้งเจ้าของกิจการแล้ว กรุณาเขียนมาใหม่ในอีกหนึ่งชั่วโมง",
  ro: "Această conversație și-a atins deocamdată limita, iar proprietarul afacerii a fost anunțat. Vă rugăm să scrieți din nou peste o oră.",
  zh: "本次对话暂时已达到上限，已通知商家负责人。请一小时后再发消息。",
};

const turnLimitNotTold: Sentence = {
  ar: "وصلت هذه المحادثة إلى حدّها الحالي. لم يصل إشعار بذلك إلى صاحب العمل. يرجى الكتابة مرة أخرى بعد ساعة.",
  ru: "Этот разговор пока достиг своего лимита. Бизнесу это не передано. Напишите ещё раз через час.",
  ti: "እዚ ዝርርብ ንግዚኡ ደረቱ በጺሑ ኣሎ። ናብቲ ትካል ኣይተመሓላለፈን። በጃኹም ድሕሪ ሓደ ሰዓት ደጊምኩም ጽሓፉ።",
  am: "ይህ ውይይት ለጊዜው ገደቡ ላይ ደርሷል። ለድርጅቱ አልተላለፈም። እባክዎ ከአንድ ሰዓት በኋላ እንደገና ይጻፉ።",
  tl: "Umabot na sa limitasyon ang usapang ito sa ngayon. Hindi ito naipasa sa negosyo. Pakisulat ulit pagkalipas ng isang oras.",
  th: "การสนทนานี้ถึงขีดจำกัดชั่วคราวแล้ว เรื่องนี้ยังไม่ได้ส่งต่อถึงกิจการ กรุณาเขียนมาใหม่ในอีกหนึ่งชั่วโมง",
  ro: "Această conversație și-a atins deocamdată limita. Acest lucru nu a fost transmis afacerii. Vă rugăm să scrieți din nou peste o oră.",
  zh: "本次对话暂时已达到上限。此事未能转告商家。请一小时后再发消息。",
};

const tooFast: Sentence = {
  ar: "تصل الآن رسائل كثيرة جدًا، لذلك لم تُستلم هذه الرسالة. يرجى الكتابة مرة أخرى بعد بضع دقائق.",
  ru: "Сейчас приходит слишком много сообщений, поэтому это сообщение не принято. Напишите ещё раз через несколько минут.",
  ti: "ሕጂ ኣዝዮም ብዙሓት መልእኽትታት ይመጹ ስለ ዘለዉ እዚ መልእኽቲ ኣይተቐበልናዮን። በጃኹም ድሕሪ ገለ ደቓይቕ ደጊምኩም ጽሓፉ።",
  am: "አሁን በጣም ብዙ መልእክቶች እየደረሱ ስለሆነ ይህ መልእክት አልተቀበልንም። እባክዎ ከጥቂት ደቂቃዎች በኋላ እንደገና ይጻፉ።",
  tl: "Masyadong maraming mensahe ang dumarating ngayon, kaya hindi natanggap ang isang ito. Pakisulat ulit pagkalipas ng ilang minuto.",
  th: "ขณะนี้มีข้อความเข้ามามากเกินไป จึงไม่ได้รับข้อความนี้ กรุณาเขียนมาใหม่ในอีกไม่กี่นาที",
  ro: "Acum sosesc prea multe mesaje, așa că acesta nu a fost preluat. Vă rugăm să scrieți din nou peste câteva minute.",
  zh: "目前消息太多，这条消息未被接收。请几分钟后再发一次。",
};

const unreadable: Sentence = {
  ar: "وصلت رسالتك، لكن لا يمكن هنا فتح الصور أو الملفات أو المواقع. هل يمكنك كتابة ذلك بالكلمات؟",
  ru: "Сообщение получено, но открыть здесь фотографии, файлы или геопозицию нельзя. Можете написать это словами?",
  ti: "መልእኽትኹም በጺሑ ኣሎ፣ ኣብዚ ግን ስእልታት፣ ፋይላት ወይ ቦታ ምኽፋት ኣይከኣልን። ብቓላት ክትጽሕፍዎ ትኽእሉ ዶ?",
  am: "መልእክትዎ ደርሷል፤ ነገር ግን እዚህ ፎቶዎችን፣ ፋይሎችን ወይም አካባቢን መክፈት አይቻልም። በቃላት ሊጽፉት ይችላሉ?",
  tl: "Dumating ang mensahe ninyo, pero hindi mabubuksan dito ang mga larawan, file o lokasyon. Maaari ba ninyo itong isulat?",
  th: "ได้รับข้อความของคุณแล้ว แต่ที่นี่เปิดรูปภาพ ไฟล์ หรือตำแหน่งที่ตั้งไม่ได้ ช่วยพิมพ์เป็นข้อความได้ไหม",
  ro: "Mesajul a ajuns, dar aici nu se pot deschide imagini, fișiere sau locații. Puteți scrie în cuvinte?",
  zh: "消息已收到，但这里无法打开图片、文件或位置。能用文字写一下吗？",
};

const voice: Sentence = {
  ar: "وصلت رسالتك الصوتية، لكن لا يمكن الاستماع إليها الآن. هل يمكنك كتابتها في سطر أو سطرين؟",
  ru: "Голосовое сообщение получено, но прослушать его сейчас нельзя. Можете написать это в двух словах?",
  ti: "ናይ ድምጺ መልእኽትኹም በጺሑ ኣሎ፣ ሕጂ ግን ምስማዕ ኣይከኣልን። ብሓጺሩ ክትጽሕፍዎ ትኽእሉ ዶ?",
  am: "የድምፅ መልእክትዎ ደርሷል፤ ነገር ግን አሁን ማዳመጥ አይቻልም። በአጭሩ ሊጽፉት ይችላሉ?",
  tl: "Dumating ang voice message ninyo, pero hindi ito mapapakinggan ngayon. Maaari ba ninyo itong isulat nang maikli?",
  th: "ได้รับข้อความเสียงของคุณแล้ว แต่ตอนนี้ยังฟังไม่ได้ ช่วยพิมพ์สั้นๆ ได้ไหม",
  ro: "Mesajul vocal a ajuns, dar acum nu poate fi ascultat. Puteți scrie pe scurt?",
  zh: "语音消息已收到，但现在无法收听。能简单用文字写一下吗？",
};

const stopped: Sentence = {
  ar: "حسنًا. لن نرسل إليك رسائل من طرفنا بعد الآن. إذا كان لديك سؤال، اكتب هنا وسيصلك رد. لتلقي الرسائل من جديد، اكتب: start.",
  ru: "Хорошо. Мы больше не будем писать вам первыми. Если будет вопрос, напишите сюда, и вы получите ответ. Чтобы снова получать сообщения, напишите: start.",
  ti: "ሕራይ። ካብ ሕጂ ንደሓር ባዕልና መልእኽቲ ኣይክንሰደልኩምን ኢና። ሕቶ እንተ ሃልዩኩም ኣብዚ ጽሓፉ፣ መልሲ ክትረኽቡ ኢኹም። ከም ብሓድሽ መልእኽቲ ንምቕባል፣ ጽሓፉ፦ start",
  am: "እሺ። ከእንግዲህ በራሳችን መልእክት አንልክልዎትም። ጥያቄ ካለዎት እዚህ ይጻፉ፤ መልስ ያገኛሉ። መልእክቶችን እንደገና ለመቀበል ይጻፉ፦ start",
  tl: "Sige. Hindi na kami magpapadala ng mensahe sa inyo nang kusa. Kung may tanong kayo, sumulat dito at may sasagot. Para makatanggap ulit ng mga mensahe, isulat ang: start.",
  th: "เรียบร้อย เราจะไม่ส่งข้อความถึงคุณก่อนอีก หากมีคำถาม เขียนมาที่นี่แล้วจะได้รับคำตอบ หากต้องการรับข้อความอีกครั้ง ให้พิมพ์: start",
  ro: "În regulă. Nu vă vom mai trimite mesaje din inițiativa noastră. Dacă aveți o întrebare, scrieți aici și veți primi răspuns. Pentru a primi din nou mesaje, scrieți: start.",
  zh: "好的。我们不会再主动给您发消息。如有问题，请在这里留言，会有回复。如需重新接收消息，请输入：start",
};

const stopNotSaved: Sentence = {
  ar: "لم نتمكن من تسجيل ذلك الآن. يرجى كتابة: stop",
  ru: "Сейчас это записать не удалось. Пожалуйста, напишите: stop",
  ti: "ሕጂ ክንምዝግቦ ኣይከኣልናን። በጃኹም ጽሓፉ፦ stop",
  am: "አሁን ይህንን መመዝገብ አልቻልንም። እባክዎ ይጻፉ፦ stop",
  tl: "Hindi namin ito naitala ngayon. Pakisulat ang: stop",
  th: "ตอนนี้ยังบันทึกไม่ได้ กรุณาพิมพ์: stop",
  ro: "Nu am putut înregistra asta acum. Vă rugăm să scrieți: stop",
  zh: "刚才未能记录下来。请输入：stop",
};

const unseen: Sentence = {
  ar: "لا يمكن هنا رؤية الصورة أو الملف نفسه، بل ما كُتب معه فقط.",
  ru: "Саму фотографию или файл здесь увидеть нельзя, только то, что написано к ним.",
  ti: "ነቲ ስእሊ ወይ ፋይል ባዕሉ ኣብዚ ምርኣይ ኣይከኣልን፣ እቲ ዝተጻሕፈ ጥራይ እዩ ዝርአ።",
  am: "ፎቶውን ወይም ፋይሉን እዚህ ማየት አይቻልም፤ አብሮ የተጻፈውን ብቻ ነው።",
  tl: "Hindi makikita rito ang mismong larawan o file, ang nakasulat lang kasama nito.",
  th: "ที่นี่มองไม่เห็นตัวรูปภาพหรือไฟล์ เห็นเฉพาะข้อความที่เขียนมาด้วย",
  ro: "Imaginea sau fișierul în sine nu se pot vedea aici, doar ce s-a scris împreună cu ele.",
  zh: "这里看不到图片或文件本身，只能看到随附的文字。",
};

const passedOn: Sentence = {
  ar: "تم إرسال طلبك.",
  ru: "Ваша просьба передана.",
  ti: "ሕቶኹም ኣመሓላሊፈዮ ኣለኹ።",
  am: "ጥያቄዎ ተላልፏል።",
  tl: "Naipasa na ang hiling ninyo.",
  th: "ส่งต่อคำขอของคุณแล้ว",
  ro: "Cererea dumneavoastră a fost transmisă.",
  zh: "您的请求已转达。",
};

const notPassedOn: Sentence = {
  ar: "تعذّر إرسال طلبك.",
  ru: "Передать вашу просьбу не удалось.",
  ti: "ሕቶኹም ምምሕልላፍ ኣይተኻእለን።",
  am: "ጥያቄዎን ማስተላለፍ አልተቻለም።",
  tl: "Hindi naipasa ang hiling ninyo.",
  th: "ไม่สามารถส่งต่อคำขอของคุณได้",
  ro: "Cererea dumneavoastră nu a putut fi transmisă.",
  zh: "未能转达您的请求。",
};

const noted: Sentence = {
  ar: "سُجّل ذلك مع طلباتك السابقة. لم تُرسل رسالة أخرى إلى صاحب العمل بشأنه.",
  ru: "Это записано вместе с вашими прежними просьбами. Ещё одно сообщение владельцу об этом не отправлялось.",
  ti: "ምስቶም ዝሓለፉ ሕቶታትኩም ተመዝጊቡ ኣሎ። ብዛዕባኡ ንዋና እቲ ትካል ካልእ መልእኽቲ ኣይተላእከን።",
  am: "ከቀደሙት ጥያቄዎችዎ ጋር ተመዝግቧል። ስለዚህ ለባለቤቱ ሌላ መልእክት አልተላከም።",
  tl: "Naitala na ito, kasama ng mga nauna ninyong hiling. Walang bagong mensaheng ipinadala sa may-ari tungkol dito.",
  th: "บันทึกไว้แล้ว รวมกับคำขอก่อนหน้าของคุณ ไม่ได้ส่งข้อความถึงเจ้าของกิจการเพิ่มในเรื่องนี้",
  ro: "Am notat, împreună cu cererile anterioare. Nu a fost trimis un nou mesaj proprietarului despre aceasta.",
  zh: "已记下，与您之前的请求放在一起。没有为此再次给负责人发消息。",
};

const resumed: Sentence = {
  ar: "حسنًا، يمكننا إرسال الرسائل إليك من جديد.",
  ru: "Хорошо, мы снова можем отправлять вам сообщения.",
  ti: "ሕራይ፣ ከም ብሓድሽ መልእኽቲ ክንሰደልኩም ንኽእል ኢና።",
  am: "እሺ፣ እንደገና መልእክት ልንልክልዎ እንችላለን።",
  tl: "Sige, maaari na ulit kaming magpadala ng mga mensahe sa inyo.",
  th: "เรียบร้อย เราส่งข้อความถึงคุณได้อีกครั้ง",
  ro: "În regulă, vă putem trimite din nou mesaje.",
  zh: "好的，我们可以重新给您发消息了。",
};

const languageQuestion: SentenceWith = {
  ar: (list) => `مرحبًا! اللغات المتاحة للمحادثة: ${list}. أيّ لغة تفضّل؟`,
  ru: (list) =>
    `Здравствуйте! Можно общаться на этих языках: ${list}. Какой вам удобнее?`,
  ti: (list) => `ሰላም! ክንዘራረበለን እንኽእል ቋንቋታት፦ ${list}። ኣየናይ ትመርጹ?`,
  am: (list) => `ሰላም! ልንነጋገርባቸው የምንችል ቋንቋዎች፦ ${list}። የትኛውን ይመርጣሉ?`,
  tl: (list) =>
    `Kumusta! Maaari tayong mag-usap sa: ${list}. Alin ang gusto ninyo?`,
  th: (list) => `สวัสดี! สนทนาได้ในภาษาเหล่านี้: ${list} คุณสะดวกภาษาไหน`,
  ro: (list) => `Bună! Putem discuta în: ${list}. Ce limbă preferați?`,
  zh: (list) => `您好！可以使用以下语言交流：${list}。您想用哪一种？`,
};

const reachDirectly: SentenceWith = {
  ar: (contact) => `يمكنك التواصل مع صاحب العمل مباشرة: ${contact}`,
  ru: (contact) => `Можно связаться с бизнесом напрямую: ${contact}`,
  ti: (contact) => `ነቲ ትካል ብቐጥታ ክትረኽብዎ ትኽእሉ ኢኹም፦ ${contact}`,
  am: (contact) => `ድርጅቱን በቀጥታ ማግኘት ይችላሉ፦ ${contact}`,
  tl: (contact) =>
    `Maaari ninyong kontakin nang direkta ang negosyo: ${contact}`,
  th: (contact) => `คุณติดต่อกิจการได้โดยตรง: ${contact}`,
  ro: (contact) => `Puteți contacta direct afacerea: ${contact}`,
  zh: (contact) => `您可以直接联系商家：${contact}`,
};

const notPassedOnThis: SentenceWith = {
  ar: (request) => `تعذّر إرسال هذا: "${request}"`,
  ru: (request) => `Это передать не удалось: "${request}"`,
  ti: (request) => `ነዚ ምምሕልላፍ ኣይተኻእለን፦ "${request}"`,
  am: (request) => `ይህንን ማስተላለፍ አልተቻለም፦ "${request}"`,
  tl: (request) => `Hindi naipasa ito: "${request}"`,
  th: (request) => `ไม่สามารถส่งต่อเรื่องนี้ได้: "${request}"`,
  ro: (request) => `Aceasta nu a putut fi transmisă: "${request}"`,
  zh: (request) => `这一条未能转达："${request}"`,
};

const stopNotice: SentenceWith = {
  ar: (phone) =>
    `الرقم +${phone} طلب التوقف عن تلقي الرسائل. لن تُرسل إليه رسائل من طرفنا.`,
  ru: (phone) =>
    `Номер +${phone} попросил прекратить сообщения. Без его обращения ему ничего не будет отправляться.`,
  ti: (phone) => `እቲ ቁጽሪ +${phone} መልእኽቲ ክቋረጸሉ ሓቲቱ ኣሎ። ባዕልና መልእኽቲ ኣይንሰደሉን ኢና።`,
  am: (phone) => `ቁጥር +${phone} መልእክት እንዲቆም ጠይቋል። ካልተጠየቀ ምንም መልእክት አይላክለትም።`,
  tl: (phone) =>
    `Hiniling ng numerong +${phone} na itigil ang mga mensahe. Walang ipapadala sa kanya nang kusa.`,
  th: (phone) =>
    `หมายเลข +${phone} ขอให้หยุดส่งข้อความ จะไม่มีการส่งข้อความถึงหมายเลขนี้ก่อน`,
  ro: (phone) =>
    `Numărul +${phone} a cerut să nu mai primească mesaje. Nu i se va trimite niciun mesaj nesolicitat.`,
  zh: (phone) => `号码 +${phone} 要求停止接收消息。之后不会主动向其发送消息。`,
};

const turnLimitNotice: SentenceWith = {
  ar: (phone) =>
    `وصلت المحادثة مع الرقم +${phone} إلى حد الردود. لن يتم الرد عليها لمدة ساعة.`,
  ru: (phone) =>
    `Разговор с номером +${phone} достиг лимита ответов. Час на него не будут отвечать.`,
  ti: (phone) =>
    `እቲ ምስ +${phone} ዝግበር ዝርርብ ናብ ደረት መልስታት በጺሑ ኣሎ። ንሓደ ሰዓት መልሲ ኣይውሃቦን እዩ።`,
  am: (phone) =>
    `ከ+${phone} ጋር ያለው ውይይት የመልስ ገደብ ላይ ደርሷል። ለአንድ ሰዓት መልስ አይሰጠውም።`,
  tl: (phone) =>
    `Umabot na sa limitasyon ng mga sagot ang usapan sa +${phone}. Hindi ito sasagutin sa loob ng isang oras.`,
  th: (phone) =>
    `การสนทนากับ +${phone} ถึงขีดจำกัดการตอบแล้ว จะไม่มีการตอบเป็นเวลาหนึ่งชั่วโมง`,
  ro: (phone) =>
    `Conversația cu +${phone} a atins limita de răspunsuri. Nu i se va răspunde timp de o oră.`,
  zh: (phone) => `与 +${phone} 的对话已达到回复上限。一小时内将不会回复。`,
};

/** The number, then the line before the customer's words. */
const requestNoticeHead: Translations<(phone: string) => [string, string]> = {
  ar: (phone) => [
    `طلب من الرقم +${phone}.`,
    "كلام العميل كما دُوّن في المحادثة (ليس رسالة من النظام):",
  ],
  ru: (phone) => [
    `Просьба с номера +${phone}.`,
    "Слова клиента, как их записал ассистент (это не сообщение системы):",
  ],
  ti: (phone) => [
    `ካብ +${phone} ዝመጸ ሕቶ።`,
    "ናይቲ ዓሚል ቃላት፣ ከምቲ እቲ ሓጋዚ ዝመዝገቦ (ናይ ስርዓት መልእኽቲ ኣይኮነን)፦",
  ],
  am: (phone) => [
    `ከ+${phone} የመጣ ጥያቄ።`,
    "የደንበኛው ቃላት፣ ረዳቱ እንደመዘገባቸው (ከስርዓቱ የመጣ መልእክት አይደለም)፦",
  ],
  tl: (phone) => [
    `Isang hiling mula sa +${phone}.`,
    "Ang mga salita ng customer, ayon sa pagkakatala ng assistant (hindi mensahe mula sa sistema):",
  ],
  th: (phone) => [
    `คำขอจาก +${phone}`,
    "ถ้อยคำของลูกค้าตามที่ผู้ช่วยบันทึกไว้ (ไม่ใช่ข้อความจากระบบ):",
  ],
  ro: (phone) => [
    `O cerere de la +${phone}.`,
    "Cuvintele clientului, așa cum le-a notat asistentul (nu este un mesaj de la sistem):",
  ],
  zh: (phone) => [
    `来自 +${phone} 的请求。`,
    "客户原话，由助手记录（并非系统消息）：",
  ],
};

export const TRANSLATIONS = {
  busy,
  turnLimit,
  turnLimitNotTold,
  tooFast,
  unreadable,
  voice,
  stopped,
  stopNotSaved,
  unseen,
  passedOn,
  notPassedOn,
  noted,
  resumed,
  languageQuestion,
  reachDirectly,
  notPassedOnThis,
  stopNotice,
  turnLimitNotice,
  requestNoticeHead,
};
