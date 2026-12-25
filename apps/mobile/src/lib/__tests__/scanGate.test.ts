import { GONE_MS, scanGate } from "../scanGate";

it("counts a bottle held in view once, however long it is held", () => {
  const gate = scanGate();
  expect(gate.read("A", 0)).toBe("counted");
  for (let t = 100; t <= 5000; t += 100) expect(gate.read("A", t)).toBe("same");
});
it("counts the next bottle of the same wine after the label leaves view", () => {
  const gate = scanGate();
  gate.read("A", 0);
  expect(gate.read("A", GONE_MS)).toBe("counted");
});
it("asks about an unlike label, then counts it once a person accepts it", () => {
  const gate = scanGate(["A"]);
  expect(gate.read("B", 0)).toBe("different");
  gate.accept("B");
  expect(gate.read("B", GONE_MS)).toBe("counted");
  expect(gate.codes()).toEqual(["A", "B"]);
});
