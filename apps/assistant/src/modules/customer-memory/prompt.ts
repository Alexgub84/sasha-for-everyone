import type { BotModuleContext } from "../types.js";
import type { CustomerMemoryData } from "./schema.js";
import type { CustomerMemoryServices, KnownCustomer } from "./types.js";
import { narrowLang, pickLang } from "../../utils/lang.js";
import { operatorName } from "../../utils/operator.js";
import { render, type Instruction } from "../../conversation/instruction.js";
import { TEXTS } from "./texts.js";
import { quoted } from "../../utils/escape.js";

/** Pull a non-empty known customer off the (untyped-at-prompt-layer) services. */
function readKnownCustomer(
  services: Record<string, unknown>
): KnownCustomer | null {
  const k = services["knownCustomer"];
  if (!k || typeof k !== "object") return null;
  const { name, email } = k as Partial<KnownCustomer>;
  const cleanName = typeof name === "string" ? name.trim() : "";
  const cleanEmail = typeof email === "string" ? email.trim() : "";
  if (!cleanName && !cleanEmail) return null;
  return {
    ...(cleanName ? { name: cleanName } : {}),
    ...(cleanEmail ? { email: cleanEmail } : {}),
  };
}

export function buildCustomerMemoryPrompt(
  ctx: BotModuleContext<CustomerMemoryData, CustomerMemoryServices>
): string {
  const { data, lang } = ctx;
  if (!data.enabled) return "";
  const l = narrowLang(lang);
  const gender = { self: ctx.selfGender, op: data.operatorGender };
  const say = (
    entry: Instruction,
    values: Record<string, string> = {}
  ): string => render(entry, l, values, gender);
  const known = readKnownCustomer(
    (ctx.services ?? {}) as Record<string, unknown>
  );

  const lines: string[] = [];

  if (known) {
    lines.push(say(TEXTS.returning));
    if (known.name)
      lines.push(say(TEXTS.name, { customerName: quoted(known.name) }));
    if (known.email)
      lines.push(say(TEXTS.email, { customerEmail: quoted(known.email) }));
    lines.push(say(TEXTS.useThem), "");
  }

  const eventDate = (ctx.services as CustomerMemoryServices | undefined)
    ?.eventDate;
  if (eventDate) {
    const values = {
      date: `<data field="event-date">${quoted(eventDate)}</data>`,
      operator: operatorName(data.operatorName, l),
      name: data.eventName
        ? `<data field="eventName">${quoted(pickLang(data.eventName, l))}</data>`
        : pickLang(
            {
              he: render(TEXTS.eventWord, "he"),
              en: render(TEXTS.eventWord, "en"),
            },
            l
          ),
    };
    lines.push(say(TEXTS.signedUp, values));
    if (data.eventNextStep) {
      const next = `<data field="eventNextStep">${quoted(pickLang(data.eventNextStep, l))}</data>`;
      lines.push(say(TEXTS.nextStep, { ...values, next }), "");
    } else {
      lines.push(say(TEXTS.noNextStep, values), "");
    }
  }

  // No "save this" instruction on purpose: details are recorded when a booking
  // is made, and asking for them here would turn the first message into a form.
  return lines.join("\n");
}
