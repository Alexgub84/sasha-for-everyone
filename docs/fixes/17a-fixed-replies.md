# Fixed sentences reached speakers of eight languages in English

- Issue: #17
- What was wrong: A business can choose ten languages, but the sentences sent
  without the model existed in Hebrew and English only. A customer writing in
  Arabic, Russian, Tigrinya, Amharic, Tagalog, Thai, Romanian or Chinese got
  them in English.
- What changes for a customer or the owner: Those sentences come in the
  conversation's language. The owner notices exist in the same ten languages. A
  business's own voice note sentence is used for Hebrew and English, and ours for
  the other eight. The question about languages has a line in English and one in
  each other language of the business.
- The rule that now holds: A sentence of ours has all ten languages, or the type
  check and the test fail. A sentence goes only in a language the business lists;
  a language guessed from the letters, or saved before the business changed its
  list, that is not on it gets English if the business lists English, else the
  business's default language. The words to type
  ("stop", "start") stay in English, because they are what the code obeys.
- What stops it coming back: `apps/assistant/tests/integration/fixed-replies.test.ts` :: "every configurable language has every fixed sentence";
  `apps/assistant/tests/integration/fixed-replies.test.ts` :: "lists every export of messages.ts, so a new one is added here";
  `apps/assistant/tests/integration/fixed-replies.test.ts` :: "sends only those of Hebrew and English that the business lists"
- What was not checked: **The eight new translations were written by a model and
  not checked by a native speaker**; Tigrinya and Amharic are the least
  reliable. **The test checks that a sentence is there, is not English and has
  letters of its script, not what it means**; for Tagalog and Romanian it sees
  only the first two. Gender forms. How an owner notice in one of these
  languages sits inside the approved template, whose own language is set
  separately. No real WhatsApp number was used.
  **`unsupportedLangMessage` stays the business's own single text**, sent as
  written to every language it does not list.
  **Owner notices in the eight new languages cannot be reached** while
  `defaultLang` accepts only `he` or `en`: the assistant does not start with any
  other (`core-identity` refuses it).
  Left as they are: the settings check accepts `ar`, `zh`, `am` and `ti` as
  `defaultLang`, though the assistant then does not start; the question about
  languages has an English line also for a business that does not list English;
  the model's instructions are in English and Hebrew (`pickLang`, `narrowLang`);
  words that ask to stop or to start in the other languages came with the second
  part of #17 ([17b](17b-stop-phrases.md)); recognised in Hebrew and English
  only are a wish for a language (`WISHES`) and short
  acknowledgements (`ACKNOWLEDGEMENTS`).
