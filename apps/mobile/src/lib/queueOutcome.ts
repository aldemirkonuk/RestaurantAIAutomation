import type { OutboxEntry } from "@/state/outbox";

/**
 * What became of actions that were being sent. An entry that left the queue
 * was accepted by the server; one marked failed was refused. One still held
 * for its grace window can leave by Undo, so it is not watched yet.
 */
export function queueOutcome(
  watched: readonly string[],
  entries: readonly OutboxEntry[],
): { done: string[]; refused: string[]; watch: string[] } {
  const now = new Map(entries.map((e) => [e.id, e.status]));
  return {
    done: watched.filter((id) => !now.has(id)),
    refused: watched.filter((id) => now.get(id) === "failed"),
    watch: entries
      .filter((e) => e.status === "pending" || e.status === "inflight")
      .map((e) => e.id),
  };
}
