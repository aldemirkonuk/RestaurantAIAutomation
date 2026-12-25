import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import * as ts from "typescript";
import { dayWords } from "@/lib/calendarDay";

const NOW = new Date(2026, 10, 1);

describe("dayWords", () => {
  it("prints the stated day on a phone in any zone", () => {
    // jest's own zone is fixed (UTC+3), where the UTC mistake does not show,
    // so the module is run in processes that live elsewhere.
    const js = ts.transpileModule(
      fs.readFileSync(path.resolve(__dirname, "../calendarDay.ts"), "utf8"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } },
    ).outputText;
    const run = (TZ: string) =>
      execFileSync(
        process.execPath,
        ["-e", `${js};process.stdout.write(dayWords("2026-11-20","en-GB",new Date(2026,10,1)))`],
        { env: { ...process.env, TZ }, encoding: "utf8" },
      );
    for (const zone of ["Pacific/Pago_Pago", "America/Los_Angeles", "Europe/Istanbul", "Pacific/Kiritimati"])
      expect(`${zone} ${run(zone)}`).toMatch(/ Fri,? 20 Nov$/);
  });

  it("names the year only when it is another one", () => {
    expect(dayWords("2027-01-04", "en-GB", NOW)).toMatch(/^Mon,? 4 Jan 2027$/);
  });

  it("says nothing for what is not a day", () => {
    expect([null, undefined, "", "soon", "2026-02-30"].map((d) => dayWords(d))).toEqual(
      ["", "", "", "", ""],
    );
  });
});
