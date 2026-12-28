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
  check and the test fail. The words to type ("stop", "start") stay in English,
  because they are what the code obeys.
- What stops it coming back: `apps/assistant/tests/integration/fixed-replies.test.ts` :: "every configurable language has every fixed sentence";
  `apps/assistant/tests/integration/fixed-replies.test.ts` :: "lists every export of messages.ts, so a new one is added here"
- What was not checked: **The eight new languages were written by a model and not
  checked by a native speaker**; Tigrinya and Amharic are the least reliable.
  Gender forms. How an owner notice in one of these languages sits inside the
  approved template, whose own language is set separately. No real WhatsApp
  number was used. The test sees that a sentence is there, is not English and has
  letters of its script, not that it says the right thing; for Tagalog and
  Romanian it sees only the first two. Left as they are: the model's instructions
  are in English and Hebrew (`pickLang`, `narrowLang`); words that ask to stop or
  to start are recognised in Hebrew and English only (the second part of #17);
  so are a wish for a language (`WISHES`) and short acknowledgements
  (`ACKNOWLEDGEMENTS`); when the language is not known a sentence is sent in
  Hebrew and English only; `unsupportedLangMessage` is one text of the business,
  sent to every language it does not list; an owner notice follows `defaultLang`,
  and the assistant does not start with a `defaultLang` other than `he` or `en`
  (`core-identity` refuses it), so the other eight notices cannot be reached yet.
