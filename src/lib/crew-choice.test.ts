import { describe, expect, it } from "vitest";
import { crewForRecord, currentCrew, stampedCrew } from "./crew-choice";

const mine = { crewId: "crew-mine", label: "Thursday Crew (yours)" };
const alex = { crewId: "crew-alex", label: "Thursday Crew (Alex’s)" };
const both = [mine, alex];

describe("which crew opens (ADR 0012)", () => {
  it("is the one the crew cookie names", () => {
    expect(currentCrew(both, "crew-alex")).toBe(alex);
  });

  it("falls back to the first crew without a cookie, or when the cookie names a crew this account left", () => {
    expect(currentCrew(both, undefined)).toBe(mine);
    expect(currentCrew(both, "crew-left-since")).toBe(mine);
  });

  it("is nothing for an account in no crew (it goes to /me or /welcome)", () => {
    expect(currentCrew([], "crew-mine")).toBeUndefined();
  });
});

describe("which crew a form writes to", () => {
  it("is the current crew for an unstamped form, or one stamped with it", () => {
    expect(stampedCrew(both, alex, undefined)).toBe(alex);
    expect(stampedCrew(both, alex, "")).toBe(alex);
    expect(stampedCrew(both, alex, "crew-alex")).toBe(alex);
  });

  it("is the crew of the page the form came from, even after switching (a tab left open)", () => {
    expect(stampedCrew(both, alex, "crew-mine")).toBe(mine);
  });

  it("is refused for a crew this account isn't in: removed since, or a made-up stamp", () => {
    expect(stampedCrew(both, alex, "crew-removed-from")).toBeNull();
    expect(stampedCrew([alex], alex, "crew-mine")).toBeNull();
  });
});

describe("which crew a record's page shows", () => {
  it("is the record's own crew, without switching", () => {
    expect(crewForRecord(both, alex, "crew-mine")).toBe(mine);
  });

  it("stays the current crew when the record is in it, or in no crew of this account's", () => {
    expect(crewForRecord(both, alex, "crew-alex")).toBe(alex);
    expect(crewForRecord(both, alex, null)).toBe(alex);
    expect(crewForRecord(both, alex, undefined)).toBe(alex);
    expect(crewForRecord(both, alex, "crew-someone-elses")).toBe(alex);
  });
});
