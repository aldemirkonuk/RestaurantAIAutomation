import { queueOutcome } from "@/lib/queueOutcome";
import type { OutboxEntry, OutboxStatus } from "@/state/outbox";

const entry = (id: string, status: OutboxStatus) => ({ id, status }) as OutboxEntry;

describe("queueOutcome", () => {
  it("tells accepted from refused, and neither before the server answers", () => {
    const first = queueOutcome([], [entry("a", "inflight"), entry("b", "pending")]);
    expect(first).toEqual({ done: [], refused: [], watch: ["a", "b"] });
    expect(queueOutcome(first.watch, [entry("b", "failed")])).toEqual({
      done: ["a"],
      refused: ["b"],
      watch: [],
    });
  });

  it("does not take an undone action for a finished one", () => {
    const { watch } = queueOutcome([], [entry("a", "holding")]);
    expect(queueOutcome(watch, []).done).toEqual([]);
  });
});
