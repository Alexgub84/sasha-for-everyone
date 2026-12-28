# Writing "stop" in eight of the ten languages did not stop messages

- Issue: #17
- What was wrong: A business can choose ten languages, but the code recognised
  a request to stop or to start in Hebrew and English only. In the other eight
  it was left to the model, which may not record it. The step that cleans a
  message also removed the marks that Thai and other words are spelt with.
- What changes for a customer or the owner: A whole message that says stop in
  Arabic, Russian, Tigrinya, Amharic, Tagalog, Thai, Romanian or Chinese stops
  unasked messages without the model, and is confirmed in that language when the
  business lists it. A few words to start again work the same way. A question
  ending in the Ethiopic question mark is read as a question.
- The rule that now holds: Every language of `SUPPORTED_LANGS` has a phrase to
  stop and one to start: a language with no entry fails the type check, an
  empty list of phrases is caught only by the test. The word each confirmation
  tells the person to type is one the code obeys. Only a whole message counts.
  A Hebrew point, a Latin accent or an Arabic vowel mark does not hide a word,
  so a mark inside an English word may make it read as a stop.
- What stops it coming back: `apps/assistant/tests/integration/stop-request.test.ts` :: "every configurable language can stop and start"
- What was not checked: **The phrases in eight languages were written by a model
  and not checked by a native speaker**; Tigrinya and Amharic are the least
  reliable. A wrong one would stop a customer who did not ask, or miss one who
  did. These single words or short phrases are obeyed and can be read
  otherwise: "توقف" alone ("it stopped") and "إيقاف" alone ("stopping", also
  of the water or a service) stop; "停止发送了" can mean that sending has
  stopped; "开始" ("it has started", "begin"), "ابدأ" ("begin"), "اشتراك"
  ("a subscription"), "เริ่ม" ("begin"), "ጀምር" ("begin"), "simulan" ("start
  it"), "începe" ("it starts") and "porniți" ("switch it on") start messages
  again, only for a person who had stopped. Other wordings still depend on the model,
  which was tried only in Hebrew and English. No real WhatsApp number was used.
  The confirmations of the eight languages ask for the English words "start" and
  "stop"; typed, they are answered in English where the business lists it, not
  in the person's language.
  Left as they are, recognised in Hebrew and English only: a wish for a language
  (`WISHES`); short acknowledgements that keep the conversation's language
  (`ACKNOWLEDGEMENTS`, `keepsLang`); a question about which model she is, which
  guards a one word answer (`ASKS_MODEL`); the conversation tests' checks of
  what she claims (`claims.ts`). Each is another rule than asking to stop.
