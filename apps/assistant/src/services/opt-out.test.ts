import { describe, expect, it } from "vitest";
import { optOutCommand } from "./opt-out.js";

describe("a request to stop", () => {
  it.each([
    "stop",
    "STOP!",
    "Unsubscribe.",
    "please stop messaging me",
    "stop writing to me",
    "stop sending me messages",
    "remove me",
    "don't text me anymore",
    "הסר",
    "הסירו אותי בבקשה",
    "תפסיקו לכתוב לי",
    "להפסיק לשלוח הודעות",
  ])("%s", (text) => expect(optOutCommand(text)).toBe("stop"));

  it.each([
    "delete my number",
    "Remove my number, please.",
    "please delete my phone number",
    "remove my number from your list",
    "delete me from the list",
    "תמחקו את המספר שלי",
    "תסירו את המספר שלי מהרשימה בבקשה",
    "מחקו אותי",
    "למחוק את המספר שלי",
  ])("%s is a wish to stop", (text) =>
    expect(optOutCommand(text)).toBe("stop")
  );

  it.each([
    "delete my order",
    "remove my appointment",
    "delete the last message",
    "תמחקו את ההזמנה שלי",
    "תסירו את הלק",
    "my number is new, delete the old one from the invoice",
  ])("%s is not a wish to stop", (text) =>
    expect(optOutCommand(text)).toBeNull()
  );

  it.each([
    "start",
    "send me updates again",
    "תחזרו לשלוח לי",
    "אפשר לשלוח לי שוב",
  ])("%s asks to be written to again", (text) =>
    expect(optOutCommand(text)).toBe("resume")
  );

  it.each([
    "can you stop by tomorrow?",
    "stop the leak in my garden",
    "אפשר לשלוח לי הצעת מחיר?",
    "תפסיקו לגזום את הוורדים",
    "yes",
  ])("%s is an ordinary message", (text) =>
    expect(optOutCommand(text)).toBeNull()
  );

  it("is decided at once for a very long message", () => {
    const long = "stop ".repeat(4000);
    const started = performance.now();
    expect(optOutCommand(long)).toBeNull();
    expect(performance.now() - started).toBeLessThan(100);
  });
});
