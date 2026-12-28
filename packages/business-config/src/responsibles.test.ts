import { describe, it, expect } from "vitest";
import { parseBusinessConfig } from "./loader.js";
import { leadResponsibles } from "./team.js";

const YAML = `
id: other
timezone: "Europe/London"
displayName: { en: "Other", he: "אחר" }
team:
  - name: { he: "בעלים", en: "Owner" }
    phone: "972500000001"
    roles: [admin]
    leadKey: "boss"
    leadLabel: "The Boss"
  - name: { he: "עובד", en: "Crew" }
    phone: "972500000002"
    roles: [worker]
    leadKey: "crew"
  - name: { he: "משרד", en: "Office" }
    email: "office@example.com"
channel:
  templates: { ownerUpdate: a, alert: b, meetingReminder: c }
`;

describe("leadResponsibles", () => {
  const { team } = parseBusinessConfig(YAML, "test");

  it("lists the assistant first, then every member with a leadKey", () => {
    expect(leadResponsibles(team.members, "Robo")).toEqual([
      { key: "assistant", label: "Robo" },
      { key: "boss", label: "The Boss" },
      { key: "crew", label: "Crew" },
    ]);
  });

  it("holds only the neutral assistant when no member has a leadKey", () => {
    expect(leadResponsibles([])).toEqual([
      { key: "assistant", label: "Assistant" },
    ]);
  });
});
