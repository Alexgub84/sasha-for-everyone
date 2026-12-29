# A picture, a file or an unheard voice note was answered while the assistant should be silent

- Issue: #29
- What was wrong: While the AI conversation was switched off, and in the hour
  after a conversation's reply limit, a text message got no answer, but a
  picture, a file or a voice note that could not be heard still got its fixed
  sentence.
- What changes for a customer or the owner: In those two states the customer
  gets nothing for a picture, a file, a video, a location, a sticker, a contact
  card or an unheard voice note, as for a text message. An owner who switched
  the AI conversation off no longer has the assistant writing to customers
  under pictures. Outside those states each still gets its sentence.
- The rule that now holds: The two fixed sentences are sent only when the AI
  conversation is switched on and the conversation is not in the pause after
  its reply limit. The switch is read first; the pause is read after a module
  was asked whether it holds the conversation, as for a text message.
- What stops it coming back: `apps/assistant/tests/integration/silent-for-media.test.ts` :: "a picture gets no sentence while the AI conversation is switched off";
  `apps/assistant/tests/integration/silent-for-media.test.ts` :: "a file gets no sentence while the AI conversation is switched off";
  `apps/assistant/tests/integration/silent-for-media.test.ts` :: "an unheard voice note gets no sentence while the AI conversation is switched off";
  `apps/assistant/tests/integration/silent-for-media.test.ts` :: "a picture gets no sentence in the pause after the reply limit";
  `apps/assistant/tests/integration/silent-for-media.test.ts` :: "a file gets no sentence in the pause after the reply limit";
  `apps/assistant/tests/integration/silent-for-media.test.ts` :: "an unheard voice note gets no sentence in the pause after the reply limit";
  `apps/assistant/tests/integration/silent-for-media.test.ts` :: "a picture, a file and an unheard voice note each get their sentence"
- What was not checked: No real model and no real WhatsApp number was used.
  Video, location, sticker and contact card take the same path as a picture
  and were not each tested. Nothing of a silenced picture, file or unheard
  voice note is kept, unlike a text message in the pause, which is stored. A
  voice note is still sent to the transcription model while the AI conversation
  is switched off; a heard one is then kept as a text message is. When the
  switch or the pause cannot be read, the sentence is sent.
