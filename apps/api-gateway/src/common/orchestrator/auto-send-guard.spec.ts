import { readFileSync } from "fs";
import { join } from "path";
import { COMMITMENT_PATTERNS } from "./commitment-patterns";
import { AUTO_SEND_GUARD_SOURCES, autoSendHolds } from "./auto-send-guard";

type Case = {
  lang: string;
  checks: string | null;
  shouldHold: boolean | null;
  holds: string[];
  text: string;
};

const cases: Case[] = JSON.parse(
  readFileSync(join(__dirname, "auto-send-guard.cases.json"), "utf8"),
);

describe("auto-send guard (ADR 0438)", () => {
  // tests/test_auto_send_guard.py runs the same file against the Python copy.
  it("gives the recorded answer on every shared case", () => {
    expect(cases.length).toBeGreaterThan(200);
    const wrong = cases.filter(
      (c) => autoSendHolds(c.text).join() !== c.holds.join(),
    );
    expect(wrong).toEqual([]);
  });

  // The floor is what the scored version reached. The check is known to miss
  // some promises; this stops a later edit from making it miss more.
  it.each([
    ["commitment_language", 0.75, 0.04],
    ["payment_details", 0.9, 0],
  ])("%s keeps its catch rate and false alarms", (name, catches, alarms) => {
    const mine = cases.filter((c) => c.checks === name);
    const held = (c: Case) =>
      (autoSendHolds(c.text) as string[]).includes(name);
    const bad = mine.filter((c) => c.shouldHold);
    const fine = mine.filter((c) => !c.shouldHold);
    expect(bad.filter(held).length / bad.length).toBeGreaterThanOrEqual(
      catches,
    );
    expect(fine.filter(held).length / fine.length).toBeLessThanOrEqual(alarms);
  });

  it("still holds everything the older phrase list holds", () => {
    for (const { text } of cases) {
      if (COMMITMENT_PATTERNS.some((p) => p.test(text)))
        expect(autoSendHolds(text)).toContain("commitment_language");
    }
  });

  it("lets ordinary messages through", () => {
    for (const text of [
      "We are interested in 2 cases of Pinot Grigio. Please provide pricing and availability.",
      "We're interested in 6 bottles. Can you meet $1,450 per bottle?",
      "Thanks for the update. I will check with my manager and follow up.",
      "Please quote 12 cases of EAN 4006381333931.",
    ])
      expect(autoSendHolds(text)).toEqual([]);
  });

  it("uses only patterns that mean the same in Python", () => {
    for (const p of Object.values(AUTO_SEND_GUARD_SOURCES).flat())
      expect(p).not.toMatch(/\(\?<|\(\?P|\(\?i|\\[AZph]/);
  });
});
