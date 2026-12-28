import {
  isQuestion,
  SUPPORTED_LANGS,
  type SupportedLang,
} from "../utils/lang-detect.js";

/**
 * A person asking not to be written to, or to be written to again. Only a whole
 * message that says just that counts, so "can you stop by tomorrow?" does not.
 */
export type OptOutCommand = "stop" | "resume";

// Fixed words between single spaces, so no input can make these slow.
// The phrases of the languages other than Hebrew and English were written by a
// model and are NOT CHECKED BY A NATIVE SPEAKER. Keep each one narrow: a wrong
// stop silences a customer.
const PHRASES: Record<SupportedLang, Record<OptOutCommand, RegExp[]>> = {
  en: {
    stop: [
      /^(please )?(stop|unsubscribe)( (writing|texting|messaging)( to)?( me)?| sending( me)?( messages)?)?( please)?$/,
      /^(please )?(remove me|(do not|don't) (write|text|message)( to)? me( again| anymore)?)( please)?$/,
      /^(please )?((delete|remove) my (phone )?number|delete me)( from (your|the) (list|system))?( please)?$/,
      /^(please )?remove me from (your|the) list( please)?$/,
      /^(please )?delete me from (your|the) list( please)?$/,
    ],
    resume: [
      /^(start|resume|subscribe|send me (messages|updates) again)( please)?$/,
    ],
  },
  he: {
    stop: [
      /^(בבקשה )?(תמחק|תמחקי|תמחקו|מחק|מחקו|למחוק|תסיר|תסירי|תסירו|הסר|הסירו|להסיר) (את )?(המספר( טלפון)? שלי|אותי)( מהרשימה)?( בבקשה)?$/,
      /^(בבקשה )?(הסר|הסרה|להסיר|תסירו אותי|הסירו אותי|די לשלוח)( בבקשה)?$/,
      /^(בבקשה )?(תפסיק|תפסיקי|תפסיקו|להפסיק) (לשלוח|לכתוב)( לי| אליי| אלי)?( הודעות)?( בבקשה)?$/,
    ],
    resume: [
      /^(תחזרו|תחזור|תחזרי) (לשלוח|לכתוב)( לי)?( שוב)?( הודעות)?( בבקשה)?$/,
      /^אפשר (לשלוח|לכתוב) (לי )?שוב( לי)?( הודעות)?( בבקשה)?$/,
    ],
  },
  ar: {
    stop: [
      /^((من فضلك|من فضلكم|رجاء) )?(توقف|توقفوا|إيقاف|(إلغاء|الغاء) الاشتراك)( (من فضلك|من فضلكم|رجاء))?$/,
      /^((من فضلك|من فضلكم|رجاء) )?((أوقف|أوقفوا|إيقاف) الرسائل|(توقف|توقفوا) عن (مراسلتي|إرسال الرسائل( لي)?))( (من فضلك|من فضلكم|رجاء))?$/,
      /^((من فضلك|من فضلكم|رجاء) )?(لا تراسلني|لا تراسلوني|(لا ترسل|لا ترسلوا) لي رسائل)( بعد الآن| مرة أخرى)?( (من فضلك|من فضلكم|رجاء))?$/,
    ],
    resume: [/^(ابدأ|اشتراك|(أرسل|أرسلوا) لي الرسائل( من جديد| مرة أخرى)?)$/],
  },
  ru: {
    stop: [
      /^(пожалуйста )?(стоп|отписаться|отпишите меня( от рассылки)?)( пожалуйста)?$/,
      /^(пожалуйста )?(хватит|перестаньте|прекратите) (мне )?(писать|присылать( мне)? сообщения)( мне)?( пожалуйста)?$/,
      /^(пожалуйста )?((больше )?не пишите мне|не пишите мне больше)( пожалуйста)?$/,
    ],
    resume: [
      /^(старт|подписаться|(снова )?пишите мне( снова)?|присылайте мне сообщения снова)( пожалуйста)?$/,
    ],
  },
  zh: {
    stop: [
      /^(请|請)?(停止|退订|退訂|取消订阅|取消訂閱)( ?谢谢| ?謝謝)?$/,
      /^(请|請)?(停止|不要再|别再|別再)(给我|給我)?(发送?|發送?|传送?|傳送?)(消息|信息|訊息)?了?( ?谢谢| ?謝謝)?$/,
    ],
    resume: [
      /^(请|請)?(开始|開始|订阅|訂閱|恢复发送|恢復發送|重新(给我发|給我發)(消息|信息|訊息))$/,
    ],
  },
  am: {
    stop: [
      /^(እባክዎ )?(መል[እዕ]ክት መላክ )?(አቁም|አቁሙ|ያቁሙ)$/,
      /^(እባክዎ )?(ከእንግዲህ )?መል[እዕ]ክት (አትላኩልኝ|አይላኩልኝ)$/,
    ],
    resume: [/^(ጀምር|(እንደገና መል[እዕ]ክት|መል[እዕ]ክት እንደገና) ላኩልኝ)$/],
  },
  ti: {
    stop: [
      /^(በጃኹም )?(መል[እዕ]ኽቲ ምል[ኣአ]ኽ )?(ደው በል|ደው በሉ|ደው ኣብሉ|ኣቋርጽ|ኣቋርጹ)$/,
      /^(በጃኹም )?(ደጊም )?መል[እዕ]ኽቲ ኣይትስደዱለይ$/,
    ],
    resume: [/^ከም ብሓድሽ (መል[እዕ]ኽቲ )?ስደዱለይ$/],
  },
  tl: {
    stop: [
      /^(paki)?itigil( na)?( po)?( ang( pag(papadala|sesend) ng)?( mga)? (mensahe|message|messages|text))?( po)?$/,
      /^(huwag|wag)( na)?( po)?( kayong| kayo| kang)? (mag text|magtext|mag message|magmessage|magpadala ng( mga)? mensahe)( sa akin)?( ulit)?( po)?$/,
    ],
    resume: [
      /^(magsimula|simulan|magpadala (na )?ulit( po)?( kayo)? ng( mga)? mensahe( sa akin)?)( po)?$/,
    ],
  },
  th: {
    stop: [
      /^(กรุณา|ช่วย)? ?((หยุด|เลิก)ส่ง(ข้อความ)?(มา)?|ยกเลิก(การ)?รับข้อความ|(ไม่ต้อง|อย่า)ส่ง(ข้อความ)?มาอีก)(แล้ว)? ?(นะ)?(ครับ|ค่ะ|คะ)?$/,
    ],
    resume: [/^(เริ่ม|เริ่มส่งข้อความ(อีกครั้ง)?) ?(นะ)?(ครับ|ค่ะ|คะ)?$/],
  },
  ro: {
    stop: [
      /^(v[aă] rog )?(opre[sșş]te|opri[tțţ]i|dezabonare|dezabona[tțţ]i m[aă])( mesajele)?( v[aă] rog)?$/,
      /^(v[aă] rog )?nu (([iî]mi|mi) )?mai (scrie[tțţ]i|trimite[tțţ]i mesaje)( v[aă] rog)?$/,
    ],
    resume: [
      /^(abonare|porni[tțţ]i|[iî]ncepe|trimite[tțţ]i( mi)? din nou mesaje)( v[aă] rog)?$/,
    ],
  },
};

/** What is not a letter, a digit or `kept` becomes one space. */
const words = (text: string, kept: RegExp): string =>
  text.replace(kept, " ").replace(/ +/g, " ").trim();

/**
 * The two ways a message is read. The second drops every mark: Hebrew and
 * English are also matched on it, so a mark never hides their words.
 */
function readings(text: string): { marked: string; bare: string } {
  const lower = text.toLowerCase().replace(/[\u2019]/g, "'");
  const marked = lower
    // Two Russian letters that are written with a mark when decomposed.
    .replace(/\u0438\u0306/g, "\u0439")
    .replace(/\u0435\u0308/g, "\u0451")
    // Latin accents and Hebrew points, before they can join a letter.
    .replace(/[\u0300-\u036F]|(?=\p{M})[\u0591-\u05C7]/gu, "")
    .normalize("NFC")
    // Emoji variation and keycap marks, and Arabic vowel marks.
    .replace(/[\uFE00-\uFE0F\u20E3\u0640\u064B-\u065F]+/g, "");
  return {
    // Marks stay: Thai words and others are spelt with them.
    marked: words(marked, /[^\p{L}\p{M}\p{N}' ]+/gu),
    bare: words(lower, /[^\p{L}\p{N}' ]+/gu),
  };
}

/** The command a whole message says, and the language whose words it used. */
function match(
  text: string
): { command: OptOutCommand; lang: SupportedLang } | null {
  if (text.length > 80) return null;
  const { marked, bare } = readings(text);
  for (const command of ["stop", "resume"] as const) {
    for (const lang of SUPPORTED_LANGS) {
      const said = lang === "he" || lang === "en" ? [marked, bare] : [marked];
      if (!PHRASES[lang][command].some((re) => said.some((x) => re.test(x)))) {
        continue;
      }
      // "stop?" asks something; the model reads it.
      return command === "stop" && isQuestion(text) ? null : { command, lang };
    }
  }
  return null;
}

export function optOutCommand(text: string): OptOutCommand | null {
  return match(text)?.command ?? null;
}

/** The language of the words that asked, or null when nothing was asked. */
export function optOutLang(text: string): SupportedLang | null {
  return match(text)?.lang ?? null;
}
