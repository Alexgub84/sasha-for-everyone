import { describe, it, expect } from "vitest";
import { createTeamDirectory } from "./team.js";

const TAMIR = "972500000001";
const NOGA = "972500000002";

function exampleTeam() {
  return createTeamDirectory([
    {
      name: { he: "תמיר", en: "Tamir" },
      phone: TAMIR,
      email: "owner@example.com",
      roles: ["admin"],
    },
    {
      name: { he: "נוגה", en: "Noga" },
      phone: NOGA,
      roles: ["worker"],
    },
    {
      name: { he: "עדי", en: "Adi" },
      email: "dashboard@example.com",
      roles: [],
    },
  ]);
}

describe("createTeamDirectory", () => {
  it("phonesWithRole returns only members with a phone, in yaml order", () => {
    const team = exampleTeam();
    expect(team.phonesWithRole("admin")).toEqual([TAMIR]);
    expect(team.phonesWithRole("worker")).toEqual([NOGA]);
  });

  it("memberByPhone accepts a chat id with @c.us", () => {
    const team = exampleTeam();
    expect(team.memberByPhone(`${TAMIR}@c.us`)?.name.en).toBe("Tamir");
    expect(team.memberByPhone(TAMIR)?.name.en).toBe("Tamir");
    expect(team.memberByPhone("972500000099")).toBeUndefined();
    expect(team.memberByPhone(undefined)).toBeUndefined();
  });

  it("memberName degrades to undefined for an unrecognized or nullish phone", () => {
    const team = exampleTeam();
    expect(team.memberName(TAMIR, "en")).toBe("Tamir");
    expect(team.memberName(TAMIR, "he")).toBe("תמיר");
    expect(team.memberName("972500000099", "en")).toBeUndefined();
    expect(team.memberName(undefined, "en")).toBeUndefined();
  });

  it("memberByEmail is case-insensitive", () => {
    const team = exampleTeam();
    expect(team.memberByEmail("OWNER@EXAMPLE.COM")?.name.en).toBe("Tamir");
    expect(team.memberByEmail("owner@example.com")?.name.en).toBe("Tamir");
    expect(team.memberByEmail("nobody@example.com")).toBeUndefined();
  });

  it("resolvePhoneByName resolves he/en, case/whitespace insensitive, within candidatePhones", () => {
    const team = exampleTeam();
    const both = [TAMIR, NOGA];
    expect(team.resolvePhoneByName("נוגה", both)).toBe(NOGA);
    expect(team.resolvePhoneByName("  TAMIR  ", both)).toBe(TAMIR);
    expect(team.resolvePhoneByName("נוגה", [TAMIR])).toBeUndefined();
    expect(team.resolvePhoneByName("גלעד", both)).toBeUndefined();
    expect(team.resolvePhoneByName("   ", both)).toBeUndefined();
  });
});
