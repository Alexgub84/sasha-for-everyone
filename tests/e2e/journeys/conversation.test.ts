/** A new customer, the next day, a picture, and the owner's own number. */
import { expect, it } from "vitest";
import {
  conversation,
  customerWords,
  given,
  OWNERS,
  say,
  sentTo,
  settled,
  startAssistant,
} from "./assistant.js";

const CUSTOMER = "972500000061";

it("answers a new customer, and the next answer knows the first exchange (salon, English)", async () => {
  const system = await startAssistant("nail-salon");
  // A first message in Latin letters: the model is asked which language it is.
  system.world.ai.reply("en");
  system.world.ai.reply("We open at nine.");
  system.world.ai.reply("On Friday too.");

  await say(system, CUSTOMER, "When do you open?");
  await say(system, CUSTOMER, "And on Friday?");

  expect(sentTo(system, CUSTOMER)).toEqual([
    "We open at nine.",
    "On Friday too.",
  ]);
  expect((await conversation(system)).map((row) => row["content"])).toEqual([
    "When do you open?",
    "We open at nine.",
    "And on Friday?",
    "On Friday too.",
  ]);
  const second = given(system).at(-1)!;
  expect(second.instructions).toContain("Coral Nail Studio");
  expect(second.messages.map((m) => m.role)).toEqual([
    "user",
    "assistant",
    "user",
  ]);
  expect(customerWords(second.messages[0]!.text)).toBe("When do you open?");
  expect(second.messages[1]!.text).toBe("We open at nine.");
  expect(customerWords(second.messages[2]!.text)).toBe("And on Friday?");
});

it("starts a new conversation the next day and keeps the old one (dentist, Hebrew)", async () => {
  const system = await startAssistant("dentist");
  system.world.ai.reply("בשמחה");
  system.world.ai.reply("בוקר טוב");
  system.world.ai.reply("שלום דנה");

  // After a restart at a later time, "done" can come before the answer: the
  // kit moves the program's clock and not the database's, so the start-up
  // pick-up takes a message that just arrived for an old one. Wait for the
  // answer itself.
  const answered = (count: number): Promise<boolean> =>
    system.waitFor(
      `answer number ${count} to the customer`,
      () => sentTo(system, CUSTOMER).length >= count
    );

  await say(system, CUSTOMER, "כואבת לי שן");
  const later = (hours: number): string =>
    new Date(system.world.whatsapp.now() + hours * 3_600_000).toISOString();
  await system.restart({ now: later(13) });
  await say(system, CUSTOMER, "שלום שוב");
  await answered(2);

  expect(sentTo(system, CUSTOMER)).toEqual(["בשמחה", "בוקר טוב"]);
  const rows = await conversation(system);
  expect(rows.map((row) => row["content"])).toEqual([
    "כואבת לי שן",
    "בשמחה",
    "שלום שוב",
    "בוקר טוב",
  ]);
  expect(rows[2]!["conversation_id"]).not.toBe(rows[0]!["conversation_id"]);
  const next = given(system).at(-1)!;
  expect(next.messages).toHaveLength(1);
  expect(JSON.stringify(next)).not.toContain("כואבת");
  expect(next.instructions).not.toContain("דנה");

  // A name kept about the customer is what she remembers across conversations.
  await system.rows(
    `insert into clients (phone, name) values ('${CUSTOMER}', 'דנה')`
  );
  await system.restart({ now: later(13) });
  await say(system, CUSTOMER, "היי");
  await answered(3);

  const remembered = given(system).at(-1)!;
  expect(remembered.messages).toHaveLength(1);
  expect(remembered.instructions).toContain("דנה");
});

it.each([
  ["garden-care", "he", "התמונה היא של השיח", "את התמונה או הקובץ עצמם"],
  ["nail-salon", "en", "This is the colour I want", "I can't see the picture"],
] as const)(
  "says honestly that it cannot see a picture (%s, %s)",
  async (business, lang, caption, unseen) => {
    const system = await startAssistant(business);

    await system.whatsapp.sendsPicture(CUSTOMER);
    await settled(system);
    await system.world.whatsapp.waitForMessageTo(CUSTOMER);

    // Nothing is known about the language yet, so it is said in both.
    expect(sentTo(system, CUSTOMER)).toHaveLength(1);
    expect(sentTo(system, CUSTOMER)[0]).toContain("אין אפשרות לפתוח כאן");
    expect(sentTo(system, CUSTOMER)[0]).toContain("I can't open pictures");
    expect(given(system)).toEqual([]);
    expect(await conversation(system)).toEqual([]);

    if (lang === "en") system.world.ai.reply("en");
    system.world.ai.reply(lang === "he" ? "נשמע טוב" : "Lovely choice.");
    await system.whatsapp.sendsPicture(CUSTOMER, caption);
    await settled(system);

    const answer = sentTo(system, CUSTOMER)[1]!;
    expect(answer).toContain(unseen);
    expect(answer).toMatch(lang === "he" ? /נשמע טוב$/ : /Lovely choice\.$/);
    const asked = given(system).at(-1)!.messages.at(-1)!.text;
    expect(customerWords(asked)).toBe(caption);
    expect(asked).toContain("already been told that you cannot see it");
    expect((await conversation(system)).map((r) => r["content"])).toEqual([
      caption,
      answer,
    ]);
  }
);

it("treats the owner's number as an ordinary conversation, with no tools about it (garden, Hebrew)", async () => {
  const system = await startAssistant("garden-care");
  const owner = OWNERS["garden-care"].phone;
  system.world.ai.reply("כאן אפשר לשאול כל דבר");

  // From a customer this is the fixed wish to stop.
  await say(system, owner, "הסר");

  expect(sentTo(system, owner)).toEqual(["כאן אפשר לשאול כל דבר"]);
  expect(await system.rows("select 1 from contact_suppressions")).toEqual([]);
  expect(await system.rows("select 1 from owner_requests")).toEqual([]);
  const [asked] = given(system);
  expect(customerWords(asked!.messages.at(-1)!.text)).toBe("הסר");
  expect(asked!.tools).not.toContain("record_stop_request");
  expect(asked!.tools).not.toContain("pass_request_to_owner");
});
